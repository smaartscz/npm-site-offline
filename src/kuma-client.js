import { parseUptimeKumaMetrics } from './metrics-parser.js';

const MAX_HEARTBEATS = 45;
const STATUS_CODE_MAP = {
  0: 'DOWN',
  1: 'UP',
  2: 'PENDING',
  3: 'MAINTENANCE',
};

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

function normalizeIncident(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.pin === 0 || raw.pin === false || raw.active === 0 || raw.active === false) {
    return null;
  }
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  const content = typeof raw.content === 'string' ? raw.content.trim() : '';
  if (!title && !content) return null;

  return {
    id: raw.id !== undefined && raw.id !== null ? String(raw.id) : null,
    style: typeof raw.style === 'string' && raw.style.trim() ? raw.style.trim().toLowerCase() : 'danger',
    title: title || 'Aktuální incident',
    content,
    createdDate: typeof raw.createdDate === 'string' && raw.createdDate.trim() ? raw.createdDate.trim() : null,
    lastUpdatedDate:
      typeof raw.lastUpdatedDate === 'string' && raw.lastUpdatedDate.trim() ? raw.lastUpdatedDate.trim() : null,
  };
}

function normalizeMaintenances(rawList) {
  if (!Array.isArray(rawList)) return [];
  const result = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const isActive = item.active === true || item.active === 1 || item.status === 'under-maintenance';
    if (!isActive) continue;
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    const description = typeof item.description === 'string' ? item.description.trim() : '';
    if (!title && !description) continue;
    result.push({
      id: item.id !== undefined && item.id !== null ? String(item.id) : null,
      title: title || 'Plánovaná údržba',
      description,
      strategy: typeof item.strategy === 'string' && item.strategy.trim() ? item.strategy.trim() : null,
      active: true,
    });
  }
  return result;
}

export function normalizeIncidents(payload) {
  if (Array.isArray(payload?.incidents)) {
    return payload.incidents.map(normalizeIncident).filter(Boolean);
  }
  const single = normalizeIncident(payload?.incident);
  return single ? [single] : [];
}

function parseStatusPagePayload(payload) {
  const incidents = normalizeIncidents(payload);
  const incident = incidents[0] ?? null;
  const maintenances = normalizeMaintenances(payload?.maintenanceList);
  const statusPageMonitorIdByName = new Map();
  const statusPageGroupByMonitorId = new Map();

  if (Array.isArray(payload?.publicGroupList)) {
    for (const group of payload.publicGroupList) {
      const groupName = typeof group?.name === 'string' ? group.name.trim() : '';
      if (!Array.isArray(group?.monitorList)) continue;
      for (const mon of group.monitorList) {
        if (!mon || mon.id === undefined || mon.id === null) continue;
        const monId = String(mon.id);
        if (groupName) {
          statusPageGroupByMonitorId.set(monId, groupName);
        }
        const name = typeof mon.name === 'string' ? mon.name.trim().toLowerCase() : '';
        if (name) {
          statusPageMonitorIdByName.set(name, monId);
        }
      }
    }
  }

  return { incident, incidents, maintenances, statusPageMonitorIdByName, statusPageGroupByMonitorId };
}

function parseHeartbeatPayload(payload) {
  const heartbeatsByMonitorId = new Map();
  const uptime24hByMonitorId = new Map();

  const rawHeartbeats = payload?.heartbeatList;
  if (rawHeartbeats && typeof rawHeartbeats === 'object') {
    for (const [id, list] of Object.entries(rawHeartbeats)) {
      if (!Array.isArray(list)) continue;
      const normalized = list
        .slice(-MAX_HEARTBEATS)
        .map((hb) => {
          const code = Number(hb?.status);
          const pingRaw = hb?.ping;
          const pingNum = typeof pingRaw === 'number' ? pingRaw : Number(pingRaw);
          return {
            statusCode: Number.isFinite(code) ? code : null,
            status: STATUS_CODE_MAP[code] ?? 'UNKNOWN',
            time: typeof hb?.time === 'string' ? hb.time : null,
            ping: Number.isFinite(pingNum) && pingNum >= 0 ? Math.round(pingNum) : null,
            msg: typeof hb?.msg === 'string' ? hb.msg.trim() : '',
          };
        });
      heartbeatsByMonitorId.set(String(id), normalized);
    }
  }

  const rawUptime = payload?.uptimeList;
  if (rawUptime && typeof rawUptime === 'object') {
    for (const [key, value] of Object.entries(rawUptime)) {
      if (!key.endsWith('_24')) continue;
      const ratio = Number(value);
      if (!Number.isFinite(ratio) || ratio < 0) continue;
      const id = key.slice(0, -3);
      if (!id) continue;
      const clamped = Math.min(1, ratio);
      uptime24hByMonitorId.set(id, Math.round(clamped * 1000) / 10);
    }
  }

  return { heartbeatsByMonitorId, uptime24hByMonitorId };
}

