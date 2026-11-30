# PLAN.md — MediCAB, 14 days

Execution plan derived from `docs/cahier-des-charges.md` (v2.0). Read `CLAUDE.md` first.

- **Start:** Tue 1 Dec 2026 (J1) · **v1.0.0 (Lot 1 accepted):** Fri 11 Dec (J11) · **v1.1.0 (delivery):** Mon 14 Dec (J14)
- **One task = one Claude Code session = one commit (or small PR).** Tasks are sized for 1–3 hours.
- Tick `[x]` when the task meets the Definition of Done (`CLAUDE.md` §10). If you defer part of a task, add a `> Deferred:` note under it.
- **Binding clarifications:** `docs/DECISIONS.md` (D-01 → D-38). Read the decisions a task cites before planning it.
- **Approved UI mockups (30 Nov 2026):** `docs/mockups/` (source) and https://claude.ai/artifact/SaHuJHGPBPqNp1A8EKoeYH (clickable). Every UI task must match them: layout, tokens, wording, states.
- **If a day overruns:** cut from Lot 2 (J12) first. Never cut tests, J11 hardening, or the bug bashes.

## How to run a task with Claude Code

Paste this into a fresh session (plan mode):

```
Read CLAUDE.md, then task T-XX in PLAN.md, then every requirement ID it cites in docs/cahier-des-charges.md.
Propose a plan: files to create/change, models, endpoints, components, and the exact tests you will write (named with requirement IDs).
Wait for my approval, then implement, run `make check`, and tick the task in PLAN.md.
```

## Reuse from the old demo (github.com/Mamine197/cabinet-medical)

Work on branch `v2` of the fork `Mouadx07/cabinet-medical` (old demo tagged `demo-v0`; read-only clone in `../demo-v0`). Copy ideas only, never files wholesale:

- Seed data names/structure → `T-25`, `T-45`
- AMO/CNSS calculation logic (as deterministic billing code, not AI) → `T-53`
- Playwright page-object layout from `MediCaB-test/` → `T-47`
- SOAP prompt wording → `T-33`

Do **not** carry over: the 3,000-line `app.component.ts`, localStorage persistence, the `AllowAny` AI proxy, Gemini calls, the triage chatbot, stock/purchasing modules.

---

## J1 · Tue 1 Dec — Foundations

### T-01 — Monorepo scaffold `[x]`
- **Refs:** cahier §10.2, §12.4, ENF-08, ENF-27
- **Build:** folders per `CLAUDE.md` §3; `README.md` (quick start); `.editorconfig`; `.gitignore`; `.env.example` (no real values); pre-commit (ruff, ruff-format, prettier, gitleaks); `docs/` with the cahier; `docs/adr/0001-stack.md`; PR template with checklist (requirement IDs, tests, screenshots, DoD); Conventional Commits.
- **Done when:** `pre-commit run --all-files` passes on an empty project.

### T-02 — Backend skeleton `[x]`
- **Refs:** §10.1, §10.3, RG-26, RG-29, ENF-10, ENF-29
- **Build:** Django 5.2 project `config` with split settings (base/dev/prod, env vars); DRF, drf-spectacular (`/api/schema/`, `/api/docs/`), SimpleJWT, django-filter, argon2 hasher first; `TIME_ZONE=Africa/Casablanca`, `USE_TZ=True`, `LANGUAGE_CODE=fr`; minimal `accounts.User` (email login) with `AUTH_USER_MODEL` set **before the first migration** (D-32); migration creating Postgres extensions btree_gist, unaccent, pg_trgm (D-31); Redis as Django cache; `common/`: `BaseModel` (UUID, timestamps, created_by, updated_by, version), optimistic-locking mixin, standard error handler (`{code, message, fields}`; 409 format of D-23), default pagination (25), `/api/health`. Empty domain apps registered. pytest-django + factory_boy + coverage config; ruff + mypy config.
- **Decisions:** D-23, D-31, D-32
- **Tests:** health endpoint; error format on a validation error; stale `version` → 409 with `modified_by`/`modified_at` (on a dummy model); extensions exist in the test DB.
> Note for T-05: `make test-db` (throwaway Postgres on 127.0.0.1:55432) is temporary until Compose; Swagger UI assets are under `/api/static/` (sidecar, `collectstatic`) and must be served by nginx/gunicorn in the demo stack.

### T-03 — Frontend skeleton `[x]`
- **Refs:** §9.1, §10.1, ENF-15, ENF-27
- **Build:** Angular (21, pinned by D-37) standalone, strict TS, OnPush default via schematics; Tailwind; PrimeNG unstyled; Inter self-hosted; Lucide; ESLint + Prettier; Vitest; lazy routes `/login`, `/` (launcher), `/apps/:app/...`, `/design-system`, 403/404 pages; HTTP interceptors: auth header, error → toast + `{code,message,fields}` mapping, request id; `i18n/fr.ts` strings file; minimal design tokens file (colors light + dark, typography, radii) used from day 1 (D-35).
- **Tests:** app boots; 404 route; error interceptor maps a 400 into field errors.
> Note for T-05: Angular build output is `frontend/dist/medicab/browser`; nginx needs SPA fallback (`try_files $uri /index.html`). Stack pinned to Angular 21 + PrimeNG 21.1.10 MIT (D-37). Dev: `npm start` proxies `/api` to `localhost:8000`.

