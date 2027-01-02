import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createAutoIncidentManager } from '../src/auto-incident.js';
import { loadConfig } from '../src/config.js';
import { createIncidentSyncManager } from '../src/incident-sync.js';
import { createKumaClient } from '../src/kuma-client.js';
import { createAppServer } from '../src/server.js';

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

const METRICS = `
monitor_status{monitor_id="1",monitor_name="Nextcloud",monitor_type="http",monitor_url="https://nextcloud.domena.cz",monitor_hostname="null",monitor_port="null"} 0
monitor_status{monitor_id="2",monitor_name="Grafana",monitor_type="http",monitor_url="https://grafana.domena.cz",monitor_hostname="null",monitor_port="null"} 1
monitor_response_time{monitor_id="2",monitor_name="Grafana",monitor_type="http",monitor_url="https://grafana.domena.cz",monitor_hostname="null",monitor_port="null"} 25
`;

test('integration: serves HTML and JSON with Basic Auth scrape and graceful Kuma outage', async () => {
  let kumaMode = 'ok';
  const apiKey = 'secret-key-123';

  const mockKuma = http.createServer((req, res) => {
    if (kumaMode === 'hang') {
      // Intentionally hang longer than timeout
      setTimeout(() => {
        if (!res.headersSent) {
          res.writeHead(200);
          res.end(METRICS);
        }
      }, 2000);
      return;
    }
    const expected = `Basic ${Buffer.from(`:${apiKey}`).toString('base64')}`;
    if (req.headers.authorization !== expected) {
      res.writeHead(401);
      res.end('Unauthorized');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end(METRICS);
  });

  const kumaUrl = await listen(mockKuma);
  const config = loadConfig({
    UPTIME_KUMA_URL: kumaUrl,
    UPTIME_KUMA_API_KEY: apiKey,
    UPTIME_KUMA_TIMEOUT_MS: '250',
    CACHE_STALE_AFTER_MS: '1000',
    ENABLE_PREVIEW_ENDPOINT: 'false',
    ENABLE_STATUS_API: 'true',
  });
  const kumaClient = createKumaClient(config, { logger: { debug() {}, info() {}, warn() {}, error() {} } });
  await kumaClient.refresh();

  const server = createAppServer({
    config,
    kumaClient,
    getServicesMap: () => ({ hosts: {} }),
  });
  const baseUrl = await listen(server);

  try {
    // 1. HTML 502 error page for DOWN monitor
    const htmlRes = await fetch(`${baseUrl}/error/502`, {
      headers: {
        'X-Forwarded-Host': 'nextcloud.domena.cz',
        'X-Original-URI': '/apps/files',
        Accept: 'text/html',
      },
    });
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers.get('cache-control') || '', /no-store/);
    const htmlBody = await htmlRes.text();
    assert.match(htmlBody, /Nextcloud je momentálně nedostupná/);
    assert.match(htmlBody, /HTTP 502 · Bad Gateway/);

    // 2. X-Preserve-Status: 1 keeps 504 directly
    const preserveRes = await fetch(`${baseUrl}/error/504`, {
      headers: {
        'X-Forwarded-Host': 'grafana.domena.cz',
        'X-Preserve-Status': '1',
        Accept: 'text/html',
      },
    });
    assert.equal(preserveRes.status, 504);
    assert.match(await preserveRes.text(), /Běží, chyba na proxy \(UP\)/);

    // 3. JSON negotiation for API clients
    const jsonRes = await fetch(`${baseUrl}/error/503`, {
      headers: {
        'X-Forwarded-Host': 'nextcloud.domena.cz',
        Accept: 'application/json',
      },
    });
    assert.equal(jsonRes.status, 200);
    const jsonBody = await jsonRes.json();
    assert.equal(jsonBody.statusCode, 503);
    assert.equal(jsonBody.uptimeKuma.state, 'DOWN');

    // 4. Healthz & /api/status
    const health = await (await fetch(`${baseUrl}/healthz`)).json();
    assert.equal(health.status, 'ok');
    assert.equal(health.monitoring.monitorsCount, 2);

    const apiStatus = await (await fetch(`${baseUrl}/api/status?host=grafana.domena.cz`)).json();
    assert.equal(apiStatus.state, 'UP');
    assert.equal(apiStatus.monitor.responseTimeMs, 25);

    // 5. Preview endpoint disabled by default
    const previewRes = await fetch(`${baseUrl}/preview/502?host=nextcloud.domena.cz`);
    assert.equal(previewRes.status, 404);

    // 6. Kuma hangs -> refresh times out quickly, cached data remains readable without blocking /error/502
    kumaMode = 'hang';
    const refreshStart = Date.now();
    await kumaClient.refresh();
    const refreshElapsed = Date.now() - refreshStart;
    assert.ok(refreshElapsed < 1200, `Expected timeout < 1200ms, got ${refreshElapsed}ms`);

    const errStart = Date.now();
    const degradedRes = await fetch(`${baseUrl}/error/502`, {
      headers: { 'X-Forwarded-Host': 'nextcloud.domena.cz', Accept: 'application/json' },
    });
    const errElapsed = Date.now() - errStart;
    assert.ok(errElapsed < 200, `Error page should read from cache instantly, took ${errElapsed}ms`);
    const degradedJson = await degradedRes.json();
    assert.equal(degradedJson.uptimeKuma.state, 'DOWN'); // kept from cache
  } finally {
    kumaClient.stop();
    await close(server);
    await close(mockKuma);
  }
});

