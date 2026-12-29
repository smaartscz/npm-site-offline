import net from 'node:net';

const PREFERRED_HTTP_TYPES = new Set(['http', 'keyword', 'json-query', 'real-browser']);
const MULTI_PART_TLDS = new Set([
  'co.uk',
  'org.uk',
  'gov.uk',
  'ac.uk',
  'com.au',
  'co.jp',
  'co.nz',
  'com.br',
]);

/**
 * Normalizes a Host / X-Forwarded-Host header value into a safe lowercase hostname.
 */
export function normalizeHost(rawHost) {
  if (typeof rawHost !== 'string') return '';

  let host = rawHost.split(',')[0].trim();
  if (!host) return '';

  // Strip bracketed IPv6 with optional port: [::1]:8080 -> ::1
  if (host.startsWith('[')) {
    const closeIdx = host.indexOf(']');
    if (closeIdx !== -1) {
      host = host.slice(1, closeIdx);
    }
  } else {
    // Strip :port when there is a single colon (IPv4 or DNS name)
    const firstColon = host.indexOf(':');
    const lastColon = host.lastIndexOf(':');
    if (firstColon !== -1 && firstColon === lastColon) {
      host = host.slice(0, firstColon);
    }
  }

  // Remove trailing dots, whitespace, control characters and unsafe markup characters
  host = host
    .toLowerCase()
    .replace(/\.+$/, '')
    .replace(/[^a-z0-9._:-]/g, '')
    .slice(0, 253);

  return host;
}

/**
 * Creates a readable service name fallback from a hostname when no map or monitor exists.
 */
export function humanizeHostname(host) {
  const normalized = normalizeHost(host);
  if (!normalized) return 'Neznámá služba';
  if (net.isIP(normalized)) return normalized;

  const labels = normalized.split('.').filter(Boolean);
  if (labels.length === 0) return 'Neznámá služba';

  if (labels[0] === 'www' && labels.length > 1) {
    labels.shift();
  }

  let candidate = labels[0];
  if (labels.length >= 2) {
    const tail = `${labels[labels.length - 2]}.${labels[labels.length - 1]}`;
    if (labels.length === 2 || (labels.length === 3 && MULTI_PART_TLDS.has(tail))) {
      candidate = labels[0];
    }
  }

  const words = candidate
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1));

  return words.length > 0 ? words.join(' ') : normalized;
}

/**
 * Finds exact or most-specific wildcard mapping (e.g. "*.dev.domena.cz") in servicesMap.
 */
export function findManualMapping(host, servicesMap) {
  const normalized = normalizeHost(host);
  if (!normalized || !servicesMap?.hosts) return null;

  const hosts = servicesMap.hosts;
  if (Object.prototype.hasOwnProperty.call(hosts, normalized)) {
    return hosts[normalized];
  }

  let bestMatch = null;
  let bestSuffixLen = -1;

  for (const [pattern, config] of Object.entries(hosts)) {
    const normalizedPattern = pattern.trim().toLowerCase();
    if (!normalizedPattern.startsWith('*.')) continue;
    const suffix = normalizedPattern.slice(1); // includes leading dot, e.g. ".dev.domena.cz"
    if (suffix.length < 2) continue;

    if (normalized.endsWith(suffix) && normalized.length > suffix.length && suffix.length > bestSuffixLen) {
      bestMatch = config;
      bestSuffixLen = suffix.length;
    }
  }

  return bestMatch;
}

