#!/bin/sh
# Grafana of the `monitoring` profile (T-64, D-66): never with its default `admin` password.
# GRAFANA_ADMIN_PASSWORD is generated in .env by `make env` (scripts/init-env.sh).
set -eu

if ! [ -n "${GF_SECURITY_ADMIN_PASSWORD:-}" ]; then
    echo "medicab-grafana : GRAFANA_ADMIN_PASSWORD manquant dans .env (lancer make env)." >&2
    exit 1
fi

exec grafana server --homepath=/usr/share/grafana --config=/etc/grafana.ini "$@"
