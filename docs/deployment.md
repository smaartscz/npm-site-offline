# Průvodce nasazením

Tento návod pokrývá produkční nasazení služby `npm-site-offline` pomocí Docker Compose a její napojení na **Uptime Kuma** a **Nginx Proxy Manager (NPM)**.

## Předpoklady

- Běžící **Nginx Proxy Manager** (v Dockeru) s namountovaným adresářem `/data` (typicky `./data/nginx/custom/`).
- Běžící **Uptime Kuma** dostupný z interní Docker sítě (standardně port `3001`).
- **Docker** a **Docker Compose** (plugin `docker compose`).
- Společná Docker síť, ve které spolu mohou komunikovat NPM, Uptime Kuma a `npm-error-page`.

## 1. Příprava Uptime Kuma (API klíč)

1. Přihlas se do webového rozhraní Uptime Kuma.
2. Otevři **Nastavení → API klíče → Přidat API klíč**.
3. Pojmenuj klíč (např. `npm-error-page`) a ulož jej.
4. Ověř, že endpoint `/metrics` vrací Prometheus data (při použití API klíče zůstává uživatelské jméno v HTTP Basic Auth prázdné — dvojtečka před klíčem je povinná):

```bash
curl -u ":TVUJ_API_KLIC" http://UPTIME_KUMA_HOST:3001/metrics | head -n 20
```

Očekávaný výstup obsahuje řádky typu `monitor_status{monitor_id="1",...}`.

### Pokud máš v Uptime Kuma vypnutou autentizaci (bez API klíče)
Když jsou v Uptime Kuma zakázané API klíče kvůli vypnuté autentizaci, `/metrics` nevyžaduje přihlášení:
- Nech `UPTIME_KUMA_API_KEY`, `UPTIME_KUMA_USERNAME` i `UPTIME_KUMA_PASSWORD` prázdné (klient nepošle hlavičku `Authorization`).
- Dostupnost ověř bez `-u`:
  ```bash
  curl http://UPTIME_KUMA_HOST:3001/metrics | head -n 20
  ```

> **Bezpečnostní poznámka:** Bez autentizace nikdy nevystavuj Uptime Kuma ani jeho `/metrics` veřejně do internetu bez ochrany (např. VPN, interní síť nebo SSO před proxy).

### Poznámka k TLS / self-signed certifikátům
- Nejjednodušší a nejrychlejší je používat v rámci Docker sítě interní HTTP adresu (`http://uptime-kuma:3001`).
- Pokud musíš na Uptime Kuma přistupovat přes `https://` se self-signed certifikátem, namountuj vlastní CA certifikát do kontejneru (read-only) a nastav proměnnou prostředí `NODE_EXTRA_CA_CERTS=/certs/ca.crt`.

## 2. Sdílená Docker síť

Zjisti název sítě, ke které je připojen Nginx Proxy Manager (a případně i Uptime Kuma):

```bash
docker network ls
```

Pokud sdílená síť ještě neexistuje, vytvoř ji a připoj existující kontejnery:

```bash
docker network create npm_default
docker network connect npm_default <nazev-npm-kontejneru>
docker network connect npm_default <nazev-uptime-kuma-kontejneru>
```

> Pokud NPM a Uptime Kuma běží ve **dvou oddělených Docker sítích** (např. `npm_default` a `uptime_kuma_default`), nemusíš existující kontejnery přepojovat — stačí připojit samotný kontejner `npm-error-page` do **obou** sítí současně (viz příklad níže). Pokud se sítě jmenují jinak, uprav sekci `networks` v [docker-compose.yml](../docker-compose.yml).

### Příklad integrace do existujícího Docker Compose stacku / Portaineru
Pokud službu nasazuješ jako samostatný stack v **Portaineru** nebo ji přidáváš do existujícího `compose.yml`, nejprve na serveru sestav lokální image:

```bash
docker build -t smaartscz/npm-error-page:latest .
```

Zjisti také přesný název kontejneru Uptime Kuma a jeho síť:

```bash
docker ps --format "table {{.Names}}\t{{.Networks}}" | grep -i kuma
```

Poté můžeš v Portaineru (nebo v jiném Compose souboru) použít následující kompletní a validní YAML — **včetně horní sekce `networks:`** s `external: true` a inline `environment:` (bez relativních `./` cest, které v Portaineru nefungují):

