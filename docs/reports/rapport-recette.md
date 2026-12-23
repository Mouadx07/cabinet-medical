# Rapport de recette final — MediCAB (L-09)

Bilan des tests automatisés, des critères d’acceptation (cahier §13) et des défauts ouverts, à la livraison `v1.1.0` : Lot 1, Lot 2, et du Lot 3 la prévision des absences (EF-74) et la supervision (ENF-26).

| Élément                | Valeur                                                                                                                                                                                                       |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Version testée         | branche `main`, commit `829b0a6` ; le tag `v1.1.0` correspond à ce commit, plus des mises à jour de documentation (ce rapport, captures du guide d’utilisation, passage à `main` comme branche de livraison) |
| Date                   | 23/12/2026 : porte complète `make check` et CI, bout en bout compris                                                                                                                                         |
| Poste                  | portable de développement (Windows 11, Docker Desktop, i7-1265U, sans carte graphique)                                                                                                                       |
| Données                | `make seed` (données fictives, Annexe B), base remise à zéro le 12/12/2026                                                                                                                                   |
| Matrice de traçabilité | [`tracabilite.md`](tracabilite.md) : **147 exigences sur 159** citées par au moins un test (2 747 tests analysés)                                                                                            |

## 1. Résultats des tests automatisés

### Porte complète `make check` (identique à la CI)

| Suite                                        | Outil                                          | Tests | Résultat                         | Couverture (seuil)                          |
| -------------------------------------------- | ---------------------------------------------- | ----: | -------------------------------- | ------------------------------------------- |
| Backend Django                               | pytest + pytest-django                         | 3 044 | **3 044 réussis**                | 97,8 % (≥ 80 %)                             |
| Service IA                                   | pytest + respx                                 |   417 | **417 réussis**                  | 98,6 % (≥ 80 %)                             |
| Infrastructure (Compose, Nginx, scripts, CI) | pytest                                         |   132 | **132 réussis**                  | —                                           |
| Frontend Angular                             | Vitest                                         | 1 113 | **1 113 réussis** (109 fichiers) | lignes 95,1 %, instructions 93,6 % (≥ 70 %) |
| Lint, formatage, types                       | ruff, ruff format, mypy, ESLint, Prettier, tsc |     — | **Conforme**                     | —                                           |
| Contrat d’API (ENF-29)                       | dérive du client généré                        |     — | **Aucune dérive**                | —                                           |
| Bundle initial (ENF-15)                      | `check-bundle-size.mjs`                        |     — | **68,0 Ko**                      | ≤ 500 Ko gzip                               |

Backend : 3 040 tests en parallèle (4 processus), plus 4 tests lents (`test-backend-slow`). **Échec trouvé et corrigé** : au premier passage, `test_ia04_ai_probe_over_a_real_socket` dépassait 3 s, car chaque sonde du service IA relisait tous les certificats publics (environ 1 s sur ce poste) alors que l’adresse interne est en HTTP simple. La sonde ne les lit plus, l’assertion est inchangée (commit `829b0a6`) ; la porte relancée est entièrement verte.

### Bout en bout `make e2e` (pile complète, Chromium)

| Suite                                                                                                                                                                                                                                           | Tests | Résultat                 | Durée      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----: | ------------------------ | ---------- |
| Playwright (Python) + axe-core : parcours des 4 rôles, agenda, salle d’attente, consultation et IA, ordonnances, facturation, tableaux de bord, audit, sécurité, accessibilité (768 et 1440 px, thèmes clair et sombre), prévision des absences |   193 | **193 réussis, 0 échec** | 5 min 30 s |

