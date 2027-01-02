function formatTimeCs(ms) {
  return new Intl.DateTimeFormat('cs-CZ', {
    dateStyle: 'short',
    timeStyle: 'medium',
  }).format(new Date(ms));
}

function formatDelayLabel(ms) {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  return `${minutes} min`;
}

function monitorMatchesList(monitor, list) {
  if (!Array.isArray(list) || list.length === 0) return false;
  const monId = monitor.id !== null && monitor.id !== undefined ? String(monitor.id).trim() : '';
  const monName = typeof monitor.name === 'string' ? monitor.name.trim().toLowerCase() : '';
  return list.some((entry) => {
    const token = String(entry).trim();
    if (!token) return false;
    return (monId && token === monId) || (monName && token.toLowerCase() === monName);
  });
}

function isMonitorTrackedForTarget(monitor, target) {
  if (target.includeMonitors?.length > 0) {
    if (!monitorMatchesList(monitor, target.includeMonitors)) {
      return false;
    }
  }
  if (monitorMatchesList(monitor, target.excludeMonitors)) {
    return false;
  }
  return true;
}

function buildTargets(config) {
  const targets = [];
  const localInclude = config.autoIncidentIncludeMonitors || [];
  const localExclude = config.autoIncidentExcludeMonitors || [];
  const extIncludeRaw = config.externalAutoIncidentIncludeMonitors || [];
  const extExcludeRaw = config.externalAutoIncidentExcludeMonitors || [];
  const hasCustomExternalFilter = extIncludeRaw.length > 0 || extExcludeRaw.length > 0;

  if (config.uptimeKumaUrl && config.uptimeKumaStatusPageSlug) {
    targets.push({
      name: 'local',
      url: config.uptimeKumaUrl,
      slug: config.uptimeKumaStatusPageSlug,
      username: config.uptimeKumaUsername || '',
      password: config.uptimeKumaPassword || '',
      token: config.uptimeKumaToken || '',
      apiKey: config.uptimeKumaApiKey || '',
      timeoutMs: Math.max(config.uptimeKumaTimeoutMs || 3000, 5000),
      allowUnpinAllFallback: Boolean(config.autoIncidentAllowUnpinAllFallback),
      includeMonitors: localInclude,
      excludeMonitors: localExclude,
    });
  }

  if (config.externalUptimeKumaUrl && config.externalUptimeKumaStatusPageSlug) {
    targets.push({
      name: 'external',
      url: config.externalUptimeKumaUrl,
      slug: config.externalUptimeKumaStatusPageSlug,
      username: config.externalUptimeKumaUsername || '',
      password: config.externalUptimeKumaPassword || '',
      token: config.externalUptimeKumaToken || '',
      apiKey: config.externalUptimeKumaApiKey || '',
      timeoutMs: config.externalUptimeKumaTimeoutMs || 8000,
      allowUnpinAllFallback: Boolean(config.autoIncidentAllowUnpinAllFallback),
      includeMonitors: hasCustomExternalFilter ? extIncludeRaw : localInclude,
      excludeMonitors: hasCustomExternalFilter ? extExcludeRaw : localExclude,
    });
  }

  return targets;
}

function buildIncidentPayload({ qualifiedDown, config }) {
  const prefix = config.autoIncidentTitlePrefix ? `${config.autoIncidentTitlePrefix} ` : '';
  const delayLabel = formatDelayLabel(config.autoIncidentDelayMs);

  if (qualifiedDown.length === 1) {
    const entry = qualifiedDown[0];
    return {
      title: `${prefix}Výpadek služby ${entry.name}`.trim(),
      content: `Služba ${entry.name} je nedostupná od ${formatTimeCs(entry.downSinceMs)} (déle než ${delayLabel}).`,
      style: config.autoIncidentStyle || 'danger',
    };
  }

  const lines = qualifiedDown.map(
    (entry) => `- ${entry.name} (od ${formatTimeCs(entry.downSinceMs)})`
  );
  return {
    title: `${prefix}Výpadek ${qualifiedDown.length} služeb`.trim(),
    content: `Následující služby jsou nedostupné déle než ${delayLabel}:\n${lines.join('\n')}`,
    style: config.autoIncidentStyle || 'danger',
  };
}

