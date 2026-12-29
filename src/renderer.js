const HTTP_STATUS_INFO = {
  502: {
    title: 'Bad Gateway',
    summary: 'Proxy server nedostal platnou odpověď od cílové služby.',
  },
  503: {
    title: 'Service Unavailable',
    summary: 'Služba je dočasně přetížená nebo probíhá její údržba.',
  },
  504: {
    title: 'Gateway Timeout',
    summary: 'Cílová služba neodpověděla proxy serveru ve stanoveném časovém limitu.',
  },
};

const STATE_META = {
  DOWN: {
    label: 'Nedostupná (DOWN)',
    tone: 'down',
    icon: `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m15 9-6 6M9 9l6 6"/></svg>`,
    headline: (name) => `${name} je momentálně nedostupná`,
    explanation: () =>
      'Monitoring Uptime Kuma potvrzuje, že samotná služba neodpovídá. Chyba pravděpodobně není na straně vašeho zařízení ani připojení — služba mohla být zastavena, restartována nebo se potýká s výpadkem.',
  },
  UP: {
    label: 'Běží, chyba na proxy (UP)',
    tone: 'proxy',
    icon: `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 9 16H3Z"/><path d="M12 9v4M12 17h.01"/></svg>`,
    headline: (name) => `Chyba spojení přes proxy ke službě ${name}`,
    explanation: (code) =>
      `Monitoring Uptime Kuma hlásí, že služba běží, ale reverzní proxy vrátila HTTP ${code}. Pravděpodobně jde o chybu síťového routování mezi proxy a backendem, nesprávný cílový port nebo dočasný timeout.`,
  },
  MAINTENANCE: {
    label: 'Plánovaná údržba (MAINTENANCE)',
    tone: 'maintenance',
    icon: `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>`,
    headline: (name) => `${name} je v plánované údržbě`,
    explanation: () =>
      'Na službě právě probíhá plánovaná údržba nebo aktualizace. Jakmile údržba skončí, stránka bude znovu dostupná.',
  },
  PENDING: {
    label: 'Ověřuje se (PENDING)',
    tone: 'pending',
    icon: `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`,
    headline: (name) => `Dostupnost služby ${name} se ověřuje`,
    explanation: () =>
      'Monitoring Uptime Kuma zaznamenal problém a právě ověřuje, zda jde o krátkodobý výpadek (např. restart aplikace) nebo delší nedostupnost.',
  },
  UNMONITORED: {
    label: 'Není v monitoringu',
    tone: 'unknown',
    icon: `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg>`,
    headline: (name) => `${name} dočasně neodpovídá`,
    explanation: (code) =>
      `Proxy server vrátil chybu HTTP ${code}, protože cílová služba neodpověděla. Pro tuto doménu nebyl v Uptime Kuma nalezen přiřazený monitor, takže nelze rozlišit výpadek služby od chyby routování.`,
  },
  MONITORING_UNAVAILABLE: {
    label: 'Monitoring nedostupný',
    tone: 'unknown',
    icon: `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m2 2 20 20"/><path d="M8.5 16.5a5 5 0 0 1 7 0"/><path d="M5 12.859a10 10 0 0 1 5.17-2.69"/><path d="M19 12.859a10 10 0 0 0-2.007-1.523"/></svg>`,
    headline: (name) => `${name} dočasně neodpovídá`,
    explanation: (code) =>
      `Proxy server vrátil chybu HTTP ${code}. Samotný monitoring Uptime Kuma je momentálně nedostupný nebo není nakonfigurován, proto zobrazujeme obecnou informaci o výpadku.`,
  },
};

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function formatDateTimeCs(isoString) {
  if (!isoString) return 'Zatím nenačteno';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return 'Neznámý čas';
  return new Intl.DateTimeFormat('cs-CZ', {
    dateStyle: 'short',
    timeStyle: 'medium',
  }).format(date);
}

function formatAgeCs(ageMs) {
  if (typeof ageMs !== 'number' || !Number.isFinite(ageMs) || ageMs < 0) {
    return null;
  }
  const seconds = Math.floor(ageMs / 1000);
  if (seconds < 5) return 'právě teď';
  if (seconds < 60) return `před ${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `před ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `před ${hours} h ${minutes % 60} min`;
}

function formatMatchSourceCs(matchSource) {
  if (matchSource === 'manual') return 'Ruční mapování';
  if (matchSource === 'auto') return 'Automaticky podle hostname';
  return 'Výchozí (bez monitoru)';
}

