# ADR-0003 — Journal d’audit en ajout seul et chatter

- **Statut :** Acceptée
- **Date :** 30/11/2026
- **Exigences :** EF-57 à EF-59, RG-28, RG-30, IA-07 ; décisions D-07, D-12, D-13, D-21, D-22, D-33, D-41

## Contexte

L’équipe de recette tentera de modifier ou d’effacer des traces, y compris par accès direct à la base. Le journal doit aussi alimenter le chatter des fiches (modifications suivies, notes internes) sans exposer de contenu clinique.

## Décision

- **Ajout seul garanti par la base (RG-28, D-33) :** `audit_auditevent` et `audit_internalnote` portent un déclencheur PostgreSQL `BEFORE UPDATE OR DELETE FOR EACH ROW` qui lève une erreur. `TRUNCATE` n’est pas bloqué (nettoyage des tests). Le modèle Django refuse aussi un `save()` sur une ligne existante, et l’API n’expose que la lecture et l’export CSV (EF-58).
- **Un seul point d’écriture :** `audit.services.log(actor, action, resource, result, details)`. L’adresse IP et l’identifiant de requête viennent du middleware `common.request_context`. Une clé de `details` qui porte le nom d’un champ clinique enregistré est refusée.
- **Modifications suivies (D-13) :** `update_with_version(..., audit_action=...)` journalise le diff dans la même transaction que la mise à jour : ancienne et nouvelle valeur pour les champs administratifs, nom seul (`clinical: true`) pour les champs cliniques. Le chatter retire ces entrées cliniques pour les non-médecins (RG-30).
- **Connexions (EF-57, D-21) :** les signaux `user_login_failed` (émis par `authenticate()`) et `user_logged_in` sont écoutés par l’app audit, donc T-09 n’a rien à dupliquer. Un e-mail inconnu donne `actor = null` et `details.email_sha256` (e-mail normalisé), jamais le texte saisi.
- **IP réelle (D-22) :** `X-Real-IP` n’est pris en compte que si le pair direct figure dans `TRUSTED_PROXIES` (IP, réseau ou nom d’hôte ; défaut `nginx`, résolu et mis en cache 60 s). Sinon, c’est `REMOTE_ADDR` qui est retenu.
- **Chatter par modèle (D-07, D-12) :** `audit.views.chatter_route(slug, modèle, view=…, note=…)` crée une route `GET/POST /api/chatter/<slug>/<uuid>` qui déclare ses actions de la matrice comme toute autre vue. Chaque app ajoute sa route (les patients avec `patients.view` / `patients.manage`). Le fil contient 25 entrées par page ; le curseur `cursor` porte (horodatage, type, id) pour ne perdre aucune entrée de même horodatage. Il ne contient aucune pièce jointe.
- **Appels IA (IA-07) :** `ai_gateway.AICall` ne stocke que des métadonnées (modèle, versions, durée, jetons, résultat). `record_ai_call()` écrit la trace et l’événement d’audit dans la même transaction.

## Options écartées

- **Une seule route `/api/chatter/<modèle>/<id>` à permission dynamique :** elle échappe au contrôle « chaque vue déclare ses actions » de l’ADR-0002, et un modèle non prévu deviendrait lisible par simple changement d’URL.
- **Révocation de `TRUNCATE` dans une migration :** les tests en ont besoin. Le retrait du droit au rôle de production relève du durcissement de l’infrastructure.

## Conséquences

- Les tâches suivantes appellent `audit.log()` (ou passent `audit_action`) pour chaque événement d’EF-57 ; le verrouillage de compte est journalisé par T-09.
- Un chatter n’existe dans l’API qu’une fois sa route ajoutée par l’app concernée (T-22 pour les patients).