```yaml
services:
  npm-error-page:
    image: smaartscz/npm-error-page:latest
    container_name: npm-error-page
    restart: unless-stopped
    environment:
      PORT: 8080
      HOST: 0.0.0.0
      # Nahraď přesným názvem kontejneru Uptime Kuma (např. uptime-kuma nebo uptime_kuma)
      UPTIME_KUMA_URL: http://uptime-kuma:3001
      # Nech prázdné, pokud má Uptime Kuma vypnutou autentizaci
      UPTIME_KUMA_API_KEY: ""
      # Volitelný slug veřejné status stránky (/status/<slug>) pro heartbeat bar, uptime % a incidenty
      UPTIME_KUMA_STATUS_PAGE_SLUG: ""
      POLL_INTERVAL_MS: 15000
      UPTIME_KUMA_TIMEOUT_MS: 3000
      CACHE_STALE_AFTER_MS: 120000
      AUTO_RELOAD_SECONDS: 30
      ENABLE_PREVIEW_ENDPOINT: "false"
      ENABLE_STATUS_API: "true"
      LOG_LEVEL: info
    # V Portaineru použij pro volitelné ruční mapování vždy absolutní cestu:
    # volumes:
    #   - /absolutni/cesta/k/npm-site-offline/config/services.json:/app/config/services.json:ro
    read_only: true
    security_opt:
      - no-new-privileges:true
    mem_limit: 128m
    pids_limit: 64
    networks:
      - npm_default
      # Pokud Uptime Kuma běží v oddělené síti, nech ji připojenou i sem:
      - uptime_kuma_default

networks:
  npm_default:
    external: true
  # Pokud NPM i Uptime Kuma sdílí jen jednu síť, tuto síť odstraň z obou míst:
  uptime_kuma_default:
    external: true
```

> **Pozor na chybu `refers to undefined network`:** Každá síť uvedená pod `services.<sluzba>.networks` musí být zároveň deklarovaná v horní (root) sekci `networks:` s `external: true`.

## 3. Konfigurace `.env` a `config/services.json`

V kořeni projektu zkopíruj vzorové soubory:

```bash
cp .env.example .env
cp config/services.example.json config/services.json
```

V `.env` nastav minimálně:

```dotenv
UPTIME_KUMA_URL=http://uptime-kuma:3001
UPTIME_KUMA_API_KEY=TVUJ_API_KLIC
```

Kompletní přehled všech proměnných a formátu `services.json` najdeš v [docs/configuration.md](configuration.md).

### Práva k mountovaným souborům a SELinux
Kontejner běží pod neprivilegovaným uživatelem `node` (**UID `1000`**) s `read_only: true`:

- Ujisti se, že `config/services.json` je čitelný pro UID `1000`:
  ```bash
  chmod 644 config/services.json
  ```
- Na systémech se **SELinuxem** (Fedora, RHEL, Rocky, AlmaLinux) přidej k volume příznak `:ro,z` (nebo `:ro,Z`, pokud soubor nesdílí jiný kontejner):
  ```yaml
  volumes:
    - ./config/services.json:/app/config/services.json:ro,z
  ```

## 4. Spuštění služby `npm-error-page`

1. Pokud používáš ruční mapování `config/services.json`, odkomentuj příslušný řádek bind mountu v [docker-compose.yml](../docker-compose.yml).
2. Sestav image a spusť kontejner (výchozí tag je `smaartscz/npm-error-page:latest`, lze změnit přes `IMAGE_NAME` a `IMAGE_TAG` v `.env`):
   ```bash
   docker compose up -d --build
   docker compose ps
   ```
   Případně můžeš image sestavit i samostatně bez Compose:
   ```bash
   docker build -t smaartscz/npm-error-page:latest .
   ```
3. Ověř stav healthchecku a načtení monitorů z Uptime Kuma:
   ```bash
   docker exec npm-error-page node -e "fetch('http://127.0.0.1:8080/healthz').then(r=>r.text()).then(console.log)"
   ```
   V poli `monitoring.available` by mělo být `true` a v `monitoring.monitorsCount` nenulový počet monitorů.

## 5. Napojení na Nginx Proxy Manager

