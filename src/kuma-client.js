import { parseUptimeKumaMetrics } from './metrics-parser.js';

function buildAuthHeader(config) {
  if (config.uptimeKumaApiKey) {
    const token = Buffer.from(`:${config.uptimeKumaApiKey}`, 'utf8').toString('base64');
    return `Basic ${token}`;
  }
  if (config.uptimeKumaUsername) {
    const token = Buffer.from(`${config.uptimeKumaUsername}:${config.uptimeKumaPassword ?? ''}`, 'utf8').toString('base64');
    return `Basic ${token}`;
  }
  return null;
}

/**
 * Periodically polls Uptime Kuma's `/metrics` endpoint and keeps an in-memory cache.
 * Requests to the error page read synchronously from the snapshot and never block on Kuma.
 */
export function createKumaClient(config, { fetchImpl = fetch, logger = console } = {}) {
  const configured = Boolean(config.uptimeKumaUrl);
  const metricsUrl = configured ? `${config.uptimeKumaUrl.replace(/\/+$/, '')}/metrics` : null;
  const authHeader = buildAuthHeader(config);

  const state = {
    configured,
    monitors: [],
    lastSuccessAt: null,
    lastSuccessMs: null,
    lastAttemptAt: null,
    lastError: null,
    consecutiveFailures: 0,
  };

  let timer = null;
  let inFlight = null;

  async function refresh() {
    if (!configured || !metricsUrl) {
      return getSnapshot();
    }
    if (inFlight) {
      return inFlight;
    }

    inFlight = (async () => {
      state.lastAttemptAt = new Date().toISOString();
      const headers = {
        Accept: 'text/plain; version=0.0.4, */*; q=0.1',
      };
      if (authHeader) {
        headers.Authorization = authHeader;
      }

      try {
        const response = await fetchImpl(metricsUrl, {
          method: 'GET',
          headers,
          signal: AbortSignal.timeout(config.uptimeKumaTimeoutMs),
        });

        if (!response.ok) {
          throw new Error(`HTTP ${response.status} ${response.statusText || ''}`.trim());
        }

        const body = await response.text();
        const monitors = parseUptimeKumaMetrics(body);
        const nowMs = Date.now();

        state.monitors = monitors;
        state.lastSuccessMs = nowMs;
        state.lastSuccessAt = new Date(nowMs).toISOString();
        state.lastError = null;
        state.consecutiveFailures = 0;

        logger.debug?.(`Uptime Kuma cache obnovena: ${monitors.length} monitorů.`);
      } catch (err) {
        state.consecutiveFailures += 1;
        const message = err?.name === 'TimeoutError'
          ? `Timeout po ${config.uptimeKumaTimeoutMs} ms`
          : (err?.message || 'Neznámá chyba při dotazu na Uptime Kuma');
        state.lastError = message;

        if (state.consecutiveFailures === 1 || state.consecutiveFailures % 10 === 0) {
          logger.warn?.(
            `Nepodařilo se načíst Uptime Kuma /metrics (pokus #${state.consecutiveFailures}): ${message}`
          );
        }
      } finally {
        inFlight = null;
      }

      return getSnapshot();
    })();

    return inFlight;
  }

  function getSnapshot(nowMs = Date.now()) {
    const ageMs = state.lastSuccessMs === null ? null : Math.max(0, nowMs - state.lastSuccessMs);
    const isStale = state.lastSuccessMs === null
      ? state.consecutiveFailures > 0
      : ageMs > config.cacheStaleAfterMs;
    const monitoringAvailable = state.configured
      && state.lastSuccessMs !== null
      && !(state.consecutiveFailures > 0 && isStale);

    return {
      configured: state.configured,
      monitors: state.monitors,
      lastSuccessAt: state.lastSuccessAt,
      lastAttemptAt: state.lastAttemptAt,
      lastError: state.lastError,
      consecutiveFailures: state.consecutiveFailures,
      ageMs,
      isStale,
      monitoringAvailable,
    };
  }

  function start() {
    if (!configured) {
      logger.warn?.('UPTIME_KUMA_URL není nastaveno — chybová stránka poběží ve fallback režimu bez monitoringu.');
      return;
    }
    if (timer) return;

    void refresh();
    timer = setInterval(() => {
      void refresh();
    }, config.pollIntervalMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return {
    refresh,
    getSnapshot,
    start,
    stop,
  };
}
