# Rapport de performance MediCAB (T-58, CA-11)

Seuils du cahier §8.3 (ENF-11 à ENF-17), mesurés le 6 décembre 2026 sur le jeu de données du
cahier, avec 20 utilisateurs simultanés. Valeurs détaillées : `perf-k6.json` (k6) et
`perf-lighthouse.json` (Lighthouse CI).

## Résultat

| ID     | Mesure                                               | Seuil        | Mesuré            | Résultat |
| ------ | ---------------------------------------------------- | ------------ | ----------------- | -------- |
| ENF-11 | Lecture API, p95 (2 715 requêtes)                    | ≤ 300 ms     | 77 ms             | Tenu     |
| ENF-12 | Écriture API, p95 (582 requêtes)                     | ≤ 500 ms     | 84 ms             | Tenu     |
| ENF-13 | Premier affichage (LCP), p95 (38 chargements)        | ≤ 2,5 s      | 337 ms            | Tenu     |
| ENF-14 | Navigation entre écrans, p95 (324 navigations, D-63) | ≤ 300 ms     | 120 ms            | Tenu     |
| ENF-15 | Bundle initial Angular (gzip)                        | ≤ 500 Ko     | 67,5 Ko           | Tenu     |
| ENF-16 | Génération d’un PDF, p95 (166 PDF)                   | ≤ 2 s        | 221 ms            | Tenu     |
| ENF-17 | Lighthouse (médiane de 3 passages, 6 écrans)         | 90 / 95 / 95 | 100 / ≥ 98 / ≥ 96 | Tenu     |

Pendant la charge : 0 % d’erreur HTTP, 100 % des vérifications réussies (3 463).

## Méthode

- **Données** : `make perf-up` démarre la pile de production sur un volume PostgreSQL à part
  (`infra/compose/perf.yml`, la base de démonstration n’est pas touchée), charge le jeu de
  démonstration puis `seed_perf` : 10 000 patients, 50 000 rendez-vous (206 240 changements de
  statut) et 30 000 consultations finalisées, fictifs, dans le passé (2024 → 3 mois avant la
  date du jeu de démonstration). Au moment de la mesure, la base comptait 12 072 patients,
  54 431 rendez-vous et 31 694 consultations (démonstration et écritures des tirs précédents
  comprises).
- **Charge** (`make perf`, `e2e/perf/load.js`, k6 1.8.3) : 20 utilisateurs API pendant 3 min
  (secrétaire et médecin ; 5 % PDF, 5 % création et modification de patient, 5 % prise et
  annulation de rendez-vous, le reste en lectures, 0,5 à 1,5 s de réflexion), et en même temps
  2 navigateurs Chromium qui chargent l’application puis naviguent d’écran en écran.
- **Navigation (ENF-14, D-63)** : chronométrée dans la page, du clic jusqu’au nouvel écran
  affiché (son URL et sa page ; les données peuvent encore charger derrière un squelette,
  §9.4). Le temps jusqu’aux données affichées est aussi mesuré, sans seuil (tableau ci-dessous).
- **Seuils** : k6 échoue si un seuil est dépassé ; `e2e/perf/check_summary.py` échoue aussi si
  une mesure seuillée est vide (k6 la laisserait passer).
- **Lighthouse** (`make lighthouse`, `@lhci/cli` 0.16.1) : profil bureau, 3 passages par écran,
  médiane ; `/login` à froid, puis 5 écrans connectés (secrétaire). En CI sur `main` et les pull
  requests, sur le jeu de démonstration.
- **Poste** : PC Windows 11, Docker Desktop (12 processeurs, 16 Go). Le générateur de charge,
  les navigateurs et le serveur partagent la même machine : les temps du navigateur sont
  pessimistes par rapport à un poste du cabinet séparé du serveur.
- **Quand** : à la demande (`make perf-up`, puis `make perf`) ; `make up` revient à la base de
  démonstration.

## Navigation par écran (p95, ms)

| Écran                               | Écran affiché (ENF-14) | Données affichées |
| ----------------------------------- | ---------------------- | ----------------- |
| Accueil (lanceur)                   | 98                     | 208               |
| Patients                            | 110                    | 225               |
| Dossier patient                     | 133                    | 265               |
| Agenda (semaine, tous les médecins) | 172                    | 373               |
| Salle d’attente                     | 104                    | 217               |
| Facturation                         | 89                     | 220               |
| Tous écrans                         | 120                    | 296               |

## Corrections (les pires cas)

| Point                   | Cause                                                                                                                 | Correction                                                                                                                                                     | Avant → après                                                                                                                                |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Liste des patients      | Les sous-requêtes (prochain rendez-vous, solde dû) tournaient pour chaque ligne sautée par l’OFFSET                   | La page est découpée sur les identifiants, puis seules ses 25 lignes sont lues ; index `(status, last_name, first_name, file_number)` dans l’ordre de la liste | p95 582 → 178 ms (tir intermédiaire) ; 69 ms au tir final                                                                                    |
| Liste des consultations | Tri sans index                                                                                                        | Index `(-date, -created_at)`                                                                                                                                   | p95 441 → 139 ms (tir intermédiaire) ; 79 ms au tir final                                                                                    |
| Disponibilités (agenda) | 5 requêtes par jour (34 pour une semaine, 210 pour 42 jours)                                                          | Fermetures, horaires et rendez-vous lus une fois pour la période                                                                                               | ≤ 8 requêtes quelle que soit la période                                                                                                      |
| Calendrier de l’agenda  | Jointure de toute la table patients (hachage de 11 500 lignes) et colonnes inutiles                                   | Seules les colonnes affichées ; patients de la page lus par clé                                                                                                | SQL 44 → 14 ms, réponse 118 → 84 ms (158 rendez-vous)                                                                                        |
| Écran agenda            | Données demandées après le premier dessin du calendrier, puis calendrier dessiné deux fois (rendez-vous, puis heures) | Période de l’URL demandée dès l’ouverture ; heures et rendez-vous en un seul dessin                                                                            | Sans charge : 543 → environ 120 ms ; en charge, données affichées médiane 1 149 → 277 ms (le premier tir était sur une machine plus chargée) |

Tests qui gardent ces corrections : `backend/patients/tests/test_list_performance.py`,
`backend/scheduling/tests/test_reading.py` (`test_enf11_*`), les specs `test_enf14_*` du
calendrier et de l’agenda, et `infra/tests/test_perf_thresholds.py` (les seuils du cahier).

## Lighthouse (médiane de 3 passages)

| Écran                | Performance | Accessibilité | Bonnes pratiques |
| -------------------- | ----------- | ------------- | ---------------- |
| `/login`             | 100         | 100           | 96               |
| `/`                  | 100         | 100           | 100              |
| `/apps/patients`     | 100         | 98            | 100              |
| Dossier patient      | 100         | 99            | 100              |
| `/apps/agenda`       | 100         | 99            | 100              |
| `/apps/waiting-room` | 100         | 98            | 100              |
