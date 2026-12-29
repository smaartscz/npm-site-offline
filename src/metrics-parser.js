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
]);

/**
 * Parses Prometheus text exposition output from Uptime Kuma's `/metrics` endpoint.
 */
export function parseUptimeKumaMetrics(text) {
  if (typeof text !== 'string' || !text.trim()) {
    return [];
  }

  const monitorsByKey = new Map();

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

    const key = id
      ? `id:${id}`
      : `composite:${name ?? ''}|${type ?? ''}|${url ?? ''}|${rawHostname ?? ''}|${port ?? ''}`;

    let monitor = monitorsByKey.get(key);
    if (!monitor) {
      monitor = {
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
      };
      monitorsByKey.set(key, monitor);
    } else {
      if (!monitor.id && id) monitor.id = id;
      if (!monitor.type && type) monitor.type = type;
      if (!monitor.url && url) {
        monitor.url = url;
        monitor.urlHostname = extractUrlHostname(url);
      }
      if (!monitor.hostname && rawHostname) monitor.hostname = rawHostname;
      if (!monitor.port && port) monitor.port = port;
      if (monitor.name === 'Bez názvu' && name) monitor.name = name;
    }

    if (sample.name === 'monitor_status') {
      monitor.statusCode = value;
      monitor.status = STATUS_MAP[value] ?? null;
    } else if (sample.name === 'monitor_response_time') {
      monitor.responseTimeMs = value >= 0 ? Math.round(value) : null;
    } else if (sample.name === 'monitor_cert_days_remaining') {
      monitor.certDaysRemaining = Math.floor(value);
    } else if (sample.name === 'monitor_cert_is_valid') {
      monitor.certIsValid = value === 1;
    }
  }

  return Array.from(monitorsByKey.values());
}
