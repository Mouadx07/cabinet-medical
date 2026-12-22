# MediCAB commands (the coding conventions §4, cahier §12.2).
# T-01: lint/check run pre-commit. T-02: backend venv, tests and type checks.
# T-03: frontend install, lint (ESLint + tsc), tests (Vitest + coverage) and bundle size.
# T-04: AI service venv, tests (pytest + respx, coverage) and type checks.
# T-05: Docker Compose stack (up, dev, down, logs) and infra tests.
# T-06/T-07: generated API client + drift check, Playwright smoke (make e2e, full suite in T-47).
# T-25: deterministic demo seed. T-36: eval-ai. T-49: backup and restore.
# Faster quality gates: check runs its steps in parallel (pytest-xdist, reused test databases)
# and writes a stamp; check-fast checks only what changed; CI still runs everything from scratch.
# Verification flow (the coding conventions §9): check-task per task (what changed, precisely, + stamp), CI is
# the full gate on every push, the full `make check` runs once a day and before tagging v1.0.0.

PYTHON ?= python
PRE_COMMIT := $(PYTHON) -m pre_commit

# Python 3.12 virtualenvs in backend/.venv and ai-service/.venv.
ifeq ($(OS),Windows_NT)
  PY312 ?= py -3.12
  VENV_PY := .venv/Scripts/python
  # WeasyPrint (PDF) loads Pango from MSYS2 on Windows (README: prerequisites).
  WEASYPRINT_DLL_DIRECTORIES ?= C:/msys64/ucrt64/bin
  export WEASYPRINT_DLL_DIRECTORIES
else
  PY312 ?= python3.12
  VENV_PY := .venv/bin/python
endif

# Throwaway PostgreSQL for the tests, bound to 127.0.0.1 only. Kept apart from the Compose
# stack on purpose: tests never touch the stack's data, and the stack publishes no DB port (D-28).
TEST_DB := medicab-test-db
TEST_DB_PORT := 55432

# pytest-xdist workers, and test databases kept between local runs (CI: PYTEST_DB=--create-db).
# A fixed 4 workers, not `-n auto`: with the other check steps running at the same time, one
# worker per core starves them and timing-sensitive tests fail. Override with PYTEST_WORKERS.
PYTEST_WORKERS ?= 4
PYTEST_XDIST ?= -n $(PYTEST_WORKERS)
PYTEST_DB ?= --reuse-db

# Compose stack (compose.yaml) and its development override with hot reload.
# GPU (T-51, D-59): when `nvidia-smi` works on the host, every stack command adds
# infra/compose/gpu.yml (CUDA build of the ai-service + NVIDIA reservation); otherwise the
# CPU-only compose.yaml runs unchanged. Force with `make up GPU=1` or `make up GPU=0`.
ifeq ($(origin GPU),undefined)
  GPU := $(shell nvidia-smi -L >/dev/null 2>&1 && echo 1 || echo 0)
endif
GPU_COMPOSE := $(if $(filter 1,$(GPU)),-f infra/compose/gpu.yml,)
COMPOSE := docker compose -f compose.yaml $(GPU_COMPOSE)
COMPOSE_DEV := docker compose -f compose.yaml -f infra/compose/dev.yml $(GPU_COMPOSE)
# Supervision (T-64, ENF-26, D-66): `make up MONITORING=1` (or `make dev MONITORING=1`) adds the
# compose profile `monitoring` (Prometheus + Grafana on 127.0.0.1:3000); off by default, so
# `make up` starts exactly the usual stack. `make down` always stops the profile too.
MONITORING ?= 0
MONITORING_PROFILE := $(if $(filter 1,$(MONITORING)),--profile monitoring,)

.DEFAULT_GOAL := help
.PHONY: help env up dev down logs seed test test-db test-backend test-ai test-infra test-frontend venv fe-install bundle-size e2e e2e-venv lint lint-hooks lint-types-backend lint-types-ai lint-migrations lint-frontend api-client api-client-check check check-begin check-all test-backend-slow check-fast check-task check-stamp eval-ai eval-dictation backup restore hooks reminders train-noshow perf-up perf lighthouse traceability screenshots

help: ## List the available commands
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*## "}; {printf "  %-12s %s\n", $$1, $$2}'

hooks: ## Install the git hooks (pre-commit + commit-msg)
	$(PRE_COMMIT) install --hook-type pre-commit --hook-type commit-msg

venv: ## Create backend/.venv and ai-service/.venv (Python 3.12) with their dependencies
	cd backend && $(PY312) -m venv .venv && $(VENV_PY) -m pip install -r requirements-dev.txt
	cd ai-service && $(PY312) -m venv .venv && $(VENV_PY) -m pip install -r requirements-dev.txt

