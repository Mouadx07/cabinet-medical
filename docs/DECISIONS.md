# DECISIONS.md — clarifications to the cahier des charges

Answers to the pre-flight review of T-01 → T-13 (30 Nov 2026), plus decisions added during the build (D-37 onwards). These are **binding**. The cahier (`docs/cahier-des-charges.md`), `the plan` and `the coding conventions` have been updated to match; if any text still disagrees, this file wins and the other text must be fixed.

## Product and UX

| ID | Question | Decision |
| --- | --- | --- |
| D-01 | After login: dashboard or launcher? | **Launcher** (`/`) for every role. Dashboards are an app in the launcher. EF-01 updated. |
| D-02 | "Paramètres" tile for the Admin? | **No.** Paramètres (clinic settings, acts, hours, doctor profiles) is Responsable only. Admin system health lives in Tableaux de bord (EF-56, action `dashboard.system_health`). |
| D-03 | "Assistant IA" app tile | **Removed.** The AI lives inside the consultation. Launcher has 10 apps. |
| D-04 | Systray bell in Lot 1 | **Kept, polled** (no real-time): every 30 s, doctor sees "patients arrivés pour vous" and "brouillons non finalisés depuis plus de 24 h"; secretary sees "rendez-vous à confirmer demain". No new model; computed on request. Real-time push stays Lot 3. |
| D-05 | Page size | **25** everywhere. §9.3 updated to "1-25 / 200". |
| D-06 | Dark mode timing | Tokens for light **and** dark exist from T-03/T-14 and components use tokens only from day 1. The theme toggle and the "works in dark" check start with T-55. Before T-55 the theme menu item is hidden. |
| D-07 | Chatter attachments | **None in the chatter.** Medical attachments stay in the Dossier tab (doctor only, EF-24). Chatter = tracked changes + administrative internal notes. |

## Roles, permissions, data

| ID | Question | Decision |
| --- | --- | --- |
| D-08 | Permission values | `yes`, `no`, `read`, `author` (creator of the record), `own` (scope limited to the user's own resources, e.g. a doctor's own agenda). |
| D-09 | INPE, signature, stamp | On a **`DoctorProfile`** (one-to-one with a doctor User), managed by the **Responsable** (T-24). The Admin manages accounts only. Stamp added to the model. |
| D-10 | Responsable and patient data | Sees **only** first name, last name and file number of patients embedded in agenda and invoices. No patient list, no contact data, no clinical data. |
| D-11 | Clinical fields (RG-30) — hidden from non-doctors | Everything in: antecedents, allergies (incl. the allergy badge), current treatments, medical attachments, consultations (all fields incl. vitals and diagnosis), prescriptions and lines, certificates and letters, AI drafts, AI call records' links to consultations. **Not clinical:** appointment reason (administrative text, UI hint "pas de détail médical"), coverage organism, registration number, **ALD flag** (needed for AMO billing), invoice lines (act labels). |
| D-12 | Internal notes | New entity `InternalNote` (author, resource type, resource id, text, created_at), append-only. On patients: readable and writable by Médecin and Secrétaire; UI hint "notes administratives uniquement". Clinical notes belong in consultations. |
| D-13 | Audit of field changes | Administrative fields: store old and new values. Clinical fields: store only the field name ("champ modifié"), never values. |
| D-14 | Last administrator | Cannot be deactivated **and** cannot have its role changed; an admin cannot deactivate itself or change its own role. |
| D-15 | Patient record export (loi 09-08) | Action `patients.export_record`, doctor only, audited: JSON + PDF summary. Built in T-29 (backend) and T-31 (button). |

## Authentication and security

