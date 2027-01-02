const STATUS_MAP = {
  0: 'DOWN',
  1: 'UP',
  2: 'PENDING',
  3: 'MAINTENANCE',
};

const PLACEHOLDER_VALUES = new Set(['null', 'undefined', 'none', 'https://', 'http://', '']);

function cleanLabelValue(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (PLACEHOLDER_VALUES.has(trimmed.toLowerCase())) {
    return null;
  }
  return trimmed;
}

function unescapePromValue(value) {
  let result = '';
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch === '\\' && i + 1 < value.length) {
      const next = value[i + 1];
      if (next === 'n') {
        result += '\n';
        i += 1;
        continue;
      }
      if (next === '"' || next === '\\') {
        result += next;
        i += 1;
        continue;
      }
    }
    result += ch;
  }
  return result;
}

function parseLabels(labelSection) {
  const labels = {};
  if (!labelSection) return labels;

  let i = 0;
  const len = labelSection.length;

  while (i < len) {
    while (i < len && (labelSection[i] === ' ' || labelSection[i] === '\t' || labelSection[i] === ',')) {
      i += 1;
    }
    if (i >= len) break;

    let keyStart = i;
    while (i < len && labelSection[i] !== '=' && labelSection[i] !== ' ' && labelSection[i] !== '\t') {
      i += 1;
    }
    const key = labelSection.slice(keyStart, i).trim();

    while (i < len && (labelSection[i] === ' ' || labelSection[i] === '\t')) i += 1;
    if (labelSection[i] !== '=') break;
    i += 1;
    while (i < len && (labelSection[i] === ' ' || labelSection[i] === '\t')) i += 1;
    if (labelSection[i] !== '"') break;
    i += 1;

    let rawVal = '';
    while (i < len) {
      const ch = labelSection[i];
      if (ch === '\\' && i + 1 < len) {
        rawVal += ch + labelSection[i + 1];
        i += 2;
        continue;
      }
      if (ch === '"') {
        i += 1;
        break;
      }
      rawVal += ch;
      i += 1;
    }

    if (key) {
      labels[key] = unescapePromValue(rawVal);
    }
  }

  return labels;
}

function parseMetricLine(line) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;

  let i = 0;
  const len = trimmed.length;
  while (i < len && trimmed[i] !== '{' && trimmed[i] !== ' ' && trimmed[i] !== '\t') {
    i += 1;
  }
  const name = trimmed.slice(0, i);
  if (!name) return null;

  let labels = {};
  if (trimmed[i] === '{') {
    i += 1;
    const labelStart = i;
    let inQuotes = false;
    while (i < len) {
      const ch = trimmed[i];
      if (ch === '\\' && inQuotes && i + 1 < len) {
        i += 2;
        continue;
      }
      if (ch === '"') {
        inQuotes = !inQuotes;
        i += 1;
        continue;
      }
      if (ch === '}' && !inQuotes) {
        break;
      }
      i += 1;
    }
    if (i >= len || trimmed[i] !== '}') return null;
    labels = parseLabels(trimmed.slice(labelStart, i));
    i += 1;
  }

  const rest = trimmed.slice(i).trim();
  if (!rest) return null;
  const valueToken = rest.split(/\s+/)[0];
  const value = Number(valueToken);
  if (!Number.isFinite(value)) return null;

  return { name, labels, value };
}

function extractUrlHostname(urlValue) {
  if (!urlValue) return null;
  try {
    const parsed = new URL(urlValue);
    return parsed.hostname ? parsed.hostname.toLowerCase().replace(/\.+$/, '') : null;
  } catch {
    return null;
  }
}

function normalizeMonitorHostname(raw) {
  const cleaned = cleanLabelValue(raw);
  if (!cleaned) return null;
  let host = cleaned.toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1);
  }
  return host.replace(/\.+$/, '') || null;
}

const SUPPORTED_METRICS = new Set([
  'monitor_status',
  'monitor_response_time',
  'monitor_cert_days_remaining',
  'monitor_cert_is_valid',
  'monitor_uptime_ratio',
  'monitor_response_time_seconds',
]);

function selectActiveSeries(candidates, { seriesTracker, heartbeatStatusByMonitorId }) {
  if (candidates.length === 1) {
    return candidates[0];
  }

  let pool = candidates;
  const monId = candidates[0]?.id;
  if (monId && heartbeatStatusByMonitorId && typeof heartbeatStatusByMonitorId.get === 'function') {
    const hbStatus = heartbeatStatusByMonitorId.get(String(monId));
    if (hbStatus) {
      const matched = pool.filter((s) => s.status === hbStatus);
      if (matched.length > 0) {
        pool = matched;
      }
    }
  }

  if (seriesTracker && pool.length > 1) {
    let best = null;
    let bestChangedMs = 0;
    for (const candidate of pool) {
      const tracked = seriesTracker.get(candidate.seriesKey);
      const changedMs = tracked?.lastChangedMs ?? 0;
      if (changedMs > 0 && changedMs >= bestChangedMs) {
        bestChangedMs = changedMs;
        best = candidate;
      }
    }
    if (best) {
      return best;
    }
  }

  return pool[pool.length - 1];
}

