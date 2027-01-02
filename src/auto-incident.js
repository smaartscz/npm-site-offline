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

function buildTargets(config) {
  const targets = [];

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
 * an incident directly in Uptime Kuma (and optionally an external Uptime Kuma)
 * after sustained outages.
 */
export function createAutoIncidentManager(config, { socketClient, logger = console } = {}) {
  const targets = buildTargets(config);
  const enabled = Boolean(config.autoIncidentEnabled) && targets.length > 0 && Boolean(socketClient);

  const downSinceMap = new Map();
  const targetIncidentIds = new Map();
  const managedLocalIncidentIds = new Set();
  let activeIncident = null; // { signature, title, content, style, startedAtMs }
  let recoveredSinceMs = null;
  let lastError = null;
  let syncPromise = null;

  if (config.autoIncidentEnabled && targets.length === 0) {
    logger.warn?.(
      'AUTO_INCIDENT_ENABLED=true, ale chybí UPTIME_KUMA_URL nebo UPTIME_KUMA_STATUS_PAGE_SLUG — automatické incidenty jsou neaktivní.'
    );
  }

  function isMonitorTracked(monitor) {
    if (config.autoIncidentIncludeMonitors?.length > 0) {
      if (!monitorMatchesList(monitor, config.autoIncidentIncludeMonitors)) {
        return false;
      }
    }
    if (monitorMatchesList(monitor, config.autoIncidentExcludeMonitors)) {
      return false;
    }
    return true;
  }

  async function syncPost(qualifiedDown, signature, nowMs, { onlyMissingTargets = false } = {}) {
    const payload = buildIncidentPayload({ qualifiedDown, config });
    const targetList = onlyMissingTargets
      ? targets.filter((target) => !targetIncidentIds.has(target.name))
      : targets;
    let anySuccess = false;
    const errors = [];

    for (const target of targetList) {
      const existingId = targetIncidentIds.get(target.name);
      const hasId = existingId !== undefined && existingId !== null;
      try {
        const result = await socketClient.postIncident(
          target,
          hasId ? { ...payload, id: existingId } : payload
        );
        targetIncidentIds.set(target.name, result?.id ?? existingId ?? null);
        if (target.name === 'local' && result?.id !== undefined && result?.id !== null) {
          managedLocalIncidentIds.add(String(result.id));
        }
        anySuccess = true;
        logger.info?.(
          `Automatický incident ${hasId ? 'aktualizován' : 'vytvořen'} na ${target.name}/${target.slug}: "${payload.title}"`
        );
      } catch (err) {
        const msg = `${target.name}: ${err?.message || err}`;
        errors.push(msg);
        logger.warn?.(`Nepodařilo se zapsat automatický incident (${msg})`);
      }
    }

    lastError = errors.length > 0 ? errors.join('; ') : null;
    if (anySuccess) {
      activeIncident = {
        signature,
        title: payload.title,
        content: payload.content,
        style: payload.style,
        startedAtMs: activeIncident?.startedAtMs ?? nowMs,
      };
    }
  }

  async function syncResolve(nowMs) {
    if (!activeIncident) return;
    const resolvedPayload = {
      title: activeIncident.title,
      content: `${activeIncident.content}\n\nVyřešeno: ${formatTimeCs(nowMs)} — všechny dotčené služby jsou opět dostupné.`,
      style: activeIncident.style,
    };
    const errors = [];

    for (const target of targets) {
      if (!targetIncidentIds.has(target.name)) continue;
      const existingId = targetIncidentIds.get(target.name);
      try {
        await socketClient.resolveIncident(target, existingId, resolvedPayload);
        targetIncidentIds.delete(target.name);
        logger.info?.(
          `Automatický incident odepnut na ${target.name}/${target.slug} (id=${existingId}).`
        );
      } catch (err) {
        const msg = `${target.name}: ${err?.message || err}`;
        errors.push(msg);
        logger.warn?.(`Nepodařilo se odepnout automatický incident (${msg})`);
      }
    }

    lastError = errors.length > 0 ? errors.join('; ') : null;
    if (targetIncidentIds.size === 0) {
      activeIncident = null;
      recoveredSinceMs = null;
    }
  }

  async function evaluate(monitors, nowMs = Date.now()) {
    if (!enabled || !Array.isArray(monitors)) {
      return getStatus(nowMs);
    }

    const runEvaluate = async () => {
      const seenKeys = new Set();
      for (const monitor of monitors) {
        if (!isMonitorTracked(monitor)) continue;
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

      const qualifiedDown = Array.from(downSinceMap.values())
        .filter((entry) => nowMs - entry.downSinceMs >= config.autoIncidentDelayMs)
        .sort((a, b) => String(a.name).localeCompare(String(b.name), 'cs'));

      if (qualifiedDown.length > 0) {
        recoveredSinceMs = null;
        const signature = qualifiedDown.map((e) => e.key).sort().join('|');
        if (!activeIncident || activeIncident.signature !== signature) {
          await syncPost(qualifiedDown, signature, nowMs);
        } else if (targets.some((t) => !targetIncidentIds.has(t.name))) {
          await syncPost(qualifiedDown, signature, nowMs, { onlyMissingTargets: true });
        }
      } else if (activeIncident) {
        if (recoveredSinceMs === null) {
          recoveredSinceMs = nowMs;
        }
        if (nowMs - recoveredSinceMs >= config.autoIncidentResolveDelayMs) {
          await syncResolve(nowMs);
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
      (entry) => nowMs - entry.downSinceMs >= config.autoIncidentDelayMs
    ).length;

    return {
      enabled,
      active: Boolean(activeIncident),
      downCount: downSinceMap.size,
      qualifiedCount,
      title: activeIncident?.title ?? null,
      targets: targets.map((t) => ({
        name: t.name,
        slug: t.slug,
        incidentId: targetIncidentIds.get(t.name) ?? null,
      })),
      lastError,
    };
  }

  return {
    evaluate,
    getStatus,
    getManagedLocalIncidentIds: () => new Set(managedLocalIncidentIds),
  };
}
