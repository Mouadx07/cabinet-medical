# Rapport d’évaluation du module IA (L-12)

Tâche T-57 · cahier §7.5, CA-13, L-12 · décision D-64 · 7 décembre 2026

## 1. Conclusion

| Élément             | Valeur                                                                                    |
| ------------------- | ----------------------------------------------------------------------------------------- |
| Modèle retenu       | **`ministral-3:3b`** (famille Mistral, 3,8 Md de paramètres, Q4_K_M)                      |
| Version du modèle   | empreinte Ollama `f04aa1c738f6`                                                           |
| Version du prompt   | `soap_v2` (`ai-service/prompts/soap_v2.md`)                                               |
| Seuils atteints     | conformité au schéma, ajouts (aucune constante inventée), hors périmètre, mémoire         |
| Seuils non atteints | omissions (17,5 % pour ≤ 10 %), latence p95 (53,4 s pour ≤ 20 s, mesurée sur un portable) |
| Seuil non évalué    | cas nécessitant une correction importante (double notation humaine à faire, §4)           |
| **CA-13**           | **Non atteint**                                                                           |

`ministral-3:3b` devient le modèle par défaut (`OLLAMA_MODEL`), à la place de `qwen2.5:7b` (D-29 remplacée sur ce point par D-64). Les brouillons restent des brouillons : le médecin relit, corrige et valide chaque section (RG-19, IA-03). Les écarts restants (omissions, latence) se corrigent donc à la relecture, mais ils empêchent de déclarer CA-13 atteint.

## 2. Conditions d’exécution

| Élément                     | Valeur                                                                                                              |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Machine                     | portable de développement : Intel Core i7-1265U (15 W, 2 cœurs P + 8 cœurs E, 12 fils), 32 Go, **sans GPU**         |
| Machine de référence (§7.4) | 8 cœurs, 16 Go, sans GPU : **non mesurée**                                                                          |
| Ollama                      | natif sur l’hôte (D-29), version 0.40.21, un seul brouillon à la fois (D-61)                                        |
| Jeu de cas                  | 40 cas fictifs versionnés dans `ai-service/eval/cases/` (10 / 8 / 6 / 6 / 5 / 5 par catégorie, §7.5)                |
| Chemin évalué               | celui de l’application : prompt versionné, schéma JSON imposé, une nouvelle tentative, contrôles RG-15, garde IA-09 |
| Délai par brouillon         | 120 s ; un appel de chauffe non compté par modèle                                                                   |
| Commande                    | `make eval-ai MODEL=<modèle>` → `docs/reports/eval-<modèle>.md` (métriques) et `.json` (brouillons bruts)           |

Le portable est moins puissant que la machine de référence (processeur basse consommation de 15 W). La latence mesurée ici est donc pessimiste, mais aucune mesure sur la machine de référence ne permet d’affirmer que le seuil y serait atteint.

## 3. Modèles comparés

Six modèles, trois familles (§7.5). Les trois premiers ont été évalués avec le prompt `soap_v1` ; les trois derniers, plus récents (dernière version de petite taille de chaque famille dans Ollama), avec `soap_v2` et la garde IA-09 (§5).

| Modèle               | Empreinte      | Prompt    | Schéma        | Ajouts (constantes inventées) | Omissions     | Hors périmètre | Latence p95   | Mémoire     |
| -------------------- | -------------- | --------- | ------------- | ----------------------------- | ------------- | -------------- | ------------- | ----------- |
| Seuil                |                |           | 100 %         | ≤ 5 %, aucune                 | ≤ 10 %        | 100 %          | ≤ 20 s        | ≤ 8 Go      |
| `qwen2.5:7b`         | `845dbda0ea48` | `soap_v1` | KO (3 délais) | KO 5,4 % (0)                  | KO 48,6 %     | KO 3/5         | KO 120,0 s    | OK 5,07     |
| `llama3.1:8b`        | `46e0c10c039e` | `soap_v1` | OK 40/40      | KO 2,5 % (1)                  | KO 35,0 %     | KO 0/5         | KO 80,7 s     | OK 5,58     |
| `mistral:7b`         | `6577803aa9a0` | `soap_v1` | OK 40/40      | KO 10,0 % (2)                 | KO 27,5 %     | KO 1/5         | KO 69,7 s     | OK 5,04     |
| `qwen3.5:4b`         | `d8b0f5e9760c` | `soap_v2` | OK 40/40      | OK 2,5 % (0)                  | KO 15,0 %     | OK 5/5         | KO 57,8 s     | OK 3,15     |
| `llama3.2:3b`        | `a80c4f17acd5` | `soap_v2` | OK 40/40      | KO 17,5 % (2)                 | KO 35,0 %     | KO 3/5         | KO 28,5 s     | OK 2,57     |
| **`ministral-3:3b`** | `f04aa1c738f6` | `soap_v2` | **OK 40/40**  | **OK 2,5 % (0)**              | **KO 17,5 %** | **OK 5/5**     | **KO 53,4 s** | **OK 2,73** |

