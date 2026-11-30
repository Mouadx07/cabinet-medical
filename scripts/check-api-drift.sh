#!/bin/sh
# ENF-29: fails when `make api-client` changes the OpenAPI schema or the generated Angular
# client, i.e. when the committed contract no longer matches the backend.
# Usage: sh scripts/check-api-drift.sh <make command>
set -eu

MAKE_CMD=${1:-make}
PATHS="backend/openapi.yaml frontend/src/app/core/api"

fingerprint() {
  # Every file (name and content) under the generated paths, in a stable order.
  find $PATHS -type f | LC_ALL=C sort | while IFS= read -r file; do
    printf '%s ' "$file"
    cksum < "$file"
  done
}

before=$(fingerprint)
$MAKE_CMD --no-print-directory api-client
after=$(fingerprint)

if [ "$before" != "$after" ]; then
  echo "ERREUR : le schéma OpenAPI ou le client Angular généré n'est pas à jour (ENF-29)." >&2
  echo "Lancez 'make api-client' puis committez backend/openapi.yaml et frontend/src/app/core/api/." >&2
  if git rev-parse --git-dir >/dev/null 2>&1; then
    git --no-pager diff --stat -- $PATHS >&2 || true
  fi
  exit 1
fi
echo "Contrat d'API à jour : schéma OpenAPI et client Angular correspondent (ENF-29)."
