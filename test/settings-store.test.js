import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import {
  checkSettingsWritable,
  loadSettings,
  mergeConfigWithSettings,
  mergeServicesMap,
  redactConfigForAdmin,
  resetSettings,
  sanitizeServicesHosts,
  sanitizeSettingsPatch,
  saveSettings,
} from '../src/settings-store.js';

const silentLogger = { debug() {}, info() {}, warn() {}, error() {} };

test('settings-store: loadSettings, saveSettings, checkSettingsWritable, and resetSettings', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nso-settings-'));
  const filePath = path.join(tmpDir, 'nested', 'settings.json');

  try {
    assert.deepEqual(loadSettings(filePath, silentLogger), {});
    assert.equal(checkSettingsWritable(filePath).writable, true);

    saveSettings(filePath, { autoIncidentEnabled: true, autoIncidentDelayMs: 60000 });
    assert.deepEqual(loadSettings(filePath, silentLogger), {
      autoIncidentEnabled: true,
      autoIncidentDelayMs: 60000,
    });
    assert.equal(checkSettingsWritable(filePath).writable, true);

    fs.writeFileSync(filePath, '{bad json', 'utf8');
    assert.deepEqual(loadSettings(filePath, silentLogger), {});

    resetSettings(filePath);
    assert.equal(fs.existsSync(filePath), false);
    // Resetting missing file is a no-op
    resetSettings(filePath);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('settings-store: sanitizeSettingsPatch whitelists keys, validates bounds, and preserves/clears secrets', () => {
  const currentSettings = {
    uptimeKumaApiKey: 'existing-api-key',
    uptimeKumaPassword: 'existing-password',
    servicesHosts: { 'app.home': { displayName: 'App' } },
  };

  const next = sanitizeSettingsPatch(
    {
      port: 1234, // ignored
      enableAdminUi: false, // ignored
      uptimeKumaUrl: 'http://kuma:3001///',
      uptimeKumaStatusPageSlug: '/status/general/',
      autoIncidentEnabled: 'true',
      autoIncidentDelayMs: '45000',
      autoIncidentStyle: 'LIGHT',
      autoIncidentIncludeMonitors: 'Jellyfin, Headscale',
      externalAutoIncidentExcludeMonitors: [' test.home ', ''],
      uptimeKumaApiKey: '', // must preserve existing!
      clearUptimeKumaPassword: true, // must clear!
      externalUptimeKumaToken: '  ext-jwt  ',
    },
    { currentSettings }
  );

  assert.equal('port' in next, false);
  assert.equal('enableAdminUi' in next, false);
  assert.equal(next.uptimeKumaUrl, 'http://kuma:3001');
  assert.equal(next.uptimeKumaStatusPageSlug, 'general');
  assert.equal(next.autoIncidentEnabled, true);
  assert.equal(next.autoIncidentDelayMs, 45000);
  assert.equal(next.autoIncidentStyle, 'light');
  assert.deepEqual(next.autoIncidentIncludeMonitors, ['Jellyfin', 'Headscale']);
  assert.deepEqual(next.externalAutoIncidentExcludeMonitors, ['test.home']);
  assert.equal(next.uptimeKumaApiKey, 'existing-api-key');
  assert.equal(next.uptimeKumaPassword, '');
  assert.equal(next.externalUptimeKumaToken, 'ext-jwt');
  assert.deepEqual(next.servicesHosts, { 'app.home': { displayName: 'App' } });

  assert.throws(
    () => sanitizeSettingsPatch({ autoIncidentDelayMs: 100 }),
    /autoIncidentDelayMs/
  );
  assert.throws(
    () => sanitizeSettingsPatch({ uptimeKumaUrl: 'ftp://example.com' }),
    /http:\/\/ nebo https:\/\//
  );
});

test('settings-store: mergeConfigWithSettings, mergeServicesMap, sanitizeServicesHosts, and redactConfigForAdmin', () => {
  const baseConfig = loadConfig({
    UPTIME_KUMA_URL: 'http://base:3001',
    UPTIME_KUMA_STATUS_PAGE_SLUG: 'general',
    UPTIME_KUMA_PASSWORD: 'base-password',
  });
  const saved = {
    externalUptimeKumaUrl: 'https://status.example.com',
    externalUptimeKumaApiKey: 'ext-secret',
    autoIncidentEnabled: true,
    servicesHosts: {
      'https://Plex.Domena.CZ:8080/path': {
        displayName: 'Plex',
        monitorId: 5,
        statusPageUrl: 'https://status.example.com',
      },
      'empty.domena.cz': { displayName: '   ' },
    },
  };

  const effective = mergeConfigWithSettings(baseConfig, saved);
  assert.equal(effective.uptimeKumaUrl, 'http://base:3001');
  assert.equal(effective.externalUptimeKumaUrl, 'https://status.example.com');
  assert.equal(effective.externalUptimeKumaStatusPageSlug, 'general');
  assert.equal(effective.autoIncidentEnabled, true);

  const mergedMap = mergeServicesMap({ hosts: { 'old.home': { displayName: 'Old' } } }, saved);
  assert.deepEqual(mergedMap, {
    hosts: {
      'plex.domena.cz': {
        displayName: 'Plex',
        monitorId: '5',
        statusPageUrl: 'https://status.example.com',
      },
    },
  });

  const redacted = redactConfigForAdmin(effective);
  assert.equal('uptimeKumaPassword' in redacted, false);
  assert.equal('externalUptimeKumaApiKey' in redacted, false);
  assert.equal(redacted.hasUptimeKumaPassword, true);
  assert.equal(redacted.hasExternalUptimeKumaApiKey, true);
  assert.equal(redacted.hasUptimeKumaToken, false);

  assert.deepEqual(
    sanitizeServicesHosts({ '*.dev.domena.cz': { monitorName: 'Dev' } }),
    { '*.dev.domena.cz': { monitorName: 'Dev' } }
  );
});
