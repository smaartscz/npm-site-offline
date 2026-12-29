import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { loadConfig } from '../src/config.js';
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
