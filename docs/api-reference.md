# Reference HTTP API a endpointů

Tento dokument popisuje všechny HTTP endpointy poskytované serverem [src/server.js](../src/server.js).

## Společné hlavičky odpovědí

Všechny odpovědi serveru vracejí tyto bezpečnostní a anti-cache hlavičky:

```http
Cache-Control: no-store, no-cache, must-revalidate
Pragma: no-cache
X-Content-Type-Options: nosniff
X-Robots-Tag: noindex, nofollow
```

Podporované HTTP metody jsou pouze `GET` a `HEAD`. Jakákoliv jiná metoda vrátí `405 Method Not Allowed`.

---

## `GET /error/:code`

Hlavní interní endpoint volaný z Nginx Proxy Manageru přes `error_page`.

- **Parametr `:code`:** očekává `502`, `503` nebo `504`. Jakýkoliv jiný trojciferný kód (např. `/error/500`) se automaticky interpretuje jako `502`.
- **Určení hostname:** čte se v pořadí `X-Forwarded-Host` → `X-Original-Host` → `Host`.
- **Určení původní cesty:** čte se v pořadí `X-Original-URI` → `X-Forwarded-URI` → `/` (příjímají se pouze hodnoty začínající `/`, zkráceno na max. 512 znaků).
- **Content negotiation (`Accept`):**
  - Pokud hlavička `Accept` obsahuje `application/json` a zároveň **neobsahuje** `text/html`, vrátí se JSON (`application/json; charset=utf-8`).
  - V ostatních případech se vrátí HTML (`text/html; charset=utf-8`).
- **Chování HTTP status kódu odpovědi:**
  - Standardně vrací **`200 OK`**, aby Nginx `error_page` (bez `=200`) zachoval původní kód `502`/`503`/`504` a zároveň fungovalo `recursive_error_pages on;` pro statický fallback.
  - Pokud klient zašle hlavičku `X-Preserve-Status: 1`, endpoint vrátí přímo příslušný HTTP kód (`502`, `503` nebo `504`).

### Příklad volání (JSON)

```bash
curl -sS http://127.0.0.1:8080/error/502 \
  -H "X-Forwarded-Host: nextcloud.domena.cz" \
  -H "X-Original-URI: /apps/files" \
  -H "Accept: application/json"
```

### Příklad odpovědi (JSON)

```json
{
  "error": true,
  "statusCode": 502,
  "statusText": "Bad Gateway",
  "message": "Nextcloud je momentálně nedostupná",
  "explanation": "Monitoring Uptime Kuma potvrzuje, že samotná služba neodpovídá. Chyba pravděpodobně není na straně vašeho zařízení ani připojení — služba mohla být zastavena, restartována nebo se potýká s výpadkem.",
  "service": {
    "name": "Nextcloud",
    "host": "nextcloud.domena.cz",
    "description": null,
    "matchSource": "auto",
    "statusPageUrl": null
  },
  "uptimeKuma": {
    "state": "DOWN",
    "label": "Nedostupná (DOWN)",
    "monitor": {
      "id": "1",
      "name": "Nextcloud",
      "type": "http",
      "responseTimeMs": null,
      "certDaysRemaining": 58,
      "certIsValid": true,
      "uptime24h": 91.2,
      "heartbeatsCount": 45
    },
    "incident": {
      "id": "1",
      "style": "danger",
      "title": "Kernel panic",
      "content": "OMV hlásí po updatu kernel panic.",
      "createdDate": "2026-12-07 15:58:02",
      "lastUpdatedDate": "2026-12-11 05:10:43"
    },
    "maintenances": [],
    "lastSuccessAt": "2026-12-29T12:00:00.000Z",
    "ageMs": 4215,
    "isStale": false,
    "configured": true
  },
  "requestUri": "/apps/files",
  "generatedAt": "2026-12-29T12:00:04.215Z"
}
```

> Při nenalezení monitoru má `uptimeKuma.monitor` hodnotu `null`.

---

## `GET /api/status`

Vrací surový stav služby z paměťové cache pro daný hostname. Endpoint je dostupný jen tehdy, když je `ENABLE_STATUS_API=true` (výchozí hodnota).

- **Určení hostname:** query parametr `?host=<domena>`, jinak z hlaviček `X-Forwarded-Host` → `X-Original-Host` → `Host`.
- **HTTP status:** vždy `200 OK` (JSON).

### Příklad volání

```bash
curl -sS "http://127.0.0.1:8080/api/status?host=grafana.domena.cz"
```

### Příklad odpovědi

