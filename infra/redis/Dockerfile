# Redis of the stack (cache, login throttling), rebuilt with the OS fixes published since the
# upstream image (ENF-09, D-38, D-58): CI scans it like our own images.
FROM redis:7.4.12-alpine

# OS_PATCH_DATE: CI passes the build date so the cached upgrade layer (BuildKit `type=gha`)
# is rebuilt at least once a day and picks up fixes published since (ENF-09).
ARG OS_PATCH_DATE
RUN apk update && apk upgrade --no-cache
