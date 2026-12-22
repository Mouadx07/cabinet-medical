# Prometheus of the optional `monitoring` profile (T-64, ENF-26, D-66), rebuilt with the OS fixes
# and scanned by Trivy like the other images (ENF-09, D-38, D-58).
# Alpine's `prometheus` package (3.5 LTS), not the upstream prom/prometheus image: on
# 22 Dec 2026 every upstream tag (v3.17.0, v3.13.7) still shipped binaries built with a Go
# stdlib and golang.org/x/net carrying HIGH findings that have a fix, while Alpine rebuilds its
# Go packages with the patched toolchain. The upgrade layer picks up later rebuilds.
FROM alpine:3.24.4

# OS_PATCH_DATE: CI passes the build date so the cached upgrade layer (BuildKit `type=gha`)
# is rebuilt at least once a day and picks up fixes published since (ENF-09).
ARG OS_PATCH_DATE
RUN apk update && apk upgrade --no-cache && apk add --no-cache 'prometheus~3.5'

# Configuration baked into the image (no bind mount): scrape targets and the alert rules.
COPY prometheus.yml alerts.yml /etc/prometheus/
RUN mkdir -p /prometheus && chown prometheus:prometheus /prometheus

USER prometheus
EXPOSE 9090
ENTRYPOINT ["prometheus"]
# 15 days and 1 GB of history at most, whichever comes first (D-66).
CMD ["--config.file=/etc/prometheus/prometheus.yml", \
     "--storage.tsdb.path=/prometheus", \
     "--storage.tsdb.retention.time=15d", \
     "--storage.tsdb.retention.size=1GB", \
     "--web.listen-address=:9090"]
