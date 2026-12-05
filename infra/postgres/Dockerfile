# PostgreSQL of the stack, rebuilt with the OS fixes published since the upstream image (ENF-09,
# D-38, D-58): CI scans it like our own images. Keep the major version in step with the test
# database (scripts/test-db.sh) and the backups (pg_dump of this image).
FROM postgres:16.16-alpine3.24

# OS_PATCH_DATE: CI passes the build date so the cached upgrade layer (BuildKit `type=gha`)
# is rebuilt at least once a day and picks up fixes published since (ENF-09).
ARG OS_PATCH_DATE
# gosu (a Go binary with Go stdlib CVEs, D-58) only drops root at start-up: removed, and the
# container runs as `postgres` (uid 70, owner of the data and socket folders), so the
# entrypoint never calls it.
RUN apk update && apk upgrade --no-cache \
    && rm -f /usr/local/bin/gosu

USER postgres
