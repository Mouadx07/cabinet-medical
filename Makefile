# MediCAB commands (the coding conventions §4, cahier §12.2).
# T-01: lint/check run pre-commit. The other targets are completed in T-05 and later.

PYTHON ?= python
PRE_COMMIT := $(PYTHON) -m pre_commit

.DEFAULT_GOAL := help
.PHONY: help up down seed test e2e lint api-client check eval-ai backup restore hooks

help: ## List the available commands
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*## "}; {printf "  %-12s %s\n", $$1, $$2}'

hooks: ## Install the git hooks (pre-commit + commit-msg)
	$(PRE_COMMIT) install --hook-type pre-commit --hook-type commit-msg

lint: ## Lint, format check and types
	$(PRE_COMMIT) run --all-files

check: lint test ## Run before every commit: lint + test (+ api-client drift from T-07)

up: ## Start the full stack
	@echo "make up : à venir (T-05)"

down: ## Stop the full stack
	@echo "make down : à venir (T-05)"

seed: ## Load deterministic fictitious data
	@echo "make seed : à venir (T-05)"

test: ## Unit and API tests with coverage
	@echo "make test : à venir (T-05)"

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
