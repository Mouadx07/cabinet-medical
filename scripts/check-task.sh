#!/bin/sh
# `make check-task`: the per-task gate. Verifies precisely what changed since origin/v2 (commits +
# working tree + new files); CI runs everything from scratch on every push, and the full
# `make check` runs once a day and before tagging v1.0.0 (the coding conventions §9).
#   1. API drift check (it regenerates the client), only if the backend or the OpenAPI files changed;
#   2. pre-commit on the changed files (new files included);
#   3. in parallel: mypy (incremental cache), missing migrations, pytest of the touched backend
#      apps + common/tests (permission matrix, RG-30, error format are cross-cutting; the demo
#      seed suites, ~5 min, only when the seed code changed), pytest of
#      the touched ai-service modules, infra tests, ESLint on the changed files, tsc;
#   4. Vitest on its own (jsdom times out on a busy CPU): the specs related to the changed files,
#      the whole view kit (src/app/ui) if it changed.
# No coverage gates, no bundle size, no `slow` timing tests (CI and make check run them).
# On success writes the stamp .make-check.ok (scripts/check-stamp.sh, scope "make check-task").
# Usage: sh scripts/check-task.sh <venv python> <pre-commit command> <make command>
# CHECK_TASK_BASE overrides the base ref (default origin/v2).
set -u

VENV_PY=$1
PRE_COMMIT=$2
MAKE_CMD=${3:-make}
BASE_REF=${CHECK_TASK_BASE:-origin/v2}
WORKERS=${PYTEST_WORKERS:-4}

cd "$(git rev-parse --show-toplevel)"
START=$(date +%s)

if base=$(git merge-base "$BASE_REF" HEAD 2>/dev/null); then
  :
else
  echo "check-task : $BASE_REF introuvable, comparaison avec HEAD."
  base=HEAD
fi

# Every changed path (deletions included, for test selection) and the ones still on disk (lint).
changed=$( (git diff --name-only "$base" -- && git ls-files --others --exclude-standard) | LC_ALL=C sort -u)
present=$(printf '%s\n' "$changed" | while IFS= read -r f; do [ -n "$f" ] && [ -f "$f" ] && echo "$f"; done)

if [ -z "$changed" ]; then
  echo "check-task : aucun fichier modifié depuis $BASE_REF, rien à vérifier (la CI couvre ce code)."
  exit 0
fi
echo "check-task : $(printf '%s\n' "$changed" | wc -l | tr -d ' ') fichier(s) modifié(s) depuis $BASE_REF ($(git rev-parse --short "$base"))."

sh scripts/check-stamp.sh begin "make check-task"

add_word() { case " $1 " in *" $2 "*) echo "$1" ;; *) echo "${1:+$1 }$2" ;; esac; }

be_any=0 be_all=0 be_apps="" be_py=0 be_models=0 be_seed=0 api=0
ai_all=0 ai_tests="" ai_py=0
infra=0
fe_all=0 fe_roots="" fe_ui=0 fe_lint="" fe_ts=0 fe_contrast=0

