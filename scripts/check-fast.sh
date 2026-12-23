#!/bin/sh
# `make check-fast`: quick feedback on what changed since origin/main (commits + working tree +
# new files). Not a substitute for `make check`: no coverage gates, no bundle size, no API
# drift check, no `slow` timing tests, no stamp.
# Usage: sh scripts/check-fast.sh <venv python> <pre-commit command>
set -u

VENV_PY=$1
PRE_COMMIT=$2
BASE_REF=${CHECK_FAST_BASE:-origin/main}

cd "$(git rev-parse --show-toplevel)"
ROOT=$(pwd)

if base=$(git merge-base "$BASE_REF" HEAD 2>/dev/null); then
  :
else
  echo "check-fast : $BASE_REF introuvable, comparaison avec HEAD."
  base=HEAD
fi

# Every changed path (deletions included, for test selection) and the ones still on disk (lint).
changed=$( (git diff --name-only "$base" -- && git ls-files --others --exclude-standard) | LC_ALL=C sort -u)
present=$(printf '%s\n' "$changed" | while IFS= read -r f; do [ -n "$f" ] && [ -f "$f" ] && echo "$f"; done)

if [ -z "$changed" ]; then
  echo "check-fast : aucun fichier modifié depuis $BASE_REF."
  exit 0
fi
echo "check-fast : $(printf '%s\n' "$changed" | wc -l | tr -d ' ') fichier(s) modifié(s) depuis $BASE_REF ($(git rev-parse --short "$base"))."

be_all=0 be_apps="" be_py=0 be_models=0
ai_all=0 ai_tests="" ai_py=0
infra=0
fe_all=0 fe_dirs="" fe_lint=""

add_word() { case " $1 " in *" $2 "*) echo "$1" ;; *) echo "${1:+$1 }$2" ;; esac; }

for f in $changed; do
  case $f in
    backend/*)
      rel=${f#backend/}
      top=${rel%%/*}
      case $f in *.py) be_py=1 ;; esac
      case $rel in */models.py | */migrations/*) be_models=1 ;; esac
      case $rel in
        config/* | common/* | tests_support/* | conftest.py | pyproject.toml | requirements*.txt)
          be_all=1 ;;
        */*)
          if [ -d "backend/$top/tests" ]; then be_apps=$(add_word "$be_apps" "$top"); fi ;;
      esac
      ;;
    ai-service/*)
      rel=${f#ai-service/}
      case $f in *.py) ai_py=1 ;; esac
      case $rel in
        tests/test_*.py) [ -f "$f" ] && ai_tests=$(add_word "$ai_tests" "$rel") ;;
        app/*.py)
          mod=$(basename "$rel" .py)
          matches=$(cd ai-service && ls tests/test_"$mod"*.py 2>/dev/null)
          if [ -n "$matches" ]; then
            for t in $matches; do ai_tests=$(add_word "$ai_tests" "$t"); done
          else
            ai_all=1
          fi
          ;;
        app/* | tests/* | pyproject.toml | requirements*.txt) ai_all=1 ;;
      esac
      ;;
    infra/* | compose.yaml | .env.example | scripts/init-env.sh) infra=1 ;;
    frontend/*)
      rel=${f#frontend/}
      case $rel in
        src/app/core/api/*) ;; # generated client: covered by make check (drift + full suite)
        src/app/*)
          # The specs of the changed file's folder (and its sub-folders), when it has any.
          dir=$(dirname "$rel")
          if [ -d "frontend/$dir" ] && [ -n "$(find "frontend/$dir" -name '*.spec.ts' | head -n 1)" ]; then
            fe_dirs=$(add_word "$fe_dirs" "$dir")
          fi
          ;;
        src/* | package.json | package-lock.json | angular.json | tsconfig*.json) fe_all=1 ;;
      esac
      case $rel in
        src/app/core/api/*) ;;
        *.ts | *.html | *.mjs) [ -f "$f" ] && fe_lint=$(add_word "$fe_lint" "$rel") ;;
      esac
      ;;
  esac
done

LOGS=$(mktemp -d)
trap 'rm -rf "$LOGS"' EXIT
status=0
jobs_started=""

# Run a step in the background; its output is printed in one block when it ends.
bg() {
  name=$1
  shift
  ("$@" >"$LOGS/$name.log" 2>&1; echo $? >"$LOGS/$name.rc") &
  jobs_started="$jobs_started $name"
}

# 1. pre-commit on the changed files first: its fixers may rewrite files the tests then read.
echo "==> pre-commit (fichiers modifiés)"
# shellcheck disable=SC2086 # file lists are split on purpose (repo paths have no spaces).
if [ -n "$present" ]; then $PRE_COMMIT run --files $present || status=1; fi

# 2. Everything else in parallel.
if [ $be_py = 1 ] || [ $be_all = 1 ]; then
  bg mypy-backend sh -c "cd backend && $VENV_PY -m mypy ."
fi
if [ $be_models = 1 ]; then
  bg migrations sh -c "cd backend && $VENV_PY manage.py makemigrations --check --dry-run --settings=config.settings.test"
fi
if [ $ai_py = 1 ] || [ $ai_all = 1 ]; then
  bg mypy-ai sh -c "cd ai-service && $VENV_PY -m mypy ."
fi

if [ $be_all = 1 ]; then
  bg pytest-backend sh -c "cd backend && $VENV_PY -m pytest -q --no-cov --reuse-db -n ${PYTEST_WORKERS:-4} -m \"not slow\""
elif [ -n "$be_apps" ]; then
  bg pytest-backend sh -c "cd backend && $VENV_PY -m pytest -q --no-cov --reuse-db -n ${PYTEST_WORKERS:-4} -m \"not slow\" $be_apps"
fi

if [ $ai_all = 1 ]; then
  bg pytest-ai sh -c "cd ai-service && $VENV_PY -m pytest -q --no-cov"
elif [ -n "$ai_tests" ]; then
  bg pytest-ai sh -c "cd ai-service && $VENV_PY -m pytest -q --no-cov $ai_tests"
fi

if [ $infra = 1 ]; then
  bg pytest-infra sh -c "cd infra && ../backend/$VENV_PY -m pytest -q"
fi

if [ -n "$fe_lint" ]; then
  bg eslint sh -c "cd frontend && npx eslint $fe_lint"
fi
if [ $fe_all = 1 ]; then
  bg vitest sh -c "cd frontend && npx ng test --watch=false"
elif [ -n "$fe_dirs" ]; then
  includes=""
  for d in $fe_dirs; do includes="$includes --include $d"; done
  bg vitest sh -c "cd frontend && npx ng test --watch=false $includes"
fi

wait
for name in $jobs_started; do
  rc=$(cat "$LOGS/$name.rc" 2>/dev/null || echo 1)
  if [ "$rc" = 0 ]; then
    echo "==> $name : OK"
  else
    echo "==> $name : ÉCHEC"
    cat "$LOGS/$name.log"
    status=1
  fi
done

[ -z "$jobs_started" ] && echo "check-fast : aucun test concerné par ces fichiers."
if [ $status = 0 ]; then
  echo "check-fast : OK ($ROOT). Lancez make check avant de committer."
else
  echo "check-fast : ÉCHEC."
fi
exit $status