Soubory z [nginx/custom/](../nginx/custom/) je potřeba zkopírovat (nebo namountovat) do datového adresáře NPM, který je uvnitř kontejneru NPM na cestě `/data/nginx/custom/`. Všechny soubory musí být čitelné procesem Nginxu.

Vyber jednu z následujících variant:

### Varianta A — Globálně pro všechny Proxy Hosty (doporučeno)
Zkopíruj tyto dva soubory do `/data/nginx/custom/`:
- [nginx/custom/server_proxy.conf](../nginx/custom/server_proxy.conf) → `/data/nginx/custom/server_proxy.conf`
- [nginx/custom/fallback-error.html](../nginx/custom/fallback-error.html) → `/data/nginx/custom/fallback-error.html`

NPM automaticky vkládá `/data/nginx/custom/server_proxy.conf` do každého `server { ... }` bloku Proxy Hostů.

> **Pozor:** Pokud některý Proxy Host v NPM nebyl dlouho uložen, nebo chceš mít jistotu, že NPM znovu vygeneroval konfigurace s `server_proxy.conf`, zkontroluj existenci souboru a otestuj Nginx. U nových i uložených hostů se soubor načítá automaticky.

### Varianta B — Pouze pro vybrané Proxy Hosty (per-host)
Pokud nechceš měnit chování všech Proxy Hostů (např. kvůli specifickým API endpointům), zkopíruj do `/data/nginx/custom/`:
- [nginx/custom/error_page_snippet.conf](../nginx/custom/error_page_snippet.conf) → `/data/nginx/custom/error_page_snippet.conf`
- [nginx/custom/fallback-error.html](../nginx/custom/fallback-error.html) → `/data/nginx/custom/fallback-error.html`

Poté v UI NPM otevři konkrétní Proxy Host → záložka **Advanced** → pole **Custom Nginx Configuration** a vlož:

```nginx
include /data/nginx/custom/error_page_snippet.conf;
```

### Validace a reload Nginxu
Po každé úpravě souborů v `/data/nginx/custom/` vždy nejprve ověř syntaxi:

```bash
docker exec <nazev-npm-kontejneru> nginx -t
docker exec <nazev-npm-kontejneru> nginx -s reload
```

Pokud máš službu `npm-error-page` pojmenovanou jinak (nebo běží na jiném portu), uprav řádek `set $npm_error_upstream "http://npm-error-page:8080";` v příslušném `.conf` souboru.

## 6. Produkční edge cases a provozní poznámky

### Cloudflare a jiné externí CDN před NPM
- **Origin chyby `502` / `503` / `504`:** Pokud NPM vrací tuto vlastní chybovou stránku s HTTP kódem `502`/`504`, Cloudflare ve výchozím nastavení může tělo odpovědi nahradit vlastní Cloudflare stránkou. Pokud chceš zobrazovat tuto stránku, ověř možnosti svého plánu (Custom Errors) nebo proxy režim (DNS only vs Proxied).
- **Cloudflare chyby `521` / `522` / `524`:** Tyto stavy vznikají na straně Cloudflare (např. když je nedostupný samotný NPM nebo vyprší spojení mezi Cloudflare a originem). K těmto chybám se požadavek do NPM vůbec nedostane.

### WebSockety a API požadavky
- Když backend neodpovídá, WebSocket handshake typicky skončí chybou `502`. WebSocket klienti si se zobrazeným HTML neporadí a standardně se pokusí o automatický reconnect — to je očekávané chování.
- U REST API klientů odesílajících hlavičku `Accept: application/json` (bez `text/html`) vrátí `npm-error-page` automaticky strukturovaný JSON místo HTML. Pokud konkrétní API vyžaduje vlastní schéma chybových odpovědí, použij Variantou B (per-host snippet) a API host vynech.

### Aplikace s vlastní `503` maintenance stránkou
- Direktiva `proxy_intercept_errors on;` způsobí, že NPM zachytí **všechny** `503` odpovědi vrácené backendem — tedy i úmyslnou maintenance stránku aplikace (např. Nextcloud) nebo HTTP `503` z rate-limiteru.
- Pokud chceš `503` propouštět přímo z backendu, odstraň řádek `error_page 503 /__npm_error/503;` a zúž regex na `location ~ ^/__npm_error/(502|504)$` v konfiguračním souboru NPM.

