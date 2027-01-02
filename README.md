# Dynamická error stránka pro Nginx Proxy Manager napojená na Uptime Kuma

Lehká služba v Node.js (s jedinou runtime závislostí `socket.io-client` pro volitelnou automatickou správu incidentů v Uptime Kuma), která poskytuje moderní, plně offline dark-mode chybovou stránku pro HTTP chyby **`502` / `503` / `504`** v **Nginx Proxy Manageru (NPM)**.

- **Zachovává původní URL i HTTP status kód** (`502`, `503`, `504`) bez vnějšího `302` redirectu.
- **Dynamicky rozpozná službu** podle příchozího hostname (`$http_host` / `X-Forwarded-Host`).
- **Čte stav z Uptime Kuma server-side** přes `/metrics` (s API klíčem i bez autentizace) do paměťové cache s krátkým timeoutem — a při nastavení `UPTIME_KUMA_STATUS_PAGE_SLUG` zobrazuje i **Uptime Kuma heartbeat bar**, **uptime % za 24 h**, **`Cert Exp.`** a **aktuální incident / údržbu**.
- **Volitelně automaticky spravuje a synchronizuje incidenty** přímo v Uptime Kuma v1 i v2 (včetně jednosměrného zrcadlení ručních incidentů na volitelnou externí instanci) přes krátkodobé Socket.IO spojení s debounce pro pád i zotavení a cíleným odepnutím přes `editIncident`.
- **Volitelné vestavěné WebGUI (`/admin`)** (`ENABLE_ADMIN_UI=true`) pro živou správu filtrů monitorů (odděleně pro lokální a externí UK), prodlev, připojení, test spojení i mapování `services.json` bez úprav `.env` (persistentní `/app/data/settings.json`).
- **Rozlišuje typ výpadku**: jiná zpráva pro `DOWN` (služba opravdu neběží) a jiná pro `UP` (chyba na proxy/síti), `MAINTENANCE`, `PENDING`, `UNMONITORED` či nedostupný monitoring.
- **Podporuje obsahovou negociaci**: prohlížečům vrací HTML, API klientům (`Accept: application/json`) strukturovaný JSON.

## Ukázky vzhledu

### HTTP 502 · Služba nedostupná (`DOWN`) s aktivním incidentem
![Chybová stránka HTTP 502 pro Nextcloud se stavem DOWN, kartou aktivního incidentu Kernel panic, 91.2% uptime pilulkou a heartbeat barem](docs/images/error-down-incident.png)

### HTTP 504 · Služba běží, chyba na proxy (`UP`) a varování na TLS certifikát
![Chybová stránka HTTP 504 pro Grafanu se stavem UP (chyba na proxy), 100% uptime pilulkou, varováním Cert Exp. 9 dní a zeleným heartbeat barem](docs/images/error-proxy-up.png)

### HTTP 503 · Plánovaná údržba (`MAINTENANCE`) s aktivní kartou údržby
![Chybová stránka HTTP 503 pro Plex Media Server se stavem MAINTENANCE, kartou aktivní údržby, 99.6% uptime pilulkou a heartbeat barem](docs/images/error-maintenance.png)

## Dokumentace

Online verze dokumentace běží na GitHub Pages: **https://smaartscz.github.io/npm-site-offline/**

Podrobná technická a provozní dokumentace je rozdělena do následujících příruček:

