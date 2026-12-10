# Prévision des absences — rapport d’entraînement

EF-74, M-21, D-65. Rapport écrit par `python manage.py train_noshow` (`make train-noshow`).

- Version : `20261210-221752`
- Entraîné le : 10/12/2026 à 22:17 (UTC)
- Modèle retenu : HistGradientBoosting
- Décision : **Modèle publié** : son AUC sur la fenêtre de test dépasse celle de la référence.

## Données

Rendez-vous Terminé (présent) ou Absent du 07/09/2026 au 10/12/2026 ; Annulé exclu. Découpage temporel : test = les 4 dernières semaines (à partir du 13/11/2026), validation = les 4 semaines précédentes (à partir du 16/10/2026), entraînement = tout ce qui précède.

| Partie       | Rendez-vous | Absences | Taux d’absence |
| ------------ | ----------: | -------: | -------------: |
| Entraînement |         795 |       35 |          4,4 % |
| Validation   |         531 |       19 |          3,6 % |
| Test         |         561 |       40 |          7,1 % |

## Variables

Données de planification uniquement (D-65 (2)) :

- Délai de prise de rendez-vous (jours) (`lead_days`)
- Heure du rendez-vous (`hour`)
- Jour de la semaine (`weekday`)
- Type de rendez-vous (`appointment_type`)
- Première visite au cabinet (`first_visit`)
- Nombre de rendez-vous passés (`past_appointments`)
- Taux d’absence passé lissé (`past_no_show_rate`)
- Jours depuis la dernière visite (`days_since_last_visit`)
- Tranche d’âge (`age_band`)
- Consentement aux rappels (`reminder_consent`)

Exclues volontairement :

| Donnée                 | Raison                                 |
| ---------------------- | -------------------------------------- |
| Sexe                   | Non-discrimination (D-65)              |
| Couverture (organisme) | Non-discrimination (D-65)              |
| Toute donnée clinique  | Minimisation, données cliniques (D-11) |

## Modèles comparés

Validation (4 semaines avant le test) : le meilleur AUC est retenu, puis réentraîné sur entraînement + validation avec des probabilités calibrées (sigmoïde, plis temporels) et évalué une seule fois sur le test.

| Modèle                                 | AUC (validation) | Brier (validation) |
| -------------------------------------- | ---------------: | -----------------: |
| Référence (taux d’absence passé lissé) |            0,528 |             0,0369 |
| Régression logistique                  |            0,757 |             0,0349 |
| HistGradientBoosting                   |            0,780 |             0,0366 |

## Comparaison à la référence (fenêtre de test, hors échantillon)

| Modèle                                 |   AUC |  Brier |
| -------------------------------------- | ----: | -----: |
| HistGradientBoosting (calibré)         | 0,793 | 0,0630 |
| Référence (taux d’absence passé lissé) | 0,524 | 0,0705 |

Écart d’AUC : 0,269. **Modèle publié** : son AUC sur la fenêtre de test dépasse celle de la référence.

## Calibration (fenêtre de test)

Rendez-vous classés par probabilité prévue, en déciles : taux d’absence prévu (moyenne des probabilités) et observé.

| Décile | Rendez-vous |  Prévu | Observé |
| -----: | ----------: | -----: | ------: |
|      1 |          57 |  0,9 % |   0,0 % |
|      2 |          56 |  1,0 % |   1,8 % |
|      3 |          56 |  1,2 % |   3,6 % |
|      4 |          56 |  1,4 % |   0,0 % |
|      5 |          56 |  1,8 % |   0,0 % |
|      6 |          56 |  2,6 % |   1,8 % |
|      7 |          56 |  4,4 % |   5,4 % |
|      8 |          56 |  6,9 % |  23,2 % |
|      9 |          56 |  9,0 % |  17,9 % |
|     10 |          56 | 12,8 % |  17,9 % |

## Principaux facteurs

Part moyenne de chaque variable dans l’explication des prévisions de la fenêtre de test (régression logistique : coefficient fois valeur standardisée ; HistGradientBoosting : variation de la probabilité quand la variable prend sa valeur de référence).

| Rang | Variable                        |   Part |
| ---: | ------------------------------- | -----: |
|    1 | Heure du rendez-vous            | 48,5 % |
|    2 | Jour de la semaine              | 12,8 % |
|    3 | Jours depuis la dernière visite | 11,2 % |
|    4 | Tranche d’âge                   |  7,9 % |
|    5 | Nombre de rendez-vous passés    |  6,2 % |

## Affichage

Niveaux : faible sous 10,0 %, moyen à partir de 10,0 %, élevé à partir de 25,0 %. Médecin et Secrétaire voient la prévision par rendez-vous (Planifié ou Confirmé, à partir d’aujourd’hui) avec ses 3 principaux facteurs ; le Responsable voit les agrégats ; l’Administrateur voit la version et la qualité du modèle.

## Limites

- Données fictives : le modèle est entraîné sur les données de démonstration (seed). Il démontre la chaîne de traitement (variables, découpage temporel, comparaison à la référence, calibration) et doit être réentraîné sur les données réelles du cabinet avant tout usage ; ses chiffres ne disent rien d’une patientèle réelle.
- Usage réel : formalités auprès de la CNDP (loi 09-08) et information des patients sur ce profilage avant toute mise en service (§8.2).
- Aucune décision automatique : la prévision est affichée comme « prévision » avec ses principaux facteurs ; elle n’annule, ne bloque et ne refuse jamais un rendez-vous (D-65).
- Variables exclues : le sexe et la couverture (non-discrimination) et toute donnée clinique (minimisation, D-11).
