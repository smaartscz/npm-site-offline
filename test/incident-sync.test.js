import test from 'node:test';
import assert from 'node:assert/strict';
import { createIncidentSyncManager } from '../src/incident-sync.js';

const silentLogger = { debug() {}, info() {}, warn() {}, error() {} };

function makeConfig(overrides = {}) {
  return {
    uptimeKumaUrl: 'http://kuma:3001',
    uptimeKumaStatusPageSlug: 'general',
    incidentSyncEnabled: true,
    externalUptimeKumaUrl: 'https://status.example.com',
    externalUptimeKumaStatusPageSlug: 'public',
    externalUptimeKumaApiKey: '',
    externalUptimeKumaUsername: '',
    externalUptimeKumaPassword: '',
    externalUptimeKumaToken: '',
    externalUptimeKumaTimeoutMs: 5000,
    autoIncidentAllowUnpinAllFallback: false,
    ...overrides,
  };
}

function makeFakeSocketClient() {
  const posts = [];
  const resolves = [];
  let nextId = 500;
  return {
    posts,
    resolves,
    postImpl: null,
    resolveImpl: null,
    async postIncident(target, payload) {
      posts.push({ target: target.name, slug: target.slug, payload });
      if (this.postImpl) return this.postImpl(target, payload);
      return { id: payload.id ?? nextId++ };
    },
    async resolveIncident(target, incidentId, payload) {
      resolves.push({ target: target.name, slug: target.slug, incidentId, payload });
      if (this.resolveImpl) return this.resolveImpl(target, incidentId, payload);
      return { method: 'editIncident', incident: { id: incidentId, ...payload, pin: false } };
    },
  };
}

function makeFetchReturning(payload, { ok = true, status = 200 } = {}) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return {
      ok,
      status,
      async json() {
        return payload;
      },
    };
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

test('incident-sync: stays disabled when flag is off or required config is missing', async () => {
  const fake = makeFakeSocketClient();
  const fetchImpl = makeFetchReturning({ incidents: [] });

  const off = createIncidentSyncManager(makeConfig({ incidentSyncEnabled: false }), {
    socketClient: fake,
    fetchImpl,
    logger: silentLogger,
  });
  const st1 = await off.sync([{ id: '1', title: 'Test', content: 'Body', style: 'warning' }]);
  assert.equal(st1.enabled, false);
  assert.equal(fake.posts.length, 0);

  const missingExt = createIncidentSyncManager(makeConfig({ externalUptimeKumaUrl: '' }), {
    socketClient: fake,
    fetchImpl,
    logger: silentLogger,
  });
  const st2 = await missingExt.sync([{ id: '1', title: 'Test', content: 'Body', style: 'warning' }]);
  assert.equal(st2.enabled, false);
  assert.equal(fake.posts.length, 0);

  const missingLocalSlug = createIncidentSyncManager(makeConfig({ uptimeKumaStatusPageSlug: '' }), {
    socketClient: fake,
    fetchImpl,
    logger: silentLogger,
  });
  const st3 = await missingLocalSlug.sync([{ id: '1', title: 'Test', content: 'Body', style: 'warning' }]);
  assert.equal(st3.enabled, false);
  assert.equal(fake.posts.length, 0);
});

test('incident-sync: creates, updates in place, and unpins multiple manual incidents including title-only', async () => {
  const fake = makeFakeSocketClient();
  const fetchImpl = makeFetchReturning({ incidents: [] });
  const manager = createIncidentSyncManager(makeConfig(), {
    socketClient: fake,
    fetchImpl,
    logger: silentLogger,
  });

  // 1. Create two incidents (second has empty content -> falls back to title)
  const st1 = await manager.sync([
    { id: '10', title: 'Údržba NAS', content: 'Probíhá výměna disku.', style: 'info' },
    { id: '11', title: 'Krátké upozornění', content: '', style: 'warning' },
  ]);
  assert.equal(st1.enabled, true);
  assert.equal(st1.syncedCount, 2);
  assert.equal(fake.posts.length, 2);
  assert.deepEqual(fake.posts[0].payload, {
    title: 'Údržba NAS',
    content: 'Probíhá výměna disku.',
    style: 'info',
  });
  assert.deepEqual(fake.posts[1].payload, {
    title: 'Krátké upozornění',
    content: 'Krátké upozornění',
    style: 'warning',
  });

  // 2. Unchanged poll -> no duplicate calls
  await manager.sync([
    { id: '10', title: 'Údržba NAS', content: 'Probíhá výměna disku.', style: 'info' },
    { id: '11', title: 'Krátké upozornění', content: '', style: 'warning' },
  ]);
  assert.equal(fake.posts.length, 2);

  // 3. Edit first incident, remove second -> update first in place (id=500), unpin second (id=501)
  const st3 = await manager.sync([
    { id: '10', title: 'Údržba NAS', content: 'Hotovo z 80 %.', style: 'info' },
  ]);
  assert.equal(st3.syncedCount, 1);
  assert.equal(fake.posts.length, 3);
  assert.deepEqual(fake.posts[2].payload, {
    id: 500,
    title: 'Údržba NAS',
    content: 'Hotovo z 80 %.',
    style: 'info',
  });
  assert.equal(fake.resolves.length, 1);
  assert.equal(fake.resolves[0].incidentId, 501);
});

