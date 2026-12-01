# ADR-0001 — Pile technique

- **Statut :** Acceptée
- **Date :** 30/11/2026
- **Exigences :** cahier §10.1, §10.2, ENF-08, ENF-27, ENF-29, IA-05 ; décisions D-24, D-25, D-29, D-30, D-31, D-37

## Contexte

La démonstration initiale (tag `demo-v0`) a montré ses limites : un composant Angular unique de plus de 3 000 lignes sans routage, des données métier stockées dans le navigateur (localStorage), un proxy IA sans authentification, des appels à une API LLM dans le cloud, ni Docker ni CI.

MediCAB doit être livré en 14 jours (v1.0.0 le 11/12/2026, v1.1.0 le 14/12/2026), résister à une campagne de tests d’une équipe externe (zéro anomalie bloquante ou majeure), respecter la loi 09-08 sur les données personnelles et garder l’IA **locale**.

## Décision

| Couche           | Choix                                                                                                                                                                                          |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Interface        | Angular 21 (fixé par D-37), composants autonomes, signals, TypeScript strict, Tailwind CSS, PrimeNG en mode non stylé, FullCalendar, Apache ECharts, icônes Lucide, police Inter auto-hébergée |
| API métier       | Django 5.2 LTS, Django REST Framework, drf-spectacular (OpenAPI), SimpleJWT, django-filter, argon2, WeasyPrint                                                                                 |
| Base de données  | PostgreSQL 16 avec `btree_gist`, `unaccent`, `pg_trgm` (extensions créées par migration, D-31)                                                                                                 |
| Cache et files   | Redis (cache et limitation de débit dès le Lot 1) ; Celery uniquement au Lot 2 pour les rappels (D-30)                                                                                         |
| Service IA       | FastAPI, Pydantic v2, httpx ; Ollama **natif sur l’hôte**, modèle `qwen2.5:7b` (D-29) ; faster-whisper au Lot 2                                                                                |
| Infrastructure   | Docker Compose, Nginx (TLS, seul point d’entrée), Mailpit, GitHub Actions                                                                                                                      |
| Tests            | pytest, pytest-django, factory_boy, Vitest, Playwright (Python) et axe-core, k6                                                                                                                |
| Qualité du dépôt | pre-commit : ruff, ruff format, Prettier, gitleaks, contrôle Conventional Commits                                                                                                              |

Principes associés :

- **Monodépôt** (§10.2) : `frontend/`, `backend/`, `ai-service/`, `e2e/`, `infra/`, `docs/`.
- **Contrat d’API unique** : le schéma OpenAPI est généré par Django, le client Angular est généré depuis ce schéma, et la CI échoue en cas d’écart (ENF-29).
- **Nginx seul exposé** ; le service IA n’est joignable que par Django (réseau interne + jeton de service).
- **Aucune donnée métier dans le navigateur** ; jeton d’accès en mémoire, jeton de rafraîchissement en cookie httpOnly.

## Options écartées

- **API LLM dans le cloud (Gemini, OpenAI…)** : incompatible avec l’exigence d’IA locale et la loi 09-08 (données de santé).
- **Ollama dans un conteneur par défaut** : performances médiocres sans GPU sous Docker Desktop Windows ; conservé comme profil Compose optionnel `ollama`.
- **Persistance localStorage de la démo** : aucune garantie d’intégrité, d’audit ni de confidentialité.
- **Bibliothèque de composants stylée (PrimeNG thémé, Angular Material)** : l’interface façon Odoo exige un contrôle total du rendu ; PrimeNG non stylé fournit le comportement et l’accessibilité, Tailwind et nos jetons fournissent l’apparence.
- **Node/NestJS pour l’API** : Django apporte ORM, migrations, administration, contraintes PostgreSQL et un écosystème de sécurité mûr, ce qui réduit le risque sur 14 jours.

## Révision du 30/11/2026 (D-37)

PrimeNG 22 (seule version compatible avec Angular 22) est distribué sous la licence propriétaire « PrimeUI » avec clé de licence ; la dernière version MIT est PrimeNG 21.1.10, qui exige Angular 21. Le frontend est donc fixé sur **Angular 21.2.x + PrimeNG 21.1.10**, au lieu de « dernière version stable » (cahier §10.1). Angular 21 reste maintenu jusqu’à mai 2027 environ. Paquets retenus : `@lucide/angular`, `@fontsource/inter`, `@fontsource/manrope` (ajouté en T-14 pour l’identité v2, D-42), `eslint` + `@eslint/js` + `angular-eslint` + `typescript-eslint`, `tailwindcss` + `@tailwindcss/postcss` + `postcss`, `vitest` + `jsdom` + `@vitest/coverage-v8`, `@angular/cdk` (dépendance de PrimeNG).

## Conséquences

- Trois langages d’exécution (TypeScript, Python ×2) : chaque service a ses propres tests et seuils de couverture (ENF-28).
- `make` et Docker sont les seuls prérequis pour lancer l’application (D-26) ; Python et Node sont nécessaires pour les hooks de développement.
- Ollama doit être installé et démarré sur le poste de démonstration ; son absence produit une erreur contrôlée, jamais une panne (IA-04).
- Toute nouvelle dépendance hors de cette fiche, de `the plan` et de `the coding conventions` nécessite une validation explicite (D-25).
