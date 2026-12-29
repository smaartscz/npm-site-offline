import { spawn } from 'node:child_process';

const DEMO_PORT = process.env.DEMO_PORT || '18088';
const BASE_URL = `http://127.0.0.1:${DEMO_PORT}`;

const proc = spawn(process.execPath, ['scripts/demo-local.js'], {
  env: { ...process.env, DEMO_PORT },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let stderrBuffer = '';
proc.stderr.on('data', (chunk) => {
  stderrBuffer += chunk.toString();
});

try {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Demo startup timeout on port ${DEMO_PORT}. stderr: ${stderrBuffer}`)),
      10000
    );
    proc.stdout.on('data', (chunk) => {
      if (chunk.toString().includes(DEMO_PORT)) {
        clearTimeout(timer);
        resolve();
      }
    });
    proc.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Demo exited early with code ${code}. stderr: ${stderrBuffer}`));
    });
  });

  const checks = [
    ['/', 200, /Lokální demo/, false],
    ['/nextcloud', 502, /Nextcloud je momentálně nedostupná[\s\S]*Kernel panic[\s\S]*uptime-bar[\s\S]*91\.2%/, true],
    ['/grafana', 504, /Běží, chyba na proxy \(UP\)[\s\S]*100%/, true],
    ['/plex', 503, /Plex Media Server je v plánované údržbě/, true],
    ['/wiki', 502, /Ověřuje se \(PENDING\)/, true],
    ['/neznama', 502, /Home Assistant dočasně neodpovídá/, true],
    ['/json', 502, /"statusCode": 502[\s\S]*"title": "Kernel panic"/, true],
  ];

  for (const [reqPath, expectedStatus, pattern, requireNoStore] of checks) {
    const res = await fetch(`${BASE_URL}${reqPath}`);
    const body = await res.text();
    if (res.status !== expectedStatus) {
      throw new Error(`${reqPath}: expected HTTP ${expectedStatus}, got HTTP ${res.status}`);
    }
    if (!pattern.test(body)) {
      throw new Error(`${reqPath}: response body did not match ${pattern}`);
    }
    if (requireNoStore) {
      const cacheControl = res.headers.get('cache-control') || '';
      if (!cacheControl.includes('no-store')) {
        throw new Error(`${reqPath}: missing Cache-Control: no-store (got "${cacheControl}")`);
      }
    }
    console.log(`OK ${reqPath} -> HTTP ${res.status}`);
  }
} finally {
  if (!proc.killed) {
    proc.kill();
  }
}
