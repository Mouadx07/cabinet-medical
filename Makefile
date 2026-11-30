# MediCAB commands (the coding conventions §4, cahier §12.2).
# T-01: lint/check run pre-commit. T-02: backend venv, tests and type checks.
# T-03: frontend install, lint (ESLint + tsc), tests (Vitest + coverage) and bundle size.
# T-04: AI service venv, tests (pytest + respx, coverage) and type checks.
# T-05: Docker Compose stack (up, dev, down, logs) and infra tests.
# T-06/T-07: generated API client + drift check, Playwright smoke (make e2e, completed in T-47).
# seed (T-25), eval-ai, backup and restore are completed in later tasks.

PYTHON ?= python
PRE_COMMIT := $(PYTHON) -m pre_commit

# Python 3.12 virtualenvs in backend/.venv and ai-service/.venv.
ifeq ($(OS),Windows_NT)
  PY312 ?= py -3.12
  VENV_PY := .venv/Scripts/python
else
  PY312 ?= python3.12
  VENV_PY := .venv/bin/python
endif

# Throwaway PostgreSQL for the tests, bound to 127.0.0.1 only. Kept apart from the Compose
# stack on purpose: tests never touch the stack's data, and the stack publishes no DB port (D-28).
TEST_DB := medicab-test-db
TEST_DB_PORT := 55432

# Compose stack (compose.yaml) and its development override with hot reload.
COMPOSE := docker compose
COMPOSE_DEV := $(COMPOSE) -f compose.yaml -f infra/compose/dev.yml

.DEFAULT_GOAL := help
.PHONY: help env up dev down logs seed test test-db venv fe-install bundle-size e2e e2e-venv lint api-client api-client-check check eval-ai backup restore hooks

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

lint: $(FE_STAMP) ## Lint, format check, types and missing migrations
	$(PRE_COMMIT) run --all-files
	cd backend && $(VENV_PY) -m mypy .
	cd ai-service && $(VENV_PY) -m mypy .
	cd backend && $(VENV_PY) manage.py makemigrations --check --dry-run --settings=config.settings.test
	cd frontend && npm run lint

bundle-size: $(FE_STAMP) ## Production build + initial bundle <= 500 KB gzip (ENF-15)
	cd frontend && npm run build && npm run check:bundle

check: lint test bundle-size api-client-check ## Run before every commit: lint + test + bundle size + API client drift

env: ## Create .env from .env.example and generate its empty secrets (never overwrites)
	@sh scripts/init-env.sh .env.example .env

up: env ## Build and start the full stack (https://localhost)
	$(COMPOSE) up -d --build --wait --remove-orphans
	@echo "MediCAB : https://localhost | Mailpit : http://127.0.0.1:8025"

dev: env ## Start the stack with hot reload (backend, AI service, Angular dev server)
	$(COMPOSE_DEV) up -d --build --wait --remove-orphans
	@echo "MediCAB (dev) : https://localhost | Mailpit : http://127.0.0.1:8025"

down: ## Stop the full stack (data volumes are kept)
	$(COMPOSE_DEV) down --remove-orphans

logs: ## Follow the logs of the stack
	$(COMPOSE_DEV) logs -f --tail=100

seed: ## Load deterministic fictitious data
	@echo "make seed : à venir (T-25)"

test-db: ## Start the throwaway test PostgreSQL 16 on 127.0.0.1:55432 (separate from the stack)
	@docker start $(TEST_DB) >/dev/null 2>&1 || docker run -d --name $(TEST_DB) 		-p 127.0.0.1:$(TEST_DB_PORT):5432 		-e POSTGRES_USER=medicab -e POSTGRES_PASSWORD=medicab_test -e POSTGRES_DB=medicab 		postgres:16-alpine >/dev/null
	@until docker exec $(TEST_DB) pg_isready -U medicab -q; do sleep 1; done

test: test-db $(FE_STAMP) ## Unit and API tests with coverage (backend, AI service, frontend)
	cd backend && $(VENV_PY) -m pytest
	cd ai-service && $(VENV_PY) -m pytest
	cd infra && ../backend/$(VENV_PY) -m pytest
	cd frontend && npm run test:ci

# Playwright (Python) tests against the running stack (`make up` first). E2E_BASE_URL overrides
# the target. T-06 ships the smoke test; full journeys and axe-core come with T-47.
E2E_BASE_URL ?= https://localhost

e2e-venv: ## Create e2e/.venv with Playwright and its Chromium
	cd e2e && $(PY312) -m venv .venv && $(VENV_PY) -m pip install -r requirements.txt
	cd e2e && $(VENV_PY) -m playwright install chromium

e2e: ## Playwright end-to-end (+ axe from T-47) against the running stack
	cd e2e && E2E_BASE_URL=$(E2E_BASE_URL) $(VENV_PY) -m pytest

# ENF-29: OpenAPI schema exported from Django, Angular client generated from it (ng-openapi-gen).
# Both are committed; `api-client-check` (in `make check` and CI) fails if they are stale.
api-client: $(FE_STAMP) ## Regenerate the OpenAPI schema and the Angular API client
	cd backend && $(VENV_PY) manage.py spectacular --settings=config.settings.openapi --validate --fail-on-warn --file openapi.yaml
	cd frontend && npx ng-openapi-gen --config ng-openapi-gen.json

api-client-check: ## Fail if the committed OpenAPI schema or Angular client differs from a fresh generation
	@sh scripts/check-api-drift.sh "$(MAKE)"

eval-ai: ## AI evaluation report
	@echo "make eval-ai : à venir (T-36)"

backup: ## Encrypted DB backup
	@echo "make backup : à venir (T-49)"

restore: ## Restore the DB from a backup
	@echo "make restore : à venir (T-49)"
