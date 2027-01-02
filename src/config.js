import fs from 'node:fs';
import path from 'node:path';

const LOG_LEVELS = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

/**
 * Lightweight .env loader without external dependencies.
 * Existing process.env variables always take precedence.
 */
export function loadDotEnv(filePath = path.resolve(process.cwd(), '.env')) {
  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return false;
    }
    throw err;
  }

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;

    const [, key, rawValue] = match;
    if (Object.prototype.hasOwnProperty.call(process.env, key)) continue;

    let value = rawValue.trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      const quote = value[0];
      value = value.slice(1, -1);
      if (quote === '"') {
        value = value
          .replace(/\\n/g, '\n')
          .replace(/\\r/g, '\r')
          .replace(/\\t/g, '\t')
          .replace(/\\"/g, '"')
          .replace(/\\\\/g, '\\');
      }
    } else {
      const commentIndex = value.indexOf(' #');
      if (commentIndex !== -1) {
        value = value.slice(0, commentIndex).trim();
      }
    }

    process.env[key] = value;
  }

  return true;
}

function parseInteger(value, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return fallback;
  }
  const parsed = Number.parseInt(String(value).trim(), 10);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    return fallback;
  }
  return parsed;
}

function parseBoolean(value, fallback = false) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return fallback;
  }
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

export function parseStatusPageSlug(value) {
  if (value === undefined || value === null) return '';
  let slug = String(value).trim();
  if (!slug) return '';
  slug = slug.replace(/^\/+|\/+$/g, '');
  slug = slug.replace(/^status\/+/i, '');
  return slug.replace(/^\/+|\/+$/g, '');
}

