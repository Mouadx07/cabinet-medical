# ADR-0002 — Matrice des permissions dans le code

- **Statut :** Acceptée
- **Date :** 30/11/2026
- **Exigences :** cahier §3.2, §3.3, RG-30, CA-02, ENF-06 ; décisions D-08, D-10, D-11, D-15, D-41, D-69

## Contexte

L’équipe de recette tentera d’accéder aux ressources hors droits par appel direct à l’API (CA-02). Un contrôle de rôle écrit à la main dans chaque vue finit toujours par manquer quelque part, et rien ne garantit alors que le code suit la matrice du cahier.

## Décision

- **Une seule source :** `backend/common/permissions_matrix.py` contient la matrice action × rôle. Chaque action reprend mot pour mot le libellé de la ligne correspondante du §3.2. Un test relit le tableau du cahier et le compare cellule par cellule ; toute cellule inconnue, ligne non reprise ou action orpheline fait échouer la CI. La cellule Admin « Oui (santé technique) » de la ligne « Tableau de bord de son activité » devient l’action `dashboard.system_health`.
- **Refus par défaut :** la permission DRF par défaut est `MatrixPermission`. Une vue qui ne déclare pas ses actions (`permission_actions` ou `HasAction("…")`) répond 403 ; sans connexion, elle répond 401. Les erreurs suivent le format standard `{code, message, fields}`.
- **Vues publiques marquées :** seule la classe `PublicEndpoint` rend une vue accessible sans connexion. Un test fige la liste exacte des vues publiques (aujourd’hui : santé, schéma et documentation de l’API, ces deux dernières seulement si `API_DOCS_ENABLED`). T-09 y ajoutera la connexion, le renouvellement de session et la réinitialisation du mot de passe.
- **Auteur et périmètre propre :** les valeurs `author` et `own` comparent l’utilisateur au propriétaire que **chaque modèle déclare** (`permission_owner_field = "doctor"`), jamais à `created_by` par défaut. Un modèle sans cet attribut provoque une erreur de configuration. Pour une création, les services appellent `require_own`.
- **Rôles cumulés (D-69) :** un compte porte une liste de rôles (`User.roles`). `permissions_for` réunit les cellules de tous ses rôles : l’action est autorisée si l’un d’eux l’autorise, et `author` / `own` restent vérifiés sur l’objet. Un test compare chaque combinaison autorisée à l’union des résultats de ses rôles.
- **Champs cliniques (RG-30, D-11) :** `common/clinical.py` est le registre unique des champs cliniques par modèle ; il liste aussi, par modèle, les champs que D-11 déclare non cliniques (motif du rendez-vous, organisme et immatriculation, ALD, lignes de facture), qui ne peuvent pas y être enregistrés. `RoleFilteredFieldsMixin` les retire de la réponse pour tout rôle qui n’a pas l’action `records.view_clinical` de la matrice (seul le médecin l’a) : la clé est absente, pas nulle. Un non-médecin qui envoie un champ clinique reçoit 403 : c’est la lecture stricte du « Non » du §3.2, préférée à un rejet silencieux. Un test vérifie que tout serializer d’un modèle enregistré utilise ce mixin.
- **Patient vu par le Responsable (D-10) :** `Meta.role_field_whitelist` ne conserve que le prénom, le nom et le numéro de dossier.
- **Tests générés :** `common/tests/matrix_registry.py` liste les endpoints. Pour chaque cas et chaque rôle, la suite vérifie : autorisé → 2xx, refusé → 403, anonyme → 401. Chaque tâche y ajoute ses endpoints.

## Options écartées

- **Groupes et permissions Django** (`django.contrib.auth`) : ils sont stockés en base et modifiables à l’exécution, donc la matrice n’est plus vérifiable par une revue de code ni comparée au cahier.
- **Refus silencieux des champs cliniques en écriture** : la requête semblerait réussir alors que la donnée est ignorée, ce qui contredit le « Non » (HTTP 403) du §3.2.

## Conséquences

- Chaque nouvel endpoint doit déclarer ses actions et ajouter ses cas dans le registre, sinon la CI échoue.
- Changer un droit impose de modifier à la fois le cahier et la matrice : le test de concordance l’oblige.
