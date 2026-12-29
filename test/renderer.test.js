import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, renderErrorHtml, renderErrorJson, sanitizeHttpUrl } from '../src/renderer.js';

function makeResolved(overrides = {}) {
  return {
    host: 'nextcloud.domena.cz',
    displayName: 'Nextcloud',
    description: null,
    statusPageUrl: null,
    matchSource: 'auto',
    state: 'DOWN',
    monitor: {
      id: '1',
      name: 'Nextcloud',
      type: 'http',
      responseTimeMs: 45,
      certDaysRemaining: 10,
      certIsValid: true,
    },
    monitoring: {
      configured: true,
      lastSuccessAt: '2026-12-29T12:00:00.000Z',
      ageMs: 12000,
      isStale: false,
      lastError: null,
    },
    ...overrides,
  };
}

test('escapeHtml and sanitizeHttpUrl neutralize unsafe content', () => {
  assert.equal(escapeHtml('<script>"x" & \'y\'</script>'), '&lt;script&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/script&gt;');
  assert.equal(sanitizeHttpUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeHttpUrl('https://status.domena.cz/status/main'), 'https://status.domena.cz/status/main');
  assert.equal(sanitizeHttpUrl('http://127.0.0.1:3001'), 'http://127.0.0.1:3001/');
});

test('renderErrorHtml includes accessible dark-mode markup, XSS escaping, and state details', () => {
  const html = renderErrorHtml({
    statusCode: 502,
    requestUri: '/search?q=<img src=x onerror=alert(1)>',
    autoReloadSeconds: 30,
    resolved: makeResolved({
      displayName: 'Nextcloud <script>alert(1)</script>',
      statusPageUrl: 'javascript:alert(1)',
      monitoring: {
        configured: true,
        lastSuccessAt: '2026-12-29T11:50:00.000Z',
        ageMs: 600000,
        isStale: true,
        lastError: 'timeout',
      },
    }),
  });

  assert.match(html, /<html lang="cs">/);
  assert.match(html, /<meta name="color-scheme" content="dark">/);
  assert.match(html, /<main>/);
  assert.match(html, /<h1>/);
  assert.match(html, /HTTP 502 · Bad Gateway/);
  assert.match(html, /Nedostupná \(DOWN\)/);
  assert.match(html, /45 ms/);
  assert.match(html, /Cert Exp\.: 10 dní/);
  assert.match(html, /Poslední načtení monitoringu/);
  assert.match(html, /nemusí být aktuální/);
  assert.match(html, /Zkusit znovu/);
  assert.match(html, /justify-content: center;/);
  assert.match(html, /class="footer-reload"/);
  assert.match(html, /id="auto-reload-toggle"/);
  assert.match(html, /aria-pressed="true"/);
  assert.match(html, /Obnovení za <span id="countdown" aria-live="off">30 s<\/span>/);
  assert.match(html, /aria-live="polite"/);
  assert.match(html, /forced-colors: active/);
  assert.ok(!html.includes('hostname-line'));
  assert.ok(!html.includes('class="explanation"'));
  assert.ok(!html.includes('class="metrics-grid"'));
  assert.ok(!html.includes('Spárování monitoru'));
  assert.ok(!html.includes('Monitor v Uptime Kuma'));
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(!html.includes('javascript:alert(1)'));
  assert.ok(!html.includes('https://fonts.googleapis.com'));
  assert.ok(!html.includes('cdn.jsdelivr.net'));
});

test('renderErrorHtml omits footer auto-refresh when autoReloadSeconds is 0', () => {
  const html = renderErrorHtml({
    statusCode: 502,
    requestUri: '/',
    autoReloadSeconds: 0,
    resolved: makeResolved(),
  });
  assert.ok(!html.includes('id="auto-reload-toggle"'));
  assert.ok(!html.includes('Obnovení za'));
});

test('renderErrorHtml and renderErrorJson explain UP proxy error differently from DOWN', () => {
  const upHtml = renderErrorHtml({
    statusCode: 504,
    requestUri: '/',
    resolved: makeResolved({ state: 'UP' }),
  });
  assert.match(upHtml, /Běží, chyba na proxy \(UP\)/);
  assert.match(upHtml, /Chyba spojení přes proxy ke službě/);

  const upJson = renderErrorJson({
    statusCode: 504,
    requestUri: '/',
    resolved: makeResolved({ state: 'UP' }),
  });
  assert.match(upJson.explanation, /reverzní proxy vrátila HTTP 504/);
});

test('renderErrorHtml renders compact fallback row when no monitor is matched', () => {
  const html = renderErrorHtml({
    statusCode: 502,
    requestUri: '/',
    resolved: makeResolved({ state: 'UNMONITORED', monitor: null }),
  });
  assert.match(html, /class="kuma-fallback-msg"/);
  assert.match(html, /pro tuto doménu není v Uptime Kuma monitor\./);
});