/**
 * Parses Prometheus text exposition output from Uptime Kuma's `/metrics` endpoint.
 * When `seriesTracker` is supplied, duplicate label-sets for the same `monitor_id`
 * (left behind by Uptime Kuma's `prom-client` after editing a monitor) are resolved
 * in favor of the actively changing series (or latest heartbeat status if provided).
 */
export function parseUptimeKumaMetrics(
  text,
  { seriesTracker = null, nowMs = Date.now(), heartbeatStatusByMonitorId = null } = {}
) {
  if (typeof text !== 'string' || !text.trim()) {
    return [];
  }

  const seriesByKey = new Map();

  for (const line of text.split(/\r?\n/)) {
    const sample = parseMetricLine(line);
    if (!sample || !SUPPORTED_METRICS.has(sample.name)) continue;

    const { labels, value } = sample;
    const id = cleanLabelValue(labels.monitor_id);
    const name = cleanLabelValue(labels.monitor_name);
    const type = cleanLabelValue(labels.monitor_type)?.toLowerCase() ?? null;
    const url = cleanLabelValue(labels.monitor_url);
    const rawHostname = normalizeMonitorHostname(labels.monitor_hostname);
    const port = cleanLabelValue(labels.monitor_port);

    const seriesKey = id
      ? `id:${id}|${name ?? ''}|${type ?? ''}|${url ?? ''}|${rawHostname ?? ''}|${port ?? ''}`
      : `composite:${name ?? ''}|${type ?? ''}|${url ?? ''}|${rawHostname ?? ''}|${port ?? ''}`;

    let series = seriesByKey.get(seriesKey);
    if (!series) {
      series = {
        seriesKey,
        id,
        name: name ?? id ?? 'Bez názvu',
        type,
        url,
        urlHostname: extractUrlHostname(url),
        hostname: rawHostname,
        port,
        statusCode: null,
        status: null,
        responseTimeMs: null,
        certDaysRemaining: null,
        certIsValid: null,
        rawResponseTime: null,
        uptimeRatio1d: null,
        responseTimeSeconds1d: null,
        hasCoreMetric: false,
      };
      seriesByKey.set(seriesKey, series);
    }

    if (sample.name === 'monitor_status') {
      series.statusCode = value;
      series.status = STATUS_MAP[value] ?? null;
      series.hasCoreMetric = true;
    } else if (sample.name === 'monitor_response_time') {
      series.rawResponseTime = value;
      series.responseTimeMs = value >= 0 ? Math.round(value) : null;
      series.hasCoreMetric = true;
    } else if (sample.name === 'monitor_cert_days_remaining') {
      series.certDaysRemaining = Math.floor(value);
      series.hasCoreMetric = true;
    } else if (sample.name === 'monitor_cert_is_valid') {
      series.certIsValid = value === 1;
      series.hasCoreMetric = true;
    } else if (sample.name === 'monitor_uptime_ratio') {
      if (labels.window === '1d' || series.uptimeRatio1d === null) {
        series.uptimeRatio1d = value;
      }
    } else if (sample.name === 'monitor_response_time_seconds') {
      if (labels.window === '1d' || series.responseTimeSeconds1d === null) {
        series.responseTimeSeconds1d = value;
      }
    }
  }

  const allSeries = Array.from(seriesByKey.values()).filter((s) => s.hasCoreMetric);

  if (seriesTracker) {
    const seenSeriesKeys = new Set();
    for (const s of allSeries) {
      seenSeriesKeys.add(s.seriesKey);
      const fingerprint = JSON.stringify([
        s.statusCode,
        s.rawResponseTime,
        s.uptimeRatio1d,
        s.responseTimeSeconds1d,
      ]);
      const prev = seriesTracker.get(s.seriesKey);
      if (!prev) {
        seriesTracker.set(s.seriesKey, {
          fingerprint,
          lastChangedMs: 0,
          firstSeenMs: nowMs,
        });
      } else if (prev.fingerprint !== fingerprint) {
        seriesTracker.set(s.seriesKey, {
          fingerprint,
          lastChangedMs: nowMs,
          firstSeenMs: prev.firstSeenMs,
        });
      }
    }
    for (const existingKey of Array.from(seriesTracker.keys())) {
      if (!seenSeriesKeys.has(existingKey)) {
        seriesTracker.delete(existingKey);
      }
    }
  }

  const groupsByMonitorKey = new Map();
  for (const s of allSeries) {
    const monitorKey = s.id ? `id:${s.id}` : s.seriesKey;
    let group = groupsByMonitorKey.get(monitorKey);
    if (!group) {
      group = [];
      groupsByMonitorKey.set(monitorKey, group);
    }
    group.push(s);
  }

  const result = [];
  for (const candidates of groupsByMonitorKey.values()) {
    const chosen = selectActiveSeries(candidates, { seriesTracker, heartbeatStatusByMonitorId });
    result.push({
      id: chosen.id,
      name: chosen.name,
      type: chosen.type,
      url: chosen.url,
      urlHostname: chosen.urlHostname,
      hostname: chosen.hostname,
      port: chosen.port,
      statusCode: chosen.statusCode,
      status: chosen.status,
      responseTimeMs: chosen.responseTimeMs,
      certDaysRemaining: chosen.certDaysRemaining,
      certIsValid: chosen.certIsValid,
    });
  }

  return result;
}
