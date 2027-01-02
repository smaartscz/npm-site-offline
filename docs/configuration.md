# Konfigurace

Tato příručka dokumentuje všechny proměnné prostředí (`.env`), formát ručního mapování `config/services.json` i způsoby přizpůsobení vzhledu a textů chybové stránky.

## Proměnné prostředí (`.env`)

Služba načítá `.env` soubor při startu pomocí vestavěného parseru v [src/config.js](../src/config.js). Již nastavené proměnné v `process.env` (např. z `docker-compose.yml`) mají vždy přednost před hodnotami v `.env`.

| Proměnná | Výchozí hodnota | Rozsah / typ | Popis a doporučení |
| --- | --- | --- | --- |
| `IMAGE_NAME` | `smaartscz/npm-error-page` | řetězec *(Docker Compose)* | Název lokálně sestavovaného Docker image v `docker-compose.yml`. Nečte ji samotná Node.js aplikace. |
| `IMAGE_TAG` | `latest` | řetězec *(Docker Compose)* | Tag lokálně sestavovaného Docker image v `docker-compose.yml`. |
| `PORT` | `8080` | celé číslo `1`–`65535` | TCP port, na kterém naslouchá HTTP server uvnitř kontejneru. |
| `HOST` | `0.0.0.0` | řetězec | Síťové rozhraní pro naslouchání. Pro lokální běh lze použít `127.0.0.1`. |
| `UPTIME_KUMA_URL` | `""` *(v `.env.example`: `http://uptime-kuma:3001`)* | URL | Základní adresa Uptime Kuma bez koncového lomítka (k adrese se automaticky přidá `/metrics`). Když je prázdná, služba běží bez monitoringu ve stavu `MONITORING_UNAVAILABLE`. |
| `UPTIME_KUMA_API_KEY` | `""` | řetězec | **Doporučeno.** API klíč z Uptime Kuma (**Nastavení → API klíče**). Posílá se přes HTTP Basic Auth jako `:<UPTIME_KUMA_API_KEY>`. |
| `UPTIME_KUMA_USERNAME` | `""` | řetězec | Volitelný fallback pro HTTP Basic Auth (použije se jen pokud není nastaven `UPTIME_KUMA_API_KEY`). |
| `UPTIME_KUMA_PASSWORD` | `""` | řetězec | Heslo k `UPTIME_KUMA_USERNAME`. |
| `UPTIME_KUMA_TOKEN` | `""` | řetězec | Volitelný JWT token pro Socket.IO přihlášení (`loginByToken`) při automatické správě incidentů. |
| `UPTIME_KUMA_STATUS_PAGE_SLUG` | `""` | řetězec (slug) | Volitelný slug veřejné status stránky v Uptime Kuma (např. `default` nebo `/status/default`). Zapne načítání skutečné historie heartbeatů (45 vzorků), uptime % za 24 h a aktuálního incidentu / údržby z `/api/status-page/<slug>` a `/api/status-page/heartbeat/<slug>`. |
| `AUTO_INCIDENT_ENABLED` | `false` | boolean (`true`/`false`/`1`/`0`) | Zapne automatické vytváření, aktualizaci a odepínání incidentů v Uptime Kuma přes Socket.IO. Vyžaduje `UPTIME_KUMA_STATUS_PAGE_SLUG`. |
| `AUTO_INCIDENT_DELAY_MS` | `300000` | celé číslo `>= 5000` (ms) | Jak dlouho musí být monitor nepřetržitě ve stavu `DOWN` (příp. přejít přes `PENDING`), než se vytvoří nebo rozšíří incident. Výchozí `300000` = 5 minut. |
| `AUTO_INCIDENT_RESOLVE_DELAY_MS` | `60000` | celé číslo `>= 0` (ms) | Jak dlouho po návratu všech dotčených monitorů do `UP`/`MAINTENANCE` služba počká před vyřešením a odepnutím incidentu. Výchozí `60000` = 1 minuta. |
| `AUTO_INCIDENT_STYLE` | `danger` | `danger` \| `warning` \| `info` \| `primary` \| `light` \| `dark` | Vizuální styl automaticky vytvářených incidentů. Neplatná hodnota spadne na `danger`. |
| `AUTO_INCIDENT_TITLE_PREFIX` | `""` | řetězec | Volitelný prefix titulku incidentu (např. `[Auto]`). |
| `AUTO_INCIDENT_INCLUDE_MONITORS` | `""` | CSV seznam | Volitelný whitelist monitorů (ID nebo přesný název bez ohledu na velikost písmen). Prázdná hodnota sleduje všechny monitory. |
| `AUTO_INCIDENT_EXCLUDE_MONITORS` | `""` | CSV seznam | Volitelný blacklist monitorů (ID nebo přesný název bez ohledu na velikost písmen), např. pro ignorování testovacích monitorů. |
| `AUTO_INCIDENT_ALLOW_UNPIN_ALL_FALLBACK` | `false` | boolean (`true`/`false`/`1`/`0`) | **Pozor:** Povoluje fallback na `unpinIncident`, pokud `editIncident` není podporováno (staré UK v1). `unpinIncident` odepne **všechny** připnuté incidenty na stránce včetně ručních — nech `false`, pokud nepoužíváš staré UK v1. |
| `INCIDENT_SYNC_ENABLED` | `false` | boolean (`true`/`false`/`1`/`0`) | Zapne jednosměrnou synchronizaci aktivních ručních incidentů z lokální status stránky (`UPTIME_KUMA_STATUS_PAGE_SLUG`) na externí Uptime Kuma (`EXTERNAL_UPTIME_KUMA_*`). Incidenty vytvořené přes `AUTO_INCIDENT_ENABLED` jsou automaticky vynechány (nevznikají duplicity). |
| `EXTERNAL_UPTIME_KUMA_URL` | `""` | URL | Volitelná adresa druhé (externí) instance Uptime Kuma pro synchronizaci stejného incidentu. |
| `EXTERNAL_UPTIME_KUMA_STATUS_PAGE_SLUG` | *(hodnota `UPTIME_KUMA_STATUS_PAGE_SLUG`)* | řetězec (slug) | Slug status stránky na externí instanci Uptime Kuma. Když je prázdný a je nastaven `EXTERNAL_UPTIME_KUMA_URL`, použije se `UPTIME_KUMA_STATUS_PAGE_SLUG`. |
| `EXTERNAL_UPTIME_KUMA_API_KEY` | `""` | řetězec | Volitelný API klíč pro externí Uptime Kuma (posílá se v `Authorization: Basic base64(":" + apiKey)` při Socket.IO handshake). |
| `EXTERNAL_UPTIME_KUMA_USERNAME` | `""` | řetězec | Uživatelské jméno pro externí Uptime Kuma (`login`). |
| `EXTERNAL_UPTIME_KUMA_PASSWORD` | `""` | řetězec | Heslo k `EXTERNAL_UPTIME_KUMA_USERNAME`. |
| `EXTERNAL_UPTIME_KUMA_TOKEN` | `""` | řetězec | JWT token pro externí Uptime Kuma (`loginByToken`). |
| `EXTERNAL_UPTIME_KUMA_TIMEOUT_MS` | `8000` | celé číslo `1000`–`60000` (ms) | Timeout Socket.IO operací pro externí instanci Uptime Kuma. |
| `EXTERNAL_AUTO_INCIDENT_INCLUDE_MONITORS` | `""` | CSV seznam | Oddělený whitelist monitorů pro externí UK (ID nebo přesný název bez ohledu na velikost písmen). Pokud jsou obě proměnné `EXTERNAL_AUTO_INCIDENT_*` prázdné, externí cíl zdědí `AUTO_INCIDENT_INCLUDE_MONITORS` / `AUTO_INCIDENT_EXCLUDE_MONITORS`. |
| `EXTERNAL_AUTO_INCIDENT_EXCLUDE_MONITORS` | `""` | CSV seznam | Oddělený blacklist monitorů pro externí UK (ID nebo přesný název bez ohledu na velikost písmen). Při nastavení alespoň jedné z proměnných `EXTERNAL_AUTO_INCIDENT_*` externí cíl použije vlastní nezávislý filtr. |
| `POLL_INTERVAL_MS` | `15000` | celé číslo `>= 1000` (ms) | Interval obnovy cache z Uptime Kuma `/metrics`. |
| `UPTIME_KUMA_TIMEOUT_MS` | `3000` | celé číslo `200`–`60000` (ms) | Maximální doba čekání na odpověď z `/metrics`. Při překročení se pokus přeruší a zůstane předchozí cache. |
| `CACHE_STALE_AFTER_MS` | `120000` | celé číslo `>= 1000` (ms) | Po jaké době od posledního úspěšného načtení (`lastSuccessAt`) se data označí jako zastaralá (`isStale: true`) a v HTML se zobrazí varovný banner. |
| `SERVICES_MAP_PATH` | `<cwd>/config/services.json` *(v Dockeru `/app/config/services.json`)* | cesta k souboru | Cesta k JSON souboru s ručním mapováním domén. Pokud soubor neexistuje, služba tiše použije prázdnou mapu `{ hosts: {} }`. |
| `AUTO_RELOAD_SECONDS` | `30` | celé číslo `0`–`3600` (s) | Výchozí odpočet automatického obnovení stránky v prohlížeči. Nastavení `0` funkci zcela vypne. |
| `STATUS_PAGE_URL` | `""` | URL (`http:` / `https:`) | Volitelný globální odkaz na veřejnou status stránku Uptime Kuma (zobrazí se jako tlačítko `Status stránka`). Lze přepsat pro konkrétní host v `services.json`. |
| `ENABLE_PREVIEW_ENDPOINT` | `false` | boolean (`true`/`false`/`1`/`0`) | Povolí endpoint `GET /preview/:code?host=...` pro pohodlné testování v prohlížeči. **V produkci doporučeno `false`.** |
| `ENABLE_STATUS_API` | `true` | boolean (`true`/`false`/`1`/`0`) | Povolí JSON endpoint `GET /api/status`. Pokud nechceš vystavovat stav monitorů, nastav `false`. |
| `ENABLE_ADMIN_UI` | `false` | boolean (`true`/`false`/`1`/`0`) | Povolí vestavěné WebGUI pro správu nastavení a monitorů na `/admin` a `/api/admin/*`. **Bez vestavěného hesla** — vystavovat výhradně v LAN, přes Tailscale nebo za NPM Access Listem. |
| `DATA_DIR` | `<cwd>/data` *(v Dockeru `/app/data`)* | cesta k adresáři | Persistentní adresář, kam WebGUI atomicky ukládá `settings.json` (přežije restart a zachová `read_only: true` pro zbytek kontejneru). |
| `SETTINGS_PATH` | `<DATA_DIR>/settings.json` | cesta k souboru | Volitelný přepis přesné cesty k souboru nastavení ukládaného přes WebGUI. |
| `LOG_LEVEL` | `info` | `debug` \| `info` \| `warn` \| `error` | Úroveň logování na stdout/stderr. Neplatná hodnota spadne na `info`. |

