import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createAdminController } from '../src/admin-controller.js';
import { createAutoIncidentManager } from '../src/auto-incident.js';
import { loadConfig } from '../src/config.js';
import { createIncidentSyncManager } from '../src/incident-sync.js';
import { createKumaClient } from '../src/kuma-client.js';
import { createAppServer } from '../src/server.js';
import {
  loadSettings,
  mergeConfigWithSettings,
  mergeServicesMap,
} from '../src/settings-store.js';

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve(`http://127.0.0.1:${addr.port}`);
    });
  });
}

function close(server) {
  return new Promise((resolve) => server.close(resolve));
}

const silentLogger = { debug() {}, info() {}, warn() {}, error() {} };

const METRICS = `
monitor_status{monitor_id="1",monitor_name="Jellyfin",monitor_type="http",monitor_url="https://jellyfin.domena.cz",monitor_hostname="null",monitor_port="null"} 0
monitor_status{monitor_id="2",monitor_name="test.home",monitor_type="http",monitor_url="http://test.home",monitor_hostname="null",monitor_port="null"} 0
`;

test('admin-ui: returns 404 when ENABLE_ADMIN_UI=false', async () => {
  const config = loadConfig({ ENABLE_ADMIN_UI: 'false' });
  const kumaClient = createKumaClient(config, { logger: silentLogger });
  const server = createAppServer({
    config,
    kumaClient,
    getServicesMap: () => ({ hosts: {} }),
  });
  const baseUrl = await listen(server);
  try {
    assert.equal((await fetch(`${baseUrl}/admin`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/api/admin/state`)).status, 404);
    assert.equal(
      (await fetch(`${baseUrl}/api/admin/settings`, { method: 'POST' })).status,
      405
    );
  } finally {
    await close(server);
  }
});

test('admin-ui: serves WebGUI, redacts secrets, persists & hot-reloads settings and services, and tests connections', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nso-admin-ui-'));
  const settingsPath = path.join(tmpDir, 'settings.json');

  const mockKuma = http.createServer((req, res) => {
    if (req.url === '/metrics') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(METRICS);
      return;
    }
    if (req.url === '/api/status-page/general') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ incidents: [], publicGroupList: [], maintenanceList: [] }));
      return;
    }
    if (req.url === '/api/status-page/heartbeat/general') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ heartbeatList: {}, uptimeList: {} }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const kumaUrl = await listen(mockKuma);
  const baseConfig = loadConfig({
    UPTIME_KUMA_URL: kumaUrl,
    UPTIME_KUMA_STATUS_PAGE_SLUG: 'general',
    UPTIME_KUMA_PASSWORD: 'super-secret-password',
    ENABLE_ADMIN_UI: 'true',
    DATA_DIR: tmpDir,
    SETTINGS_PATH: settingsPath,
    ENABLE_STATUS_API: 'true',
  });

  let savedSettings = loadSettings(settingsPath, silentLogger);
  let currentConfig = mergeConfigWithSettings(baseConfig, savedSettings);
  const fileServicesMap = { hosts: {} };
  let servicesMap = mergeServicesMap(fileServicesMap, savedSettings);

  const socketPosts = [];
  const fakeSocketClient = {
    async postIncident(target, payload) {
      socketPosts.push({ target: target.name, payload });
      return { id: target.name === 'local' ? 11 : 22 };
    },
    async resolveIncident() {
      return { method: 'editIncident', incident: null };
    },
    async testConnection(target) {
      if (!target.url.startsWith('http://127.0.0.1:')) {
        throw new Error('unexpected test url');
      }
      return { ok: true };
    },
  };

  const autoIncidentManager = createAutoIncidentManager(currentConfig, {
    socketClient: fakeSocketClient,
    logger: silentLogger,
  });
  const incidentSyncManager = createIncidentSyncManager(currentConfig, {
    socketClient: fakeSocketClient,
    getExcludedLocalIds: () => autoIncidentManager.getManagedLocalIncidentIds(),
    logger: silentLogger,
  });
  const kumaClient = createKumaClient(currentConfig, {
    logger: silentLogger,
    onMetricsSuccess: (monitors, nowMs) => autoIncidentManager.evaluate(monitors, nowMs),
    onStatusPageSuccess: (incidents, nowMs) => incidentSyncManager.sync(incidents, nowMs),
  });
  await kumaClient.refresh();

  function applyConfig(nextSaved) {
    savedSettings = nextSaved;
    currentConfig = mergeConfigWithSettings(baseConfig, savedSettings);
    servicesMap = mergeServicesMap(fileServicesMap, savedSettings);
    autoIncidentManager.reconfigure(currentConfig);
    incidentSyncManager.reconfigure(currentConfig);
    kumaClient.reconfigure(currentConfig);
  }

  const adminController = createAdminController({
    baseConfig,
    getConfig: () => currentConfig,
    getSavedSettings: () => savedSettings,
    getServicesMap: () => servicesMap,
    onConfigUpdated: applyConfig,
    kumaClient,
    autoIncidentManager,
    incidentSyncManager,
    socketClient: fakeSocketClient,
    logger: silentLogger,
  });

  const server = createAppServer({
    config: currentConfig,
    getConfig: () => currentConfig,
    kumaClient,
    autoIncidentManager,
    incidentSyncManager,
    adminController,
    getServicesMap: () => servicesMap,
  });
  const baseUrl = await listen(server);

  try {
    // 1. GET /admin serves offline dark-mode HTML with no inline onclick handlers
    const htmlRes = await fetch(`${baseUrl}/admin`);
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers.get('content-type') || '', /text\/html/);
    const html = await htmlRes.text();
    assert.match(html, /Přehled &amp; Monitory/);
    assert.match(html, /role="tablist"/);
    assert.ok(!/onclick=/i.test(html), 'WebGUI should not contain inline onclick handlers');
    assert.ok(!html.includes('super-secret-password'), 'WebGUI HTML must not leak secrets');

    // 2. GET /api/admin/state redacts secrets and lists live monitors
    const stateRes = await fetch(`${baseUrl}/api/admin/state`);
    assert.equal(stateRes.status, 200);
    const stateBody = await stateRes.text();
    assert.ok(!stateBody.includes('super-secret-password'));
    const stateJson = JSON.parse(stateBody);
    assert.equal(stateJson.settings.hasUptimeKumaPassword, true);
    assert.equal(stateJson.monitors.length, 2);
    assert.equal(stateJson.writable, true);

    // 3. Malformed JSON returns 400
    const badRes = await fetch(`${baseUrl}/api/admin/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid',
    });
    assert.equal(badRes.status, 400);

    // 4. POST /api/admin/settings persists to settings.json and hot-reloads autoIncidentManager
    const saveRes = await fetch(`${baseUrl}/api/admin/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        autoIncidentEnabled: true,
        autoIncidentDelayMs: 5000,
        externalUptimeKumaUrl: kumaUrl,
        externalUptimeKumaStatusPageSlug: 'general',
        externalAutoIncidentIncludeMonitors: ['Jellyfin'],
        uptimeKumaPassword: '', // keep existing secret
      }),
    });
    assert.equal(saveRes.status, 200);
    const savedState = await saveRes.json();
    assert.equal(savedState.settings.autoIncidentEnabled, true);
    assert.equal(savedState.settings.hasUptimeKumaPassword, true);
    assert.deepEqual(savedState.settings.externalAutoIncidentIncludeMonitors, ['Jellyfin']);
    assert.equal(fs.existsSync(settingsPath), true);
    assert.equal(currentConfig.uptimeKumaPassword, 'super-secret-password');

    // Verify hot-reloaded autoIncidentManager now applies external filter!
    await autoIncidentManager.evaluate(kumaClient.getSnapshot().monitors, 10000);
    await autoIncidentManager.evaluate(kumaClient.getSnapshot().monitors, 15000);
    assert.deepEqual(
      socketPosts.map((p) => [p.target, p.payload.title]),
      [
        ['local', 'Výpadek 2 služeb'],
        ['external', 'Výpadek služby Jellyfin'],
      ]
    );

    // 5. Clear secret explicitly
    const clearRes = await fetch(`${baseUrl}/api/admin/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clearUptimeKumaPassword: true }),
    });
    const clearedState = await clearRes.json();
    assert.equal(clearedState.settings.hasUptimeKumaPassword, false);
    assert.equal(currentConfig.uptimeKumaPassword, '');

    // 6. POST /api/admin/services persists servicesHosts and updates /api/status immediately
    const svcRes = await fetch(`${baseUrl}/api/admin/services`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        hosts: {
          'media.home': {
            displayName: 'Domácí Jellyfin',
            monitorName: 'Jellyfin',
          },
        },
      }),
    });
    assert.equal(svcRes.status, 200);
    const statusJson = await (await fetch(`${baseUrl}/api/status?host=media.home`)).json();
    assert.equal(statusJson.displayName, 'Domácí Jellyfin');
    assert.equal(statusJson.matchSource, 'manual');
    assert.equal(statusJson.state, 'DOWN');

    // 7. POST /api/admin/test-connection checks HTTP + Socket.IO
    const testConnRes = await fetch(`${baseUrl}/api/admin/test-connection`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'local', overrides: { uptimeKumaUrl: kumaUrl } }),
    });
    assert.equal(testConnRes.status, 200);
    const testConnJson = await testConnRes.json();
    assert.equal(testConnJson.ok, true);
    assert.equal(testConnJson.http.metrics.ok, true);
    assert.equal(testConnJson.http.statusPage.ok, true);
    assert.equal(testConnJson.socket.ok, true);

    // 8. POST /api/admin/reset-settings reverts to .env defaults
    const resetRes = await fetch(`${baseUrl}/api/admin/reset-settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(resetRes.status, 200);
    const resetJson = await resetRes.json();
    assert.equal(resetJson.hasSavedSettings, false);
    assert.equal(resetJson.settings.autoIncidentEnabled, false);
    assert.equal(resetJson.settings.hasUptimeKumaPassword, true);
    assert.equal(fs.existsSync(settingsPath), false);
  } finally {
    kumaClient.stop();
    await close(server);
    await close(mockKuma);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
