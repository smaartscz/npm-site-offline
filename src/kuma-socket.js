import { io } from 'socket.io-client';

function emitWithAck(socket, event, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;

    const finish = (err, res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.off?.('disconnect', onDisconnect);
      if (err) reject(err);
      else resolve(res);
    };

    const onDisconnect = (reason) => {
      finish(new Error(`Socket.IO spojení bylo přerušeno při události "${event}"${reason ? ` (${reason})` : ''}`));
    };

    const timer = setTimeout(() => {
      finish(new Error(`Socket.IO timeout při události "${event}" (${timeoutMs} ms)`));
    }, timeoutMs);

    socket.once?.('disconnect', onDisconnect);

    socket.emit(event, ...args, (res) => {
      finish(null, res);
    });
  });
}

function buildSocketOptions(target, timeoutMs) {
  const options = {
    transports: ['websocket'],
    reconnection: false,
    timeout: timeoutMs,
    forceNew: true,
  };
  if (target.apiKey) {
    const token = Buffer.from(`:${target.apiKey}`, 'utf8').toString('base64');
    options.extraHeaders = {
      Authorization: `Basic ${token}`,
    };
  }
  return options;
}

/**
 * Short-lived Socket.IO client for managing incidents directly in Uptime Kuma.
 * Supports Uptime Kuma with authentication disabled (`autoLogin` / `session`),
 * username+password (`login`), and JWT token (`loginByToken`).
 */