# Frontend dependencies: reinstalled only when package-lock.json changes.
FE_STAMP := frontend/node_modules/.install-stamp

$(FE_STAMP): frontend/package-lock.json
	cd frontend && npm ci
	@touch $(FE_STAMP)

fe-install: $(FE_STAMP) ## Install frontend dependencies (npm ci)

lint: lint-hooks lint-types-backend lint-types-ai lint-migrations lint-frontend ## Lint, format check, types and missing migrations

# The lint steps, separate so `make -j` runs them in parallel. mypy keeps its incremental cache
# (.mypy_cache) between runs.
lint-hooks:
	$(PRE_COMMIT) run --all-files
lint-types-backend:
	cd backend && $(VENV_PY) -m mypy .
lint-types-ai:
	cd ai-service && $(VENV_PY) -m mypy .
lint-migrations: test-db
	cd backend && $(VENV_PY) manage.py makemigrations --check --dry-run --settings=config.settings.test
lint-frontend: $(FE_STAMP)
	cd frontend && npm run lint

bundle-size: $(FE_STAMP) ## Production build + initial bundle <= 500 KB gzip (ENF-15)
	cd frontend && npm run build && npm run check:bundle

# Full gate: once a day and before tagging v1.0.0 (CI runs the same on every push). Lint, tests
# with coverage gates, bundle size, API drift: the API drift check first (it rewrites the generated client the other
# steps read), then lint, backend, AI service, infra and bundle size in parallel (CHECK_JOBS at a
# time, output grouped per step), then the frontend tests and the timing tests, each on its own
# (Vitest in jsdom and the response-time tests both time out on a busy CPU). On success the
# stamp .make-check.ok records the code that was checked (scripts/check-stamp.sh).
CHECK_JOBS ?= 2

.NOTPARALLEL: check
check: check-begin api-client-check ## Full gate (daily, before v1.0.0): lint + test + bundle size + API drift, then stamp
	@$(MAKE) --no-print-directory -j$(CHECK_JOBS) --output-sync=target check-all
	@$(MAKE) --no-print-directory test-frontend
	@$(MAKE) --no-print-directory test-backend-slow
	@sh scripts/check-stamp.sh commit
	@sh scripts/check-stamp.sh status

check-begin:
	@sh scripts/check-stamp.sh begin

check-all: lint test-backend test-ai test-infra bundle-size

check-fast: test-db $(FE_STAMP) ## Quick check of what changed since origin/v2 (no coverage gates, no stamp)
	@sh scripts/check-fast.sh "$(VENV_PY)" "$(PRE_COMMIT)"

check-task: test-db $(FE_STAMP) ## Per-task gate: lint, types and tests of what changed since origin/v2, then stamp
	@sh scripts/check-task.sh "$(VENV_PY)" "$(PRE_COMMIT)" "$(MAKE)"

check-stamp: ## Is the last green make check / check-task still valid? (STAMP VALID / STAMP STALE / NO STAMP)
	@sh scripts/check-stamp.sh status

env: ## Create .env from .env.example and generate its empty secrets (never overwrites)
	@sh scripts/init-env.sh .env.example .env

up: env ## Build and start the full stack (https://localhost)
	@mkdir -p backups
	$(COMPOSE) $(MONITORING_PROFILE) up -d --build --wait --remove-orphans
	@echo "MediCAB : https://localhost | Mailpit : http://127.0.0.1:8025$(if $(MONITORING_PROFILE), | Grafana : http://127.0.0.1:3000,)"

dev: env ## Start the stack with hot reload (backend, AI service, Angular dev server)
	@mkdir -p backups
	$(COMPOSE_DEV) $(MONITORING_PROFILE) up -d --build --wait --remove-orphans
	@echo "MediCAB (dev) : https://localhost | Mailpit : http://127.0.0.1:8025$(if $(MONITORING_PROFILE), | Grafana : http://127.0.0.1:3000,)"

down: ## Stop the full stack, supervision included (data volumes are kept)
	$(COMPOSE_DEV) --profile monitoring down --remove-orphans

logs: ## Follow the logs of the stack
	$(COMPOSE_DEV) logs -f --tail=100