| ID | Question | Decision |
| --- | --- | --- |
| D-16 | Locked account message | Same generic message as EF-02 ("E-mail ou mot de passe incorrect"). The account owner gets an email ("compte verrouillé 15 min") — sent only for existing accounts, so nothing leaks to the attacker. |
| D-17 | Session lifetime | Access token 15 min (in memory). Refresh token in httpOnly cookie, **sliding 30 min** (enforces inactivity server-side), **absolute max 12 h**. Rotation + blacklist, with a **10 s grace** for the just-rotated token. |
| D-18 | Multiple tabs | Only one tab refreshes at a time (Web Locks API), and it shares the new access token with the other tabs (BroadcastChannel). Logout in one tab logs out all tabs. |
| D-19 | Forced password change | While `must_change_password` is true, every endpoint except `auth/change-password`, `auth/logout` and `auth/me` returns 403 `password_change_required`. |
| D-20 | CSRF on cookie endpoints | `auth/refresh` and `auth/logout` require header `X-Requested-With: MediCAB` **and** an `Origin` matching the app's origin; the cookie is `SameSite=Strict; Secure; HttpOnly; Path=/api/auth`. |
| D-21 | Failed login with unknown email | Audit event with `actor = null`, IP, and `details.email_sha256` (hash of the normalized typed email) — never the raw text. |
| D-22 | Login throttle | Rate from setting `LOGIN_THROTTLE_RATE` (default `10/min`, raised in tests/CI). Throttle cache = **Redis** (shared across gunicorn workers). Nginx sends `X-Real-IP`; Django trusts it only from the nginx container (`NUM_PROXIES = 1`). |
| D-23 | 409 stale-version format | `{"code":"stale_version","message":"Modifié par <nom> à HH:MM","fields":{},"modified_by":"<nom>","modified_at":"<ISO>"}`. `BaseModel` gains **`updated_by`**. |

## Infrastructure and tooling

| ID | Question | Decision |
| --- | --- | --- |
| D-24 | Repo | Branch `v2` of the fork **`Mouadx07/cabinet-medical`**. Old demo tagged `demo-v0`; read-only reference clone in `../demo-v0`. |
| D-25 | Tools named in PLAN | **All tools named in `the plan`, the cahier or `the coding conventions` are pre-approved** (pre-commit, gitleaks, respx, pydantic-settings, gunicorn, ng-openapi-gen, mkcert, pip-audit, Trivy, coverage, OWASP ZAP, k6, etc.). Also approved by the project owner after T-04 (30 Nov 2026): **`uvicorn[standard]`**, the ASGI server of the ai-service. Also approved on 2 Dec 2026: **`pytest-xdist`** (parallel pytest in `make check`; backend and ai-service dev requirements). Anything else: ask. |
| D-26 | Windows / `make` | `make` is required (Windows: `winget install ezwinports.make`; documented in README). "Only Docker" in §12 becomes "Docker and make". No PowerShell wrapper. |
| D-27 | TLS certificate | Use mkcert certs from `infra/certs/` if present; otherwise nginx generates a self-signed cert at first start (openssl in the container). |
| D-28 | Published ports | Public: nginx 443 (and 80 → redirect). Dev tools bound to **127.0.0.1 only**: Mailpit UI 8025. Nothing else published. |
| D-29 | Ollama | Runs **natively** on the host. `OLLAMA_BASE_URL` default `http://host.docker.internal:11434`; `extra_hosts: ["host.docker.internal:host-gateway"]` on ai-service; ai-service is on the internal network **and** a non-internal network for host egress, with no published port; its `/health` reports Ollama status but never fails because of it. The `ollama` container is an optional compose profile. Default `OLLAMA_MODEL=qwen2.5:7b`. |
| D-30 | Celery | **Lot 2 only** (T-56, reminders). PDFs are generated synchronously (≤ 2 s). Backups run in a small cron container (T-49). Redis is in Lot 1 for cache and throttling. |
| D-31 | Postgres extensions | Created by a Django migration (`CreateExtension` for btree_gist, unaccent, pg_trgm) so test databases get them; init SQL kept as a convenience. |
| D-32 | Custom user model timing | T-02 creates a minimal `accounts.User` (email login) and sets `AUTH_USER_MODEL` **before the first migration**; T-08 extends it. |
| D-33 | Audit trigger vs test cleanup | Row-level `BEFORE UPDATE OR DELETE` trigger. `TRUNCATE` is not blocked (used by test cleanup); the production DB role is not granted TRUNCATE on the audit table. |
| D-34 | Password history | New entity `PasswordHistory` (user, hash, created_at), last 3 kept (RG-03). |
| D-35 | Design tokens timing | T-03 ships a minimal token file (colors, typography, radii — light and dark) so T-12/T-13 never hard-code colors; T-14 completes it. |
| D-36 | Recette environment and nightly jobs | No remote server: the "recette" environment is the demo machine running the same Docker stack. CI has no deploy step. A scheduled GitHub Actions workflow runs nightly backup → restore on a seeded DB. k6 runs in T-58. |