test('integration: unconfigured or dead Kuma degrades immediately to MONITORING_UNAVAILABLE', async () => {
  const config = loadConfig({
    UPTIME_KUMA_URL: '',
    ENABLE_PREVIEW_ENDPOINT: 'true',
  });
  const kumaClient = createKumaClient(config, { logger: { debug() {}, info() {}, warn() {}, error() {} } });
  const server = createAppServer({
    config,
    kumaClient,
    getServicesMap: () => ({ hosts: {} }),
  });
  const baseUrl = await listen(server);

  try {
    const previewRes = await fetch(`${baseUrl}/preview/502?host=moj-server.domena.cz`, {
      headers: { Accept: 'application/json' },
    });
    assert.equal(previewRes.status, 200);
    const data = await previewRes.json();
    assert.equal(data.uptimeKuma.state, 'MONITORING_UNAVAILABLE');
    assert.equal(data.service.name, 'Moj Server');
  } finally {
    kumaClient.stop();
    await close(server);
  }
});

test('integration: loads status page incident, heartbeats, and uptime %, and degrades cleanly on 404', async () => {
  let statusPageOk = true;
  const mockKuma = http.createServer((req, res) => {
    if (req.url === '/metrics') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(METRICS);
      return;
    }
    if (!statusPageOk) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    if (req.url === '/api/status-page/homelab') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          incident: {
            id: 7,
            style: 'danger',
            title: 'Výpadek NAS',
            content: 'Probíhá kontrola disku.',
            pin: 1,
            createdDate: '2026-12-29 10:00:00',
            lastUpdatedDate: '2026-12-29 10:30:00',
          },
          publicGroupList: [{ id: 1, monitorList: [{ id: 1, name: 'Nextcloud' }] }],
          maintenanceList: [],
        })
      );
      return;
    }
    if (req.url === '/api/status-page/heartbeat/homelab') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          heartbeatList: {
            1: [
              { status: 1, time: '2026-12-29 10:00:00', ping: 20, msg: '' },
              { status: 0, time: '2026-12-29 10:01:00', ping: null, msg: 'Down' },
            ],
          },
          uptimeList: { '1_24': 0.985 },
        })
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const kumaUrl = await listen(mockKuma);
  const config = loadConfig({
    UPTIME_KUMA_URL: kumaUrl,
    UPTIME_KUMA_STATUS_PAGE_SLUG: '/status/homelab/',
    UPTIME_KUMA_TIMEOUT_MS: '500',
  });
  const kumaClient = createKumaClient(config, { logger: { debug() {}, info() {}, warn() {}, error() {} } });
  await kumaClient.refresh();

  const server = createAppServer({
    config,
    kumaClient,
    getServicesMap: () => ({ hosts: {} }),
  });
  const baseUrl = await listen(server);

  try {
    const html = await (
      await fetch(`${baseUrl}/error/502`, {
        headers: { 'X-Forwarded-Host': 'nextcloud.domena.cz', Accept: 'text/html' },
      })
    ).text();
    assert.match(html, /Výpadek NAS/);
    assert.match(html, /Probíhá kontrola disku\./);
    assert.match(html, /98\.5%/);
    assert.match(html, /uptime-bar/);

    const json = await (
      await fetch(`${baseUrl}/error/502`, {
        headers: { 'X-Forwarded-Host': 'nextcloud.domena.cz', Accept: 'application/json' },
      })
    ).json();
    assert.equal(json.uptimeKuma.incident.title, 'Výpadek NAS');
    assert.equal(json.uptimeKuma.monitor.uptime24h, 98.5);
    assert.equal(json.uptimeKuma.monitor.heartbeatsCount, 2);

    // Status page returns 404 -> /metrics refresh must still succeed cleanly
    statusPageOk = false;
    await kumaClient.refresh();
    const health = await (await fetch(`${baseUrl}/healthz`)).json();
    assert.equal(health.monitoring.available, true);
    assert.equal(health.monitoring.monitorsCount, 2);
  } finally {
    kumaClient.stop();
    await close(server);
    await close(mockKuma);
  }
});

