# Prévision des absences — rapport d’entraînement

EF-74, M-21, D-65. Rapport écrit par `python manage.py train_noshow` (`make train-noshow`).

- Version : `20261212-171031`
- Entraîné le : 12/12/2026 à 17:10 (UTC)
- Modèle retenu : Régression logistique
- Décision : **Modèle publié** : son AUC sur la fenêtre de test dépasse celle de la référence.

## Données

Rendez-vous Terminé (présent) ou Absent du 14/09/2026 au 12/12/2026 ; Annulé exclu. Découpage temporel : test = les 4 dernières semaines (à partir du 16/11/2026), validation = les 4 semaines précédentes (à partir du 19/10/2026), entraînement = tout ce qui précède.

| Partie       | Rendez-vous | Absences | Taux d’absence |
| ------------ | ----------: | -------: | -------------: |
| Entraînement |         701 |       23 |          3,3 % |
| Validation   |         528 |       23 |          4,4 % |
| Test         |         535 |       27 |          5,0 % |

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
| Référence (taux d’absence passé lissé) |            0,685 |             0,0414 |
| Régression logistique                  |            0,646 |             0,0417 |
| HistGradientBoosting                   |            0,570 |             0,0433 |

## Comparaison à la référence (fenêtre de test, hors échantillon)

| Modèle                                 |   AUC |  Brier |
| -------------------------------------- | ----: | -----: |
| Régression logistique (calibré)        | 0,631 | 0,0480 |
| Référence (taux d’absence passé lissé) | 0,450 | 0,0515 |

Écart d’AUC : 0,181. **Modèle publié** : son AUC sur la fenêtre de test dépasse celle de la référence.

## Calibration (fenêtre de test)

Rendez-vous classés par probabilité prévue, en déciles : taux d’absence prévu (moyenne des probabilités) et observé.

| Décile | Rendez-vous | Prévu | Observé |
| -----: | ----------: | ----: | ------: |
|      1 |          54 | 1,0 % |   1,8 % |
|      2 |          54 | 1,4 % |   1,8 % |
|      3 |          54 | 1,7 % |   5,6 % |
|      4 |          54 | 2,0 % |   0,0 % |
|      5 |          54 | 2,3 % |   5,6 % |
|      6 |          53 | 2,6 % |   7,5 % |
|      7 |          53 | 3,0 % |   5,7 % |
|      8 |          53 | 3,5 % |   5,7 % |
|      9 |          53 | 4,5 % |   7,5 % |
|     10 |          53 | 6,8 % |   9,4 % |

## Principaux facteurs

Part moyenne de chaque variable dans l’explication des prévisions de la fenêtre de test (régression logistique : coefficient fois valeur standardisée ; HistGradientBoosting : variation de la probabilité quand la variable prend sa valeur de référence).

| Rang | Variable                              |   Part |
| ---: | ------------------------------------- | -----: |
|    1 | Délai de prise de rendez-vous (jours) | 23,4 % |
|    2 | Consentement aux rappels              | 21,3 % |
|    3 | Jour de la semaine                    | 16,5 % |
|    4 | Type de rendez-vous                   | 11,9 % |
|    5 | Tranche d’âge                         |  9,5 % |

## Affichage

Niveaux : faible sous 10,0 %, moyen à partir de 10,0 %, élevé à partir de 25,0 %. Médecin et Secrétaire voient la prévision par rendez-vous (Planifié ou Confirmé, à partir d’aujourd’hui) avec ses 3 principaux facteurs ; le Responsable voit les agrégats ; l’Administrateur voit la version et la qualité du modèle.

## Limites

- Données fictives : le modèle est entraîné sur les données de démonstration (seed). Il démontre la chaîne de traitement (variables, découpage temporel, comparaison à la référence, calibration) et doit être réentraîné sur les données réelles du cabinet avant tout usage ; ses chiffres ne disent rien d’une patientèle réelle.
- Usage réel : formalités auprès de la CNDP (loi 09-08) et information des patients sur ce profilage avant toute mise en service (§8.2).
- Aucune décision automatique : la prévision est affichée comme « prévision » avec ses principaux facteurs ; elle n’annule, ne bloque et ne refuse jamais un rendez-vous (D-65).
- Variables exclues : le sexe et la couverture (non-discrimination) et toute donnée clinique (minimisation, D-11).