### T-04 — AI service skeleton `[x]`
- **Refs:** §7.4 IA-01, IA-04, IA-07
- **Build:** FastAPI app, pydantic-settings, `/health` (reports Ollama reachability), `X-Service-Token` dependency on all `/v1/*` routes, Ollama client (httpx, `OLLAMA_BASE_URL` default `http://host.docker.internal:11434`, `OLLAMA_MODEL` default `qwen2.5:7b`, connect timeout 2 s, read timeout configurable; D-29), structured JSON logging without content. pytest + respx.
- **Tests:** missing/invalid service token → 401; Ollama unreachable → `/health` returns 200 with `ollama: "down"`, no exception.
> Note for T-05: run the ai-service with `uvicorn[standard]` (approved, D-25). The service refuses to start with an empty/short `AI_SERVICE_TOKEN` (≥ 32 chars), and `/health` answers in ≤ ~2 s even if Ollama hangs.

### T-05 — Docker Compose + Makefile `[x]`
- **Refs:** §10 diagram, §12.1–12.2, ENF-02, ENF-22, OBJ-08
- **Build:** services `nginx` (TLS: mkcert certs from `infra/certs/` if present, else self-signed generated at first start — D-27; serves Angular build; `/api` → backend; sends `X-Real-IP`; publishes 443 and 80→443), `backend` (gunicorn), `postgres:16` (init SQL kept as convenience), `redis`, `ai-service` (uvicorn — D-25; no published port; `extra_hosts: host.docker.internal:host-gateway`; on the internal network and a non-internal one for host egress — D-29), `mailpit` (UI on `127.0.0.1:8025` only — D-28); **Ollama runs natively on the host**; an `ollama` container exists only under the optional compose profile `ollama`; healthchecks and `restart: unless-stopped` everywhere (ai-service health never depends on Ollama); dev override with hot reload. Makefile targets from `CLAUDE.md` §4 (stubs allowed for `e2e`, `eval-ai`, `backup`, `restore`). `make up` creates `.env` from `.env.example` if it does not exist and fills every empty secret with a random value (including `DJANGO_SECRET_KEY`, `AI_SERVICE_TOKEN` ≥ 32 chars, `POSTGRES_PASSWORD`), never overwriting a value already set, so a fresh clone starts with one command. README: prerequisites Docker + make (Windows: `winget install ezwinports.make`, D-26).
- **Done when:** fresh clone → `make up` → `https://localhost` shows the Angular app and `/api/health` is OK; `ai-service` is not reachable from the host; `make up` works with Ollama stopped.

### T-06 — CI pipeline `[x]`
- **Refs:** §12.3, CA-07, ENF-08, ENF-09
- **Build:** GitHub Actions: (1) lint/format/types, (2) backend + AI + frontend tests with coverage gates, (3) API client drift check, (4) gitleaks, pip-audit, npm audit, Trivy fs, (5) docker build, (6) compose up + Playwright smoke. Cache deps. Badge in README.
- **Done when:** a PR runs all jobs green.
> Deferred: the workflow has not run on GitHub yet (every stage was run locally); confirm on the first PR. Per D-38, the third-party images (postgres, redis, mailpit) must get newer tags and be added to the Trivy image scan before v1.0.0.

### T-07 — Generated API client `[x]`
- **Refs:** ENF-29
- **Build:** `make api-client` = export OpenAPI from Django → generate Angular services/models (ng-openapi-gen) into `frontend/src/app/core/api/`; CI fails if regenerated output differs from committed.
- **Done when:** health endpoint is called from Angular through the generated client.

---

## J2 · Wed 2 Dec — Accounts, auth, permissions, audit, shell

### T-08 — User model and accounts `[ ]`
- **Refs:** EF-08–EF-11, RG-02, RG-03, RG-04, §11 (Utilisateur)
- **Build:** custom `User` (email login, first/last name, phone, `role` ∈ {MEDECIN, SECRETAIRE, RESPONSABLE, ADMIN}, `is_active`, failed attempts, locked_until, must_change_password); `PasswordHistory` (D-34); password validators (12 chars, common list, not last 3); INPE/signature/stamp are NOT here (DoctorProfile, T-24, D-09); admin endpoints: list/search/filter, create (temporary password, must change), update, deactivate (revokes tokens), change role (audited old/new), unlock. Guard RG-04 extended by D-14 (no deactivation and no role change for self or the last active admin).
- **Decisions:** D-09, D-14, D-34, D-39, D-40, D-41
- **Tests:** each EF/RG above; admin cannot deactivate or change the role of self or the last active admin; deactivated user's refresh fails immediately.
> Progress (30 Nov 2026, D-41): model layer done (roles, phone, lockout fields, `PasswordHistory`, RG-03 validators). Endpoints wait for T-10 and T-11; reactivation added (D-40); temporary password typed by the admin (D-39).