/**
 * Watches monitor states from `/metrics` and automatically creates/updates/unpins
 * incidents directly in Uptime Kuma (and optionally an external Uptime Kuma)
 * after sustained outages. Each target tracks its own filters and incident lifecycle.
 */
export function createAutoIncidentManager(config, { socketClient, logger = console } = {}) {
  let currentConfig = config;
  let targets = [];
  let enabled = false;

  const downSinceMap = new Map();
  const managedLocalIncidentIds = new Set();
  const targetStates = new Map();
  const targetEndpoints = new Map();
  let syncPromise = null;

  function applyConfig(nextConfig) {
    currentConfig = nextConfig;
    const nextTargets = buildTargets(nextConfig);
    enabled = Boolean(nextConfig.autoIncidentEnabled) && nextTargets.length > 0 && Boolean(socketClient);

    const activeNames = new Set();
    for (const target of nextTargets) {
      activeNames.add(target.name);
      const endpointKey = `${target.url}|${target.slug}`;
      if (!targetStates.has(target.name) || targetEndpoints.get(target.name) !== endpointKey) {
        targetStates.set(target.name, {
          incidentId: null,
          activeIncident: null, // { signature, title, content, style, startedAtMs }
          recoveredSinceMs: null,
          lastError: null,
        });
        targetEndpoints.set(target.name, endpointKey);
      }
    }

    for (const name of Array.from(targetStates.keys())) {
      if (!activeNames.has(name)) {
        targetStates.delete(name);
        targetEndpoints.delete(name);
      }
    }

    targets = nextTargets;
  }

  applyConfig(config);

  if (currentConfig.autoIncidentEnabled && targets.length === 0) {
    logger.warn?.(
      'AUTO_INCIDENT_ENABLED=true, ale chybí UPTIME_KUMA_URL nebo UPTIME_KUMA_STATUS_PAGE_SLUG — automatické incidenty jsou neaktivní.'
    );
  }

  function reconfigure(nextConfig) {
    applyConfig(nextConfig);
  }

  async function syncTargetPost(target, tState, qualifiedDown, signature, nowMs) {
    const payload = buildIncidentPayload({ qualifiedDown, config: currentConfig });
    const hasId = tState.incidentId !== undefined && tState.incidentId !== null;
    try {
      const result = await socketClient.postIncident(
        target,
        hasId ? { ...payload, id: tState.incidentId } : payload
      );
      tState.incidentId = result?.id ?? tState.incidentId ?? null;
      if (target.name === 'local' && result?.id !== undefined && result?.id !== null) {
        managedLocalIncidentIds.add(String(result.id));
      }
      tState.activeIncident = {
        signature,
        title: payload.title,
        content: payload.content,
        style: payload.style,
        startedAtMs: tState.activeIncident?.startedAtMs ?? nowMs,
      };
      tState.lastError = null;
      logger.info?.(
        `Automatický incident ${hasId ? 'aktualizován' : 'vytvořen'} na ${target.name}/${target.slug}: "${payload.title}"`
      );
    } catch (err) {
      const msg = `${target.name}: ${err?.message || err}`;
      tState.lastError = msg;
      logger.warn?.(`Nepodařilo se zapsat automatický incident (${msg})`);
    }
  }

  async function syncTargetResolve(target, tState, nowMs) {
    const active = tState.activeIncident;
    if (!active) return;
    const resolvedPayload = {
      title: active.title,
      content: `${active.content}\n\nVyřešeno: ${formatTimeCs(nowMs)} — všechny dotčené služby jsou opět dostupné.`,
      style: active.style,
    };
    const existingId = tState.incidentId;
    try {
      const res = await socketClient.resolveIncident(target, existingId, resolvedPayload);
      tState.incidentId = null;
      tState.activeIncident = null;
      tState.recoveredSinceMs = null;
      tState.lastError = null;
      logger.info?.(
        `Automatický incident ${res?.method === 'resolveIncident' ? 'vyřešen (resolved)' : 'odepnut'} na ${target.name}/${target.slug} (id=${existingId}).`
      );
    } catch (err) {
      const msg = `${target.name}: ${err?.message || err}`;
      tState.lastError = msg;
      logger.warn?.(`Nepodařilo se vyřešit/odepnout automatický incident (${msg})`);
    }
  }

  async function evaluate(monitors, nowMs = Date.now()) {
    if (!enabled || !Array.isArray(monitors)) {
      return getStatus(nowMs);
    }

    const runEvaluate = async () => {
      const seenKeys = new Set();
      for (const monitor of monitors) {
        if (!targets.some((target) => isMonitorTrackedForTarget(monitor, target))) {
          continue;
        }
        const hasId = monitor.id !== null && monitor.id !== undefined && String(monitor.id).trim() !== '';
        const key = hasId
          ? `id:${String(monitor.id).trim()}`
          : `name:${String(monitor.name || '').trim().toLowerCase()}`;
        if (!key || key === 'name:') continue;
        seenKeys.add(key);

        if (monitor.status === 'DOWN') {
          if (!downSinceMap.has(key)) {
            downSinceMap.set(key, {
              key,
              id: hasId ? monitor.id : null,
              name: monitor.name || (hasId ? String(monitor.id) : 'Neznámá služba'),
              downSinceMs: nowMs,
            });
          }
        } else if (monitor.status === 'UP' || monitor.status === 'MAINTENANCE') {
          downSinceMap.delete(key);
        }
      }

      // Remove monitors that disappeared from /metrics
      for (const key of downSinceMap.keys()) {
        if (!seenKeys.has(key)) {
          downSinceMap.delete(key);
        }
      }

      for (const target of targets) {
        const tState = targetStates.get(target.name);
        if (!tState) continue;
        const qualifiedDown = Array.from(downSinceMap.values())
          .filter(
            (entry) =>
              isMonitorTrackedForTarget(entry, target) &&
              nowMs - entry.downSinceMs >= currentConfig.autoIncidentDelayMs
          )
          .sort((a, b) => String(a.name).localeCompare(String(b.name), 'cs'));

        if (qualifiedDown.length > 0) {
          tState.recoveredSinceMs = null;
          const signature = qualifiedDown.map((e) => e.key).sort().join('|');
          if (!tState.activeIncident || tState.activeIncident.signature !== signature) {
            await syncTargetPost(target, tState, qualifiedDown, signature, nowMs);
          }
        } else if (tState.activeIncident) {
          if (tState.recoveredSinceMs === null) {
            tState.recoveredSinceMs = nowMs;
          }
          if (nowMs - tState.recoveredSinceMs >= currentConfig.autoIncidentResolveDelayMs) {
            await syncTargetResolve(target, tState, nowMs);
          }
        }
      }

      return getStatus(nowMs);
    };

    const previous = syncPromise || Promise.resolve();
    const current = previous.then(runEvaluate, runEvaluate);
    syncPromise = current.then(() => {}, () => {});
    return current;
  }

  function getStatus(nowMs = Date.now()) {
    const qualifiedCount = Array.from(downSinceMap.values()).filter(
      (entry) => nowMs - entry.downSinceMs >= currentConfig.autoIncidentDelayMs
    ).length;

    const targetList = targets.map((target) => {
      const tState = targetStates.get(target.name);
      return {
        name: target.name,
        slug: target.slug,
        active: Boolean(tState?.activeIncident),
        title: tState?.activeIncident?.title ?? null,
        incidentId: tState?.incidentId ?? null,
      };
    });

    const firstActive = targetList.find((t) => t.active);
    const errors = targets
      .map((target) => targetStates.get(target.name)?.lastError)
      .filter(Boolean);

    return {
      enabled,
      active: Boolean(firstActive),
      downCount: downSinceMap.size,
      qualifiedCount,
      title: firstActive?.title ?? null,
      targets: targetList,
      lastError: errors.length > 0 ? errors.join('; ') : null,
    };
  }

  return {
    evaluate,
    getStatus,
    getManagedLocalIncidentIds: () => new Set(managedLocalIncidentIds),
    reconfigure,
  };
}