for f in $changed; do
  case $f in
    backend/*)
      be_any=1
      rel=${f#backend/}
      top=${rel%%/*}
      case $f in *.py) be_py=1 ;; esac
      case $rel in */models.py | */migrations/*) be_models=1 ;; esac
      case $rel in common/seed*.py | common/management/commands/seed.py | common/tests/test_seed*.py) be_seed=1 ;; esac
      # The OpenAPI schema can only change with non-test backend code (or the schema itself).
      case $rel in */tests/* | tests_support/* | conftest.py) ;; *) api=1 ;; esac
      case $rel in
        config/* | tests_support/* | conftest.py | pyproject.toml | requirements*.txt)
          be_all=1 ;; # settings, fixtures, dependencies: every app depends on them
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
        eval/*) ai_tests=$(add_word "$ai_tests" "tests/test_eval.py") ;;
        app/* | prompts/* | tests/* | pyproject.toml | requirements*.txt) ai_all=1 ;;
      esac
      ;;
    infra/* | compose.yaml | .env.example | scripts/init-env.sh | scripts/backup*.sh | scripts/restore.sh | Makefile) infra=1 ;;
    frontend/*)
      rel=${f#frontend/}
      case $rel in
        src/app/core/api/*) api=1 ;; # generated client: drift check + tsc; CI runs the whole suite
        src/app/ui/*)
          fe_ui=1
          fe_roots=$(add_word "$fe_roots" "$rel") ;;
        src/app/*) fe_roots=$(add_word "$fe_roots" "$rel") ;;
        src/styles/* | src/styles.css) fe_contrast=1; fe_all=1 ;;
        ng-openapi-gen.json) api=1 ;;
        src/* | package.json | package-lock.json | angular.json | tsconfig*.json | vitest.config.ts) fe_all=1 ;;
      esac
      case $rel in
        src/app/core/api/*) ;;
        *.ts | *.html | *.mjs) [ -f "$f" ] && fe_lint=$(add_word "$fe_lint" "$rel") ;;
      esac
      case $rel in *.ts | tsconfig*.json | package*.json) fe_ts=1 ;; esac
      case $rel in scripts/check-contrast*) fe_contrast=1 ;; esac
      ;;
  esac
done
# common/tests holds the cross-cutting suites (permission matrix, RG-30, error format).
if [ $be_any = 1 ]; then be_apps=$(add_word "$be_apps" "common"); fi
# The demo seed suites (common/tests/test_seed*.py) take ~5 min: only when the seed changed.
seed_skip="'--ignore-glob=common/tests/test_seed*.py'"
[ $be_seed = 1 ] && seed_skip=""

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

report() {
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
  jobs_started=""
}

# 1. API drift first: it rewrites backend/openapi.yaml and the generated client.
if [ $api = 1 ]; then
  echo "==> api-client-check"
  sh scripts/check-api-drift.sh "$MAKE_CMD" || status=1
fi

# 2. pre-commit on the changed files: its fixers may rewrite files the tests then read.
echo "==> pre-commit (fichiers modifiés)"
# shellcheck disable=SC2086 # file lists are split on purpose (repo paths have no spaces).
if [ -n "$present" ]; then $PRE_COMMIT run --files $present || status=1; fi

# 3. Everything except Vitest, in parallel.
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
  bg pytest-backend sh -c "cd backend && $VENV_PY -m pytest -q --no-cov --reuse-db -n $WORKERS -m 'not slow' $seed_skip"
elif [ -n "$be_apps" ]; then
  bg pytest-backend sh -c "cd backend && $VENV_PY -m pytest -q --no-cov --reuse-db -n $WORKERS -m 'not slow' $seed_skip $be_apps"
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
if [ $fe_ts = 1 ] || [ $api = 1 ]; then
  bg tsc sh -c "cd frontend && npx tsc -p tsconfig.app.json --noEmit && npx tsc -p tsconfig.spec.json --noEmit"
fi
if [ $fe_contrast = 1 ]; then
  bg contrast sh -c "cd frontend && npm run --silent check:contrast"
fi

wait
report

# 4. Vitest alone, on the related specs (no coverage).
if [ $fe_all = 1 ]; then
  echo "==> vitest (toute la suite)"
  (cd frontend && npx ng test --watch=false) || status=1
elif [ -n "$fe_roots" ]; then
  # shellcheck disable=SC2086
  specs=$(cd frontend && node scripts/related-specs.mjs $fe_roots)
  [ $fe_ui = 1 ] && specs=$(printf '%s\n%s\n' "$specs" "src/app/ui")
  specs=$(printf '%s\n' "$specs" | sed '/^$/d' | LC_ALL=C sort -u)
  if [ -n "$specs" ]; then
    includes=""
    for s in $specs; do includes="$includes --include $s"; done
    echo "==> vitest ($(printf '%s\n' "$specs" | wc -l | tr -d ' ') spec(s) / dossier(s) concerné(s))"
    # shellcheck disable=SC2086
    (cd frontend && npx ng test --watch=false $includes) || status=1
  fi
fi

elapsed=$(($(date +%s) - START))
if [ $status = 0 ]; then
  sh scripts/check-stamp.sh commit
  echo "check-task : OK en ${elapsed} s."
  sh scripts/check-stamp.sh status
else
  echo "check-task : ÉCHEC en ${elapsed} s (pas de tampon)."
fi
exit $status