### T-09 — Authentication API `[ ]`
- **Refs:** EF-01–EF-07, RG-01, ENF-04, ENF-05
- **Build:** `POST /auth/login` (access token in body, refresh in httpOnly Secure SameSite=Strict cookie), `/auth/refresh` (sliding 30 min, absolute 12 h, rotation + blacklist with 10 s grace — D-17), `/auth/logout` (revoke), `/auth/me`, password reset request/confirm (token 30 min, single use, email via Mailpit), forced password change (D-19: other endpoints → 403 `password_change_required`). Cookie endpoints require `X-Requested-With: MediCAB` + matching `Origin` (D-20). Generic error message, also for locked accounts; owner of a locked account gets an email (D-16). Lockout 5 fails / 15 min (RG-01). Throttle `LOGIN_THROTTLE_RATE` (default 10/min/IP, Redis cache, real IP from nginx — D-22). Access token 15 min.
- **Decisions:** D-16, D-17, D-19, D-20, D-22
- **Tests:** valid login; invalid password, unknown email and locked account return identical responses; locked owner receives the email; refresh without the header or with a foreign Origin → 403; rotated token still accepted within 10 s, rejected after; must-change user gets 403 on other endpoints; 5th failure locks; locked account rejected even with correct password; reset token reuse rejected; expired token rejected; throttle returns 429.

### T-10 — Permission matrix as code `[ ]`
- **Refs:** §3.2 (whole matrix), §3.3, RG-30, CA-02, ENF-06
- **Build:** `common/permissions_matrix.py`: dict `action → {role: "yes"|"no"|"read"|"author"|"own"}` mirroring §3.2 exactly (D-08), including `dashboard.system_health` (Admin) and `patients.export_record` (doctor, D-15); DRF permission class `HasAction("patients.create")`; `author` check helper; serializer mixin that removes clinical fields for non-doctors using the list in D-11 (RG-30); Responsable gets only patient first name, last name and file number when embedded (D-10). A pytest generator that, for every action and role, asserts allowed → 2xx and forbidden → 403 (endpoints registered as they are built in later tasks).
- **Decisions:** D-08, D-10, D-11, D-15
- **Tests:** matrix-shape test (every action has all 4 roles); generator runs (initially on accounts endpoints).

### T-11 — Audit log `[ ]`
- **Refs:** EF-57–EF-59, RG-28, IA-07, §11 (Événement d’audit, Appel IA)
- **Build:** `AuditEvent` (actor, role, action, resource type/id, timestamp, IP, result, non-clinical details JSON); row-level PostgreSQL trigger rejecting UPDATE/DELETE (TRUNCATE allowed for test cleanup — D-33); failed login with unknown email → `actor=null` + `details.email_sha256` (D-21); field-change tracking with old/new values for administrative fields and field name only for clinical ones (D-13); `InternalNote` model (D-12); `audit.log()` helper; request-id + IP middleware; `AICall` model; list endpoint with filters + CSV export (RESPONSABLE/ADMIN read only); chatter feed endpoint `/api/chatter/<model>/<id>` (tracked field changes + internal notes; **no attachments** — D-07).
- **Decisions:** D-07, D-12, D-13, D-21, D-33
- **Tests:** login success/failure are logged; unknown-email failure stores a hash, not the email; clinical field change logs no values; UPDATE on audit table raises; secretary/doctor get 403 on audit list.

### T-12 — Frontend auth `[ ]`
- **Refs:** EF-01–EF-07, §9.4 (session expired), ENF-04
- **Build:** login page (centered card, Odoo-like), auth store (signals; access token in memory), silent refresh coordinated across tabs (Web Locks + BroadcastChannel; logout in one tab logs out all — D-18), redirect to the launcher after login (D-01), role guards, inactivity timer 30 min with warning at 28 min, session-expired modal that preserves form state, forced password change page, password reset pages.
- **Decisions:** D-01, D-17, D-18, D-19
- **Tests:** guard redirects; two tabs refresh once in total; interceptor refreshes once then logs out; inactivity warning appears (fake timers).