function pickBestMonitor(candidates) {
  if (!candidates || candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  const sorted = [...candidates].sort((a, b) => {
    const aPreferred = PREFERRED_HTTP_TYPES.has(a.type) ? 0 : 1;
    const bPreferred = PREFERRED_HTTP_TYPES.has(b.type) ? 0 : 1;
    if (aPreferred !== bPreferred) return aPreferred - bPreferred;
    const aHasUrl = a.urlHostname ? 0 : 1;
    const bHasUrl = b.urlHostname ? 0 : 1;
    if (aHasUrl !== bHasUrl) return aHasUrl - bHasUrl;
    return String(a.id ?? a.name).localeCompare(String(b.id ?? b.name));
  });

  return sorted[0];
}

function matchMonitorManually(mapping, monitors) {
  if (!mapping || !monitors.length) return null;

  if (mapping.monitorId !== undefined && mapping.monitorId !== null && String(mapping.monitorId).trim() !== '') {
    const targetId = String(mapping.monitorId).trim();
    const byId = monitors.find((m) => m.id === targetId);
    if (byId) return byId;
  }

  if (typeof mapping.monitorName === 'string' && mapping.monitorName.trim()) {
    const targetName = mapping.monitorName.trim().toLowerCase();
    const byName = monitors.find((m) => m.name && m.name.toLowerCase() === targetName);
    if (byName) return byName;
  }

  if (typeof mapping.monitorHostname === 'string' && mapping.monitorHostname.trim()) {
    const targetHost = normalizeHost(mapping.monitorHostname);
    const byHostname = pickBestMonitor(
      monitors.filter((m) => m.hostname === targetHost || m.urlHostname === targetHost)
    );
    if (byHostname) return byHostname;
  }

  return null;
}

function stripWww(host) {
  return host.startsWith('www.') ? host.slice(4) : host;
}

function matchMonitorAutomatically(host, monitors) {
  if (!host || !monitors.length) return null;

  const byUrlHost = pickBestMonitor(monitors.filter((m) => m.urlHostname === host));
  if (byUrlHost) return byUrlHost;

  const byMonitorHost = pickBestMonitor(monitors.filter((m) => m.hostname === host));
  if (byMonitorHost) return byMonitorHost;

  const strippedHost = stripWww(host);
  const byWwwStripped = pickBestMonitor(
    monitors.filter(
      (m) =>
        (m.urlHostname && stripWww(m.urlHostname) === strippedHost) ||
        (m.hostname && stripWww(m.hostname) === strippedHost)
    )
  );
  if (byWwwStripped) return byWwwStripped;

  const byExactName = pickBestMonitor(monitors.filter((m) => m.name && m.name.toLowerCase() === host));
  if (byExactName) return byExactName;

  return null;
}

/**
 * Resolves display metadata and Uptime Kuma monitor state for an incoming hostname.
 */
export function resolveServiceStatus({ host, servicesMap, kumaSnapshot, defaultStatusPageUrl = '' }) {
  const normalizedHost = normalizeHost(host);
  const monitors = Array.isArray(kumaSnapshot?.monitors) ? kumaSnapshot.monitors : [];
  const manualMapping = findManualMapping(normalizedHost, servicesMap);

  let monitor = null;
  let matchSource = 'fallback';

  if (manualMapping) {
    monitor = matchMonitorManually(manualMapping, monitors);
    if (monitor) {
      matchSource = 'manual';
    }
  }

  if (!monitor && normalizedHost) {
    monitor = matchMonitorAutomatically(normalizedHost, monitors);
    if (monitor) {
      matchSource = 'auto';
    }
  }

  const displayName =
    (typeof manualMapping?.displayName === 'string' && manualMapping.displayName.trim()) ||
    monitor?.name ||
    humanizeHostname(normalizedHost);

  const description =
    typeof manualMapping?.description === 'string' && manualMapping.description.trim()
      ? manualMapping.description.trim()
      : null;

  const statusPageUrl =
    (typeof manualMapping?.statusPageUrl === 'string' && manualMapping.statusPageUrl.trim()) ||
    (typeof defaultStatusPageUrl === 'string' && defaultStatusPageUrl.trim()) ||
    null;

  let state;
  if (monitor?.status) {
    state = monitor.status;
  } else if (!kumaSnapshot?.configured || (!kumaSnapshot?.lastSuccessAt && kumaSnapshot?.lastError)) {
    state = 'MONITORING_UNAVAILABLE';
  } else {
    state = 'UNMONITORED';
  }

  let heartbeats = [];
  let uptime24h = null;
  if (monitor) {
    const statusPageId =
      monitor.id ||
      kumaSnapshot?.statusPageMonitorIdByName?.get?.(monitor.name?.toLowerCase?.() || '') ||
      null;
    const spHeartbeats = statusPageId ? kumaSnapshot?.heartbeatsByMonitorId?.get?.(statusPageId) : null;
    const fallbackKey = monitor.id || (monitor.name ? monitor.name.toLowerCase() : null);
    const fbHeartbeats = fallbackKey ? kumaSnapshot?.fallbackHeartbeatsByKey?.get?.(fallbackKey) : null;

    if (Array.isArray(spHeartbeats) && spHeartbeats.length > 0) {
      heartbeats = spHeartbeats;
    } else if (Array.isArray(fbHeartbeats) && fbHeartbeats.length > 0) {
      heartbeats = fbHeartbeats;
    }

    const spUptime = statusPageId ? kumaSnapshot?.uptime24hByMonitorId?.get?.(statusPageId) : undefined;
    if (typeof spUptime === 'number' && Number.isFinite(spUptime)) {
      uptime24h = spUptime;
    } else if (heartbeats.length > 0) {
      const upCount = heartbeats.filter((hb) => hb.status === 'UP' || hb.status === 'MAINTENANCE').length;
      uptime24h = Math.round((upCount / heartbeats.length) * 1000) / 10;
    }
  }

  const incidents = Array.isArray(kumaSnapshot?.incidents)
    ? kumaSnapshot.incidents.filter(Boolean)
    : kumaSnapshot?.incident
      ? [kumaSnapshot.incident]
      : [];

  return {
    host: normalizedHost || 'neznamy-host',
    displayName,
    description,
    statusPageUrl,
    matchSource,
    state,
    incident: incidents[0] ?? null,
    incidents,
    maintenances: Array.isArray(kumaSnapshot?.maintenances) ? kumaSnapshot.maintenances : [],
    monitor: monitor
      ? {
          id: monitor.id,
          name: monitor.name,
          type: monitor.type,
          responseTimeMs: monitor.responseTimeMs,
          certDaysRemaining: monitor.certDaysRemaining,
          certIsValid: monitor.certIsValid,
          heartbeats,
          uptime24h,
        }
      : null,
    monitoring: {
      configured: Boolean(kumaSnapshot?.configured),
      lastSuccessAt: kumaSnapshot?.lastSuccessAt ?? null,
      ageMs: kumaSnapshot?.ageMs ?? null,
      isStale: Boolean(kumaSnapshot?.isStale),
      lastError: kumaSnapshot?.lastError ?? null,
    },
  };
}
