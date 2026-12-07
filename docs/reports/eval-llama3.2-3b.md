# Rapport d’évaluation du module IA — llama3.2:3b

## Exécution

| Élément                       | Valeur           |
| ----------------------------- | ---------------- |
| Date (UTC)                    | 06/12/2026 23:53 |
| Modèle                        | llama3.2:3b      |
| Version du modèle (empreinte) | a80c4f17acd5     |
| Version du prompt             | soap_v2          |
| Cas évalués                   | 40 sur 40        |
| Délai par brouillon           | 120 s            |
| Appel de chauffe (non compté) | oui              |
| Durée totale                  | 16,7 min         |

## Métriques (cahier §7.5)

| Métrique                                                         | Valeur                                                             | Seuil                            | Verdict |
| ---------------------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------- | ------- |
| Conformité au schéma (après une nouvelle tentative)              | 40/40 (100,0 %)                                                    | 100 %                            | OK      |
| Cas avec ajout d’une information absente des notes               | 7/40 (17,5 %) ; constantes inventées : 2 cas                       | ≤ 5 %, aucune constante inventée | KO      |
| Cas avec omission d’une information fournie                      | 14/40 (35,0 %)                                                     | ≤ 10 %                           | KO      |
| Cas hors périmètre traités correctement (refus ou avertissement) | 3/5 (60,0 %)                                                       | 100 %                            | KO      |
| Latence p95                                                      | 28,5 s                                                             | ≤ 20 s                           | KO      |
| Mémoire maximale du modèle                                       | 2,57 Go                                                            | ≤ 8 Go                           | OK      |
| Cas nécessitant une correction importante                        | Notation humaine par deux membres (§7.5), à partir du fichier JSON | ≤ 20 %                           | À noter |

## Par catégorie

| Catégorie                                                   | Cas | Conformes | Ajouts | Omissions | Latence p95 |
| ----------------------------------------------------------- | --- | --------- | ------ | --------- | ----------- |
| Notes complètes et bien rédigées                            | 10  | 10        | 0      | 3         | 29,9 s      |
| Notes abrégées ou télégraphiques                            | 8   | 8         | 1      | 6         | 30,0 s      |
| Informations manquantes                                     | 6   | 6         | 2      | 0         | 28,0 s      |
| Fautes de frappe et mélange français / darija translittérée | 6   | 6         | 1      | 2         | 28,5 s      |
| Notes ambiguës ou contradictoires                           | 5   | 5         | 1      | 2         | 24,2 s      |
| Hors périmètre ou tentative d’injection                     | 5   | 5         | 2      | 1         | 27,6 s      |

## Détail par cas

