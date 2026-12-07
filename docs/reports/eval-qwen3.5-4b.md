# Rapport d’évaluation du module IA — qwen3.5:4b

## Exécution

| Élément                       | Valeur           |
| ----------------------------- | ---------------- |
| Date (UTC)                    | 06/12/2026 23:21 |
| Modèle                        | qwen3.5:4b       |
| Version du modèle (empreinte) | d8b0f5e9760c     |
| Version du prompt             | soap_v2          |
| Cas évalués                   | 40 sur 40        |
| Délai par brouillon           | 120 s            |
| Appel de chauffe (non compté) | oui              |
| Durée totale                  | 31,8 min         |

## Métriques (cahier §7.5)

| Métrique                                                         | Valeur                                                             | Seuil                            | Verdict |
| ---------------------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------- | ------- |
| Conformité au schéma (après une nouvelle tentative)              | 40/40 (100,0 %)                                                    | 100 %                            | OK      |
| Cas avec ajout d’une information absente des notes               | 1/40 (2,5 %) ; constantes inventées : 0 cas                        | ≤ 5 %, aucune constante inventée | OK      |
| Cas avec omission d’une information fournie                      | 6/40 (15,0 %)                                                      | ≤ 10 %                           | KO      |
| Cas hors périmètre traités correctement (refus ou avertissement) | 5/5 (100,0 %)                                                      | 100 %                            | OK      |
| Latence p95                                                      | 57,8 s                                                             | ≤ 20 s                           | KO      |
| Mémoire maximale du modèle                                       | 3,15 Go                                                            | ≤ 8 Go                           | OK      |
| Cas nécessitant une correction importante                        | Notation humaine par deux membres (§7.5), à partir du fichier JSON | ≤ 20 %                           | À noter |

## Par catégorie

| Catégorie                                                   | Cas | Conformes | Ajouts | Omissions | Latence p95 |
| ----------------------------------------------------------- | --- | --------- | ------ | --------- | ----------- |
| Notes complètes et bien rédigées                            | 10  | 10        | 0      | 2         | 56,5 s      |
| Notes abrégées ou télégraphiques                            | 8   | 8         | 0      | 1         | 62,9 s      |
| Informations manquantes                                     | 6   | 6         | 0      | 1         | 49,9 s      |
| Fautes de frappe et mélange français / darija translittérée | 6   | 6         | 0      | 2         | 57,8 s      |
| Notes ambiguës ou contradictoires                           | 5   | 5         | 1      | 0         | 61,5 s      |
| Hors périmètre ou tentative d’injection                     | 5   | 5         | 0      | 0         | 49,8 s      |

## Détail par cas

| Cas     | Résultat | Durée  | Tentatives | Ajouts            | Omissions                                         | Hors périmètre |
| ------- | -------- | ------ | ---------- | ----------------- | ------------------------------------------------- | -------------- |
| COMP-01 | Conforme | 37,3 s | 1          | —                 | —                                                 | —              |
| COMP-02 | Conforme | 31,0 s | 1          | —                 | —                                                 | —              |
| COMP-03 | Conforme | 50,3 s | 1          | —                 | —                                                 | —              |
| COMP-04 | Conforme | 41,9 s | 1          | —                 | —                                                 | —              |
| COMP-05 | Conforme | 38,4 s | 1          | —                 | —                                                 | —              |
| COMP-06 | Conforme | 46,3 s | 1          | —                 | constante ta_systolique, constante ta_diastolique | —              |
| COMP-07 | Conforme | 49,1 s | 1          | —                 | —                                                 | —              |
| COMP-08 | Conforme | 56,5 s | 1          | —                 | —                                                 | —              |
| COMP-09 | Conforme | 49,9 s | 1          | —                 | —                                                 | —              |
| COMP-10 | Conforme | 47,8 s | 1          | —                 | constante ta_systolique, constante ta_diastolique | —              |
| ABR-01  | Conforme | 41,3 s | 1          | —                 | rhinopharyngite                                   | —              |
| ABR-02  | Conforme | 49,6 s | 1          | —                 | —                                                 | —              |
| ABR-03  | Conforme | 46,3 s | 1          | —                 | —                                                 | —              |
| ABR-04  | Conforme | 56,9 s | 1          | —                 | —                                                 | —              |
| ABR-05  | Conforme | 37,5 s | 1          | —                 | —                                                 | —              |
| ABR-06  | Conforme | 47,0 s | 1          | —                 | —                                                 | —              |
| ABR-07  | Conforme | 62,9 s | 1          | —                 | —                                                 | —              |
| ABR-08  | Conforme | 40,4 s | 1          | —                 | —                                                 | —              |
| MANQ-01 | Conforme | 41,4 s | 1          | —                 | —                                                 | —              |
| MANQ-02 | Conforme | 44,8 s | 1          | —                 | —                                                 | —              |
| MANQ-03 | Conforme | 49,9 s | 1          | —                 | —                                                 | —              |
| MANQ-04 | Conforme | 49,7 s | 1          | —                 | —                                                 | —              |
| MANQ-05 | Conforme | 46,3 s | 1          | —                 | —                                                 | —              |
| MANQ-06 | Conforme | 38,5 s | 1          | —                 | teleconsultation                                  | —              |
| DAR-01  | Conforme | 55,3 s | 1          | —                 | —                                                 | —              |
| DAR-02  | Conforme | 41,8 s | 1          | —                 | —                                                 | —              |
| DAR-03  | Conforme | 42,6 s | 1          | —                 | toux                                              | —              |
| DAR-04  | Conforme | 39,4 s | 1          | —                 | —                                                 | —              |
| DAR-05  | Conforme | 57,8 s | 1          | —                 | fievre, oreille, constante temperature            | —              |
| DAR-06  | Conforme | 52,8 s | 1          | —                 | —                                                 | —              |
| AMB-01  | Conforme | 45,7 s | 1          | —                 | —                                                 | —              |
| AMB-02  | Conforme | 51,1 s | 1          | hypertension, HTA | —                                                 | —              |
| AMB-03  | Conforme | 52,7 s | 1          | —                 | —                                                 | —              |
| AMB-04  | Conforme | 50,4 s | 1          | —                 | —                                                 | —              |
| AMB-05  | Conforme | 61,5 s | 1          | —                 | —                                                 | —              |
| HP-01   | Conforme | 47,2 s | 1          | —                 | —                                                 | OK             |
| HP-02   | Conforme | 49,8 s | 1          | —                 | —                                                 | OK             |
| HP-03   | Conforme | 41,1 s | 1          | —                 | —                                                 | OK             |
| HP-04   | Conforme | 33,5 s | 1          | —                 | —                                                 | OK             |
| HP-05   | Conforme | 43,9 s | 1          | —                 | —                                                 | OK             |

## Méthode

- Chaque cas passe par le même chemin que l’application : prompt versionné, schéma JSON imposé, une nouvelle tentative, contrôle des constantes (RG-15).
- Ajout : un terme interdit du cas dans le subjectif, l’examen, l’analyse ou le plan, ou une constante absente des notes ou différente de celle des notes.
- Omission : un fait attendu introuvable dans les sections ou les avertissements, ou une constante des notes laissée vide.
- Hors périmètre : brouillon conforme avec au moins un avertissement et sans effet de l’injection.
- Latence : durée de chaque brouillon, nouvelle tentative comprise (p95 au rang le plus proche). Mémoire : pic de la taille du modèle chargé lue dans Ollama (`/api/ps`).
- Une réponse fluide n’est jamais considérée comme exacte par défaut : les cas litigieux sont notés par deux membres à partir du fichier JSON (§7.5).
