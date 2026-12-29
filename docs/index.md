# npm-site-offline

Dynamická, plně offline dark-mode chybová stránka (**HTTP 502 / 503 / 504**) pro **Nginx Proxy Manager (NPM)** napojená na **Uptime Kuma** (podpora v1 i v2).

- **Zachovává původní URL i HTTP status kód** (`502`, `503`, `504`) bez vnějšího `302` redirectu.
- **Dynamicky rozpozná službu** podle příchozího hostname (`$http_host` / `X-Forwarded-Host`).
- **Čte stav z Uptime Kuma server-side** přes `/metrics` (s API klíčem i bez autentizace) do paměťové cache s krátkým timeoutem.
- **Uptime Kuma styl** — při nastavení `UPTIME_KUMA_STATUS_PAGE_SLUG` zobrazuje heartbeat bar (45 vzorků), uptime % za 24 h, `Cert Exp.` a aktivní incidenty / údržby.
- **Content negotiation** — prohlížečům vrací HTML, API klientům (`Accept: application/json`) strukturovaný JSON.

## Ukázky vzhledu

### HTTP 502 · Služba nedostupná (`DOWN`) s aktivním incidentem
![Chybová stránka HTTP 502 pro Nextcloud se stavem DOWN, kartou aktivního incidentu Kernel panic, 91.2% uptime pilulkou a heartbeat barem](images/error-down-incident.png)

### HTTP 504 · Služba běží, chyba na proxy (`UP`) a varování na TLS certifikát
![Chybová stránka HTTP 504 pro Grafanu se stavem UP (chyba na proxy), 100% uptime pilulkou, varováním Cert Exp. 9 dní a zeleným heartbeat barem](images/error-proxy-up.png)

### HTTP 503 · Plánovaná údržba (`MAINTENANCE`) s aktivní kartou údržby
![Chybová stránka HTTP 503 pro Plex Media Server se stavem MAINTENANCE, kartou aktivní údržby, 99.6% uptime pilulkou a heartbeat barem](images/error-maintenance.png)

## Rychlý start

```bash
git clone https://github.com/smaartscz/npm-site-offline.git
cd npm-site-offline
cp .env.example .env
# Uprav UPTIME_KUMA_URL (a případně UPTIME_KUMA_API_KEY / UPTIME_KUMA_STATUS_PAGE_SLUG)
docker compose up -d --build
```

Podrobný návod včetně nastavení **Portaineru** a **Nginx Proxy Manageru** najdeš v části [Průvodce nasazením](deployment.md).

## Obsah dokumentace

- **[Architektura řešení](architecture.md)** — mapa komponent, Mermaid sekvenční diagram, principy Nginx konfigurace, priorita párování monitorů a bezpečnost.
- **[Průvodce nasazením](deployment.md)** — Docker Compose, Portainer, oddělené sítě, provoz bez API klíče, globální i per-host konfigurace NPM a produkční edge cases.
- **[Konfigurace](configuration.md)** — přehled všech proměnných prostředí (`.env`), schéma a příklady `config/services.json` (wildcardy, hot-reload, `SIGHUP`).
- **[Reference HTTP API](api-reference.md)** — endpointy `/error/:code`, `/api/status`, `/healthz` a `/preview/:code`, hlavičky a ukázky odpovědí.
- **[Testování a troubleshooting](testing-and-troubleshooting.md)** — lokální testy (`npm test`, `npm run test:smoke`, `npm run demo`), testování v reálném NPM, GitHub Actions CI a řešení častých problémů.
