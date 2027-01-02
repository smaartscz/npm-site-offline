# Testování a řešení problémů (Troubleshooting)

Tento dokument popisuje, jak ověřit chování služby lokálně i v reálném Nginx Proxy Manageru a jak rychle vyřešit nejčastější potíže.

## 1. Lokální ověření (bez Dockeru)

Vyžaduje Node.js 20+.

### Automatické testy
```bash
npm test
```

Testovací sada v [test/](../test/) pokrývá:
- [metrics-parser.test.js](../test/metrics-parser.test.js) — parsování Prometheus metrik, escapované znaky, zástupné `"null"` hodnoty, zápornou odezvu, TLS certifikát i monitory bez `monitor_id`.
- [matcher.test.js](../test/matcher.test.js) — normalizaci hostname (port, IPv6, uppercase, nebezpečné znaky), `humanizeHostname`, wildcard priority, ruční i automatické párování a rozlišení `UNMONITORED` vs `MONITORING_UNAVAILABLE`.
- [renderer.test.js](../test/renderer.test.js) — HTML šablonu, XSS escapování, sanitizaci `statusPageUrl`, dark-mode a přístupnostní značky i JSON výstup.
- [integration.test.js](../test/integration.test.js) — reálný mock Uptime Kuma + skutečný HTTP server včetně `X-Preserve-Status: 1`, JSON negociace, timeoutu, zachování cache při výpadku Uptime Kuma a napojení `autoIncidentManager` na `/healthz`.
- [auto-incident.test.js](../test/auto-incident.test.js) — stavový automat automatických incidentů (`delayMs`, `PENDING`/`MAINTENANCE`/`UP`, aktualizace in-place, `resolveDelayMs`, `include`/`exclude`, více cílů s oddělenými ID a retry, serializace souběžných `evaluate`).
- [incident-sync.test.js](../test/incident-sync.test.js) — jednosměrná synchronizace ručních incidentů (vytvoření, update na místě, cílené odepnutí, vyloučení auto-incident ID, párování při startu pro UK v1/v2, retry a serializace).
- [kuma-socket.test.js](../test/kuma-socket.test.js) — Socket.IO klient (`websocket` transport, `extraHeaders` pro API klíč, `autoLogin`/`session`/`loginRequired`/`loginByToken`/`login`, fallback timeout, disconnect handling, `testConnection`, `postIncident` validace a ochrana proti `unpinIncident` bez explicitního povolení).
- [settings-store.test.js](../test/settings-store.test.js) — atomické ukládání a reset `settings.json`, validace a whitelist polí, zachování/mazání tajných hodnot, slučování s `.env` a `services.json`, redakce pro Admin API.
- [admin-ui.test.js](../test/admin-ui.test.js) — vypnuté `/admin` při `ENABLE_ADMIN_UI=false`, HTML WebGUI bez inline `onclick`, redakce tajných hodnot v `/api/admin/state`, živý reload filtrů i mapování služeb, test spojení a reset na `.env`.
- [config.test.js](../test/config.test.js) — `loadConfig` (výchozí hodnoty, meze, booleany, `LOG_LEVEL`, `AUTO_INCIDENT_*`, `INCIDENT_SYNC_ENABLED`, `EXTERNAL_UPTIME_KUMA_*`, `UPTIME_KUMA_TOKEN`), `loadDotEnv`, `parseCsvList` a bezpečné načítání `loadServicesMap`.
- [docs-and-configs.test.js](../test/docs-and-configs.test.js) — validaci `config/services.example.json`, všech relativních Markdown odkazů a syntaxe Mermaid bloků v `README.md` a `docs/*.md`.

### Automatický smoke test dema
```bash
npm run test:smoke
```

Spustí [scripts/smoke-demo.js](../scripts/smoke-demo.js), které dočasně nastartuje `scripts/demo-local.js` na portu `18088`, ověří skutečné HTTP kódy (`502` / `503` / `504`), obsah odpovědí i `Cache-Control: no-store` a proces poté čistě ukončí.

### Interaktivní lokální demo
```bash
npm run demo
```

Skript [scripts/demo-local.js](../scripts/demo-local.js) spustí simulovaný Uptime Kuma `/metrics`, skutečnou službu `npm-error-page` a lokální simulaci NPM proxy na `http://127.0.0.1:8088/` (port lze změnit přes `DEMO_PORT`).