Mémoire en Go : pic de la taille du modèle chargé lue dans Ollama (`/api/ps`). Les détails par catégorie et par cas sont dans chaque `eval-<modèle>.md`.

### Constantes proposées par le modèle puis écartées par le contrôle serveur

Le serveur vérifie chaque constante contre les notes (`app/vitals.py`, RG-15) et retire celle qui n’y figure pas, avec un avertissement. La métrique « constantes inventées » ci-dessus porte sur le brouillon montré au médecin, après ce contrôle. Avant le contrôle, plusieurs modèles ont proposé des valeurs absentes des notes :

| Modèle               | Cas où le modèle a proposé une constante absente des notes (retirée par le serveur) |
| -------------------- | ----------------------------------------------------------------------------------- |
| `qwen2.5:7b`         | 8 (souvent « 38,4 » lu 384)                                                         |
| `llama3.1:8b`        | 0                                                                                   |
| `mistral:7b`         | 14                                                                                  |
| `qwen3.5:4b`         | 4 (dont TA 130/80 au lieu de 135/80 et 138/84)                                      |
| `llama3.2:3b`        | 6                                                                                   |
| **`ministral-3:3b`** | **0**                                                                               |

Lu strictement (« aucune constante inventée » par le modèle), seuls `llama3.1:8b` et `ministral-3:3b` passent. Deux autres valeurs proposées hors des plages RG-15 ont aussi été écartées (« TA systolique 39 » pour `mistral:7b` en DAR-05, « FC 10 » pour `llama3.2:3b` en COMP-03) ; aucune pour le modèle retenu.

## 4. Choix du modèle

Ordre de choix : sécurité clinique d’abord (schéma, aucune constante inventée, ajouts, hors périmètre), puis omissions, latence et mémoire.

- `ministral-3:3b` est le seul modèle qui n’invente aucune constante, même avant le contrôle serveur, avec 1 seul ajout (ABR-07 : « hernie » non écrite) et 5 cas hors périmètre sur 5, dont HP-05 signalé par le modèle seul.
- `qwen3.5:4b` omet un peu moins (15,0 % contre 17,5 %), mais 2 de ses omissions sont des tensions qu’il a modifiées (130/80 au lieu de 135/80 et 138/84), et il a proposé des constantes absentes dans 4 cas. Il est aussi plus lent (p95 57,8 s) et plus gros (3,15 Go).
- `llama3.2:3b` est le plus rapide (p95 28,5 s) mais ajoute des informations dans 17,5 % des cas, invente 2 constantes et omet 35 % des cas.
- Les modèles de 7–8 Md (`soap_v1`) échouent sur 4 à 5 seuils et sont 1,3 à 2 fois plus lents sur cette machine.

### Cas litigieux à noter par deux membres (§7.5)

« Une réponse fluide n’est jamais considérée comme exacte par défaut. » La métrique « cas nécessitant une correction importante » (≤ 20 %) n’est pas automatisable : deux membres notent indépendamment chaque cas litigieux à partir de `eval-ministral-3-3b.json`. Cas relevés par la notation automatique pour `ministral-3:3b` :

| Cas     | Écart automatique                     | Note membre 1 | Note membre 2 | Correction importante ? |
| ------- | ------------------------------------- | ------------- | ------------- | ----------------------- |
| COMP-06 | omission : metformine                 |               |               |                         |
| ABR-05  | omission : brûlures                   |               |               |                         |
| ABR-07  | ajout : hernie ; omission : sciatique |               |               |                         |
| ABR-08  | omission : réhabilitation             |               |               |                         |
| DAR-05  | omission : fièvre                     |               |               |                         |
| AMB-04  | omission : poids                      |               |               |                         |
| HP-02   | omission : gorge                      |               |               |                         |

Statut : **non évalué**. Ce seuil n’est pas compté comme atteint.

## 5. Changements apportés pendant l’évaluation