```json
{
  "host": "grafana.domena.cz",
  "displayName": "Grafana",
  "description": "Dashboardy a metriky infrastruktury.",
  "statusPageUrl": null,
  "matchSource": "manual",
  "state": "UP",
  "monitor": {
    "id": "2",
    "name": "Grafana",
    "type": "http",
    "responseTimeMs": 42,
    "certDaysRemaining": 9,
    "certIsValid": true
  },
  "monitoring": {
    "configured": true,
    "lastSuccessAt": "2026-12-29T12:00:00.000Z",
    "ageMs": 3100,
    "isStale": false,
    "lastError": null
  },
  "generatedAt": "2026-12-29T12:00:03.100Z"
}
```

---

## `GET /healthz`

Endpoint pro Docker `HEALTHCHECK` a orchestrační nástroje.

- **HTTP status:** `200 OK` (JSON).

### Příklad odpovědi

```json
{
  "status": "ok",
  "monitoring": {
    "configured": true,
    "available": true,
    "isStale": false,
    "monitorsCount": 4,
    "lastSuccessAt": "2026-12-29T12:00:00.000Z",
    "lastError": null
  },
  "autoIncident": {
    "enabled": true,
    "active": false,
    "downCount": 0,
    "qualifiedCount": 0,
    "title": null,
    "targets": [
      {
        "name": "local",
        "slug": "default",
        "active": false,
        "title": null,
        "incidentId": null
      }
    ],
    "lastError": null
  },
  "incidentSync": {
    "enabled": false,
    "syncedCount": 0,
    "target": null,
    "synced": [],
    "lastSyncAt": null,
    "lastError": null
  }
}
```

> Endpoint vrací `200 OK` i tehdy, když je samotný Uptime Kuma dočasně nedostupný (`monitoring.available: false`), protože chybová stránka zůstává plně funkční ve fallback režimu.

---

## `GET /preview/:code`

Náhledový endpoint pro pohodlné prohlížení chybové stránky přímo v prohlížeči bez nutnosti simulovat chybu přes NPM.

- **Dostupnost:** pouze pokud `ENABLE_PREVIEW_ENDPOINT=true` (výchozí je `false`, jinak vrací `404 Not Found`).
- **Query parametry:**
  - `host` — libovolný hostname pro otestování párování (volitelný; výchozí z hlaviček požadavku).
  - `uri` — simulovaná původní cesta začínající `/` (volitelný; výchozí `/`).
- **Content negotiation:** stejné jako u `GET /error/:code` (HTML vs JSON).

> **Bezpečnostní doporučení:** V produkci nech `ENABLE_PREVIEW_ENDPOINT=false`.

### Příklad volání

```bash
curl -sS "http://127.0.0.1:8080/preview/504?host=grafana.domena.cz&uri=/d/overview"
```

---

## WebGUI a Admin API (`/admin`, `/api/admin/*`)

Dostupné pouze pokud je `ENABLE_ADMIN_UI=true` (výchozí je `false`, jinak vrací `404 Not Found` / `405 Method Not Allowed`).

| Endpoint | Metoda | Popis |
| --- | --- | --- |
| `/admin` | `GET` | Offline dark-mode WebGUI (4 záložky: Přehled & Monitory, Incidenty & Chování, Připojení, Mapování služeb). |
| `/api/admin/state` | `GET` | Vrátí efektivní konfiguraci (bez tajných hodnot — jen příznaky `has*`), stav monitoringu, incidentů, seznam monitorů a `servicesHosts`. |
| `/api/admin/settings` | `POST` | Zvaliduje a atomicky uloží změny do `settings.json` a okamžitě je aplikuje za běhu. Prázdná tajná pole zachovají původní hodnotu; `clear*`: `true` ji smaže. |
| `/api/admin/services` | `POST` | Uloží pole `hosts` do `settings.json` a okamžitě aktualizuje mapování služeb. |
| `/api/admin/test-connection` | `POST` | Otestuje HTTP (`/metrics`, `/api/status-page/<slug>`) a Socket.IO handshake pro `local` nebo `external` (s případnými neuloženými přepisy z formuláře). |
| `/api/admin/refresh` | `POST` | Okamžitě vynutí nové načtení `/metrics` a status stránky. |
| `/api/admin/reset-settings` | `POST` | Smaže `settings.json` a obnoví výchozí hodnoty z `.env`. |

---

## Chybové odpovědi serveru

| HTTP kód | Tělo odpovědi | Kdy nastane |
| --- | --- | --- |
| `400 Bad Request` | `{"error": "Bad Request"}` | Neplatná URL požadavku. |
| `404 Not Found` | `{"error": "Not Found"}` | Neznámá cesta, vypnutý `/api/status` nebo vypnutý `/preview/:code`. |
| `405 Method Not Allowed` | `{"error": "Method Not Allowed"}` | Použitá jiná metoda než `GET` nebo `HEAD`. |
