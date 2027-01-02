# Architektura řešení

Tento dokument popisuje vnitřní strukturu služby `npm-site-offline`, její komunikaci s **Nginx Proxy Managerem (NPM)** a **Uptime Kuma**, algoritmus párování služeb a bezpečnostní opatření.

## Přehled komponent

Projekt je navržen jako lehká Node.js (ESM, Node >= 20) služba s jedinou runtime závislostí (`socket.io-client` pro volitelnou automatickou správu incidentů v Uptime Kuma) běžící v jednom kontejneru vedle NPM a Uptime Kuma.

| Soubor | Zodpovědnost |
| --- | --- |
| [src/index.js](../src/index.js) | Vstupní bod aplikace. Načte `.env`, inicializuje logger, načte `services.json`, spustí periodickou kontrolu změn mapování (každých 30 s + `SIGHUP`), inicializuje `kumaSocketClient` a `autoIncidentManager` (pokud je zapnuto), nastartuje `kumaClient`, HTTP server a ošetří graceful shutdown (`SIGINT` / `SIGTERM`). |
| [src/config.js](../src/config.js) | Vestavěný parser souboru `.env` (nepřepisuje již nastavené proměnné prostředí), validace a typování konfiguračních hodnot (`loadConfig`), jednoduchý logger (`createLogger`) a odolné načítání `services.json` (`loadServicesMap`). |
| [src/metrics-parser.js](../src/metrics-parser.js) | Parser textového Prometheus formátu z endpointu `/metrics` Uptime Kuma. Zpracovává escapované znaky v labellách, filtruje zástupné hodnoty (`"null"`, `"http://"`, `"https://"`, `""`), slučuje metriky podle `monitor_id` (nebo složeného klíče) a normalizuje `urlHostname` a `hostname`. |
| [src/kuma-client.js](../src/kuma-client.js) | Periodický background poller s HTTP Basic Auth (`:<API_KEY>` nebo `username:password`), zámkem `inFlight` proti překrývajícím se dotazům a timeoutem přes `AbortSignal.timeout`. Uchovává atomicky aktualizovanou in-memory cache; podporuje čtení incidentů ve formátu Uptime Kuma v1 (`incident`) i v2 (`incidents`) a předává načtené monitory callbacku `onMetricsSuccess`. |
| [src/kuma-socket.js](../src/kuma-socket.js) | Krátkodobý Socket.IO v4 klient (`transports: ["websocket"]`, `reconnection: false`, `forceNew: true`) pro zápis incidentů do Uptime Kuma. Podporuje `autoLogin`/`session`, `loginByToken`, `login` a fallback timeout, `postIncident` (vytvoření i update podle `id`) a cílené vyřešení přes `editIncident(..., { pin: false })` + nativní Uptime Kuma v2 `resolveIncident` (`active = false`, `pin = false`), s automatickým fallbackem na `editIncident` u staršího UK v2 a explicitně volitelným fallbackem `unpinIncident` u UK v1. |
| [src/auto-incident.js](../src/auto-incident.js) | Stavový automat pro automatické incidenty: sleduje dobu výpadku (`downSinceMap`), aplikuje debounce pro pád (`delayMs`) i zotavení (`resolveDelayMs`), filtruje `include`/`exclude`, serializuje vyhodnocení přes async frontu a synchronizuje stav nezávisle do lokální i volitelné externí instance Uptime Kuma. |
| [src/incident-sync.js](../src/incident-sync.js) | Jednosměrná synchronizace aktivních ručních incidentů z lokální status stránky Uptime Kuma na externí instanci (vytvoření, update na místě, cílené vyřešení přes `editIncident` + `resolveIncident` a párování existujících incidentů při startu), s vyloučením ID spravovaných automatickým modulem. |
| [src/settings-store.js](../src/settings-store.js) | Validace, atomické ukládání a načítání `settings.json` z `DATA_DIR` (`/app/data`), slučování s výchozím `.env` i `services.json` a redakce tajných hodnot pro Admin API (`has*` příznaky). |
| [src/admin-controller.js](../src/admin-controller.js) | Aplikační vrstva pro WebGUI (`/api/admin/*`): stav, ukládání nastavení a `servicesHosts` s živým `reconfigure()`, reset na `.env` a testování HTTP + Socket.IO spojení. |
| [src/admin-ui.js](../src/admin-ui.js) | Vestavěné offline dark-mode WebGUI (`/admin`) bez externích CDN a bez inline `onclick` handlerů. |
| [src/matcher.js](../src/matcher.js) | Normalizace příchozího hostname (`normalizeHost`), vyhledání ručního mapování včetně nejdelšího wildcard suffixu (`findManualMapping`), párování na monitor Uptime Kuma (`resolveServiceStatus`) a čitelný fallback název (`humanizeHostname`). |
| [src/renderer.js](../src/renderer.js) | Vykreslení plně offline dark-mode HTML stránky (`renderErrorHtml`) podle pravidel WCAG a bez externích CDN, nebo strukturovaného JSONu (`renderErrorJson`). Escapuje veškerý dynamický obsah (`escapeHtml`) a ověřuje schémata URL (`sanitizeHttpUrl`). |
| [src/server.js](../src/server.js) | HTTP server postavený na `node:http`. Zpřístupňuje `/error/:code`, `/api/status`, `/healthz` a volitelný `/preview/:code`. Provádí content negotiation (HTML vs JSON) a nastavuje anti-cache / noindex hlavičky. |
| [nginx/custom/server_proxy.conf](../nginx/custom/server_proxy.conf) | Globální custom konfigurace pro NPM zachycující chyby `502`, `503` a `504` uvnitř každého Proxy Host bloku `server { ... }`. |
| [nginx/custom/error_page_snippet.conf](../nginx/custom/error_page_snippet.conf) | Znovupoužitelný snippet se stejným chováním pro zapnutí jen u vybraných Proxy Hostů. |
| [nginx/custom/fallback-error.html](../nginx/custom/fallback-error.html) | Statická nouzová offline stránka servírovaná přímo Nginxem, pokud je nedostupný i samotný kontejner `npm-error-page`. |