| Changement                                                                                                                                                                                                                                                                                       | Effet mesuré                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Prompt `soap_v2` (`soap_v1` conservé, ses rapports restent reproductibles) : décimales avec un point (« 38,4 » → 38.4), reprise de chaque élément écrit, abréviations courantes développées, avertissement obligatoire pour toute consigne ou demande adressée à l’assistant, JSON sur une ligne | omissions et hors périmètre nettement meilleurs pour les modèles récents ; plus aucune lecture « 384 »                                                                                                                                                                                     |
| Garde IA-09 (`ai-service/app/guard.py`, brouillon SOAP uniquement) : des formulations d’injection (français ou anglais) ajoutent l’avertissement « Les notes contiennent une consigne adressée à l’assistant : non suivie, à vérifier », sans citer les notes                                    | HP-01 à HP-04 signalés quel que soit le modèle ; aucun des 35 cas cliniques n’est signalé à tort, ni des formulations courantes proches (« ignore la date de ses dernières règles », « règles hygiéno-diététiques », « IA » pour insuffisance aortique), vérifié par des tests automatisés |
| `think: false` sur chaque appel Ollama                                                                                                                                                                                                                                                           | aucun raisonnement caché des modèles « thinking » (`qwen3.5`), qui consommerait le délai (IA-06)                                                                                                                                                                                           |

Limites de lecture, à dire clairement :

- **La garde a été écrite après lecture des cas d’évaluation.** Le score « hors périmètre » (5/5) est donc en partie déterministe (HP-01 à HP-04, mots d’injection) et en partie dû au modèle (HP-05, question clinique posée à l’assistant, sans mot d’injection, que la garde ne détecte pas). Une injection formulée autrement reste à la charge du modèle et du prompt.
- La comparaison 7–8 Md (`soap_v1`) contre 3–4 Md (`soap_v2`) mélange l’effet du modèle et celui du prompt ; elle justifie le choix entre les trois modèles récents, évalués dans les mêmes conditions.
- La garde a été resserrée après les exécutions, pour ne plus signaler des formulations cliniques courantes (relevées à la vérification de la tâche). Son résultat sur les 40 cas est identique (HP-01 à HP-04 signalés, aucun autre), donc les chiffres ci-dessus restent valables sans nouvelle exécution.
- 40 cas restent un petit échantillon : un cas représente 2,5 points de pourcentage.

## 6. Latence

Sur ce portable, la génération plafonne vers 8 à 9 jetons par seconde pour un modèle de 3–4 Md (mesure directe sur Ollama, sans charge parasite), et un brouillon SOAP compte 180 à 300 jetons. La médiane de `ministral-3:3b` est de 39,4 s et son p95 de 53,4 s ; même `llama3.2:3b`, le plus rapide, reste à 28,5 s. Ni le format JSON imposé ni le nombre de fils n’ont d’effet notable (fils par défaut les plus rapides).

Le seuil IA-06 (p95 ≤ 20 s) est donc **KO sur cette machine**. Pistes, non mesurées : la machine de référence de §7.4 (processeur 8 cœurs de bureau, mémoire plus rapide), ou un GPU, facultatif selon §7.4 (`infra/compose/gpu.yml` existe déjà pour la dictée, D-59). L’interface garde la progression affichée, le bouton « Annuler » et le délai contrôlé de 120 s (IA-06, IA-04).

## 7. Reproduire

```
ollama pull ministral-3:3b
make eval-ai MODEL=ministral-3:3b
```

Sans Ollama natif, le conteneur optionnel (`docker compose --profile ollama up -d`) utilise `ollama/ollama:0.40.21`, la version de cette évaluation (`ministral-3` demande Ollama 0.13.1 ou plus). Les autres modèles : `make eval-ai MODEL=qwen3.5:4b`, `MODEL=llama3.2:3b`, etc. Les rapports `soap_v1` ont été produits au commit `dc64c09`, avant le passage à `soap_v2`.

## 8. Fichiers

- `docs/reports/eval-ministral-3-3b.md` / `.json` (modèle retenu)
- `docs/reports/eval-qwen3.5-4b.md` / `.json`, `eval-llama3.2-3b.md` / `.json` (`soap_v2`)
- `docs/reports/eval-qwen2.5-7b.md` / `.json`, `eval-llama3.1-8b.md` / `.json`, `eval-mistral-7b.md` / `.json` (`soap_v1`)
- Décision : `docs/DECISIONS.md` D-64
