import { parseStatusPageSlug } from './config.js';
import {
  checkSettingsWritable,
  redactConfigForAdmin,
  resetSettings as resetSettingsFile,
  sanitizeServicesHosts,
  sanitizeSettingsPatch,
  saveSettings,
} from './settings-store.js';

function buildBasicAuthHeader({ apiKey, username, password }) {
  if (apiKey) {
    return `Basic ${Buffer.from(`:${apiKey}`, 'utf8').toString('base64')}`;
  }
  if (username) {
    return `Basic ${Buffer.from(`${username}:${password ?? ''}`, 'utf8').toString('base64')}`;
  }
  return null;
}

function resolveTestTargetConfig(targetName, effectiveConfig, overrides = {}) {
  const isExternal = targetName === 'external';
  const pick = (key, fallback) =>
    Object.prototype.hasOwnProperty.call(overrides, key) ? overrides[key] : fallback;
  const pickSecret = (key, clearKey, fallback) => {
    if (overrides[clearKey] === true) return '';
    const candidate = overrides[key];
    if (typeof candidate === 'string' && candidate.length > 0) {
      return key.toLowerCase().includes('password') ? candidate : candidate.trim();
    }
    return fallback || '';
  };

  if (isExternal) {
    const rawUrl = pick('externalUptimeKumaUrl', effectiveConfig.externalUptimeKumaUrl);
    const url = String(rawUrl || '').trim().replace(/\/+$/, '');
    const slug = parseStatusPageSlug(
      pick('externalUptimeKumaStatusPageSlug', effectiveConfig.externalUptimeKumaStatusPageSlug)
    );
    const timeoutRaw = Number.parseInt(
      String(pick('externalUptimeKumaTimeoutMs', effectiveConfig.externalUptimeKumaTimeoutMs ?? 8000)),
      10
    );
    const timeoutMs = Number.isFinite(timeoutRaw) ? Math.min(60000, Math.max(1000, timeoutRaw)) : 8000;
    return {
      name: 'external',
      url,
      slug,
      apiKey: pickSecret('externalUptimeKumaApiKey', 'clearExternalUptimeKumaApiKey', effectiveConfig.externalUptimeKumaApiKey),
      username: String(pick('externalUptimeKumaUsername', effectiveConfig.externalUptimeKumaUsername || '')).trim(),
      password: pickSecret('externalUptimeKumaPassword', 'clearExternalUptimeKumaPassword', effectiveConfig.externalUptimeKumaPassword),
      token: pickSecret('externalUptimeKumaToken', 'clearExternalUptimeKumaToken', effectiveConfig.externalUptimeKumaToken),
      timeoutMs,
    };
  }

  const rawUrl = pick('uptimeKumaUrl', effectiveConfig.uptimeKumaUrl);
  const url = String(rawUrl || '').trim().replace(/\/+$/, '');
  const slug = parseStatusPageSlug(
    pick('uptimeKumaStatusPageSlug', effectiveConfig.uptimeKumaStatusPageSlug)
  );
  const timeoutRaw = Number.parseInt(
    String(pick('uptimeKumaTimeoutMs', effectiveConfig.uptimeKumaTimeoutMs ?? 5000)),
    10
  );
  const timeoutMs = Number.isFinite(timeoutRaw) ? Math.min(60000, Math.max(1000, timeoutRaw)) : 5000;
  return {
    name: 'local',
    url,
    slug,
    apiKey: pickSecret('uptimeKumaApiKey', 'clearUptimeKumaApiKey', effectiveConfig.uptimeKumaApiKey),
    username: String(pick('uptimeKumaUsername', effectiveConfig.uptimeKumaUsername || '')).trim(),
    password: pickSecret('uptimeKumaPassword', 'clearUptimeKumaPassword', effectiveConfig.uptimeKumaPassword),
    token: pickSecret('uptimeKumaToken', 'clearUptimeKumaToken', effectiveConfig.uptimeKumaToken),
    timeoutMs: Math.max(timeoutMs, 5000),
  };
}

const HOST_FIRST_MONITOR_TYPES = new Set([
  'ping',
  'port',
  'dns',
  'mqtt',
  'steam',
  'gamedig',
  'sqlserver',
  'postgres',
  'mysql',
  'mongodb',
  'radius',
  'redis',
  'tailscale-ping',
  'snmp',
]);

