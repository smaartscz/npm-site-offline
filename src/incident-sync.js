import { normalizeIncidents } from './kuma-client.js';

function buildExternalTarget(config) {
  if (!config.externalUptimeKumaUrl || !config.externalUptimeKumaStatusPageSlug) {
    return null;
  }
  return {
    name: 'external',
    url: config.externalUptimeKumaUrl,
    slug: config.externalUptimeKumaStatusPageSlug,
    username: config.externalUptimeKumaUsername || '',
    password: config.externalUptimeKumaPassword || '',
    token: config.externalUptimeKumaToken || '',
    apiKey: config.externalUptimeKumaApiKey || '',
    timeoutMs: config.externalUptimeKumaTimeoutMs || 8000,
    allowUnpinAllFallback: Boolean(config.autoIncidentAllowUnpinAllFallback),
  };
}

function buildAuthHeader(target) {
  if (target.apiKey) {
    const token = Buffer.from(`:${target.apiKey}`, 'utf8').toString('base64');
    return `Basic ${token}`;
  }
  if (target.username) {
    const token = Buffer.from(`${target.username}:${target.password ?? ''}`, 'utf8').toString('base64');
    return `Basic ${token}`;
  }
  return null;
}

function toSocketId(rawId) {
  if (rawId === undefined || rawId === null) return null;
  if (typeof rawId === 'number' && Number.isFinite(rawId)) return rawId;
  const trimmed = String(rawId).trim();
  if (!trimmed) return null;
  return /^\d+$/.test(trimmed) ? Number(trimmed) : trimmed;
}

function normalizeEntry(raw) {
  const title = (typeof raw?.title === 'string' ? raw.title.trim() : '') || 'Aktuální incident';
  const content = (typeof raw?.content === 'string' ? raw.content.trim() : '') || title;
  const style =
    typeof raw?.style === 'string' && raw.style.trim() ? raw.style.trim().toLowerCase() : 'danger';
  const localId =
    raw?.id !== undefined && raw?.id !== null && String(raw.id).trim() !== ''
      ? String(raw.id).trim()
      : null;
  const localKey = localId ? `id:${localId}` : `title:${title.toLowerCase()}`;
  const fingerprint = JSON.stringify([title, content, style]);

  return {
    localKey,
    localId,
    title,
    content,
    style,
    fingerprint,
  };
}

/**
 * Mirrors active manual incidents one-way from the local Uptime Kuma status page
 * to an optional external Uptime Kuma instance via Socket.IO.
 * Incident IDs managed by auto-incident creation are excluded to prevent duplicates.
 */
