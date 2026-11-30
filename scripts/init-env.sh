#!/bin/sh
# Create and complete `.env` so that a fresh clone starts with `make up` (OBJ-08, ENF-08).
#
# - Copies `.env.example` to `.env` when `.env` does not exist.
# - Appends every key of `.env.example` that `.env` lacks (new settings after a pull).
# - Fills every EMPTY secret (key ending in SECRET_KEY, PASSWORD, TOKEN or PASSPHRASE) with
#   64 random alphanumeric characters. Alphanumeric only: no `$` for Compose interpolation.
# - Never overwrites a value that is already set; comments and order are kept.
#
# Usage: sh scripts/init-env.sh [example-file] [target-file]
# POSIX sh only (Git Bash on Windows, any Linux/macOS shell): no Python needed on the host.

set -eu

EXAMPLE=${1:-.env.example}
TARGET=${2:-.env}
CR=$(printf '\r')

if [ ! -f "$EXAMPLE" ]; then
    echo "init-env: $EXAMPLE introuvable." >&2
    exit 1
fi

if [ ! -f "$TARGET" ]; then
    cp "$EXAMPLE" "$TARGET"
    echo "init-env: $TARGET créé à partir de $EXAMPLE."
fi

random_secret() {
    LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 64
}

is_secret() {
    case "$1" in
        *SECRET_KEY | *PASSWORD | *TOKEN | *PASSPHRASE) return 0 ;;
        *) return 1 ;;
    esac
}

key_of() {
    # Prints the key of a `KEY=value` line, nothing for comments and blank lines.
    case "$1" in
        '#'* | '') ;;
        *=*) printf '%s' "${1%%=*}" ;;
    esac
}

# 1. Keys present in the example but missing from the target.
added=0
while IFS= read -r line || [ -n "$line" ]; do
    line=${line%"$CR"}
    key=$(key_of "$line")
    [ -n "$key" ] || continue
    if ! grep -q "^$key=" "$TARGET"; then
        # Make sure the file ends with a newline before appending.
        if [ -s "$TARGET" ] && [ "$(tail -c 1 "$TARGET" | od -An -c | tr -d ' ')" != '\n' ]; then
            printf '\n' >>"$TARGET"
        fi
        printf '%s\n' "$line" >>"$TARGET"
        added=$((added + 1))
    fi
done <"$EXAMPLE"
[ "$added" -eq 0 ] || echo "init-env: $added variable(s) ajoutée(s) depuis $EXAMPLE."

# 2. Empty secrets get a random value; everything else is copied as is.
tmp="$TARGET.tmp.$$"
trap 'rm -f "$tmp"' EXIT
filled=0
while IFS= read -r line || [ -n "$line" ]; do
    key=$(key_of "${line%"$CR"}")
    if [ -n "$key" ] && [ "${line%"$CR"}" = "$key=" ] && is_secret "$key"; then
        printf '%s=%s\n' "$key" "$(random_secret)" >>"$tmp"
        filled=$((filled + 1))
    else
        printf '%s\n' "$line" >>"$tmp"
    fi
done <"$TARGET"

if [ "$filled" -gt 0 ]; then
    mv "$tmp" "$TARGET"
    echo "init-env: $filled secret(s) généré(s) dans $TARGET."
fi
