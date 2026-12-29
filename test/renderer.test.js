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
  assert.match(html, /10 dní \(brzy vyprší\)/);
  assert.match(html, /nemusí být aktuální/);
  assert.match(html, /Zkusit znovu/);
  assert.match(html, /aria-live="polite"/);
  assert.match(html, /aria-live="off"/);
  assert.match(html, /forced-colors: active/);
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(!html.includes('javascript:alert(1)'));
  assert.ok(!html.includes('https://fonts.googleapis.com'));
  assert.ok(!html.includes('cdn.jsdelivr.net'));
});

test('renderErrorHtml explains UP proxy error differently from DOWN', () => {
  const upHtml = renderErrorHtml({
    statusCode: 504,
    requestUri: '/',
    resolved: makeResolved({ state: 'UP' }),
  });
  assert.match(upHtml, /Běží, chyba na proxy \(UP\)/);
  assert.match(upHtml, /reverzní proxy vrátila HTTP 504/);
});

test('renderErrorJson returns structured API response with sanitized URL', () => {
  const payload = renderErrorJson({
    statusCode: 503,
    requestUri: '/api/v1/items',
    resolved: makeResolved({
      state: 'MAINTENANCE',
      statusPageUrl: 'https://status.domena.cz',
    }),
  });

  assert.equal(payload.error, true);
  assert.equal(payload.statusCode, 503);
  assert.equal(payload.uptimeKuma.state, 'MAINTENANCE');
  assert.equal(payload.service.statusPageUrl, 'https://status.domena.cz/');
  assert.equal(payload.requestUri, '/api/v1/items');
});
