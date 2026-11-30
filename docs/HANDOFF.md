# HANDOFF.md — MediCAB project context

Paste or attach this file at the start of any new conversation with Claude about this project. It summarises everything decided so far. The detailed sources of truth are `docs/DECISIONS.md`, `docs/cahier-des-charges.md`, `PLAN.md` and `CLAUDE.md`.

## 1. Who and what

- **Project:** MediCAB — integrated information system for a general-practice clinic in Morocco. End-of-year engineering project (EMSI, 2026–2027), supervisor Driss Essabar.
- **Team:** 9 members on paper (2 frontend, 2 backend, 2 AI, 2 DevOps, 1 QA). In practice **I build almost everything myself with Claude Code** (paid subscription). Teammates each present one domain at the defence.
- **Deadline:** start Tue 1 Dec 2026 (J1) → v1.0.0 (Lot 1 accepted) Fri 11 Dec (J11) → v1.1.0 (delivery) Mon 14 Dec 2026 (J14).
- **Goal:** the most impressive possible project, elite Odoo-like UI, and **zero anomalies** when another team tests it.

## 2. History (why we rebuilt)

- The team first produced a demo with ChatGPT free: `https://github.com/Mamine197/cabinet-medical` (I don't have push access; I use a fork). Audit findings: frontend was one 3,078-line Angular component with no routing; most of 31 "modules" only saved data in the browser (localStorage); the AI proxy was `AllowAny` (no auth, no audit); the "Scikit-Learn no-show model" was hand-written if-rules; triage fallback returned hard-coded past slots; Gemini cloud calls contradicted the "local AI" cahier; no Docker, no CI.
- The original cahier des charges v1.0 (18 Oct 2026) had the right structure but was vague ("selon besoin", thresholds "à définir"), had no business rules and no measurable criteria.
- Decision: **rebuild from scratch** in the same repo history (branch `v2`, old demo tagged `demo-v0`), reusing only ideas.

## 3. Key decisions (all final)

- **Clarifications:** `docs/DECISIONS.md` (D-01 → D-37) answers Claude Code's pre-flight review and overrides older wording.
- **Requirements:** cahier v2.0 — 75 functional requirements (EF), 30 business rules (RG), 30 non-functional (ENF), AI requirements (IA-01–IA-10), 14 acceptance criteria (CA), exact permission matrix for 4 roles (Médecin, Secrétaire, Responsable, Admin technique).
- **Scope by lots:** Lot 1 (Must, by 11 Dec), Lot 2 (Should, J12: dictation, AI summary, AMO simulation, email reminders, Ctrl+K, dark mode), Lot 3 (only if time: real-time notifications, ICD-10, 2FA, QR on prescriptions, Arabic RTL, no-show ML, online booking, Prometheus/Grafana). Cut Lot 2 first if late; never cut tests or bug bashes.
- **Removed from the demo:** stock/inventory/lots, suppliers/purchasing, triage chatbot (gives diagnoses — excluded), Gemini API, localStorage persistence, fake "Scikit-Learn" claim. CNSS calculator moved from AI to deterministic billing (AMO simulation, Lot 2).
- **Stack:** Angular (latest, standalone, signals) + Tailwind + PrimeNG unstyled + FullCalendar + ECharts · Django 5.2 LTS + DRF + drf-spectacular + SimpleJWT · PostgreSQL 16 (btree_gist, unaccent, pg_trgm) · FastAPI + Pydantic + Ollama (local only) + faster-whisper · Celery/Redis (Lot 2 reminders) · Docker Compose + Nginx + Mailpit · GitHub Actions · pytest, Vitest, Playwright (Python), axe-core, k6.
- **AI rules:** drafts only, doctor accepts section by section; no identifying data sent to the model; JSON schema validation + one retry; controlled error if Ollama is down; local model only; evaluation on 40 fictitious cases.
- **UI:** Odoo-like structure (app launcher grid, navbar, control panel with facet search, list/kanban/form/calendar/graph views, statusbar, smart buttons, chatter). Original icons and name — never Odoo assets. **Mockups approved 30 Nov 2026:** https://claude.ai/artifact/SaHuJHGPBPqNp1A8EKoeYH (sources in `docs/mockups/`: Lanceur, Patients, FichePatient, SalleAttente, Consultation).
- **Cahier des charges (live doc):** https://claude.ai/artifact/JByisyY5JkcQrAMSS6ZSdf (Markdown copy in `docs/cahier-des-charges.md`).

## 4. How the work runs

- `PLAN.md` has 61 tasks (T-01 → T-61), one per Claude Code session, grouped by day J1–J14.
- Loop per task: `/clear` → plan mode (Shift+Tab) → paste the task prompt from `PLAN.md` with the task number → review the plan → let it build → `make check` → check screens by hand (mockup, dark mode, 768 px, keyboard) → commit → push → next.
- Only I can do: verify Moroccan holiday dates (T-24), verify AMO reimbursement rates (T-53), click through bug bashes (T-50, T-59), run the AI evaluation locally (T-57), record the demo (T-61), get the supervisor's OK on the cahier.

## 5. My environment

- Windows, **Git Bash (MINGW64)**, project at `~/Desktop/projet/medicab`, branch `v2` on **my fork `Mouadx07/cabinet-medical`** (original: `Mamine197/cabinet-medical`); old demo tagged `demo-v0`; read-only reference clone in `../demo-v0`.
- `make` installed via `winget install ezwinports.make`; `git config core.autocrlf input`.
- Docker Desktop for Windows. **Ollama runs natively on Windows** (not in Docker): the ai-service reaches it at `http://host.docker.internal:11434`; the ollama container is an optional compose profile. Model: `qwen2.5:7b`.

## 6. How Claude should help me in a new conversation

- Treat `docs/DECISIONS.md`, `docs/cahier-des-charges.md`, `PLAN.md` and `CLAUDE.md` as the source of truth (DECISIONS wins on conflicts); cite requirement and task IDs.
- Be concrete: exact commands for Windows Git Bash, exact prompts to paste into Claude Code.
- Never change a requirement silently. If something must change (scope, stack, rule), say so explicitly and tell me what to update in the cahier/PLAN/CLAUDE.md.
- If I'm behind schedule, help me decide what to cut from Lot 2/3, never tests.
- Answer in English (the cahier and UI text are in French).

## 7. Status log (I update this daily)

| Date | Last task done | Notes / blockers |
| --- | --- | --- |
| 30 Nov 2026 | Setup: fork, branch `v2`, kit committed; pre-flight review answered in DECISIONS.md | Next: T-01 |
