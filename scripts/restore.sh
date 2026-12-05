#!/usr/bin/env bash
# `make restore` (T-49, ENF-25, CA-08): restore an encrypted backup into an ISOLATED database and
# check it, without touching the running stack.
#
# 1. Checks the backup's SHA-256 against its `.sha256` file.
# 2. Starts a throwaway PostgreSQL container (same image as the stack, no network at all, no
#    volume), removed when the script ends, whatever happens.
# 3. Streams `gpg --decrypt` into `pg_restore --exit-on-error`: the clear dump never touches the disk.
# 4. Compares the row count of every table with the backup's `.counts.tsv` (CA-08) and writes a
#    restore report (Markdown). Exit code 1 if anything differs or fails.
#
# The live database is never modified: putting a backup back into service is the manual
# procedure of docs/backup-restore.md (ENF-25, RTO ≤ 1 h).
#
# Usage: bash scripts/restore.sh [backup.dump.gpg]   (default: the latest backups/medicab-*.dump.gpg)
#        REPORT=path writes the report there (default: next to the backup).

set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/backup-lib.sh
source scripts/backup-lib.sh

# Keep in step with the `postgres` service of compose.yaml (an infra test checks it).
RESTORE_IMAGE=${RESTORE_IMAGE:-medicab/postgres:local}
RESTORE_DB=medicab_restore
RESTORE_USER=medicab
RTO_SECONDS=3600
started=$SECONDS

file=${1:-}
if [ -z "$file" ]; then
    file=$(find "$BACKUP_DIR" -maxdepth 1 -name 'medicab-*.dump.gpg' 2>/dev/null | sort | tail -n 1 || true)
    [ -n "$file" ] || die "aucune sauvegarde dans $BACKUP_DIR/ : lancez make backup."
fi
[ -f "$file" ] || die "sauvegarde introuvable : $file"
[ -f "$file.sha256" ] || die "empreinte manquante : $file.sha256"
[ -f "$file.counts.tsv" ] || die "inventaire des lignes manquant : $file.counts.tsv"
load_passphrase
command -v gpg >/dev/null || die "gpg introuvable (fourni par Git Bash sous Windows, paquet gnupg sous Linux)."

echo "Vérification de l'empreinte SHA-256 de $file ..."
expected=$(cut -d' ' -f1 <"$file.sha256" | tr -d '\r')
[ "$(sha256_of "$file")" = "$expected" ] ||
    die "empreinte SHA-256 différente : la sauvegarde $file est altérée."

echo "Démarrage d'une base isolée ($RESTORE_IMAGE, sans réseau) ..."
container="medicab-restore-$(date -u +%Y%m%d%H%M%S)-$$"
cleanup() { $DOCKER rm -f "$container" >/dev/null 2>&1 || true; }
trap cleanup EXIT
# Throwaway password, given through the environment (not argv); the container has no network.
POSTGRES_PASSWORD=$(LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 32 || true)
export POSTGRES_PASSWORD
$DOCKER run --detach --rm --name "$container" --network none \
    -e POSTGRES_USER="$RESTORE_USER" -e POSTGRES_DB="$RESTORE_DB" -e POSTGRES_PASSWORD \
    "$RESTORE_IMAGE" >/dev/null

# TCP readiness: the entrypoint's init-phase server listens on the socket only.
for _ in $(seq 1 60); do
    if $DOCKER exec "$container" pg_isready -q -h 127.0.0.1 -U "$RESTORE_USER" -d "$RESTORE_DB"; then
        ready=1
        break
    fi
    sleep 1
done
[ "${ready:-0}" = 1 ] || die "la base isolée n'a pas démarré en 60 s."

echo "Déchiffrement et restauration ..."
gpg_with_passphrase --decrypt "$file" |
    $DOCKER exec -i "$container" pg_restore --exit-on-error --no-owner \
        -U "$RESTORE_USER" -d "$RESTORE_DB" ||
    die "échec du déchiffrement ou de la restauration (mauvaise phrase secrète ou sauvegarde illisible)."

restored=$($DOCKER exec -i "$container" psql -X -q -v ON_ERROR_STOP=1 -U "$RESTORE_USER" \
    -d "$RESTORE_DB" -At -F "	" <<<"$COUNT_SQL" | tr -d '\r') ||
    die "impossible de compter les lignes de la base restaurée."

# Table-by-table comparison: `table<TAB>source<TAB>restored<TAB>OK|ÉCART`, absent side = "—".
comparison=$(awk -F '\t' -v OFS='\t' '
    $1 == "" { next }
    FILENAME == ARGV[1] { src[$1] = $2; next }
    { dst[$1] = $2 }
    END {
        for (t in src) all[t] = 1
        for (t in dst) all[t] = 1
        for (t in all) {
            s = (t in src) ? src[t] : "—"
            d = (t in dst) ? dst[t] : "—"
            print t, s, d, (s == d ? "OK" : "ÉCART")
        }
    }' <(tr -d '\r' <"$file.counts.tsv") <(printf '%s\n' "$restored") | sort)

tables=$(grep -c . <<<"$comparison" || true)
gaps=$(grep -c $'\tÉCART$' <<<"$comparison" || true)
rows=$(awk -F '\t' '{ s += $2 } END { print s + 0 }' "$file.counts.tsv")
duration=$((SECONDS - started))
if [ "$gaps" -eq 0 ] && [ "$tables" -gt 0 ]; then verdict="RÉUSSIE"; else verdict="ÉCHEC"; fi
if [ "$duration" -le "$RTO_SECONDS" ]; then rto="respecté"; else rto="dépassé"; fi

report=${REPORT:-$file.restore.md}
{
    echo "# Rapport de restauration MediCAB (CA-08)"
    echo
    echo "| Élément | Valeur |"
    echo "| --- | --- |"
    echo "| Date (UTC) | $(date -u '+%Y-%m-%d %H:%M:%S') |"
    echo "| Sauvegarde | \`$(basename "$file")\` |"
    echo "| Empreinte SHA-256 | vérifiée (\`$expected\`) |"
    echo "| Déchiffrement (gpg AES-256) et \`pg_restore --exit-on-error\` | réussis |"
    echo "| Environnement isolé | conteneur jetable \`$RESTORE_IMAGE\`, sans réseau, supprimé après la vérification |"
    echo "| Tables comparées | $tables (dont $gaps en écart) |"
    echo "| Lignes dans la sauvegarde | $rows |"
    echo "| Durée de la restauration | $duration s (RTO ≤ 1 h : $rto) |"
    echo "| **Verdict** | **$verdict** |"
    echo
    echo "## Nombre de lignes par table"
    echo
    echo "| Table | Sauvegarde | Restaurée | Contrôle |"
    echo "| --- | ---: | ---: | --- |"
    awk -F '\t' '{ printf "| `%s` | %s | %s | %s |\n", $1, $2, $3, $4 }' <<<"$comparison"
} >"$report"

echo "Rapport : $report"
echo "Restauration $verdict : $tables tables, $gaps écart(s), $duration s."
[ "$verdict" = "RÉUSSIE" ] || exit 1