Dostupné testovací scénáře (každý vrací skutečný HTTP status kód bez redirectu):
- `/nextcloud` → HTTP `502` (`DOWN`)
- `/grafana` → HTTP `504` (`UP` → chyba proxy, certifikát 9 dní)
- `/plex` → HTTP `503` (`MAINTENANCE`, ruční mapování na TCP monitor)
- `/wiki` → HTTP `502` (`PENDING`)
- `/neznama` → HTTP `502` (`UNMONITORED`, fallback název `Home Assistant`)
- `/json` → HTTP `502` (JSON odpověď při `Accept: application/json`)

## 2. Testování v reálném Nginx Proxy Manageru

### Test `502 Bad Gateway`
1. Zastav cílový backend kontejner (`docker stop <sluzba>`) **nebo** v NPM založ testovací Proxy Host mířící na neexistující port (např. `127.0.0.1:59999`).
2. Otevři adresu v prohlížeči a zkontroluj ji přes `curl -i`:
   ```bash
   curl -i https://test.domena.cz/neco
   ```

### Test `503 Service Unavailable`
Spusť krátkodobý testovací server vracející `503` a nasměruj na něj testovací Proxy Host v NPM:

```bash
node -e "require('node:http').createServer((_, r) => { r.writeHead(503); r.end('down'); }).listen(5555, '0.0.0.0')"
```

### Test `504 Gateway Timeout`
Vytvoř pomalý backend (např. čeká 3 sekundy) a u testovacího Proxy Hostu v NPM dočasně nastav v **Advanced**:

```nginx
proxy_read_timeout 1s;
```

### Test JSON negociace
```bash
curl -i -H "Accept: application/json" https://test.domena.cz/api/test
```

### Test nouzového statického fallbacku
1. Zastav kontejner služby:
   ```bash
   docker compose stop npm-error-page
   ```
2. Načti nedostupný host — měl by se zobrazit obsah [fallback-error.html](../nginx/custom/fallback-error.html) se zachovaným kódem `502` / `503` / `504`.
3. Poté službu znovu spusť: `docker compose start npm-error-page`.

### Kontrolní seznam očekávané odpovědi
- První řádek odpovědi je `HTTP/2 502` (resp. `503` / `504`) — **nikdy** `200` ani `302`.
- Hlavička `Location:` **chybí**.
- Přítomná hlavička `Cache-Control: no-store, no-cache, must-revalidate`.
- Přítomná hlavička `X-Robots-Tag: noindex, nofollow`.
- V prohlížeči zůstává původní URL.

## 3. Časté problémy a řešení

