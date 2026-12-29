import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, loadDotEnv, loadServicesMap, parseStatusPageSlug } from '../src/config.js';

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