> **Poznámka k parsování `.env`:** Parser v [src/config.js](../src/config.js) podporuje uvozovky `"..."` i `'...'`, komentáře `#` na začátku řádku i inline komentáře ` # poznámka`, a volitelný prefix `export `.

## Ruční mapování služeb (`config/services.json`)

Automatické párování podle hostname funguje spolehlivě pro HTTP/HTTPS monitory s veřejnou URL. Ruční mapování použij, když:

- monitor v Uptime Kuma hlídá **interní IP adresu** nebo **TCP port** (např. `192.168.1.50:32400`),
- chceš zobrazit hezčí název služby nebo doplňkový popis (`description`),
- chceš sdružit více subdomén pod jeden monitor pomocí wildcardu (např. `*.dev.domena.cz`),
- chceš konkrétní službě přiřadit jinou `statusPageUrl`.

### Schéma objektu

Soubor musí být validní JSON objekt s klíčem `hosts`. Klíče uvnitř `hosts` jsou case-insensitive hostname nebo wildcard vzory (`*.domena.tld`).

| Pole položky | Typ | Popis |
| --- | --- | --- |
| `displayName` | string | Uživatelsky přívětivý název služby (přepíše název monitoru i `humanizeHostname`). |
| `monitorId` | string \| number | Priorita 1 pro ruční vazbu. Přesné ID monitoru z Uptime Kuma. |
| `monitorName` | string | Priorita 2 pro ruční vazbu. Název monitoru (case-insensitive). |
| `monitorHostname` | string | Priorita 3 pro ruční vazbu. Hodnota `monitor_hostname` nebo `urlHostname` monitoru. |
| `description` | string | Volitelný doplňkový popis zobrazený pod vysvětlením chyby. |
| `statusPageUrl` | string | Volitelný odkaz (`http:` nebo `https:`) na status stránku pro tuto službu; přepisuje globální `STATUS_PAGE_URL`. |