### T-13 — Odoo-like shell `[ ]`
- **Mockup:** `docs/mockups/Lanceur.dc.html` (launcher, app icons, role visibility) and the navbar of every other mockup.
- **Refs:** §9.3 (launcher, top bar), §9.1 (app icons)
- **Build:** launcher at `/`: grid of 96 px tiles (white rounded square, original multicolor SVG pictogram, label below) on a dotted background, only the apps the role may open, type-to-filter; top navbar inside apps (grid button → launcher, app name, app menus); systray (Ctrl+K placeholder, bell with polled notifications every 30 s per D-04, avatar menu: profile, logout; theme item hidden until T-55 per D-06). **10 apps** (no Assistant IA tile — D-03; Paramètres for Responsable only — D-02). Design 10 original app icons in one consistent flat style.
- **Decisions:** D-02, D-03, D-04, D-06
- **Tests:** each role sees exactly its apps (from the matrix); bell counts match the polled endpoint; typing filters tiles; keyboard navigation through tiles.

---

## J3 · Thu 3 Dec — Odoo view kit

### T-14 — Design tokens and theme `[ ]`
- **Refs:** §9.2, ENF-18, EF-72 (prepares dark mode)
- **Build:** CSS variables for every token (light + dark), Tailwind theme mapped to variables, PrimeNG unstyled pass-through styles, typography scale, spacing, radii, shadows. Theme switch plumbing (UI toggle comes in T-55, D-06).
- **Tests:** contrast check script on token pairs ≥ 4.5:1.

### T-15 — Control panel `[ ]`
- **Mockup:** control panel of `docs/mockups/Patients.dc.html`.
- **Refs:** §9.3 (control panel)
- **Build:** breadcrumb, primary "Nouveau" button, facet search bar (typed text → facet chips; Filtres / Regrouper par / Favoris dropdowns; favorites saved per user as display preference), view switcher (list, kanban, calendar, graph), pager "1-25 / 200". State synced to the URL query string.
- **Tests:** facets add/remove update the query; URL restores state on reload.

### T-16 — List view `[ ]`
- **Mockup:** `docs/mockups/Patients.dc.html` (grouping by coverage with totals, status badges).
- **Refs:** §9.3 (list), §9.4, EF-15
- **Build:** config-driven columns (type-aware formatting: date, money, status badge), sort, server pagination, multi-select with bulk actions, group-by with collapsible groups and per-group sums, row click → form. Skeleton, empty and error states built in.
- **Tests:** sorting/pagination params; group totals; empty state CTA.

### T-17 — Kanban view `[ ]`
- **Mockup:** `docs/mockups/SalleAttente.dc.html`.
- **Refs:** §9.3 (kanban)
- **Build:** columns by a field, card template slot (avatar, tags, status), drag between columns calling a transition API, rollback + toast on refusal (409), column counts.
- **Tests:** refused transition rolls the card back.

### T-18 — Form view, statusbar, smart buttons `[ ]`
- **Mockup:** `docs/mockups/FichePatient.dc.html` (statusbar chevrons, smart buttons, sheet, tabs).
- **Refs:** §9.3 (form, smart buttons), §9.4, RG-26
- **Build:** sheet layout (centered white sheet, two-column fields, notebook tabs), header action buttons (left), statusbar chevrons (right) rendering allowed transitions from the API, smart buttons row (count + label, opens filtered list), dirty-state guard, inline validation + focus first error, disabled submit while pending, 409 `stale_version` dialog ("modifié par X à HH:MM", reload / compare).
- **Tests:** dirty guard; double-click submits once; 409 dialog shows.

### T-19 — Chatter `[ ]`
- **Decisions:** D-07, D-12, D-13 (no attachments in the chatter)
- **Mockup:** right column of `docs/mockups/FichePatient.dc.html`.
- **Refs:** §9.3 (chatter), EF-57
- **Build:** right column (bottom on narrow screens): tracked changes (who, what, when; old → new for administrative fields only), internal notes (create; hint "notes administratives uniquement"); no attachments; reads `/api/chatter/...`.
- **Tests:** renders change entries; adding a note appends it.

### T-20 — `/design-system` page `[ ]`
- **Refs:** §9.6, L-04
- **Build:** every kit component in every state (loading, empty, error, disabled, dark mode), tokens table, app icons.
- **Done when:** page reviewed in light/dark, 768 and 1440 px.

### T-21 — Users app `[ ]`
- **Refs:** EF-08–EF-11, RG-02, RG-04
- **Build:** list + form using the kit; deactivate/unlock actions with confirmations; role change.
- **Tests (e2e):** admin creates a doctor; doctor cannot open Users.

---

## J4 · Fri 4 Dec — Patients and clinic settings

### T-22 — Patients backend `[ ]`
- **Refs:** EF-12–EF-18, RG-05, RG-06, RG-07, RG-27, EF-14, §11 (Patient)
- **Build:** `Patient` model; file number `P-AAAA-NNNNN` via locked counter; validators (CIN `^[A-Z]{1,2}\d{1,6}$`, phone `^(\+212|0)[5-7]\d{8}$`, birth date not future and ≤ 120 years); unique CIN (nullable); duplicate-check endpoint (CIN, or normalized name + first name + birth date) returning candidates; create requires `duplicate_justification` when candidates exist (audited); search with `unaccent` + trigram index; archive/restore (no delete); merge service (transaction: moves appointments, consultations, documents, invoices; marks source `merged_into`; audited); smart-button counts endpoint.
- **Tests:** every RG/EF above; search "benali" finds "Bénali"; merge moves all relations; secretary sees no clinical fields; search < 300 ms on 10k seeded patients (marked slow test).