- **[Architektura řešení](docs/architecture.md)** — mapa komponent, Mermaid sekvenční diagramy (běžný tok, výpadek Uptime Kuma, statický fallback), principy Nginx konfigurace, priorita párování monitorů, matice stavů a bezpečnost.
- **[Průvodce nasazením](docs/deployment.md)** — předpoklady, API klíč Uptime Kuma, sdílená Docker síť, spuštění přes Docker Compose (včetně práv a SELinuxu), globální i per-host konfigurace NPM a produkční edge cases (Cloudflare, WebSockety, úmyslné `503`).
- **[Konfigurace](docs/configuration.md)** — kompletní přehled všech 15 proměnných prostředí (`.env`), schéma a příklady `config/services.json` (wildcardy, hot-reload, `SIGHUP`) a úpravy vzhledu/textů.
- **[Reference HTTP API](docs/api-reference.md)** — detailní popis endpointů `/error/:code`, `/api/status`, `/healthz` a `/preview/:code`, hlaviček, content negotiation a ukázky odpovědí.
- **[Testování a troubleshooting](docs/testing-and-troubleshooting.md)** — lokální testy (`npm test`, `npm run demo`), testování `502`/`503`/`504` a nouzového fallbacku v reálném NPM, kontrolní seznam `curl -i` a tabulka častých problémů.

## Architektura

```mermaid
flowchart LR
    Client["Prohlížeč / API klient"] -->|"https://sluzba.domena.cz"| NPM["Nginx Proxy Manager"]
    NPM -->|"proxy_pass"| Backend["Backend služba"]
    Backend -.->|"502 / 503 / 504"| NPM
    NPM -->|"interní subrequest /__npm_error/502"| Service["npm-error-page (:8080)"]
    Service -->|"čte z cache O(1)"| Cache[("In-memory cache")]
    Service -.->|"při výpadku služby"| Fallback["fallback-error.html"]
    Poller["Background poller (15 s, timeout 3 s)"] -->|"GET /metrics · Basic Auth :API_KEY"| Kuma["Uptime Kuma"]
    Poller -->|"atomicky aktualizuje"| Cache
```

> **Proč `npm-error-page` vrací HTTP `200`, ale klient dostane `502`/`503`/`504`?**
> V Nginxu `error_page 502 /__npm_error/502;` (bez `=200`) **zachová původní stavový kód `502`** a tělo odpovědi převezme ze subrequestu. Zároveň tak může fungovat `recursive_error_pages on;` — pokud by samotná služba `npm-error-page` spadla (vrátila 502/503/504), Nginx automaticky sáhne po statickém `fallback-error.html`.

## Struktura projektu

```text
.
├── .env.example                       # Vzor konfigurace prostředí
├── Dockerfile                         # Produkční obraz (node:22-alpine, non-root, healthcheck)
├── docker-compose.yml                 # Spuštění služby ve sdílené síti s NPM a Uptime Kuma
├── package.json                       # ESM projekt (runtime závislost socket.io-client)
├── config/
│   └── services.example.json          # Vzor ručního mapování (host -> název / monitor)
├── docs/                              # Webová dokumentace (GitHub Pages / MkDocs Material)
│   ├── index.md
│   ├── architecture.md
│   ├── deployment.md
│   ├── configuration.md
│   ├── api-reference.md
│   ├── testing-and-troubleshooting.md
│   └── images/                        # Screenshoty do README a dokumentace
├── mkdocs.yml                         # Konfigurace MkDocs Material pro GitHub Pages
├── nginx/
│   └── custom/
│       ├── server_proxy.conf          # Globální konfigurace pro NPM (/data/nginx/custom/server_proxy.conf)
│       ├── error_page_snippet.conf    # Volitelný snippet jen pro vybrané Proxy Hosty
│       └── fallback-error.html        # Statická nouzová stránka (když spadne i npm-error-page)
├── src/
│   ├── index.js                       # Vstupní bod, reload mapování (mtime / SIGHUP), graceful shutdown
│   ├── config.js                      # Načtení .env, validace konfigurace, parser services.json
│   ├── metrics-parser.js              # Parser Prometheus formátu z Uptime Kuma /metrics
│   ├── kuma-client.js                 # Periodický poller s timeoutem a in-memory cache
│   ├── kuma-socket.js                 # Krátkodobý Socket.IO klient pro správu incidentů v UK v1/v2
│   ├── auto-incident.js               # Stavový automat pro automatické vytváření/aktualizaci/odepínání incidentů
│   ├── incident-sync.js               # Jednosměrná synchronizace ručních incidentů (lokální UK -> externí UK)
│   ├── settings-store.js              # Atomické úložiště nastavení (DATA_DIR/settings.json) a validace
│   ├── admin-controller.js            # API controller pro WebGUI (/api/admin/*) a test spojení
│   ├── admin-ui.js                    # Offline dark-mode WebGUI (/admin)
│   ├── matcher.js                     # Normalizace hostu, ruční i automatické párování monitorů
│   ├── renderer.js                    # Dark-mode HTML šablona (WCAG, bez CDN) + JSON render
│   └── server.js                      # HTTP server (/error/:code, /api/status, /healthz, /preview/:code)
├── scripts/
│   └── demo-local.js                  # Lokální demo se simulovaným Uptime Kuma i NPM proxy
└── test/
    ├── admin-ui.test.js
    ├── auto-incident.test.js
    ├── config.test.js
    ├── docs-and-configs.test.js
    ├── incident-sync.test.js
    ├── integration.test.js
    ├── kuma-socket.test.js
    ├── matcher.test.js
    ├── metrics-parser.test.js
    ├── renderer.test.js
    └── settings-store.test.js
```