function buildMonitorsList(snapshot) {
  const monitors = Array.isArray(snapshot?.monitors) ? snapshot.monitors : [];
  return monitors
    .map((mon) => {
      const idStr = mon.id !== null && mon.id !== undefined ? String(mon.id) : '';
      const lowerName = typeof mon.name === 'string' ? mon.name.trim().toLowerCase() : '';
      const mappedId = snapshot?.statusPageMonitorIdByName?.get(lowerName);
      const uptimeKey =
        idStr && snapshot?.uptime24hByMonitorId?.has(idStr)
          ? idStr
          : (mappedId ?? idStr);
      const uptime24h =
        uptimeKey && snapshot?.uptime24hByMonitorId?.has(uptimeKey)
          ? snapshot.uptime24hByMonitorId.get(uptimeKey)
          : null;

      const groupKey =
        idStr && snapshot?.statusPageGroupByMonitorId?.has(idStr)
          ? idStr
          : (mappedId ?? idStr);
      const group =
        groupKey && snapshot?.statusPageGroupByMonitorId?.has(groupKey)
          ? snapshot.statusPageGroupByMonitorId.get(groupKey)
          : '';
      const port = mon.port || '';
      const hostTarget = mon.hostname && port ? `${mon.hostname}:${port}` : mon.hostname || '';
      const target = HOST_FIRST_MONITOR_TYPES.has(mon.type)
        ? (hostTarget || mon.url || '')
        : (mon.url || hostTarget || '');

      return {
        id: idStr,
        name: mon.name || idStr || 'Neznámý monitor',
        type: mon.type || '',
        status: mon.status || 'UNKNOWN',
        statusCode: mon.statusCode ?? null,
        responseTimeMs: typeof mon.responseTimeMs === 'number' ? mon.responseTimeMs : null,
        url: mon.url || '',
        hostname: mon.hostname || '',
        port,
        target,
        group,
        uptime24h,
      };
    })
    .sort((a, b) => {
      const byName = String(a.name).localeCompare(String(b.name), 'cs');
      if (byName !== 0) return byName;
      const aNum = /^\d+$/.test(a.id) ? Number(a.id) : NaN;
      const bNum = /^\d+$/.test(b.id) ? Number(b.id) : NaN;
      if (Number.isFinite(aNum) && Number.isFinite(bNum)) return aNum - bNum;
      return String(a.id).localeCompare(String(b.id), 'cs');
    });
}

