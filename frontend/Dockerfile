# Public entry point (T-05, cahier §10): Angular production build served by nginx with TLS.
# Build with the extra context `nginx=../infra/nginx` (see compose.yaml).

# --- 1. Angular production build ---------------------------------------------------------
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

# --- 2. nginx ----------------------------------------------------------------------------
FROM nginx:1.30-alpine
# openssl: self-signed certificate at first start when infra/certs has no mkcert cert (D-27).
# OS_PATCH_DATE: CI passes the build date so the cached upgrade layer (BuildKit `type=gha`)
# is rebuilt at least once a day and picks up fixes published since (ENF-09).
ARG OS_PATCH_DATE
# apk upgrade: OS security fixes released after the base image was published (ENF-09).
RUN apk update && apk upgrade --no-cache \
    && apk add --no-cache openssl \
    && rm -f /etc/nginx/conf.d/default.conf
COPY --from=nginx default.conf /etc/nginx/conf.d/medicab.conf
COPY --from=nginx snippets/ /etc/nginx/snippets/
COPY --from=nginx --chmod=755 10-medicab-tls.sh /docker-entrypoint.d/10-medicab-tls.sh
COPY --from=build /app/dist/medicab/browser /usr/share/nginx/html
EXPOSE 80 443
