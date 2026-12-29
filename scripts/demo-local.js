import http from 'node:http';
import { createLogger, loadConfig } from '../src/config.js';
import { createKumaClient } from '../src/kuma-client.js';
import { createAppServer } from '../src/server.js';

const DEMO_API_KEY = 'demo-api-key';
const DEMO_METRICS = `# HELP monitor_status Monitor Status (1 = UP, 0 = DOWN, 2 = PENDING, 3 = MAINTENANCE)
# TYPE monitor_status gauge
monitor_status{monitor_id="1",monitor_name="Nextcloud",monitor_type="http",monitor_url="https://nextcloud.domena.cz",monitor_hostname="null",monitor_port="null"} 0
monitor_status{monitor_id="2",monitor_name="Grafana",monitor_type="http",monitor_url="https://grafana.domena.cz/login",monitor_hostname="null",monitor_port="null"} 1
monitor_status{monitor_id="3",monitor_name="Plex (TCP 32400)",monitor_type="port",monitor_url="https://",monitor_hostname="192.168.1.50",monitor_port="32400"} 3
monitor_status{monitor_id="4",monitor_name="Wiki",monitor_type="http",monitor_url="https://wiki.domena.cz",monitor_hostname="null",monitor_port="null"} 2
# HELP monitor_response_time Monitor Response Time (ms)
# TYPE monitor_response_time gauge
monitor_response_time{monitor_id="1",monitor_name="Nextcloud",monitor_type="http",monitor_url="https://nextcloud.domena.cz",monitor_hostname="null",monitor_port="null"} -1
monitor_response_time{monitor_id="2",monitor_name="Grafana",monitor_type="http",monitor_url="https://grafana.domena.cz/login",monitor_hostname="null",monitor_port="null"} 42
monitor_response_time{monitor_id="3",monitor_name="Plex (TCP 32400)",monitor_type="port",monitor_url="https://",monitor_hostname="192.168.1.50",monitor_port="32400"} 0
monitor_response_time{monitor_id="4",monitor_name="Wiki",monitor_type="http",monitor_url="https://wiki.domena.cz",monitor_hostname="null",monitor_port="null"} 890
# HELP monitor_cert_days_remaining TLS Cert Days Remaining
# TYPE monitor_cert_days_remaining gauge
monitor_cert_days_remaining{monitor_id="1",monitor_name="Nextcloud",monitor_type="http",monitor_url="https://nextcloud.domena.cz",monitor_hostname="null",monitor_port="null"} 58
monitor_cert_days_remaining{monitor_id="2",monitor_name="Grafana",monitor_type="http",monitor_url="https://grafana.domena.cz/login",monitor_hostname="null",monitor_port="null"} 9
monitor_cert_days_remaining{monitor_id="4",monitor_name="Wiki",monitor_type="http",monitor_url="https://wiki.domena.cz",monitor_hostname="null",monitor_port="null"} 73
# HELP monitor_cert_is_valid TLS Cert Validity
# TYPE monitor_cert_is_valid gauge
monitor_cert_is_valid{monitor_id="1",monitor_name="Nextcloud",monitor_type="http",monitor_url="https://nextcloud.domena.cz",monitor_hostname="null",monitor_port="null"} 1
monitor_cert_is_valid{monitor_id="2",monitor_name="Grafana",monitor_type="http",monitor_url="https://grafana.domena.cz/login",monitor_hostname="null",monitor_port="null"} 1
`;

function makeDemoHeartbeats(statuses, basePing = 35) {
  const now = Date.now();
  return statuses.map((status, idx) => {
    const t = new Date(now - (statuses.length - 1 - idx) * 60000);
    const ts = t.toISOString().replace('T', ' ').slice(0, 23);
    return {
      status,
      time: ts,
      ping: status === 1 ? basePing + (idx % 7) * 3 : status === 2 ? 420 : null,
      msg: status === 0 ? 'Connection refused' : status === 3 ? 'Maintenance' : '',
    };
  });
}

