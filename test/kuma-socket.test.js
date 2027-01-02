import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createKumaSocketClient } from '../src/kuma-socket.js';

const silentLogger = { debug() {}, info() {}, warn() {}, error() {} };

function createMockSocket({ onEmit, autoConnect = true } = {}) {
  const socket = new EventEmitter();
  const serverEmit = EventEmitter.prototype.emit.bind(socket);
  const emitted = [];
  let disconnected = false;
  let disconnectCalls = 0;

  socket.connected = false;
  socket.emitted = emitted;
  socket.serverEmit = serverEmit;
  socket.emit = (event, ...args) => {
    const maybeCb = args[args.length - 1];
    const cb = typeof maybeCb === 'function' ? maybeCb : null;
    const payloadArgs = cb ? args.slice(0, -1) : args;
    emitted.push({ event, args: payloadArgs });
    if (onEmit) {
      onEmit({ event, args: payloadArgs, cb, socket });
    }
  };
  socket.disconnect = () => {
    disconnectCalls += 1;
    disconnected = true;
    socket.connected = false;
  };
  socket.getDisconnectCalls = () => disconnectCalls;
  socket.isDisconnected = () => disconnected;

  if (autoConnect) {
    queueMicrotask(() => {
      if (disconnected) return;
      socket.connected = true;
      serverEmit('connect');
    });
  }

  return socket;
}

function makeIoImpl(socketFactory) {
  const calls = [];
  const ioImpl = (url, options) => {
    const socket = socketFactory(url, options);
    calls.push({ url, options, socket });
    return socket;
  };
  ioImpl.calls = calls;
  return ioImpl;
}

const baseTarget = {
  name: 'local',
  url: 'http://kuma:3001',
  slug: 'general',
  username: '',
  password: '',
  token: '',
  apiKey: '',
  timeoutMs: 1000,
  allowUnpinAllFallback: false,
};

test('kuma-socket: passes expected Socket.IO options and Basic Auth header for apiKey', async () => {
  const ioImpl = makeIoImpl(() => {
    const socket = createMockSocket({
      onEmit({ event, cb }) {
        if (event === 'postIncident') {
          cb({ ok: true, incident: { id: 12, title: 'T', content: 'C', style: 'danger' } });
        }
      },
    });
    socket.on('connect', () => {
      socket.serverEmit('session');
    });
    return socket;
  });

  const client = createKumaSocketClient({ ioImpl, logger: silentLogger });
  const incident = await client.postIncident(
    { ...baseTarget, apiKey: 'uk_secret_123' },
    { title: 'Výpadek', content: 'Detail', style: 'danger' }
  );

  assert.equal(incident.id, 12);
  assert.equal(ioImpl.calls.length, 1);
  const { url, options, socket } = ioImpl.calls[0];
  assert.equal(url, 'http://kuma:3001');
  assert.deepEqual(options.transports, ['websocket']);
  assert.equal(options.reconnection, false);
  assert.equal(options.forceNew, true);
  assert.equal(options.timeout, 1000);
  const expectedBasic = `Basic ${Buffer.from(':uk_secret_123', 'utf8').toString('base64')}`;
  assert.equal(options.extraHeaders.Authorization, expectedBasic);
  assert.equal(socket.getDisconnectCalls(), 1);
});

test('kuma-socket: supports autoLogin and session handshakes and always disconnects', async () => {
  for (const authEvent of ['autoLogin', 'session']) {
    const ioImpl = makeIoImpl(() => {
      const socket = createMockSocket({
        onEmit({ event, cb }) {
          if (event === 'postIncident') {
            cb({ ok: true, incident: { id: 7 } });
          }
        },
      });
      socket.on('connect', () => {
        socket.serverEmit(authEvent);
      });
      return socket;
    });

    const client = createKumaSocketClient({ ioImpl, logger: silentLogger });
    const res = await client.postIncident(baseTarget, { title: 'Test', content: 'Body' });
    assert.equal(res.id, 7);
    assert.equal(ioImpl.calls[0].socket.getDisconnectCalls(), 1);
  }
});