export function createAdminController({
  baseConfig,
  getConfig,
  getSavedSettings,
  getServicesMap,
  onConfigUpdated,
  kumaClient,
  autoIncidentManager = null,
  incidentSyncManager = null,
  socketClient = null,
  fetchImpl = fetch,
  logger = console,
}) {
  function getState() {
    const effectiveConfig = getConfig();
    const saved = getSavedSettings() || {};
    const snapshot = kumaClient.getSnapshot();
    const writableStatus = checkSettingsWritable(baseConfig.settingsPath);

    return {
      settings: redactConfigForAdmin(effectiveConfig),
      settingsPath: baseConfig.settingsPath,
      writable: writableStatus.writable,
      writableError: writableStatus.error,
      hasSavedSettings: Object.keys(saved).length > 0,
      hasSavedServicesHosts: Boolean(
        saved.servicesHosts && typeof saved.servicesHosts === 'object'
      ),
      monitoring: {
        configured: snapshot.configured,
        statusPageConfigured: snapshot.statusPageConfigured,
        available: snapshot.monitoringAvailable,
        isStale: snapshot.isStale,
        monitorsCount: snapshot.monitors.length,
        lastSuccessAt: snapshot.lastSuccessAt,
        lastError: snapshot.lastError,
        lastStatusPageError: snapshot.lastStatusPageError,
      },
      autoIncident: autoIncidentManager ? autoIncidentManager.getStatus() : { enabled: false },
      incidentSync: incidentSyncManager ? incidentSyncManager.getStatus() : { enabled: false },
      monitors: buildMonitorsList(snapshot),
      servicesHosts: getServicesMap()?.hosts || {},
      generatedAt: new Date().toISOString(),
    };
  }

  function saveSettingsPatch(patch) {
    const nextSaved = sanitizeSettingsPatch(patch, {
      currentSettings: getSavedSettings() || {},
    });
    saveSettings(baseConfig.settingsPath, nextSaved);
    onConfigUpdated(nextSaved);
    logger.info?.(`Nastavení uloženo přes WebGUI do ${baseConfig.settingsPath}.`);
    return getState();
  }

  function saveServicesHosts(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body) || !body.hosts || typeof body.hosts !== 'object' || Array.isArray(body.hosts)) {
      throw new Error('Očekáván JSON objekt s polem "hosts".');
    }
    const sanitizedHosts = sanitizeServicesHosts(body.hosts);
    const nextSaved = {
      ...(getSavedSettings() || {}),
      servicesHosts: sanitizedHosts,
    };
    saveSettings(baseConfig.settingsPath, nextSaved);
    onConfigUpdated(nextSaved);
    logger.info?.(
      `Mapování služeb (${Object.keys(sanitizedHosts).length} záznamů) uloženo přes WebGUI.`
    );
    return getState();
  }

  function resetSettings() {
    resetSettingsFile(baseConfig.settingsPath);
    onConfigUpdated({});
    logger.info?.('Uložená nastavení WebGUI byla smazána — obnoveny výchozí hodnoty z .env.');
    return getState();
  }

  async function refreshNow() {
    await kumaClient.refresh();
    return getState();
  }

  async function testConnection({ target = 'local', overrides = {} } = {}) {
    const targetName = target === 'external' ? 'external' : 'local';
    const effectiveConfig = getConfig();
    const targetCfg = resolveTestTargetConfig(targetName, effectiveConfig, overrides || {});

    if (!targetCfg.url) {
      return {
        ok: false,
        target: targetName,
        latencyMs: 0,
        error: 'URL adresa Uptime Kuma není nastavena.',
        http: {},
        socket: { ok: false, error: 'Přeskočeno (chybí URL).' },
      };
    }

    try {
      const parsed = new URL(targetCfg.url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('URL musí používat http:// nebo https://');
      }
    } catch (err) {
      return {
        ok: false,
        target: targetName,
        latencyMs: 0,
        error: `Neplatná URL: ${err.message}`,
        http: {},
        socket: { ok: false, error: 'Přeskočeno (neplatná URL).' },
      };
    }

    const startedAt = Date.now();
    const authHeader = buildBasicAuthHeader(targetCfg);
    const httpChecks = {};

    if (targetName === 'local') {
      try {
        const res = await fetchImpl(`${targetCfg.url}/metrics`, {
          method: 'GET',
          headers: {
            Accept: 'text/plain; version=0.0.4, */*; q=0.1',
            ...(authHeader ? { Authorization: authHeader } : {}),
          },
          signal: AbortSignal.timeout(targetCfg.timeoutMs),
        });
        httpChecks.metrics = res.ok
          ? { ok: true, status: res.status, error: null }
          : { ok: false, status: res.status, error: `HTTP ${res.status}` };
      } catch (err) {
        httpChecks.metrics = { ok: false, status: null, error: err?.message || String(err) };
      }
    }

    if (targetCfg.slug) {
      try {
        const res = await fetchImpl(
          `${targetCfg.url}/api/status-page/${encodeURIComponent(targetCfg.slug)}`,
          {
            method: 'GET',
            headers: {
              Accept: 'application/json',
              ...(authHeader ? { Authorization: authHeader } : {}),
            },
            signal: AbortSignal.timeout(targetCfg.timeoutMs),
          }
        );
        httpChecks.statusPage = res.ok
          ? { ok: true, status: res.status, error: null }
          : { ok: false, status: res.status, error: `HTTP ${res.status}` };
      } catch (err) {
        httpChecks.statusPage = { ok: false, status: null, error: err?.message || String(err) };
      }
    }

    let socketResult;
    if (!socketClient || typeof socketClient.testConnection !== 'function') {
      socketResult = { ok: false, error: 'Socket.IO klient není dostupný.' };
    } else {
      try {
        await socketClient.testConnection(targetCfg);
        socketResult = { ok: true, error: null };
      } catch (err) {
        socketResult = { ok: false, error: err?.message || String(err) };
      }
    }

    const httpAllOk = Object.values(httpChecks).every((check) => check.ok);
    return {
      ok: httpAllOk && socketResult.ok,
      target: targetName,
      latencyMs: Date.now() - startedAt,
      http: httpChecks,
      socket: socketResult,
    };
  }

  return {
    getState,
    saveSettingsPatch,
    saveServicesHosts,
    resetSettings,
    refreshNow,
    testConnection,
  };
}