/**
 * Periodically polls Uptime Kuma's `/metrics` endpoint (and optionally the public Status Page API
 * when `UPTIME_KUMA_STATUS_PAGE_SLUG` is configured) and keeps an in-memory cache.
 * Requests to the error page read synchronously from the snapshot and never block on Kuma.
 */
export function createKumaClient(
  config,
  { fetchImpl = fetch, logger = console, onMetricsSuccess = null, onStatusPageSuccess = null } = {}
) {
  let currentConfig = config;
  let baseUrl = '';
  let configured = false;
  let metricsUrl = null;
  let slug = '';
  let statusPageConfigured = false;
  let statusPageUrl = null;
  let heartbeatUrl = null;
  let authHeader = null;

  const state = {
    configured: false,
    statusPageConfigured: false,
    monitors: [],
    lastSuccessAt: null,
    lastSuccessMs: null,
    lastAttemptAt: null,
    lastError: null,
    consecutiveFailures: 0,
    incident: null,
    incidents: [],
    maintenances: [],
    heartbeatsByMonitorId: new Map(),
    uptime24hByMonitorId: new Map(),
    statusPageMonitorIdByName: new Map(),
    statusPageGroupByMonitorId: new Map(),
    fallbackHeartbeatsByKey: new Map(),
    lastStatusPageError: null,
  };

  function applyConfig(nextConfig) {
    currentConfig = nextConfig;
    baseUrl = currentConfig.uptimeKumaUrl ? currentConfig.uptimeKumaUrl.replace(/\/+$/, '') : '';
    configured = Boolean(baseUrl);
    metricsUrl = configured ? `${baseUrl}/metrics` : null;
    slug =
      typeof currentConfig.uptimeKumaStatusPageSlug === 'string'
        ? currentConfig.uptimeKumaStatusPageSlug.trim()
        : '';
    statusPageConfigured = configured && Boolean(slug);
    statusPageUrl = statusPageConfigured
      ? `${baseUrl}/api/status-page/${encodeURIComponent(slug)}`
      : null;
    heartbeatUrl = statusPageConfigured
      ? `${baseUrl}/api/status-page/heartbeat/${encodeURIComponent(slug)}`
      : null;
    authHeader = buildAuthHeader(currentConfig);
    state.configured = configured;
    state.statusPageConfigured = statusPageConfigured;
  }

  applyConfig(config);

  let timer = null;
  let started = false;
  let inFlight = null;
  const metricsSeriesTracker = new Map();

  function recordFallbackHeartbeats(monitors, nowMs) {
    const isoTime = new Date(nowMs).toISOString();
    for (const mon of monitors) {
      const key = mon.id || (mon.name ? mon.name.toLowerCase() : null);
      if (!key) continue;
      const existing = state.fallbackHeartbeatsByKey.get(key) || [];
      existing.push({
        statusCode: mon.statusCode ?? null,
        status: mon.status ?? 'UNKNOWN',
        time: isoTime,
        ping: typeof mon.responseTimeMs === 'number' ? mon.responseTimeMs : null,
        msg: '',
      });
      if (existing.length > MAX_HEARTBEATS) {
        existing.splice(0, existing.length - MAX_HEARTBEATS);
      }
      state.fallbackHeartbeatsByKey.set(key, existing);
    }
  }

  async function refreshStatusPage(headers) {
    if (!statusPageConfigured || !statusPageUrl || !heartbeatUrl) return false;

    const jsonHeaders = {
      Accept: 'application/json',
      ...(headers.Authorization ? { Authorization: headers.Authorization } : {}),
    };

    const [pageRes, hbRes] = await Promise.allSettled([
      fetchImpl(statusPageUrl, {
        method: 'GET',
        headers: jsonHeaders,
        signal: AbortSignal.timeout(currentConfig.uptimeKumaTimeoutMs),
      }),
      fetchImpl(heartbeatUrl, {
        method: 'GET',
        headers: jsonHeaders,
        signal: AbortSignal.timeout(currentConfig.uptimeKumaTimeoutMs),
      }),
    ]);

    const errors = [];
    let pageLoaded = false;

    if (pageRes.status === 'fulfilled') {
      if (pageRes.value.ok) {
        try {
          const data = await pageRes.value.json();
          const parsed = parseStatusPagePayload(data);
          state.incident = parsed.incident;
          state.incidents = parsed.incidents;
          state.maintenances = parsed.maintenances;
          state.statusPageMonitorIdByName = parsed.statusPageMonitorIdByName;
          state.statusPageGroupByMonitorId = parsed.statusPageGroupByMonitorId;
          pageLoaded = true;
        } catch (err) {
          errors.push(`status-page JSON: ${err.message}`);
        }
      } else {
        errors.push(`status-page HTTP ${pageRes.value.status}`);
      }
    } else {
      errors.push(`status-page: ${pageRes.reason?.message || 'chyba'}`);
    }

    if (hbRes.status === 'fulfilled') {
      if (hbRes.value.ok) {
        try {
          const data = await hbRes.value.json();
          const parsed = parseHeartbeatPayload(data);
          state.heartbeatsByMonitorId = parsed.heartbeatsByMonitorId;
          state.uptime24hByMonitorId = parsed.uptime24hByMonitorId;
        } catch (err) {
          errors.push(`heartbeat JSON: ${err.message}`);
        }
      } else {
        errors.push(`heartbeat HTTP ${hbRes.value.status}`);
      }
    } else {
      errors.push(`heartbeat: ${hbRes.reason?.message || 'chyba'}`);
    }

    if (errors.length > 0) {
      const joined = errors.join('; ');
      if (state.lastStatusPageError !== joined) {
        logger.warn?.(`Nepodařilo se načíst Uptime Kuma status page (${slug}): ${joined}`);
      }
      state.lastStatusPageError = joined;
    } else {
      state.lastStatusPageError = null;
    }

    return pageLoaded;
  }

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

      const statusPagePromise = statusPageConfigured ? refreshStatusPage(headers) : null;

      try {
        const response = await fetchImpl(metricsUrl, {
          method: 'GET',
          headers,
          signal: AbortSignal.timeout(currentConfig.uptimeKumaTimeoutMs),
        });

        if (!response.ok) {
          throw new Error(`HTTP ${response.status} ${response.statusText || ''}`.trim());
        }

        const body = await response.text();
        const nowMs = Date.now();
        const heartbeatStatusByMonitorId = new Map();
        for (const [monId, list] of state.heartbeatsByMonitorId.entries()) {
          if (Array.isArray(list) && list.length > 0) {
            const latestStatus = list[list.length - 1]?.status;
            if (latestStatus && latestStatus !== 'UNKNOWN') {
              heartbeatStatusByMonitorId.set(String(monId), latestStatus);
            }
          }
        }
        const monitors = parseUptimeKumaMetrics(body, {
          seriesTracker: metricsSeriesTracker,
          nowMs,
          heartbeatStatusByMonitorId,
        });

        state.monitors = monitors;
        state.lastSuccessMs = nowMs;
        state.lastSuccessAt = new Date(nowMs).toISOString();
        state.lastError = null;
        state.consecutiveFailures = 0;
        recordFallbackHeartbeats(monitors, nowMs);

        logger.debug?.(`Uptime Kuma cache obnovena: ${monitors.length} monitorů.`);
        if (typeof onMetricsSuccess === 'function') {
          try {
            await onMetricsSuccess(monitors, nowMs);
          } catch (cbErr) {
            logger.warn?.(`Chyba v onMetricsSuccess callbacku: ${cbErr?.message || cbErr}`);
          }
        }
      } catch (err) {
        state.consecutiveFailures += 1;
        const message = err?.name === 'TimeoutError'
          ? `Timeout po ${currentConfig.uptimeKumaTimeoutMs} ms`
          : (err?.message || 'Neznámá chyba při dotazu na Uptime Kuma');
        state.lastError = message;

        if (state.consecutiveFailures === 1 || state.consecutiveFailures % 10 === 0) {
          logger.warn?.(
            `Nepodařilo se načíst Uptime Kuma /metrics (pokus #${state.consecutiveFailures}): ${message}`
          );
        }
      } finally {
        if (statusPagePromise) {
          const pageLoaded = await statusPagePromise;
          if (pageLoaded && typeof onStatusPageSuccess === 'function') {
            try {
              await onStatusPageSuccess(state.incidents, Date.now());
            } catch (cbErr) {
              logger.warn?.(`Chyba v onStatusPageSuccess callbacku: ${cbErr?.message || cbErr}`);
            }
          }
        }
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
      : ageMs > currentConfig.cacheStaleAfterMs;
    const monitoringAvailable = state.configured
      && state.lastSuccessMs !== null
      && !(state.consecutiveFailures > 0 && isStale);

    return {
      configured: state.configured,
      statusPageConfigured: state.statusPageConfigured,
      monitors: state.monitors,
      incident: state.incident,
      incidents: state.incidents,
      maintenances: state.maintenances,
      heartbeatsByMonitorId: state.heartbeatsByMonitorId,
      uptime24hByMonitorId: state.uptime24hByMonitorId,
      statusPageMonitorIdByName: state.statusPageMonitorIdByName,
      statusPageGroupByMonitorId: state.statusPageGroupByMonitorId,
      fallbackHeartbeatsByKey: state.fallbackHeartbeatsByKey,
      lastSuccessAt: state.lastSuccessAt,
      lastAttemptAt: state.lastAttemptAt,
      lastError: state.lastError,
      lastStatusPageError: state.lastStatusPageError,
      consecutiveFailures: state.consecutiveFailures,
      ageMs,
      isStale,
      monitoringAvailable,
    };
  }

  function schedulePolling() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    if (!started || !configured) return;
    timer = setInterval(() => {
      void refresh();
    }, currentConfig.pollIntervalMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  }

  function start() {
    started = true;
    if (!configured) {
      logger.warn?.('UPTIME_KUMA_URL není nastaveno — chybová stránka poběží ve fallback režimu bez monitoringu.');
      return;
    }
    if (timer) return;

    void refresh();
    schedulePolling();
  }

  function stop() {
    started = false;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function reconfigure(nextConfig) {
    const prevBaseUrl = baseUrl;
    const prevSlug = slug;
    applyConfig(nextConfig);
    if (!statusPageConfigured) {
      state.incident = null;
      state.incidents = [];
      state.maintenances = [];
      state.heartbeatsByMonitorId = new Map();
      state.uptime24hByMonitorId = new Map();
      state.statusPageMonitorIdByName = new Map();
      state.statusPageGroupByMonitorId = new Map();
      state.lastStatusPageError = null;
    }
    if (prevBaseUrl !== baseUrl) {
      metricsSeriesTracker.clear();
    }
    if (prevBaseUrl !== baseUrl && !configured) {
      state.monitors = [];
      state.lastError = null;
    } else if (prevSlug !== slug && statusPageConfigured) {
      state.incident = null;
      state.incidents = [];
      state.maintenances = [];
    }
    schedulePolling();
    if (configured) {
      void refresh();
    }
  }

  return {
    refresh,
    getSnapshot,
    start,
    stop,
    reconfigure,
  };
}
