import fs from 'node:fs';
import { createAutoIncidentManager } from './auto-incident.js';
import { createLogger, loadConfig, loadDotEnv, loadServicesMap } from './config.js';
import { createIncidentSyncManager } from './incident-sync.js';
import { createKumaClient } from './kuma-client.js';
import { createKumaSocketClient } from './kuma-socket.js';
import { createAppServer } from './server.js';

loadDotEnv();
const config = loadConfig();
const logger = createLogger(config.logLevel);

let servicesMap = loadServicesMap(config.servicesMapPath, logger);
let lastMapMtimeMs = null;

function readMapMtimeMs(filePath) {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    return null;
  }
}

lastMapMtimeMs = readMapMtimeMs(config.servicesMapPath);

function reloadServicesMapIfChanged(force = false) {
  const currentMtime = readMapMtimeMs(config.servicesMapPath);
  if (!force && currentMtime === lastMapMtimeMs) return;
  lastMapMtimeMs = currentMtime;
  servicesMap = loadServicesMap(config.servicesMapPath, logger);
  logger.info(`Mapování služeb znovu načteno (${Object.keys(servicesMap.hosts).length} záznamů).`);
}

const mapWatchTimer = setInterval(() => reloadServicesMapIfChanged(false), 30000);
if (typeof mapWatchTimer.unref === 'function') {
  mapWatchTimer.unref();
}

const socketClient =
  config.autoIncidentEnabled || config.incidentSyncEnabled
    ? createKumaSocketClient({ logger })
    : null;
const autoIncidentManager = createAutoIncidentManager(config, { socketClient, logger });
const incidentSyncManager = createIncidentSyncManager(config, {
  socketClient,
  getExcludedLocalIds: () => autoIncidentManager.getManagedLocalIncidentIds(),
  logger,
});

const kumaClient = createKumaClient(config, {
  logger,
  onMetricsSuccess: (monitors, nowMs) => autoIncidentManager.evaluate(monitors, nowMs),
  onStatusPageSuccess: (incidents, nowMs) => incidentSyncManager.sync(incidents, nowMs),
});
kumaClient.start();

const server = createAppServer({
  config,
  kumaClient,
  autoIncidentManager,
  incidentSyncManager,
  getServicesMap: () => servicesMap,
});

server.listen(config.port, config.host, () => {
  logger.info(
    `npm-site-offline běží na http://${config.host}:${config.port} (Uptime Kuma: ${config.uptimeKumaUrl || 'nekonfigurováno'})`
  );
  if (config.enablePreviewEndpoint) {
    logger.warn('ENABLE_PREVIEW_ENDPOINT=true — endpoint /preview/:code je aktivní.');
  }
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`Přijat signál ${signal}, ukončuji server...`);
  clearInterval(mapWatchTimer);
  kumaClient.stop();
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGHUP', () => reloadServicesMapIfChanged(true));
