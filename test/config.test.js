import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, loadDotEnv, loadServicesMap, parseCsvList, parseStatusPageSlug } from '../src/config.js';

test('loadConfig returns sensible defaults and trims trailing slashes', () => {
  const cfg = loadConfig({
    UPTIME_KUMA_URL: 'http://uptime-kuma:3001///',
  });

  assert.equal(cfg.port, 8080);
  assert.equal(cfg.host, '0.0.0.0');
  assert.equal(cfg.uptimeKumaUrl, 'http://uptime-kuma:3001');
  assert.equal(cfg.uptimeKumaStatusPageSlug, '');
  assert.equal(cfg.pollIntervalMs, 15000);
  assert.equal(cfg.uptimeKumaTimeoutMs, 3000);
  assert.equal(cfg.cacheStaleAfterMs, 120000);
  assert.equal(cfg.autoReloadSeconds, 30);
  assert.equal(cfg.enablePreviewEndpoint, false);
  assert.equal(cfg.enableStatusApi, true);
  assert.equal(cfg.logLevel, 'info');
});

test('loadConfig enforces bounds and parses boolean and logLevel values', () => {
  const cfg = loadConfig({
    PORT: '99999',
    UPTIME_KUMA_TIMEOUT_MS: '50',
    POLL_INTERVAL_MS: 'not-a-number',
    AUTO_RELOAD_SECONDS: '0',
    ENABLE_PREVIEW_ENDPOINT: 'true',
    ENABLE_STATUS_API: '0',
    LOG_LEVEL: 'INVALID',
  });

  assert.equal(cfg.port, 8080);
  assert.equal(cfg.uptimeKumaTimeoutMs, 3000);
  assert.equal(cfg.pollIntervalMs, 15000);
  assert.equal(cfg.autoReloadSeconds, 0);
  assert.equal(cfg.enablePreviewEndpoint, true);
  assert.equal(cfg.enableStatusApi, false);
  assert.equal(cfg.logLevel, 'info');

  const debugCfg = loadConfig({
    ENABLE_PREVIEW_ENDPOINT: 'yes',
    ENABLE_STATUS_API: 'off',
    LOG_LEVEL: 'DEBUG',
  });
  assert.equal(debugCfg.enablePreviewEndpoint, true);
  assert.equal(debugCfg.enableStatusApi, false);
  assert.equal(debugCfg.logLevel, 'debug');
});