## Added during the build

| ID | Question | Decision |
| --- | --- | --- |
| D-37 | Angular version vs PrimeNG licence (T-03, 30 Nov 2026) | **Angular 21 (21.2.x) + PrimeNG 21.1.10 (MIT)**, approved by the project owner. Reason: every PrimeNG for Angular 22 (22.x) ships under the proprietary key-based "PrimeUI" licence; the last MIT PrimeNG is 21.1.10 and requires Angular 21 (supported until about May 2027). **Overrides** cahier §10.1 "dernière version stable au sprint 0", the coding conventions §2 "latest stable" and the PLAN T-03 wording. Do not upgrade Angular or PrimeNG to 22+ without a new decision. Concrete packages for the pre-approved tools (D-25): Lucide = `@lucide/angular` (`lucide-angular` is deprecated); Inter self-hosted = `@fontsource/inter` (OFL, font files in our bundle, no CDN); Manrope self-hosted = `@fontsource/manrope` (OFL, same mechanism; approved by the project owner on 1 Dec 2026 for T-14, D-42); ESLint = `eslint` + `@eslint/js` + `angular-eslint` + `typescript-eslint`; Tailwind 4 = `tailwindcss` + `@tailwindcss/postcss` + `postcss`; Vitest = Angular `@angular/build:unit-test` + `vitest` + `jsdom` + `@vitest/coverage-v8`; PrimeNG peer `@angular/cdk`. Node ≥ 24 on the host. |
| D-38 | ENF-09 "Trivy sur les images" when no fix exists (T-06, 30 Nov 2026) | Approved by the project owner. CI scans **our three images** (`medicab/nginx`, `medicab/backend`, `medicab/ai-service`) with Trivy, `--severity HIGH,CRITICAL --exit-code 1 --ignore-unfixed`: every HIGH/CRITICAL that has a published fix fails the build; findings with **no fix released upstream** do not (python:3.12-slim / Debian 13 had 53 such findings, none patchable). Images apply OS updates at build (`apt-get upgrade`, `apk upgrade`); nginx base is `nginx:1.30-alpine` (1.28 no longer gets fixes). The filesystem scan (lockfiles), pip-audit and npm audit stay strict. **Third-party images** (postgres, redis, mailpit) are not scanned yet: bumping their tags and adding them to the scan is required before delivery (v1.0.0). Narrows ENF-09 and cahier §12.3 step 4 for unfixed image findings only. |
| D-39 | Who chooses the temporary password (EF-08, T-08, 30 Nov 2026) | Approved by the project owner. The **administrator types it** in the account-creation form; it must pass the RG-03 policy (12 characters, not a common password) and the account is created with `must_change_password = true`. The server never generates or returns a password. |
| D-40 | Reactivating an account (T-08, 30 Nov 2026) | Approved by the project owner. Added to T-08: `POST /api/users/<id>/reactivate`, Admin only (same §3.2 row as deactivation), version-checked (RG-26) and audited. Not in the cahier; it only undoes a deactivation (EF-09). The user logs in again normally (tokens revoked at deactivation stay revoked). |
| D-41 | Order of T-08, T-10, T-11 (30 Nov 2026) | Approved by the project owner. T-08 is split: its **model layer** (roles, phone, lockout fields, `PasswordHistory`, RG-03 validators) lands first because T-10 and T-11 need `User.role`; then **T-10** (permission matrix) and **T-11** (audit log) are built in full; then the rest of T-08 (admin endpoints, deactivation with token revocation, role change, unlock, reactivation) uses `HasAction` and `audit.log()` directly. No temporary permission or audit stub. |
| D-42 | Visual identity v2 (30 Nov 2026) | Approved by the project owner. **Odoo ergonomics, MediCAB look.** Spec: `docs/ui-identity.md` (tokens, fonts, signature components). It **supersedes** the colours, fonts and icon style of cahier §9.1–9.2 and of earlier mockups. Never use Odoo colours, logo or icons. |
| D-43 | Endpoints outside the matrix (T-09, 1 Dec 2026) | Approved by the project owner. `auth/me` and `auth/change-password` use a new marker `SelfServiceEndpoint` (any authenticated user, no §3.2 row, allowed while a password change is forced — D-19), pinned in a test like the public views. `auth/logout` is a **public** endpoint (refresh cookie + D-20 check), so a user can log out after the access token expired. No other security extras in T-09 (no access-token revocation at logout, no revocation of other sessions on password change, no throttle on reset requests, no audit events beyond EF-57). |
| D-44 | RG-01 failure window (T-09, 1 Dec 2026) | Approved by the project owner. "5 échecs consécutifs en 15 min" = a **streak counted from its first failure**: if the first failure of the current streak is older than 15 min, the streak restarts. A successful login or the lock itself resets the streak. New field `User.failed_login_first_at`. |
| D-45 | Version of security bookkeeping (T-09, 1 Dec 2026) | Approved by the project owner. Login bookkeeping (failure streak, `locked_until`, `last_login`) is written under a row lock **without** bumping `version`, so a login never makes an admin's open account form fail with 409. Password change and reset bump `version` under a row lock through `set_password` (needed for the D-34 history), not `update_with_version`. ADR-0004. |
| D-46 | Patients frontend scope (T-23, 1 Dec 2026) | Answered by the project owner. (1) The doctor-only **allergy badge** in the patient header and its e2e (secretary does not see it) **move to T-31**: allergies are built in T-29. (2) The **« Solde dû »** smart counter and the list columns **« Prochain rendez-vous » / « Solde dû »** stay hidden until T-26 (scheduling) and T-40 (billing) add the data to the API, so EF-18 is partly delivered in T-23 (no placeholders). (3) The mockup status **« À suivre »** is not added: the cahier wins; the status control offers Actif / Archivé, a merged file shows « Fusionné » read only. |
| D-47 | Day-closing vs §6.7 (T-26, 2 Dec 2026) | Answered by the project owner. The day-closing (EF-32) lists the appointments of the day still « Confirmé » and offers **only « Absent »** (Confirmé → Absent is in §6.7). « Terminé » is reached only through the consultation flow (En consultation → Terminé); no Confirmé → Terminé transition is added, so RG-12 stays exact. EF-32 updated. |
| D-48 | Agenda calendar vs D-05 (T-26, 2 Dec 2026) | Approved by the project owner. **Documented exception to D-05:** `GET /api/appointments/calendar` is unpaginated, for a window of at most **42 days** (larger → 400 `calendar_range_too_large`) and a hard cap of **2000 rows** (more → 400 `calendar_too_many_rows`). Every other list keeps 25 per page. |
| D-49 | Seed dates (T-26, 2 Dec 2026) | Approved by the project owner. The seed is relative to a reference date **`SEED_TODAY`** (default: today in Africa/Casablanca); the same `SEED_TODAY` gives identical data. Appointments: the 90 days before `SEED_TODAY` with final statuses only (Terminé / Absent / Annulé); `SEED_TODAY` itself a waiting-room mix (Confirmé, Arrivé, En consultation, Terminé); the next 30 days Planifié / Confirmé. Tests use a fixed `SEED_TODAY`. EF-27 suggestions (same decision round): the next 3 free, non-overlapping slots of the same duration, valid for RG-09/RG-10 and free for doctor and patient, searched up to 30 days ahead; when moving, the appointment itself is excluded from the conflict check and from the busy times. |

## Still pending (not blocking T-01 → T-13)

- Supervisor validation of the cahier v2.0 (L-01).
- Verify Moroccan public holiday dates (T-24) and AMO reimbursement rates (T-53).
