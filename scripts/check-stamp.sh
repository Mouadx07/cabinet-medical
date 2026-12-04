#!/bin/sh
# Stamp of the last green `make check` or `make check-task` (.make-check.ok, git-ignored).
# It records the code that was checked: HEAD sha + a hash of `git diff HEAD` (and of the
# untracked, non-ignored files, so a new file also makes the stamp stale), which check wrote it
# (scope), plus whether `make e2e` passed on that same code.
#
# Usage: sh scripts/check-stamp.sh begin [scope]|commit|e2e|status
#   begin   remove the stamp and remember the code about to be checked (start of make check);
#           scope names the check (default "make check", "make check-task" for check-task)
#   commit  write the stamp for the code remembered by `begin` (end of a green check)
#   e2e     record that make e2e passed on the current code
#   status  print STAMP VALID / STAMP STALE / NO STAMP (exit 0 / 1 / 2)
set -eu

cd "$(git rev-parse --show-toplevel)"
STAMP=.make-check.ok
PENDING=.make-check.pending
E2E=.make-e2e.ok

head_sha() { git rev-parse HEAD; }

diff_hash() {
  {
    git diff HEAD --binary
    git ls-files --others --exclude-standard | LC_ALL=C sort | while IFS= read -r file; do
      printf '%s ' "$file"
      git hash-object -- "$file"
    done
  } | git hash-object --stdin
}

# "head=<sha> diff=<hash>": the code the stamp refers to.
fingerprint() { printf 'head=%s diff=%s\n' "$(head_sha)" "$(diff_hash)"; }

field() { sed -n "s/^$1=//p" "$2" | head -n 1; }

case "${1:-status}" in
  begin)
    rm -f "$STAMP"
    { fingerprint; echo "scope=${2:-make check}"; } >"$PENDING"
    ;;
  commit)
    [ -f "$PENDING" ] || { echo "check-stamp: 'begin' manquant" >&2; exit 1; }
    code=$(head -n 1 "$PENDING")
    scope=$(field scope "$PENDING")
    e2e=not-run
    if [ -f "$E2E" ] && [ "$(cat "$E2E")" = "$code" ]; then e2e=passed; fi
    {
      echo "$code" | tr ' ' '\n'
      echo "e2e=$e2e"
      echo "scope=${scope:-make check}"
      echo "checked_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    } >"$STAMP"
    rm -f "$PENDING"
    if [ "$(fingerprint)" != "$code" ]; then
      echo "Attention : le code a changé pendant ${scope:-make check} ; le tampon est déjà périmé."
    fi
    ;;
  e2e)
    code=$(fingerprint)
    echo "$code" >"$E2E"
    if [ -f "$STAMP" ] && [ "head=$(field head "$STAMP") diff=$(field diff "$STAMP")" = "$code" ]; then
      sed 's/^e2e=.*/e2e=passed/' "$STAMP" >"$STAMP.tmp" && mv "$STAMP.tmp" "$STAMP"
    fi
    ;;
  status)
    if [ ! -f "$STAMP" ]; then
      echo "NO STAMP (lancez make check)"
      exit 2
    fi
    e2e=$(field e2e "$STAMP")
    checked=$(field checked_at "$STAMP")
    scope=$(field scope "$STAMP")
    scope=${scope:-make check}
    if [ "$(field head "$STAMP")" != "$(head_sha)" ]; then
      echo "STAMP STALE (HEAD a changé depuis le $scope du $checked)"
      exit 1
    fi
    if [ "$(field diff "$STAMP")" != "$(diff_hash)" ]; then
      echo "STAMP STALE (fichiers modifiés depuis le $scope du $checked)"
      exit 1
    fi
    echo "STAMP VALID ($scope du $checked, e2e: $e2e)"
    ;;
  *)
    echo "usage: sh scripts/check-stamp.sh begin [scope]|commit|e2e|status" >&2
    exit 64
    ;;
esac
