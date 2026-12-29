#!/usr/bin/env bash
set -euo pipefail

IMAGE_TAG="${IMAGE_TAG:-smaartscz/npm-error-page:ci}"
NETWORK_NAME="ci-npm-test-net"
APP_CONTAINER="npm-error-page"
NGINX_CONTAINER="ci-npm-nginx"
NGINX_PORT="18080"
TMP_DIR="$(mktemp -d)"

cleanup() {
  docker rm -f "$NGINX_CONTAINER" "$APP_CONTAINER" >/dev/null 2>&1 || true
  docker network rm "$NETWORK_NAME" >/dev/null 2>&1 || true
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

echo "==> Vytvářím testovací Docker síť: $NETWORK_NAME"
docker network create "$NETWORK_NAME" >/dev/null

echo "==> Spouštím $APP_CONTAINER ($IMAGE_TAG) v režimu read-only bez root oprávnění"
docker run -d \
  --name "$APP_CONTAINER" \
  --network "$NETWORK_NAME" \
  --read-only \
  --security-opt no-new-privileges:true \
  -e UPTIME_KUMA_URL= \
  "$IMAGE_TAG" >/dev/null

APP_UID="$(docker exec "$APP_CONTAINER" id -u)"
echo "==> UID uvnitř kontejneru: $APP_UID"
if [ "$APP_UID" != "1000" ]; then
  echo "CHYBA: očekáván non-root UID 1000, získáno $APP_UID"
  exit 1
fi

echo "==> Čekám na /healthz"
HEALTH_OK=0
for _ in $(seq 1 20); do
  if HEALTH_OUT="$(docker exec "$APP_CONTAINER" node -e "fetch('http://127.0.0.1:8080/healthz').then(async r => { console.log(await r.text()); process.exit(r.ok ? 0 : 1); }).catch(() => process.exit(1))" 2>/dev/null)"; then
    if echo "$HEALTH_OUT" | grep -q '"status": *"ok"'; then
      HEALTH_OK=1
      echo "==> /healthz OK: $HEALTH_OUT"
      break
    fi
  fi
  sleep 0.5
done
if [ "$HEALTH_OK" != "1" ]; then
  echo "CHYBA: /healthz neodpověděl včas"
  docker logs "$APP_CONTAINER" || true
  exit 1
fi

cat > "$TMP_DIR/default.conf" <<'EOF'
server {
    listen 80;
    server_name _;

    location / {
        proxy_pass http://127.0.0.1:59999;
    }

    include /data/nginx/custom/server_proxy.conf;
}
EOF

cat > "$TMP_DIR/snippet-test.conf" <<'EOF'
events {}
http {
    server {
        listen 80;
        server_name _;

        location / {
            proxy_pass http://127.0.0.1:59999;
        }

        include /data/nginx/custom/error_page_snippet.conf;
    }
}
EOF

echo "==> Spouštím testovací nginx:alpine"
docker run -d \
  --name "$NGINX_CONTAINER" \
  --network "$NETWORK_NAME" \
  -p "127.0.0.1:${NGINX_PORT}:80" \
  -v "$(pwd)/nginx/custom/server_proxy.conf:/data/nginx/custom/server_proxy.conf:ro" \
  -v "$(pwd)/nginx/custom/error_page_snippet.conf:/data/nginx/custom/error_page_snippet.conf:ro" \
  -v "$(pwd)/nginx/custom/fallback-error.html:/data/nginx/custom/fallback-error.html:ro" \
  -v "$TMP_DIR/default.conf:/etc/nginx/conf.d/default.conf:ro" \
  -v "$TMP_DIR/snippet-test.conf:/tmp/snippet-test.conf:ro" \
  nginx:alpine >/dev/null

echo "==> Ověřuji syntaxi server_proxy.conf a error_page_snippet.conf"
docker exec "$NGINX_CONTAINER" nginx -t
docker exec "$NGINX_CONTAINER" nginx -t -c /tmp/snippet-test.conf

sleep 1

assert_no_location() {
  local headers_file="$1"
  local label="$2"
  if grep -qi '^location:' "$headers_file"; then
    echo "CHYBA [$label]: nalezena nečekaná hlavička Location:"
    cat "$headers_file"
    exit 1
  fi
}

echo "==> Test 1: GET /apps/files (HTML 502, bez redirectu, Cache-Control: no-store)"
CODE="$(curl -sS -D "$TMP_DIR/h1.txt" -o "$TMP_DIR/b1.txt" -w "%{http_code}" -H "Host: nextcloud.domena.cz" "http://127.0.0.1:${NGINX_PORT}/apps/files")"
[ "$CODE" = "502" ] || { echo "CHYBA [Test 1]: očekáváno 502, získáno $CODE"; cat "$TMP_DIR/h1.txt"; exit 1; }
assert_no_location "$TMP_DIR/h1.txt" "Test 1"
grep -qi '^cache-control:.*no-store' "$TMP_DIR/h1.txt" || { echo "CHYBA [Test 1]: chybí Cache-Control: no-store"; cat "$TMP_DIR/h1.txt"; exit 1; }
grep -q 'Nextcloud' "$TMP_DIR/b1.txt" || { echo "CHYBA [Test 1]: chybí název služby Nextcloud"; exit 1; }
grep -q 'HTTP 502' "$TMP_DIR/b1.txt" || { echo "CHYBA [Test 1]: chybí text HTTP 502"; exit 1; }
echo "OK [Test 1]: HTTP $CODE"

echo "==> Test 2: POST /submit (nesmí vrátit 405, musí zachovat 502)"
CODE="$(curl -sS -X POST -H "Host: app.domena.cz" -H "Content-Type: application/json" -d '{"hello":"world"}' -D "$TMP_DIR/h2.txt" -o "$TMP_DIR/b2.txt" -w "%{http_code}" "http://127.0.0.1:${NGINX_PORT}/submit")"
[ "$CODE" = "502" ] || { echo "CHYBA [Test 2]: očekáváno 502, získáno $CODE"; cat "$TMP_DIR/h2.txt"; exit 1; }
assert_no_location "$TMP_DIR/h2.txt" "Test 2"
grep -q 'App' "$TMP_DIR/b2.txt" || { echo "CHYBA [Test 2]: chybí název služby App"; exit 1; }
echo "OK [Test 2]: HTTP $CODE"

echo "==> Test 3: GET /api/data s Accept: application/json"
CODE="$(curl -sS -H "Host: api.domena.cz" -H "Accept: application/json" -D "$TMP_DIR/h3.txt" -o "$TMP_DIR/b3.txt" -w "%{http_code}" "http://127.0.0.1:${NGINX_PORT}/api/data")"
[ "$CODE" = "502" ] || { echo "CHYBA [Test 3]: očekáváno 502, získáno $CODE"; cat "$TMP_DIR/h3.txt"; exit 1; }
grep -qi '^content-type:.*application/json' "$TMP_DIR/h3.txt" || { echo "CHYBA [Test 3]: chybí Content-Type: application/json"; cat "$TMP_DIR/h3.txt"; exit 1; }
grep -q '"statusCode": *502' "$TMP_DIR/b3.txt" || { echo "CHYBA [Test 3]: chybí statusCode: 502 v JSON"; cat "$TMP_DIR/b3.txt"; exit 1; }
echo "OK [Test 3]: HTTP $CODE"

echo "==> Test 4: Zastavení $APP_CONTAINER -> ověření nouzového fallback-error.html"
docker stop "$APP_CONTAINER" >/dev/null
CODE="$(curl -sS -H "Host: fallback.domena.cz" -D "$TMP_DIR/h4.txt" -o "$TMP_DIR/b4.txt" -w "%{http_code}" "http://127.0.0.1:${NGINX_PORT}/")"
[ "$CODE" = "502" ] || { echo "CHYBA [Test 4]: očekáváno 502, získáno $CODE"; cat "$TMP_DIR/h4.txt"; docker logs "$NGINX_CONTAINER" || true; exit 1; }
assert_no_location "$TMP_DIR/h4.txt" "Test 4"
grep -q 'záložní statická stránka' "$TMP_DIR/b4.txt" || { echo "CHYBA [Test 4]: nevrátil se fallback-error.html"; cat "$TMP_DIR/b4.txt"; docker logs "$NGINX_CONTAINER" || true; exit 1; }
echo "OK [Test 4]: HTTP $CODE (fallback-error.html)"

echo "==> Všechny Docker & Nginx E2E testy prošly."