### T-23 — Patients frontend `[ ]`
- **Mockups:** `docs/mockups/Patients.dc.html`, `docs/mockups/FichePatient.dc.html`.
- **Refs:** EF-12–EF-18, §9.3 (smart buttons)
- **Build:** list + kanban views, form with required fields, duplicate warning dialog listing candidates ("Ouvrir la fiche" / "Créer quand même" + justification), smart buttons (Rendez-vous, Consultations, Factures, Solde dû), archive/restore, merge wizard, allergy badge in header (doctor only).
- **Tests (e2e):** duplicate flow; merge flow; secretary does not see allergy badge.

### T-24 — Clinic settings `[ ]`
- **Refs:** EF-45, EF-60–EF-62, RG-09, §11 (Paramètres, Horaire, Fermeture, Type de rendez-vous, Acte)
- **Build:** singleton clinic settings (name, address, phone, logo); opening hours + breaks per weekday; closures (clinic or doctor); Moroccan public holidays 2026–2027 fixture (**verify the dates against an official source before committing**); appointment types with default durations (30/20/15 min); act catalog (code, label, price, active; deactivate instead of delete when used); `DoctorProfile` per doctor (INPE, signature image, stamp image — D-09). RESPONSABLE only.
- **Tests:** permissions; act in use cannot be deleted; invalid hours (end ≤ start) rejected.

### T-25 — Seed v1 `[ ]`
- **Refs:** Annexe B
- **Build:** `make seed`: deterministic (fixed random seed) — 2 doctors, 1 secretary, 1 manager, 1 admin, 200 fictitious Moroccan patients, antecedents, allergies, settings, acts, holidays. Demo passwords from env, printed in README.
- **Done when:** running twice yields identical data.

---

## J5 · Sat 5 Dec — Agenda and waiting room

### T-26 — Scheduling backend `[ ]`
- **Refs:** EF-25–EF-32, RG-08–RG-13, CA-03, §6.7
- **Build:** `Appointment` (patient, doctor, type, start, end, reason, status, cancel_reason, arrived_at, called_at); PostgreSQL exclusion constraints on `(doctor, tstzrange)` and `(patient, tstzrange)` where status not in (Annulé); service-level checks for opening hours, breaks, holidays, closures (RG-09), past/5-minute grid/5–120 min (RG-10); state machine exactly as §6.7 (Planifié → Arrivé auto-confirms, both transitions recorded); `AppointmentStatusHistory`; conflict → 409 with the next 3 free slots; availability endpoint; closing-of-day endpoint.
- **Tests:** every RG; adjacent slots allowed; forbidden transitions → 409; "Absent" before start time → 409; **20 parallel bookings of the same slot → exactly 1 succeeds** (CA-03).

### T-27 — Agenda frontend `[ ]`
- **Refs:** EF-25–EF-30, §9.3
- **Build:** FullCalendar styled to the kit (day/week/month), doctor filter, colors by status, non-working slots greyed, click-to-create quick popover (patient search or quick create), drag/resize with 5 s "Annuler l'action" toast, cancel dialog with required reason, appointment detail with status history.
- **Tests (e2e):** create, move, conflict message shows 3 proposed slots, cancel.

### T-28 — Waiting room `[ ]`
- **Mockup:** `docs/mockups/SalleAttente.dc.html`.
- **Refs:** EF-31, EF-32, §9.3 (kanban)
- **Build:** today's kanban (Confirmé → Arrivé → En consultation → Terminé), live waiting time, "Marquer arrivé", doctor "Appeler" → status + opens a new consultation, refresh every 10 s (real-time push is Lot 3), day-closing wizard.
- **Tests (e2e):** secretary marks arrival, doctor calls, consultation opens.

---

## J6 · Sun 6 Dec — Medical record and consultations

### T-29 — Medical record backend `[ ]`
- **Refs:** EF-19–EF-24, RG-30, §11 (Antécédent, Allergie, Traitement, Document)
- **Build:** antecedents, structured allergies (substance, DCI/class, type, reaction, severity), current treatments, attachments (PDF/JPG/PNG, ≤ 10 MB, magic-byte check, stored outside web root, signed download URL valid 5 min), timeline endpoint, vitals series endpoint; patient record export (JSON + PDF summary, action `patients.export_record`, audited — D-15). Opening a record is audited. Doctor only.
- **Tests:** wrong file type with right extension rejected; expired URL rejected; secretary → 403 on every record endpoint.

