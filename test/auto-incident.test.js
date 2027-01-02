import test from 'node:test';
import assert from 'node:assert/strict';
import { createAutoIncidentManager } from '../src/auto-incident.js';

const silentLogger = { debug() {}, info() {}, warn() {}, error() {} };

function makeConfig(overrides = {}) {
  return {
    uptimeKumaUrl: 'http://kuma:3001',
    uptimeKumaStatusPageSlug: 'general',
    uptimeKumaUsername: '',
    uptimeKumaPassword: '',
    uptimeKumaToken: '',
    uptimeKumaApiKey: '',
    uptimeKumaTimeoutMs: 3000,
    autoIncidentEnabled: true,
    autoIncidentDelayMs: 300000,
    autoIncidentResolveDelayMs: 60000,
    autoIncidentStyle: 'danger',
    autoIncidentTitlePrefix: '',
    autoIncidentIncludeMonitors: [],
    autoIncidentExcludeMonitors: [],
    autoIncidentAllowUnpinAllFallback: false,
    externalUptimeKumaUrl: '',
    externalUptimeKumaStatusPageSlug: '',
    externalUptimeKumaApiKey: '',
    externalUptimeKumaUsername: '',
    externalUptimeKumaPassword: '',
    externalUptimeKumaToken: '',
    externalUptimeKumaTimeoutMs: 8000,
    externalAutoIncidentIncludeMonitors: [],
    externalAutoIncidentExcludeMonitors: [],
    ...overrides,
  };
}

function makeFakeSocketClient() {
  const posts = [];
  const resolves = [];
  let nextId = 100;
  return {
    posts,
    resolves,
    postImpl: null,
    resolveImpl: null,
    async postIncident(target, payload) {
      posts.push({ target: target.name, payload });
      if (this.postImpl) return this.postImpl(target, payload);
      return { id: payload.id ?? nextId++ };
    },
    async resolveIncident(target, incidentId, payload) {
      resolves.push({ target: target.name, incidentId, payload });
      if (this.resolveImpl) return this.resolveImpl(target, incidentId, payload);
      return { method: 'editIncident', incident: { id: incidentId, ...payload, pin: false } };
    },
  };
}

test('auto-incident: stays disabled when flag is off or targets are missing', async () => {
  const fake = makeFakeSocketClient();
  const disabled = createAutoIncidentManager(makeConfig({ autoIncidentEnabled: false }), {
    socketClient: fake,
    logger: silentLogger,
  });
  const st1 = await disabled.evaluate([{ id: '1', name: 'App', status: 'DOWN' }], 0);
  assert.equal(st1.enabled, false);
  assert.equal(fake.posts.length, 0);

  const noSlug = createAutoIncidentManager(makeConfig({ uptimeKumaStatusPageSlug: '' }), {
    socketClient: fake,
    logger: silentLogger,
  });
  const st2 = await noSlug.evaluate([{ id: '1', name: 'App', status: 'DOWN' }], 0);
  assert.equal(st2.enabled, false);
  assert.equal(fake.posts.length, 0);
});