const DEMO_STATUS_PAGE = {
  config: { slug: 'default', title: 'Homelab Status' },
  incident: {
    id: 1,
    style: 'danger',
    title: 'Kernel panic',
    content: 'OMV hlásí po updatu kernel panic. Probíhá obnova z předchozího jádra.',
    pin: 1,
    active: 1,
    createdDate: '2026-12-29 14:12:00',
    lastUpdatedDate: '2026-12-29 15:05:43',
  },
  publicGroupList: [
    {
      id: 1,
      name: 'Služby',
      monitorList: [
        { id: 1, name: 'Nextcloud' },
        { id: 2, name: 'Grafana' },
        { id: 3, name: 'Plex (TCP 32400)' },
        { id: 4, name: 'Wiki' },
      ],
    },
  ],
  maintenanceList: [],
};

const DEMO_HEARTBEATS = {
  heartbeatList: {
    1: makeDemoHeartbeats([...Array(40).fill(1), 2, 0, 0, 0, 0], 48),
    2: makeDemoHeartbeats(Array(45).fill(1), 32),
    3: makeDemoHeartbeats([...Array(41).fill(1), 3, 3, 3, 3], 12),
    4: makeDemoHeartbeats([...Array(43).fill(1), 2, 2], 65),
  },
  uptimeList: {
    '1_24': 0.912,
    '2_24': 1.0,
    '3_24': 0.996,
    '4_24': 0.978,
  },
};

const DEMO_SERVICES_MAP = {
  hosts: {
    'plex.domena.cz': {
      displayName: 'Plex Media Server',
      monitorName: 'Plex (TCP 32400)',
      description: 'Multimediální server v domácí síti (ruční mapování na TCP monitor).',
      statusPageUrl: 'https://status.domena.cz/status/main',
    },
    'grafana.domena.cz': {
      displayName: 'Grafana',
      monitorId: '2',
      description: 'Dashboardy a metriky infrastruktury.',
    },
  },
};

function listenAsync(server, port, host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      resolve(server.address());
    });
  });
}

