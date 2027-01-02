import fs from 'node:fs';
import path from 'node:path';
import { parseCsvList, parseStatusPageSlug, VALID_INCIDENT_STYLES } from './config.js';

export const SECRET_FIELDS = [
  'uptimeKumaApiKey',
  'uptimeKumaPassword',
  'uptimeKumaToken',
  'externalUptimeKumaApiKey',
  'externalUptimeKumaPassword',
  'externalUptimeKumaToken',
];

const SECRET_FIELD_SET = new Set(SECRET_FIELDS);

const URL_FIELDS = new Set(['uptimeKumaUrl', 'externalUptimeKumaUrl', 'statusPageUrl']);
const SLUG_FIELDS = new Set(['uptimeKumaStatusPageSlug', 'externalUptimeKumaStatusPageSlug']);
const BOOLEAN_FIELDS = new Set([
  'autoIncidentEnabled',
  'autoIncidentAllowUnpinAllFallback',
  'incidentSyncEnabled',
]);
const STRING_FIELDS = new Set([
  'autoIncidentTitlePrefix',
  'uptimeKumaUsername',
  'externalUptimeKumaUsername',
]);
const MONITOR_LIST_FIELDS = new Set([
  'autoIncidentIncludeMonitors',
  'autoIncidentExcludeMonitors',
  'externalAutoIncidentIncludeMonitors',
  'externalAutoIncidentExcludeMonitors',
]);
const INTEGER_BOUNDS = {
  autoIncidentDelayMs: { min: 5000, max: Number.MAX_SAFE_INTEGER },
  autoIncidentResolveDelayMs: { min: 0, max: Number.MAX_SAFE_INTEGER },
  externalUptimeKumaTimeoutMs: { min: 1000, max: 60000 },
  autoReloadSeconds: { min: 0, max: 3600 },
  pollIntervalMs: { min: 1000, max: Number.MAX_SAFE_INTEGER },
  uptimeKumaTimeoutMs: { min: 200, max: 60000 },
  cacheStaleAfterMs: { min: 1000, max: Number.MAX_SAFE_INTEGER },
};

const EDITABLE_KEYS = [
  ...URL_FIELDS,
  ...SLUG_FIELDS,
  ...BOOLEAN_FIELDS,
  ...STRING_FIELDS,
  ...MONITOR_LIST_FIELDS,
  ...Object.keys(INTEGER_BOUNDS),
  'autoIncidentStyle',
  ...SECRET_FIELDS,
];

function capitalize(str) {
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function normalizeHttpUrlOrEmpty(raw, { stripTrailingSlashes = false } = {}) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Neplatná URL adresa: "${trimmed}"`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`URL musí používat protokol http:// nebo https://: "${trimmed}"`);
  }
  return stripTrailingSlashes ? trimmed.replace(/\/+$/, '') : trimmed;
}

function parseMonitorList(raw) {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item ?? '').trim()).filter(Boolean);
  }
  if (typeof raw === 'string') {
    return parseCsvList(raw);
  }
  return [];
}

function parseBoundedInt(raw, key, bounds) {
  const num = typeof raw === 'number' ? raw : Number.parseInt(String(raw ?? '').trim(), 10);
  if (!Number.isFinite(num) || !Number.isInteger(Math.trunc(num))) {
    throw new Error(`Pole "${key}" musí být celé číslo.`);
  }
  const intVal = Math.trunc(num);
  if (intVal < bounds.min || intVal > bounds.max) {
    const maxLabel = bounds.max === Number.MAX_SAFE_INTEGER ? '∞' : String(bounds.max);
    throw new Error(`Pole "${key}" musí být v rozsahu ${bounds.min}–${maxLabel}.`);
  }
  return intVal;
}

function parseBoolStrict(raw, key) {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number' && (raw === 0 || raw === 1)) return Boolean(raw);
  if (typeof raw === 'string') {
    const normalized = raw.trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
    if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  }
  throw new Error(`Pole "${key}" musí být boolean (true/false).`);
}

