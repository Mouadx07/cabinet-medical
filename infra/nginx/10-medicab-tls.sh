#!/bin/sh
# TLS certificate for nginx (D-27, ENF-02). Runs from /docker-entrypoint.d before nginx starts.
#
# 1. mkcert certificate in infra/certs (cert.pem + key.pem), mounted at $MKCERT_DIR: used as is.
# 2. Otherwise a self-signed certificate is generated once and kept in the $TLS_DIR volume.
set -eu

MKCERT_DIR=${MKCERT_DIR:-/etc/nginx/mkcert}
TLS_DIR=${TLS_DIR:-/etc/nginx/tls}

mkdir -p "$TLS_DIR"

if [ -s "$MKCERT_DIR/cert.pem" ] && [ -s "$MKCERT_DIR/key.pem" ]; then
    cp "$MKCERT_DIR/cert.pem" "$TLS_DIR/cert.pem"
    cp "$MKCERT_DIR/key.pem" "$TLS_DIR/key.pem"
    echo "medicab-tls: certificat mkcert utilisé (infra/certs)."
elif [ ! -s "$TLS_DIR/cert.pem" ] || [ ! -s "$TLS_DIR/key.pem" ]; then
    openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 825 \
        -subj "/CN=localhost" \
        -addext "subjectAltName=DNS:localhost,IP:127.0.0.1,IP:::1" \
        -keyout "$TLS_DIR/key.pem" -out "$TLS_DIR/cert.pem" 2>/dev/null
    echo "medicab-tls: certificat auto-signé généré."
else
    echo "medicab-tls: certificat auto-signé existant réutilisé."
fi

chmod 600 "$TLS_DIR/key.pem"
