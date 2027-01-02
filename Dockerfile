FROM node:22-alpine

LABEL org.opencontainers.image.title="npm-error-page" \
      org.opencontainers.image.description="Dynamická chybová stránka (502/503/504) pro Nginx Proxy Manager napojená na Uptime Kuma" \
      org.opencontainers.image.source="https://github.com/smaartscz/npm-site-offline"

WORKDIR /app

# Instalace produkčních závislostí (socket.io-client) a kopírování zdrojových souborů
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src/ ./src/
COPY config/services.example.json ./config/services.example.json

ENV NODE_ENV=production
ENV PORT=8080
ENV HOST=0.0.0.0
ENV SERVICES_MAP_PATH=/app/config/services.json
ENV DATA_DIR=/app/data

RUN mkdir -p /app/data && chown -R node:node /app
USER node

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8080) + '/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "src/index.js"]
