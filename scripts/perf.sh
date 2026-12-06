#!/bin/sh
# `make perf` (T-58, cahier §8.3, CA-11): k6 load test against the running perf stack
# (`make perf-up`). k6 runs in its pinned image (with its Chromium for the browser users) on
# the stack's public network. It calls https://localhost, the app's own origin (the session
# refresh checks the Origin header against APP_ORIGIN), with `localhost` mapped to the nginx
# container: k6's `hosts` option and Chromium's host resolver rules.
# Exit code: non-zero when a threshold is crossed or a thresholded metric has no sample.
# Summary: docs/reports/perf-k6.json (per-metric values, read by docs/reports/performance.md).
set -eu

K6_IMAGE=${K6_IMAGE:-grafana/k6:1.8.3-with-browser}
DURATION=${DURATION:-3m}
UI_SECONDS=${UI_SECONDS:-150}
NETWORK=${PERF_NETWORK:-medicab_public}
# ROOT: the repository as Docker sees it (`make` passes $(CURDIR), C:/... on Windows).
ROOT=${ROOT:-$(pwd)}

DEMO_PASSWORD=$(sed -n 's/^DEMO_PASSWORD=//p' .env | tr -d '\r')
if [ -z "$DEMO_PASSWORD" ]; then
  echo "DEMO_PASSWORD manquant dans .env (lancer make up)." >&2
  exit 2
fi
export DEMO_PASSWORD

NGINX=$(docker ps -q --filter label=com.docker.compose.project=medicab \
  --filter label=com.docker.compose.service=nginx)
NGINX_IP=""
if [ -n "$NGINX" ]; then
  NGINX_IP=$(docker inspect -f "{{(index .NetworkSettings.Networks \"$NETWORK\").IPAddress}}" "$NGINX")
fi
if [ -z "$NGINX_IP" ]; then
  echo "La pile ne tourne pas (lancer make perf-up)." >&2
  exit 2
fi

# The image runs as its own user: the summary goes to a folder it can write, then is copied.
OUT=e2e/perf/out
mkdir -p "$OUT" docs/reports
chmod 777 "$OUT"
rm -f "$OUT/perf-k6.json"
status=0
# Git Bash: keep /perf and /out as container paths.
MSYS_NO_PATHCONV=1 docker run --rm --network "$NETWORK" \
  -v "$ROOT/e2e/perf:/perf:ro" -v "$ROOT/$OUT:/out" \
  -e DEMO_PASSWORD -e NGINX_IP="$NGINX_IP" -e DURATION="$DURATION" -e UI_SECONDS="$UI_SECONDS" \
  -e SUMMARY=/out/perf-k6.json \
  -e K6_BROWSER_ARGS="no-sandbox,host-resolver-rules=MAP localhost $NGINX_IP" \
  "$K6_IMAGE" run /perf/load.js || status=$?

if [ ! -f "$OUT/perf-k6.json" ]; then
  exit "$status"
fi
cp "$OUT/perf-k6.json" docs/reports/perf-k6.json
# k6 passes a threshold whose metric got no sample: an empty metric fails the run here.
# `python3` on Windows may be the Store stub: take the first interpreter that runs.
PYTHON=python3
for candidate in python python3; do
  if "$candidate" -c "" >/dev/null 2>&1; then
    PYTHON=$candidate
    break
  fi
done
PYTHONIOENCODING=utf-8 "$PYTHON" e2e/perf/check_summary.py docs/reports/perf-k6.json || status=1
exit "$status"