test('auto-incident: respects delayMs, PENDING, UP, MAINTENANCE, and updates in place for multi-service outages', async () => {
  const fake = makeFakeSocketClient();
  const manager = createAutoIncidentManager(makeConfig(), { socketClient: fake, logger: silentLogger });
  const t0 = 1_700_000_000_000;

  // PENDING does not start down timer
  await manager.evaluate([{ id: '1', name: 'Nextcloud', status: 'PENDING' }], t0);
  const stPending = await manager.evaluate([{ id: '1', name: 'Nextcloud', status: 'PENDING' }], t0 + 310000);
  assert.equal(stPending.downCount, 0);
  assert.equal(fake.posts.length, 0);

  // DOWN starts timer
  await manager.evaluate([{ id: '1', name: 'Nextcloud', status: 'DOWN' }], t0);
  // Short outage under 5 min -> no incident
  const stShort = await manager.evaluate([{ id: '1', name: 'Nextcloud', status: 'DOWN' }], t0 + 299999);
  assert.equal(stShort.downCount, 1);
  assert.equal(stShort.qualifiedCount, 0);
  assert.equal(fake.posts.length, 0);

  // PENDING must NOT cancel running timer for already-down monitor
  await manager.evaluate([{ id: '1', name: 'Nextcloud', status: 'PENDING' }], t0 + 300000);
  assert.equal(fake.posts.length, 1);
  assert.equal(fake.posts[0].payload.title, 'Výpadek služby Nextcloud');
  assert.equal('id' in fake.posts[0].payload, false);
  const savedId = fake.posts[0].payload.id ?? 100;

  // Second monitor (numeric id 0) goes down and qualifies -> updates in place with saved id
  await manager.evaluate(
    [
      { id: '1', name: 'Nextcloud', status: 'DOWN' },
      { id: 0, name: 'Grafana', status: 'DOWN' },
    ],
    t0 + 310000
  );
  // Not qualified yet -> no update
  assert.equal(fake.posts.length, 1);

  await manager.evaluate(
    [
      { id: '1', name: 'Nextcloud', status: 'DOWN' },
      { id: 0, name: 'Grafana', status: 'DOWN' },
    ],
    t0 + 610000
  );
  assert.equal(fake.posts.length, 2);
  assert.equal(fake.posts[1].payload.id, savedId);
  assert.equal(fake.posts[1].payload.title, 'Výpadek 2 služeb');
  assert.match(fake.posts[1].payload.content, /- Grafana/);
  assert.match(fake.posts[1].payload.content, /- Nextcloud/);

  // Partial recovery (Grafana -> MAINTENANCE clears its timer) -> updates in place back to single service
  await manager.evaluate(
    [
      { id: '1', name: 'Nextcloud', status: 'DOWN' },
      { id: 0, name: 'Grafana', status: 'MAINTENANCE' },
    ],
    t0 + 620000
  );
  assert.equal(fake.posts.length, 3);
  assert.equal(fake.posts[2].payload.id, savedId);
  assert.equal(fake.posts[2].payload.title, 'Výpadek služby Nextcloud');

  // Full recovery starts resolveDelayMs timer (60 s)
  await manager.evaluate([{ id: '1', name: 'Nextcloud', status: 'UP' }], t0 + 700000);
  assert.equal(fake.resolves.length, 0);
  await manager.evaluate([{ id: '1', name: 'Nextcloud', status: 'UP' }], t0 + 759999);
  assert.equal(fake.resolves.length, 0);

  const stResolved = await manager.evaluate([{ id: '1', name: 'Nextcloud', status: 'UP' }], t0 + 760000);
  assert.equal(fake.resolves.length, 1);
  assert.equal(fake.resolves[0].incidentId, savedId);
  assert.match(fake.resolves[0].payload.content, /Vyřešeno:/);
  assert.equal(stResolved.active, false);
  assert.equal(stResolved.targets[0].incidentId, null);
});

test('auto-incident: supports includeMonitors and excludeMonitors by id and case-insensitive name', async () => {
  const fake = makeFakeSocketClient();
  const manager = createAutoIncidentManager(
    makeConfig({
      autoIncidentIncludeMonitors: ['1', 'Wiki'],
      autoIncidentExcludeMonitors: ['wiki'],
    }),
    { socketClient: fake, logger: silentLogger }
  );
  const t0 = 1_700_000_000_000;
  const monitors = [
    { id: '1', name: 'Nextcloud', status: 'DOWN' },
    { id: '2', name: 'Wiki', status: 'DOWN' },
    { id: '3', name: 'Other', status: 'DOWN' },
  ];

  await manager.evaluate(monitors, t0);
  await manager.evaluate(monitors, t0 + 300000);

  assert.equal(fake.posts.length, 1);
  assert.equal(fake.posts[0].payload.title, 'Výpadek služby Nextcloud');
});