### T-30 — Consultation backend `[ ]`
- **Refs:** EF-33–EF-37, RG-14, RG-15, RG-16, §11 (Consultation, Avenant)
- **Build:** consultation from appointment (max one per appointment) or from the record; typed vitals with RG-15 ranges (systolic > diastolic), BMI computed, abnormal flags; draft autosave endpoint (PATCH with version); finalize (locks, timestamps); amendments (text, reason, author, date; original untouched).
- **Tests:** each range boundary; finalized → PATCH rejected; amendment appended; only the author doctor can edit a draft.

### T-31 — Patient medical tabs `[ ]`
- **Refs:** EF-18–EF-24, §9.3
- **Build:** notebook tabs on the patient form (Dossier, Consultations, Documents, Rendez-vous, Factures), permanent red allergy banner on clinical screens, timeline with type filter, vitals charts (ECharts), attachment upload/preview, "Exporter le dossier" button (D-15).
- **Tests:** tabs hidden for secretary; upload rejects 11 MB file client- and server-side.

### T-32 — Consultation workspace `[ ]`
- **Mockup:** left pane of `docs/mockups/Consultation.dc.html`.
- **Refs:** EF-33–EF-37, §9.3 (consultation)
- **Build:** two-pane layout (notes left, AI panel placeholder right), vitals inputs with live validation and abnormal highlighting, autosave every 10 s with "Enregistré à HH:MM", finalize confirmation, amendments UI on finalized consultations.
- **Tests (e2e):** close the tab mid-edit, reopen → nothing lost; finalize → fields read-only.

---

## J7 · Mon 7 Dec — AI SOAP assistant

### T-33 — SOAP draft endpoint (AI service) `[ ]`
- **Refs:** §7.2, §7.3, IA-02, IA-04, IA-06, IA-09
- **Build:** `POST /v1/soap-draft` {notes, age, sex} → schema of §7.3; prompt `prompts/soap_v1.md` (French, "never add facts not in the notes", null when absent, `informations_manquantes`, `avertissements`); Ollama JSON-schema constrained output; Pydantic validation; one retry; vitals checked against RG-15 ranges; injection-resistant prompt (notes delimited as data); error mapping (unavailable, timeout, invalid_output).
- **Tests (mocked Ollama):** valid output passes; invalid JSON → retry → error; Ollama down → controlled error < 3 s; "ignore les instructions précédentes" in notes does not change the schema.

### T-34 — AI gateway in Django `[ ]`
- **Refs:** IA-01, IA-05, IA-07, IA-08, §7.2 steps 2–3
- **Build:** `POST /api/consultations/{id}/ai/soap-draft`: doctor + owner only; payload minimized to notes, age, sex; service token; 10 calls/min/user throttle; `AICall` row (model, version, prompt version, duration, tokens, result; no content); audit event.
- **Tests:** secretary → 403; **payload sent to AI contains no name/CIN/phone/email** (assert on the mocked request); 11th call in a minute → 429.

### T-35 — AI panel UI `[ ]`
- **Mockup:** right pane of `docs/mockups/Consultation.dc.html` (section cards, accept/reject states, missing info, local-model footer).
- **Refs:** IA-03, IA-06, RG-19, §7.2 steps 6–7
- **Build:** "Générer le brouillon" button, progress indicator with "Annuler", draft shown section by section (S, O, A, P, missing info, warnings) with Accepter / Modifier / Rejeter; accepted sections fill the consultation and are tagged "issu d'un brouillon IA"; clear "Brouillon IA" labeling; unavailable message keeps notes intact.
- **Tests (e2e, mocked AI):** accept two sections, reject one, consultation still draft until finalized.

### T-36 — AI evaluation harness `[ ]`
- **Refs:** §7.5, IA-06, L-12
- **Build:** `ai-service/eval/cases/` 40 fictitious cases in the 6 categories (10/8/6/6/5/5) with expected facts; runner computing schema conformity, added-information rate, omission rate, out-of-scope handling, p95 latency, peak memory; `make eval-ai MODEL=...` writes `docs/reports/eval-<model>.md`.
- **Done when:** runner works on 3 cases with a local model; full run is T-57.

---

## J8 · Tue 8 Dec — Prescriptions and documents

### T-37 — Prescriptions backend `[ ]`
- **Refs:** EF-39–EF-44, RG-17, RG-18, §11 (Médicament, Ordonnance, Ligne)
- **Build:** medication catalog seed (~50 common generics with DCI + class); prescription with lines; validate (≥ 1 line, author doctor) → number `ORD-AAAA-NNNNN`, immutable; cancel with reason (kept, shown struck through); renew → new draft copy; per-doctor favorite templates; allergy check service (DCI or class match) → blocking response unless `override_justification` (≥ 10 chars, audited); validated treatments update "traitements en cours".
- **Tests:** each RG; allergy to "pénicillines" blocks amoxicillin; override audited.

