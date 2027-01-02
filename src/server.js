import http from 'node:http';
import { renderAdminHtml } from './admin-ui.js';
import { normalizeHost, resolveServiceStatus } from './matcher.js';
import { renderErrorHtml, renderErrorJson } from './renderer.js';

const SUPPORTED_CODES = new Set([502, 503, 504]);
const MAX_JSON_BODY_BYTES = 256 * 1024;

function setCommonHeaders(res, contentType) {
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
}

function sendJson(res, statusCode, payload) {
  setCommonHeaders(res, 'application/json; charset=utf-8');
  res.writeHead(statusCode);
  res.end(JSON.stringify(payload, null, 2));
}

function sendHtml(res, statusCode, html) {
  setCommonHeaders(res, 'text/html; charset=utf-8');
  res.writeHead(statusCode);
  res.end(html);
}

function wantsJson(req) {
  const accept = String(req.headers.accept || '').toLowerCase();
  return accept.includes('application/json') && !accept.includes('text/html');
}

function extractRequestHost(req) {
  const raw =
    req.headers['x-forwarded-host'] ||
    req.headers['x-original-host'] ||
    req.headers.host ||
    '';
  return normalizeHost(String(raw));
}

function extractOriginalUri(req) {
  const raw = req.headers['x-original-uri'] || req.headers['x-forwarded-uri'] || '/';
  const str = String(raw).trim();
  return str.startsWith('/') ? str.slice(0, 512) : '/';
}

function parseErrorCode(rawCode) {
  const parsed = Number.parseInt(rawCode, 10);
  return SUPPORTED_CODES.has(parsed) ? parsed : 502;
}

function readJsonBody(req, maxBytes = MAX_JSON_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let tooLarge = false;

    req.on('data', (chunk) => {
      if (tooLarge) return;
      total += chunk.length;
      if (total > maxBytes) {
        tooLarge = true;
        chunks.length = 0;
        const err = new Error('Tělo požadavku je příliš velké (max. 256 KB).');
        err.statusCode = 413;
        reject(err);
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (tooLarge) return;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        const err = new Error('Neplatný JSON v těle požadavku.');
        err.statusCode = 400;
        reject(err);
      }
    });

    req.on('error', (err) => reject(err));
  });
}

