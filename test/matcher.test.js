import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findManualMapping,
  humanizeHostname,
  normalizeHost,
  resolveServiceStatus,
} from '../src/matcher.js';

const SAMPLE_MONITORS = [
  {
    id: '1',
    name: 'Nextcloud',
    type: 'http',
    urlHostname: 'nextcloud.domena.cz',
    hostname: null,
    status: 'DOWN',
    responseTimeMs: null,
    certDaysRemaining: 30,
    certIsValid: true,
  },
  {
    id: '2',
    name: 'Web Ping',
    type: 'ping',
    urlHostname: null,
    hostname: 'blog.domena.cz',
    status: 'UP',
    responseTimeMs: 5,
    certDaysRemaining: null,
    certIsValid: null,
  },
  {
    id: '3',
    name: 'Web HTTP',
    type: 'http',
    urlHostname: 'blog.domena.cz',
    hostname: null,
    status: 'DOWN',
    responseTimeMs: null,
    certDaysRemaining: 10,
    certIsValid: true,
  },
  {
    id: '4',
    name: 'Plex (TCP 32400)',
    type: 'port',
    urlHostname: null,
    hostname: '192.168.1.50',
    status: 'MAINTENANCE',
    responseTimeMs: null,
    certDaysRemaining: null,
    certIsValid: null,
  },
  {
    id: '5',
    name: 'Wiki',
    type: 'http',
    urlHostname: 'www.wiki.domena.cz',
    hostname: null,
    status: 'PENDING',
    responseTimeMs: 420,
    certDaysRemaining: null,
    certIsValid: null,
  },
  {
    id: '6',
    name: 'custom-app.domena.cz',
    type: 'push',
    urlHostname: null,
    hostname: null,
    status: 'UP',
    responseTimeMs: null,
    certDaysRemaining: null,
    certIsValid: null,
  },
];

test('normalizeHost handles ports, uppercase, trailing dot, IPv6, comma-separated, unsafe chars', () => {
  assert.equal(normalizeHost('Nextcloud.Domena.CZ:443.'), 'nextcloud.domena.cz');
  assert.equal(normalizeHost('app1.domena.cz, proxy.internal'), 'app1.domena.cz');
  assert.equal(normalizeHost('[::1]:8080'), '::1');
  assert.equal(normalizeHost('bad<script>.domena.cz'), 'badscript.domena.cz');
  assert.equal(normalizeHost(''), '');
});

test('humanizeHostname produces friendly fallback names', () => {
  assert.equal(humanizeHostname('home-assistant.domena.cz'), 'Home Assistant');
  assert.equal(humanizeHostname('www.nextcloud.domena.cz'), 'Nextcloud');
  assert.equal(humanizeHostname('example.cz'), 'Example');
  assert.equal(humanizeHostname('10.0.0.5'), '10.0.0.5');
  assert.equal(humanizeHostname(''), 'Neznámá služba');
});

test('findManualMapping prefers exact match and longest wildcard suffix', () => {
  const servicesMap = {
    hosts: {
      '*.domena.cz': { displayName: 'Obecná doména' },
      '*.dev.domena.cz': { displayName: 'Dev prostředí' },
      'api.dev.domena.cz': { displayName: 'Dev API' },
    },
  };

  assert.equal(findManualMapping('api.dev.domena.cz', servicesMap).displayName, 'Dev API');
  assert.equal(findManualMapping('app.dev.domena.cz', servicesMap).displayName, 'Dev prostředí');
  assert.equal(findManualMapping('other.domena.cz', servicesMap).displayName, 'Obecná doména');
  assert.equal(findManualMapping('domena.cz', servicesMap), null);
});

test('resolveServiceStatus matches manually by monitorName and monitorId', () => {
  const servicesMap = {
    hosts: {
      'plex.domena.cz': { displayName: 'Plex Media', monitorName: 'Plex (TCP 32400)' },
      'nc.domena.cz': { displayName: 'Můj Cloud', monitorId: '1' },
    },
  };
  const kumaSnapshot = {
    configured: true,
    monitors: SAMPLE_MONITORS,
    lastSuccessAt: '2026-12-29T12:00:00.000Z',
    ageMs: 2000,
    isStale: false,
    lastError: null,
  };

  const plex = resolveServiceStatus({ host: 'plex.domena.cz', servicesMap, kumaSnapshot });
  assert.equal(plex.matchSource, 'manual');
  assert.equal(plex.displayName, 'Plex Media');
  assert.equal(plex.state, 'MAINTENANCE');

  const nc = resolveServiceStatus({ host: 'nc.domena.cz', servicesMap, kumaSnapshot });
  assert.equal(nc.matchSource, 'manual');
  assert.equal(nc.displayName, 'Můj Cloud');
  assert.equal(nc.state, 'DOWN');
});

test('resolveServiceStatus auto-matches preferring HTTP, handles www stripping and exact name', () => {
  const kumaSnapshot = {
    configured: true,
    monitors: SAMPLE_MONITORS,
    lastSuccessAt: '2026-12-29T12:00:00.000Z',
    ageMs: 1000,
    isStale: false,
    lastError: null,
  };

  const blog = resolveServiceStatus({ host: 'blog.domena.cz', servicesMap: { hosts: {} }, kumaSnapshot });
  assert.equal(blog.matchSource, 'auto');
  assert.equal(blog.monitor.id, '3'); // HTTP preferred over ping
  assert.equal(blog.state, 'DOWN');

  const wiki = resolveServiceStatus({ host: 'wiki.domena.cz', servicesMap: { hosts: {} }, kumaSnapshot });
  assert.equal(wiki.matchSource, 'auto');
  assert.equal(wiki.state, 'PENDING');

  const custom = resolveServiceStatus({ host: 'custom-app.domena.cz', servicesMap: { hosts: {} }, kumaSnapshot });
  assert.equal(custom.matchSource, 'auto');
  assert.equal(custom.state, 'UP');
});

test('resolveServiceStatus distinguishes UNMONITORED vs MONITORING_UNAVAILABLE', () => {
  const unmonitored = resolveServiceStatus({
    host: 'new-service.domena.cz',
    servicesMap: { hosts: {} },
    kumaSnapshot: {
      configured: true,
      monitors: SAMPLE_MONITORS,
      lastSuccessAt: '2026-12-29T12:00:00.000Z',
      ageMs: 5000,
      isStale: false,
      lastError: null,
    },
  });
  assert.equal(unmonitored.state, 'UNMONITORED');
  assert.equal(unmonitored.displayName, 'New Service');
  assert.equal(unmonitored.matchSource, 'fallback');

  const unavailable = resolveServiceStatus({
    host: 'nextcloud.domena.cz',
    servicesMap: { hosts: {} },
    kumaSnapshot: {
      configured: true,
      monitors: [],
      lastSuccessAt: null,
      ageMs: null,
      isStale: true,
      lastError: 'Connection refused',
    },
  });
  assert.equal(unavailable.state, 'MONITORING_UNAVAILABLE');
  assert.equal(unavailable.displayName, 'Nextcloud');
});
