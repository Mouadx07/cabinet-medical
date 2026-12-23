# MediCAB

[![CI](https://github.com/Mouadx07/cabinet-medical/actions/workflows/ci.yml/badge.svg?branch=v2)](https://github.com/Mouadx07/cabinet-medical/actions/workflows/ci.yml?query=branch%3Av2)

Système d’information intégré pour un cabinet de médecine générale au Maroc : patients, dossier médical, agenda et salle d’attente, consultations, ordonnances et documents PDF, facturation, tableaux de bord, journal d’audit et assistant IA **local** qui rédige des brouillons SOAP validés par le médecin.

## Documents de référence

| Document                                                             | Rôle                                                                          |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [`docs/guide-installation.md`](docs/guide-installation.md)           | Guide d’installation pas à pas, réglages, problèmes fréquents (L-11)          |
| [`docs/guide-utilisateur.md`](docs/guide-utilisateur.md)             | Guide utilisateur par rôle, avec captures (L-11)                              |
| [`docs/cahier-des-charges.md`](docs/cahier-des-charges.md)           | Exigences (EF, RG, ENF, IA, CA, M)                                            |
| [`docs/DECISIONS.md`](docs/DECISIONS.md)                             | Clarifications contraignantes du cahier (D-01 → D-69)                         |
| [`docs/adr/`](docs/adr/)                                             | Fiches de décision d’architecture (ENF-30)                                    |
| [`docs/uml/`](docs/uml/README.md)                                    | Diagrammes UML et schéma relationnel (L-03)                                   |
| [`docs/reports/rapport-recette.md`](docs/reports/rapport-recette.md) | Rapport de recette final : résultats des tests, critères d’acceptation (L-09) |
| [`docs/reports/tracabilite.md`](docs/reports/tracabilite.md)         | Matrice de traçabilité exigence → tests, générée (L-09)                       |
| [`docs/backup-restore.md`](docs/backup-restore.md)                   | Sauvegarde, restauration et remise en service (ENF-24, ENF-25)                |

## Prérequis

- **Docker** (Docker Desktop sous Windows) et **make** — sous Windows : `winget install ezwinports.make` (D-26). C’est tout ce qu’il faut pour lancer l’application.
- Pour développer et lancer les tests sur l’hôte : **Git** (avec Git Bash sous Windows) et fins de ligne LF (`git config core.autocrlf input`), **Python 3.12+**, **Node.js 24** (≥ 24.0, Angular 21 — D-37).
- Pour les PDF générés par WeasyPrint (tests backend sur l’hôte) : **Pango**. Sous Windows : `winget install MSYS2.MSYS2`, puis `C:\msys64\usr\bin\bash.exe -lc "pacman -S --noconfirm mingw-w64-ucrt-x86_64-pango"` ; le Makefile indique à WeasyPrint le dossier `C:/msys64/ucrt64/bin` (variable `WEASYPRINT_DLL_DIRECTORIES`, modifiable). Sous Linux : paquets `libpango-1.0-0 libpangoft2-1.0-0 libharfbuzz-subset0`. L’image Docker les contient déjà.

## Lancer l’application

```bash
git clone https://github.com/Mouadx07/cabinet-medical.git medicab
cd medicab
git checkout v2
make up
```

`make up` crée `.env` à partir de `.env.example` s’il n’existe pas, génère une valeur aléatoire pour chaque secret vide (`DJANGO_SECRET_KEY`, `POSTGRES_PASSWORD`, `AI_SERVICE_TOKEN`, `BACKUP_PASSPHRASE`) sans jamais écraser une valeur déjà renseignée, puis construit et démarre la pile et attend qu’elle soit saine.

| Adresse                      | Service                                                           |
| ---------------------------- | ----------------------------------------------------------------- |
| https://localhost            | Application (Nginx : Angular, `/api` → Django) ; http → https     |
| https://localhost/api/health | État de l’API                                                     |
| http://127.0.0.1:8025        | Mailpit (e-mails de développement, accessible depuis l’hôte seul) |

Rien d’autre n’est publié (D-28), sauf Grafana sur http://127.0.0.1:3000 quand la supervision est activée (voir « Supervision », D-66) : PostgreSQL, Redis, le service IA et les services Celery (`worker`, `beat`) ne sont joignables que sur le réseau interne Docker.

| Commande            | Effet                                                                                    |
| ------------------- | ---------------------------------------------------------------------------------------- |
| `make up`           | Construit et lance la pile (images de production)                                        |
| `make dev`          | Même pile avec rechargement à chaud : Django `runserver`, uvicorn `--reload`, `ng serve` |
| `make down`         | Arrête la pile, supervision comprise (les volumes de données sont conservés)             |
| `make logs`         | Suit les journaux                                                                        |
| `make env`          | Crée ou complète `.env` seulement                                                        |
| `make seed`         | Charge les données de démonstration (voir plus bas)                                      |
| `make reminders`    | Envoie tout de suite les rappels e-mail de demain (voir « Rappels e-mail »)              |
| `make train-noshow` | Entraîne la prévision des absences (EF-74) et écrit son rapport                          |
| `make help`         | Liste toutes les commandes                                                               |

**Certificat HTTPS (D-27).** Sans action de votre part, Nginx génère au premier démarrage un certificat auto-signé : le navigateur affiche un avertissement. Pour un certificat reconnu, installer [mkcert](https://github.com/FiloSottile/mkcert) puis :

```bash
mkcert -install
mkcert -cert-file infra/certs/cert.pem -key-file infra/certs/key.pem localhost 127.0.0.1 ::1
make up
```

## Rappels e-mail (EF-66)

Chaque jour à 18 h (heure de Casablanca), le service `beat` (Celery, D-30) lance l’envoi des rappels des rendez-vous du lendemain, exécuté par le service `worker`. Un rappel part seulement si le patient a accepté les rappels (« Accepte les rappels de rendez-vous »), a une adresse e-mail et n’est ni archivé ni fusionné, et si le rendez-vous est « Planifié » ou « Confirmé » (les rendez-vous annulés ne reçoivent rien). Un rendez-vous n’est rappelé qu’une fois pour un même horaire ; s’il est déplacé, le nouvel horaire est rappelé. Le message ne contient jamais le motif de la consultation. Chaque envoi, réussi ou non, est inscrit au journal d’audit (« Rappel de rendez-vous envoyé », acteur « Système »).

En démonstration, les e-mails arrivent dans Mailpit (http://127.0.0.1:8025). Pour ne pas attendre 18 h : `make reminders`.

## Données de démonstration

```bash
make seed
```

`make seed` (pile démarrée) charge des données **entièrement fictives** et **déterministes** (Annexe B) : relancé, il redonne exactement les mêmes données (mêmes identifiants, rien n’est réécrit). Une donnée de démonstration modifiée à la main reprend sa valeur d’origine ; les données créées par les utilisateurs ne sont jamais touchées.

- 5 comptes (tableau ci-dessous), profil des médecins avec leur INPE ;
- le cabinet « Cabinet médical Al Amal » : horaires (lundi–vendredi 9 h–18 h avec pause, samedi 9 h–13 h), 10 actes, 3 types de rendez-vous reliés à leur acte, jours fériés marocains 2026–2027 ;
- 200 patients (dossiers `P-2025-00001` à `P-2025-00200`), dont 2 archivés et 1 doublon suspecté (`P-2025-00200`, même identité que `P-2025-00023`), avec antécédents et allergies ;
- un catalogue de médicaments ;
- 3 mois d’historique autour du jour de référence `SEED_TODAY` (par défaut aujourd’hui ; `make seed SEED_TODAY=2026-12-11`) : rendez-vous de tous les statuts (passés, du jour en salle d’attente, à venir sur 30 jours), une consultation finalisée par visite, des ordonnances validées ;
- la facturation de ces visites : factures émises (`FAC-AAAA-NNNNN`) payées, partiellement payées ou impayées, paiements en espèces, carte, chèque ou virement, avoirs (`AV-AAAA-NNNNN`, avec remboursement quand la facture était payée) ; le jour de référence, quelques brouillons et des visites encore « à facturer ».

Le seed ne modifie jamais une consultation finalisée, une ordonnance validée ni une facture émise : il ajoute seulement ce qui manque.

Avant de charger les données, `make seed` (option `--reset`) purge les comptes de test laissés par les tests de bout en bout (`…@e2e.medicab.test`, `t12.…@….test`) : un compte auquel rien ne fait référence est supprimé, les autres sont désactivés (RG-27), car le journal d’audit qui les cite ne peut être ni modifié ni effacé (RG-28). Les tests de bout en bout désactivent ou suppriment de même leurs propres comptes en fin de session (`manage.py purge_test_accounts`).

Mot de passe de tous les comptes de démonstration : **`Cabinet-AlAmal-Demo-2026`** (variable `DEMO_PASSWORD` de `.env`, jamais dans le code ; à changer ou à ne pas utiliser hors démonstration).

| Compte                      | Rôle                     |
| --------------------------- | ------------------------ |
| `dr.benali@medicab.test`    | Médecin                  |
| `dr.elidrissi@medicab.test` | Médecin                  |
| `secretariat@medicab.test`  | Secrétaire               |
| `responsable@medicab.test`  | Responsable du cabinet   |
| `admin@medicab.test`        | Administrateur technique |

## Démonstration (T-61)

Base de démonstration propre avant chaque démonstration ou répétition (les données fictives et les traces des tests de bout en bout sont effacées ; ne jamais le faire sur une base réelle) :

```bash
make down
docker volume rm medicab_pgdata
make up
make seed
make train-noshow
```

L’assistant IA tourne sans réseau : la démonstration se termine Wi-Fi coupé (Ollama et la dictée sont sur la machine).

## Supervision (ENF-26, optionnelle)

Prometheus et Grafana tournent dans le profil Compose `monitoring`, désactivé par défaut : `make up` lance exactement la pile habituelle (mêmes services, mêmes ports).

```bash
make up MONITORING=1          # pile + Prometheus + Grafana (aussi : make dev MONITORING=1)
make down                     # arrête tout, supervision comprise
```

| Accès                 | Détail                                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------------------------- |
| http://127.0.0.1:3000 | Grafana, **depuis le serveur du cabinet uniquement** (boucle locale, jamais exposé sur le réseau, D-66) |
| Identifiant           | `admin`                                                                                                 |
| Mot de passe          | `GRAFANA_ADMIN_PASSWORD` dans `.env`, généré par `make env` (Grafana refuse de démarrer sans lui)       |
| Tableau de bord       | Dossier « MediCAB » → « MediCAB — Exploitation » (provisionné, non modifiable depuis l’interface)       |

Le tableau montre, seuils tracés : latence API p95 des lectures (300 ms, ENF-11) et des écritures (500 ms, ENF-12), requêtes et taux de 5xx (1 %), brouillon IA p95 (20 s, IA-06), appels IA par fonction et résultat, rapport de la dictée (1,5, IA-10), âge de la dernière sauvegarde (26 h), AUC de la prévision des absences face à la référence et date d’entraînement, rendez-vous du jour, patients en attente et alertes actives. Les six règles d’alerte sont évaluées par Prometheus et affichées dans Grafana ; il n’y a pas de canal de notification (pas d’Alertmanager). Avec la supervision active, la page « Santé du système » de l’administrateur propose « Ouvrir la supervision (Grafana) ».

Prometheus ne publie aucun port : il lit `/metrics` du backend et du service IA sur le réseau interne `metrics` toutes les 15 s et garde 15 jours d’historique (1 Go au plus). Nginx répond 404 à `/metrics` et `/api/metrics`. Les métriques ne portent que des modèles d’URL (`/api/patients/{pk}`) et des valeurs fixes : jamais un identifiant, un nom ni une donnée clinique.

Mémoire du profil (`docker stats`, 22/12/2026) : Prometheus 146 Mio et Grafana 151 Mio au repos (≈ 0,3 Gio) ; sous `make perf` (3 min, 20 utilisateurs API et 2 navigateurs) : 126 Mio et 246 Mio au plus (≈ 0,37 Gio). Le coût par requête des métriques est d’environ 40 µs.

## Sauvegarde et restauration

```bash
make backup                   # pg_dump chiffré (gpg AES-256, BACKUP_PASSPHRASE) dans backups/, avant chaque déploiement
make restore                  # restaure la dernière sauvegarde dans un conteneur isolé, sans réseau, et compare les lignes
```

Procédure complète, conservation de la phrase secrète et remise en service en moins d’une heure : [docs/backup-restore.md](docs/backup-restore.md) (ENF-24, ENF-25, CA-08).

## Développer et tester sur l’hôte

```bash
python -m pip install pre-commit
make hooks                    # installe les hooks pre-commit et commit-msg
make venv                     # crée backend/.venv et ai-service/.venv (Python 3.12)
make fe-install               # installe les dépendances du frontend (npm ci)
make check                    # lint + tests + taille du bundle (ENF-15) + contrat d’API (ENF-29)
```

Frontend seul : `cd frontend && npm start` (http://localhost:4200, `/api` relayé vers `http://localhost:8000`). La page `/design-system` présente les jetons de design.

`make test` démarre automatiquement une base PostgreSQL 16 jetable, distincte de la pile (conteneur `medicab-test-db`, `127.0.0.1:55432`) : Docker doit être lancé. Il lance aussi les tests d’infrastructure (`infra/tests` : Compose, Nginx, `scripts/init-env.sh`, sauvegarde et restauration).

### Documentation générée (L-09, L-11)

```bash
make traceability             # docs/reports/tracabilite.md : exigence → tests, d’après les noms des tests
make screenshots              # docs/guide/img/ : captures du guide utilisateur (pile démarrée, make seed avant)
```

### Contrat d’API et client Angular généré (ENF-29)

Le schéma OpenAPI est exporté depuis Django dans `backend/openapi.yaml`, puis le client Angular est généré depuis ce schéma (ng-openapi-gen) dans `frontend/src/app/core/api/`. Les deux sont committés et ne s’éditent jamais à la main. Après toute modification de l’API :

```bash
make api-client               # régénère backend/openapi.yaml et frontend/src/app/core/api/
```

`make api-client-check` (inclus dans `make check` et la CI) échoue si une régénération modifie ces fichiers.

### Tests de bout en bout

```bash
make up                       # la pile doit tourner
make e2e-venv                 # une fois : e2e/.venv, Playwright et Chromium
make e2e                      # tests Playwright (Python) sur https://localhost (E2E_BASE_URL pour une autre cible)
```

### Intégration continue

`.github/workflows/ci.yml` tourne à chaque pull request et à chaque push sur `main` et `v2` (cahier §12.3) : lint, formatage et types ; tests avec seuils de couverture ; dérive du client d’API ; sécurité (gitleaks sur tout l’historique, pip-audit, npm audit, Trivy sur le dépôt et sur les images, échec sur toute vulnérabilité haute ou critique) ; construction des images Docker ; pile complète puis tests Playwright. Les dépendances pip, npm, Playwright et les couches Docker sont mises en cache.

L’API expose `/api/health` ; le schéma OpenAPI et Swagger UI (`/api/schema`, `/api/docs`) sont actifs en développement et désactivés en production sauf si `API_DOCS_ENABLED=true`. Les URL de l’API ne se terminent jamais par `/`.

> **Ollama** tourne nativement sur l’hôte (D-29) : installer Ollama puis `ollama pull ministral-3:3b` (modèle retenu par l’évaluation, D-64). L’application démarre même si Ollama est arrêté (le service IA signale alors `"ollama":"down"`). Sans installation native, un conteneur optionnel existe : `docker compose --profile ollama up -d`, puis `OLLAMA_BASE_URL=http://ollama:11434` dans `.env` et `make up`.

### Service IA (`ai-service/`)

Service FastAPI (uvicorn) joignable **uniquement depuis Django** (IA-01) : aucun port publié, réseau interne plus un réseau de sortie pour joindre Ollama sur l’hôte (`host.docker.internal`). Toutes les routes `/v1/*` exigent l’en-tête `X-Service-Token` (valeur de `AI_SERVICE_TOKEN`, 32 caractères minimum ; sans elle le service refuse de démarrer).

| Variable              | Défaut                              | Rôle                                                     |
| --------------------- | ----------------------------------- | -------------------------------------------------------- |
| `AI_SERVICE_TOKEN`    | — (obligatoire)                     | Jeton partagé avec Django                                |
| `OLLAMA_BASE_URL`     | `http://host.docker.internal:11434` | Ollama natif sur l’hôte (D-29)                           |
| `OLLAMA_MODEL`        | `ministral-3:3b`                    | Modèle utilisé                                           |
| `OLLAMA_READ_TIMEOUT` | `120`                               | Attente maximale d’une génération (s) ; connexion : 2 s  |
| `AI_DRAFT_TIMEOUT`    | `120`                               | Durée maximale d’un brouillon SOAP, reprise comprise (s) |

- `GET /health` (sans jeton, pour le contrôle de santé du conteneur) répond toujours 200 : `{"status":"ok","ollama":"up"|"down","model":"…"}`. Ollama arrêté n’empêche jamais le service de démarrer (IA-04).
- Journaux JSON sur une ligne, avec identifiant de requête ; pour chaque appel au modèle : modèle, version, version du prompt, durée, jetons et résultat, **jamais le contenu** (IA-07).
- `make venv` crée `ai-service/.venv` ; `make test` lance ses tests (pytest + respx, couverture ≥ 80 %) ; `make lint` vérifie ses types (mypy).

**Évaluation du modèle (T-36, §7.5, L-12)** : 40 cas fictifs dans `ai-service/eval/cases/` (10/8/6/6/5/5 par catégorie), avec constantes et faits attendus et termes interdits. `make eval-ai MODEL=ministral-3:3b` passe chaque cas par le même chemin que l’application (prompt, schéma, nouvelle tentative, contrôles RG-15) contre l’Ollama natif (`EVAL_OLLAMA_URL`, défaut `http://localhost:11434`) et écrit `docs/reports/eval-<modèle>.md` (métriques et seuils de §7.5) et `.json` (brouillons bruts pour la double notation humaine). `LIMIT=3` ou `CASES=COMP-01,HP-02` pour une exécution partielle. Modèle absent ou Ollama arrêté : code 2, aucun rapport. Synthèse des six modèles évalués et choix du modèle (T-57, D-64) : `docs/reports/evaluation-ia.md`.

**Passerelle Django (T-34)** : `POST /api/consultations/<id>/ai/soap-draft`, médecin auteur seulement. Django envoie au service uniquement les notes, l’âge et le sexe ; le nom, le prénom, la CIN, le téléphone et l’e-mail du patient présents dans les notes sont remplacés par « [patient] », « [CIN] », « [téléphone] », « [e-mail] » (IA-05). Chaque appel laisse une ligne `AICall` et un événement d’audit, sans contenu (IA-07).

| Variable                  | Défaut                   | Rôle                                                            |
| ------------------------- | ------------------------ | --------------------------------------------------------------- |
| `AI_SERVICE_URL`          | `http://ai-service:8001` | Adresse interne du service IA                                   |
| `AI_SERVICE_READ_TIMEOUT` | `130`                    | Attente maximale de Django (s), au-dessus de `AI_DRAFT_TIMEOUT` |
| `AI_THROTTLE_RATE`        | `10/min`                 | Appels IA par utilisateur (IA-08), compteur dans Redis          |

Délais en chaîne : service IA 120 s < Django 130 s < gunicorn `--timeout` 150 s = nginx `proxy_read_timeout` 150 s. Gunicorn tourne en `gthread` (3 workers × 4 threads = 12 requêtes simultanées) pour qu’un brouillon long ne bloque pas l’API ; chaque thread garde au plus une connexion PostgreSQL (`CONN_MAX_AGE` 60 s), soit 12 au maximum, bien en dessous du `max_connections` par défaut de PostgreSQL (100).

## Organisation du dépôt

```
compose.yaml   Pile Docker (Nginx, Django, PostgreSQL, Redis, service IA, Mailpit)
frontend/      Application Angular (et image Nginx)
backend/       API Django (une application par domaine)
ai-service/    Service FastAPI, prompts versionnés, jeu d’évaluation
e2e/           Tests Playwright (Python) de bout en bout
infra/         Nginx, surcharges Compose (dev, CI), tests d’infrastructure, SQL d’initialisation
docs/          Cahier des charges, ADR, UML, rapports, maquettes
scripts/       Outils du dépôt (hooks git, init-env.sh, contrôle de dérive du client d’API)
.github/       Pipeline CI (GitHub Actions), modèle de pull request
```

## Conventions

- **Commits** au format [Conventional Commits](https://www.conventionalcommits.org/fr/) citant les exigences : `feat(scheduling): contrainte anti-chevauchement (RG-08, RG-11)`. Le hook `commit-msg` refuse les autres formats.
- **Branches** courtes nommées par exigence : `feat/EF-27-controle-disponibilite`, `fix/RG-22-numerotation`.
- **Aucun secret** dans le dépôt (ENF-08) : `.env` est ignoré, gitleaks tourne à chaque commit.
- **Qualité** (ENF-27) : ruff, ruff format et Prettier à chaque commit ; `make check` avant chaque commit.