### Příklad `config/services.json`

Vzorový soubor najdeš v [config/services.example.json](../config/services.example.json):

```json
{
  "hosts": {
    "plex.domena.cz": {
      "displayName": "Plex Media Server",
      "monitorName": "Plex (TCP 32400)",
      "description": "Multimediální server v domácí síti.",
      "statusPageUrl": "https://status.domena.cz/status/main"
    },
    "grafana.domena.cz": {
      "displayName": "Grafana",
      "monitorId": "2",
      "description": "Metriky a dashboardy infrastruktury."
    },
    "*.dev.domena.cz": {
      "displayName": "Vývojové prostředí",
      "monitorHostname": "dev-host.internal",
      "description": "Testovací a staging služby."
    }
  }
}
```

### Pravidla priority wildcardů
1. Přesná shoda hostname (např. `api.dev.domena.cz`) vždy vyhraje nad jakýmkoliv wildcardem.
2. Pokud se shoduje více wildcardů (např. `*.domena.cz` a `*.dev.domena.cz`), vyhraje nejdelší/nejkonkrétnější suffix (`.dev.domena.cz`).
3. Vzor `*.domena.cz` platí pouze pro subdomény (např. `app.domena.cz`), ne pro samotný kořen `domena.cz`.

### Automatické znovunačtení (hot-reload)
- Proces v [src/index.js](../src/index.js) každých **30 sekund** kontroluje `mtimeMs` souboru `SERVICES_MAP_PATH`. Pokud se soubor změnil, načte ho znovu bez restartu kontejneru.
- Okamžité znovunačtení lze vyvolat signálem `SIGHUP`:
  ```bash
  docker kill -s HUP npm-error-page
  ```