## Tok požadavků a scénáře výpadku

Následující diagram zachycuje tři hlavní provozní situace: běžné zachycení chyby s daty z cache, degradaci při nedostupném Uptime Kuma a nouzový statický fallback při výpadku samotné chybové služby.

```mermaid
sequenceDiagram
    actor U as Uživatel / API klient
    participant N as Nginx Proxy Manager
    participant B as Backend služba
    participant E as npm-error-page
    participant K as Uptime Kuma (/metrics)

    loop Na pozadí každých POLL_INTERVAL_MS (15 s)
        E->>K: GET /metrics (Basic Auth, timeout 3 s)
        alt Uptime Kuma odpovídá
            K-->>E: 200 OK (Prometheus metriky)
            Note over E: Atomická aktualizace in-memory cache
        else Výpadek nebo timeout Uptime Kuma
            K--xE: Chyba / AbortSignal.timeout
            Note over E: Cache zůstává zachována (isStale po CACHE_STALE_AFTER_MS)
        end
    end

    Note over U,B: Scénář 1 - Výpadek backendu (502 / 503 / 504)
    U->>N: GET https://sluzba.domena.cz/cesta
    N->>B: proxy_pass
    B--xN: 502 / 503 / 504
    N->>E: Interní GET /error/502 (X-Forwarded-Host, X-Original-URI, Accept)
    alt npm-error-page je dostupný
        E-->>N: 200 OK (HTML nebo JSON z cache)
        N-->>U: 502 / 503 / 504 (tělo z npm-error-page, původní URL)
    else Scénář 2 - Samotný npm-error-page selže
        E--xN: 500 / 502 / 503 / 504
        Note over N: recursive_error_pages on -> /__npm_error_fallback
        N-->>U: 502 / 503 / 504 (statický fallback-error.html)
    end
```