test('renderErrorJson returns structured API response with sanitized URL', () => {
  const payload = renderErrorJson({
    statusCode: 503,
    requestUri: '/api/v1/items',
    resolved: makeResolved({
      state: 'MAINTENANCE',
      statusPageUrl: 'https://status.domena.cz',
      incident: {
        id: '1',
        style: 'danger',
        title: 'Kernel panic',
        content: 'OMV hlásí chybu.',
        createdDate: '2026-12-07 15:58:02',
        lastUpdatedDate: '2026-12-11 05:10:43',
      },
      maintenances: [{ id: '2', title: 'Update', description: 'Krátký restart', strategy: 'single', active: true }],
      monitor: {
        id: '1',
        name: 'Nextcloud',
        type: 'http',
        responseTimeMs: 45,
        certDaysRemaining: 82,
        certIsValid: true,
        uptime24h: 100,
        heartbeats: [{ status: 'UP', time: '2026-12-29 12:00:00', ping: 45, msg: '' }],
      },
    }),
  });

  assert.equal(payload.error, true);
  assert.equal(payload.statusCode, 503);
  assert.equal(payload.uptimeKuma.state, 'MAINTENANCE');
  assert.equal(payload.uptimeKuma.incident.title, 'Kernel panic');
  assert.equal(payload.uptimeKuma.maintenances.length, 1);
  assert.equal(payload.uptimeKuma.monitor.uptime24h, 100);
  assert.equal(payload.uptimeKuma.monitor.heartbeatsCount, 1);
  assert.equal(payload.service.statusPageUrl, 'https://status.domena.cz/');
  assert.equal(payload.requestUri, '/api/v1/items');
});

test('renderErrorHtml renders incident card, maintenance card, heartbeat bar, uptime %, and Cert Exp. with XSS escaping', () => {
  const html = renderErrorHtml({
    statusCode: 502,
    requestUri: '/',
    resolved: makeResolved({
      incident: {
        id: '1',
        style: 'danger',
        title: 'Kernel panic <script>alert(1)</script>',
        content: 'OMV hlásí <b>chybu</b>.',
        createdDate: '2026-12-07 15:58:02',
        lastUpdatedDate: '2026-12-11 05:10:43',
      },
      maintenances: [
        { id: '2', title: 'Plánovaný restart', description: 'Aktualizace jádra', active: true },
      ],
      monitor: {
        id: '1',
        name: 'Home Assistant - VM',
        type: 'http',
        responseTimeMs: 28,
        certDaysRemaining: 82,
        certIsValid: true,
        uptime24h: 99.6,
        heartbeats: [
          { status: 'UP', time: '2026-12-29 14:00:00', ping: 28, msg: '' },
          { status: 'DOWN', time: '2026-12-29 14:01:00', ping: null, msg: 'Timeout' },
        ],
      },
    }),
  });

  assert.match(html, /Aktuální incident/);
  assert.match(html, /Kernel panic &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.match(html, /OMV hlásí &lt;b&gt;chybu&lt;\/b&gt;\./);
  assert.match(html, /Vytvořeno: 2026-12-07 15:58:02/);
  assert.match(html, /Aktualizováno: 2026-12-11 05:10:43/);
  assert.match(html, /Aktivní údržba/);
  assert.match(html, /Plánovaný restart/);
  assert.match(html, /99\.6%/);
  assert.match(html, /Cert Exp\.: 82 dní/);
  assert.match(html, /class="uptime-bar"/);
  assert.match(html, /data-status="DOWN"/);
  assert.match(html, /data-status="UP"/);
});

test('renderErrorHtml and renderErrorJson handle multiple incidents from Uptime Kuma v2', () => {
  const incidents = [
    {
      id: '4',
      style: 'danger',
      title: 'Testovací incident',
      content: 'Halooo',
      createdDate: '2026-12-29 14:16:51',
      lastUpdatedDate: '2026-12-29 14:21:14',
    },
    {
      id: '5',
      style: 'warning',
      title: 'Degradace sítě',
      content: 'Vyšší latence.',
      createdDate: '2026-12-29 14:18:00',
      lastUpdatedDate: null,
    },
  ];
  const resolved = makeResolved({ incidents });

  const html = renderErrorHtml({ statusCode: 502, requestUri: '/', resolved });
  assert.match(html, /Testovací incident/);
  assert.match(html, /Halooo/);
  assert.match(html, /Degradace sítě/);
  assert.match(html, /Vyšší latence\./);

  const json = renderErrorJson({ statusCode: 502, requestUri: '/', resolved });
  assert.equal(json.uptimeKuma.incident.title, 'Testovací incident');
  assert.equal(json.uptimeKuma.incidents.length, 2);
  assert.equal(json.uptimeKuma.incidents[1].title, 'Degradace sítě');
});
