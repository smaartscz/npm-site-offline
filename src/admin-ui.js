import { escapeHtml } from './renderer.js';

function safeEmbedJson(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function renderAdminHtml({ initialState }) {
  const stateJson = safeEmbedJson(initialState);
  const readOnlyBanner = initialState?.writable
    ? ''
    : `<div class="banner banner-warn" role="alert">
        <strong>Pozor — úložiště není zapisovatelné:</strong>
        <span>${escapeHtml(initialState?.writableError || 'Zkontroluj připojení persistentního volume DATA_DIR (/app/data) a práva pro UID 1000.')}</span>
      </div>`;

  return `<!doctype html>
<html lang="cs">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="dark">
  <meta name="robots" content="noindex, nofollow">
  <title>Administrace · npm-error-page</title>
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

      --ok-bg: #0d2b20;
      --ok-border: #34d399;
      --ok-text: #a7f3d0;

      --down-bg: #3b1219;
      --down-border: #f87171;
      --down-text: #fecaca;

      --warn-bg: #3b2609;
      --warn-border: #fbbf24;
      --warn-text: #fde68a;

      --info-bg: #0f2942;
      --info-border: #60a5fa;
      --info-text: #bfdbfe;

      --unknown-bg: #1e293b;
      --unknown-border: #94a3b8;
      --unknown-text: #e2e8f0;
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
      line-height: 1.5;
      accent-color: var(--primary);
    }

    .app {
      max-inline-size: 74rem;
      margin-inline: auto;
      padding: 1.25rem 1rem 3rem;
    }

    .topbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 1rem;
      margin-block-end: 1.25rem;
    }

    .brand {
      display: flex;
      flex-direction: column;
      gap: 0.15rem;
    }

    .brand h1 {
      margin: 0;
      font-size: 1.35rem;
      letter-spacing: -0.015em;
    }

    .brand p {
      margin: 0;
      color: var(--text-subtle);
      font-size: 0.875rem;
    }

    .topbar-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      align-items: center;
    }

    .banner {
      border-radius: 0.65rem;
      padding: 0.75rem 1rem;
      margin-block-end: 1rem;
      border: 1px solid var(--border);
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      align-items: center;
      font-size: 0.92rem;
    }

    .banner-warn {
      background: var(--warn-bg);
      border-color: var(--warn-border);
      color: var(--warn-text);
    }

    .status-toast {
      margin-block-end: 1rem;
      border-radius: 0.65rem;
      padding: 0.75rem 1rem;
      border: 1px solid var(--info-border);
      background: var(--info-bg);
      color: var(--info-text);
      font-size: 0.92rem;
    }

    .status-toast[data-tone="ok"] {
      background: var(--ok-bg);
      border-color: var(--ok-border);
      color: var(--ok-text);
    }

    .status-toast[data-tone="err"] {
      background: var(--down-bg);
      border-color: var(--down-border);
      color: var(--down-text);
    }

    .status-toast[hidden] {
      display: none;
    }

    .tabs {
      display: flex;
      overflow-x: auto;
      gap: 0.25rem;
      border-block-end: 1px solid var(--border);
      margin-block-end: 1.25rem;
      scroll-snap-type: inline proximity;
    }

    .tab-btn {
      position: relative;
      flex: none;
      scroll-snap-align: start;
      background: transparent;
      color: var(--text-muted);
      border: 0;
      padding: 0.75rem 1rem;
      font: inherit;
      font-weight: 600;
      font-size: 0.95rem;
      cursor: pointer;
      white-space: nowrap;
      border-radius: 0.4rem 0.4rem 0 0;
    }

    .tab-btn:hover {
      color: var(--text);
      background: rgba(255, 255, 255, 0.04);
    }

    .tab-btn[aria-selected="true"] {
      color: var(--primary);
    }

    .tab-btn[aria-selected="true"]::after {
      content: "";
      position: absolute;
      inset: auto 0 0;
      border-block-end: 3px solid var(--primary);
    }

    .panel-inner {
      display: flex;
      flex-direction: column;
      gap: 1.25rem;
    }

    .cards {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr));
      gap: 0.9rem;
    }

    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 0.75rem;
      padding: 1rem;
      display: flex;
      flex-direction: column;
      gap: 0.35rem;
    }

    .card-label {
      color: var(--text-subtle);
      font-size: 0.8rem;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      font-weight: 600;
    }

    .card-value {
      font-size: 1.05rem;
      font-weight: 700;
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }

    .card-meta {
      font-size: 0.84rem;
      color: var(--text-muted);
      word-break: break-word;
    }

    .card-err {
      font-size: 0.82rem;
      color: var(--down-text);
      background: var(--down-bg);
      border: 1px solid var(--down-border);
      border-radius: 0.4rem;
      padding: 0.35rem 0.55rem;
      word-break: break-word;
    }

    .section {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 0.75rem;
      padding: 1.15rem;
      display: flex;
      flex-direction: column;
      gap: 1rem;
    }

    .section h2 {
      margin: 0;
      font-size: 1.1rem;
    }

    .section p.desc {
      margin: 0;
      color: var(--text-subtle);
      font-size: 0.88rem;
    }

    fieldset {
      border: 1px solid var(--border);
      border-radius: 0.65rem;
      padding: 1rem;
      margin: 0;
      background: rgba(23, 32, 51, 0.45);
      display: flex;
      flex-direction: column;
      gap: 0.9rem;
    }

    legend {
      padding-inline: 0.45rem;
      font-weight: 650;
      font-size: 0.95rem;
      color: var(--text);
    }

    .grid-2 {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(17rem, 1fr));
      gap: 1rem;
    }

    .field {
      display: flex;
      flex-direction: column;
      align-items: stretch;
      gap: 0.28rem;
    }

    .field label {
      font-weight: 600;
      font-size: 0.88rem;
      color: var(--text-muted);
    }

    .hint {
      font-size: 0.8rem;
      color: var(--text-subtle);
    }

    .warn-text {
      color: var(--warn-text);
    }

    input[type="text"],
    input[type="url"],
    input[type="password"],
    input[type="search"],
    input[type="number"],
    select,
    textarea {
      font: inherit;
      font-size: max(1rem, 1em);
      color: var(--text);
      background: var(--bg);
      border: 1px solid var(--border-strong);
      border-radius: 0.45rem;
      padding: 0.55rem 0.7rem;
      min-block-size: 2.65rem;
      inline-size: 100%;
    }

    input:user-invalid,
    select:user-invalid {
      border-color: var(--down-border);
    }

    :focus-visible {
      outline: 3px solid var(--focus);
      outline-offset: 2px;
    }

    .checkbox-row,
    .radio-row {
      display: flex;
      flex-wrap: wrap;
      gap: 0.9rem 1.25rem;
      align-items: center;
    }

    .check-label {
      display: inline-flex;
      align-items: center;
      gap: 0.48rem;
      cursor: pointer;
      font-size: 0.92rem;
      color: var(--text);
      padding-block: 0.2rem;
    }

    .check-label input[type="checkbox"],
    .check-label input[type="radio"] {
      inline-size: 1.15rem;
      block-size: 1.15rem;
      margin: 0;
      cursor: pointer;
    }

    .secret-wrap {
      display: flex;
      gap: 0.4rem;
      align-items: stretch;
    }

    .secret-wrap input {
      flex: 1 1 auto;
    }

    .secret-meta {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 0.5rem;
      font-size: 0.8rem;
      color: var(--text-subtle);
    }

    .btn {
      font: inherit;
      font-size: 0.92rem;
      font-weight: 600;
      border-radius: 0.45rem;
      padding: 0.55rem 1rem;
      min-block-size: 2.6rem;
      cursor: pointer;
      border: 1px solid var(--border-strong);
      background: var(--surface-elevated);
      color: var(--text);
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 0.4rem;
      white-space: nowrap;
    }

    .btn:hover:not(:disabled) {
      border-color: var(--primary);
      color: var(--primary);
    }

    .btn-primary {
      background: var(--primary);
      border-color: var(--primary);
      color: var(--primary-text);
    }

    .btn-primary:hover:not(:disabled) {
      background: var(--primary-hover);
      border-color: var(--primary-hover);
      color: var(--primary-text);
    }

    .btn-danger {
      border-color: var(--down-border);
      color: var(--down-text);
      background: var(--down-bg);
    }

    .btn-danger:hover:not(:disabled) {
      border-color: #fca5a5;
      color: #fee2e2;
    }

    .btn:disabled {
      opacity: 0.55;
      cursor: not-allowed;
    }

    .actions-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.65rem;
      padding-block-start: 0.25rem;
    }

    .search-bar {
      display: flex;
      flex-wrap: wrap;
      gap: 0.6rem;
      align-items: end;
    }

    .search-bar .field {
      flex: 1 1 14rem;
    }

    .search-bar .field.narrow {
      flex: 0 1 12rem;
    }

    .table-wrapper {
      overflow: auto;
      max-inline-size: 100%;
      max-block-size: min(560px, 70vh);
      border: 1px solid var(--border);
      border-radius: 0.6rem;
      container-type: inline-size;
      background: var(--bg);
    }

    table {
      inline-size: 100%;
      border-collapse: separate;
      border-spacing: 0;
      font-size: 0.9rem;
    }

    thead {
      position: sticky;
      inset-block-start: 0;
      z-index: 2;
    }

    th, td {
      text-align: start;
      padding: 0.6rem 0.7rem;
      border-block-end: 1px solid var(--border);
      vertical-align: middle;
    }

    thead th {
      background: var(--surface-elevated);
      color: var(--text-muted);
      font-size: 0.78rem;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      white-space: nowrap;
    }

    tbody tr:hover td,
    tbody tr:hover th {
      background: rgba(56, 189, 248, 0.06);
    }

    tbody th {
      font-weight: 600;
      position: sticky;
      inset-inline-start: 0;
      background: var(--bg);
      z-index: 1;
    }

    .table-services input {
      min-block-size: 2.2rem;
      padding: 0.35rem 0.5rem;
      font-size: 0.88rem;
    }

    .pill {
      display: inline-flex;
      align-items: center;
      border-radius: 999px;
      padding: 0.14rem 0.55rem;
      font-size: 0.75rem;
      font-weight: 700;
      border: 1px solid var(--unknown-border);
      background: var(--unknown-bg);
      color: var(--unknown-text);
      white-space: nowrap;
    }

    .pill[data-status="UP"],
    .pill[data-status="OK"] {
      background: var(--ok-bg);
      border-color: var(--ok-border);
      color: var(--ok-text);
    }

    .pill[data-status="DOWN"],
    .pill[data-status="ERR"] {
      background: var(--down-bg);
      border-color: var(--down-border);
      color: var(--down-text);
    }

    .pill[data-status="PENDING"] {
      background: var(--warn-bg);
      border-color: var(--warn-border);
      color: var(--warn-text);
    }

    .pill[data-status="MAINTENANCE"] {
      background: var(--info-bg);
      border-color: var(--info-border);
      color: var(--info-text);
    }

    .pill-subtle {
      font-weight: 600;
      font-size: 0.72rem;
      padding: 0.1rem 0.45rem;
    }

    .source-cell {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
      min-inline-size: 10rem;
    }

    .source-meta {
      display: flex;
      flex-wrap: wrap;
      gap: 0.3rem;
      align-items: center;
    }

    .target-text {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 0.8rem;
      color: var(--text-muted);
      word-break: break-all;
    }

    .test-result {
      border-radius: 0.5rem;
      padding: 0.65rem 0.8rem;
      font-size: 0.85rem;
      border: 1px solid var(--border);
      background: var(--bg);
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
      word-break: break-word;
    }

    .test-result[data-ok="true"] {
      border-color: var(--ok-border);
      background: var(--ok-bg);
      color: var(--ok-text);
    }

    .test-result[data-ok="false"] {
      border-color: var(--down-border);
      background: var(--down-bg);
      color: var(--down-text);
    }

    .test-result[hidden] {
      display: none;
    }

    .empty-row {
      text-align: center;
      color: var(--text-subtle);
      padding: 1.5rem 1rem;
    }

    @container (width < 640px) {
      .table-monitors table,
      .table-monitors thead,
      .table-monitors tbody,
      .table-monitors tr,
      .table-monitors th,
      .table-monitors td,
      .table-services table,
      .table-services thead,
      .table-services tbody,
      .table-services tr,
      .table-services th,
      .table-services td {
        display: block;
      }

      .table-monitors thead,
      .table-services thead {
        display: none;
      }

      .table-monitors tbody tr,
      .table-services tbody tr {
        margin-block-end: 0.75rem;
        border: 1px solid var(--border);
        border-radius: 0.5rem;
        padding: 0.4rem 0.55rem;
        background: var(--surface);
      }

      .table-monitors td,
      .table-monitors tbody th,
      .table-services td,
      .table-services tbody th {
        border-block-end: 0;
        position: static;
        background: transparent;
        padding: 0.25rem 0.2rem;
      }

      .table-monitors td::before,
      .table-services td::before {
        content: attr(data-label) ": ";
        font-weight: 600;
        color: var(--text-subtle);
      }
    }

    @supports not (accent-color: #38bdf8) {
      .check-label input[type="checkbox"]:focus-visible,
      .check-label input[type="radio"]:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: 2px;
      }
    }

    footer {
      margin-block-start: 2rem;
      color: var(--text-subtle);
      font-size: 0.8rem;
      text-align: center;
    }
  </style>
</head>
<body>
  <div class="app">
    <header class="topbar">
      <div class="brand">
        <h1>npm-error-page · Administrace</h1>
        <p>Živá správa incidentů, filtrů monitorů a mapování služeb bez restartu kontejneru</p>
      </div>
      <div class="topbar-actions">
        <button type="button" class="btn" id="btn-refresh">Obnovit stav</button>
        <a class="btn" href="/healthz" target="_blank" rel="noopener">Stav (/healthz)</a>
      </div>
    </header>

    ${readOnlyBanner}
    <div id="status-toast" class="status-toast" role="status" aria-live="polite" hidden></div>

    <div class="tabs" role="tablist" aria-label="Sekce administrace">
      <button type="button" class="tab-btn" role="tab" id="tab-overview" aria-selected="true" tabindex="0" data-panel="panel-overview">Přehled a monitory</button>
      <button type="button" class="tab-btn" role="tab" id="tab-incidents" aria-selected="false" tabindex="-1" data-panel="panel-incidents">Incidenty a nastavení</button>
      <button type="button" class="tab-btn" role="tab" id="tab-connection" aria-selected="false" tabindex="-1" data-panel="panel-connection">Připojení</button>
      <button type="button" class="tab-btn" role="tab" id="tab-services" aria-selected="false" tabindex="-1" data-panel="panel-services">Mapování služeb</button>
    </div>

    <main>
      <!-- TAB 1: Overview & Monitors -->
      <section id="panel-overview" role="tabpanel" aria-labelledby="tab-overview">
        <div class="panel-inner">
          <div id="status-cards" class="cards"></div>

          <form id="form-monitors" class="section" aria-labelledby="heading-monitors">
            <div>
              <h2 id="heading-monitors">Filtry monitorů (lokální vs. externí Uptime Kuma)</h2>
              <p class="desc">Vyber, které monitory se mají hlásit do lokální a které do externí instance Uptime Kuma. Změny se uloží do <code>settings.json</code> a projeví se okamžitě.</p>
            </div>

            <div class="grid-2">
              <fieldset>
                <legend>Lokální Uptime Kuma</legend>
                <div class="radio-row">
                  <label class="check-label"><input type="radio" name="localMode" value="all"><span>Všechny monitory</span></label>
                  <label class="check-label"><input type="radio" name="localMode" value="include"><span>Jen vybrané (whitelist)</span></label>
                  <label class="check-label"><input type="radio" name="localMode" value="exclude"><span>Vše kromě vybraných (blacklist)</span></label>
                </div>
                <div class="field">
                  <label for="local-extra-csv">Další monitory ručně (ID nebo název, odděleno čárkou)</label>
                  <input type="text" id="local-extra-csv" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="např. test.home, 42">
                  <span class="hint">Použije se pro monitory, které zrovna nejsou v /metrics.</span>
                </div>
              </fieldset>

              <fieldset>
                <legend>Externí Uptime Kuma</legend>
                <div class="radio-row">
                  <label class="check-label"><input type="radio" name="externalMode" value="inherit"><span>Stejné jako lokální</span></label>
                  <label class="check-label"><input type="radio" name="externalMode" value="include"><span>Jen vybrané (whitelist)</span></label>
                  <label class="check-label"><input type="radio" name="externalMode" value="exclude"><span>Vše kromě vybraných (blacklist)</span></label>
                </div>
                <div class="field">
                  <label for="external-extra-csv">Další monitory ručně (ID nebo název, odděleno čárkou)</label>
                  <input type="text" id="external-extra-csv" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="např. Jellyfin, Headscale">
                  <span class="hint">V režimu „Stejné jako lokální“ používá externí Uptime Kuma stejný filtr jako lokální.</span>
                </div>
              </fieldset>
            </div>

            <search>
              <div class="search-bar">
                <div class="field">
                  <label for="monitor-search">Hledat monitor (název, URL, hostname, skupina, typ nebo ID)</label>
                  <input type="search" id="monitor-search" placeholder="Jellyfin, 192.168, Most, port, 12…">
                </div>
                <div class="field narrow">
                  <label for="monitor-status-filter">Stav</label>
                  <select id="monitor-status-filter">
                    <option value="">Všechny stavy</option>
                    <option value="DOWN">DOWN (výpadek)</option>
                    <option value="UP">UP (v provozu)</option>
                    <option value="PENDING">PENDING (ověřuje se)</option>
                    <option value="MAINTENANCE">MAINTENANCE (údržba)</option>
                  </select>
                </div>
                <button type="button" class="btn" id="btn-check-ext-visible">Vybrat zobrazené pro externí</button>
                <button type="button" class="btn" id="btn-uncheck-ext-visible">Odebrat zobrazené z externí</button>
              </div>
            </search>

            <div tabindex="0" role="region" aria-label="Seznam monitorů z Uptime Kuma" class="table-wrapper table-monitors">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Monitor</th>
                    <th scope="col">Zdroj / Cíl</th>
                    <th scope="col">ID</th>
                    <th scope="col">Stav</th>
                    <th scope="col">Odezva</th>
                    <th scope="col">Lokální UK</th>
                    <th scope="col">Externí UK</th>
                  </tr>
                </thead>
                <tbody id="monitors-tbody"></tbody>
              </table>
            </div>

            <div class="actions-bar">
              <button type="submit" class="btn btn-primary" id="btn-save-monitors">Uložit filtry monitorů</button>
              <span class="hint" id="monitors-summary"></span>
            </div>
          </form>
        </div>
      </section>

      <!-- TAB 2: Incidents & Behavior -->
      <section id="panel-incidents" role="tabpanel" aria-labelledby="tab-incidents" hidden>
        <div class="panel-inner">
          <form id="form-incidents" class="section" aria-labelledby="heading-incidents">
            <div>
              <h2 id="heading-incidents">Incidenty, synchronizace a obecné nastavení</h2>
              <p class="desc">Časy zadávej v milisekundách (1 s = 1000 ms, 1 min = 60000 ms, 5 min = 300000 ms).</p>
            </div>

            <fieldset>
              <legend>Automatické incidenty</legend>
              <div class="checkbox-row">
                <label class="check-label"><input type="checkbox" id="cfg-autoIncidentEnabled"><span>Zapnout automatické vytváření a odepínání incidentů</span></label>
              </div>
              <div class="grid-2">
                <div class="field">
                  <label for="cfg-autoIncidentDelayMs">Prodleva před vytvořením (ms)</label>
                  <input type="number" id="cfg-autoIncidentDelayMs" min="5000" step="1000" inputmode="numeric" required>
                  <span class="hint" id="hint-delay-ms"></span>
                </div>
                <div class="field">
                  <label for="cfg-autoIncidentResolveDelayMs">Prodleva před odepnutím (ms)</label>
                  <input type="number" id="cfg-autoIncidentResolveDelayMs" min="0" step="1000" inputmode="numeric" required>
                  <span class="hint" id="hint-resolve-ms"></span>
                </div>
                <div class="field">
                  <label for="cfg-autoIncidentStyle">Styl incidentu</label>
                  <select id="cfg-autoIncidentStyle">
                    <option value="danger">danger (červený)</option>
                    <option value="warning">warning (žlutý)</option>
                    <option value="info">info (modrý)</option>
                    <option value="primary">primary (hlavní)</option>
                    <option value="light">light (světlý)</option>
                    <option value="dark">dark (tmavý)</option>
                  </select>
                </div>
                <div class="field">
                  <label for="cfg-autoIncidentTitlePrefix">Prefix titulku (volitelné)</label>
                  <input type="text" id="cfg-autoIncidentTitlePrefix" placeholder="např. [Auto]">
                </div>
              </div>
              <div class="checkbox-row">
                <label class="check-label"><input type="checkbox" id="cfg-autoIncidentAllowUnpinAllFallback"><span>Povolit záložní odepnutí pro staré Uptime Kuma v1 (pozor: odepne všechny připnuté incidenty včetně ručních)</span></label>
              </div>
            </fieldset>

            <fieldset>
              <legend>Synchronizace ručních incidentů (lokální UK → externí UK)</legend>
              <div class="checkbox-row">
                <label class="check-label"><input type="checkbox" id="cfg-incidentSyncEnabled"><span>Automaticky přenášet ruční incidenty z lokální na externí Uptime Kuma</span></label>
              </div>
              <span class="hint">Automaticky vytvořené incidenty se při přenosu přeskakují, aby nevznikaly duplicity.</span>
            </fieldset>

            <fieldset>
              <legend>Chybová stránka a cache</legend>
              <div class="grid-2">
                <div class="field">
                  <label for="cfg-autoReloadSeconds">Automatické obnovení chybové stránky (s; 0 = vypnuto)</label>
                  <input type="number" id="cfg-autoReloadSeconds" min="0" max="3600" step="1" inputmode="numeric" required>
                </div>
                <div class="field">
                  <label for="cfg-statusPageUrl">Globální odkaz na status stránku (volitelné)</label>
                  <input type="url" id="cfg-statusPageUrl" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="https://status.example.com">
                </div>
                <div class="field">
                  <label for="cfg-pollIntervalMs">Interval čtení /metrics (ms)</label>
                  <input type="number" id="cfg-pollIntervalMs" min="1000" step="1000" inputmode="numeric" required>
                </div>
                <div class="field">
                  <label for="cfg-uptimeKumaTimeoutMs">HTTP timeout pro lokální UK (ms)</label>
                  <input type="number" id="cfg-uptimeKumaTimeoutMs" min="200" max="60000" step="100" inputmode="numeric" required>
                </div>
                <div class="field">
                  <label for="cfg-cacheStaleAfterMs">Platnost cache (ms)</label>
                  <input type="number" id="cfg-cacheStaleAfterMs" min="1000" step="1000" inputmode="numeric" required>
                </div>
              </div>
            </fieldset>

            <div class="actions-bar">
              <button type="submit" class="btn btn-primary">Uložit nastavení</button>
              <button type="button" class="btn btn-danger" id="btn-reset-settings">Obnovit výchozí z .env</button>
            </div>
          </form>
        </div>
      </section>

      <!-- TAB 3: Connections -->
      <section id="panel-connection" role="tabpanel" aria-labelledby="tab-connection" hidden>
        <div class="panel-inner">
          <form id="form-connection" class="section" aria-labelledby="heading-connection">
            <div>
              <h2 id="heading-connection">Připojení k Uptime Kuma</h2>
              <p class="desc">Tajné hodnoty (API klíč, heslo, token) se nikdy neposílají zpět do prohlížeče. Pokud pole necháš prázdné, zůstane zachována původní uložená hodnota.</p>
            </div>

            <div class="grid-2">
              <fieldset>
                <legend>Lokální Uptime Kuma</legend>
                <div class="field">
                  <label for="conn-uptimeKumaUrl">URL</label>
                  <input type="url" id="conn-uptimeKumaUrl" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="http://uptime-kuma:3001">
                </div>
                <div class="field">
                  <label for="conn-uptimeKumaStatusPageSlug">Slug status stránky</label>
                  <input type="text" id="conn-uptimeKumaStatusPageSlug" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="general">
                </div>
                <div class="field">
                  <label for="conn-uptimeKumaApiKey">API klíč (pro /metrics)</label>
                  <div class="secret-wrap">
                    <input type="password" id="conn-uptimeKumaApiKey" autocomplete="new-password" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="Nech prázdné, pokud nechceš měnit">
                    <button type="button" class="btn toggle-secret" data-target="conn-uptimeKumaApiKey" aria-pressed="false">Ukázat</button>
                  </div>
                  <div class="secret-meta">
                    <span id="status-uptimeKumaApiKey"></span>
                    <label class="check-label"><input type="checkbox" id="clear-uptimeKumaApiKey"><span>Vymazat</span></label>
                  </div>
                </div>
                <div class="field">
                  <label for="conn-uptimeKumaUsername">Uživatelské jméno</label>
                  <input type="text" id="conn-uptimeKumaUsername" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false">
                </div>
                <div class="field">
                  <label for="conn-uptimeKumaPassword">Heslo</label>
                  <div class="secret-wrap">
                    <input type="password" id="conn-uptimeKumaPassword" autocomplete="new-password" placeholder="Nech prázdné, pokud nechceš měnit">
                    <button type="button" class="btn toggle-secret" data-target="conn-uptimeKumaPassword" aria-pressed="false">Ukázat</button>
                  </div>
                  <div class="secret-meta">
                    <span id="status-uptimeKumaPassword"></span>
                    <label class="check-label"><input type="checkbox" id="clear-uptimeKumaPassword"><span>Vymazat</span></label>
                  </div>
                </div>
                <div class="field">
                  <label for="conn-uptimeKumaToken">JWT token (volitelné)</label>
                  <div class="secret-wrap">
                    <input type="password" id="conn-uptimeKumaToken" autocomplete="new-password" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="Nech prázdné, pokud nechceš měnit">
                    <button type="button" class="btn toggle-secret" data-target="conn-uptimeKumaToken" aria-pressed="false">Ukázat</button>
                  </div>
                  <div class="secret-meta">
                    <span id="status-uptimeKumaToken"></span>
                    <label class="check-label"><input type="checkbox" id="clear-uptimeKumaToken"><span>Vymazat</span></label>
                  </div>
                </div>
                <div class="actions-bar">
                  <button type="button" class="btn" id="btn-test-local">Otestovat lokální spojení</button>
                </div>
                <div id="test-result-local" class="test-result" hidden></div>
              </fieldset>

              <fieldset>
                <legend>Externí Uptime Kuma</legend>
                <div class="field">
                  <label for="conn-externalUptimeKumaUrl">URL</label>
                  <input type="url" id="conn-externalUptimeKumaUrl" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="https://status.example.com">
                </div>
                <div class="field">
                  <label for="conn-externalUptimeKumaStatusPageSlug">Slug status stránky</label>
                  <input type="text" id="conn-externalUptimeKumaStatusPageSlug" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="overview">
                </div>
                <div class="field">
                  <label for="conn-externalUptimeKumaTimeoutMs">Socket.IO timeout (ms)</label>
                  <input type="number" id="conn-externalUptimeKumaTimeoutMs" min="1000" max="60000" step="500" inputmode="numeric">
                </div>
                <div class="field">
                  <label for="conn-externalUptimeKumaApiKey">API klíč (volitelné)</label>
                  <div class="secret-wrap">
                    <input type="password" id="conn-externalUptimeKumaApiKey" autocomplete="new-password" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="Nech prázdné, pokud nechceš měnit">
                    <button type="button" class="btn toggle-secret" data-target="conn-externalUptimeKumaApiKey" aria-pressed="false">Ukázat</button>
                  </div>
                  <div class="secret-meta">
                    <span id="status-externalUptimeKumaApiKey"></span>
                    <label class="check-label"><input type="checkbox" id="clear-externalUptimeKumaApiKey"><span>Vymazat</span></label>
                  </div>
                </div>
                <div class="field">
                  <label for="conn-externalUptimeKumaUsername">Uživatelské jméno</label>
                  <input type="text" id="conn-externalUptimeKumaUsername" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false">
                </div>
                <div class="field">
                  <label for="conn-externalUptimeKumaPassword">Heslo</label>
                  <div class="secret-wrap">
                    <input type="password" id="conn-externalUptimeKumaPassword" autocomplete="new-password" placeholder="Nech prázdné, pokud nechceš měnit">
                    <button type="button" class="btn toggle-secret" data-target="conn-externalUptimeKumaPassword" aria-pressed="false">Ukázat</button>
                  </div>
                  <div class="secret-meta">
                    <span id="status-externalUptimeKumaPassword"></span>
                    <label class="check-label"><input type="checkbox" id="clear-externalUptimeKumaPassword"><span>Vymazat</span></label>
                  </div>
                </div>
                <div class="field">
                  <label for="conn-externalUptimeKumaToken">JWT token (volitelné)</label>
                  <div class="secret-wrap">
                    <input type="password" id="conn-externalUptimeKumaToken" autocomplete="new-password" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="Nech prázdné, pokud nechceš měnit">
                    <button type="button" class="btn toggle-secret" data-target="conn-externalUptimeKumaToken" aria-pressed="false">Ukázat</button>
                  </div>
                  <div class="secret-meta">
                    <span id="status-externalUptimeKumaToken"></span>
                    <label class="check-label"><input type="checkbox" id="clear-externalUptimeKumaToken"><span>Vymazat</span></label>
                  </div>
                </div>
                <div class="actions-bar">
                  <button type="button" class="btn" id="btn-test-external">Otestovat externí spojení</button>
                </div>
                <div id="test-result-external" class="test-result" hidden></div>
              </fieldset>
            </div>

            <div class="actions-bar">
              <button type="submit" class="btn btn-primary">Uložit připojení</button>
            </div>
          </form>
        </div>
      </section>

      <!-- TAB 4: Services Mapping -->
      <section id="panel-services" role="tabpanel" aria-labelledby="tab-services" hidden>
        <div class="panel-inner">
          <form id="form-services" class="section" aria-labelledby="heading-services">
            <div>
              <h2 id="heading-services">Ruční mapování domén na monitory (services.json)</h2>
              <p class="desc">Hodí se pro služby hlídané přes interní IP, Tailscale nebo Push monitor. Podporuje i wildcardy (např. <code>*.dev.domena.cz</code>).</p>
            </div>

            <datalist id="kuma-monitors-list"></datalist>

            <div tabindex="0" role="region" aria-label="Tabulka mapování služeb" class="table-wrapper table-services">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Doména / Wildcard</th>
                    <th scope="col">Název služby</th>
                    <th scope="col">Monitor ID</th>
                    <th scope="col">Název monitoru</th>
                    <th scope="col">Hostname monitoru</th>
                    <th scope="col">Popis</th>
                    <th scope="col">Odkaz na status stránku</th>
                    <th scope="col">Akce</th>
                  </tr>
                </thead>
                <tbody id="services-tbody"></tbody>
              </table>
            </div>

            <div class="actions-bar">
              <button type="button" class="btn" id="btn-add-service-row">Přidat řádek</button>
              <button type="submit" class="btn btn-primary">Uložit mapování</button>
            </div>
          </form>
        </div>
      </section>
    </main>

    <footer id="admin-footer"></footer>
  </div>

  <script id="initial-state" type="application/json">${stateJson}</script>
  <script>
    (() => {
      let state = JSON.parse(document.getElementById('initial-state').textContent || '{}');
      const localSelected = new Set();
      const externalSelected = new Set();

      const toastEl = document.getElementById('status-toast');
      let toastTimer = null;

      function showToast(msg, tone = 'info') {
        if (toastTimer) clearTimeout(toastTimer);
        toastEl.textContent = msg;
        toastEl.dataset.tone = tone;
        toastEl.hidden = false;
        if (tone === 'ok') {
          toastTimer = setTimeout(() => {
            toastEl.hidden = true;
          }, 6000);
        }
      }

      function el(tag, attrs = {}, children = []) {
        const node = document.createElement(tag);
        for (const [k, v] of Object.entries(attrs)) {
          if (v === undefined || v === null || v === false) continue;
          if (k === 'text') node.textContent = String(v);
          else if (k === 'className') node.className = String(v);
          else if (k === 'checked') node.checked = Boolean(v);
          else if (k === 'value') node.value = String(v);
          else node.setAttribute(k, v === true ? '' : String(v));
        }
        for (const child of children) {
          if (child === null || child === undefined || child === false) continue;
          node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
        }
        return node;
      }

      function formatMsHint(ms) {
        const num = Number(ms);
        if (!Number.isFinite(num) || num < 0) return '';
        if (num < 1000) return num + ' ms';
        const sec = num / 1000;
        if (sec < 60) return (Number.isInteger(sec) ? sec : sec.toFixed(1)) + ' s';
        const min = sec / 60;
        return (Number.isInteger(min) ? min : min.toFixed(1)) + ' min';
      }

      function pluralCs(count, one, few, many) {
        const abs = Math.abs(Number(count) || 0);
        if (abs === 1) return one;
        if (abs >= 2 && abs <= 4) return few;
        return many;
      }

      function formatTime(iso) {
        if (!iso) return '—';
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return iso;
        return d.toLocaleString('cs-CZ');
      }

      function getMonitorKey(mon) {
        return mon.id ? String(mon.id) : mon.name;
      }

      function deriveSelection(includeList, excludeList, monitors) {
        const inc = Array.isArray(includeList) ? includeList : [];
        const exc = Array.isArray(excludeList) ? excludeList : [];
        const mode = inc.length > 0 ? 'include' : exc.length > 0 ? 'exclude' : 'all';
        const source = mode === 'include' ? inc : mode === 'exclude' ? exc : [];
        const selected = new Set();
        const extra = [];
        for (const raw of source) {
          const token = String(raw || '').trim();
          if (!token) continue;
          const byId = monitors.find((m) => m.id && String(m.id).trim() === token);
          if (byId) {
            selected.add(getMonitorKey(byId));
            continue;
          }
          const norm = token.toLowerCase();
          const byName = monitors.filter((m) => m.name && m.name.trim().toLowerCase() === norm);
          if (byName.length > 0) {
            for (const m of byName) selected.add(getMonitorKey(m));
          } else {
            extra.push(token);
          }
        }
        return { mode, selected, extra };
      }

      function splitCsv(raw) {
        return String(raw || '').split(',').map((s) => s.trim()).filter(Boolean);
      }

      function getSelectedRadio(name) {
        const checked = document.querySelector('input[name="' + name + '"]:checked');
        return checked ? checked.value : 'all';
      }

      function setSelectedRadio(name, value) {
        const target = document.querySelector('input[name="' + name + '"][value="' + value + '"]');
        if (target) target.checked = true;
      }

      // Tabs logic (keyboard accessible)
      const tabButtons = Array.from(document.querySelectorAll('[role="tab"]'));
      const tabPanels = Array.from(document.querySelectorAll('[role="tabpanel"]'));

      function selectTab(btn, focus = false) {
        for (const b of tabButtons) {
          const active = b === btn;
          b.setAttribute('aria-selected', active ? 'true' : 'false');
          b.tabIndex = active ? 0 : -1;
        }
        for (const p of tabPanels) {
          p.hidden = p.id !== btn.dataset.panel;
        }
        if (focus) btn.focus();
      }

      tabButtons.forEach((btn, idx) => {
        btn.addEventListener('click', () => selectTab(btn));
        btn.addEventListener('keydown', (e) => {
          let nextIdx = idx;
          if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabButtons.length;
          else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabButtons.length) % tabButtons.length;
          else if (e.key === 'Home') nextIdx = 0;
          else if (e.key === 'End') nextIdx = tabButtons.length - 1;
          else return;
          e.preventDefault();
          selectTab(tabButtons[nextIdx], true);
        });
      });

      // Secret visibility toggles
      document.querySelectorAll('.toggle-secret').forEach((btn) => {
        btn.addEventListener('click', () => {
          const input = document.getElementById(btn.dataset.target);
          if (!input) return;
          const showing = input.type === 'text';
          input.type = showing ? 'password' : 'text';
          btn.setAttribute('aria-pressed', showing ? 'false' : 'true');
          btn.textContent = showing ? 'Ukázat' : 'Skrýt';
        });
      });

      function renderStatusCards() {
        const container = document.getElementById('status-cards');
        container.textContent = '';

        const mon = state.monitoring || {};
        const ai = state.autoIncident || {};
        const sync = state.incidentSync || {};
        const targets = Array.isArray(ai.targets) ? ai.targets : [];
        const localT = targets.find((t) => t.name === 'local');
        const extT = targets.find((t) => t.name === 'external');

        const makeCard = (label, pillStatus, pillText, valueText, metaText, errText) =>
          el('div', { className: 'card' }, [
            el('div', { className: 'card-label', text: label }),
            el('div', { className: 'card-value' }, [
              el('span', { className: 'pill', 'data-status': pillStatus, text: pillText }),
              el('span', { text: valueText }),
            ]),
            metaText ? el('div', { className: 'card-meta', text: metaText }) : null,
            errText ? el('div', { className: 'card-err', text: errText }) : null,
          ]);

        container.appendChild(
          makeCard(
            'Monitoring (/metrics)',
            mon.available ? 'OK' : mon.configured ? 'ERR' : 'UNKNOWN',
            mon.available ? 'OK' : mon.configured ? 'Chyba' : 'Vypnuto',
            (mon.monitorsCount ?? 0) + ' ' + pluralCs(mon.monitorsCount ?? 0, 'monitor', 'monitory', 'monitorů'),
            'Poslední kontrola: ' + formatTime(mon.lastSuccessAt),
            mon.lastError || mon.lastStatusPageError || null
          )
        );

        container.appendChild(
          makeCard(
            'Lokální UK incident',
            !ai.enabled ? 'UNKNOWN' : localT?.active ? 'DOWN' : 'UP',
            !ai.enabled ? 'Vypnuto' : localT?.active ? 'Aktivní incident' : 'Bez incidentu',
            localT?.title || (localT ? 'Stránka: ' + localT.slug : 'Nenastaveno'),
            'Ve výpadku: ' + (ai.downCount ?? 0) + ' · K nahlášení: ' + (ai.qualifiedCount ?? 0),
            ai.lastError && String(ai.lastError).includes('local:') ? ai.lastError : null
          )
        );

        container.appendChild(
          makeCard(
            'Externí UK incident',
            !ai.enabled || !extT ? 'UNKNOWN' : extT.active ? 'DOWN' : 'UP',
            !ai.enabled || !extT ? 'Vypnuto' : extT.active ? 'Aktivní incident' : 'Bez incidentu',
            extT?.title || (extT ? 'Stránka: ' + extT.slug : 'Nenastaveno'),
            extT && extT.incidentId !== null ? 'ID: ' + extT.incidentId : 'Bez aktivního incidentu',
            ai.lastError && String(ai.lastError).includes('external:') ? ai.lastError : null
          )
        );

        container.appendChild(
          makeCard(
            'Synchronizace ručních incidentů',
            !sync.enabled ? 'UNKNOWN' : sync.lastError ? 'ERR' : 'OK',
            !sync.enabled ? 'Vypnuto' : sync.lastError ? 'Chyba' : 'Aktivní',
            'Synchronizováno: ' + (sync.syncedCount ?? 0),
            'Poslední synchronizace: ' + formatTime(sync.lastSyncAt),
            sync.lastError || null
          )
        );

        document.getElementById('admin-footer').textContent =
          'Soubor nastavení: ' + (state.settingsPath || '—') +
          (state.hasSavedSettings ? ' (použito nastavení z WebGUI)' : ' (výchozí hodnoty z .env)') +
          ' · Poslední aktualizace: ' + formatTime(state.generatedAt);
      }

      function getFilteredMonitors() {
        const q = document.getElementById('monitor-search').value.trim().toLowerCase();
        const st = document.getElementById('monitor-status-filter').value;
        const monitors = Array.isArray(state.monitors) ? state.monitors : [];
        return monitors.filter((m) => {
          if (st && m.status !== st) return false;
          if (!q) return true;
          return [m.name, m.id, m.target, m.url, m.hostname, m.type, m.group].some((val) =>
            String(val || '').toLowerCase().includes(q)
          );
        });
      }

      function renderMonitorsTable() {
        const tbody = document.getElementById('monitors-tbody');
        tbody.textContent = '';

        const localMode = getSelectedRadio('localMode');
        const externalMode = getSelectedRadio('externalMode');
        const localDisabled = localMode === 'all';
        const externalDisabled = externalMode === 'inherit';

        const filtered = getFilteredMonitors();
        const total = (state.monitors || []).length;

        document.getElementById('monitors-summary').textContent =
          'Zobrazeno ' + filtered.length + ' z ' + total + ' monitorů.';

        if (filtered.length === 0) {
          tbody.appendChild(
            el('tr', {}, [
              el('td', {
                colSpan: 7,
                className: 'empty-row',
                text: total === 0
                  ? 'Zatím nejsou načteny žádné monitory z /metrics.'
                  : 'Žádný monitor neodpovídá filtru.',
              }),
            ])
          );
          return;
        }

        for (const mon of filtered) {
          const key = getMonitorKey(mon);
          const localCb = el('input', {
            type: 'checkbox',
            checked: localSelected.has(key),
            disabled: localDisabled,
            'aria-label': 'Lokální UK: ' + mon.name,
          });
          localCb.addEventListener('change', () => {
            if (localCb.checked) localSelected.add(key);
            else localSelected.delete(key);
          });

          const extCb = el('input', {
            type: 'checkbox',
            checked: externalSelected.has(key),
            disabled: externalDisabled,
            'aria-label': 'Externí UK: ' + mon.name,
          });
          extCb.addEventListener('change', () => {
            if (extCb.checked) externalSelected.add(key);
            else externalSelected.delete(key);
          });

          const sourceMeta = [];
          if (mon.type) {
            sourceMeta.push(el('span', { className: 'pill pill-subtle', text: mon.type }));
          }
          if (mon.group) {
            sourceMeta.push(el('span', { className: 'pill pill-subtle', 'data-status': 'MAINTENANCE', text: mon.group }));
          }
          const sourceChildren = [];
          if (sourceMeta.length > 0) {
            sourceChildren.push(el('div', { className: 'source-meta' }, sourceMeta));
          }
          sourceChildren.push(
            el('span', { className: 'target-text', text: mon.target || '—' })
          );

          tbody.appendChild(
            el('tr', {}, [
              el('th', { scope: 'row', text: mon.name }),
              el('td', { 'data-label': 'Zdroj / Cíl' }, [
                el('div', { className: 'source-cell' }, sourceChildren),
              ]),
              el('td', { 'data-label': 'ID', text: mon.id || '—' }),
              el('td', { 'data-label': 'Stav' }, [
                el('span', { className: 'pill', 'data-status': mon.status, text: mon.status }),
              ]),
              el('td', {
                'data-label': 'Odezva',
                text: typeof mon.responseTimeMs === 'number' ? mon.responseTimeMs + ' ms' : '—',
              }),
              el('td', { 'data-label': 'Lokální UK' }, [
                el('label', { className: 'check-label' }, [
                  localCb,
                  el('span', { text: localDisabled ? 'Vše' : localMode === 'include' ? 'Hlásit' : 'Ignorovat' }),
                ]),
              ]),
              el('td', { 'data-label': 'Externí UK' }, [
                el('label', { className: 'check-label' }, [
                  extCb,
                  el('span', { text: externalDisabled ? 'Podle lokální' : externalMode === 'include' ? 'Hlásit' : 'Ignorovat' }),
                ]),
              ]),
            ])
          );
        }

        // Update datalist for services tab
        const dl = document.getElementById('kuma-monitors-list');
        dl.textContent = '';
        for (const mon of state.monitors || []) {
          if (mon.name) dl.appendChild(el('option', { value: mon.name }));
        }
      }

      function populateForms() {
        const s = state.settings || {};
        const monitors = state.monitors || [];

        const loc = deriveSelection(s.autoIncidentIncludeMonitors, s.autoIncidentExcludeMonitors, monitors);
        setSelectedRadio('localMode', loc.mode);
        localSelected.clear();
        loc.selected.forEach((k) => localSelected.add(k));
        document.getElementById('local-extra-csv').value = loc.extra.join(', ');

        const extInc = s.externalAutoIncidentIncludeMonitors || [];
        const extExc = s.externalAutoIncidentExcludeMonitors || [];
        if (extInc.length === 0 && extExc.length === 0) {
          setSelectedRadio('externalMode', 'inherit');
          externalSelected.clear();
          document.getElementById('external-extra-csv').value = '';
        } else {
          const ext = deriveSelection(extInc, extExc, monitors);
          setSelectedRadio('externalMode', ext.mode === 'all' ? 'inherit' : ext.mode);
          externalSelected.clear();
          ext.selected.forEach((k) => externalSelected.add(k));
          document.getElementById('external-extra-csv').value = ext.extra.join(', ');
        }

        document.getElementById('cfg-autoIncidentEnabled').checked = Boolean(s.autoIncidentEnabled);
        document.getElementById('cfg-autoIncidentDelayMs').value = s.autoIncidentDelayMs ?? 300000;
        document.getElementById('cfg-autoIncidentResolveDelayMs').value = s.autoIncidentResolveDelayMs ?? 60000;
        document.getElementById('cfg-autoIncidentStyle').value = s.autoIncidentStyle || 'danger';
        document.getElementById('cfg-autoIncidentTitlePrefix').value = s.autoIncidentTitlePrefix || '';
        document.getElementById('cfg-autoIncidentAllowUnpinAllFallback').checked = Boolean(s.autoIncidentAllowUnpinAllFallback);
        document.getElementById('cfg-incidentSyncEnabled').checked = Boolean(s.incidentSyncEnabled);
        document.getElementById('cfg-autoReloadSeconds').value = s.autoReloadSeconds ?? 30;
        document.getElementById('cfg-statusPageUrl').value = s.statusPageUrl || '';
        document.getElementById('cfg-pollIntervalMs').value = s.pollIntervalMs ?? 15000;
        document.getElementById('cfg-uptimeKumaTimeoutMs').value = s.uptimeKumaTimeoutMs ?? 3000;
        document.getElementById('cfg-cacheStaleAfterMs').value = s.cacheStaleAfterMs ?? 120000;
        updateDelayHints();

        document.getElementById('conn-uptimeKumaUrl').value = s.uptimeKumaUrl || '';
        document.getElementById('conn-uptimeKumaStatusPageSlug').value = s.uptimeKumaStatusPageSlug || '';
        document.getElementById('conn-uptimeKumaUsername').value = s.uptimeKumaUsername || '';
        document.getElementById('conn-externalUptimeKumaUrl').value = s.externalUptimeKumaUrl || '';
        document.getElementById('conn-externalUptimeKumaStatusPageSlug').value = s.externalUptimeKumaStatusPageSlug || '';
        document.getElementById('conn-externalUptimeKumaUsername').value = s.externalUptimeKumaUsername || '';
        document.getElementById('conn-externalUptimeKumaTimeoutMs').value = s.externalUptimeKumaTimeoutMs ?? 8000;

        const secretKeys = [
          'uptimeKumaApiKey',
          'uptimeKumaPassword',
          'uptimeKumaToken',
          'externalUptimeKumaApiKey',
          'externalUptimeKumaPassword',
          'externalUptimeKumaToken',
        ];
        for (const key of secretKeys) {
          const cap = key.charAt(0).toUpperCase() + key.slice(1);
          const hasIt = Boolean(s['has' + cap]);
          const statusSpan = document.getElementById('status-' + key);
          if (statusSpan) statusSpan.textContent = hasIt ? 'Uloženo' : 'Nenastaveno';
          const inp = document.getElementById('conn-' + key);
          if (inp) inp.value = '';
          const clr = document.getElementById('clear-' + key);
          if (clr) clr.checked = false;
        }

        renderServicesRows(state.servicesHosts || {});
      }

      function updateDelayHints() {
        document.getElementById('hint-delay-ms').textContent =
          'Aktuálně: ' + formatMsHint(document.getElementById('cfg-autoIncidentDelayMs').value);
        document.getElementById('hint-resolve-ms').textContent =
          'Aktuálně: ' + formatMsHint(document.getElementById('cfg-autoIncidentResolveDelayMs').value);
      }

      document.getElementById('cfg-autoIncidentDelayMs').addEventListener('input', updateDelayHints);
      document.getElementById('cfg-autoIncidentResolveDelayMs').addEventListener('input', updateDelayHints);

      function addServiceRow(host = '', entry = {}) {
        const tbody = document.getElementById('services-tbody');
        const row = el('tr', {}, [
          el('td', { 'data-label': 'Host' }, [
            el('input', { type: 'text', className: 'svc-host', value: host, placeholder: 'plex.domena.cz', autocorrect: 'off', autocapitalize: 'none', spellcheck: 'false' }),
          ]),
          el('td', { 'data-label': 'Název' }, [
            el('input', { type: 'text', className: 'svc-displayName', value: entry.displayName || '', placeholder: 'Plex' }),
          ]),
          el('td', { 'data-label': 'Monitor ID' }, [
            el('input', { type: 'text', className: 'svc-monitorId', value: entry.monitorId ?? '', placeholder: '1' }),
          ]),
          el('td', { 'data-label': 'Monitor Name' }, [
            el('input', { type: 'text', className: 'svc-monitorName', value: entry.monitorName || '', list: 'kuma-monitors-list', placeholder: 'Jellyfin' }),
          ]),
          el('td', { 'data-label': 'Hostname' }, [
            el('input', { type: 'text', className: 'svc-monitorHostname', value: entry.monitorHostname || '', autocorrect: 'off', autocapitalize: 'none', spellcheck: 'false' }),
          ]),
          el('td', { 'data-label': 'Popis' }, [
            el('input', { type: 'text', className: 'svc-description', value: entry.description || '' }),
          ]),
          el('td', { 'data-label': 'Status URL' }, [
            el('input', { type: 'url', className: 'svc-statusPageUrl', value: entry.statusPageUrl || '', autocorrect: 'off', autocapitalize: 'none', spellcheck: 'false' }),
          ]),
          el('td', { 'data-label': 'Akce' }, [
            (() => {
              const delBtn = el('button', { type: 'button', className: 'btn btn-danger', text: 'Smazat' });
              delBtn.addEventListener('click', () => row.remove());
              return delBtn;
            })(),
          ]),
        ]);
        tbody.appendChild(row);
      }

      function renderServicesRows(hosts) {
        const tbody = document.getElementById('services-tbody');
        tbody.textContent = '';
        const entries = Object.entries(hosts || {});
        if (entries.length === 0) {
          addServiceRow('', {});
          return;
        }
        for (const [host, entry] of entries) {
          addServiceRow(host, entry);
        }
      }

      async function apiPost(url, payload) {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(payload || {}),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data?.error || 'Chyba serveru (HTTP ' + res.status + ')');
        }
        return data;
      }

      async function applyNewState(nextState, msg) {
        state = nextState;
        renderStatusCards();
        populateForms();
        renderMonitorsTable();
        if (msg) showToast(msg, 'ok');
      }

      document.querySelectorAll('input[name="localMode"], input[name="externalMode"]').forEach((r) => {
        r.addEventListener('change', renderMonitorsTable);
      });
      document.getElementById('monitor-search').addEventListener('input', renderMonitorsTable);
      document.getElementById('monitor-status-filter').addEventListener('change', renderMonitorsTable);

      document.getElementById('btn-check-ext-visible').addEventListener('click', () => {
        if (getSelectedRadio('externalMode') === 'inherit') {
          setSelectedRadio('externalMode', 'include');
        }
        for (const m of getFilteredMonitors()) {
          externalSelected.add(getMonitorKey(m));
        }
        renderMonitorsTable();
      });

      document.getElementById('btn-uncheck-ext-visible').addEventListener('click', () => {
        for (const m of getFilteredMonitors()) {
          externalSelected.delete(getMonitorKey(m));
        }
        renderMonitorsTable();
      });

      document.getElementById('btn-refresh').addEventListener('click', async () => {
        try {
          const next = await apiPost('/api/admin/refresh', {});
          await applyNewState(next, 'Stav monitorů obnoven.');
        } catch (err) {
          showToast('Chyba při obnově: ' + err.message, 'err');
        }
      });

      document.getElementById('form-monitors').addEventListener('submit', async (e) => {
        e.preventDefault();
        const localMode = getSelectedRadio('localMode');
        const localItems = [...localSelected, ...splitCsv(document.getElementById('local-extra-csv').value)];
        const externalMode = getSelectedRadio('externalMode');
        const extItems = [...externalSelected, ...splitCsv(document.getElementById('external-extra-csv').value)];

        const patch = {
          autoIncidentIncludeMonitors: localMode === 'include' ? localItems : [],
          autoIncidentExcludeMonitors: localMode === 'exclude' ? localItems : [],
          externalAutoIncidentIncludeMonitors: externalMode === 'include' ? extItems : [],
          externalAutoIncidentExcludeMonitors: externalMode === 'exclude' ? extItems : [],
        };

        try {
          const next = await apiPost('/api/admin/settings', patch);
          await applyNewState(next, 'Filtry monitorů uloženy a použity.');
        } catch (err) {
          showToast('Chyba při ukládání filtrů: ' + err.message, 'err');
        }
      });

      document.getElementById('form-incidents').addEventListener('submit', async (e) => {
        e.preventDefault();
        const patch = {
          autoIncidentEnabled: document.getElementById('cfg-autoIncidentEnabled').checked,
          autoIncidentDelayMs: Number(document.getElementById('cfg-autoIncidentDelayMs').value),
          autoIncidentResolveDelayMs: Number(document.getElementById('cfg-autoIncidentResolveDelayMs').value),
          autoIncidentStyle: document.getElementById('cfg-autoIncidentStyle').value,
          autoIncidentTitlePrefix: document.getElementById('cfg-autoIncidentTitlePrefix').value,
          autoIncidentAllowUnpinAllFallback: document.getElementById('cfg-autoIncidentAllowUnpinAllFallback').checked,
          incidentSyncEnabled: document.getElementById('cfg-incidentSyncEnabled').checked,
          autoReloadSeconds: Number(document.getElementById('cfg-autoReloadSeconds').value),
          statusPageUrl: document.getElementById('cfg-statusPageUrl').value,
          pollIntervalMs: Number(document.getElementById('cfg-pollIntervalMs').value),
          uptimeKumaTimeoutMs: Number(document.getElementById('cfg-uptimeKumaTimeoutMs').value),
          cacheStaleAfterMs: Number(document.getElementById('cfg-cacheStaleAfterMs').value),
        };
        try {
          const next = await apiPost('/api/admin/settings', patch);
          await applyNewState(next, 'Nastavení incidentů a chování uloženo.');
        } catch (err) {
          showToast('Chyba při ukládání nastavení: ' + err.message, 'err');
        }
      });

      document.getElementById('btn-reset-settings').addEventListener('click', async () => {
        if (!window.confirm('Opravdu chceš smazat settings.json a obnovit výchozí hodnoty z .env?')) {
          return;
        }
        try {
          const next = await apiPost('/api/admin/reset-settings', {});
          await applyNewState(next, 'Obnoveny výchozí hodnoty z .env.');
        } catch (err) {
          showToast('Chyba při obnově výchozích hodnot: ' + err.message, 'err');
        }
      });

      function gatherConnectionFields() {
        return {
          uptimeKumaUrl: document.getElementById('conn-uptimeKumaUrl').value,
          uptimeKumaStatusPageSlug: document.getElementById('conn-uptimeKumaStatusPageSlug').value,
          uptimeKumaUsername: document.getElementById('conn-uptimeKumaUsername').value,
          uptimeKumaApiKey: document.getElementById('conn-uptimeKumaApiKey').value,
          uptimeKumaPassword: document.getElementById('conn-uptimeKumaPassword').value,
          uptimeKumaToken: document.getElementById('conn-uptimeKumaToken').value,
          clearUptimeKumaApiKey: document.getElementById('clear-uptimeKumaApiKey').checked,
          clearUptimeKumaPassword: document.getElementById('clear-uptimeKumaPassword').checked,
          clearUptimeKumaToken: document.getElementById('clear-uptimeKumaToken').checked,
          externalUptimeKumaUrl: document.getElementById('conn-externalUptimeKumaUrl').value,
          externalUptimeKumaStatusPageSlug: document.getElementById('conn-externalUptimeKumaStatusPageSlug').value,
          externalUptimeKumaTimeoutMs: Number(document.getElementById('conn-externalUptimeKumaTimeoutMs').value),
          externalUptimeKumaUsername: document.getElementById('conn-externalUptimeKumaUsername').value,
          externalUptimeKumaApiKey: document.getElementById('conn-externalUptimeKumaApiKey').value,
          externalUptimeKumaPassword: document.getElementById('conn-externalUptimeKumaPassword').value,
          externalUptimeKumaToken: document.getElementById('conn-externalUptimeKumaToken').value,
          clearExternalUptimeKumaApiKey: document.getElementById('clear-externalUptimeKumaApiKey').checked,
          clearExternalUptimeKumaPassword: document.getElementById('clear-externalUptimeKumaPassword').checked,
          clearExternalUptimeKumaToken: document.getElementById('clear-externalUptimeKumaToken').checked,
        };
      }

      document.getElementById('form-connection').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const next = await apiPost('/api/admin/settings', gatherConnectionFields());
          await applyNewState(next, 'Nastavení připojení uloženo a použito.');
        } catch (err) {
          showToast('Chyba při ukládání připojení: ' + err.message, 'err');
        }
      });

      async function runConnectionTest(target) {
        const box = document.getElementById('test-result-' + target);
        box.hidden = false;
        box.removeAttribute('data-ok');
        box.textContent = 'Testuji spojení…';
        try {
          const res = await apiPost('/api/admin/test-connection', {
            target,
            overrides: gatherConnectionFields(),
          });
          box.dataset.ok = res.ok ? 'true' : 'false';
          box.textContent = '';
          box.appendChild(el('strong', { text: (res.ok ? 'OK' : 'CHYBA') + ' (' + res.latencyMs + ' ms)' }));
          if (res.error) box.appendChild(el('div', { text: res.error }));
          if (res.http?.metrics) {
            box.appendChild(el('div', { text: 'HTTP /metrics: ' + (res.http.metrics.ok ? 'OK (' + res.http.metrics.status + ')' : res.http.metrics.error) }));
          }
          if (res.http?.statusPage) {
            box.appendChild(el('div', { text: 'Status stránka: ' + (res.http.statusPage.ok ? 'OK (' + res.http.statusPage.status + ')' : res.http.statusPage.error) }));
          }
          if (res.socket) {
            box.appendChild(el('div', { text: 'Socket.IO: ' + (res.socket.ok ? 'Připojeno a přihlášeno' : res.socket.error) }));
          }
        } catch (err) {
          box.dataset.ok = 'false';
          box.textContent = 'Chyba testu: ' + err.message;
        }
      }

      document.getElementById('btn-test-local').addEventListener('click', () => runConnectionTest('local'));
      document.getElementById('btn-test-external').addEventListener('click', () => runConnectionTest('external'));

      document.getElementById('btn-add-service-row').addEventListener('click', () => addServiceRow('', {}));

      document.getElementById('form-services').addEventListener('submit', async (e) => {
        e.preventDefault();
        const hosts = {};
        document.querySelectorAll('#services-tbody tr').forEach((tr) => {
          const host = tr.querySelector('.svc-host')?.value?.trim();
          if (!host) return;
          const entry = {
            displayName: tr.querySelector('.svc-displayName')?.value?.trim() || '',
            monitorId: tr.querySelector('.svc-monitorId')?.value?.trim() || '',
            monitorName: tr.querySelector('.svc-monitorName')?.value?.trim() || '',
            monitorHostname: tr.querySelector('.svc-monitorHostname')?.value?.trim() || '',
            description: tr.querySelector('.svc-description')?.value?.trim() || '',
            statusPageUrl: tr.querySelector('.svc-statusPageUrl')?.value?.trim() || '',
          };
          hosts[host] = entry;
        });
        try {
          const next = await apiPost('/api/admin/services', { hosts });
          await applyNewState(next, 'Mapování služeb uloženo (' + Object.keys(next.servicesHosts || {}).length + ' záznamů).');
        } catch (err) {
          showToast('Chyba při ukládání mapování: ' + err.message, 'err');
        }
      });

      // Initial render
      renderStatusCards();
      populateForms();
      renderMonitorsTable();
    })();
  </script>
</body>
</html>`;
}