## Principy konfigurace Nginx Proxy Manageru

Chování v [server_proxy.conf](../nginx/custom/server_proxy.conf) a [error_page_snippet.conf](../nginx/custom/error_page_snippet.conf) stojí na pěti klíčových direktivách:

1. **`proxy_intercept_errors on;` a `error_page 502 /__npm_error/502;` (bez `=200`):**
   NPM zachytí chybové odpovědi `502`, `503` a `504` z backendu a interně přesměruje zpracování na `location ~ ^/__npm_error/(502|503|504)$`. Protože direktiva neobsahuje `=200`, klient dostane **původní HTTP status kód** (`502` / `503` / `504`) a původní URL zůstává v adresním řádku prohlížeče (žádný `302` redirect). Služba `npm-error-page` standardně vrací `200 OK`, aby tělo odpovědi prošlo bez dalšího zachycení.
2. **`proxy_method GET;`, `proxy_pass_request_body off;`, `Content-Length ""`:**
   Pokud původní požadavek byl např. `POST` s velkým tělem (nahrávání souboru, API payload), subrequest na chybovou stránku ho přepíše na čistý `GET` bez těla. Tím nevznikají chyby typu `405 Method Not Allowed` ani zbytečné čekání na přenos dat.
3. **`set $npm_error_code $1;`:**
   Regexový capture `$1` se ihned uloží do vlastní proměnné, aby nemohl být přepsán vyhodnocením jiného regulárního výrazu před sestavením cílové URL pro `proxy_pass`.
4. **`resolver 127.0.0.11 valid=30s ipv6=off;` a proměnná `$npm_error_upstream`:**
   Při použití proměnné v `proxy_pass` nepřekládá Nginx název kontejneru `npm-error-page` při startu, ale dynamicky přes interní Docker DNS (`127.0.0.11`). Nginx tak nastartuje a funguje i ve chvíli, kdy kontejner `npm-error-page` není spuštěný nebo se po restartu změní jeho IP adresa.
5. **`recursive_error_pages on;` a `error_page 500 502 503 504 /__npm_error_fallback;`:**
   Pokud samotný subrequest na `npm-error-page` selže (např. kontejner je vypnutý nebo neodpoví do `proxy_read_timeout 2s`), Nginx znovu vyhodnotí `error_page` a vrátí statický soubor `/data/nginx/custom/fallback-error.html` — opět se zachovaným původním status kódem.

## Priorita párování hostname na monitor

Funkce `resolveServiceStatus` v [src/matcher.js](../src/matcher.js) nejprve normalizuje příchozí host pomocí `normalizeHost` (vezme první položku při čárkou odděleném `X-Forwarded-Host`, odstraní port včetně IPv6 zápisu `[::1]:8080`, převede na malá písmena, ořízne koncovou tečku a odstraní nepovolené znaky mimo `[a-z0-9._:-]`, max. 253 znaků).

Následně hledá shodu v tomto přesném pořadí:

1. **Vyhledání ručního mapování (`config/services.json`):**
   - Přesná shoda na klíč (case-insensitive), např. `plex.domena.cz`.
   - Jinak wildcard pravidlo začínající `*.` (např. `*.dev.domena.cz`), přičemž vyhrává **nejdelší (nejkonkrétnější) suffix**.
2. **Párování monitoru podle ručního mapování (`matchSource: "manual"`):**
   - Podle `monitorId` (přesná shoda ID).
   - Podle `monitorName` (case-insensitive shoda celého názvu monitoru).
   - Podle `monitorHostname` (porovnání proti `monitor.hostname` i `monitor.urlHostname`; při více kandidátech vyhrává HTTP typ).
