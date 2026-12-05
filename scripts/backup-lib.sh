# Shared helpers of scripts/backup.sh and scripts/restore.sh (T-49, ENF-24, ENF-25, CA-08).
# Sourced, never run. Bash only (pipefail).

# The Docker CLI and Compose command, overridable by the tests (fake docker).
DOCKER=${DOCKER:-docker}
COMPOSE=${COMPOSE:-docker compose}
BACKUP_DIR=${BACKUP_DIR:-backups}
ENV_FILE=${ENV_FILE:-.env}
# Git Bash: never rewrite arguments that look like paths before they reach docker.exe.
export MSYS_NO_PATHCONV=1
# Git Bash's gpg only understands a POSIX home directory (/c/..., not C:/...).
if [ -n "${GNUPGHOME:-}" ] && command -v cygpath >/dev/null; then
    GNUPGHOME=$(cygpath -u "$GNUPGHOME")
    export GNUPGHOME
fi

die() {
    echo "$(basename "$0") : $*" >&2
    exit 1
}

# BACKUP_PASSPHRASE from the environment, else from .env. Never printed, never in argv.
load_passphrase() {
    if [ -z "${BACKUP_PASSPHRASE:-}" ] && [ -f "$ENV_FILE" ]; then
        BACKUP_PASSPHRASE=$(grep -E '^BACKUP_PASSPHRASE=' "$ENV_FILE" | tail -n 1 | cut -d= -f2- | tr -d '\r')
    fi
    [ -n "${BACKUP_PASSPHRASE:-}" ] ||
        die "BACKUP_PASSPHRASE vide : renseignez-la dans $ENV_FILE (make env la génère)."
}

# gpg with the passphrase on file descriptor 3 (not in argv), no agent cache: a wrong
# passphrase must fail even right after a successful encryption.
gpg_with_passphrase() {
    gpg --batch --quiet --yes --no-symkey-cache --pinentry-mode loopback --passphrase-fd 3 "$@" \
        3<<<"$BACKUP_PASSPHRASE"
}

# Exact row count of every base table outside the system schemas, one `schema.table<TAB>count`
# line per table, sorted. Counts only: no clinical content leaves the database.
COUNT_SQL="SELECT table_schema || '.' || table_name, \
(xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text \
FROM information_schema.tables \
WHERE table_type = 'BASE TABLE' AND table_schema NOT IN ('pg_catalog', 'information_schema') \
ORDER BY 1;"

sha256_of() {
    sha256sum "$1" | cut -d' ' -f1
}