| Příznak | Pravděpodobná příčina | Řešení |
| --- | --- | --- |
| Nginx hlásí `host not found in upstream` při startu nebo `nginx -t` | Chybí `resolver 127.0.0.11` nebo `proxy_pass` nepoužívá proměnnou `$npm_error_upstream`. | Použij přesnou konfiguraci z [server_proxy.conf](../nginx/custom/server_proxy.conf) s `resolver 127.0.0.11 valid=30s ipv6=off;` a `set $npm_error_upstream ...;`. |
| Místo dynamické stránky se stále zobrazuje výchozí bílá stránka Nginx `502 Bad Gateway` | Soubor není v `/data/nginx/custom/server_proxy.conf`, chybí `proxy_intercept_errors on;`, nebo host nebyl znovu načten. | Zkontroluj cestu a práva souboru v NPM kontejneru, spusť `nginx -t && nginx -s reload` a případně v NPM UI u daného hostu klikni na **Save**. |
| Vrací se statický `fallback-error.html` místo dynamické stránky | NPM nedosáhne na `http://npm-error-page:8080` (jiná Docker síť, jiný název kontejneru nebo kontejner neběží). | Ověř `docker ps`, že oba kontejnery jsou ve stejné síti (`docker network inspect <sit>`), a případně uprav `$npm_error_upstream` v `.conf`. |
| V logu `npm-error-page` se objevuje `HTTP 401 Unauthorized` | Špatný `UPTIME_KUMA_API_KEY` nebo neplatné jméno/heslo. | Vygeneruj nový klíč v Uptime Kuma (**Nastavení → API klíče**) a otestuj `curl -u ":KLIC" http://HOST:3001/metrics`. |
| Služba existuje v Uptime Kuma, ale stránka zobrazuje `Není v monitoringu` (`UNMONITORED`) | URL monitoru v Uptime Kuma má jiný hostname (např. interní IP nebo TCP port). | Přidej záznam do `config/services.json` s `monitorId`, `monitorName` nebo `monitorHostname` (viz [docs/configuration.md](configuration.md)). |
| Zobrazuje se žlutý banner „Zobrazená data z Uptime Kuma nemusí být aktuální“ | Od posledního úspěšného scrape uplynulo více než `CACHE_STALE_AFTER_MS`. | Zkontroluj dostupnost `UPTIME_KUMA_URL`, timeout (`UPTIME_KUMA_TIMEOUT_MS`) a logy kontejneru (`docker logs npm-error-page`). |
| V logu se objevuje `EACCES` při čtení `config/services.json` | Soubor není čitelný pro UID `1000` (`node`) nebo blokuje SELinux. | Nastav `chmod 644 config/services.json` a na SELinux hostech přidej k volume příznak `:ro,z`. |
| Za Cloudflare se zobrazuje chybová stránka Cloudflare místo této stránky | Cloudflare přepisuje tělo origin odpovědí `502`/`504`, nebo jde o chybu `521`/`522`/`524` ještě před NPM. | Viz poznámka ke Cloudflare v [docs/deployment.md](deployment.md#cloudflare-a-jiné-externí-cdn-před-npm). |
| `POST` požadavek na nedostupný backend způsobí `405` nebo zdržení | V custom konfiguraci chybí `proxy_method GET;`, `proxy_pass_request_body off;` nebo `proxy_set_header Content-Length "";`. | Zkopíruj kompletní blok `location ~ ^/__npm_error/(502|503|504)$` z [server_proxy.conf](../nginx/custom/server_proxy.conf). |
| Stránka zobrazuje `HTTP 200` místo `502` | V NPM direktivě `error_page` je omylem `=200` (např. `error_page 502 =200 /__npm_error/502;`), nebo jde o `/preview/:code`. | Odeber `=200` z `error_page` a pro testování přes NPM nepoužívej `/preview/:code`. |
| V prohlížeči se stránka nenačítá s aktuálním stavem po opravě backendu | Cache prohlížeče (starý redirect nebo lokální cache) nebo vypnutý reload. | Ověř přes `curl -i`, že odpověď obsahuje `Cache-Control: no-store`, a stiskni `Zkusit znovu` / tvrdé obnovení (`Ctrl+Shift+R`). |

## 4. Automatické CI testy před každým merge

Repozitář obsahuje GitHub Actions workflow [.github/workflows/ci.yml](../.github/workflows/ci.yml), které se automaticky spouští při každém `pull_request` i `push` na větev `main`:

- **`Tests (Node 20)` a `Tests (Node 22)`** — spustí `npm test` (unit, integrační, konfigurační a dokumentační testy) a `npm run test:smoke` (smoke test všech scénářů dema).
- **`Docker & Nginx E2E`** — zvaliduje `docker compose config --quiet`, sestaví image `smaartscz/npm-error-page:ci` a spustí [scripts/ci-nginx-e2e.sh](../scripts/ci-nginx-e2e.sh):
  - ověří běh v `--read-only` režimu pod non-root UID `1000` a odpověď `/healthz`,
  - ověří `nginx -t` pro [server_proxy.conf](../nginx/custom/server_proxy.conf) i [error_page_snippet.conf](../nginx/custom/error_page_snippet.conf),
  - provede reálné požadavky `GET`, `POST` i `Accept: application/json` proti nedostupnému upstreamu a zkontroluje zachování HTTP `502`, absenci `Location:` a přítomnost `Cache-Control: no-store`,
  - zastaví `npm-error-page` a ověří nouzový fallback na [fallback-error.html](../nginx/custom/fallback-error.html).
- **`CI`** — souhrnný job závislý na všech předchozích; projde pouze tehdy, když uspějí všechny ostatní joby.

### Jak vynutit spuštění testů před merge na GitHubu
Aby GitHub automaticky **zablokoval tlačítko Merge** při selhání testů:

1. Otevři na GitHubu **Settings → Branches** (nebo **Settings → Rules → Rulesets**).
2. Přidej pravidlo pro větev `main` a zapni **Require status checks to pass before merging**.
3. Vyhledej a vyber status check **`CI`**.
4. Doporučeno: zapni také **Require a pull request before merging** a ulož pravidlo.
