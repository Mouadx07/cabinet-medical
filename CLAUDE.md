# CLAUDE.md — MediCAB

Read this file at the start of every session. It is the contract for how code is written in this repo.

## 1. What we are building

MediCAB is a web app for a general-practice clinic in Morocco: patients, medical records, agenda and waiting room, consultations, prescriptions and PDF documents, billing, dashboards, audit log, and a **local** AI assistant that drafts SOAP notes the doctor must approve.

- **Source of truth for requirements:** `docs/cahier-des-charges.md` (French). Every requirement has an ID:
  `EF-xx` functional · `RG-xx` business rule · `ENF-xx` non-functional · `IA-xx` AI · `CA-xx` acceptance · `M-xx` module.
- **Binding clarifications:** `docs/DECISIONS.md` (D-01 → D-37). They override any older wording in the cahier, PLAN or this file.
- **Source of truth for the work:** `PLAN.md`. Work on one task (`T-xx`) at a time.
- **Repo:** branch `v2` of the fork `Mouadx07/cabinet-medical`. The old demo is tag `demo-v0`; a read-only clone may exist at `../demo-v0` (ideas only, never copy files).
- **Deadline:** v1.0.0 (Lot 1) on 11 Dec 2026, v1.1.0 (delivery) on 14 Dec 2026.
- **Quality bar:** another team will try to break the app. Target: zero blocking or major defects (see cahier §13.2).

If a requirement is ambiguous or two requirements conflict, **stop and ask**. Never silently reinterpret a requirement.

## 2. Stack

| Layer | Tech |
| --- | --- |
| Frontend | Angular 21 (pinned with PrimeNG 21.1.x MIT — D-37), standalone components, signals, strict TypeScript, Tailwind CSS, PrimeNG in **unstyled** mode, FullCalendar, Apache ECharts, Lucide icons, Inter (self-hosted) |
| Backend | Django 5.2 LTS, Django REST Framework, drf-spectacular, SimpleJWT, django-filter, argon2, WeasyPrint, Celery + Redis (Lot 2 reminders) |
| Database | PostgreSQL 16 with `btree_gist`, `unaccent`, `pg_trgm` |
| AI service | FastAPI, Pydantic v2, httpx, Ollama (local LLM, **runs natively on the host**, see §7), faster-whisper (Lot 2) |
| Infra | Docker Compose, Nginx (TLS, single public entry point), Mailpit, GitHub Actions |
| Tests | pytest, pytest-django, factory_boy, Vitest, Playwright (Python) + axe-core, k6 |

**Pre-approved tooling (D-25):** every tool named in `PLAN.md`, the cahier or this file (pre-commit, gitleaks, ruff, mypy, respx, pydantic-settings, gunicorn, ng-openapi-gen, mkcert, pip-audit, npm audit, Trivy, coverage, OWASP ZAP, k6, Playwright, axe-core). Also approved in T-02: `psycopg[binary]`, `redis` (Python client), `pytest-cov`, `django-stubs`, `djangorestframework-stubs`, `drf-spectacular-sidecar`. Approved after T-04: `uvicorn[standard]` (ASGI server of the ai-service). Ask before adding anything else.

**Host:** Windows + Git Bash. `make` is required (`winget install ezwinports.make`). Shell scripts must use LF line endings (`.gitattributes`: `* text=auto eol=lf`).

## 3. Repository layout

```
frontend/        Angular app
  src/app/core/        auth, http interceptors, guards, api client (generated), error handling
  src/app/shell/       Odoo-like shell: app launcher, navbar, systray, command palette
  src/app/ui/          Odoo-like view kit: control-panel, list-view, kanban-view, form-view, statusbar, smart-buttons, chatter, states (loading/empty/error)
  src/app/apps/<app>/  one folder per app: patients, agenda, waiting-room, consultations, prescriptions, billing, dashboards, audit, users, settings
  src/app/design-system/  living style guide page (/design-system)
backend/
  config/              settings (base/dev/prod), urls, celery
  common/              base model, optimistic locking, errors, permissions matrix, pagination, audit helper
  accounts/ patients/ records/ scheduling/ consultations/ documents/ billing/ audit/ settings_app/ dashboards/ ai_gateway/
ai-service/            FastAPI app, prompts/ (versioned), eval/ (cases + runner)
e2e/                   Playwright (Python) tests, page objects
infra/                 nginx/, compose overrides, backup scripts, postgres init SQL
docs/                  cahier-des-charges.md, adr/, uml/, reports/
```