test('kuma-socket: loginRequired authenticates with loginByToken or login and guards against missing credentials', async () => {
  // 1. loginByToken
  const tokenIo = makeIoImpl(() => {
    const socket = createMockSocket({
      onEmit({ event, args, cb }) {
        if (event === 'loginByToken') {
          assert.equal(args[0], 'jwt-token-abc');
          cb({ ok: true });
        } else if (event === 'postIncident') {
          cb({ ok: true, incident: { id: 21 } });
        }
      },
    });
    socket.on('connect', () => socket.serverEmit('loginRequired'));
    return socket;
  });
  const tokenClient = createKumaSocketClient({ ioImpl: tokenIo, logger: silentLogger });
  const tokenRes = await tokenClient.postIncident(
    { ...baseTarget, token: 'jwt-token-abc', username: 'admin', password: 'pw' },
    { title: 'T', content: 'C' }
  );
  assert.equal(tokenRes.id, 21);
  assert.deepEqual(
    tokenIo.calls[0].socket.emitted.map((e) => e.event),
    ['loginByToken', 'postIncident']
  );
  assert.equal(tokenIo.calls[0].socket.getDisconnectCalls(), 1);

  // 2. login (username/password)
  const loginIo = makeIoImpl(() => {
    const socket = createMockSocket({
      onEmit({ event, args, cb }) {
        if (event === 'login') {
          assert.deepEqual(args[0], { username: 'admin', password: 'secret', token: '' });
          cb({ ok: true });
        } else if (event === 'postIncident') {
          cb({ ok: true, incident: { id: 22 } });
        }
      },
    });
    socket.on('connect', () => socket.serverEmit('loginRequired'));
    return socket;
  });
  const loginClient = createKumaSocketClient({ ioImpl: loginIo, logger: silentLogger });
  const loginRes = await loginClient.postIncident(
    { ...baseTarget, username: 'admin', password: 'secret' },
    { title: 'T', content: 'C' }
  );
  assert.equal(loginRes.id, 22);
  assert.equal(loginIo.calls[0].socket.getDisconnectCalls(), 1);

  // 3. missing credentials -> rejects and disconnects
  const noCredsIo = makeIoImpl(() => {
    const socket = createMockSocket();
    socket.on('connect', () => socket.serverEmit('loginRequired'));
    return socket;
  });
  const noCredsClient = createKumaSocketClient({ ioImpl: noCredsIo, logger: silentLogger });
  await assert.rejects(
    () => noCredsClient.postIncident(baseTarget, { title: 'T', content: 'C' }),
    /vyžaduje přihlášení/
  );
  assert.equal(noCredsIo.calls[0].socket.getDisconnectCalls(), 1);
});

test('kuma-socket: fallback timeout works with and without credentials and avoids duplicate login on race', async () => {
  // With credentials (no auth event emitted)
  const credIo = makeIoImpl(() =>
    createMockSocket({
      onEmit({ event, cb }) {
        if (event === 'login') {
          cb({ ok: true });
        } else if (event === 'postIncident') {
          cb({ ok: true, incident: { id: 31 } });
        }
      },
    })
  );
  const credClient = createKumaSocketClient({ ioImpl: credIo, logger: silentLogger });
  const credRes = await credClient.postIncident(
    { ...baseTarget, timeoutMs: 400, username: 'u', password: 'p' },
    { title: 'T', content: 'C' }
  );
  assert.equal(credRes.id, 31);
  assert.equal(credIo.calls[0].socket.getDisconnectCalls(), 1);

  // Without credentials (no auth event emitted) -> proceeds directly
  const anonIo = makeIoImpl(() =>
    createMockSocket({
      onEmit({ event, cb }) {
        if (event === 'postIncident') {
          cb({ ok: true, incident: { id: 32 } });
        }
      },
    })
  );
  const anonClient = createKumaSocketClient({ ioImpl: anonIo, logger: silentLogger });
  const anonRes = await anonClient.postIncident(
    { ...baseTarget, timeoutMs: 400 },
    { title: 'T', content: 'C' }
  );
  assert.equal(anonRes.id, 32);
  assert.equal(anonIo.calls[0].socket.getDisconnectCalls(), 1);

  // Race: loginRequired arrives multiple times while login is already in flight
  const raceIo = makeIoImpl(() => {
    const socket = createMockSocket({
      onEmit({ event, cb }) {
        if (event === 'login') {
          setTimeout(() => cb({ ok: true }), 40);
        } else if (event === 'postIncident') {
          cb({ ok: true, incident: { id: 33 } });
        }
      },
    });
    socket.on('connect', () => {
      socket.serverEmit('loginRequired');
      socket.serverEmit('loginRequired');
    });
    return socket;
  });
  const raceClient = createKumaSocketClient({ ioImpl: raceIo, logger: silentLogger });
  const raceRes = await raceClient.postIncident(
    { ...baseTarget, username: 'u', password: 'p' },
    { title: 'T', content: 'C' }
  );
  assert.equal(raceRes.id, 33);
  const loginCalls = raceIo.calls[0].socket.emitted.filter((e) => e.event === 'login');
  assert.equal(loginCalls.length, 1);
});