test('integration: parses Uptime Kuma v2 incidents array and filters out unpinned entries', async () => {
  const mockKuma = http.createServer((req, res) => {
    if (req.url === '/metrics') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(METRICS);
      return;
    }
    if (req.url === '/api/status-page/general') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          config: { slug: 'general' },
          incidents: [
            {
              id: 4,
              style: 'danger',
              title: 'Testovací incident',
              content: 'Halooo',
              pin: true,
              active: true,
              createdDate: '2026-12-29 14:16:51',
              lastUpdatedDate: '2026-12-29 14:21:14',
              status_page_id: 1,
            },
            {
              id: 3,
              style: 'info',
              title: 'Starý incident',
              content: 'Neměl by se zobrazit.',
              pin: false,
              active: true,
              createdDate: '2026-12-01 10:00:00',
              lastUpdatedDate: null,
              status_page_id: 1,
            },
          ],
          publicGroupList: [],
          maintenanceList: [],
        })
      );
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
  const config = loadConfig({
    UPTIME_KUMA_URL: kumaUrl,
    UPTIME_KUMA_STATUS_PAGE_SLUG: 'status/general',
    UPTIME_KUMA_TIMEOUT_MS: '500',
  });
  const kumaClient = createKumaClient(config, { logger: { debug() {}, info() {}, warn() {}, error() {} } });
  await kumaClient.refresh();

  const server = createAppServer({
    config,
    kumaClient,
    getServicesMap: () => ({ hosts: {} }),
  });
  const baseUrl = await listen(server);

  try {
    const html = await (
      await fetch(`${baseUrl}/error/502`, {
        headers: { 'X-Forwarded-Host': 'nextcloud.domena.cz', Accept: 'text/html' },
      })
    ).text();
    assert.match(html, /Testovací incident/);
    assert.match(html, /Halooo/);
    assert.ok(!html.includes('Starý incident'));

    const json = await (
      await fetch(`${baseUrl}/error/502`, {
        headers: { 'X-Forwarded-Host': 'nextcloud.domena.cz', Accept: 'application/json' },
      })
    ).json();
    assert.equal(json.uptimeKuma.incident.title, 'Testovací incident');
    assert.equal(json.uptimeKuma.incidents.length, 1);
  } finally {
    kumaClient.stop();
    await close(server);
    await close(mockKuma);
  }
});

