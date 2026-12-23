# Rapport de recette final — MediCAB (L-09)

Bilan des tests automatisés, des critères d’acceptation (cahier §13) et des défauts ouverts, à la livraison du Lot 1, du Lot 2 et de la prévision des absences (Lot 3, EF-74).

| Élément                | Valeur                                                                                                            |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Version testée         | branche `v2`, commit `37e8878` (code identique à celui de la livraison, documentation en plus)                    |
| Date                   | e2e le 12/12/2026 ; porte complète `make check` du 21 au 22/12/2026                                               |
| Poste                  | portable de développement (Windows 11, Docker Desktop, i7-1265U, sans carte graphique)                            |
| Données                | `make seed` (données fictives, Annexe B), base remise à zéro le 12/12/2026                                        |
| Matrice de traçabilité | [`tracabilite.md`](tracabilite.md) : **144 exigences sur 159** citées par au moins un test (2 621 tests analysés) |

## 1. Résultats des tests automatisés

### Porte complète `make check` (identique à la CI)

| Suite                                        | Outil                                          | Tests | Résultat                                             | Couverture (seuil)                          |
| -------------------------------------------- | ---------------------------------------------- | ----: | ---------------------------------------------------- | ------------------------------------------- |
| Backend Django                               | pytest + pytest-django                         | 2 577 | **2 576 réussis**, 1 échec corrigé (voir ci-dessous) | 97,7 % (≥ 80 %)                             |
| Service IA                                   | pytest + respx                                 |   403 | **403 réussis**                                      | 98,6 % (≥ 80 %)                             |
| Infrastructure (Compose, Nginx, scripts, CI) | pytest                                         |   112 | **112 réussis**                                      | —                                           |
| Frontend Angular                             | Vitest                                         | 1 086 | **1 086 réussis** (108 fichiers)                     | lignes 95,1 %, instructions 93,6 % (≥ 70 %) |
| Lint, formatage, types                       | ruff, ruff format, mypy, ESLint, Prettier, tsc |     — | **Conforme**                                         | —                                           |
| Contrat d’API (ENF-29)                       | dérive du client généré                        |     — | **Aucune dérive**                                    | —                                           |
| Bundle initial (ENF-15)                      | `check-bundle-size.mjs`                        |     — | **67,7 Ko**                                          | ≤ 500 Ko gzip                               |

Backend : 2 573 tests rapides avec 4 processus, plus 4 tests lents (`test-backend-slow`). **Échec trouvé et corrigé** : `test_ef74_noshow_probability_level_and_three_factors` comparait un rendez-vous à risque à un patient « habituel » tiré au hasard par la fabrique (âge et consentement aléatoires) ; selon l’ordre d’exécution, ce patient pouvait être jugé plus à risque (0,0924 contre 0,0572). Le patient habituel est maintenant fixé sans aucun facteur de risque documenté, l’assertion est inchangée (commit `37e8878`) ; la suite `predictions` (51 tests) passe en série et en parallèle. Le premier passage de la porte a aussi reformaté deux rapports régénérés (`prevision-absences.md`, `restore-check.md`) et corrigé les fins de ligne d’une ligne de `DECISIONS.md` : aucun code concerné.

### Bout en bout `make e2e` (pile complète, Chromium)

| Suite                                                                                                                                                                                                                                           | Tests | Résultat                 | Durée      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----: | ------------------------ | ---------- |
| Playwright (Python) + axe-core : parcours des 4 rôles, agenda, salle d’attente, consultation et IA, ordonnances, facturation, tableaux de bord, audit, sécurité, accessibilité (768 et 1440 px, thèmes clair et sombre), prévision des absences |   192 | **192 réussis, 0 échec** | 7 min 04 s |

Exécution du 12/12/2026 sur la pile `make up`, avant la remise à zéro de la base de démonstration.

### Intégration continue (CA-07)