async function main() {
  const logger = createLogger('info');

  // 1. Mock Uptime Kuma /metrics + public Status Page API server
  const mockKuma = http.createServer((req, res) => {
    if (req.url === '/api/status-page/default') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(DEMO_STATUS_PAGE));
      return;
    }
    if (req.url === '/api/status-page/heartbeat/default') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(DEMO_HEARTBEATS));
      return;
    }
    if (req.url !== '/metrics') {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const expectedAuth = `Basic ${Buffer.from(`:${DEMO_API_KEY}`).toString('base64')}`;
    if (req.headers.authorization !== expectedAuth) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Uptime Kuma"' });
      res.end('Unauthorized');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' });
    res.end(DEMO_METRICS);
  });
  const kumaAddr = await listenAsync(mockKuma, 0);
  const kumaUrl = `http://127.0.0.1:${kumaAddr.port}`;

  // 2. Real npm-error-page service scraping mock Uptime Kuma
  const config = loadConfig({
    PORT: '0',
    HOST: '127.0.0.1',
    UPTIME_KUMA_URL: kumaUrl,
    UPTIME_KUMA_API_KEY: DEMO_API_KEY,
    UPTIME_KUMA_STATUS_PAGE_SLUG: 'default',
    POLL_INTERVAL_MS: '15000',
    UPTIME_KUMA_TIMEOUT_MS: '2000',
    AUTO_RELOAD_SECONDS: '30',
    STATUS_PAGE_URL: 'https://status.domena.cz',
    ENABLE_PREVIEW_ENDPOINT: 'true',
    ENABLE_STATUS_API: 'true',
  });

  const kumaClient = createKumaClient(config, { logger });
  await kumaClient.refresh();
  kumaClient.start();

  const errorService = createAppServer({
    config,
    kumaClient,
    getServicesMap: () => DEMO_SERVICES_MAP,
  });
  const errorAddr = await listenAsync(errorService, 0);
  const errorServiceUrl = `http://127.0.0.1:${errorAddr.port}`;

  // 3. Mock NPM reverse proxy on http://127.0.0.1:8088 (preserving real HTTP 502/503/504 status codes)
  const demoPort = Number.parseInt(process.env.DEMO_PORT || '8088', 10);
  const scenarios = [
    { path: '/nextcloud', host: 'nextcloud.domena.cz', code: 502, label: 'Nextcloud (DOWN · 502)' },
    { path: '/grafana', host: 'grafana.domena.cz', code: 504, label: 'Grafana (UP → chyba proxy · 504 · cert 9 dní)' },
    { path: '/plex', host: 'plex.domena.cz', code: 503, label: 'Plex (MAINTENANCE · ruční mapování · 503)' },
    { path: '/wiki', host: 'wiki.domena.cz', code: 502, label: 'Wiki (PENDING · 502)' },
    { path: '/neznama', host: 'home-assistant.domena.cz', code: 502, label: 'Home Assistant (UNMONITORED · fallback název · 502)' },
  ];

  const mockNpm = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://127.0.0.1:${demoPort}`);

    if (url.pathname === '/') {
      const links = scenarios
        .map(
          (s) =>
            `<li><a href="${s.path}">${s.label}</a> — <code>${s.host}</code></li>`
        )
        .join('\n');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
<html lang="cs">
<head>
  <meta charset="utf-8">
  <meta name="color-scheme" content="dark">
  <title>Lokální demo · npm-site-offline</title>
  <style>
    :root { color-scheme: dark; }
    body { font-family: system-ui, sans-serif; background: #0b0f17; color: #f1f5f9; max-width: 44rem; margin: 2rem auto; padding: 0 1.25rem; line-height: 1.6; }
    a { color: #7dd3fc; }
    code { background: #1e293b; padding: 0.1rem 0.35rem; border-radius: 5px; }
    li { margin-bottom: 0.5rem; }
  </style>
</head>
<body>
  <h1>Lokální demo: Nginx Proxy Manager error stránky</h1>
  <p>Každý odkaz simuluje interní subrequest z NPM a vrací skutečný HTTP status kód (<code>502</code> / <code>503</code> / <code>504</code>) bez redirectu.</p>
  <ul>
    ${links}
    <li><a href="/json">JSON API odpověď (simulace Accept: application/json)</a></li>
  </ul>
  <p>Interní služba běží na <code>${errorServiceUrl}</code> · Mock Uptime Kuma na <code>${kumaUrl}</code>.</p>
</body>
</html>`);
      return;
    }

    if (url.pathname === '/json') {
      const upstream = await fetch(`${errorServiceUrl}/error/502`, {
        headers: {
          'X-Forwarded-Host': 'nextcloud.domena.cz',
          'X-Original-URI': '/ocs/v2.php/apps/files',
          Accept: 'application/json',
        },
      });
      const body = await upstream.text();
      res.writeHead(502, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      });
      res.end(body);
      return;
    }

    const match = scenarios.find((s) => s.path === url.pathname);
    if (!match) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const upstream = await fetch(`${errorServiceUrl}/error/${match.code}`, {
      headers: {
        'X-Forwarded-Host': match.host,
        'X-Original-URI': url.pathname,
        Accept: 'text/html',
      },
    });
    const body = await upstream.text();
    res.writeHead(match.code, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'X-Robots-Tag': 'noindex, nofollow',
    });
    res.end(body);
  });

  await listenAsync(mockNpm, demoPort);

  console.log('\n=== Lokální demo je spuštěno ===');
  console.log(`Otevři v prohlížeči:  http://127.0.0.1:${demoPort}/`);
  console.log(`Healthcheck služby:   ${errorServiceUrl}/healthz`);
  console.log(`Mock Uptime Kuma:     ${kumaUrl}/metrics`);
  console.log('Pro ukončení stiskni Ctrl+C.\n');

  const closeAll = () => {
    kumaClient.stop();
    mockNpm.close();
    errorService.close();
    mockKuma.close();
    process.exit(0);
  };
  process.on('SIGINT', closeAll);
  process.on('SIGTERM', closeAll);
}

main().catch((err) => {
  console.error('Demo se nepodařilo spustit:', err);
  process.exit(1);
});