test('auto-incident: isolates multi-target failures, keeps separate IDs, and retries missing target', async () => {
  const fake = makeFakeSocketClient();
  let failExternalPost = true;
  let failExternalResolve = true;
  fake.postImpl = async (target, payload) => {
    if (target.name === 'external') {
      if (failExternalPost) throw new Error('external down');
      return { id: payload.id ?? 501 };
    }
    return { id: payload.id ?? 11 };
  };
  fake.resolveImpl = async (target, incidentId) => {
    if (target.name === 'external' && failExternalResolve) {
      throw new Error('external resolve failed');
    }
    return { method: 'editIncident', incident: { id: incidentId, pin: false } };
  };

  const manager = createAutoIncidentManager(
    makeConfig({
      externalUptimeKumaUrl: 'https://status.example.com',
      externalUptimeKumaStatusPageSlug: 'public',
      externalUptimeKumaApiKey: 'ext-key',
      uptimeKumaToken: 'local-jwt',
    }),
    { socketClient: fake, logger: silentLogger }
  );
  const t0 = 1_700_000_000_000;

  // Initial post: local succeeds (id=11), external fails
  await manager.evaluate([{ id: '1', name: 'API', status: 'DOWN' }], t0);
  const st1 = await manager.evaluate([{ id: '1', name: 'API', status: 'DOWN' }], t0 + 300000);
  assert.equal(st1.active, true);
  assert.equal(st1.targets.find((t) => t.name === 'local').incidentId, 11);
  assert.equal(st1.targets.find((t) => t.name === 'external').incidentId, null);
  assert.match(st1.lastError, /external down/);

  // External recovers -> next poll retries ONLY external without duplicating local
  failExternalPost = false;
  const st2 = await manager.evaluate([{ id: '1', name: 'API', status: 'DOWN' }], t0 + 315000);
  assert.equal(st2.lastError, null);
  assert.equal(st2.targets.find((t) => t.name === 'local').incidentId, 11);
  assert.equal(st2.targets.find((t) => t.name === 'external').incidentId, 501);
  assert.deepEqual(
    fake.posts.map((p) => p.target),
    ['local', 'external', 'external']
  );

  // Full recovery: local resolves (id=11), external fails -> stays active for external retry
  await manager.evaluate([{ id: '1', name: 'API', status: 'UP' }], t0 + 400000);
  const st3 = await manager.evaluate([{ id: '1', name: 'API', status: 'UP' }], t0 + 460000);
  assert.equal(st3.active, true);
  assert.equal(st3.targets.find((t) => t.name === 'local').incidentId, null);
  assert.equal(st3.targets.find((t) => t.name === 'external').incidentId, 501);
  assert.match(st3.lastError, /external resolve failed/);

  // External resolve succeeds on retry -> clears active state without re-resolving local
  failExternalResolve = false;
  const st4 = await manager.evaluate([{ id: '1', name: 'API', status: 'UP' }], t0 + 475000);
  assert.equal(st4.active, false);
  assert.equal(st4.lastError, null);
  assert.deepEqual(
    fake.resolves.map((r) => [r.target, r.incidentId]),
    [
      ['local', 11],
      ['external', 501],
      ['external', 501],
    ]
  );
});

test('auto-incident: serializes concurrent evaluate() calls so no duplicate incident is created', async () => {
  const fake = makeFakeSocketClient();
  fake.postImpl = async (_target, payload) => {
    await new Promise((resolve) => setTimeout(resolve, 30));
    return { id: payload.id ?? 77 };
  };

  const manager = createAutoIncidentManager(makeConfig(), { socketClient: fake, logger: silentLogger });
  const t0 = 1_700_000_000_000;
  const down = [{ id: '1', name: 'Nextcloud', status: 'DOWN' }];

  await manager.evaluate(down, t0);
  await Promise.all([
    manager.evaluate(down, t0 + 300000),
    manager.evaluate(down, t0 + 301000),
  ]);

  assert.equal(fake.posts.length, 1);
  assert.equal(fake.posts[0].payload.id, undefined);
});

test('auto-incident: external target inherits local filters when custom external filters are empty', async () => {
  const fake = makeFakeSocketClient();
  const manager = createAutoIncidentManager(
    makeConfig({
      autoIncidentIncludeMonitors: ['Jellyfin'],
      externalUptimeKumaUrl: 'https://status.example.com',
      externalUptimeKumaStatusPageSlug: 'overview',
    }),
    { socketClient: fake, logger: silentLogger }
  );
  const t0 = 1_700_000_000_000;
  const monitors = [
    { id: '1', name: 'Jellyfin', status: 'DOWN' },
    { id: '2', name: 'test.home', status: 'DOWN' },
  ];

  await manager.evaluate(monitors, t0);
  const st = await manager.evaluate(monitors, t0 + 300000);
  assert.equal(fake.posts.length, 2);
  assert.deepEqual(
    fake.posts.map((p) => [p.target, p.payload.title]),
    [
      ['local', 'Výpadek služby Jellyfin'],
      ['external', 'Výpadek služby Jellyfin'],
    ]
  );
  assert.equal(st.targets.find((t) => t.name === 'local').active, true);
  assert.equal(st.targets.find((t) => t.name === 'external').active, true);
});