function sanitizeHostKey(rawKey) {
  if (typeof rawKey !== 'string') return '';
  let host = rawKey.trim().toLowerCase();
  if (!host) return '';
  // Remove leading protocol if user pasted a full URL
  host = host.replace(/^https?:\/\//i, '');
  // Strip path/query/hash
  const slashIdx = host.search(/[/?#]/);
  if (slashIdx !== -1) host = host.slice(0, slashIdx);
  // Strip trailing dot
  host = host.replace(/\.+$/, '');
  // Strip port if present (non-IPv6)
  if (!host.startsWith('[') && /:\d+$/.test(host)) {
    host = host.replace(/:\d+$/, '');
  }
  // Keep only safe hostname/wildcard chars
  host = host.replace(/[^a-z0-9._*-]/g, '').slice(0, 253);
  return host;
}

export function sanitizeServicesHosts(rawHosts) {
  if (!rawHosts || typeof rawHosts !== 'object' || Array.isArray(rawHosts)) {
    return {};
  }
  const result = {};
  for (const [rawKey, rawEntry] of Object.entries(rawHosts)) {
    const hostKey = sanitizeHostKey(rawKey);
    if (!hostKey || !rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) {
      continue;
    }
    const entry = {};
    const displayName = typeof rawEntry.displayName === 'string' ? rawEntry.displayName.trim() : '';
    if (displayName) entry.displayName = displayName;

    if (rawEntry.monitorId !== undefined && rawEntry.monitorId !== null) {
      const monitorId = String(rawEntry.monitorId).trim();
      if (monitorId) entry.monitorId = monitorId;
    }

    const monitorName = typeof rawEntry.monitorName === 'string' ? rawEntry.monitorName.trim() : '';
    if (monitorName) entry.monitorName = monitorName;

    const monitorHostname =
      typeof rawEntry.monitorHostname === 'string' ? rawEntry.monitorHostname.trim() : '';
    if (monitorHostname) entry.monitorHostname = monitorHostname;

    const description = typeof rawEntry.description === 'string' ? rawEntry.description.trim() : '';
    if (description) entry.description = description;

    if (typeof rawEntry.statusPageUrl === 'string' && rawEntry.statusPageUrl.trim()) {
      const safeUrl = normalizeHttpUrlOrEmpty(rawEntry.statusPageUrl);
      if (safeUrl) entry.statusPageUrl = safeUrl;
    }

    if (Object.keys(entry).length > 0) {
      result[hostKey] = entry;
    }
  }
  return result;
}

export function loadSettings(filePath, logger = console) {
  if (!filePath) return {};
  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return {};
    }
    logger.warn?.(`Nepodařilo se přečíst uložená nastavení (${filePath}): ${err.message}`);
    return {};
  }

  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      logger.warn?.(`Soubor uložených nastavení (${filePath}) neobsahuje JSON objekt.`);
      return {};
    }
    return parsed;
  } catch (err) {
    logger.warn?.(`Neplatný JSON v souboru uložených nastavení (${filePath}): ${err.message}`);
    return {};
  }
}

export function checkSettingsWritable(filePath) {
  if (!filePath) {
    return { writable: false, error: 'Není nastavena cesta k settings.json.' };
  }
  try {
    if (fs.existsSync(filePath)) {
      fs.accessSync(filePath, fs.constants.W_OK);
      return { writable: true, error: null };
    }
    let dir = path.dirname(filePath);
    while (!fs.existsSync(dir)) {
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
    fs.accessSync(dir, fs.constants.W_OK);
    return { writable: true, error: null };
  } catch (err) {
    return { writable: false, error: err?.message || 'Cesta není zapisovatelná.' };
  }
}

export function saveSettings(filePath, settingsObj) {
  if (!filePath) {
    throw new Error('Není nastavena cesta k settings.json.');
  }
  const dir = path.dirname(filePath);
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  const content = `${JSON.stringify(settingsObj, null, 2)}\n`;
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw new Error(`Nepodařilo se uložit nastavení do ${filePath}: ${err?.message || err}`);
  }
}

export function resetSettings(filePath) {
  if (!filePath) return;
  try {
    fs.unlinkSync(filePath);
  } catch (err) {
    if (err && err.code === 'ENOENT') return;
    throw new Error(`Nepodařilo se odstranit ${filePath}: ${err?.message || err}`);
  }
}

