# ADR-0004 — Authentification : jetons, cookie de rafraîchissement, verrouillage

- **Statut :** Acceptée
- **Date :** 01/12/2026
- **Exigences :** EF-01 à EF-07, RG-01, RG-02, RG-03, ENF-04, ENF-05 ; décisions D-16, D-17, D-19, D-20, D-21, D-22, D-43, D-44, D-45

## Contexte

L’équipe de recette tentera de deviner des comptes, de forcer des mots de passe, de rejouer des jetons et de forger des requêtes depuis un autre site. Le navigateur ne doit garder aucun secret lisible par du JavaScript au-delà du jeton d’accès en mémoire.

## Décision

- **Deux jetons (D-17) :** jeton d’accès JWT de 15 min renvoyé dans le corps de la réponse (gardé en mémoire par le frontend) ; jeton de rafraîchissement dans le cookie `medicab_refresh` (`HttpOnly; Secure; SameSite=Strict; Path=/api/auth`), jamais dans un corps de réponse.
- **Session glissante et plafonnée :** chaque jeton de rafraîchissement porte `sid` et `session_start`. Son expiration vaut `min(maintenant + 30 min, session_start + 12 h)`. Chaque rafraîchissement le remplace (rotation) et met l’ancien en liste noire (`token_blacklist` de SimpleJWT, enregistré dans `OutstandingToken` pour que la désactivation d’un compte le révoque — RG-02).
- **Délai de grâce de 10 s :** l’ancien jeton reste accepté 10 s après sa rotation (clé de cache `auth:rotated:<jti>`), pour les requêtes parallèles d’un même navigateur. Le rejeu crée un nouveau jeton de la même session (`sid`, `session_start` inchangés) : le plafond de 12 h ne bouge pas. Après une déconnexion, la grâce de la session est annulée.
- **CSRF (D-20) :** `auth/refresh` et `auth/logout` exigent `X-Requested-With: MediCAB` **et** un en-tête `Origin` égal à `APP_ORIGIN` ; sinon 403 `csrf_failed`.
- **Message unique (EF-02, D-16) :** e-mail inconnu, mauvais mot de passe, compte verrouillé ou désactivé donnent la même réponse 401 `invalid_credentials`. L’e-mail inconnu passe aussi par un calcul de hachage (temps de réponse comparable). Le titulaire d’un compte reçoit un seul e-mail, au moment du verrouillage.
- **Verrouillage (RG-01, D-44) :** série d’échecs comptée depuis son premier échec ; si ce premier échec date de plus de 15 min, la série repart à 1. Le 5ᵉ échec verrouille 15 min (`account.locked` audité). Une tentative sur un compte verrouillé ne prolonge pas le verrou.
- **Version et comptabilité de sécurité (D-45) :** la série d’échecs, `locked_until` et `last_login` sont écrits sous verrou de ligne **sans** incrémenter `version` : une connexion ne doit pas faire échouer en 409 le formulaire d’un administrateur. Le changement et la réinitialisation du mot de passe incrémentent `version` sous verrou de ligne via `set_password` (historique D-34), et non via `update_with_version`.
- **Changement forcé (D-19) :** `MatrixPermission` refuse avec 403 `password_change_required` tant que `must_change_password` est vrai. `auth/me` et `auth/change-password` portent le marqueur `SelfServiceEndpoint` (D-43), qui ne passe pas par la matrice ; `auth/logout` est public.
- **Anti-force brute (ENF-05, D-22) :** 10 tentatives de connexion par minute et par IP (`LOGIN_THROTTLE_RATE`), compteur dans Redis, IP réelle issue de `common.request_context` (`X-Real-IP` accepté seulement depuis nginx).
- **E-mails après la réponse (D-16, EF-06) :** l’avis de verrouillage et le lien de réinitialisation, qui n’existent que pour un vrai compte, partent d’un petit pool de fils (`accounts.mailer`, bibliothèque standard) après la réponse. Sinon un compte existant répondrait plus tard qu’un e-mail inconnu (jusqu’au délai SMTP si Mailpit est arrêté). Celery (Lot 2) pourra remplacer ce pool sans toucher aux appelants.
- **Mot de passe oublié (EF-06) :** `PasswordResetTokenGenerator` de Django, valable 30 min (`PASSWORD_RESET_TIMEOUT`), à usage unique car l’empreinte du mot de passe entre dans le jeton. La demande répond toujours 202, qu’un compte existe ou non.

## Options écartées

- **Jeton de rafraîchissement dans le corps ou en `localStorage` :** lisible par un script injecté.
- **Grâce par simple tolérance d’horloge :** elle accepterait aussi un jeton révoqué par déconnexion ou désactivation.
- **Révocation immédiate du jeton d’accès à la déconnexion :** non retenue (D-43) ; il expire en 15 min et ne vit qu’en mémoire de l’onglet.

## Conséquences

- Le frontend (T-12) appelle `auth/refresh` avec `credentials: 'include'` et l’en-tête `X-Requested-With: MediCAB`, et coordonne les onglets (D-18).
- Tout jeton de rafraîchissement doit être créé par `accounts.auth_services` (enregistrement `OutstandingToken`), sinon la désactivation ne le révoquerait pas.