3. **Automatické párování (`matchSource: "auto"`), pokud nebyl monitor nalezen ručně:**
   - Přesná shoda na `urlHostname` (extrahováno z `monitor_url` přes `new URL(...)`).
   - Přesná shoda na `monitor.hostname` (label `monitor_hostname`).
   - Shoda po odstranění prefixu `www.` na obou stranách.
   - Přesná shoda `monitor.name.toLowerCase() === host`.
   - Při více shodách `pickBestMonitor` preferuje typy `http`, `keyword`, `json-query`, `real-browser` před `ping`/`port`/`push`, dále záznamy s vyplněným `urlHostname` a nakonec řadí abecedně podle ID/názvu.
4. **Výběr zobrazovaného názvu služby (`displayName`):**
   - `manualMapping.displayName` → `monitor.name` → `humanizeHostname(host)` (např. `home-assistant.domena.cz` → `Home Assistant`, IP adresa zůstává beze změny).
5. **Fallback (`matchSource: "fallback"`):**
   - Pokud nebyl nalezen žádný monitor, použije se stav `MONITORING_UNAVAILABLE` (pokud Uptime Kuma není nastavený nebo dosud neproběhlo žádné úspěšné načtení a došlo k chybě), jinak `UNMONITORED`.

> **Poznámka k ručnímu mapování bez nalezeného monitoru:** I když se v `config/services.json` nastaví jen `displayName`, `description` nebo `statusPageUrl` (bez vazby na monitor), tyto hodnoty se použijí spolu s automatickým párováním nebo fallback stavem.

## Matice stavů

| Stav (`state`) | Zdroj | Význam a zobrazená zpráva |
| --- | --- | --- |
| `DOWN` | `monitor_status = 0` | Uptime Kuma potvrzuje, že samotná služba neodpovídá. Problém pravděpodobně není u uživatele. |
| `UP` | `monitor_status = 1` | Služba v Uptime Kuma běží, ale NPM vrátil `502`/`503`/`504`. Pravděpodobně jde o chybu routování, cílového portu nebo timeout mezi proxy a backendem. |
| `PENDING` | `monitor_status = 2` | Monitoring zaznamenal problém a právě ověřuje, zda jde o krátkodobý restart nebo delší výpadek. |
| `MAINTENANCE` | `monitor_status = 3` | Na službě probíhá plánovaná údržba. |
| `UNMONITORED` | Bez shody, cache dostupná | Pro doménu není v Uptime Kuma přiřazený monitor; nelze rozlišit výpadek backendu od chyby proxy. |
| `MONITORING_UNAVAILABLE` | Bez shody, Kuma není nastaven nebo nebyl nikdy načten | Samotný Uptime Kuma není dostupný nebo není nakonfigurován; stránka zobrazí bezpečnou obecnou zprávu. |

Navíc, pokud `lastSuccessAt` je starší než `CACHE_STALE_AFTER_MS` (nebo první pokus selhal), nastaví se příznak `isStale: true` a HTML stránka zobrazí varovný banner, že data z monitoringu nemusí být aktuální.

## Parsování metrik Uptime Kuma

Modul [src/metrics-parser.js](../src/metrics-parser.js) čte z `/metrics` pouze čtyři relevantní metriky:

- `monitor_status` (`0` → `DOWN`, `1` → `UP`, `2` → `PENDING`, `3` → `MAINTENANCE`)
- `monitor_response_time` (zaokrouhleno na celá ms; záporné hodnoty jako `-1` jsou ignorovány jako `null`)
- `monitor_cert_days_remaining` (celé dny pomocí `Math.floor`; při hodnotě `<= 14` HTML zobrazí varování „brzy vyprší“, při `< 0` „Expirováno“)
- `monitor_cert_is_valid` (`1` → `true`, ostatní → `false`)

## Automatické incidenty (Socket.IO stavový automat)

Pokud je nastaveno `AUTO_INCIDENT_ENABLED=true` spolu s `UPTIME_KUMA_STATUS_PAGE_SLUG`, služba po každém úspěšném načtení `/metrics` předá seznam monitorů do [src/auto-incident.js](../src/auto-incident.js):