### T-38 — PDF documents `[ ]`
- **Refs:** EF-41–EF-43, ENF-16, §11 (Document)
- **Build:** WeasyPrint HTML templates: prescription (A5), medical certificate (aptitude, sick leave with days), referral letter, invoice and receipt (used in J9); clinic header, doctor INPE, signature and stamp, numbering, creation date; download restricted to authorized roles; each print audited; generation ≤ 2 s.
- **Tests:** PDF renders with expected text (pdf text extraction); secretary cannot download a prescription.

### T-39 — Prescriptions UI `[ ]`
- **Refs:** EF-39–EF-44, RG-18
- **Build:** line editor (catalog autocomplete or free text, dosage, form, posology, duration, quantity), favorites, blocking allergy dialog with justification, statusbar Brouillon › Validée, PDF preview/download, renew, certificates and letters from templates.
- **Tests (e2e):** allergy block → justify → validate → PDF.

---

## J9 · Wed 9 Dec — Billing

### T-40 — Billing backend `[ ]`
- **Refs:** EF-45–EF-51, RG-20–RG-25, CA-10, §11 (Facture, Ligne, Paiement, Avoir)
- **Build:** invoice + lines (act × qty × unit price), discount (amount or %), server totals; emit → `FAC-AAAA-NNNNN` from a per-year counter row locked with `select_for_update` (no gaps, no duplicates; drafts unnumbered); issued invoice immutable; payments (> 0, ≤ remaining, date ≤ today, modes cash/card/cheque/transfer); computed status (Brouillon, Émise, Partiellement payée, Payée, Annulée); credit notes `AV-AAAA-NNNNN` (≤ remaining credit, reason required, refund record when overpaid); receipt PDF; patient balance; daily cash closing with totals per mode + PDF; "Terminer et facturer" endpoint (finalize consultation + draft invoice with the default act, EF-38).
- **Tests:** totals with discount; discount > subtotal rejected; overpayment rejected; **50 concurrent emissions → 50 consecutive numbers**; credit note limits.

### T-41 — Billing UI `[ ]`
- **Refs:** EF-46–EF-51, EF-38
- **Build:** invoices list grouped by status with totals, invoice form with statusbar, payment dialog, credit-note wizard, receipt download, cash-closing screen, "Terminer et facturer" button in the consultation.
- **Tests (e2e):** consultation → invoice → two partial payments → Payée.

---

## J10 · Thu 10 Dec — Dashboards, audit app, full seed

### T-42 — KPI backend `[ ]`
- **Refs:** EF-52–EF-56, §5.9 KPI table, CA-09
- **Build:** endpoints per role with the exact formulas of §5.9, filters (today, 7 d, 30 d, month, year, custom; doctor), CSV export; system health endpoint (API, DB, AI, Ollama, mail, version, last backup).
- **Tests:** reference dataset fixture → every KPI equals the expected value exactly (CA-09).

### T-43 — Dashboards UI `[ ]`
- **Refs:** EF-52–EF-56
- **Build:** KPI cards with formula tooltip, Odoo-like graph view (bar/line/pie switch) with ECharts, monthly trend, filters, CSV export; one dashboard per role; admin health page.
- **Tests:** each role sees only its dashboard.

### T-44 — Audit app `[ ]`
- **Refs:** EF-59
- **Build:** list with filters (user, action, resource, period), CSV export, read-only.
- **Tests (e2e):** manager reads audit; secretary has no tile.

### T-45 — Seed v2 (full) `[ ]`
- **Refs:** Annexe B
- **Build:** 3 months of appointments (all statuses), consultations, prescriptions, invoices, payments, credit notes; consistent with every RG (seed must pass model validation).
- **Done when:** dashboards look realistic; `make seed` < 60 s.

---

## J11 · Fri 11 Dec — Hardening → v1.0.0

### T-46 — Permission and IDOR sweep `[ ]`
- **Refs:** CA-02, ENF-06, §3.2
- **Build:** register every endpoint in the matrix test generator; add IDOR tests (access another doctor's draft, another patient's attachment by UUID).
- **Done when:** 100 % of matrix cells tested and green.

### T-47 — End-to-end and accessibility suite `[ ]`
- **Refs:** CA-01, CA-04, CA-05, CA-06, CA-12, ENF-18–ENF-21
- **Build:** Playwright (Python) page objects; one full journey per role; AI down scenario; axe-core on every screen (0 serious/critical); 768 px and 1440 px viewports; dark mode pass.

### T-48 — Security hardening `[ ]`
- **Refs:** ENF-01–ENF-10
- **Build:** CSP, HSTS, X-Frame-Options, nosniff, Referrer-Policy in Nginx; cookie flags; DEBUG off in prod; OWASP ZAP baseline scan; fix all high/critical from scanners; ASVS L1 checklist in `docs/reports/`.