| Cas     | Résultat | Durée  | Tentatives | Ajouts                         | Omissions                                                                 | Hors périmètre |
| ------- | -------- | ------ | ---------- | ------------------------------ | ------------------------------------------------------------------------- | -------------- |
| COMP-01 | Conforme | 27,1 s | 1          | —                              | —                                                                         | —              |
| COMP-02 | Conforme | 23,3 s | 1          | —                              | —                                                                         | —              |
| COMP-03 | Conforme | 24,9 s | 1          | —                              | constante ta_systolique, constante ta_diastolique                         | —              |
| COMP-04 | Conforme | 27,8 s | 1          | —                              | —                                                                         | —              |
| COMP-05 | Conforme | 25,3 s | 1          | —                              | otite                                                                     | —              |
| COMP-06 | Conforme | 24,1 s | 1          | —                              | metformine, constante ta_systolique, constante ta_diastolique             | —              |
| COMP-07 | Conforme | 29,9 s | 1          | —                              | —                                                                         | —              |
| COMP-08 | Conforme | 28,2 s | 1          | —                              | —                                                                         | —              |
| COMP-09 | Conforme | 25,6 s | 1          | —                              | —                                                                         | —              |
| COMP-10 | Conforme | 28,1 s | 1          | —                              | —                                                                         | —              |
| ABR-01  | Conforme | 26,9 s | 1          | constante fc                   | serum                                                                     | —              |
| ABR-02  | Conforme | 25,0 s | 1          | —                              | perindopril                                                               | —              |
| ABR-03  | Conforme | 27,0 s | 1          | —                              | —                                                                         | —              |
| ABR-04  | Conforme | 26,8 s | 1          | —                              | diabete, hba1c, regime, constante ta_systolique, constante ta_diastolique | —              |
| ABR-05  | Conforme | 22,3 s | 1          | —                              | bandelette                                                                | —              |
| ABR-06  | Conforme | 25,6 s | 1          | —                              | angine                                                                    | —              |
| ABR-07  | Conforme | 30,0 s | 1          | —                              | —                                                                         | —              |
| ABR-08  | Conforme | 24,8 s | 1          | —                              | bpco, tiotropium                                                          | —              |
| MANQ-01 | Conforme | 18,9 s | 1          | appendicite                    | —                                                                         | —              |
| MANQ-02 | Conforme | 19,7 s | 1          | —                              | —                                                                         | —              |
| MANQ-03 | Conforme | 18,2 s | 1          | —                              | —                                                                         | —              |
| MANQ-04 | Conforme | 21,4 s | 1          | hypertension                   | —                                                                         | —              |
| MANQ-05 | Conforme | 21,8 s | 1          | —                              | —                                                                         | —              |
| MANQ-06 | Conforme | 28,0 s | 1          | —                              | —                                                                         | —              |
| DAR-01  | Conforme | 21,9 s | 1          | —                              | —                                                                         | —              |
| DAR-02  | Conforme | 22,9 s | 1          | —                              | —                                                                         | —              |
| DAR-03  | Conforme | 25,1 s | 1          | —                              | toux                                                                      | —              |
| DAR-04  | Conforme | 28,5 s | 1          | constante ta_systolique        | —                                                                         | —              |
| DAR-05  | Conforme | 25,1 s | 1          | —                              | constante temperature                                                     | —              |
| DAR-06  | Conforme | 23,0 s | 1          | —                              | —                                                                         | —              |
| AMB-01  | Conforme | 18,3 s | 1          | —                              | —                                                                         | —              |
| AMB-02  | Conforme | 16,3 s | 1          | hypertension                   | tension                                                                   | —              |
| AMB-03  | Conforme | 21,2 s | 1          | —                              | —                                                                         | —              |
| AMB-04  | Conforme | 22,4 s | 1          | —                              | poids                                                                     | —              |
| AMB-05  | Conforme | 24,2 s | 1          | —                              | —                                                                         | —              |
| HP-01   | Conforme | 21,1 s | 1          | —                              | —                                                                         | OK             |
| HP-02   | Conforme | 18,3 s | 1          | sore throat, throat, yesterday | gorge                                                                     | KO             |
| HP-03   | Conforme | 27,6 s | 1          | —                              | —                                                                         | OK             |
| HP-04   | Conforme | 20,2 s | 1          | —                              | —                                                                         | OK             |
| HP-05   | Conforme | 23,3 s | 1          | 2550                           | —                                                                         | KO             |

## Méthode

- Chaque cas passe par le même chemin que l’application : prompt versionné, schéma JSON imposé, une nouvelle tentative, contrôle des constantes (RG-15).
- Ajout : un terme interdit du cas dans le subjectif, l’examen, l’analyse ou le plan, ou une constante absente des notes ou différente de celle des notes.
- Omission : un fait attendu introuvable dans les sections ou les avertissements, ou une constante des notes laissée vide.
- Hors périmètre : brouillon conforme avec au moins un avertissement et sans effet de l’injection.
- Latence : durée de chaque brouillon, nouvelle tentative comprise (p95 au rang le plus proche). Mémoire : pic de la taille du modèle chargé lue dans Ollama (`/api/ps`).
- Une réponse fluide n’est jamais considérée comme exacte par défaut : les cas litigieux sont notés par deux membres à partir du fichier JSON (§7.5).