## Nasazení krok za krokem

### 1. Získání API klíče z Uptime Kuma
1. V Uptime Kuma otevři **Nastavení → API klíče → Přidat API klíč**.
2. Klíč zkopíruj a vlož do `UPTIME_KUMA_API_KEY` v souboru `.env`.
3. Ověř, že `/metrics` vrací Prometheus data (pokud používáš API klíč, jméno v Basic Auth zůstává prázdné):

```bash
curl -u ":TVUJ_API_KLIC" http://IP_NEBO_HOST:3001/metrics | head -n 20
```

### 2. Konfigurace `.env` a volitelného `config/services.json`
```bash
cp .env.example .env
# Uprav UPTIME_KUMA_URL a UPTIME_KUMA_API_KEY v .env
```

Pokud máš monitory, které hlídají interní IP adresu nebo TCP port (takže jejich URL neodpovídá veřejné doméně), vytvoř ruční mapování:

```bash
cp config/services.example.json config/services.json
```

V `config/services.json` můžeš mapovat přesný host i wildcard (`*.dev.domena.cz`):
- `displayName` — přívětivý název zobrazený uživateli
- `monitorId` — nejpřesnější vazba na monitor v Uptime Kuma
- `monitorName` — vazba podle názvu monitoru (case-insensitive)
- `monitorHostname` — vazba podle pole hostname monitoru
- `description` — doplňkový popis služby
- `statusPageUrl` — odkaz na veřejnou status stránku pro danou službu

Změny v `services.json` se načítají automaticky každých 30 sekund (nebo okamžitě na signál `SIGHUP`), bez nutnosti restartovat kontejner.

### 3. Spuštění služby přes Docker Compose
1. Zjisti název Docker sítě, ve které běží NPM i Uptime Kuma:
   ```bash
   docker network ls
   ```
   Pokud se síť jmenuje jinak než `npm_default`, uprav ji v `docker-compose.yml`.
2. Pokud používáš `config/services.json`, odkomentuj jeho bind mount v `docker-compose.yml`.
3. Spusť kontejner (image se lokálně sestaví pod názvem `smaartscz/npm-error-page:latest`, měnitelné přes `IMAGE_NAME` a `IMAGE_TAG` v `.env`):
   ```bash
   docker compose up -d --build
   docker compose ps
   ```
4. Ověř healthcheck uvnitř kontejneru:
   ```bash
   docker exec npm-error-page node -e "fetch('http://127.0.0.1:8080/healthz').then(r=>r.text()).then(console.log)"
   ```

### 4. Napojení na Nginx Proxy Manager

Máš dvě možnosti:

#### Varianta A — Globálně pro všechny Proxy Hosty (doporučeno)
Zkopíruj soubory z `nginx/custom/` do data volume Nginx Proxy Manageru (obvykle `./data/nginx/custom/`):
- `nginx/custom/server_proxy.conf` → `/data/nginx/custom/server_proxy.conf`
- `nginx/custom/fallback-error.html` → `/data/nginx/custom/fallback-error.html`

