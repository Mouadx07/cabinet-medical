# Grafana of the optional `monitoring` profile (T-64, ENF-26, D-66), rebuilt with the OS fixes
# and scanned by Trivy like the other images (ENF-09, D-38, D-58).
# Alpine's `grafana` package (12.4), not the upstream grafana/grafana image: on 22 Dec 2026
# the newest upstream tag (13.3.3) still shipped Go binaries (grafana and its bundled
# plugins) with HIGH findings that have a fix, while Alpine rebuilds its Go packages with the
# patched toolchain. The upgrade layer picks up later rebuilds.
FROM alpine:3.24.4

# OS_PATCH_DATE: CI passes the build date so the cached upgrade layer (BuildKit `type=gha`)
# is rebuilt at least once a day and picks up fixes published since (ENF-09).
ARG OS_PATCH_DATE
RUN apk update && apk upgrade --no-cache \
    && apk add --no-cache 'grafana~12.4' 'grafana-frontend~12.4'

# Provisioning (datasource + dashboard) baked into the image: no bind mount, not editable.
COPY provisioning/ /etc/grafana/provisioning/
COPY dashboards/ /usr/share/medicab/dashboards/
COPY --chmod=0755 entrypoint.sh /usr/local/bin/medicab-grafana
# Empty folders Grafana expects (no plugin, no alerting provisioning): their absence is logged
# as an error at every start (DoD: no errors in server logs).
RUN mkdir -p /var/lib/grafana/plugins /etc/grafana/provisioning/plugins \
        /etc/grafana/provisioning/alerting \
    && chown -R grafana:grafana /var/lib/grafana

ENV GF_PATHS_DATA=/var/lib/grafana \
    GF_PATHS_LOGS=/var/lib/grafana/log \
    GF_PATHS_PLUGINS=/var/lib/grafana/plugins \
    GF_PATHS_PROVISIONING=/etc/grafana/provisioning

USER grafana
WORKDIR /usr/share/grafana
EXPOSE 3000
ENTRYPOINT ["/usr/local/bin/medicab-grafana"]