export function parseCsvList(value) {
  if (value === undefined || value === null) return [];
  return String(value)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

export const VALID_INCIDENT_STYLES = new Set(['danger', 'warning', 'info', 'primary', 'light', 'dark']);

export function createLogger(level = 'info') {
  const threshold = LOG_LEVELS[String(level).toLowerCase()] ?? LOG_LEVELS.info;

  const emit = (name, args) => {
    if ((LOG_LEVELS[name] ?? LOG_LEVELS.info) < threshold) return;
    const prefix = `[${new Date().toISOString()}] [${name.toUpperCase()}]`;
    const fn = name === 'error' ? console.error : name === 'warn' ? console.warn : console.log;
    fn(prefix, ...args);
  };

  return {
    debug: (...args) => emit('debug', args),
    info: (...args) => emit('info', args),
    warn: (...args) => emit('warn', args),
    error: (...args) => emit('error', args),
  };
}

export function loadConfig(env = process.env) {
  const logLevel = String(env.LOG_LEVEL || 'info').trim().toLowerCase();
  const rawIncidentStyle = String(env.AUTO_INCIDENT_STYLE || 'danger').trim().toLowerCase();
  const uptimeKumaStatusPageSlug = parseStatusPageSlug(env.UPTIME_KUMA_STATUS_PAGE_SLUG);
  const externalUptimeKumaUrl = String(env.EXTERNAL_UPTIME_KUMA_URL || '').trim().replace(/\/+$/, '');
  const rawExternalSlug = parseStatusPageSlug(env.EXTERNAL_UPTIME_KUMA_STATUS_PAGE_SLUG);
  const defaultDataDir = path.resolve(process.cwd(), 'data');
  const dataDir = String(env.DATA_DIR || defaultDataDir).trim() || defaultDataDir;
  const settingsPath = String(env.SETTINGS_PATH || path.join(dataDir, 'settings.json')).trim();

  return {
    port: parseInteger(env.PORT, 8080, { min: 1, max: 65535 }),
    host: String(env.HOST || '0.0.0.0').trim() || '0.0.0.0',
    uptimeKumaUrl: String(env.UPTIME_KUMA_URL || '').trim().replace(/\/+$/, ''),
    uptimeKumaApiKey: String(env.UPTIME_KUMA_API_KEY || '').trim(),
    uptimeKumaUsername: String(env.UPTIME_KUMA_USERNAME || '').trim(),
    uptimeKumaPassword: String(env.UPTIME_KUMA_PASSWORD || ''),
    uptimeKumaToken: String(env.UPTIME_KUMA_TOKEN || '').trim(),
    uptimeKumaStatusPageSlug,
    autoIncidentEnabled: parseBoolean(env.AUTO_INCIDENT_ENABLED, false),
    autoIncidentDelayMs: parseInteger(env.AUTO_INCIDENT_DELAY_MS, 300000, { min: 5000 }),
    autoIncidentResolveDelayMs: parseInteger(env.AUTO_INCIDENT_RESOLVE_DELAY_MS, 60000, { min: 0 }),
    autoIncidentStyle: VALID_INCIDENT_STYLES.has(rawIncidentStyle) ? rawIncidentStyle : 'danger',
    autoIncidentTitlePrefix: String(env.AUTO_INCIDENT_TITLE_PREFIX || '').trim(),
    autoIncidentIncludeMonitors: parseCsvList(env.AUTO_INCIDENT_INCLUDE_MONITORS),
    autoIncidentExcludeMonitors: parseCsvList(env.AUTO_INCIDENT_EXCLUDE_MONITORS),
    autoIncidentAllowUnpinAllFallback: parseBoolean(env.AUTO_INCIDENT_ALLOW_UNPIN_ALL_FALLBACK, false),
    incidentSyncEnabled: parseBoolean(env.INCIDENT_SYNC_ENABLED, false),
    externalUptimeKumaUrl,
    externalUptimeKumaStatusPageSlug: rawExternalSlug || (externalUptimeKumaUrl ? uptimeKumaStatusPageSlug : ''),
    externalUptimeKumaApiKey: String(env.EXTERNAL_UPTIME_KUMA_API_KEY || '').trim(),
    externalUptimeKumaUsername: String(env.EXTERNAL_UPTIME_KUMA_USERNAME || '').trim(),
    externalUptimeKumaPassword: String(env.EXTERNAL_UPTIME_KUMA_PASSWORD || ''),
    externalUptimeKumaToken: String(env.EXTERNAL_UPTIME_KUMA_TOKEN || '').trim(),
    externalUptimeKumaTimeoutMs: parseInteger(env.EXTERNAL_UPTIME_KUMA_TIMEOUT_MS, 8000, { min: 1000, max: 60000 }),
    externalAutoIncidentIncludeMonitors: parseCsvList(env.EXTERNAL_AUTO_INCIDENT_INCLUDE_MONITORS),
    externalAutoIncidentExcludeMonitors: parseCsvList(env.EXTERNAL_AUTO_INCIDENT_EXCLUDE_MONITORS),
    pollIntervalMs: parseInteger(env.POLL_INTERVAL_MS, 15000, { min: 1000 }),
    uptimeKumaTimeoutMs: parseInteger(env.UPTIME_KUMA_TIMEOUT_MS, 3000, { min: 200, max: 60000 }),
    cacheStaleAfterMs: parseInteger(env.CACHE_STALE_AFTER_MS, 120000, { min: 1000 }),
    servicesMapPath: String(env.SERVICES_MAP_PATH || path.resolve(process.cwd(), 'config/services.json')).trim(),
    autoReloadSeconds: parseInteger(env.AUTO_RELOAD_SECONDS, 30, { min: 0, max: 3600 }),
    statusPageUrl: String(env.STATUS_PAGE_URL || '').trim(),
    enablePreviewEndpoint: parseBoolean(env.ENABLE_PREVIEW_ENDPOINT, false),
    enableStatusApi: parseBoolean(env.ENABLE_STATUS_API, true),
    enableAdminUi: parseBoolean(env.ENABLE_ADMIN_UI, false),
    dataDir,
    settingsPath,
    logLevel: Object.prototype.hasOwnProperty.call(LOG_LEVELS, logLevel) ? logLevel : 'info',
  };
}

export function loadServicesMap(filePath, logger = console) {
  if (!filePath) {
    return { hosts: {} };
  }

  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { hosts: {} };
    }
    logger.warn?.(`Nepodařilo se přečíst mapování služeb (${filePath}): ${err.message}`);
    return { hosts: {} };
  }

  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      logger.warn?.(`Soubor mapování služeb (${filePath}) nemá očekávaný JSON objekt.`);
      return { hosts: {} };
    }
    const rawHosts = parsed.hosts && typeof parsed.hosts === 'object' && !Array.isArray(parsed.hosts)
      ? parsed.hosts
      : {};
    const hosts = {};
    for (const [key, value] of Object.entries(rawHosts)) {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        hosts[key.trim().toLowerCase()] = value;
      }
    }
    return { hosts };
  } catch (err) {
    logger.warn?.(`Neplatný JSON v souboru mapování služeb (${filePath}): ${err.message}`);
    return { hosts: {} };
  }
}
