# Indax Sync — imagen del mini-backend (sin dependencias nativas)
FROM node:24-alpine

WORKDIR /app
COPY server.mjs package.json ./

RUN addgroup -S indax && adduser -S indax -G indax \
    && mkdir -p data && chown -R indax:indax /app
USER indax

EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT:-8787}/health" || exit 1

CMD ["node", "server.mjs"]