test('incident-sync: skips local incident IDs managed by auto-incident manager', async () => {
  const fake = makeFakeSocketClient();
  const fetchImpl = makeFetchReturning({ incidents: [] });
  const manager = createIncidentSyncManager(makeConfig(), {
    socketClient: fake,
    fetchImpl,
    getExcludedLocalIds: () => new Set(['7']),
    logger: silentLogger,
  });

  const st = await manager.sync([
    { id: '7', title: 'Výpadek služby Nextcloud', content: 'Auto', style: 'danger' },
    { id: '8', title: 'Ruční zpráva', content: 'Info od správce', style: 'info' },
  ]);
  assert.equal(st.syncedCount, 1);
  assert.equal(fake.posts.length, 1);
  assert.equal(fake.posts[0].payload.title, 'Ruční zpráva');
});

test('incident-sync: reconciles existing external incidents on startup (UK v2 and UK v1)', async () => {
  // UK v2: exact match adopted without postIncident; title match updated in place with numeric externalId
  const fakeV2 = makeFakeSocketClient();
  const fetchV2 = makeFetchReturning({
    incidents: [
      { id: 42, title: 'Stejný', content: 'Obsah', style: 'info', pin: true, active: true },
      { id: 43, title: 'Upravený', content: 'Starý obsah', style: 'warning', pin: true, active: true },
    ],
  });
  const managerV2 = createIncidentSyncManager(
    makeConfig({ externalUptimeKumaApiKey: 'ext-key' }),
    { socketClient: fakeV2, fetchImpl: fetchV2, logger: silentLogger }
  );

  const stV2 = await managerV2.sync([
    { id: '1', title: 'Stejný', content: 'Obsah', style: 'info' },
    { id: '2', title: 'Upravený', content: 'Nový obsah', style: 'danger' },
  ]);
  assert.equal(stV2.syncedCount, 2);
  assert.equal(fetchV2.calls.length, 1);
  assert.match(fetchV2.calls[0].options.headers.Authorization, /^Basic /);
  assert.equal(fakeV2.posts.length, 1);
  assert.deepEqual(fakeV2.posts[0].payload, {
    id: 43,
    title: 'Upravený',
    content: 'Nový obsah',
    style: 'danger',
  });

  // UK v1 single incident object format
  const fakeV1 = makeFakeSocketClient();
  const fetchV1 = makeFetchReturning({
    incident: { id: 9, title: 'V1 incident', content: 'Stejný obsah', style: 'danger', pin: 1, active: 1 },
  });
  const managerV1 = createIncidentSyncManager(makeConfig(), {
    socketClient: fakeV1,
    fetchImpl: fetchV1,
    logger: silentLogger,
  });
  const stV1 = await managerV1.sync([
    { id: '5', title: 'V1 incident', content: 'Stejný obsah', style: 'danger' },
  ]);
  assert.equal(stV1.syncedCount, 1);
  assert.equal(stV1.synced[0].externalId, 9);
  assert.equal(fakeV1.posts.length, 0);

  // Degrades cleanly when external status-page fetch returns HTTP 500
  const fakeErr = makeFakeSocketClient();
  const fetchErr = makeFetchReturning({}, { ok: false, status: 500 });
  const managerErr = createIncidentSyncManager(makeConfig(), {
    socketClient: fakeErr,
    fetchImpl: fetchErr,
    logger: silentLogger,
  });
  const stErr = await managerErr.sync([
    { id: '1', title: 'Fallback', content: 'Detail', style: 'warning' },
  ]);
  assert.equal(stErr.syncedCount, 1);
  assert.equal(fakeErr.posts.length, 1);
});

test('incident-sync: retries failed create and unpin without losing state', async () => {
  const fake = makeFakeSocketClient();
  let failPost = true;
  let failResolve = true;
  fake.postImpl = async (_target, payload) => {
    if (failPost) throw new Error('post failed');
    return { id: payload.id ?? 700 };
  };
  fake.resolveImpl = async (_target, incidentId) => {
    if (failResolve) throw new Error('unpin failed');
    return { method: 'editIncident', incident: { id: incidentId, pin: false } };
  };

  const fetchImpl = makeFetchReturning({ incidents: [] });
  const manager = createIncidentSyncManager(makeConfig(), {
    socketClient: fake,
    fetchImpl,
    logger: silentLogger,
  });

  // Failed create -> retries on next poll
  const st1 = await manager.sync([{ id: '1', title: 'Test', content: 'Body', style: 'info' }]);
  assert.equal(st1.syncedCount, 0);
  assert.match(st1.lastError, /post failed/);

  failPost = false;
  const st2 = await manager.sync([{ id: '1', title: 'Test', content: 'Body', style: 'info' }]);
  assert.equal(st2.syncedCount, 1);
  assert.equal(st2.lastError, null);

  // Failed unpin -> retains state and retries
  const st3 = await manager.sync([]);
  assert.equal(st3.syncedCount, 1);
  assert.match(st3.lastError, /unpin failed/);

  failResolve = false;
  const st4 = await manager.sync([]);
  assert.equal(st4.syncedCount, 0);
  assert.equal(st4.lastError, null);
});

test('incident-sync: serializes concurrent sync() calls so no duplicate incident is created', async () => {
  const fake = makeFakeSocketClient();
  fake.postImpl = async (_target, payload) => {
    await new Promise((resolve) => setTimeout(resolve, 30));
    return { id: payload.id ?? 888 };
  };

  const fetchImpl = makeFetchReturning({ incidents: [] });
  const manager = createIncidentSyncManager(makeConfig(), {
    socketClient: fake,
    fetchImpl,
    logger: silentLogger,
  });
  const incidents = [{ id: '1', title: 'Souběžný', content: 'Detail', style: 'danger' }];

  await Promise.all([manager.sync(incidents), manager.sync(incidents)]);
  assert.equal(fake.posts.length, 1);
});
