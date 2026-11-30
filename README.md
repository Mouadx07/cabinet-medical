# MediCAB

Système d’information intégré pour un cabinet de médecine générale au Maroc : patients, dossier médical, agenda et salle d’attente, consultations, ordonnances et documents PDF, facturation, tableaux de bord, journal d’audit et assistant IA **local** qui rédige des brouillons SOAP validés par le médecin.

## Documents de référence

| Document                                                   | Rôle                                        |
| ---------------------------------------------------------- | ------------------------------------------- |
| [`docs/cahier-des-charges.md`](docs/cahier-des-charges.md) | Exigences (EF, RG, ENF, IA, CA, M)          |
| [`docs/DECISIONS.md`](docs/DECISIONS.md)                   | Clarifications contraignantes (D-01 → D-37) |
| [`the plan`](the plan)                                       | Plan d’exécution, une tâche T-xx à la fois  |
| [`the coding conventions`](the coding conventions)                                   | Conventions de code du dépôt                |
| [`docs/adr/`](docs/adr/)                                   | Fiches de décision d’architecture (ENF-30)  |

## Prérequis

- **Docker** (Docker Desktop sous Windows)
- **make** — sous Windows : `winget install ezwinports.make`
- **Git** avec fins de ligne LF : `git config core.autocrlf input`
- **Python 3.12+** pour le backend et les hooks pre-commit
- **Node.js 24** (≥ 24.0, Angular 21 — D-37) pour le frontend et Prettier

## Démarrage rapide

```bash
git clone https://github.com/Mouadx07/cabinet-medical.git medicab
cd medicab
git checkout v2

cp .env.example .env          # puis renseigner les secrets vides
python -m pip install pre-commit
make hooks                    # installe les hooks pre-commit et commit-msg
make venv                     # crée backend/.venv (Python 3.12) et installe les dépendances
make fe-install               # installe les dépendances du frontend (npm ci)
make check                    # lint + tests + taille du bundle (ENF-15)
```

Frontend en développement : `cd frontend && npm start` (http://localhost:4200, `/api` relayé vers `http://localhost:8000`). La page `/design-system` présente les jetons de design.

`make test` démarre automatiquement une base PostgreSQL 16 jetable (conteneur `medicab-test-db`, `127.0.0.1:55432`) : Docker doit être lancé.

L’API expose `/api/health` ; le schéma OpenAPI et Swagger UI (`/api/schema`, `/api/docs`) sont actifs en développement et désactivés en production sauf si `API_DOCS_ENABLED=true`. Les URL de l’API ne se terminent jamais par `/`.

La pile complète (`make up`, `make seed`, …) arrive avec la tâche T-05. `make help` liste les commandes.

> **Ollama** tourne nativement sur l’hôte (D-29) : installer Ollama puis `ollama pull qwen2.5:7b`. L’application démarre même si Ollama est arrêté.

## Organisation du dépôt

```
frontend/      Application Angular
backend/       API Django (une application par domaine)
ai-service/    Service FastAPI, prompts versionnés, jeu d’évaluation
e2e/           Tests Playwright de bout en bout
infra/         Nginx, Compose, scripts de sauvegarde, SQL d’initialisation
docs/          Cahier des charges, ADR, UML, rapports, maquettes
scripts/       Outils du dépôt (hooks git)
```

## Conventions

- **Commits** au format [Conventional Commits](https://www.conventionalcommits.org/fr/) citant les exigences : `feat(scheduling): contrainte anti-chevauchement (RG-08, RG-11)`. Le hook `commit-msg` refuse les autres formats.
- **Branches** courtes nommées par exigence : `feat/EF-27-controle-disponibilite`, `fix/RG-22-numerotation`.
- **Aucun secret** dans le dépôt (ENF-08) : `.env` est ignoré, gitleaks tourne à chaque commit.
- **Qualité** (ENF-27) : ruff, ruff format et Prettier à chaque commit ; `make check` avant chaque commit.