# `run` (not `exec`): a fresh container reads DEMO_PASSWORD from the current .env, and the dev
# override mounts the current backend code. The stack must be up (`make up` or `make dev`).
# Agenda reference day (D-49): `make seed SEED_TODAY=2026-12-11`; empty = today (Casablanca).
SEED_TODAY ?=
seed: env ## Purge leftover test accounts, then load deterministic fictitious data (accounts, settings, 200 patients, agenda around SEED_TODAY)
	$(if $(SEED_TODAY),SEED_TODAY=$(SEED_TODAY) ,)$(COMPOSE_DEV) run --rm --no-deps backend python manage.py seed --reset

# EF-74 (T-62, D-65): train the no-show forecast on the finished appointments; the model is
# published to the `ml-models` volume only if it beats the baseline. The stack must be up.
train-noshow: env ## Train the no-show forecast (published only if it beats the baseline) + report
	$(COMPOSE_DEV) run --rm --no-deps backend python manage.py train_noshow
	MSYS_NO_PATHCONV=1 $(COMPOSE_DEV) run --rm -T --no-deps --entrypoint cat backend /ml-models/reports/prevision-absences.md > docs/reports/prevision-absences.md.tmp
	mv docs/reports/prevision-absences.md.tmp docs/reports/prevision-absences.md
	@echo "Rapport : docs/reports/prevision-absences.md"

# EF-66 (T-56): the 18:00 beat job, run now in the Celery worker container (demo: Mailpit).
reminders: ## Send tomorrow's appointment e-mail reminders now (consenting patients; see Mailpit)
	$(COMPOSE) exec worker python manage.py send_reminders

test-db: ## Start the test PostgreSQL 16 on 127.0.0.1:55432 (separate from the stack; left running)
	@sh scripts/test-db.sh $(TEST_DB) $(TEST_DB_PORT)

test: test-backend test-backend-slow test-ai test-infra test-frontend ## Unit and API tests with coverage (backend, AI service, frontend)

# Backend: the suite in parallel with its coverage gate, then the `slow` timing tests (EF-14
# search < 300 ms on 10 000 patients) on their own, so other workers do not skew the timings.
test-backend: test-db
	cd backend && $(VENV_PY) -m pytest $(PYTEST_XDIST) $(PYTEST_DB) -m "not slow"
test-backend-slow: test-db
	cd backend && $(VENV_PY) -m pytest $(PYTEST_DB) -m slow --no-cov
test-ai:
	cd ai-service && $(VENV_PY) -m pytest $(PYTEST_XDIST)
test-infra:
	cd infra && ../backend/$(VENV_PY) -m pytest
test-frontend: $(FE_STAMP)
	cd frontend && npm run test:ci

# Playwright (Python) tests against the running stack (`make up` first). E2E_BASE_URL overrides
# the target. T-47: one journey per role, the Ollama outage (CA-06) and axe-core on every screen
# at 768 and 1440 px (CA-12); axe-core is pinned in e2e/package.json.
E2E_BASE_URL ?= https://localhost

e2e-venv: ## Create e2e/.venv with Playwright and its Chromium, and install axe-core
	cd e2e && $(PY312) -m venv .venv && $(VENV_PY) -m pip install -r requirements.txt
	cd e2e && $(VENV_PY) -m playwright install chromium
	cd e2e && npm ci --ignore-scripts --no-fund --no-audit

e2e: ## Playwright end-to-end + axe-core against the running stack
	cd e2e && E2E_BASE_URL=$(E2E_BASE_URL) $(VENV_PY) -m pytest
	@sh scripts/check-stamp.sh e2e

# T-60 (L-11): screenshots of the user guide, from the running stack with fresh demo data
# (make seed, make train-noshow first). Written to docs/guide/img/.
screenshots: ## Capture the user-guide screenshots per role (stack up, fresh seed)
	cd e2e && E2E_BASE_URL=$(E2E_BASE_URL) $(VENV_PY) screenshots.py

# T-60 (L-09): requirement ID -> tests, generated from the test names (the coding conventions §8).
traceability: ## Generate the traceability matrix docs/reports/tracabilite.md
	$(PY312) scripts/traceability.py

# T-58 (cahier §8.3, CA-11): performance. The perf stack is the production stack on its own
# PostgreSQL volume (infra/compose/perf.yml), loaded with the demo seed and the perf dataset
# (10 000 patients, 50 000 appointments, 30 000 consultations); `make up` switches back to the
# demo volume. `make perf`: k6, 20 API users + 2 browser users, thresholds ENF-11 to ENF-14 and
# ENF-16 (e2e/perf/load.js). `make lighthouse`: Lighthouse CI, ENF-17 (e2e/perf/lighthouse.py).
COMPOSE_PERF := docker compose -f compose.yaml -f infra/compose/perf.yml $(GPU_COMPOSE)
K6_IMAGE ?= grafana/k6:1.8.3-with-browser
DURATION ?= 3m
perf-up: env ## Perf stack (own DB volume) with the demo seed and the perf dataset (cahier §8.3)
	@mkdir -p backups
	$(COMPOSE_PERF) up -d --build --wait --remove-orphans
	$(if $(SEED_TODAY),SEED_TODAY=$(SEED_TODAY) ,)$(COMPOSE_PERF) run --rm --no-deps backend python manage.py seed --reset
	$(if $(SEED_TODAY),SEED_TODAY=$(SEED_TODAY) ,)$(COMPOSE_PERF) run --rm --no-deps backend python manage.py seed_perf
	@echo "Pile de performance : https://localhost (make up pour revenir aux données de démonstration)"

