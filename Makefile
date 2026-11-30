# MediCAB commands (the coding conventions §4, cahier §12.2).
# T-01: lint/check run pre-commit. T-02: backend venv, tests and type checks.
# T-03: frontend install, lint (ESLint + tsc), tests (Vitest + coverage) and bundle size.
# T-04: AI service venv, tests (pytest + respx, coverage) and type checks.
# The stack targets (up, down, seed, ...) are completed in T-05 and later.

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

# Throwaway PostgreSQL for the tests, bound to 127.0.0.1 only. Replaced by Compose in T-05.
TEST_DB := medicab-test-db
TEST_DB_PORT := 55432

.DEFAULT_GOAL := help
.PHONY: help up down seed test test-db venv fe-install bundle-size e2e lint api-client check eval-ai backup restore hooks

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

check: lint test bundle-size ## Run before every commit: lint + test + bundle size (+ api-client drift from T-07)

up: ## Start the full stack
	@echo "make up : à venir (T-05)"

down: ## Stop the full stack
	@echo "make down : à venir (T-05)"

seed: ## Load deterministic fictitious data
	@echo "make seed : à venir (T-05)"

test-db: ## Start the throwaway test PostgreSQL 16 on 127.0.0.1:55432 (until T-05)
	@docker start $(TEST_DB) >/dev/null 2>&1 || docker run -d --name $(TEST_DB) 		-p 127.0.0.1:$(TEST_DB_PORT):5432 		-e POSTGRES_USER=medicab -e POSTGRES_PASSWORD=medicab_test -e POSTGRES_DB=medicab 		postgres:16-alpine >/dev/null
	@until docker exec $(TEST_DB) pg_isready -U medicab -q; do sleep 1; done

test: test-db $(FE_STAMP) ## Unit and API tests with coverage (backend, AI service, frontend)
	cd backend && $(VENV_PY) -m pytest
	cd ai-service && $(VENV_PY) -m pytest
	cd frontend && npm run test:ci

e2e: ## Playwright end-to-end + axe
	@echo "make e2e : à venir (T-05)"

api-client: ## Regenerate the Angular API client
	@echo "make api-client : à venir (T-05)"

eval-ai: ## AI evaluation report
	@echo "make eval-ai : à venir (T-05)"

backup: ## Encrypted DB backup
	@echo "make backup : à venir (T-05)"

restore: ## Restore the DB from a backup
	@echo "make restore : à venir (T-05)"
