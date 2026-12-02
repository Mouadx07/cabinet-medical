#!/bin/sh
# Throwaway PostgreSQL 16 for the tests (`make test-db`). Started once and left running, so
# pytest --reuse-db finds its databases from one run to the next.
# Test-only durability flags: a crash may lose the test data, which is fine here and never
# acceptable for the stack's database (compose.yaml does not use them).
# Usage: sh scripts/test-db.sh <container name> <host port>
set -eu

NAME=$1
PORT=$2
FLAGS="-c fsync=off -c synchronous_commit=off -c full_page_writes=off"

exists() { docker container inspect "$NAME" >/dev/null 2>&1; }

# A container created before the flags existed is recreated once (its data is throwaway).
if exists && ! docker container inspect -f '{{json .Config.Cmd}}' "$NAME" | grep -q 'fsync=off'; then
  echo "Recréation de $NAME avec les options de test (fsync=off, synchronous_commit=off, full_page_writes=off)."
  docker rm -f "$NAME" >/dev/null
fi

if exists; then
  docker start "$NAME" >/dev/null
else
  # shellcheck disable=SC2086 # FLAGS is split into separate postgres arguments on purpose.
  docker run -d --name "$NAME" -p "127.0.0.1:$PORT:5432" \
    -e POSTGRES_USER=medicab -e POSTGRES_PASSWORD=medicab_test -e POSTGRES_DB=medicab \
    postgres:16-alpine postgres $FLAGS >/dev/null
fi

# Over TCP: the image's first-start init server listens on the Unix socket only, so a socket
# check could report "ready" before the real server is up.
until docker exec "$NAME" pg_isready -h 127.0.0.1 -U medicab -q; do sleep 1; done