### Další kroky
Po nasazení pokračuj podle [docs/testing-and-troubleshooting.md](testing-and-troubleshooting.md) a ověř skutečné chování pro kódy `502`, `503`, `504` i nouzový statický fallback.

## 7. Automatická správa incidentů (volitelné)

Služba umí po delším výpadku monitoru (`AUTO_INCIDENT_DELAY_MS`, výchozí 5 min) automaticky vytvářet, průběžně aktualizovat a po zotavení (`AUTO_INCIDENT_RESOLVE_DELAY_MS`, výchozí 1 min) cíleně odepínat incidenty přímo v Uptime Kuma přes **Socket.IO v4**.

1. Nastav `UPTIME_KUMA_STATUS_PAGE_SLUG` (slug status stránky bez prefixu `/status/`).
2. Nastav `AUTO_INCIDENT_ENABLED=true`.
3. Zvol odpovídající autentizaci podle konfigurace Uptime Kuma:
   - **Vypnutá autentizace (`disableAuth = true`)** — nevyžaduje žádné přihlašovací údaje (klient čeká na `autoLogin` nebo `session`).
   - **API klíč (UK v2)** — `UPTIME_KUMA_API_KEY` (posílá se jako `Authorization: Basic` při Socket.IO handshake).
   - **JWT token** — `UPTIME_KUMA_TOKEN` (udalost `loginByToken`).
   - **Uživatelské jméno a heslo** — `UPTIME_KUMA_USERNAME` a `UPTIME_KUMA_PASSWORD` (událost `login`).
4. Volitelně nastav `EXTERNAL_UPTIME_KUMA_*` pro synchronizaci stejného incidentu i na druhou (externí) instanci Uptime Kuma.
   - Chceš-li na externí status stránku hlásit jen vybrané klíčové/veřejné služby a interní/testovací nechat pouze lokálně, nastav `EXTERNAL_AUTO_INCIDENT_INCLUDE_MONITORS` (např. `Jellyfin,Home Assistant,Node-RED,Headscale`) nebo `EXTERNAL_AUTO_INCIDENT_EXCLUDE_MONITORS`. Oba cíle si pak udržují vlastní nezávislý incident.
5. Pokud chceš z lokální Uptime Kuma na externí **jednosměrně zrcadlit i ručně vytvořené incidenty** (vytvoření, úpravy i cílené vyřešení přes `editIncident` + `resolveIncident`), nastav zároveň `INCIDENT_SYNC_ENABLED=true`. Incidenty automaticky vytvořené touto službou se v synchronizaci automaticky přeskočí, aby nevznikaly duplicity.

> **Ochrana ručních incidentů:** Výchozí ukončení incidentu nejprve zapíše poznámku přes `editIncident(..., { pin: false })` a následně zavolá nativní Uptime Kuma v2 `resolveIncident` (označí incident jako **Resolved**: `active = false`, `pin = false`). U staršího UK v2 bez `resolveIncident` se automaticky ponechá výsledek z `editIncident`, takže ručně vytvořené incidenty správce vždy zůstávají připnuté. Proměnnou `AUTO_INCIDENT_ALLOW_UNPIN_ALL_FALLBACK=true` zapínej pouze u staršího Uptime Kuma v1, které `editIncident` ani `resolveIncident` nepodporuje.

## 8. Vestavěné WebGUI (`/admin`) — správa bez úprav `.env`

Pokud nechceš měnit filtry monitorů, prodlevy, připojení k Uptime Kuma nebo mapování `services.json` přes `.env`, můžeš zapnout offline dark-mode WebGUI:

```dotenv
ENABLE_ADMIN_UI=true
DATA_DIR=/app/data
```

- **Persistentní uložení:** `docker-compose.yml` připojuje pojmenovaný volume `npm_error_page_data:/app/data`, takže změny uložené přes `/admin` (`settings.json`) přežijí restart i přestavění kontejneru při zachování `read_only: true` pro zbytek kontejneru.
- **Okamžité projevení:** po uložení se nastavení (`kumaClient`, `autoIncidentManager`, `incidentSyncManager` i `servicesMap`) aplikují za běhu bez restartu.
- **Bezpečnostní upozornění:** WebGUI záměrně nemá vestavěné přihlašování. Neotevírej `/admin` veřejně do internetu — přistupuj k němu pouze přes LAN, Tailscale/WireGuard nebo ho za proxy chraň přes NPM Access List / SSO.