- Pokud soubor obsahuje neplatný JSON, služba nespadne — zaloguje varování a bezpečně vrátí prázdnou mapu `{ hosts: {} }`.

## Přizpůsobení vzhledu, barev a textů

Veškeré UI se vykresluje v jednom modulu [src/renderer.js](../src/renderer.js) bez externích stylů ani fontů:

- **Barevné tokeny (dark mode):** sekce `:root` uvnitř `renderErrorHtml` definuje proměnné pozadí (`--bg`, `--surface`, `--surface-elevated`), rámečků (`--border`), textu (`--text`, `--text-muted`, `--text-subtle`), hlavního tlačítka (`--primary`) a barevných párů pro jednotlivé stavy (`--tone-down-*`, `--tone-proxy-*`, `--tone-maintenance-*`, `--tone-pending-*`, `--tone-unknown-*`).
- **Texty a ikony stavů:** konstanta `STATE_META` obsahuje pro každý stav `label`, `tone`, inline SVG `icon`, funkci `headline(name)` a funkci `explanation(code)`.
- **Popisy HTTP kódů:** konstanta `HTTP_STATUS_INFO` definuje `title` a `summary` pro `502`, `503` a `504`.
- **Patička a titulek:** upravit lze přímo v šabloně v `renderErrorHtml`.
- **Nouzový statický fallback:** při výpadku kontejneru `npm-error-page` se zobrazuje [nginx/custom/fallback-error.html](../nginx/custom/fallback-error.html) — při větších změnách brandingu uprav oba soubory.

Po úpravě `src/renderer.js` přestav kontejner pomocí `docker compose up -d --build`.