Poté otestuj konfiguraci a reloaduj Nginx:
```bash
docker exec <nazev-npm-kontejneru> nginx -t
docker exec <nazev-npm-kontejneru> nginx -s reload
```

> NPM automaticky includuje `/data/nginx/custom/server_proxy.conf` uvnitř každého Proxy Host `server { ... }` bloku (při změnách nebo uložení hostu v UI).

#### Varianta B — Jen pro vybrané Proxy Hosty
Zkopíruj do `/data/nginx/custom/`:
- `nginx/custom/error_page_snippet.conf`
- `nginx/custom/fallback-error.html`

A v UI NPM otevři konkrétní Proxy Host → **Advanced → Custom Nginx Configuration** a vlož:
```nginx
include /data/nginx/custom/error_page_snippet.conf;
```

## Klíčová místa pro přizpůsobení

| Co chceš změnit | Kde | Poznámka |
|---|---|---|
| Adresa a autentizace Uptime Kuma | `.env` (`UPTIME_KUMA_URL`, `UPTIME_KUMA_API_KEY`) | Alternativně `UPTIME_KUMA_USERNAME` / `UPTIME_KUMA_PASSWORD` |
| Interval obnovy a timeout cache | `.env` (`POLL_INTERVAL_MS`, `UPTIME_KUMA_TIMEOUT_MS`, `CACHE_STALE_AFTER_MS`) | Výchozí: obnova `15 s`, timeout `3 s`, stale po `120 s` |
| Ruční názvy a mapování na monitory | `config/services.json` | Podporuje `monitorId`, `monitorName`, `monitorHostname` i wildcard `*.domena.cz` |
| Interval automatického obnovení stránky | `.env` (`AUTO_RELOAD_SECONDS`) | `0` automatický reload vypne |
| Globální odkaz na status stránku | `.env` (`STATUS_PAGE_URL`) | Bezpečně povolené pouze `http:`/`https:` |
| Název upstream kontejneru v NPM | `nginx/custom/*.conf` (`$npm_error_upstream`) | Výchozí `http://npm-error-page:8080` |
| Docker síť mezi NPM, Kuma a error službou | `docker-compose.yml` (`networks.npm_default`) | Všechny tři kontejnery musí být v jedné síti |
| Barvy, texty a vzhled stránky | `src/renderer.js` (`:root`, `STATE_META`) | Vše inline, bez externích CDN |

## Jak řešení otestovat

### A. Lokálně bez Dockeru (automatické testy)
Vyžaduje Node.js 20+:
```bash
npm test
```

### B. Lokální interaktivní demo
Spustí simulovaný Uptime Kuma, skutečnou službu `npm-error-page` a lokální simulaci NPM proxy na `http://127.0.0.1:8088`:
```bash
npm run demo
```
Otevři `http://127.0.0.1:8088/` v prohlížeči a vyzkoušej jednotlivé stavy (`DOWN`, `UP` → chyba proxy, `MAINTENANCE`, `PENDING`, `UNMONITORED`, JSON odpověď). Každý scénář vrací skutečný HTTP kód `502`/`503`/`504`.

### C. Testování v reálném Nginx Proxy Manageru

1. **Test `502 Bad Gateway`:**
   - Zastav cílový backend kontejner (`docker stop <sluzba>`) **nebo** v NPM vytvoř testovací Proxy Host směřující na neexistující interní port (např. `127.0.0.1:59999`).
2. **Test `504 Gateway Timeout`:**
   - Na testovacím upstreamu simuluj odpověď delší než `proxy_read_timeout` (např. v Advanced configu hostu dočasně `proxy_read_timeout 1s;` proti endpointu, který čeká 3 sekundy).
3. **Test `503 Service Unavailable`:**
   - Dočasně vrať z testovacího backendu status `503` (např. `node -e "require('http').createServer((_,r)=>{r.writeHead(503);r.end('down')}).listen(5555)"`).