test('kuma-socket: fails fast on disconnect during handshake and during ack', async () => {
  // Disconnect during handshake
  const hsIo = makeIoImpl(() => {
    const socket = createMockSocket();
    socket.on('connect', () => {
      socket.serverEmit('disconnect', 'transport close');
    });
    return socket;
  });
  const hsClient = createKumaSocketClient({ ioImpl: hsIo, logger: silentLogger });
  await assert.rejects(
    () => hsClient.postIncident(baseTarget, { title: 'T', content: 'C' }),
    /transport close/
  );
  assert.equal(hsIo.calls[0].socket.getDisconnectCalls(), 1);

  // Disconnect while waiting for postIncident ack
  const ackIo = makeIoImpl(() => {
    const socket = createMockSocket({
      onEmit({ event, socket: s }) {
        if (event === 'postIncident') {
          queueMicrotask(() => s.serverEmit('disconnect', 'server restart'));
        }
      },
    });
    socket.on('connect', () => socket.serverEmit('autoLogin'));
    return socket;
  });
  const ackClient = createKumaSocketClient({ ioImpl: ackIo, logger: silentLogger });
  await assert.rejects(
    () => ackClient.postIncident(baseTarget, { title: 'T', content: 'C' }),
    /server restart/
  );
  assert.equal(ackIo.calls[0].socket.getDisconnectCalls(), 1);
});

test('kuma-socket: postIncident handles create vs update, validates empty fields, and propagates ok:false', async () => {
  const ioImpl = makeIoImpl(() => {
    const socket = createMockSocket({
      onEmit({ event, args, cb }) {
        if (event === 'postIncident') {
          const [slug, payload] = args;
          assert.equal(slug, 'general');
          if (payload.title === 'FAIL') {
            cb({ ok: false, msg: 'Denied' });
            return;
          }
          cb({ ok: true, incident: { ...payload, id: payload.id ?? 99 } });
        }
      },
    });
    socket.on('connect', () => socket.serverEmit('autoLogin'));
    return socket;
  });
  const client = createKumaSocketClient({ ioImpl, logger: silentLogger });

  // Validation errors before opening socket
  await assert.rejects(() => client.postIncident(baseTarget, { title: '   ', content: 'ok' }), /titulek/);
  await assert.rejects(() => client.postIncident(baseTarget, { title: 'ok', content: '' }), /obsah/);
  assert.equal(ioImpl.calls.length, 0);

  // Create (no id)
  await client.postIncident(baseTarget, { title: '  Nový  ', content: '  Obsah  ', style: 'warning' });
  const createPayload = ioImpl.calls[0].socket.emitted[0].args[1];
  assert.deepEqual(createPayload, { title: 'Nový', content: 'Obsah', style: 'warning' });
  assert.equal('id' in createPayload, false);

  // Update (with id)
  await client.postIncident(baseTarget, { id: 99, title: 'Update', content: 'Obsah 2', style: 'danger' });
  const updatePayload = ioImpl.calls[1].socket.emitted[0].args[1];
  assert.deepEqual(updatePayload, { id: 99, title: 'Update', content: 'Obsah 2', style: 'danger' });

  // Server returns ok:false
  await assert.rejects(
    () => client.postIncident(baseTarget, { title: 'FAIL', content: 'Obsah' }),
    /Denied/
  );
  assert.equal(ioImpl.calls[2].socket.getDisconnectCalls(), 1);
});