export function createAppServer({
  config,
  getConfig = null,
  kumaClient,
  autoIncidentManager = null,
  incidentSyncManager = null,
  adminController = null,
  getServicesMap,
}) {
  return http.createServer(async (req, res) => {
    const activeConfig = getConfig ? getConfig() : config;
    const method = (req.method || 'GET').toUpperCase();

    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      sendJson(res, 400, { error: 'Bad Request' });
      return;
    }

    const pathname = url.pathname;
    const isAdminEnabled = Boolean(activeConfig.enableAdminUi) && Boolean(adminController);
    const isAdminApiPost = isAdminEnabled && method === 'POST' && pathname.startsWith('/api/admin/');

    if (method !== 'GET' && method !== 'HEAD' && !isAdminApiPost) {
      sendJson(res, 405, { error: 'Method Not Allowed' });
      return;
    }

    // 0. Optional Admin WebGUI & API (enabled via ENABLE_ADMIN_UI=true)
    if (isAdminEnabled) {
      if ((pathname === '/admin' || pathname === '/admin/') && (method === 'GET' || method === 'HEAD')) {
        sendHtml(res, 200, renderAdminHtml({ initialState: adminController.getState() }));
        return;
      }
      if (pathname === '/api/admin/state' && (method === 'GET' || method === 'HEAD')) {
        sendJson(res, 200, adminController.getState());
        return;
      }
      if (isAdminApiPost) {
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(res, err.statusCode || 400, { error: err.message });
          return;
        }
        try {
          if (pathname === '/api/admin/settings') {
            sendJson(res, 200, adminController.saveSettingsPatch(body));
            return;
          }
          if (pathname === '/api/admin/services') {
            sendJson(res, 200, adminController.saveServicesHosts(body));
            return;
          }
          if (pathname === '/api/admin/test-connection') {
            sendJson(res, 200, await adminController.testConnection(body));
            return;
          }
          if (pathname === '/api/admin/refresh') {
            sendJson(res, 200, await adminController.refreshNow());
            return;
          }
          if (pathname === '/api/admin/reset-settings') {
            sendJson(res, 200, adminController.resetSettings());
            return;
          }
          sendJson(res, 404, { error: 'Not Found' });
          return;
        } catch (err) {
          sendJson(res, 400, { error: err?.message || 'Chyba při zpracování požadavku.' });
          return;
        }
      }
    }

    // 1. Health check endpoint for Docker / orchestration
    if (pathname === '/healthz') {
      const snapshot = kumaClient.getSnapshot();
      sendJson(res, 200, {
        status: 'ok',
        monitoring: {
          configured: snapshot.configured,
          available: snapshot.monitoringAvailable,
          isStale: snapshot.isStale,
          monitorsCount: snapshot.monitors.length,
          lastSuccessAt: snapshot.lastSuccessAt,
          lastError: snapshot.lastError,
        },
        autoIncident: autoIncidentManager ? autoIncidentManager.getStatus() : { enabled: false },
        incidentSync: incidentSyncManager ? incidentSyncManager.getStatus() : { enabled: false },
      });
      return;
    }

    // 2. Public/internal JSON status API
    if (pathname === '/api/status' && activeConfig.enableStatusApi) {
      const queryHost = url.searchParams.get('host');
      const host = queryHost ? normalizeHost(queryHost) : extractRequestHost(req);
      const snapshot = kumaClient.getSnapshot();
      const resolved = resolveServiceStatus({
        host,
        servicesMap: getServicesMap(),
        kumaSnapshot: snapshot,
        defaultStatusPageUrl: activeConfig.statusPageUrl,
      });
      sendJson(res, 200, {
        ...resolved,
        generatedAt: new Date().toISOString(),
      });
      return;
    }

    // 3. Dynamic error page endpoint (called internally by NPM error_page)
    const errorMatch = pathname.match(/^\/error\/(\d{3})$/);
    if (errorMatch) {
      const errorCode = parseErrorCode(errorMatch[1]);
      const host = extractRequestHost(req);
      const requestUri = extractOriginalUri(req);
      const snapshot = kumaClient.getSnapshot();
      const resolved = resolveServiceStatus({
        host,
        servicesMap: getServicesMap(),
        kumaSnapshot: snapshot,
        defaultStatusPageUrl: activeConfig.statusPageUrl,
      });
      const generatedAt = new Date().toISOString();
      // Return 200 by default so Nginx preserves the original 502/503/504 status code
      // and only triggers recursive fallback if this service itself fails.
      const httpStatus = req.headers['x-preserve-status'] === '1' ? errorCode : 200;

      if (wantsJson(req)) {
        const jsonPayload = renderErrorJson({
          statusCode: errorCode,
          requestUri,
          resolved,
          generatedAt,
        });
        sendJson(res, httpStatus, jsonPayload);
      } else {
        const html = renderErrorHtml({
          statusCode: errorCode,
          requestUri,
          resolved,
          autoReloadSeconds: activeConfig.autoReloadSeconds,
          generatedAt,
        });
        sendHtml(res, httpStatus, html);
      }
      return;
    }

    // 4. Optional preview endpoint for easy testing in a browser
    const previewMatch = pathname.match(/^\/preview\/(\d{3})$/);
    if (previewMatch && activeConfig.enablePreviewEndpoint) {
      const errorCode = parseErrorCode(previewMatch[1]);
      const host = normalizeHost(url.searchParams.get('host') || '') || extractRequestHost(req);
      const rawUri = url.searchParams.get('uri') || '/';
      const requestUri = rawUri.startsWith('/') ? rawUri.slice(0, 512) : '/';
      const snapshot = kumaClient.getSnapshot();
      const resolved = resolveServiceStatus({
        host,
        servicesMap: getServicesMap(),
        kumaSnapshot: snapshot,
        defaultStatusPageUrl: activeConfig.statusPageUrl,
      });
      const generatedAt = new Date().toISOString();

      if (wantsJson(req)) {
        sendJson(
          res,
          200,
          renderErrorJson({
            statusCode: errorCode,
            requestUri,
            resolved,
            generatedAt,
          })
        );
      } else {
        sendHtml(
          res,
          200,
          renderErrorHtml({
            statusCode: errorCode,
            requestUri,
            resolved,
            autoReloadSeconds: activeConfig.autoReloadSeconds,
            generatedAt,
          })
        );
      }
      return;
    }

    sendJson(res, 404, { error: 'Not Found' });
  });
}