export function createIncidentSyncManager(
  config,
  { socketClient, fetchImpl = fetch, getExcludedLocalIds = null, logger = console } = {}
) {
  let externalTarget = null;
  let enabled = false;

  const syncedByLocalKey = new Map();
  let externalReconciled = false;
  let lastSyncAt = null;
  let lastError = null;
  let syncPromise = null;

  function applyConfig(nextConfig) {
    const nextTarget = buildExternalTarget(nextConfig);
    const hasLocalConfig = Boolean(nextConfig.uptimeKumaUrl) && Boolean(nextConfig.uptimeKumaStatusPageSlug);
    const endpointChanged =
      (externalTarget?.url || '') !== (nextTarget?.url || '') ||
      (externalTarget?.slug || '') !== (nextTarget?.slug || '');

    if (endpointChanged) {
      syncedByLocalKey.clear();
      externalReconciled = false;
      lastError = null;
    }

    externalTarget = nextTarget;
    enabled =
      Boolean(nextConfig.incidentSyncEnabled) &&
      hasLocalConfig &&
      Boolean(externalTarget) &&
      Boolean(socketClient);
  }

  applyConfig(config);

  if (config.incidentSyncEnabled && !enabled) {
    logger.warn?.(
      'INCIDENT_SYNC_ENABLED=true, ale chybí UPTIME_KUMA_URL, UPTIME_KUMA_STATUS_PAGE_SLUG nebo EXTERNAL_UPTIME_KUMA_URL — synchronizace incidentů je neaktivní.'
    );
  }

  function reconfigure(nextConfig) {
    applyConfig(nextConfig);
  }

  async function reconcileFromExternal(desiredEntries) {
    if (desiredEntries.length === 0) {
      externalReconciled = true;
      return;
    }

    const statusPageUrl = `${externalTarget.url}/api/status-page/${encodeURIComponent(externalTarget.slug)}`;
    const authHeader = buildAuthHeader(externalTarget);
    const headers = {
      Accept: 'application/json',
      ...(authHeader ? { Authorization: authHeader } : {}),
    };

    try {
      const response = await fetchImpl(statusPageUrl, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(externalTarget.timeoutMs),
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const data = await response.json();
      const externalIncidents = normalizeIncidents(data).map((inc) => {
        const title = (typeof inc.title === 'string' ? inc.title.trim() : '') || 'Aktuální incident';
        const content = (typeof inc.content === 'string' ? inc.content.trim() : '') || title;
        const style =
          typeof inc.style === 'string' && inc.style.trim() ? inc.style.trim().toLowerCase() : 'danger';
        return {
          externalId: toSocketId(inc.id),
          title,
          content,
          style,
          fingerprint: JSON.stringify([title, content, style]),
        };
      });

      const claimedLocal = new Set();
      const claimedExternal = new Set();

      // Pass 1: exact (title, content, style) match — adopt without re-posting
      for (const entry of desiredEntries) {
        if (syncedByLocalKey.has(entry.localKey)) continue;
        const idx = externalIncidents.findIndex(
          (ext, i) => !claimedExternal.has(i) && ext.fingerprint === entry.fingerprint
        );
        if (idx !== -1) {
          const matched = externalIncidents[idx];
          claimedLocal.add(entry.localKey);
          claimedExternal.add(idx);
          syncedByLocalKey.set(entry.localKey, {
            localKey: entry.localKey,
            localId: entry.localId,
            externalId: matched.externalId,
            title: matched.title,
            content: matched.content,
            style: matched.style,
            fingerprint: matched.fingerprint,
          });
          logger.debug?.(
            `Synchronizace incidentů převzala existující externí incident "${matched.title}" (id=${matched.externalId}).`
          );
        }
      }

      // Pass 2: exact title match — adopt externalId with old fingerprint so sync updates in place
      for (const entry of desiredEntries) {
        if (claimedLocal.has(entry.localKey) || syncedByLocalKey.has(entry.localKey)) continue;
        const idx = externalIncidents.findIndex(
          (ext, i) => !claimedExternal.has(i) && ext.title === entry.title
        );
        if (idx !== -1) {
          const matched = externalIncidents[idx];
          claimedLocal.add(entry.localKey);
          claimedExternal.add(idx);
          syncedByLocalKey.set(entry.localKey, {
            localKey: entry.localKey,
            localId: entry.localId,
            externalId: matched.externalId,
            title: matched.title,
            content: matched.content,
            style: matched.style,
            fingerprint: matched.fingerprint,
          });
          logger.debug?.(
            `Synchronizace incidentů spárovala externí incident podle titulku "${matched.title}" (id=${matched.externalId}) pro update na místě.`
          );
        }
      }
    } catch (err) {
      logger.warn?.(
        `Nepodařilo se načíst externí status page pro párování incidentů (${externalTarget.slug}): ${err?.message || err}`
      );
    } finally {
      externalReconciled = true;
    }
  }

  function getStatus() {
    return {
      enabled,
      syncedCount: syncedByLocalKey.size,
      target: externalTarget ? { name: externalTarget.name, slug: externalTarget.slug } : null,
      synced: Array.from(syncedByLocalKey.values()).map((item) => ({
        localId: item.localId,
        externalId: item.externalId,
        title: item.title,
      })),
      lastSyncAt,
      lastError,
    };
  }

  async function sync(localIncidents, nowMs = Date.now()) {
    if (!enabled || !Array.isArray(localIncidents)) {
      return getStatus();
    }

    const runSync = async () => {
      const excludedIds =
        typeof getExcludedLocalIds === 'function' ? getExcludedLocalIds() : new Set();

      const desiredMap = new Map();
      for (const raw of localIncidents) {
        if (!raw || typeof raw !== 'object') continue;
        const rawId =
          raw.id !== undefined && raw.id !== null && String(raw.id).trim() !== ''
            ? String(raw.id).trim()
            : null;
        if (rawId && excludedIds?.has(rawId)) {
          continue;
        }
        const entry = normalizeEntry(raw);
        desiredMap.set(entry.localKey, entry);
      }

      const desiredEntries = Array.from(desiredMap.values());

      if (!externalReconciled) {
        await reconcileFromExternal(desiredEntries);
      }

      const errors = [];

      // Create or update active local incidents on external target
      for (const entry of desiredEntries) {
        const existing = syncedByLocalKey.get(entry.localKey);
        if (existing && existing.fingerprint === entry.fingerprint) {
          continue;
        }

        const hasExternalId =
          existing && existing.externalId !== undefined && existing.externalId !== null;
        const payload = {
          title: entry.title,
          content: entry.content,
          style: entry.style,
          ...(hasExternalId ? { id: existing.externalId } : {}),
        };

        try {
          const result = await socketClient.postIncident(externalTarget, payload);
          const nextExternalId = toSocketId(result?.id) ?? (hasExternalId ? existing.externalId : null);
          syncedByLocalKey.set(entry.localKey, {
            localKey: entry.localKey,
            localId: entry.localId,
            externalId: nextExternalId,
            title: entry.title,
            content: entry.content,
            style: entry.style,
            fingerprint: entry.fingerprint,
          });
          logger.info?.(
            `Incident ${hasExternalId ? 'aktualizován' : 'synchronizován'} na external/${externalTarget.slug}: "${entry.title}"`
          );
        } catch (err) {
          const msg = `sync ${entry.localKey}: ${err?.message || err}`;
          errors.push(msg);
          logger.warn?.(`Nepodařilo se synchronizovat incident na externí Uptime Kuma (${msg})`);
        }
      }

      // Unpin incidents that are no longer active locally
      for (const [localKey, synced] of Array.from(syncedByLocalKey.entries())) {
        if (desiredMap.has(localKey)) continue;
        try {
          const res = await socketClient.resolveIncident(externalTarget, synced.externalId, {
            title: synced.title,
            content: synced.content,
            style: synced.style,
          });
          syncedByLocalKey.delete(localKey);
          logger.info?.(
            `Synchronizovaný incident ${res?.method === 'resolveIncident' ? 'vyřešen (resolved)' : 'odepnut'} na external/${externalTarget.slug} (id=${synced.externalId}).`
          );
        } catch (err) {
          const msg = `unpin ${localKey}: ${err?.message || err}`;
          errors.push(msg);
          logger.warn?.(`Nepodařilo se vyřešit/odepnout synchronizovaný incident na externí Uptime Kuma (${msg})`);
        }
      }

      lastError = errors.length > 0 ? errors.join('; ') : null;
      lastSyncAt = new Date(nowMs).toISOString();

      return getStatus();
    };

    const previous = syncPromise || Promise.resolve();
    const current = previous.then(runSync, runSync);
    syncPromise = current.then(
      () => {},
      () => {}
    );
    return current;
  }

  return {
    sync,
    getStatus,
    reconfigure,
  };
}
