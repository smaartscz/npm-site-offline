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

> Pokud se tvoje síť jmenuje jinak než `npm_default`, uprav sekci `networks` v [docker-compose.yml](../docker-compose.yml).

### Příklad integrace do existujícího Docker Compose stacku
Pokud provozuješ NPM a Uptime Kuma v jednom `compose.yml` (nebo v Portaineru), můžeš nejprve sestavit image lokálně pod názvem `smaartscz/npm-error-page:latest`:

```bash
docker build -t smaartscz/npm-error-page:latest .
```

A následně ho v existujícím `compose.yml` použít přímo přes `image:` (bez `build:`):

```yaml
services:
  npm-error-page:
    image: smaartscz/npm-error-page:latest
    container_name: npm-error-page
    restart: unless-stopped
    env_file:
      - ./npm-site-offline/.env
    volumes:
      - ./npm-site-offline/config/services.json:/app/config/services.json:ro
    read_only: true
    security_opt:
      - no-new-privileges:true
    networks:
      - npm_default
```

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