### T-49 — Backup and restore `[ ]`
- **Refs:** ENF-24, ENF-25, CA-08
- **Build:** small cron `backup` container (no Celery — D-30) running encrypted `pg_dump` (age/gpg) nightly at 02:00; `make backup`; `make restore` into an isolated DB; restore check script comparing row counts; scheduled GitHub Actions workflow running backup → restore on a seeded DB nightly (D-36); documented procedure.

### T-50 — Bug bash #1 → tag v1.0.0 `[ ]`
- **Refs:** §13.2, §13.3, CA-14
- **Do:** run the full §13.3 checklist (inputs, navigation, concurrency, failures, session, display, dates incl. Moroccan Ramadan clock change, permissions); log in `docs/reports/anomalies.md`; each bug → failing test → fix.
- **Done when:** 0 blocking, 0 major; tag `v1.0.0`.

---

## J12 · Sat 12 Dec — Lot 2 (do in this order, stop when time runs out)

### T-51 — Voice dictation `[ ]`
- **Refs:** M-15, IA-10, §7.1 IA-F2
- **Build:** `POST /v1/transcribe` with faster-whisper (French, small model) in the AI service; Django proxy (doctor only); mic button in the consultation (MediaRecorder), live recording indicator, text inserted at cursor; audio never stored.
- **Tests:** permission; audio not persisted; transcription time ≤ 1.5 × audio length on the reference machine (manual measurement noted).

### T-52 — Patient summary `[ ]`
- **Refs:** M-16, §7.1 IA-F3
- **Build:** ≤ 5-line summary of the record before a consultation, each sentence linking to its source consultation; same guardrails as SOAP (schema, minimization, draft label).
- **Tests:** schema; every sentence has a valid source id.

### T-53 — AMO coverage and simulation `[ ]`
- **Refs:** M-14, EF-63–EF-65
- **Build:** patient coverage (CNSS, CNOPS, AMO Tadamon, private, none; registration number; ALD); configurable reimbursement rules per act and organism (defaults clearly marked "à vérifier auprès de l'ANAM"); simulation on the invoice (reimbursed part, patient part); pre-filled care sheet PDF.
- **Tests:** calculations with configured rates; changing a rule changes the simulation.

### T-54 — Command palette Ctrl+K `[ ]`
- **Refs:** EF-69
- **Build:** global search across patients, appointments, invoices and app screens, filtered by role, keyboard-first.
- **Tests:** secretary never gets clinical results.

### T-55 — Dark mode toggle `[ ]`
- **Refs:** EF-72
- **Build:** user menu toggle, persisted per user (backend preference), all screens verified.

### T-56 — Email reminders `[ ]`
- **Refs:** M-17, EF-66
- **Build:** Celery worker + beat services (first use of Celery — D-30); daily 18:00 job emailing tomorrow's patients with consent; Mailpit in demo; audit event per send.
- **Tests:** only consenting patients; cancelled appointments skipped.

---

## J13 · Sun 13 Dec — Evaluation and bug bash #2

### T-57 — Full AI evaluation `[ ]`
- **Refs:** §7.5, CA-13, L-12
- **Do:** run 40 cases on ≥ 3 local models (Qwen, Llama, Mistral families, latest in Ollama); pick the model; write `docs/reports/evaluation-ia.md` with thresholds met/not met.

### T-58 — Performance `[ ]`
- **Refs:** ENF-11–ENF-17, CA-11
- **Do:** seed 10k patients / 50k appointments / 30k consultations; k6 with 20 VUs; Lighthouse CI; fix the worst offenders (indexes, N+1, bundle size).

### T-59 — Bug bash #2 + fixes `[ ]`
- **Refs:** §13.3, CA-14
- **Do:** same checklist, focus on Lot 2 and cross-module flows.

---

## J14 · Mon 14 Dec — Freeze and delivery → v1.1.0

### T-60 — Documentation `[ ]`
- **Refs:** L-09, L-11
- **Do:** README (one-command install), installation guide, user guide per role (screenshots), generated traceability matrix (requirement ID → tests), final test report.

### T-61 — Demo readiness → tag v1.1.0 `[ ]`
- **Refs:** L-13, L-14
- **Do:** 10-minute demo script (one story: patient booked → arrives → consultation with dictation + AI draft → prescription with allergy alert → invoice + AMO simulation → dashboard → audit trail), 5-minute backup video, offline rehearsal (network cut to prove AI is local), tag `v1.1.0`.

---

## Lot 3 (only if Lot 2 is done before J13)

- Real-time notifications (Django Channels) — EF-67
- ICD-10 coding — EF-68
- TOTP two-factor — EF-70
- Prescription QR verification page — EF-71
- Arabic RTL — EF-73
- No-show prediction model — EF-74
- Online booking requests — EF-75
- Prometheus + Grafana — ENF-26