test('auto-incident: independent external whitelist keeps internal monitors local and resolves independently', async () => {
  const fake = makeFakeSocketClient();
  const manager = createAutoIncidentManager(
    makeConfig({
      externalUptimeKumaUrl: 'https://status.example.com',
      externalUptimeKumaStatusPageSlug: 'overview',
      externalAutoIncidentIncludeMonitors: ['Jellyfin', 'Headscale'],
    }),
    { socketClient: fake, logger: silentLogger }
  );
  const t0 = 1_700_000_000_000;

  // 1. Internal monitor test.home goes down -> incident ONLY on local
  await manager.evaluate([{ id: '1', name: 'test.home', status: 'DOWN' }], t0);
  const st1 = await manager.evaluate([{ id: '1', name: 'test.home', status: 'DOWN' }], t0 + 300000);
  assert.equal(fake.posts.length, 1);
  assert.equal(fake.posts[0].target, 'local');
  assert.equal(fake.posts[0].payload.title, 'Výpadek služby test.home');
  assert.equal(st1.targets.find((t) => t.name === 'local').active, true);
  assert.equal(st1.targets.find((t) => t.name === 'external').active, false);
  assert.equal(st1.targets.find((t) => t.name === 'external').title, null);

  // 2. Jellyfin also goes down -> local updates to 2 services, external creates incident ONLY for Jellyfin
  await manager.evaluate(
    [
      { id: '1', name: 'test.home', status: 'DOWN' },
      { id: '2', name: 'Jellyfin', status: 'DOWN' },
    ],
    t0 + 310000
  );
  const st2 = await manager.evaluate(
    [
      { id: '1', name: 'test.home', status: 'DOWN' },
      { id: '2', name: 'Jellyfin', status: 'DOWN' },
    ],
    t0 + 610000
  );
  assert.equal(fake.posts.length, 3);
  assert.deepEqual(
    fake.posts.slice(1).map((p) => [p.target, p.payload.title]),
    [
      ['local', 'Výpadek 2 služeb'],
      ['external', 'Výpadek služby Jellyfin'],
    ]
  );
  assert.ok(!fake.posts[2].payload.content.includes('test.home'));
  assert.equal(st2.targets.find((t) => t.name === 'external').title, 'Výpadek služby Jellyfin');

  // 3. Jellyfin recovers while test.home remains down -> local updates back to test.home, external resolves independently
  await manager.evaluate(
    [
      { id: '1', name: 'test.home', status: 'DOWN' },
      { id: '2', name: 'Jellyfin', status: 'UP' },
    ],
    t0 + 700000
  );
  assert.equal(fake.resolves.length, 0);

  const st3 = await manager.evaluate(
    [
      { id: '1', name: 'test.home', status: 'DOWN' },
      { id: '2', name: 'Jellyfin', status: 'UP' },
    ],
    t0 + 760000
  );
  assert.equal(fake.resolves.length, 1);
  assert.equal(fake.resolves[0].target, 'external');
  assert.equal(st3.active, true);
  assert.equal(st3.targets.find((t) => t.name === 'local').active, true);
  assert.equal(st3.targets.find((t) => t.name === 'local').title, 'Výpadek služby test.home');
  assert.equal(st3.targets.find((t) => t.name === 'external').active, false);
  assert.equal(st3.targets.find((t) => t.name === 'external').incidentId, null);
});

test('auto-incident: supports independent external blacklist and external-only monitor', async () => {
  // Independent external blacklist
  const fakeExcl = makeFakeSocketClient();
  const mgrExcl = createAutoIncidentManager(
    makeConfig({
      externalUptimeKumaUrl: 'https://status.example.com',
      externalUptimeKumaStatusPageSlug: 'overview',
      externalAutoIncidentExcludeMonitors: ['test.home'],
    }),
    { socketClient: fakeExcl, logger: silentLogger }
  );
  const t0 = 1_700_000_000_000;
  const bothDown = [
    { id: '1', name: 'test.home', status: 'DOWN' },
    { id: '2', name: 'Headscale', status: 'DOWN' },
  ];
  await mgrExcl.evaluate(bothDown, t0);
  await mgrExcl.evaluate(bothDown, t0 + 300000);
  assert.deepEqual(
    fakeExcl.posts.map((p) => [p.target, p.payload.title]),
    [
      ['local', 'Výpadek 2 služeb'],
      ['external', 'Výpadek služby Headscale'],
    ]
  );

  // Monitor excluded on local but explicitly included on external
  const fakeExtOnly = makeFakeSocketClient();
  const mgrExtOnly = createAutoIncidentManager(
    makeConfig({
      autoIncidentExcludeMonitors: ['Headscale'],
      externalUptimeKumaUrl: 'https://status.example.com',
      externalUptimeKumaStatusPageSlug: 'overview',
      externalAutoIncidentIncludeMonitors: ['Headscale'],
    }),
    { socketClient: fakeExtOnly, logger: silentLogger }
  );
  await mgrExtOnly.evaluate([{ id: '2', name: 'Headscale', status: 'DOWN' }], t0);
  const stExtOnly = await mgrExtOnly.evaluate([{ id: '2', name: 'Headscale', status: 'DOWN' }], t0 + 300000);
  assert.deepEqual(
    fakeExtOnly.posts.map((p) => [p.target, p.payload.title]),
    [['external', 'Výpadek služby Headscale']]
  );
  assert.equal(stExtOnly.targets.find((t) => t.name === 'local').active, false);
  assert.equal(stExtOnly.targets.find((t) => t.name === 'external').active, true);
});