Chaque push sur `v2` exécute la même porte, plus les analyses de sécurité (gitleaks sur tout l’historique, pip-audit, npm audit, Trivy sur le dépôt et les six images, échec sur toute vulnérabilité haute ou critique), la construction des images Docker et la pile complète avec Playwright. Dernière exécution verte avant ce rapport : [run 48668723807](https://github.com/Mouadx07/cabinet-medical/actions/runs/48668723807) (commit `71c277f`) : 2 573 tests backend (couverture 97,7 %), 403 tests du service IA (98,6 %), 105 tests d’infrastructure, 1 086 tests Vitest (lignes 95,1 %), 192 tests Playwright ; les six jobs réussis.

## 2. Critères d’acceptation (cahier §13.1)

| Critère | Exigence                                                                   | Preuve                                                                                                                                                                                                                                                                         | Statut          |
| ------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------- |
| CA-01   | Chaque rôle se connecte et voit uniquement son espace                      | `e2e/test_journeys.py` (4 parcours, un par rôle), `e2e/test_shell.py`                                                                                                                                                                                                          | **Atteint**     |
| CA-02   | Aucune ressource protégée accessible hors droits par appel direct          | `backend/common/tests/test_permissions_generated.py` : chaque cellule de la matrice §3.2, positive et négative, générée depuis `common/permissions_matrix.py`                                                                                                                  | **Atteint**     |
| CA-03   | Réservation en conflit refusée, y compris en simultané                     | `test_ca03_twenty_parallel_bookings_exactly_one_succeeds` (20 requêtes parallèles, 1 acceptée), contrainte d’exclusion PostgreSQL (RG-08, RG-11)                                                                                                                               | **Atteint**     |
| CA-04   | Consultation et ordonnance en brouillon jusqu’à validation, puis immuables | tests RG-16 / RG-17 (backend), parcours médecin e2e (modification refusée après finalisation)                                                                                                                                                                                  | **Atteint**     |
| CA-05   | Une sortie IA reste un brouillon modifiable                                | parcours médecin e2e : brouillon modifié puis accepté, étiquette « issu d’un brouillon IA » (RG-19)                                                                                                                                                                            | **Atteint**     |
| CA-06   | Une panne du service IA n’altère aucune donnée                             | `test_ca06_ia04_ollama_unreachable_alters_no_data` (Ollama injoignable : erreur maîtrisée, notes intactes)                                                                                                                                                                     | **Atteint**     |
| CA-07   | Tous les tests tournent dans la CI                                         | `.github/workflows/ci.yml`, tests `test_ca07_*`, run cité au § 1                                                                                                                                                                                                               | **Atteint**     |
| CA-08   | Une sauvegarde est restaurée dans un environnement isolé                   | [`restore-check.md`](restore-check.md) du 12/12/2026 : 40 tables, 0 écart, 6 s, **RÉUSSIE** ; [procédure](../backup-restore.md)                                                                                                                                                | **Atteint**     |
| CA-09   | Indicateurs conformes au jeu de référence (écart 0)                        | `backend/dashboards/tests/test_kpis.py` (`test_ca09_*`)                                                                                                                                                                                                                        | **Atteint**     |
| CA-10   | Factures exactes, numérotées sans trou                                     | `test_ca10_rg22_50_concurrent_emissions_get_50_consecutive_numbers`, tests RG-20 à RG-25                                                                                                                                                                                       | **Atteint**     |
| CA-11   | Seuils de performance tenus                                                | [`performance.md`](performance.md) : ENF-11 77 ms, ENF-12 84 ms, ENF-13 337 ms, ENF-14 120 ms, ENF-15 67,5 Ko le 06/12/2026, 67,7 Ko à la porte du 21/12/2026, ENF-16 221 ms, Lighthouse 100 / ≥ 98 / ≥ 96                                                                     | **Atteint**     |
| CA-12   | Interface conforme WCAG 2.1 AA                                             | `e2e/test_accessibility.py` : axe-core sans violation sérieuse ni critique, 768 et 1440 px, clair et sombre ; contrastes des jetons vérifiés (ENF-18)                                                                                                                          | **Atteint**     |
| CA-13   | Le module IA atteint les seuils d’évaluation                               | [`evaluation-ia.md`](evaluation-ia.md) (D-64) : schéma, ajouts, hors périmètre et mémoire tenus ; **omissions 17,5 % (≤ 10 %) et latence p95 53,4 s (≤ 20 s)** sur le portable, plus faible que la machine de référence §7.4, non mesurée ; double notation humaine en attente | **Non atteint** |
| CA-14   | Chasse aux anomalies : 0 bloquante, 0 majeure                              | [`anomalies.md`](anomalies.md) : campagnes n° 1 et n° 2, 0 bloquante, 0 majeure ouverte ; 1 mineure (A-04) et 1 cosmétique (A-06) documentées                                                                                                                                  | **Atteint**     |

**Bilan : 13 critères sur 14 atteints.** CA-13 est non atteint et documenté ; l’IA reste une aide qui ne produit que des brouillons validés par le médecin (RG-19), ce qui limite l’effet des omissions.

## 3. Exigences sans test nommé

La matrice liste 15 exigences qu’aucun nom de test ne cite. Preuve retenue pour chacune :

| Exigence                                 | Preuve ou statut                                                                                                                                                                                                                                                         |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| EF-47 Numérotation des factures          | Prouvée par les tests RG-22 (`test_rg22_*`) et CA-10, qui portent la même règle.                                                                                                                                                                                         |
| EF-63 Couverture du patient              | Prouvée par les tests EF-64 de la simulation AMO (organisme, n° d’immatriculation, ALD) et `test_ef15_list_filters_by_status_and_coverage`.                                                                                                                              |
| ENF-07 Injections                        | ORM uniquement (seul SQL direct : `SELECT 1` constant du contrôle de santé) ; aucun `innerHTML` ; deux `bypassSecurityTrustResourceUrl` sur des URL `blob:` créées par l’application (aperçu PDF). Checklist ASVS V5 : 22 points conformes ([`asvs-l1.md`](asvs-l1.md)). |
| ENF-15 Bundle initial                    | Contrôlé à chaque `make check` et en CI (`check-bundle-size.mjs`, échec au-delà de 500 Ko) ; 67,5 Ko mesurés le 06/12/2026 ([`performance.md`](performance.md)), 67,7 Ko à la porte `make check` du 21/12/2026.                                                          |
| ENF-21 Navigateurs                       | **Partiel** : tests e2e et Lighthouse sur Chromium (Chrome, Edge). Firefox et Safari ne sont pas testés automatiquement : contrôle manuel des parcours de la démonstration à faire avant la livraison.                                                                   |
| ENF-30 Décisions                         | Fiches ADR 0001 à 0004 dans [`docs/adr/`](../adr/) ; décisions du projet D-01 à D-66 dans `docs/DECISIONS.md`.                                                                                                                                                           |
| CA-13, CA-14                             | Rapports cités au § 2.                                                                                                                                                                                                                                                   |
| EF-67, EF-68, EF-70, EF-71, EF-73, EF-75 | Lot 3 non réalisé (notifications temps réel, CIM-10, double authentification, vérification d’ordonnance, arabe, réservation en ligne).                                                                                                                                   |
| ENF-26 Supervision                       | Lot 3, planifié (T-64, D-66), non réalisé à la date du rapport.                                                                                                                                                                                                          |

## 4. Défauts ouverts à la livraison

| ID   | Gravité                | Description                                                                                                                                                                                                        | Décision                                                                     |
| ---- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| A-04 | Mineure                | URL de plus de 4 Ko : gunicorn répond par une page HTML 414 au lieu du format d’erreur JSON                                                                                                                        | Documentée ([`anomalies.md`](anomalies.md))                                  |
| A-06 | Cosmétique             | Agenda à nombreux médecins : le lien « +N autres » de FullCalendar peut chevaucher un événement                                                                                                                    | Documentée                                                                   |
| R-01 | Mineure                | Santé du système (EF-56) affiche la version `0.1.0` : `APP_VERSION` n’est renseignée nulle part (tag `v1.0.0` posé)                                                                                                | À corriger avec le tag `v1.1.0` (T-61)                                       |
| R-02 | Mineure (exploitation) | `make backup` dont la sortie est redirigée vers un tube (`make backup \| tail`) ne rend pas la main : l’agent gpg lancé par le chiffrement garde le tube ouvert. La sauvegarde elle-même est complète et vérifiée. | Contournement : ne pas rediriger vers un tube, ou `gpgconf --kill gpg-agent` |

Aucun défaut bloquant ni majeur ouvert.

## 5. Autres rapports

| Rapport                                                                                | Contenu                                                                 |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| [`performance.md`](performance.md)                                                     | k6 (20 utilisateurs API), Lighthouse, navigation (CA-11)                |
| [`evaluation-ia.md`](evaluation-ia.md)                                                 | Évaluation SOAP sur 40 cas, six modèles comparés (CA-13, L-12)          |
| [`eval-dictation.md`](eval-dictation.md), [`dictation-timing.md`](dictation-timing.md) | Dictée : précision (WER) et temps de transcription (IA-10)              |
| [`prevision-absences.md`](prevision-absences.md)                                       | Prévision des absences : données, modèles, calibration, limites (EF-74) |
| [`asvs-l1.md`](asvs-l1.md)                                                             | Checklist OWASP ASVS niveau 1 (ENF-01)                                  |
| [`anomalies.md`](anomalies.md)                                                         | Registre des deux campagnes de chasse aux anomalies (CA-14)             |
| [`restore-check.md`](restore-check.md)                                                 | Restauration vérifiée dans un conteneur isolé (CA-08)                   |
| [`tracabilite.md`](tracabilite.md)                                                     | Matrice exigence → tests (L-09)                                         |