## 4. Commands (always use the Makefile)

| Command | Use |
| --- | --- |
| `make up` / `make down` | Start / stop the full stack |
| `make seed` | Load deterministic fictitious data + demo accounts |
| `make test` | Backend + AI service + frontend unit tests with coverage |
| `make e2e` | Playwright end-to-end + axe accessibility |
| `make lint` | ruff, ruff format --check, mypy (services), ESLint, Prettier, tsc |
| `make api-client` | Regenerate the Angular API client from the OpenAPI schema |
| `make check` | lint + test + api-client drift check — **run before every commit** |
| `make eval-ai` | AI evaluation report |
| `make backup` / `make restore` | Encrypted DB backup / restore |

## 5. Backend rules

- **Business logic lives in `services.py`** (plain functions, fully tested). Views and serializers stay thin.
- Every business model inherits `common.models.BaseModel`: UUID `id`, `created_at`, `updated_at`, `created_by`, `version`.
- **Optimistic locking (RG-26):** every update sends `version`; stale version → HTTP 409 with `{code:"stale_version", modified_by, modified_at}`.
- **Permissions:** the role × action matrix from cahier §3.2 lives in ONE place: `common/permissions_matrix.py`. Views declare an action name; never check roles inline. The test suite is generated from that same matrix (every cell, positive and negative).
- **Field-level filtering (RG-30):** serializers drop clinical fields for non-doctors. The field must be absent from the JSON, not null.
- **Audit (EF-57, RG-28):** call `audit.log(actor, action, resource, result, details)` in services for every event in EF-57. Never put clinical content in `details`. The audit table is append-only (DB trigger).
- **Money:** `Decimal` with 2 places, MAD. Totals are always recomputed server-side (RG-20); ignore totals sent by clients.
- **Time:** store UTC (`timestamptz`), display Africa/Casablanca. Use `django.utils.timezone`, never naive datetimes.
- **Constraints belong in the database when possible:** unique, check, exclusion constraints (RG-08, RG-11), triggers (RG-28).
- **Error format** (all 4xx): `{"code": "snake_case_code", "message": "Phrase en français pour l'utilisateur", "fields": {"field": ["message"]}}`.
- **URLs have no trailing slash:** `/api/patients`, `/api/patients/<uuid>`, `/api/auth/login`. `APPEND_SLASH=False`, routers use `SimpleRouter(trailing_slash=False)`, `path()` patterns never end with `/`. A trailing slash returns 404 (no redirect).
- Updates of `BaseModel` records go through `common.locking.update_with_version` (or `VersionedModelSerializer`), never a bare `save()`.
- No raw SQL built by string concatenation. No `DEBUG=True` outside dev. No secrets in code.
- Every endpoint is documented by drf-spectacular (request/response schemas, error codes). After changing the API, run `make api-client`.

## 6. Frontend rules

- **Odoo-like UI, original assets.** Reproduce Odoo's structure and ergonomics (launcher grid, navbar, control panel with facet search, list/kanban/form/calendar/graph views, statusbar, smart buttons, chatter). Never copy Odoo's logo, icons, name or images. App icons are our own flat multicolor SVGs in `frontend/src/assets/app-icons/`.
- **Approved mockups are the visual spec:** `docs/mockups/*.dc.html` (HTML with inline styles; read them for layout, spacing, colors, wording). The real screens must match them. If something in a mockup conflicts with the cahier, the cahier wins — say so.
- **Use the view kit (`src/app/ui/`) for every screen.** Do not build a one-off table, form layout or status bar inside an app. If the kit lacks something, extend the kit, add it to `/design-system`, then use it.
- **Design tokens only** (cahier §9.2) via CSS variables and Tailwind theme. No hard-coded hex colors in components, so every screen will work in light and dark (toggle and dark check from T-55, D-06).
- **Every screen implements the mandatory states** (cahier §9.4): skeleton loading (>300 ms), empty state with a call to action, error with "Réessayer", precise success toast, disabled submit while pending, unsaved-changes guard, confirmation dialogs naming the item, inline validation with focus on the first error, 403/404 pages, session-expired modal that keeps the user's input.
- **API access only through the generated client** in `core/api/`. Never hand-write request URLs or response types.
- **No business data in the browser** (no localStorage/sessionStorage for records). Only display preferences (theme, collapsed menus, saved filters).
- Access token in memory only; refresh token is an httpOnly cookie set by the backend.
- Standalone components, `ChangeDetectionStrategy.OnPush`, signals for state, lazy-loaded routes per app.
- **UI text in French**, formal "vous", action verbs on buttons ("Enregistrer le patient", never "OK"). Dates `JJ/MM/AAAA`, amounts `1 250,00 MAD`. Put strings in `src/app/i18n/fr.ts` (keeps Lot 3 Arabic possible).
- Accessibility: WCAG 2.1 AA, full keyboard use, visible focus, labels on every input, contrast ≥ 4.5:1.