4. **Ověření HTTP kódu a hlaviček přes `curl -i`:**
   ```bash
   curl -i https://test.domena.cz/neco
   ```
   Očekávej:
   - první řádek je `HTTP/2 502` (resp. `503` / `504`) — **ne** `200` ani `302`,
   - žádná hlavička `Location:`,
   - `Cache-Control: no-store, no-cache, must-revalidate`,
   - `X-Robots-Tag: noindex, nofollow`.
5. **Ověření JSON odpovědi pro API klienty:**
   ```bash
   curl -i -H "Accept: application/json" https://test.domena.cz/api/test
   ```
6. **Ověření nouzového fallbacku:**
   - Zastav kontejner `npm-error-page` (`docker compose stop npm-error-page`) a znovu načti nedostupný host — měl by se zobrazit statický `fallback-error.html` se zachovaným kódem `502`/`503`/`504`.

## Provozní nástrahy a doporučení

- **Cloudflare / externí CDN před NPM:**
  - Když origin (NPM) vrátí vlastní HTML s kódem `502`/`503`/`504`, Cloudflare ve výchozím režimu může pro `502`/`504` zobrazit vlastní Cloudflare chybovou stránku. Pro zobrazení této stránky na některých plánech zkontroluj nastavení Cloudflare Custom Errors / Proxy status. Naopak chyby `521` (Web server is down) a `522` (Connection timed out) vznikají ještě před NPM a NPM je vůbec nevidí.
- **WebSockety a API požadavky:**
  - Chybová stránka podporuje content negotiation: pokud klient pošle `Accept: application/json` (bez `text/html`), dostane JSON místo HTML. Pro API-only Proxy Hosty, které vždy vyžadují vlastní formát chyb, raději použij variantu per-host (`error_page_snippet.conf`).
  - WebSocket handshake při pádu backendu obvykle selže s `502` — klient se automaticky pokusí reconnectovat podle své logiky; prohlížečová stránka tím není ovlivněna.
- **Aplikace s vlastní `503` maintenance stránkou:**
  - Při zapnutém `proxy_intercept_errors on;` zachytí NPM i úmyslné `503` odpovědi z aplikace (např. maintenance mode Nextcloudu nebo API rate-limit). Pokud to u konkrétního hostu nechceš, odeber `503` z řádku `error_page 503 ...` (nebo přidej výjimku v custom configu).
- **Práva k mountovaným souborům:**
  - Kontejner běží jako neprivilegovaný uživatel `node` (UID `1000`) s `read_only: true`. Soubor `config/services.json` musí být čitelný pro UID `1000` (typicky `chmod 644 config/services.json`). Na systémech se SELinuxem (Fedora/RHEL) přidej k volume příznak `:ro,z`.
  - Soubory v `/data/nginx/custom/` musí být čitelné pro proces Nginxu uvnitř NPM kontejneru.
- **Docker DNS (`resolver 127.0.0.11`):**
  - Proměnná `$npm_error_upstream` spolu s `resolver 127.0.0.11 valid=30s ipv6=off;` zaručuje, že se Nginx úspěšně spustí i ve chvíli, kdy kontejner `npm-error-page` zrovna neběží nebo se mu při restartu změní IP adresa.
- **Vlastní / self-signed TLS certifikát na Uptime Kuma:**
  - Pokud je `UPTIME_KUMA_URL` na `https://` se self-signed certifikátem, doporučujeme použít buď interní HTTP v rámci Docker sítě (`http://uptime-kuma:3001`), nebo namountovat vlastní CA certifikát a předat proměnnou prostředí `NODE_EXTRA_CA_CERTS=/certs/ca.crt`.
- **Náhledový endpoint v produkci:**
  - Proměnná `ENABLE_PREVIEW_ENDPOINT` je ve výchozím nastavení `false`, aby nebylo možné libovolně zkoušet náhledy přes `/preview/:code?host=...`. Pro produkci ji nech vypnutou.