Exécution du 23/12/2026 dans la CI ([run 51407761892](https://github.com/Mouadx07/cabinet-medical/actions/runs/51407761892)). Les exécutions des commits `3513a89` et `5f30a30` avaient chacune un échec d’accessibilité, un fichier JavaScript perdu en cours de chargement : Nginx fermait la connexion HTTP/2 toutes les 1 000 requêtes. La limite est relevée (commit `6752f04`) ; la cause est déduite de l’historique de la CI, elle n’a pas été reproduite en local.

### Intégration continue (CA-07)

Chaque push sur `main` exécute la même porte, plus les analyses de sécurité (gitleaks sur tout l’historique, pip-audit, npm audit, Trivy sur le dépôt et les six images, échec sur toute vulnérabilité haute ou critique), la construction des images Docker et la pile complète avec Playwright. Dernière exécution verte avant ce rapport : [run 51407761892](https://github.com/Mouadx07/cabinet-medical/actions/runs/51407761892) (commit `829b0a6`), les six jobs réussis, avec les nombres de tests ci-dessus.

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
| CA-11   | Seuils de performance tenus                                                | [`performance.md`](performance.md) : ENF-11 77 ms, ENF-12 84 ms, ENF-13 337 ms, ENF-14 120 ms, ENF-15 67,5 Ko le 06/12/2026, 68,0 Ko le 23/12/2026, ENF-16 221 ms, Lighthouse 100 / ≥ 98 / ≥ 96                                                                                | **Atteint**     |
| CA-12   | Interface conforme WCAG 2.1 AA                                             | `e2e/test_accessibility.py` : axe-core sans violation sérieuse ni critique, 768 et 1440 px, clair et sombre ; contrastes des jetons vérifiés (ENF-18)                                                                                                                          | **Atteint**     |
| CA-13   | Le module IA atteint les seuils d’évaluation                               | [`evaluation-ia.md`](evaluation-ia.md) (D-64) : schéma, ajouts, hors périmètre et mémoire tenus ; **omissions 17,5 % (≤ 10 %) et latence p95 53,4 s (≤ 20 s)** sur le portable, plus faible que la machine de référence §7.4, non mesurée ; double notation humaine en attente | **Non atteint** |
| CA-14   | Chasse aux anomalies : 0 bloquante, 0 majeure                              | [`anomalies.md`](anomalies.md) : campagnes n° 1 et n° 2, 0 bloquante, 0 majeure ouverte ; 1 mineure (A-04) et 1 cosmétique (A-06) documentées                                                                                                                                  | **Atteint**     |

**Bilan : 13 critères sur 14 atteints.** CA-13 est non atteint et documenté ; l’IA reste une aide qui ne produit que des brouillons validés par le médecin (RG-19), ce qui limite l’effet des omissions.

## 3. Exigences sans test nommé

La matrice liste 12 exigences qu’aucun nom de test ne cite : six ont une autre preuve, ci-dessous, et six sont des perspectives (Lot 3), à la suite.

| Exigence              | Preuve ou statut                                                                                                                                                                                                                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ENF-07 Injections     | ORM uniquement (seul SQL direct : `SELECT 1` constant du contrôle de santé) ; aucun `innerHTML` ; deux `bypassSecurityTrustResourceUrl` sur des URL `blob:` créées par l’application (aperçu PDF). Checklist ASVS V5 : 22 points conformes ([`asvs-l1.md`](asvs-l1.md)). |
| ENF-15 Bundle initial | Contrôlé à chaque `make check` et en CI (`check-bundle-size.mjs`, échec au-delà de 500 Ko) ; 67,5 Ko mesurés le 06/12/2026 ([`performance.md`](performance.md)), 68,0 Ko à la porte `make check` du 23/12/2026.                                                          |
| ENF-21 Navigateurs    | **Partiel** : tests e2e et Lighthouse sur Chromium (Chrome, Edge). Firefox et Safari ne sont pas testés automatiquement : contrôle manuel des parcours de la démonstration à faire avant la livraison.                                                                   |
| ENF-30 Décisions      | Fiches ADR 0001 à 0004 dans [`docs/adr/`](../adr/) ; décisions du projet D-01 à D-69 dans `docs/DECISIONS.md`.                                                                                                                                                           |
| CA-13, CA-14          | Rapports cités au § 2.                                                                                                                                                                                                                                                   |

### Perspectives (Lot 3)

Ces exigences « Could » ne sont pas réalisées dans la version livrée ; aucun test ne les couvre.

| Exigence | Intitulé                              | Module |
| -------- | ------------------------------------- | ------ |
| EF-67    | Notifications internes en temps réel  | M-17   |
| EF-68    | Codage CIM-10                         | M-18   |
| EF-70    | Double authentification (TOTP)        | M-19   |
| EF-71    | Vérification d’ordonnance par QR code | M-19   |
| EF-73    | Interface en arabe (RTL)              | M-20   |
| EF-75    | Réservation en ligne                  | M-22   |

Du Lot 3, la prévision des absences (EF-74) et la supervision (ENF-26) sont réalisées et testées.

## 4. Défauts ouverts à la livraison

| ID   | Gravité                | Description                                                                                                                                                                                                        | Décision                                                                     |
| ---- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| A-04 | Mineure                | URL de plus de 4 Ko : gunicorn répond par une page HTML 414 au lieu du format d’erreur JSON                                                                                                                        | Documentée ([`anomalies.md`](anomalies.md))                                  |
| A-06 | Cosmétique             | Agenda à nombreux médecins : le lien « +N autres » de FullCalendar peut chevaucher un événement                                                                                                                    | Documentée                                                                   |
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