const HEARTBEAT_SLOTS = 45;
const HEARTBEAT_STATUS_LABELS = {
  UP: 'V provozu',
  DOWN: 'Výpadek',
  PENDING: 'Ověřuje se',
  MAINTENANCE: 'Údržba',
  UNKNOWN: 'Neznámý',
};

function formatUptimePercent(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (Number.isInteger(value)) return `${value}%`;
  return `${value.toFixed(1).replace(/\.0$/, '')}%`;
}

function getUptimeTone(value) {
  if (value >= 99) return 'good';
  if (value >= 90) return 'warn';
  return 'bad';
}

function formatHeartbeatSpan(heartbeats) {
  if (!Array.isArray(heartbeats) || heartbeats.length < 2) {
    return 'historie';
  }
  const parseTs = (raw) => {
    if (!raw || typeof raw !== 'string') return NaN;
    const isoLike = raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`;
    return Date.parse(isoLike);
  };
  const first = parseTs(heartbeats[0]?.time);
  const last = parseTs(heartbeats[heartbeats.length - 1]?.time);
  if (!Number.isFinite(first) || !Number.isFinite(last) || last <= first) {
    return `${heartbeats.length} kontrol`;
  }
  const minutes = Math.max(1, Math.round((last - first) / 60000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h`;
  const days = Math.round(hours / 24);
  return `${days} dní`;
}

function getIncidentTone(style) {
  if (style === 'warning') return 'warning';
  if (style === 'info') return 'info';
  if (style === 'primary' || style === 'success') return 'primary';
  return 'danger';
}

function renderIncidentCard(incident) {
  if (!incident) return '';
  const tone = getIncidentTone(incident.style);
  const createdLine = incident.createdDate
    ? `<div>Vytvořeno: ${escapeHtml(incident.createdDate)}</div>`
    : '';
  const updatedLine = incident.lastUpdatedDate
    ? `<div>Aktualizováno: ${escapeHtml(incident.lastUpdatedDate)}</div>`
    : '';
  const metaHtml = createdLine || updatedLine ? `<div class="incident-meta">${createdLine}${updatedLine}</div>` : '';

  return `<section class="incident-card" data-tone="${tone}" aria-label="Aktuální incident">
          <div class="incident-bar" aria-hidden="true"></div>
          <div class="incident-content">
            <div class="incident-kicker">
              <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 9 16H3Z"/><path d="M12 9v4M12 17h.01"/></svg>
              <span>Aktuální incident</span>
            </div>
            <h2 class="incident-title">${escapeHtml(incident.title)}</h2>
            ${incident.content ? `<p class="incident-body">${escapeHtml(incident.content)}</p>` : ''}
            ${metaHtml}
          </div>
        </section>`;
}

function renderIncidentCards(incidents) {
  if (!Array.isArray(incidents) || incidents.length === 0) return '';
  return incidents.map(renderIncidentCard).filter(Boolean).join('\n');
}

function renderMaintenanceCards(maintenances) {
  if (!Array.isArray(maintenances) || maintenances.length === 0) return '';
  return maintenances
    .map(
      (item) => `<section class="incident-card" data-tone="info" aria-label="Aktivní údržba">
          <div class="incident-bar" aria-hidden="true"></div>
          <div class="incident-content">
            <div class="incident-kicker">
              <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>
              <span>Aktivní údržba</span>
            </div>
            <h2 class="incident-title">${escapeHtml(item.title)}</h2>
            ${item.description ? `<p class="incident-body">${escapeHtml(item.description)}</p>` : ''}
          </div>
        </section>`
    )
    .join('\n');
}

function renderKumaMonitorRow({ safeName, monitor, certDays, responseTimeText }) {
  if (!monitor) return '';
  const heartbeats = Array.isArray(monitor.heartbeats) ? monitor.heartbeats.slice(-HEARTBEAT_SLOTS) : [];
  const uptime24h = typeof monitor.uptime24h === 'number' && Number.isFinite(monitor.uptime24h)
    ? monitor.uptime24h
    : null;
  const uptimeLabel = formatUptimePercent(uptime24h);
  const uptimeTone = uptime24h !== null ? getUptimeTone(uptime24h) : null;

  const certPill =
    certDays === null
      ? ''
      : certDays < 0
        ? `<span class="kuma-pill" data-pill="bad">Cert Exp.: ${escapeHtml(certDays)} dní</span>`
        : certDays <= 14
          ? `<span class="kuma-pill" data-pill="warn">Cert Exp.: ${escapeHtml(certDays)} dní</span>`
          : `<span class="kuma-pill" data-pill="good">Cert Exp.: ${escapeHtml(certDays)} dní</span>`;

  const pingPill = responseTimeText
    ? `<span class="kuma-pill" data-pill="neutral">${escapeHtml(responseTimeText)}</span>`
    : '';

  const emptyCount = Math.max(0, HEARTBEAT_SLOTS - heartbeats.length);
  const ticks = [];
  for (let i = 0; i < emptyCount; i += 1) {
    ticks.push('<span class="hb-tick" data-status="EMPTY" aria-hidden="true"></span>');
  }
  let upCount = 0;
  let downCount = 0;
  for (const hb of heartbeats) {
    const st = HEARTBEAT_STATUS_LABELS[hb.status] ? hb.status : 'UNKNOWN';
    if (st === 'UP') upCount += 1;
    if (st === 'DOWN') downCount += 1;
    const parts = [HEARTBEAT_STATUS_LABELS[st]];
    if (hb.time) parts.unshift(hb.time);
    if (typeof hb.ping === 'number') parts.push(`${hb.ping} ms`);
    if (hb.msg) parts.push(hb.msg);
    ticks.push(`<span class="hb-tick" data-status="${st}" title="${escapeHtml(parts.join(' · '))}" aria-hidden="true"></span>`);
  }

  const spanLabel = formatHeartbeatSpan(heartbeats);
  const barSummary = `Historie kontrol: ${heartbeats.length} vzorků (${upCount} v provozu, ${downCount} výpadků)${uptimeLabel ? `, dostupnost ${uptimeLabel}` : ''}`;

  const barHtml =
    heartbeats.length > 0
      ? `<div class="kuma-bar-wrap">
            <div class="uptime-bar" role="img" aria-label="${escapeHtml(barSummary)}">
              ${ticks.join('')}
            </div>
            <div class="kuma-timeline" aria-hidden="true">
              <span>${escapeHtml(spanLabel)}</span>
              <span class="kuma-timeline-line"></span>
              <span>nyní</span>
            </div>
          </div>`
      : '';

  return `<div class="kuma-row">
          <div class="kuma-info">
            <div class="kuma-title-line">
              ${uptimeLabel ? `<span class="uptime-badge" data-tone="${uptimeTone}">${escapeHtml(uptimeLabel)}</span>` : ''}
              <span class="kuma-service-name">${safeName}</span>
            </div>
            ${certPill || pingPill ? `<div class="kuma-pills">${certPill}${pingPill}</div>` : ''}
          </div>
          ${barHtml}
        </div>`;
}

export function renderErrorJson({ statusCode, requestUri = '/', resolved, generatedAt = new Date().toISOString() }) {
  const httpInfo = HTTP_STATUS_INFO[statusCode] ?? HTTP_STATUS_INFO[502];
  const stateMeta = STATE_META[resolved.state] ?? STATE_META.UNMONITORED;

  const monitorPayload = resolved.monitor
    ? {
        id: resolved.monitor.id,
        name: resolved.monitor.name,
        type: resolved.monitor.type,
        responseTimeMs: resolved.monitor.responseTimeMs,
        certDaysRemaining: resolved.monitor.certDaysRemaining,
        certIsValid: resolved.monitor.certIsValid,
        uptime24h: resolved.monitor.uptime24h ?? null,
        heartbeatsCount: Array.isArray(resolved.monitor.heartbeats) ? resolved.monitor.heartbeats.length : 0,
      }
    : null;

  const incidentsList = Array.isArray(resolved.incidents)
    ? resolved.incidents.filter(Boolean)
    : resolved.incident
      ? [resolved.incident]
      : [];

  return {
    error: true,
    statusCode,
    statusText: httpInfo.title,
    message: stateMeta.headline(resolved.displayName),
    explanation: stateMeta.explanation(statusCode),
    service: {
      name: resolved.displayName,
      host: resolved.host,
      description: resolved.description,
      matchSource: resolved.matchSource,
      statusPageUrl: sanitizeHttpUrl(resolved.statusPageUrl),
    },
    uptimeKuma: {
      state: resolved.state,
      label: stateMeta.label,
      monitor: monitorPayload,
      incident: incidentsList[0] ?? null,
      incidents: incidentsList,
      maintenances: Array.isArray(resolved.maintenances) ? resolved.maintenances : [],
      lastSuccessAt: resolved.monitoring.lastSuccessAt,
      ageMs: resolved.monitoring.ageMs,
      isStale: resolved.monitoring.isStale,
      configured: resolved.monitoring.configured,
    },
    requestUri,
    generatedAt,
  };
}

export function renderErrorHtml({
  statusCode,
  requestUri = '/',
  resolved,
  autoReloadSeconds = 30,
  generatedAt = new Date().toISOString(),
}) {
  const code = HTTP_STATUS_INFO[statusCode] ? statusCode : 502;
  const httpInfo = HTTP_STATUS_INFO[code];
  const stateMeta = STATE_META[resolved.state] ?? STATE_META.UNMONITORED;
  const safeName = escapeHtml(resolved.displayName);
  const safeHost = escapeHtml(resolved.host);
  const safeUri = escapeHtml(requestUri || '/');
  const safeHeadline = escapeHtml(stateMeta.headline(resolved.displayName));
  const safeExplanation = escapeHtml(stateMeta.explanation(code));
  const safeDescription = resolved.description ? escapeHtml(resolved.description) : null;
  const safeStatusPageUrl = sanitizeHttpUrl(resolved.statusPageUrl);
  const safeGeneratedAt = escapeHtml(formatDateTimeCs(generatedAt));
  const lastSyncFormatted = formatDateTimeCs(resolved.monitoring.lastSuccessAt);
  const ageFormatted = formatAgeCs(resolved.monitoring.ageMs);
  const reloadSec = Number.isFinite(autoReloadSeconds) && autoReloadSeconds > 0 ? Math.floor(autoReloadSeconds) : 0;

  const responseTimeText =
    resolved.monitor && typeof resolved.monitor.responseTimeMs === 'number'
      ? `${resolved.monitor.responseTimeMs} ms`
      : null;

  const certDays =
    resolved.monitor && typeof resolved.monitor.certDaysRemaining === 'number'
      ? resolved.monitor.certDaysRemaining
      : null;
  const certWarning = certDays !== null && certDays <= 14;
  const certText =
    certDays === null
      ? null
      : certDays < 0
        ? `Expirováno (${certDays} dní)`
        : `${certDays} dní${resolved.monitor.certIsValid === false ? ' (neplatný)' : ''}`;

  const staleBanner =
    resolved.monitoring.isStale && resolved.monitoring.lastSuccessAt
      ? `<div class="stale-banner" role="note">
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 9 16H3Z"/><path d="M12 9v4M12 17h.01"/></svg>
          <span>Zobrazená data z Uptime Kuma nemusí být aktuální — poslední úspěšná synchronizace proběhla ${escapeHtml(lastSyncFormatted)}${ageFormatted ? ` (${escapeHtml(ageFormatted)})` : ''}.</span>
        </div>`
      : '';

  const incidentsList = Array.isArray(resolved.incidents)
    ? resolved.incidents.filter(Boolean)
    : resolved.incident
      ? [resolved.incident]
      : [];
  const incidentCardHtml = renderIncidentCards(incidentsList);
  const maintenanceCardsHtml = renderMaintenanceCards(resolved.maintenances);
  const kumaRowHtml = renderKumaMonitorRow({
    safeName,
    monitor: resolved.monitor,
    certDays,
    responseTimeText,
  });

  return `<!doctype html>
<html lang="cs">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="dark">
  <meta name="robots" content="noindex, nofollow">
  <title>HTTP ${code} · ${safeName} je nedostupná</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #0b0f17;
      --bg-accent: #121a2a;
      --surface: #111827;
      --surface-elevated: #172033;
      --border: #334155;
      --border-strong: #475569;
      --text: #f1f5f9;
      --text-muted: #cbd5e1;
      --text-subtle: #94a3b8;
      --primary: #38bdf8;
      --primary-hover: #7dd3fc;
      --primary-text: #082f49;
      --focus: #7dd3fc;

      --tone-down-bg: #3b1219;
      --tone-down-border: #f87171;
      --tone-down-text: #fecaca;

      --tone-proxy-bg: #3b2609;
      --tone-proxy-border: #fbbf24;
      --tone-proxy-text: #fde68a;

      --tone-maintenance-bg: #0f2942;
      --tone-maintenance-border: #60a5fa;
      --tone-maintenance-text: #bfdbfe;

      --tone-pending-bg: #2e240c;
      --tone-pending-border: #facc15;
      --tone-pending-text: #fef08a;

      --tone-unknown-bg: #1e293b;
      --tone-unknown-border: #94a3b8;
      --tone-unknown-text: #e2e8f0;
    }

    *, *::before, *::after {
      box-sizing: border-box;
    }

    html, body {
      margin: 0;
      min-height: 100%;
    }

    body {
      font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      background: radial-gradient(circle at top, var(--bg-accent) 0%, var(--bg) 55%);
      color: var(--text);
      line-height: 1.55;
      display: grid;
      grid-template-rows: 1fr auto;
      padding: clamp(1rem, 3vw, 2.5rem);
    }

    main {
      width: 100%;
      max-width: 46rem;
      margin: auto;
    }

    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 16px;
      overflow: hidden;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
    }

    .card-header {
      padding: clamp(1.25rem, 3vw, 2rem);
      border-bottom: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      gap: 1rem;
    }

    .meta-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 0.75rem;
    }

    .http-pill {
      display: inline-flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.35rem 0.75rem;
      border-radius: 999px;
      background: var(--surface-elevated);
      border: 1px solid var(--border-strong);
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 0.875rem;
      color: var(--text);
    }

    .status-badge {
      display: inline-flex;
      align-items: center;
      gap: 0.45rem;
      padding: 0.35rem 0.8rem;
      border-radius: 999px;
      font-size: 0.875rem;
      font-weight: 600;
      border: 1px solid var(--tone-unknown-border);
      background: var(--tone-unknown-bg);
      color: var(--tone-unknown-text);
    }

    .status-badge[data-tone="down"] {
      background: var(--tone-down-bg);
      border-color: var(--tone-down-border);
      color: var(--tone-down-text);
    }

    .status-badge[data-tone="proxy"] {
      background: var(--tone-proxy-bg);
      border-color: var(--tone-proxy-border);
      color: var(--tone-proxy-text);
    }

    .status-badge[data-tone="maintenance"] {
      background: var(--tone-maintenance-bg);
      border-color: var(--tone-maintenance-border);
      color: var(--tone-maintenance-text);
    }

    .status-badge[data-tone="pending"] {
      background: var(--tone-pending-bg);
      border-color: var(--tone-pending-border);
      color: var(--tone-pending-text);
    }

    h1 {
      margin: 0;
      font-size: clamp(1.5rem, 3.2vw, 2.1rem);
      line-height: 1.2;
      letter-spacing: -0.02em;
      color: var(--text);
    }

    .hostname-line {
      margin: 0;
      color: var(--text-subtle);
      font-size: 0.95rem;
    }

    .hostname-line code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      color: var(--text-muted);
      background: var(--surface-elevated);
      padding: 0.1rem 0.4rem;
      border-radius: 6px;
      border: 1px solid var(--border);
      word-break: break-word;
    }

    .card-body {
      padding: clamp(1.25rem, 3vw, 2rem);
      display: flex;
      flex-direction: column;
      gap: 1.25rem;
    }

    .explanation {
      margin: 0;
      color: var(--text-muted);
      font-size: 1rem;
    }

    .service-desc {
      margin: 0;
      color: var(--text-subtle);
      font-size: 0.95rem;
    }

    .stale-banner {
      display: flex;
      align-items: flex-start;
      gap: 0.65rem;
      padding: 0.85rem 1rem;
      border-radius: 10px;
      background: var(--tone-proxy-bg);
      border: 1px solid var(--tone-proxy-border);
      color: var(--tone-proxy-text);
      font-size: 0.92rem;
    }

    .stale-banner svg {
      flex-shrink: 0;
      margin-top: 0.15rem;
    }

    .section-title {
      margin: 0 0 0.75rem 0;
      font-size: 0.9rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--text-subtle);
    }

    .incident-card {
      display: grid;
      grid-template-columns: 4px 1fr;
      gap: 1rem;
      padding: 1rem 1.15rem;
      border-radius: 12px;
      background: #0d1320;
      border: 1px solid var(--border);
    }

    .incident-bar {
      border-radius: 999px;
      background: #ef4444;
    }

    .incident-card[data-tone="warning"] .incident-bar { background: #f59e0b; }
    .incident-card[data-tone="info"] .incident-bar { background: #60a5fa; }
    .incident-card[data-tone="primary"] .incident-bar { background: #4ade80; }

    .incident-content {
      display: flex;
      flex-direction: column;
      gap: 0.35rem;
      min-width: 0;
    }

    .incident-kicker {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      font-size: 0.78rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #fca5a5;
    }

    .incident-card[data-tone="warning"] .incident-kicker { color: #fde68a; }
    .incident-card[data-tone="info"] .incident-kicker { color: #bfdbfe; }
    .incident-card[data-tone="primary"] .incident-kicker { color: #bbf7d0; }

    .incident-title {
      margin: 0;
      font-size: 1.12rem;
      line-height: 1.3;
      color: var(--text);
    }

    .incident-body {
      margin: 0;
      color: var(--text-muted);
      font-size: 0.94rem;
      white-space: pre-line;
      word-break: break-word;
    }

    .incident-meta {
      margin-top: 0.35rem;
      display: flex;
      flex-direction: column;
      gap: 0.1rem;
      font-size: 0.8rem;
      color: var(--text-subtle);
      font-variant-numeric: tabular-nums;
    }

    .kuma-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 1rem 1.25rem;
      padding: 1rem 1.15rem;
      margin-bottom: 0.9rem;
      border-radius: 12px;
      background: #0d1320;
      border: 1px solid var(--border);
    }

    .kuma-info {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      min-width: 11rem;
      flex: 1 1 13rem;
    }

    .kuma-title-line {
      display: flex;
      align-items: center;
      gap: 0.6rem;
      flex-wrap: wrap;
    }

    .uptime-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 0.2rem 0.65rem;
      border-radius: 999px;
      font-size: 0.84rem;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      background: #4ade80;
      color: #052e16;
    }

    .uptime-badge[data-tone="warn"] {
      background: #fbbf24;
      color: #451a03;
    }

    .uptime-badge[data-tone="bad"] {
      background: #f87171;
      color: #450a0a;
    }

    .kuma-service-name {
      font-size: 1.05rem;
      font-weight: 600;
      color: var(--text);
    }

    .kuma-pills {
      display: flex;
      flex-wrap: wrap;
      gap: 0.45rem;
    }

    .kuma-pill {
      display: inline-flex;
      align-items: center;
      padding: 0.2rem 0.6rem;
      border-radius: 999px;
      font-size: 0.78rem;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }

    .kuma-pill[data-pill="good"] {
      background: #065f46;
      color: #ecfdf5;
    }

    .kuma-pill[data-pill="warn"] {
      background: #78350f;
      color: #fef3c7;
    }

    .kuma-pill[data-pill="bad"] {
      background: #7f1d1d;
      color: #fee2e2;
    }

    .kuma-pill[data-pill="neutral"] {
      background: var(--surface-elevated);
      border: 1px solid var(--border);
      color: var(--text-muted);
    }

    .kuma-bar-wrap {
      flex: 1 1 17rem;
      min-width: 14rem;
      max-width: 24rem;
      display: flex;
      flex-direction: column;
      gap: 0.4rem;
    }

    .uptime-bar {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 3px;
      width: 100%;
    }

    .hb-tick {
      flex: 1 1 0;
      min-width: 3px;
      max-width: 8px;
      height: 20px;
      border-radius: 999px;
      background: #1e293b;
      transition: transform 120ms ease;
    }

    .hb-tick[data-status="UP"] { background: #4ade80; }
    .hb-tick[data-status="DOWN"] { background: #f87171; }
    .hb-tick[data-status="PENDING"] { background: #facc15; }
    .hb-tick[data-status="MAINTENANCE"] { background: #60a5fa; }
    .hb-tick[data-status="UNKNOWN"] { background: #64748b; }

    .hb-tick:not([data-status="EMPTY"]):hover {
      transform: scaleY(1.22);
    }

    .kuma-timeline {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      font-size: 0.74rem;
      color: var(--text-subtle);
    }

    .kuma-timeline-line {
      flex: 1;
      height: 1px;
      background: var(--border);
    }

    .metrics-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(12.5rem, 1fr));
      gap: 0.85rem;
      margin: 0;
    }

    .metric-item {
      padding: 0.85rem 1rem;
      border-radius: 10px;
      background: var(--surface-elevated);
      border: 1px solid var(--border);
    }

    .metric-item dt {
      margin: 0 0 0.25rem 0;
      font-size: 0.82rem;
      color: var(--text-subtle);
    }

    .metric-item dd {
      margin: 0;
      font-size: 0.98rem;
      font-weight: 600;
      color: var(--text);
      word-break: break-word;
    }

    .metric-item dd.warn {
      color: var(--tone-proxy-text);
    }

    .actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.85rem;
      padding-top: 0.25rem;
    }

    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 0.5rem;
      min-block-size: 44px;
      padding: 0.65rem 1.25rem;
      border-radius: 10px;
      font: inherit;
      font-weight: 600;
      font-size: 0.95rem;
      text-decoration: none;
      cursor: pointer;
      border: 1px solid transparent;
      transition: background-color 140ms ease, border-color 140ms ease, transform 120ms ease;
    }

    .btn-primary {
      background: var(--primary);
      color: var(--primary-text);
    }

    .btn-primary:hover {
      background: var(--primary-hover);
    }

    .btn-secondary {
      background: var(--surface-elevated);
      color: var(--text);
      border-color: var(--border-strong);
    }

    .btn-secondary:hover {
      border-color: var(--primary);
    }

    .btn:active {
      transform: translateY(1px);
    }

    .reload-control {
      display: inline-flex;
      align-items: center;
      gap: 0.55rem;
      min-block-size: 44px;
      padding: 0.4rem 0.75rem;
      border-radius: 10px;
      background: var(--surface-elevated);
      border: 1px solid var(--border);
      color: var(--text-muted);
      font-size: 0.92rem;
      cursor: pointer;
    }

    .reload-control input[type="checkbox"] {
      inline-size: 1.1rem;
      block-size: 1.1rem;
      accent-color: var(--primary);
      cursor: pointer;
    }

    .countdown-value {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      color: var(--text);
      font-weight: 600;
    }

    details {
      border: 1px solid var(--border);
      border-radius: 10px;
      background: var(--surface-elevated);
    }

    summary {
      list-style: none;
      padding: 0.85rem 1rem;
      min-block-size: 44px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      cursor: pointer;
      font-weight: 600;
      font-size: 0.92rem;
      color: var(--text-muted);
    }

    summary::-webkit-details-marker {
      display: none;
    }

    summary::after {
      content: "+";
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 1.1rem;
      color: var(--text-subtle);
    }

    details[open] summary::after {
      content: "−";
    }

    .tech-details {
      padding: 0 1rem 1rem;
      border-top: 1px solid var(--border);
      margin-top: 0;
      display: grid;
      grid-template-columns: auto 1fr;
      gap: 0.45rem 1rem;
      font-size: 0.87rem;
    }

    .tech-details dt {
      padding-top: 0.35rem;
      color: var(--text-subtle);
    }

    .tech-details dd {
      margin: 0;
      padding-top: 0.35rem;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      color: var(--text-muted);
      word-break: break-word;
    }

    :where(a, button, input, summary):focus-visible {
      outline: 3px solid var(--focus);
      outline-offset: 3px;
    }

    footer {
      max-width: 46rem;
      width: 100%;
      margin: 1rem auto 0;
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 0.5rem;
      color: var(--text-subtle);
      font-size: 0.84rem;
    }

    .visually-hidden {
      position: absolute !important;
      clip-path: inset(50%) !important;
      overflow: hidden !important;
      width: 1px !important;
      height: 1px !important;
      margin: -1px !important;
      padding: 0 !important;
      border: 0 !important;
      white-space: nowrap !important;
    }

    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after {
        transition-duration: 0.01ms !important;
        animation-duration: 0.01ms !important;
      }
    }

    @media (forced-colors: active) {
      .card,
      .http-pill,
      .status-badge,
      .incident-card,
      .kuma-row,
      .uptime-badge,
      .kuma-pill,
      .metric-item,
      .btn,
      .reload-control,
      .stale-banner,
      details {
        border: 1px solid CanvasText;
        box-shadow: none;
      }

      .hb-tick {
        border: 1px solid CanvasText;
      }

      :where(a, button, input, summary):focus-visible {
        outline: 3px solid Highlight;
      }
    }
  </style>
</head>
<body>
  <main>
    <article class="card">
      <header class="card-header">
        <div class="meta-row">
          <span class="http-pill">HTTP ${code} · ${escapeHtml(httpInfo.title)}</span>
          <span class="status-badge" data-tone="${escapeHtml(stateMeta.tone)}">
            ${stateMeta.icon}
            <span>${escapeHtml(stateMeta.label)}</span>
          </span>
        </div>
        <h1>${safeHeadline}</h1>
        <p class="hostname-line">Doména: <code>${safeHost}</code></p>
      </header>

      <div class="card-body">
        ${staleBanner}

        <p class="explanation">${safeExplanation}</p>
        ${safeDescription ? `<p class="service-desc">${safeDescription}</p>` : ''}

        ${incidentCardHtml}
        ${maintenanceCardsHtml}

        <section aria-labelledby="monitoring-heading">
          <h2 id="monitoring-heading" class="section-title">Stav z monitoringu Uptime Kuma</h2>
          ${kumaRowHtml}
          <dl class="metrics-grid">
            <div class="metric-item">
              <dt>Služba</dt>
              <dd>${safeName}</dd>
            </div>
            <div class="metric-item">
              <dt>Poslední úspěšné načtení</dt>
              <dd>${escapeHtml(lastSyncFormatted)}${ageFormatted ? ` (${escapeHtml(ageFormatted)})` : ''}</dd>
            </div>
            ${
              responseTimeText
                ? `<div class="metric-item">
              <dt>Poslední odezva</dt>
              <dd>${escapeHtml(responseTimeText)}</dd>
            </div>`
                : ''
            }
            ${
              certText
                ? `<div class="metric-item">
              <dt>Platnost TLS certifikátu</dt>
              <dd${certWarning ? ' class="warn"' : ''}>${escapeHtml(certText)}${certWarning ? ' (brzy vyprší)' : ''}</dd>
            </div>`
                : ''
            }
          </dl>
        </section>

        <div class="actions">
          <button type="button" id="retry-btn" class="btn btn-primary">
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>
            <span>Zkusit znovu</span>
          </button>

          ${
            safeStatusPageUrl
              ? `<a href="${escapeHtml(safeStatusPageUrl)}" class="btn btn-secondary" rel="noopener noreferrer">
            <span>Status stránka</span>
            <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7"/><path d="M7 7h10v10"/></svg>
          </a>`
              : ''
          }

          ${
            reloadSec > 0
              ? `<label class="reload-control" for="auto-reload-toggle">
            <input type="checkbox" id="auto-reload-toggle" checked>
            <span>Automatické obnovení za <span id="countdown" class="countdown-value" aria-live="off">${reloadSec} s</span></span>
          </label>`
              : ''
          }
        </div>

        <details>
          <summary>Technické podrobnosti</summary>
          <dl class="tech-details">
            <dt>HTTP kód</dt>
            <dd>${code} ${escapeHtml(httpInfo.title)} — ${escapeHtml(httpInfo.summary)}</dd>
            <dt>Požadovaná cesta</dt>
            <dd>${safeUri}</dd>
            <dt>Spárování monitoru</dt>
            <dd>${escapeHtml(formatMatchSourceCs(resolved.matchSource))}</dd>
            ${
              resolved.monitor
                ? `<dt>Monitor v Uptime Kuma</dt>
            <dd>${escapeHtml(resolved.monitor.name)}${resolved.monitor.id ? ` (ID: ${escapeHtml(resolved.monitor.id)})` : ''}${resolved.monitor.type ? ` · ${escapeHtml(resolved.monitor.type)}` : ''}</dd>`
                : ''
            }
            <dt>Stránka vygenerována</dt>
            <dd>${safeGeneratedAt}</dd>
          </dl>
        </details>
      </div>
    </article>
  </main>

  <footer>
    <span>Nginx Proxy Manager · Dynamická chybová stránka</span>
    <span>Host: ${safeHost}</span>
  </footer>

  <div id="live-announcer" class="visually-hidden" aria-live="polite" aria-atomic="true"></div>

  <script>
    (() => {
      const retryBtn = document.getElementById('retry-btn');
      const announcer = document.getElementById('live-announcer');
      const toggle = document.getElementById('auto-reload-toggle');
      const countdownEl = document.getElementById('countdown');

      const announce = (message) => {
        if (!announcer) return;
        announcer.textContent = '';
        window.requestAnimationFrame(() => {
          announcer.textContent = message;
        });
      };

      const reloadNow = () => {
        announce('Obnovuji stránku.');
        window.location.reload();
      };

      if (retryBtn) {
        retryBtn.addEventListener('click', reloadNow);
      }

      const initialSeconds = ${reloadSec};
      if (toggle && countdownEl && initialSeconds > 0) {
        let remaining = initialSeconds;
        let timerId = null;

        const updateLabel = () => {
          countdownEl.textContent = toggle.checked ? remaining + ' s' : 'pozastaveno';
        };

        const startTimer = () => {
          stopTimer();
          timerId = window.setInterval(() => {
            if (!toggle.checked) return;
            remaining -= 1;
            if (remaining <= 0) {
              stopTimer();
              reloadNow();
              return;
            }
            updateLabel();
          }, 1000);
        };

        const stopTimer = () => {
          if (timerId !== null) {
            window.clearInterval(timerId);
            timerId = null;
          }
        };

        toggle.addEventListener('change', () => {
          if (toggle.checked) {
            if (remaining <= 0) remaining = initialSeconds;
            announce('Automatické obnovení zapnuto.');
            startTimer();
          } else {
            announce('Automatické obnovení pozastaveno.');
            stopTimer();
          }
          updateLabel();
        });

        updateLabel();
        startTimer();
      }
    })();
  </script>
</body>
</html>
`;
}