export function sanitizeSettingsPatch(patch, { currentSettings = {} } = {}) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new Error('Očekáván JSON objekt s nastavením.');
  }

  const next = { ...currentSettings };

  for (const key of EDITABLE_KEYS) {
    if (SECRET_FIELD_SET.has(key)) {
      const clearFlag = `clear${capitalize(key)}`;
      if (patch[clearFlag] === true) {
        next[key] = '';
        continue;
      }
      if (typeof patch[key] === 'string' && patch[key].length > 0) {
        next[key] = key.toLowerCase().includes('password') ? patch[key] : patch[key].trim();
      }
      continue;
    }

    if (!Object.prototype.hasOwnProperty.call(patch, key)) {
      continue;
    }

    const raw = patch[key];

    if (URL_FIELDS.has(key)) {
      next[key] = normalizeHttpUrlOrEmpty(raw, { stripTrailingSlashes: key !== 'statusPageUrl' });
    } else if (SLUG_FIELDS.has(key)) {
      next[key] = parseStatusPageSlug(raw);
    } else if (BOOLEAN_FIELDS.has(key)) {
      next[key] = parseBoolStrict(raw, key);
    } else if (INTEGER_BOUNDS[key]) {
      next[key] = parseBoundedInt(raw, key, INTEGER_BOUNDS[key]);
    } else if (key === 'autoIncidentStyle') {
      const normalized = String(raw ?? 'danger').trim().toLowerCase();
      next[key] = VALID_INCIDENT_STYLES.has(normalized) ? normalized : 'danger';
    } else if (STRING_FIELDS.has(key)) {
      next[key] = String(raw ?? '').trim();
    } else if (MONITOR_LIST_FIELDS.has(key)) {
      next[key] = parseMonitorList(raw);
    }
  }

  return next;
}

export function mergeConfigWithSettings(baseConfig, savedSettings = {}) {
  const effective = { ...baseConfig };
  if (!savedSettings || typeof savedSettings !== 'object' || Array.isArray(savedSettings)) {
    return effective;
  }

  for (const key of EDITABLE_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(savedSettings, key)) continue;
    const val = savedSettings[key];

    if (URL_FIELDS.has(key)) {
      if (typeof val === 'string') {
        effective[key] = val.trim() ? val.trim().replace(key !== 'statusPageUrl' ? /\/+$/ : /^$/, '') : '';
      }
    } else if (SLUG_FIELDS.has(key)) {
      if (typeof val === 'string') {
        effective[key] = parseStatusPageSlug(val);
      }
    } else if (BOOLEAN_FIELDS.has(key)) {
      if (typeof val === 'boolean') effective[key] = val;
    } else if (INTEGER_BOUNDS[key]) {
      const b = INTEGER_BOUNDS[key];
      if (typeof val === 'number' && Number.isInteger(val) && val >= b.min && val <= b.max) {
        effective[key] = val;
      }
    } else if (key === 'autoIncidentStyle') {
      const normalized = typeof val === 'string' ? val.trim().toLowerCase() : '';
      if (VALID_INCIDENT_STYLES.has(normalized)) {
        effective[key] = normalized;
      }
    } else if (STRING_FIELDS.has(key) || SECRET_FIELD_SET.has(key)) {
      if (typeof val === 'string') effective[key] = val;
    } else if (MONITOR_LIST_FIELDS.has(key)) {
      if (Array.isArray(val)) {
        effective[key] = val.map((item) => String(item ?? '').trim()).filter(Boolean);
      }
    }
  }

  const hasExternalSlugOverride =
    Object.prototype.hasOwnProperty.call(savedSettings, 'externalUptimeKumaStatusPageSlug') &&
    typeof savedSettings.externalUptimeKumaStatusPageSlug === 'string' &&
    savedSettings.externalUptimeKumaStatusPageSlug.trim() !== '';

  if (effective.externalUptimeKumaUrl && !effective.externalUptimeKumaStatusPageSlug && !hasExternalSlugOverride) {
    effective.externalUptimeKumaStatusPageSlug = effective.uptimeKumaStatusPageSlug || '';
  }

  return effective;
}

export function mergeServicesMap(fileServicesMap, savedSettings = {}) {
  if (
    savedSettings &&
    typeof savedSettings === 'object' &&
    savedSettings.servicesHosts &&
    typeof savedSettings.servicesHosts === 'object' &&
    !Array.isArray(savedSettings.servicesHosts)
  ) {
    return { hosts: sanitizeServicesHosts(savedSettings.servicesHosts) };
  }
  return fileServicesMap && typeof fileServicesMap === 'object' && fileServicesMap.hosts
    ? fileServicesMap
    : { hosts: {} };
}

export function redactConfigForAdmin(effectiveConfig) {
  const redacted = {};
  for (const key of EDITABLE_KEYS) {
    if (SECRET_FIELD_SET.has(key)) {
      redacted[`has${capitalize(key)}`] = Boolean(effectiveConfig[key]);
      continue;
    }
    redacted[key] = effectiveConfig[key];
  }
  return redacted;
}
