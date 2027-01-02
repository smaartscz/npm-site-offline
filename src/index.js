import fs from 'node:fs';
import { createAdminController } from './admin-controller.js';
import { createAutoIncidentManager } from './auto-incident.js';
import { createLogger, loadConfig, loadDotEnv, loadServicesMap } from './config.js';
import { createIncidentSyncManager } from './incident-sync.js';
import { createKumaClient } from './kuma-client.js';
import { createKumaSocketClient } from './kuma-socket.js';
import { createAppServer } from './server.js';
import {
  loadSettings,
  mergeConfigWithSettings,
  mergeServicesMap,
} from './settings-store.js';

loadDotEnv();
const baseConfig = loadConfig();
const logger = createLogger(baseConfig.logLevel);

let savedSettings = loadSettings(baseConfig.settingsPath, logger);
let currentConfig = mergeConfigWithSettings(baseConfig, savedSettings);
let fileServicesMap = loadServicesMap(baseConfig.servicesMapPath, logger);
let servicesMap = mergeServicesMap(fileServicesMap, savedSettings);
let lastMapMtimeMs = null;

function readMapMtimeMs(filePath) {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    return null;
  }
}

lastMapMtimeMs = readMapMtimeMs(baseConfig.servicesMapPath);

function reloadServicesMapIfChanged(force = false) {
  const currentMtime = readMapMtimeMs(baseConfig.servicesMapPath);
  if (!force && currentMtime === lastMapMtimeMs) return;
  lastMapMtimeMs = currentMtime;
  fileServicesMap = loadServicesMap(baseConfig.servicesMapPath, logger);
  servicesMap = mergeServicesMap(fileServicesMap, savedSettings);
  logger.info(`Mapování služeb znovu načteno (${Object.keys(servicesMap.hosts).length} záznamů).`);
}

const mapWatchTimer = setInterval(() => reloadServicesMapIfChanged(false), 30000);
if (typeof mapWatchTimer.unref === 'function') {
  mapWatchTimer.unref();
}

const socketClient =
  currentConfig.autoIncidentEnabled || currentConfig.incidentSyncEnabled || baseConfig.enableAdminUi
    ? createKumaSocketClient({ logger })
    : null;
const autoIncidentManager = createAutoIncidentManager(currentConfig, { socketClient, logger });
const incidentSyncManager = createIncidentSyncManager(currentConfig, {
  socketClient,
  getExcludedLocalIds: () => autoIncidentManager.getManagedLocalIncidentIds(),
  logger,
});

const kumaClient = createKumaClient(currentConfig, {
  logger,
  onMetricsSuccess: (monitors, nowMs) => autoIncidentManager.evaluate(monitors, nowMs),
  onStatusPageSuccess: (incidents, nowMs) => incidentSyncManager.sync(incidents, nowMs),
});
kumaClient.start();

function applyRuntimeConfig(nextSavedSettings) {
  savedSettings = nextSavedSettings || {};
  currentConfig = mergeConfigWithSettings(baseConfig, savedSettings);
  servicesMap = mergeServicesMap(fileServicesMap, savedSettings);
  autoIncidentManager.reconfigure(currentConfig);
  incidentSyncManager.reconfigure(currentConfig);
  kumaClient.reconfigure(currentConfig);
}

const adminController = baseConfig.enableAdminUi
  ? createAdminController({
      baseConfig,
      getConfig: () => currentConfig,
      getSavedSettings: () => savedSettings,
      getServicesMap: () => servicesMap,
      onConfigUpdated: applyRuntimeConfig,
      kumaClient,
      autoIncidentManager,
      incidentSyncManager,
      socketClient,
      logger,
    })
  : null;

const server = createAppServer({
  config: currentConfig,
  getConfig: () => currentConfig,
  kumaClient,
  autoIncidentManager,
  incidentSyncManager,
  adminController,
  getServicesMap: () => servicesMap,
});

server.listen(baseConfig.port, baseConfig.host, () => {
  logger.info(
    `npm-site-offline běží na http://${baseConfig.host}:${baseConfig.port} (Uptime Kuma: ${currentConfig.uptimeKumaUrl || 'nekonfigurováno'})`
  );
  if (baseConfig.enablePreviewEndpoint) {
    logger.warn('ENABLE_PREVIEW_ENDPOINT=true — endpoint /preview/:code je aktivní.');
  }
  if (baseConfig.enableAdminUi) {
    logger.warn('ENABLE_ADMIN_UI=true — WebGUI /admin je aktivní BEZ vestavěného hesla. Chraň přístup sítí/Tailscale/NPM Access Listem.');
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
