## Tâche et exigences

- Tâche : T-xx
- Exigences couvertes : EF-xx, RG-xx, ENF-xx…
- Décisions appliquées : D-xx

## Description

<!-- Ce qui change et pourquoi, en quelques lignes. -->

## Tests ajoutés

<!-- Noms des tests (avec les identifiants d’exigence) : nominal, erreurs, permissions, cas limites. -->

-

## Captures d’écran (interface)

<!-- Écran comparé à la maquette, à 768 px et 1440 px. Supprimer si sans objet. -->

## Definition of Done (cahier §13.4)

- [ ] Les exigences citées sont implémentées exactement ; aucune exigence modifiée en silence
- [ ] Tests nominal, erreurs, permissions et cas limites ; tous verts en CI
- [ ] `make check` vert en local (et `make e2e` si un parcours UI a changé)
- [ ] États obligatoires (§9.4) implémentés sur chaque écran touché
- [ ] Aucune erreur dans la console du navigateur ni dans les journaux serveur
- [ ] Fonctionne de 768 à 1920 px et au clavier ; jetons de design uniquement (aucune couleur en dur)
- [ ] Documentation à jour (OpenAPI, README, ADR si besoin)
- [ ] Aucun secret, fichier `.env` ni donnée patient réelle
- [ ] Commits au format Conventional Commits citant les identifiants