test('integration: wires onMetricsSuccess to autoIncidentManager and exposes autoIncident in /healthz', async () => {
  const mockKuma = http.createServer((req, res) => {
    if (req.url === '/metrics') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(METRICS);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const kumaUrl = await listen(mockKuma);
  const config = loadConfig({
    UPTIME_KUMA_URL: kumaUrl,
    UPTIME_KUMA_STATUS_PAGE_SLUG: 'general',
    AUTO_INCIDENT_ENABLED: 'true',
    AUTO_INCIDENT_DELAY_MS: '300000',
  });
  const fakeSocketClient = {
    async postIncident() {
      return { id: 55 };
    },
    async resolveIncident() {
      return { method: 'editIncident', incident: null };
    },
  };
  const autoIncidentManager = createAutoIncidentManager(config, {
    socketClient: fakeSocketClient,
    logger: { debug() {}, info() {}, warn() {}, error() {} },
  });
  const kumaClient = createKumaClient(config, {
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    onMetricsSuccess: (monitors, nowMs) => autoIncidentManager.evaluate(monitors, nowMs),
  });
  await kumaClient.refresh();

  const server = createAppServer({
    config,
    kumaClient,
    autoIncidentManager,
    getServicesMap: () => ({ hosts: {} }),
  });
  const baseUrl = await listen(server);

  try {
    const health = await (await fetch(`${baseUrl}/healthz`)).json();
    assert.equal(health.autoIncident.enabled, true);
    assert.equal(health.autoIncident.active, false);
    assert.equal(health.autoIncident.downCount, 1);
    assert.equal(health.autoIncident.qualifiedCount, 0);
    assert.deepEqual(health.autoIncident.targets, [
      { name: 'local', slug: 'general', active: false, title: null, incidentId: null },
    ]);
  } finally {
    kumaClient.stop();
    await close(server);
    await close(mockKuma);
  }
});

test('integration: wires onStatusPageSuccess to incidentSyncManager and avoids unpinning on HTTP 500', async () => {
  let pageStatus = 200;
  let localIncidents = [
    { id: 10, style: 'warning', title: 'Plánovaný restart', content: 'Za 5 min', pin: true, active: true },
  ];

  const mockLocal = http.createServer((req, res) => {
    if (req.url === '/metrics') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(METRICS);
      return;
    }
    if (req.url === '/api/status-page/general') {
      if (pageStatus !== 200) {
        res.writeHead(pageStatus);
        res.end('Server Error');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ incidents: localIncidents, publicGroupList: [], maintenanceList: [] }));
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

  const mockExternal = http.createServer((req, res) => {
    if (req.url === '/api/status-page/public') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ incidents: [] }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const localUrl = await listen(mockLocal);
  const externalUrl = await listen(mockExternal);

  const posts = [];
  const resolves = [];
  const fakeSocketClient = {
    async postIncident(target, payload) {
      posts.push({ target: target.name, payload });
      return { id: 301 };
    },
    async resolveIncident(target, incidentId, payload) {
      resolves.push({ target: target.name, incidentId, payload });
      return { method: 'editIncident', incident: { id: incidentId, ...payload, pin: false } };
    },
  };

  const config = loadConfig({
    UPTIME_KUMA_URL: localUrl,
    UPTIME_KUMA_STATUS_PAGE_SLUG: 'general',
    INCIDENT_SYNC_ENABLED: 'true',
    EXTERNAL_UPTIME_KUMA_URL: externalUrl,
    EXTERNAL_UPTIME_KUMA_STATUS_PAGE_SLUG: 'public',
  });

  const autoIncidentManager = createAutoIncidentManager(config, {
    socketClient: fakeSocketClient,
    logger: { debug() {}, info() {}, warn() {}, error() {} },
  });
  const incidentSyncManager = createIncidentSyncManager(config, {
    socketClient: fakeSocketClient,
    getExcludedLocalIds: () => autoIncidentManager.getManagedLocalIncidentIds(),
    logger: { debug() {}, info() {}, warn() {}, error() {} },
  });
  const kumaClient = createKumaClient(config, {
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    onStatusPageSuccess: (incidents, nowMs) => incidentSyncManager.sync(incidents, nowMs),
  });

  const server = createAppServer({
    config,
    kumaClient,
    autoIncidentManager,
    incidentSyncManager,
    getServicesMap: () => ({ hosts: {} }),
  });
  const baseUrl = await listen(server);

  try {
    // 1. Local incident mirrored to external
    await kumaClient.refresh();
    assert.equal(posts.length, 1);
    assert.equal(posts[0].payload.title, 'Plánovaný restart');
    const health1 = await (await fetch(`${baseUrl}/healthz`)).json();
    assert.equal(health1.incidentSync.enabled, true);
    assert.equal(health1.incidentSync.syncedCount, 1);

    // 2. Transient HTTP 500 on local status page must NOT unpin
    pageStatus = 500;
    await kumaClient.refresh();
    assert.equal(resolves.length, 0);
    const health2 = await (await fetch(`${baseUrl}/healthz`)).json();
    assert.equal(health2.incidentSync.syncedCount, 1);

    // 3. Local status page recovers with empty incidents -> unpins external
    pageStatus = 200;
    localIncidents = [];
    await kumaClient.refresh();
    assert.equal(resolves.length, 1);
    assert.equal(resolves[0].incidentId, 301);
    const health3 = await (await fetch(`${baseUrl}/healthz`)).json();
    assert.equal(health3.incidentSync.syncedCount, 0);
  } finally {
    kumaClient.stop();
    await close(server);
    await close(mockLocal);
    await close(mockExternal);
  }
});
