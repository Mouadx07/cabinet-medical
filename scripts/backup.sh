#!/usr/bin/env bash
# `make backup` (T-49, ENF-24, D-56): encrypted on-demand backup of the MediCAB database.
#
# - pg_dump (custom format) runs in the `postgres` service of the Compose stack and is streamed
#   straight into gpg (AES-256, BACKUP_PASSPHRASE): the clear dump never touches the disk.
# - Next to `backups/medicab-<UTC>.dump.gpg`: `.sha256` (integrity) and `.counts.tsv` (row count
#   of every table, the reference of the restore check, CA-08). Counts only, no clinical data.
# - The counts are taken before and after the dump; if they differ, the database changed during
#   the backup, the files are removed and the backup fails (run it again).
#
# Usage: bash scripts/backup.sh   (run from the repository root; `make backup`)

set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/backup-lib.sh
source scripts/backup-lib.sh

load_passphrase
command -v gpg >/dev/null || die "gpg introuvable (fourni par Git Bash sous Windows, paquet gnupg sous Linux)."

running=$($COMPOSE ps --status running --services 2>/dev/null || true)
grep -qx postgres <<<"$running" ||
    die "le service postgres n'est pas démarré : lancez make up."

counts() {
    $COMPOSE exec -T postgres sh -c \
        'psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -F "	"' \
        <<<"$COUNT_SQL"
}

mkdir -p "$BACKUP_DIR"
umask 077
stamp=$(date -u +%Y%m%dT%H%M%SZ)
file="$BACKUP_DIR/medicab-$stamp.dump.gpg"
cleanup() { rm -f "$file" "$file.sha256" "$file.counts.tsv" "$file.counts.after"; }
trap 'cleanup' ERR INT TERM

echo "Sauvegarde de la base vers $file ..."
counts >"$file.counts.tsv"
$COMPOSE exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom' |
    gpg_with_passphrase --symmetric --cipher-algo AES256 --output "$file"
counts >"$file.counts.after"

if ! cmp -s "$file.counts.tsv" "$file.counts.after"; then
    cleanup
    die "la base a été modifiée pendant la sauvegarde : relancez make backup quand l'application est au repos."
fi
rm -f "$file.counts.after"
[ -s "$file" ] || { cleanup; die "sauvegarde vide."; }

printf '%s  %s\n' "$(sha256_of "$file")" "$(basename "$file")" >"$file.sha256"
trap - ERR INT TERM

tables=$(wc -l <"$file.counts.tsv" | tr -d ' ')
rows=$(awk -F '\t' '{ s += $2 } END { print s + 0 }' "$file.counts.tsv")
echo "Sauvegarde chiffrée : $file ($tables tables, $rows lignes)."
echo "Vérifiez-la avec : make restore BACKUP=$file"