test('loadDotEnv parses quotes, escapes, export prefix, comments, and preserves existing env', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'npm-site-offline-env-'));
  const envFile = path.join(tmpDir, '.env');
  const keys = [
    'TEST_NSO_PLAIN',
    'TEST_NSO_DOUBLE',
    'TEST_NSO_SINGLE',
    'TEST_NSO_EXPORT',
    'TEST_NSO_EXISTING',
  ];

  fs.writeFileSync(
    envFile,
    [
      '# comment line',
      'TEST_NSO_PLAIN=value # inline comment',
      'TEST_NSO_DOUBLE="line1\\nline2\\t\\"quoted\\""',
      "TEST_NSO_SINGLE='literal\\nvalue'",
      'export TEST_NSO_EXPORT=exported-val',
      'TEST_NSO_EXISTING=from-file',
      '',
    ].join('\n'),
    'utf8'
  );

  const saved = {};
  for (const key of keys) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  process.env.TEST_NSO_EXISTING = 'from-process';

  try {
    assert.equal(loadDotEnv(envFile), true);
    assert.equal(process.env.TEST_NSO_PLAIN, 'value');
    assert.equal(process.env.TEST_NSO_DOUBLE, 'line1\nline2\t"quoted"');
    assert.equal(process.env.TEST_NSO_SINGLE, 'literal\\nvalue');
    assert.equal(process.env.TEST_NSO_EXPORT, 'exported-val');
    assert.equal(process.env.TEST_NSO_EXISTING, 'from-process');
    assert.equal(loadDotEnv(path.join(tmpDir, 'missing.env')), false);
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('loadServicesMap handles missing, valid, malformed, and non-object JSON safely', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'npm-site-offline-map-'));
  const silentLogger = { warn() {}, error() {}, info() {}, debug() {} };

  try {
    assert.deepEqual(loadServicesMap(path.join(tmpDir, 'missing.json'), silentLogger), { hosts: {} });

    const validPath = path.join(tmpDir, 'valid.json');
    fs.writeFileSync(
      validPath,
      JSON.stringify({
        hosts: {
          'Plex.Domena.CZ': { displayName: 'Plex' },
          'ignored.domena.cz': 'not-an-object',
        },
      }),
      'utf8'
    );
    assert.deepEqual(loadServicesMap(validPath, silentLogger), {
      hosts: {
        'plex.domena.cz': { displayName: 'Plex' },
      },
    });

    const invalidJsonPath = path.join(tmpDir, 'invalid.json');
    fs.writeFileSync(invalidJsonPath, '{broken json', 'utf8');
    assert.deepEqual(loadServicesMap(invalidJsonPath, silentLogger), { hosts: {} });

    const arrayJsonPath = path.join(tmpDir, 'array.json');
    fs.writeFileSync(arrayJsonPath, '[]', 'utf8');
    assert.deepEqual(loadServicesMap(arrayJsonPath, silentLogger), { hosts: {} });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('parseStatusPageSlug normalizes plain slug, /status/ prefix, and empty values', () => {
  assert.equal(parseStatusPageSlug('default'), 'default');
  assert.equal(parseStatusPageSlug('/status/main/'), 'main');
  assert.equal(parseStatusPageSlug('status/homelab'), 'homelab');
  assert.equal(parseStatusPageSlug('  '), '');
  assert.equal(parseStatusPageSlug(undefined), '');
  assert.equal(loadConfig({ UPTIME_KUMA_STATUS_PAGE_SLUG: '/status/homelab/' }).uptimeKumaStatusPageSlug, 'homelab');
});

test('loadConfig parses AUTO_INCIDENT_*, UPTIME_KUMA_TOKEN, and EXTERNAL_UPTIME_KUMA_* options', () => {
  const defaults = loadConfig({});
  assert.equal(defaults.autoIncidentEnabled, false);
  assert.equal(defaults.autoIncidentDelayMs, 300000);
  assert.equal(defaults.autoIncidentResolveDelayMs, 60000);
  assert.equal(defaults.autoIncidentStyle, 'danger');
  assert.equal(defaults.autoIncidentAllowUnpinAllFallback, false);
  assert.equal(defaults.incidentSyncEnabled, false);
  assert.equal(defaults.uptimeKumaToken, '');
  assert.equal(defaults.externalUptimeKumaApiKey, '');
  assert.equal(defaults.externalUptimeKumaStatusPageSlug, '');
  assert.deepEqual(defaults.externalAutoIncidentIncludeMonitors, []);
  assert.deepEqual(defaults.externalAutoIncidentExcludeMonitors, []);
  assert.equal(defaults.enableAdminUi, false);
  assert.equal(defaults.dataDir, path.resolve(process.cwd(), 'data'));
  assert.equal(defaults.settingsPath, path.join(path.resolve(process.cwd(), 'data'), 'settings.json'));

  for (const style of ['danger', 'warning', 'info', 'primary', 'light', 'dark']) {
    assert.equal(loadConfig({ AUTO_INCIDENT_STYLE: style.toUpperCase() }).autoIncidentStyle, style);
  }
  assert.equal(loadConfig({ AUTO_INCIDENT_STYLE: 'unknown' }).autoIncidentStyle, 'danger');

  assert.deepEqual(parseCsvList(' 1, Nextcloud , , grafana '), ['1', 'Nextcloud', 'grafana']);

  const custom = loadConfig({
    UPTIME_KUMA_STATUS_PAGE_SLUG: 'general',
    UPTIME_KUMA_TOKEN: ' local-jwt ',
    AUTO_INCIDENT_ENABLED: 'true',
    AUTO_INCIDENT_DELAY_MS: '60000',
    AUTO_INCIDENT_RESOLVE_DELAY_MS: '0',
    AUTO_INCIDENT_TITLE_PREFIX: '[Auto]',
    AUTO_INCIDENT_INCLUDE_MONITORS: '1,2',
    AUTO_INCIDENT_EXCLUDE_MONITORS: 'Test',
    AUTO_INCIDENT_ALLOW_UNPIN_ALL_FALLBACK: 'true',
    INCIDENT_SYNC_ENABLED: 'true',
    EXTERNAL_UPTIME_KUMA_URL: 'https://status.example.com///',
    EXTERNAL_UPTIME_KUMA_API_KEY: ' ext-api-key ',
    EXTERNAL_UPTIME_KUMA_TOKEN: ' ext-jwt ',
    EXTERNAL_UPTIME_KUMA_TIMEOUT_MS: '12000',
    EXTERNAL_AUTO_INCIDENT_INCLUDE_MONITORS: 'Jellyfin, Headscale',
    EXTERNAL_AUTO_INCIDENT_EXCLUDE_MONITORS: 'test.home',
    ENABLE_ADMIN_UI: 'true',
    DATA_DIR: '/app/custom-data',
    SETTINGS_PATH: '/app/custom-data/custom.json',
  });
  assert.equal(custom.uptimeKumaToken, 'local-jwt');
  assert.equal(custom.autoIncidentEnabled, true);
  assert.equal(custom.autoIncidentDelayMs, 60000);
  assert.equal(custom.autoIncidentResolveDelayMs, 0);
  assert.equal(custom.autoIncidentTitlePrefix, '[Auto]');
  assert.deepEqual(custom.autoIncidentIncludeMonitors, ['1', '2']);
  assert.deepEqual(custom.autoIncidentExcludeMonitors, ['Test']);
  assert.equal(custom.autoIncidentAllowUnpinAllFallback, true);
  assert.equal(custom.incidentSyncEnabled, true);
  assert.equal(custom.externalUptimeKumaUrl, 'https://status.example.com');
  assert.equal(custom.externalUptimeKumaStatusPageSlug, 'general');
  assert.equal(custom.externalUptimeKumaApiKey, 'ext-api-key');
  assert.equal(custom.externalUptimeKumaToken, 'ext-jwt');
  assert.equal(custom.externalUptimeKumaTimeoutMs, 12000);
  assert.deepEqual(custom.externalAutoIncidentIncludeMonitors, ['Jellyfin', 'Headscale']);
  assert.deepEqual(custom.externalAutoIncidentExcludeMonitors, ['test.home']);
  assert.equal(custom.enableAdminUi, true);
  assert.equal(custom.dataDir, '/app/custom-data');
  assert.equal(custom.settingsPath, '/app/custom-data/custom.json');
});