## 7. AI service rules

- The AI only drafts. Nothing from the AI is saved into a record without an explicit doctor action (RG-19, IA-03).
- FastAPI is reachable **only from Django** (internal Docker network + `X-Service-Token`). Never call it from the browser.
- Send the model only what the task needs: notes, age, sex. Never name, CIN, phone, email (IA-05). A test asserts this.
- Output is JSON constrained by a Pydantic schema (cahier §7.3). Invalid → one retry → controlled error (IA-02).
- Ollama down or slow → controlled error in < 3 s for "down", hard timeout for "slow"; never a 500 (IA-04).
- **Ollama runs natively on the host (D-29).** The ai-service reads `OLLAMA_BASE_URL` (default `http://host.docker.internal:11434`) and `OLLAMA_MODEL` (default `qwen2.5:7b`). Compose gives ai-service `extra_hosts: ["host.docker.internal:host-gateway"]` (needed on Linux/CI), puts it on the internal network **and** a non-internal network for host egress, and publishes no port. Its health check never fails because Ollama is down, so `make up` works with Ollama off. An `ollama` container exists only under the optional compose profile `ollama`.
- Prompts are versioned files in `ai-service/prompts/` (`soap_v1.md`, …). Log model, model version, prompt version, duration, tokens — never content (IA-07).
- No cloud LLM APIs. Local only.

## 8. Tests

- Name tests with the requirement IDs they prove: `test_rg08_rejects_overlapping_appointment_same_doctor`, `test_ef27_conflict_returns_three_next_slots`. The traceability matrix is generated from these names.
- Each task ships tests for: the nominal path, validation errors, permissions (allowed and forbidden roles), and edge cases listed in the task.
- Bug found → first write a failing test that reproduces it, then fix.
- Never delete, skip or weaken an existing test to make CI pass. If a test is wrong, explain why and ask.
- Coverage gates: backend ≥ 80 %, AI service ≥ 80 %, frontend ≥ 70 %.

## 9. Workflow for every task

1. Read the task in `PLAN.md` and every requirement ID it cites in `docs/cahier-des-charges.md`.
2. Plan first (plan mode): files to touch, models/endpoints/components, tests to write. Wait for approval if the plan deviates from the task.
3. Implement in small steps. Run the relevant tests often.
4. Run `make check` (and `make e2e` when UI flows changed). Everything green.
5. Check the screen manually against its mockup, at 768 px and 1440 px, with the keyboard (and in dark mode from T-55 on).
6. Commit with Conventional Commits, citing IDs: `feat(scheduling): exclusion constraint for overlapping appointments (RG-08, RG-11)`.
7. Tick the task in `PLAN.md` and add a one-line note if something was deferred.

## 10. Definition of Done (cahier §13.4)

- Cited requirements implemented exactly; no requirement silently changed.
- Tests for nominal, errors, permissions, edge cases; all green in CI.
- Mandatory UI states implemented on every touched screen.
- No console errors in the browser, no errors in server logs.
- Works at 768–1920 px and keyboard only. Components use tokens only (no hex), so dark works by construction; the explicit dark-mode check starts with T-55 (D-06).
- OpenAPI, README, ADR updated when relevant.

## 11. Never

- Never store business data in the browser.
- Never call the AI service or Ollama from the frontend.
- Never send identifying patient data to the model.
- Never hard-delete business data (RG-27): archive or deactivate.
- Never modify a finalized consultation, validated prescription or issued invoice (RG-16, RG-17, RG-21).
- Never commit secrets, `.env` files, real patient data, or Odoo assets.
- Never add a dependency, change the stack, or change a requirement without asking.