perf: ## k6 load test on the perf stack: ENF-11..14, ENF-16 thresholds (DURATION=3m) -> docs/reports/perf-k6.json
	ROOT="$(CURDIR)" K6_IMAGE=$(K6_IMAGE) DURATION=$(DURATION) sh scripts/perf.sh

lighthouse: ## Lighthouse CI on the running stack: ENF-17 scores (median of 3 runs per screen)
	cd e2e && E2E_BASE_URL=$(E2E_BASE_URL) $(VENV_PY) perf/lighthouse.py

# ENF-29: OpenAPI schema exported from Django, Angular client generated from it (ng-openapi-gen).
# Both are committed; `api-client-check` (in `make check` and CI) fails if they are stale.
api-client: $(FE_STAMP) ## Regenerate the OpenAPI schema and the Angular API client
	cd backend && $(VENV_PY) manage.py spectacular --settings=config.settings.openapi --validate --fail-on-warn --file openapi.yaml
	cd frontend && npx ng-openapi-gen --config ng-openapi-gen.json

api-client-check: ## Fail if the committed OpenAPI schema or Angular client differs from a fresh generation
	@sh scripts/check-api-drift.sh "$(MAKE)"

# AI evaluation (T-36, cahier §7.5, L-12) against the native Ollama of the host (D-29).
# make eval-ai MODEL=llama3.1:8b LIMIT=3 | CASES=COMP-01,HP-02 -> docs/reports/eval-<model>.md
MODEL ?= ministral-3:3b
EVAL_OLLAMA_URL ?= http://localhost:11434
eval-ai: ## AI evaluation report (MODEL=ministral-3:3b, LIMIT=n, CASES=ID,ID)
	cd ai-service && PYTHONUTF8=1 OLLAMA_BASE_URL=$(EVAL_OLLAMA_URL) $(VENV_PY) -m eval.runner --model "$(MODEL)" $(if $(LIMIT),--limit $(LIMIT)) $(if $(CASES),--cases $(CASES))

# Dictation benchmark (D-62): WER and IA-10 duration ratio per Whisper model, inside the
# ai-service image (same code path, CPU threads and device detection as /v1/transcribe).
# Recordings: ai-service/eval/dictation/README.md. Models land in the whisper-models volume.
# make eval-dictation MODELS=small,medium REPEAT=3 COMPARE_PROMPT=1 SHOW_TEXT=1 PROMPT=off
# -> docs/reports/eval-dictation.md
MODELS ?= small,medium,large-v3-turbo
REPEAT ?= 1
eval-dictation: env ## Dictation benchmark per Whisper model (MODELS=a,b REPEAT=n COMPARE_PROMPT=1)
	$(COMPOSE) build ai-service
	MSYS_NO_PATHCONV=1 $(COMPOSE) run --rm --no-deps -T 	  -v "$(CURDIR)/ai-service/eval:/app/eval:ro" -v "$(CURDIR)/docs/reports:/reports" 	  ai-service python -m eval.dictation_bench --models "$(MODELS)" --repeat $(REPEAT) 	  $(if $(filter off,$(PROMPT)),--no-prompt) $(if $(COMPARE_PROMPT),--compare-prompt) 	  $(if $(SHOW_TEXT),--show-text) --out /reports/eval-dictation.md

# T-49 (ENF-24, ENF-25, CA-08, D-56): on-demand encrypted backup, run before each deployment, and
# restore check in a throwaway container with no network (docs/backup-restore.md).
# make restore BACKUP=backups/medicab-<UTC>.dump.gpg (default: the latest) REPORT=path (optional)
backup: ## Encrypted DB backup (backups/, gpg AES-256 with BACKUP_PASSPHRASE)
	@bash scripts/backup.sh

restore: ## Restore a backup into an isolated DB and check the row counts (BACKUP=file)
	@REPORT="$(REPORT)" bash scripts/restore.sh $(BACKUP)
