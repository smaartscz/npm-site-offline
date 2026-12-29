import test from 'node:test';
import assert from 'node:assert/strict';
import { parseUptimeKumaMetrics } from '../src/metrics-parser.js';

test('parseUptimeKumaMetrics parses status, response time, and TLS cert metrics', () => {
  const sample = `
# HELP monitor_status Monitor Status
# TYPE monitor_status gauge
monitor_status{monitor_id="1",monitor_name="Nextcloud \\"Prod\\"",monitor_type="http",monitor_url="https://Cloud.Domena.CZ:8443/login",monitor_hostname="null",monitor_port="null"} 0
monitor_response_time{monitor_id="1",monitor_name="Nextcloud \\"Prod\\"",monitor_type="http",monitor_url="https://Cloud.Domena.CZ:8443/login",monitor_hostname="null",monitor_port="null"} -1
monitor_cert_days_remaining{monitor_id="1",monitor_name="Nextcloud \\"Prod\\"",monitor_type="http",monitor_url="https://Cloud.Domena.CZ:8443/login",monitor_hostname="null",monitor_port="null"} 42
monitor_cert_is_valid{monitor_id="1",monitor_name="Nextcloud \\"Prod\\"",monitor_type="http",monitor_url="https://Cloud.Domena.CZ:8443/login",monitor_hostname="null",monitor_port="null"} 1

monitor_status{monitor_id="2",monitor_name="Grafana",monitor_type="http",monitor_url="https://grafana.domena.cz",monitor_hostname="null",monitor_port="null"} 1
monitor_response_time{monitor_id="2",monitor_name="Grafana",monitor_type="http",monitor_url="https://grafana.domena.cz",monitor_hostname="null",monitor_port="null"} 37.8

monitor_status{monitor_id="3",monitor_name="Plex",monitor_type="port",monitor_url="https://",monitor_hostname="192.168.1.10",monitor_port="32400"} 3
monitor_status{monitor_id="4",monitor_name="Wiki",monitor_type="http",monitor_url="https://wiki.domena.cz",monitor_hostname="null",monitor_port="null"} 2
`;

  const monitors = parseUptimeKumaMetrics(sample);
  assert.equal(monitors.length, 4);

  const nextcloud = monitors.find((m) => m.id === '1');
  assert.ok(nextcloud);
  assert.equal(nextcloud.name, 'Nextcloud "Prod"');
  assert.equal(nextcloud.status, 'DOWN');
  assert.equal(nextcloud.urlHostname, 'cloud.domena.cz');
  assert.equal(nextcloud.hostname, null);
  assert.equal(nextcloud.port, null);
  assert.equal(nextcloud.responseTimeMs, null); // -1 ignored
  assert.equal(nextcloud.certDaysRemaining, 42);
  assert.equal(nextcloud.certIsValid, true);

  const grafana = monitors.find((m) => m.id === '2');
  assert.equal(grafana.status, 'UP');
  assert.equal(grafana.responseTimeMs, 38);

  const plex = monitors.find((m) => m.id === '3');
  assert.equal(plex.status, 'MAINTENANCE');
  assert.equal(plex.url, null);
  assert.equal(plex.urlHostname, null);
  assert.equal(plex.hostname, '192.168.1.10');
  assert.equal(plex.port, '32400');

  const wiki = monitors.find((m) => m.id === '4');
  assert.equal(wiki.status, 'PENDING');
});

test('parseUptimeKumaMetrics handles monitors without monitor_id and escaped backslashes', () => {
  const sample = `
monitor_status{monitor_name="Core\\\\App",monitor_type="http",monitor_url="http://app.local/",monitor_hostname="null",monitor_port="null"} 1
monitor_response_time{monitor_name="Core\\\\App",monitor_type="http",monitor_url="http://app.local/",monitor_hostname="null",monitor_port="null"} 12
`;

  const monitors = parseUptimeKumaMetrics(sample);
  assert.equal(monitors.length, 1);
  assert.equal(monitors[0].id, null);
  assert.equal(monitors[0].name, 'Core\\App');
  assert.equal(monitors[0].status, 'UP');
  assert.equal(monitors[0].responseTimeMs, 12);
});

test('parseUptimeKumaMetrics returns empty list for empty or invalid input', () => {
  assert.deepEqual(parseUptimeKumaMetrics(''), []);
  assert.deepEqual(parseUptimeKumaMetrics('# just comments\nunknown_metric{a="b"} 1'), []);
  assert.deepEqual(parseUptimeKumaMetrics(null), []);
});