test('kuma-socket: resolveIncident calls editIncident then native resolveIncident with proper fallbacks', async () => {
  // 1. Modern UK v2: editIncident + resolveIncident both succeed
  const bothOkIo = makeIoImpl(() => {
    const socket = createMockSocket({
      onEmit({ event, args, cb }) {
        if (event === 'editIncident') {
          const [slug, id, payload] = args;
          assert.equal(slug, 'general');
          assert.equal(id, 42);
          assert.equal(payload.pin, false);
          cb({ ok: true, msg: 'Saved.', incident: { id, ...payload, active: true } });
        } else if (event === 'resolveIncident') {
          const [slug, id] = args;
          assert.equal(slug, 'general');
          assert.equal(id, 42);
          cb({ ok: true, msg: 'Resolved', incident: { id, active: false, pin: false } });
        }
      },
    });
    socket.on('connect', () => socket.serverEmit('session'));
    return socket;
  });
  const bothOkClient = createKumaSocketClient({ ioImpl: bothOkIo, logger: silentLogger });
  const bothRes = await bothOkClient.resolveIncident(baseTarget, 42, {
    title: 'Výpadek',
    content: 'Vyřešeno',
    style: 'danger',
  });
  assert.equal(bothRes.method, 'resolveIncident');
  assert.deepEqual(bothRes.incident, { id: 42, active: false, pin: false });
  assert.deepEqual(
    bothOkIo.calls[0].socket.emitted.map((e) => e.event),
    ['editIncident', 'resolveIncident']
  );

  // 2a. Older UK v2: editIncident succeeds, resolveIncident returns ok:false -> falls back to editIncident
  const resolveUnsupportedIo = makeIoImpl(() => {
    const socket = createMockSocket({
      onEmit({ event, args, cb }) {
        if (event === 'editIncident') {
          const [slug, id, payload] = args;
          assert.equal(slug, 'general');
          assert.equal(id, 42);
          assert.equal(payload.pin, false);
          cb({ ok: true, msg: 'Saved.', incident: { id, ...payload } });
        } else if (event === 'resolveIncident') {
          cb({ ok: false, msg: 'Unknown event' });
        }
      },
    });
    socket.on('connect', () => socket.serverEmit('session'));
    return socket;
  });
  const resolveUnsupportedClient = createKumaSocketClient({
    ioImpl: resolveUnsupportedIo,
    logger: silentLogger,
  });
  const editFallbackRes = await resolveUnsupportedClient.resolveIncident(baseTarget, 42, {
    title: 'Výpadek',
    content: 'Vyřešeno',
    style: 'danger',
  });
  assert.equal(editFallbackRes.method, 'editIncident');
  assert.deepEqual(
    resolveUnsupportedIo.calls[0].socket.emitted.map((e) => e.event),
    ['editIncident', 'resolveIncident']
  );

  // 2b. Older UK v2: editIncident succeeds, resolveIncident times out (no ack) -> falls back to editIncident
  const resolveTimeoutIo = makeIoImpl(() => {
    const socket = createMockSocket({
      onEmit({ event, args, cb }) {
        if (event === 'editIncident') {
          const [, id, payload] = args;
          cb({ ok: true, msg: 'Saved.', incident: { id, ...payload } });
        }
        // Intentionally ignore resolveIncident to simulate unsupported server event
      },
    });
    socket.on('connect', () => socket.serverEmit('session'));
    return socket;
  });
  const resolveTimeoutClient = createKumaSocketClient({
    ioImpl: resolveTimeoutIo,
    logger: silentLogger,
  });
  const timeoutFallbackRes = await resolveTimeoutClient.resolveIncident(
    { ...baseTarget, timeoutMs: 150 },
    42,
    { title: 'Výpadek', content: 'Vyřešeno', style: 'danger' }
  );
  assert.equal(timeoutFallbackRes.method, 'editIncident');
  assert.deepEqual(
    resolveTimeoutIo.calls[0].socket.emitted.map((e) => e.event),
    ['editIncident', 'resolveIncident']
  );

  // 3. editIncident fails, resolveIncident succeeds -> still resolves cleanly
  const editFailResolveOkIo = makeIoImpl(() => {
    const socket = createMockSocket({
      onEmit({ event, args, cb }) {
        if (event === 'editIncident') {
          cb({ ok: false, msg: 'Edit failed' });
        } else if (event === 'resolveIncident') {
          const [, id] = args;
          cb({ ok: true, msg: 'Resolved', incident: { id, active: false, pin: false } });
        }
      },
    });
    socket.on('connect', () => socket.serverEmit('session'));
    return socket;
  });
  const editFailResolveOkClient = createKumaSocketClient({
    ioImpl: editFailResolveOkIo,
    logger: silentLogger,
  });
  const resolveOnlyRes = await editFailResolveOkClient.resolveIncident(baseTarget, 42, {
    title: 'Výpadek',
    content: 'Vyřešeno',
  });
  assert.equal(resolveOnlyRes.method, 'resolveIncident');
  assert.deepEqual(
    editFailResolveOkIo.calls[0].socket.emitted.map((e) => e.event),
    ['editIncident', 'resolveIncident']
  );

  // 4. Both editIncident and resolveIncident fail, allowUnpinAllFallback=false -> must NOT call unpinIncident or deleteIncident
  const bothFailIo = makeIoImpl(() => {
    const socket = createMockSocket({
      onEmit({ event, cb }) {
        if (event === 'editIncident') cb({ ok: false, msg: 'Unsupported' });
        else if (event === 'resolveIncident') cb({ ok: false, msg: 'Unsupported' });
      },
    });
    socket.on('connect', () => socket.serverEmit('session'));
    return socket;
  });
  const bothFailClient = createKumaSocketClient({ ioImpl: bothFailIo, logger: silentLogger });
  await assert.rejects(
    () => bothFailClient.resolveIncident(baseTarget, 42, { title: 'Výpadek', content: 'Vyřešeno' }),
    /ochrana ručních incidentů/
  );
  assert.deepEqual(
    bothFailIo.calls[0].socket.emitted.map((e) => e.event),
    ['editIncident', 'resolveIncident']
  );

  // 5. Both fail, allowUnpinAllFallback=true -> falls back to unpinIncident (never deleteIncident)
  const fallbackIo = makeIoImpl(() => {
    const socket = createMockSocket({
      onEmit({ event, cb }) {
        if (event === 'editIncident') cb({ ok: false, msg: 'Unsupported' });
        else if (event === 'resolveIncident') cb({ ok: false, msg: 'Unsupported' });
        else if (event === 'unpinIncident') cb({ ok: true });
      },
    });
    socket.on('connect', () => socket.serverEmit('autoLogin'));
    return socket;
  });
  const fallbackClient = createKumaSocketClient({ ioImpl: fallbackIo, logger: silentLogger });
  const fbRes = await fallbackClient.resolveIncident(
    { ...baseTarget, allowUnpinAllFallback: true },
    42,
    { title: 'Výpadek', content: 'Vyřešeno' }
  );
  assert.equal(fbRes.method, 'unpinIncident');
  assert.deepEqual(
    fallbackIo.calls[0].socket.emitted.map((e) => e.event),
    ['editIncident', 'resolveIncident', 'unpinIncident']
  );
});

test('kuma-socket: testConnection verifies auth handshake and connect_error includes description', async () => {
  const okIo = makeIoImpl(() => {
    const socket = createMockSocket();
    socket.on('connect', () => socket.serverEmit('session'));
    return socket;
  });
  const okClient = createKumaSocketClient({ ioImpl: okIo, logger: silentLogger });
  assert.deepEqual(await okClient.testConnection(baseTarget), { ok: true });
  assert.equal(okIo.calls[0].socket.getDisconnectCalls(), 1);

  const errIo = makeIoImpl(() => {
    const socket = createMockSocket({ autoConnect: false });
    queueMicrotask(() => {
      const err = new Error('websocket error');
      err.description = { message: 'Unexpected server response: 400' };
      socket.serverEmit('connect_error', err);
    });
    return socket;
  });
  const errClient = createKumaSocketClient({ ioImpl: errIo, logger: silentLogger });
  await assert.rejects(
    () => errClient.testConnection(baseTarget),
    /Unexpected server response: 400/
  );
  assert.equal(errIo.calls[0].socket.getDisconnectCalls(), 1);
});