export function createKumaSocketClient({ ioImpl = io, logger = console } = {}) {
  async function withAuthenticatedSocket(target, action) {
    const timeoutMs = Number.isFinite(target.timeoutMs) && target.timeoutMs > 0 ? target.timeoutMs : 8000;
    const socket = ioImpl(target.url, buildSocketOptions(target, timeoutMs));

    try {
      await new Promise((resolve, reject) => {
        let settled = false;
        let loginStarted = false;
        let authTimer = null;

        const done = (err) => {
          if (settled) return;
          settled = true;
          if (authTimer) clearTimeout(authTimer);
          clearTimeout(overallTimer);
          socket.off?.('connect', onConnect);
          socket.off?.('connect_error', onConnectError);
          socket.off?.('disconnect', onDisconnect);
          socket.off?.('autoLogin', onAutoLogin);
          socket.off?.('session', onSession);
          socket.off?.('loginRequired', onLoginRequired);
          if (err) reject(err);
          else resolve();
        };

        const overallTimer = setTimeout(() => {
          done(new Error(`Vypršel čas připojení/přihlášení k Uptime Kuma (${target.name}, ${timeoutMs} ms)`));
        }, timeoutMs);

        const performLogin = async () => {
          if (loginStarted || settled) return;
          loginStarted = true;
          try {
            if (target.token) {
              const res = await emitWithAck(socket, 'loginByToken', [target.token], timeoutMs);
              if (!res?.ok) {
                throw new Error(res?.msg || 'loginByToken selhalo');
              }
              done();
              return;
            }
            if (target.username) {
              const res = await emitWithAck(
                socket,
                'login',
                [{ username: target.username, password: target.password ?? '', token: '' }],
                timeoutMs
              );
              if (!res?.ok) {
                throw new Error(res?.msg || 'login selhalo');
              }
              done();
              return;
            }
            done(new Error(`Uptime Kuma (${target.name}) vyžaduje přihlášení, ale chybí přihlašovací údaje nebo token.`));
          } catch (err) {
            done(err);
          }
        };

        const onAutoLogin = () => done();
        const onSession = () => done();
        const onLoginRequired = () => {
          if (authTimer) clearTimeout(authTimer);
          void performLogin();
        };
        const onConnectError = (err) => {
          const detail =
            err?.description?.message ||
            (typeof err?.description === 'string' ? err.description : '');
          const baseMsg = err?.message || String(err);
          const fullMsg = detail ? `${baseMsg} (${detail})` : baseMsg;
          done(new Error(`Nelze se připojit k Socket.IO Uptime Kuma (${target.name}): ${fullMsg}`));
        };
        const onDisconnect = (reason) => {
          done(new Error(`Socket.IO spojení s Uptime Kuma (${target.name}) bylo ukončeno před dokončením přihlášení${reason ? ` (${reason})` : ''}`));
        };
        const onConnect = () => {
          const fallbackDelay = Math.min(1500, Math.max(200, Math.floor(timeoutMs / 2)));
          authTimer = setTimeout(() => {
            if (settled) return;
            if (target.token || target.username) {
              void performLogin();
            } else {
              done();
            }
          }, fallbackDelay);
        };

        socket.on('connect', onConnect);
        socket.on('connect_error', onConnectError);
        socket.on('disconnect', onDisconnect);
        socket.on('autoLogin', onAutoLogin);
        socket.on('session', onSession);
        socket.on('loginRequired', onLoginRequired);

        // If a mock or fast socket is already connected when listeners attach
        if (socket.connected) {
          onConnect();
        }
      });

      return await action(socket, timeoutMs);
    } finally {
      socket.disconnect?.();
    }
  }

  async function postIncident(target, incident) {
    const title = typeof incident?.title === 'string' ? incident.title.trim() : '';
    const content = typeof incident?.content === 'string' ? incident.content.trim() : '';
    if (!title) {
      throw new Error(`postIncident (${target.name}/${target.slug}): titulek incidentu musí být neprázdný řetězec.`);
    }
    if (!content) {
      throw new Error(`postIncident (${target.name}/${target.slug}): obsah incidentu musí být neprázdný řetězec.`);
    }

    return withAuthenticatedSocket(target, async (socket, timeoutMs) => {
      const payload = {
        title,
        content,
        style: incident.style || 'danger',
        ...(incident.id !== undefined && incident.id !== null ? { id: incident.id } : {}),
      };
      const res = await emitWithAck(socket, 'postIncident', [target.slug, payload], timeoutMs);
      if (!res?.ok) {
        throw new Error(`postIncident (${target.name}/${target.slug}) selhalo: ${res?.msg || 'neznámá chyba'}`);
      }
      return res.incident ?? null;
    });
  }

  async function resolveIncident(target, incidentId, incident) {
    return withAuthenticatedSocket(target, async (socket, timeoutMs) => {
      if (incidentId !== undefined && incidentId !== null) {
        let editSucceeded = false;
        let editedIncident = null;

        if (incident && typeof incident.title === 'string' && typeof incident.content === 'string') {
          try {
            const payload = {
              title: incident.title,
              content: incident.content,
              style: incident.style || 'danger',
              pin: false,
            };
            const res = await emitWithAck(socket, 'editIncident', [target.slug, incidentId, payload], timeoutMs);
            if (res?.ok) {
              editSucceeded = true;
              editedIncident = res.incident ?? null;
            } else {
              logger.warn?.(
                `editIncident (${target.name}/${target.slug}, id=${incidentId}) neuspělo: ${res?.msg || 'neznámá chyba'}`
              );
            }
          } catch (err) {
            logger.warn?.(
              `editIncident (${target.name}/${target.slug}, id=${incidentId}) selhalo: ${err?.message || err}`
            );
          }
        }

        const resolveTimeoutMs = Math.min(timeoutMs, 5000);
        try {
          const res = await emitWithAck(socket, 'resolveIncident', [target.slug, incidentId], resolveTimeoutMs);
          if (res?.ok) {
            return {
              method: 'resolveIncident',
              incident: res.incident ?? editedIncident ?? null,
            };
          }
          logger.warn?.(
            `resolveIncident (${target.name}/${target.slug}, id=${incidentId}) neuspělo: ${res?.msg || 'neznámá chyba'}`
          );
        } catch (err) {
          logger.warn?.(
            `resolveIncident (${target.name}/${target.slug}, id=${incidentId}) selhalo: ${err?.message || err}`
          );
        }

        if (editSucceeded) {
          return { method: 'editIncident', incident: editedIncident };
        }
      }

      if (target.allowUnpinAllFallback) {
        const res = await emitWithAck(socket, 'unpinIncident', [target.slug], timeoutMs);
        if (!res?.ok) {
          throw new Error(`unpinIncident (${target.name}/${target.slug}) selhalo: ${res?.msg || 'neznámá chyba'}`);
        }
        return { method: 'unpinIncident', incident: null };
      }

      throw new Error(
        `Nepodařilo se cíleně vyřešit/odepnout incident id=${incidentId} na ${target.name}/${target.slug} (ochrana ručních incidentů).`
      );
    });
  }

  async function testConnection(target) {
    return withAuthenticatedSocket(target, async () => ({ ok: true }));
  }

  return {
    postIncident,
    resolveIncident,
    testConnection,
  };
}