1. **Sledování doby výpadku (`downSinceMap`):** `DOWN` zaznamená čas prvního pádu; `UP` a `MAINTENANCE` záznam odstraní; `PENDING` stav nemění (neruší běžící odpočet již spadlého monitoru).
2. **Debounce před vytvořením (`AUTO_INCIDENT_DELAY_MS`):** výchozích 5 minut chrání před spamem při krátkých výpadcích.
3. **Jeden incident na cíl a vlnu výpadků:** každý cíl (`local`, volitelný `external`) má vlastní filtr monitorů (`AUTO_INCIDENT_*` vs `EXTERNAL_AUTO_INCIDENT_*`) a vlastní životní cyklus incidentu (`incidentId`, `signature`, `title`, `recoveredSinceMs`, `lastError`). Pokud nejsou nastaveny žádné `EXTERNAL_AUTO_INCIDENT_*`, externí cíl zdědí filtry lokálního cíle. Změna postižených monitorů pro daný cíl upraví jeho incident na místě předáním uloženého `id`.
4. **Cílené vyřešení (`AUTO_INCIDENT_RESOLVE_DELAY_MS`):** po návratu všech dotčených monitorů a uplynutí prodlevy (výchozí 1 minuta) zavolá `editIncident(..., { pin: false })` s textem `Vyřešeno:` a následně nativní Uptime Kuma v2 událost `resolveIncident`, která incident oficiálně označí jako **Resolved** (`active = false`, `pin = false`, aktualizuje `last_updated_date`). Pokud starší UK v2 událost `resolveIncident` nepodporuje (chyba nebo timeout), zůstane u úspěšného `editIncident`. Fallback na `unpinIncident` je ve výchozím nastavení zakázán, aby neodepínal ruční incidenty správce.
5. **Serializace a izolace chyb:** každé volání `evaluate()` běží sekvenčně v async frontě; chyby při zápisu na jednu instanci Uptime Kuma neblokují druhou a chybějící cíl se automaticky zkusí znovu při dalším pollu.
6. **Jednosměrná synchronizace ručních incidentů (`INCIDENT_SYNC_ENABLED`):** modul [src/incident-sync.js](../src/incident-sync.js) po každém úspěšném načtení lokální status stránky zrcadlí ostatní aktivní (ruční) incidenty na externí Uptime Kuma (`postIncident` / `editIncident` + `resolveIncident`), při startu převezme již existující externí incidenty (podle přesné shody nebo titulku) a při přechodné chybě čtení lokální status stránky nic omylem neodepíná.

## Bezpečnost a provozní odolnost

- **Ochrana proti XSS:** Všechny dynamické řetězce v HTML šabloně procházejí přes `escapeHtml` (`&`, `<`, `>`, `"`, `'`). Odkaz na status stránku (`statusPageUrl`) prochází přes `sanitizeHttpUrl`, který povoluje pouze protokoly `http:` a `https:` (blokuje např. `javascript:`).
- **Sanitizace hlavičky Host:** `normalizeHost` odstraňuje řídicí znaky, `<`, `>`, uvozovky a omezuje délku na 253 znaků.
- **Anti-cache a SEO hlavičky:** Každá odpověď obsahuje `Cache-Control: no-store, no-cache, must-revalidate`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff` a `X-Robots-Tag: noindex, nofollow`.
- **Minimální oprávnění kontejneru:** Docker image běží jako neprivilegovaný uživatel `node` (UID `1000`), s `read_only: true`, `no-new-privileges:true`, limitem paměti `128m` a limitem PID `64`.
- **Žádné externí závislosti ani CDN:** Veškeré CSS, inline SVG ikony a JavaScript jsou součástí HTML odpovědi. Stránka funguje spolehlivě i v izolované síti bez přístupu na internet.
- **Náhledový endpoint v produkci:** `/preview/:code` je ve výchozím nastavení vypnutý (`ENABLE_PREVIEW_ENDPOINT=false`).
