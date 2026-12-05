# Checklist OWASP ASVS 4.0.3 — niveau 1 (ENF-01, T-48)

- **Application :** MediCAB, branche `v2`. Environnement de démonstration scolaire (D-56).
- **Date :** 5 décembre 2026.
- **Référentiel :** OWASP ASVS 4.0.3. Seules les exigences de niveau 1 sont reprises.
- **Méthode :** revue du code et de la configuration. Chaque exigence est liée à une preuve : un fichier ou un test automatisé (nommé avec l'ID de l'exigence, the coding conventions §8). Pas de scan OWASP ZAP (D-56).
- **Statuts :**
  - **Conforme**
  - **Partiel** : l'exigence est couverte en partie ; l'écart est justifié.
  - **Écart** : non couvert ; risque accepté ou reporté avec un lot.
  - **N/A** : la fonction n'existe pas dans MediCAB.

## Synthèse

| Chapitre                   | Conforme | Partiel | Écart | N/A                         |
| -------------------------- | -------- | ------- | ----- | --------------------------- |
| V1 Architecture            | —        | —       | —     | aucune exigence L1 en 4.0.3 |
| V2 Authentification        | 19       | 1       | 1     | 6                           |
| V3 Sessions                | 10       | 2       | 0     | 0                           |
| V4 Contrôle d'accès        | 7        | 0       | 1     | 0                           |
| V5 Validation, encodage    | 22       | 0       | 0     | 4                           |
| V6 Cryptographie           | 1        | 0       | 0     | 0                           |
| V7 Erreurs, journalisation | 3        | 0       | 0     | 0                           |
| V8 Protection des données  | 6        | 1       | 0     | 0                           |
| V9 Communications          | 3        | 0       | 0     | 0                           |
| V10 Code malveillant       | 2        | 0       | 0     | 1                           |
| V11 Logique métier         | 5        | 0       | 0     | 0                           |
| V12 Fichiers               | 10       | 0       | 1     | 0                           |
| V13 API                    | 5        | 0       | 0     | 1                           |
| V14 Configuration          | 12       | 2       | 0     | 1                           |

**Écarts (3), tous acceptés :**

- 2.1.7 : les mots de passe ne sont pas comparés à une base de fuites en ligne.
- 4.3.1 : pas de MFA pour l'administrateur ; EF-70 est en Lot 3.
- 12.4.2 : pas d'antivirus sur les pièces jointes.

Les lignes « — » (hors ASVS) ne sont pas comptées. Le détail suit.

## V2 — Authentification

| ID     | Exigence                                               | Statut    | Preuve / commentaire                                                                                                                                                           |
| ------ | ------------------------------------------------------ | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2.1.1  | Mot de passe ≥ 12 caractères                           | Conforme  | `MinimumLengthValidator(min_length=12)`, `config/settings/base.py` (RG-03)                                                                                                     |
| 2.1.2  | 64 caractères acceptés, > 128 refusés                  | Conforme  | `max_length=128`, `accounts/auth_serializers.py`, `accounts/serializers.py`                                                                                                    |
| 2.1.3  | Pas de troncature                                      | Conforme  | Hachage argon2 de la valeur entière                                                                                                                                            |
| 2.1.4  | Tout caractère Unicode imprimable accepté              | Conforme  | Aucune restriction de jeu de caractères                                                                                                                                        |
| 2.1.5  | L'utilisateur peut changer son mot de passe            | Conforme  | `change-password.page.ts`, `test_ef07_change_password_requires_authentication`                                                                                                 |
| 2.1.6  | Changement : mot de passe actuel + nouveau             | Conforme  | `autocomplete="current-password"` + contrôle serveur (EF-07)                                                                                                                   |
| 2.1.7  | Comparaison avec des mots de passe compromis           | **Écart** | `CommonPasswordValidator` (liste locale de 20 000 mots de passe courants). Aucune API externe (HIBP) : l'application ne fait aucun appel cloud, IA-05 / D-29. Risque accepté.  |
| 2.1.8  | Indicateur de robustesse                               | Partiel   | Aide et validation inline des règles RG-03, sans jauge visuelle                                                                                                                |
| 2.1.9  | Pas de règle de composition                            | Conforme  | Longueur, historique et mots de passe courants seulement                                                                                                                       |
| 2.1.10 | Pas de rotation périodique imposée                     | Conforme  | Changement forcé seulement au premier login (mot de passe temporaire, EF-08)                                                                                                   |
| 2.1.11 | Coller et gestionnaires de mots de passe autorisés     | Conforme  | Pas de blocage `paste` ; attributs `autocomplete`                                                                                                                              |
| 2.1.12 | Afficher / masquer le mot de passe                     | Conforme  | `ui/forms/password-input.ts`                                                                                                                                                   |
| 2.2.1  | Anti-automatisation                                    | Conforme  | 10 essais / min / IP (ENF-05) : `test_enf05_throttle_returns_429_after_the_rate` ; verrouillage RG-01 : `test_ef03_rg01_fifth_failure_locks_the_account_15_min_and_is_audited` |
| 2.2.2  | Pas d'authentifiant faible (SMS, e-mail) comme facteur | N/A       | Un seul facteur : le mot de passe                                                                                                                                              |
| 2.2.3  | Notification après changement d'identifiant            | Conforme  | E-mail au titulaire d'un compte verrouillé (`test_ef02_d16_locked_owner_receives_one_email`) ; réinitialisation par lien envoyé par e-mail                                     |
| 2.3.1  | Mot de passe initial aléatoire, à changer              | Conforme  | `test_ef08_admin_creates_account_with_temporary_password_to_change`, `test_ef08_d39_password_never_returned_nor_audited`                                                       |
| 2.5.1  | Secret de récupération jamais en clair                 | Conforme  | Lien à jeton à usage unique : `test_ef06_reset_token_reuse_is_rejected`                                                                                                        |
| 2.5.2  | Pas d'indice ni de question secrète                    | Conforme  | Absents                                                                                                                                                                        |
| 2.5.3  | La récupération ne révèle pas le mot de passe          | Conforme  | Seul un nouveau mot de passe est défini (`test_ef06_confirm_sets_the_new_password_and_lifts_forced_change`)                                                                    |
| 2.5.4  | Pas de compte partagé ou par défaut                    | Conforme  | Comptes de démo créés par `make seed` (données fictives) ; aucun compte codé en dur                                                                                            |
| 2.5.5  | Notification quand un facteur change                   | Conforme  | Réinitialisation et changement de mot de passe audités (EF-57)                                                                                                                 |
| 2.5.6  | Récupération sécurisée (jeton limité dans le temps)    | Conforme  | `test_ef06_expired_reset_token_is_rejected`, `test_ef06_reset_token_still_valid_at_29_minutes`                                                                                 |
| 2.7.1  | Pas de SMS/RTC en clair                                | N/A       | Pas d'OOB                                                                                                                                                                      |
| 2.7.2  | Code OOB expire en 10 min                              | N/A       | Pas d'OOB                                                                                                                                                                      |
| 2.7.3  | Code OOB à usage unique                                | N/A       | Pas d'OOB                                                                                                                                                                      |
| 2.7.4  | Canal OOB sécurisé                                     | N/A       | Pas d'OOB                                                                                                                                                                      |
| 2.8.1  | Durée de vie des OTP                                   | N/A       | TOTP en Lot 3 (EF-70)                                                                                                                                                          |

Pas d'énumération des comptes : `test_ef02_unknown_wrong_locked_inactive_return_identical_responses`, `test_ef06_unknown_email_gets_the_same_202_and_no_mail`.

## V3 — Gestion des sessions

| ID    | Exigence                                        | Statut   | Preuve / commentaire                                                                                                                                                                                                   |
| ----- | ----------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3.1.1 | Jeton jamais dans l'URL                         | Conforme | Access token dans l'en-tête `Authorization`, refresh token en cookie. Exception maîtrisée : jeton signé de 5 min pour télécharger un fichier (EF-24), lié à l'utilisateur (`test_ef24_link_of_another_user_rejected`). |
| 3.2.1 | Nouveau jeton à l'authentification              | Conforme | `test_ef01_valid_login_returns_access_token_and_user` ; rotation : `test_ef04_refresh_rotates_and_returns_a_new_access_token`                                                                                          |
| 3.2.2 | ≥ 64 bits d'entropie                            | Conforme | JWT signé HS256 (SimpleJWT), `jti` aléatoire                                                                                                                                                                           |
| 3.2.3 | Stockage sûr dans le navigateur                 | Conforme | Access token en mémoire seulement ; refresh token en cookie httpOnly. Aucun jeton dans localStorage : seul `display-preferences.service.ts` y accède.                                                                  |
| 3.3.1 | Déconnexion et expiration invalident la session | Conforme | `test_ef05_logout_revokes_the_refresh_token_and_clears_the_cookie`, `test_ef05_logout_cancels_the_grace_of_the_rotated_token`                                                                                          |
| 3.3.2 | Réauthentification périodique                   | Conforme | Fin absolue à 12 h (D-17) : `test_d17_session_never_outlives_12_hours` ; inactivité 30 min glissantes                                                                                                                  |
| 3.4.1 | Attribut `Secure`                               | Conforme | `test_enf04_refresh_cookie_flags`, `test_enf04_logout_clear_cookie_keeps_secure_httponly_strict` (T-48)                                                                                                                |
| 3.4.2 | Attribut `HttpOnly`                             | Conforme | Mêmes tests                                                                                                                                                                                                            |
| 3.4.3 | Attribut `SameSite`                             | Conforme | `SameSite=Strict` ; cookies Django : `test_enf04_django_session_and_csrf_cookies_are_secure_httponly_strict`                                                                                                           |
| 3.4.4 | Préfixe `__Host-`                               | Partiel  | Le préfixe `__Host-` impose `Path=/`. Le cookie reste limité à `Path=/api/auth`, sans attribut `Domain` (cookie hôte uniquement). Choix : limiter le cookie aux trois endpoints d'authentification.                    |
| 3.4.5 | `Path` restreint si domaine partagé             | Conforme | `Path=/api/auth`                                                                                                                                                                                                       |
| 3.7.1 | Réauthentification avant une opération sensible | Partiel  | Le changement de mot de passe exige le mot de passe actuel. Les autres opérations s'appuient sur des sessions courtes (30 min / 12 h) et un audit complet (EF-57).                                                     |

## V4 — Contrôle d'accès

| ID    | Exigence                                            | Statut    | Preuve / commentaire                                                                                                                                                                                          |
| ----- | --------------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 4.1.1 | Contrôle côté serveur                               | Conforme  | Matrice unique `common/permissions_matrix.py` ; refus par défaut (§3.3)                                                                                                                                       |
| 4.1.2 | Attributs d'accès non modifiables par l'utilisateur | Conforme  | Rôle lu en base à chaque requête ; désactivation immédiate : `test_ef09_rg02_deactivated_user_access_token_rejected_immediately`                                                                              |
| 4.1.3 | Moindre privilège                                   | Conforme  | Tests générés pour chaque cellule de la matrice : `common/tests/test_permissions_generated.py` ; champs cliniques absents pour les non-médecins (RG-30) : `test_role_filtered_fields.py`                      |
| 4.1.5 | Échec sûr                                           | Conforme  | Toute route non mappée est refusée (T-46, `test_permissions_generated.py`)                                                                                                                                    |
| 4.2.1 | Protection IDOR                                     | Conforme  | Identifiants UUID (ENF-06) ; `common/tests/test_idor.py`                                                                                                                                                      |
| 4.2.2 | Anti-CSRF                                           | Conforme  | API en Bearer (pas de cookie). Les endpoints à cookie exigent `X-Requested-With` + `Origin` (D-20) : `test_enf04_d20_cookie_endpoint_without_header_or_with_foreign_origin_is_403`. Cookie `SameSite=Strict`. |
| 4.3.1 | MFA pour l'administration                           | **Écart** | TOTP prévu en Lot 3 (EF-70, cahier §2). Compensation : verrouillage (RG-01), throttling (ENF-05), audit.                                                                                                      |
| 4.3.2 | Pas de listage de répertoires                       | Conforme  | nginx sans `autoindex` ; aucun fichier sensible dans `/usr/share/nginx/html`                                                                                                                                  |

## V5 — Validation, assainissement, encodage

| ID     | Exigence                                  | Statut   | Preuve / commentaire                                                                                                                                                             |
| ------ | ----------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 5.1.1  | Pollution de paramètres HTTP              | Conforme | DRF / django-filter typés                                                                                                                                                        |
| 5.1.2  | Mass assignment                           | Conforme | Serializers avec `fields` explicites et champs `read_only` ; totaux recalculés côté serveur (RG-20)                                                                              |
| 5.1.3  | Validation positive des entrées           | Conforme | Serializers + contraintes en base (the coding conventions §5) ; format d'erreur `test_enf10_validation_error_uses_standard_format`                                                            |
| 5.1.4  | Données structurées typées                | Conforme | Dates, UUID, Decimal typés ; JSON IA validé par Pydantic (IA-02)                                                                                                                 |
| 5.1.5  | Redirections limitées à une liste blanche | Conforme | Seule redirection : `/login?returnUrl=` interne au routeur Angular. Le lien de réinitialisation pointe vers l'origine configurée (`test_d20_app_origin_comes_from_settings`).    |
| 5.2.1  | HTML assaini                              | Conforme | Aucun éditeur riche ; interpolation Angular échappée                                                                                                                             |
| 5.2.2  | Données non structurées assainies         | Conforme | Texte libre stocké tel quel, échappé à l'affichage ; PDF par gabarits WeasyPrint auto-échappés                                                                                   |
| 5.2.3  | Injection SMTP                            | Conforme | E-mails construits par `django.core.mail` (en-têtes vérifiés)                                                                                                                    |
| 5.2.4  | Pas d'`eval` ou d'exécution dynamique     | Conforme | Aucun `eval` ni `new Function` ; CSP `script-src 'self'` sans `'unsafe-eval'` (`test_enf03_app_csp_is_strict`)                                                                   |
| 5.2.5  | Injection de gabarit                      | Conforme | Gabarits Django fixes, données passées en contexte                                                                                                                               |
| 5.2.6  | SSRF                                      | Conforme | Le seul appel sortant du backend vise l'ai-service, URL fixée par configuration                                                                                                  |
| 5.2.7  | SVG scriptable                            | Conforme | Upload limité à PDF/JPG/PNG, type réel vérifié (`test_ef24_rejects_wrong_file_type_with_right_extension`)                                                                        |
| 5.2.8  | Injection d'expression                    | N/A      | Aucun moteur d'expression                                                                                                                                                        |
| 5.3.1  | Encodage selon le contexte                | Conforme | Angular (HTML, attributs, URL), WeasyPrint (HTML)                                                                                                                                |
| 5.3.2  | Préserver l'Unicode                       | Conforme | UTF-8 de bout en bout ; recherche `unaccent`                                                                                                                                     |
| 5.3.3  | Protection XSS selon le contexte          | Conforme | Aucun `innerHTML` non assaini (ENF-07). `bypassSecurityTrustResourceUrl` seulement pour des URL `blob:` créées localement (aperçu PDF). CSP stricte en deuxième barrière (T-48). |
| 5.3.4  | Requêtes paramétrées                      | Conforme | ORM uniquement, aucune concaténation SQL (ENF-07)                                                                                                                                |
| 5.3.5  | Pas de requête dynamique hors ORM         | Conforme | Idem                                                                                                                                                                             |
| 5.3.6  | Injection JSON                            | Conforme | `JSONRenderer` de DRF ; aucun JSON concaténé                                                                                                                                     |
| 5.3.7  | Injection LDAP                            | N/A      | Pas de LDAP                                                                                                                                                                      |
| 5.3.8  | Injection de commande OS                  | Conforme | Aucun appel shell avec des données utilisateur                                                                                                                                   |
| 5.3.9  | Inclusion de fichier (LFI/RFI)            | Conforme | Nom de fichier réduit à un nom de base sûr (`test_ef24_file_name_is_reduced_to_a_safe_base_name`) ; stockage par UUID                                                            |
| 5.3.10 | Injection XPath / XML                     | N/A      | Pas de XML                                                                                                                                                                       |
| 5.5.2  | XXE                                       | N/A      | Pas d'analyse XML                                                                                                                                                                |
| 5.5.3  | Désérialisation non fiable                | Conforme | JSON seulement ; pas de pickle sur des données client                                                                                                                            |
| 5.5.4  | `JSON.parse` côté navigateur              | Conforme | Client HTTP Angular généré ; aucun `eval`                                                                                                                                        |
| —      | Prompt injection (IA, hors ASVS)          | Partiel  | Sortie IA contrainte par schéma, brouillon validé par le médecin (RG-19, IA-03), minimisation (IA-05)                                                                            |

## V6 — Cryptographie stockée

| ID    | Exigence                                            | Statut   | Preuve / commentaire                                                         |
| ----- | --------------------------------------------------- | -------- | ---------------------------------------------------------------------------- |
| 6.2.1 | Les modules cryptographiques échouent de façon sûre | Conforme | argon2 (Django), signatures Django / SimpleJWT ; aucune cryptographie maison |

## V7 — Erreurs et journalisation

| ID    | Exigence                                          | Statut   | Preuve / commentaire                                                                                |
| ----- | ------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------- |
| 7.1.1 | Ni identifiants ni jetons dans les logs           | Conforme | `test_ef08_d39_password_never_returned_nor_audited` ; journal d'audit sans contenu clinique (RG-28) |
| 7.1.2 | Pas d'autres données sensibles dans les logs      | Conforme | ai-service : métadonnées seulement (IA-07) ; `details` d'audit sans contenu clinique                |
| 7.4.1 | Message générique avec identifiant de corrélation | Conforme | `test_enf10_unhandled_exception_returns_generic_500_without_traceback` ; `X-Request-ID` (ENF-23)    |

## V8 — Protection des données

| ID    | Exigence                                                        | Statut   | Preuve / commentaire                                                                                                                            |
| ----- | --------------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 8.2.1 | En-têtes anti-cache                                             | Conforme | `Cache-Control: no-store` sur toute réponse API (T-48) : `common/cache_control.py`, `test_enf01_asvs821_authenticated_api_data_is_never_cached` |
| 8.2.2 | Rien de sensible dans le stockage du navigateur                 | Conforme | Seulement des préférences d'affichage (the coding conventions §6)                                                                                            |
| 8.2.3 | Données effacées côté client à la fin de session                | Conforme | Access token en mémoire, cookie effacé au logout                                                                                                |
| 8.3.1 | Données sensibles dans le corps ou les en-têtes, pas dans l'URL | Conforme | Recherche patient en paramètre de requête (nom, CIN partiel) seulement en HTTPS. Pas de mot de passe ni de jeton longue durée dans l'URL.       |
| 8.3.2 | Export ou suppression des données personnelles                  | Partiel  | Archivage (RG-27 : pas de suppression physique, obligation de conservation du dossier médical). Pas d'export patient en Lot 1.                  |
| 8.3.3 | Information claire sur la collecte                              | Conforme | Données fictives en démonstration ; finalité documentée dans le cahier                                                                          |
| 8.3.4 | Données sensibles identifiées, politique définie                | Conforme | Champs cliniques identifiés (RG-30) ; minimisation IA (IA-05)                                                                                   |

## V9 — Communications

| ID    | Exigence                           | Statut   | Preuve / commentaire                                                                                                |
| ----- | ---------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------- |
| 9.1.1 | TLS partout, pas de repli en clair | Conforme | Port 80 → 301 HTTPS ; HSTS 1 an (`test_enf02_http_redirects_to_https`, `test_enf02_https_server_with_tls_and_hsts`) |
| 9.1.2 | Suites de chiffrement fortes       | Conforme | Valeurs par défaut d'OpenSSL 3 (nginx 1.30), `ssl_session_tickets off`                                              |
| 9.1.3 | Seulement TLS 1.2 / 1.3            | Conforme | `ssl_protocols TLSv1.2 TLSv1.3` (`infra/nginx/snippets/tls.conf`)                                                   |

## V10 — Code malveillant

| ID     | Exigence                            | Statut   | Preuve / commentaire                                                                                                                         |
| ------ | ----------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 10.3.1 | Mises à jour automatiques intègres  | N/A      | Pas de mise à jour automatique                                                                                                               |
| 10.3.2 | Intégrité du code (SRI, signatures) | Conforme | Aucun script tiers ni CDN : tout est servi depuis l'origine (CSP `'self'`) ; dépendances verrouillées (`package-lock.json`, versions figées) |
| 10.3.3 | Prise de contrôle de sous-domaine   | Conforme | Un seul hôte, pas de DNS tiers                                                                                                               |

## V11 — Logique métier

| ID     | Exigence                            | Statut   | Preuve / commentaire                                                                     |
| ------ | ----------------------------------- | -------- | ---------------------------------------------------------------------------------------- |
| 11.1.1 | Étapes dans l'ordre                 | Conforme | Statuts contrôlés côté serveur (consultation, ordonnance, facture : RG-16, RG-17, RG-21) |
| 11.1.2 | Limites réalistes de fréquence      | Conforme | Throttling login (ENF-05) et IA (`AI_THROTTLE_RATE`)                                     |
| 11.1.3 | Limites métier                      | Conforme | Contraintes en base : chevauchements de rendez-vous (RG-08, RG-11), montants (RG-20)     |
| 11.1.4 | Anti-automatisation                 | Conforme | Idem 2.2.1                                                                               |
| 11.1.5 | Règles métier validées côté serveur | Conforme | `services.py` testés ; verrouillage optimiste (RG-26)                                    |

## V12 — Fichiers et ressources

| ID     | Exigence                                    | Statut    | Preuve / commentaire                                                                                                                             |
| ------ | ------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 12.1.1 | Taille maximale                             | Conforme  | 10 Mo (EF-24) : `test_ef24_accepts_exactly_10_mb_and_rejects_one_byte_more` ; nginx `client_max_body_size 11m`                                   |
| 12.3.1 | Nom fourni non utilisé sur le disque        | Conforme  | Stockage par UUID                                                                                                                                |
| 12.3.2 | Nom validé (traversée de chemin)            | Conforme  | `test_ef24_file_name_is_reduced_to_a_safe_base_name`                                                                                             |
| 12.3.3 | Pas de RFI / SSRF via les métadonnées       | Conforme  | Aucune URL distante acceptée                                                                                                                     |
| 12.3.4 | Téléchargement réfléchi (RFD)               | Conforme  | `Content-Disposition` avec nom assaini ; type réel vérifié                                                                                       |
| 12.3.5 | Pas de commande OS sur les métadonnées      | Conforme  | Aucune                                                                                                                                           |
| 12.4.1 | Fichiers hors de la racine web              | Conforme  | Volume privé du backend, servi par lien signé de 5 min (`test_ef24_signed_url_downloads_within_5_min`)                                           |
| 12.4.2 | Antivirus sur les fichiers déposés          | **Écart** | Pas d'antivirus en démonstration. Compensation : liste blanche PDF/JPG/PNG, vérification des octets magiques, jamais exécutés ni servis en HTML. |
| 12.5.1 | Extensions servies limitées                 | Conforme  | nginx : bundles Angular seulement ; fichiers déposés uniquement via l'API                                                                        |
| 12.5.2 | Fichier déposé jamais exécuté comme HTML/JS | Conforme  | `nosniff`, type réel vérifié (`test_ef24_rejects_a_declared_type_that_differs_from_the_real_one`), CSP `default-src 'none'` sur `/api` (T-48)    |
| 12.6.1 | Liste blanche des destinations sortantes    | Conforme  | Seule sortie : ai-service et Ollama local (D-29), réseau interne                                                                                 |

## V13 — API et services web

| ID     | Exigence                                   | Statut   | Preuve / commentaire                                             |
| ------ | ------------------------------------------ | -------- | ---------------------------------------------------------------- |
| 13.1.1 | Même encodage et mêmes analyseurs partout  | Conforme | DRF JSON uniquement                                              |
| 13.1.3 | Pas de clé ni de jeton dans l'URL de l'API | Conforme | Voir 3.1.1                                                       |
| 13.2.1 | Méthodes HTTP valides seulement            | Conforme | `test_enf10_method_not_allowed_uses_standard_format`             |
| 13.2.2 | Validation du schéma JSON                  | Conforme | Serializers DRF documentés par OpenAPI (drf-spectacular, ENF-29) |
| 13.2.3 | Protection CSRF des API à cookie           | Conforme | Voir 4.2.2                                                       |
| 13.3.1 | Validation XSD                             | N/A      | Pas de SOAP / XML                                                |

## V14 — Configuration

| ID     | Exigence                                               | Statut   | Preuve / commentaire                                                                                                                                                                                                                                                       |
| ------ | ------------------------------------------------------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 14.2.1 | Composants à jour, sans vulnérabilité connue           | Conforme | CI : pip-audit `--strict`, `npm audit --audit-level=high`, Trivy sur les images, gitleaks (ENF-08, ENF-09). Dernier run vert le 5 déc. 2026 : 0 critique / haute.                                                                                                          |
| 14.2.2 | Fonctions inutiles retirées                            | Conforme | Pas d'admin Django ; Swagger désactivé en production (`test_enf29_api_docs_return_404_when_disabled`)                                                                                                                                                                      |
| 14.2.3 | SRI pour les ressources tierces                        | N/A      | Aucune ressource tierce (polices auto-hébergées)                                                                                                                                                                                                                           |
| 14.3.2 | Mode debug désactivé                                   | Conforme | `prod.py` force `DEBUG=False` même si `DJANGO_DEBUG=true` (test de `common/tests/test_settings.py`, ENF-10)                                                                                                                                                                |
| 14.3.3 | En-têtes sans version                                  | Conforme | `server_tokens off` (`test_d28_server_version_hidden`)                                                                                                                                                                                                                     |
| 14.4.1 | `Content-Type` avec jeu de caractères                  | Partiel  | HTML et texte en UTF-8 déclaré. `application/json` sans `charset` : JSON est UTF-8 par définition (RFC 8259).                                                                                                                                                              |
| 14.4.2 | `Content-Disposition: attachment` sur les réponses API | Partiel  | Fichiers : `Content-Disposition` explicite. JSON : pas d'en-tête, mais `nosniff` et une CSP `default-src 'none'` sur `/api` empêchent d'interpréter une réponse comme une page (T-48).                                                                                     |
| 14.4.3 | Content-Security-Policy                                | Conforme | nginx (T-48) : `script-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'` ; `test_enf03_app_csp_is_strict`, e2e `test_security.py` (aucune violation). Compromis documenté : `style-src 'unsafe-inline'` (voir plus bas). |
| 14.4.4 | `X-Content-Type-Options: nosniff`                      | Conforme | `test_enf03_security_headers_snippet_sends_every_header_always`                                                                                                                                                                                                            |
| 14.4.5 | HSTS                                                   | Conforme | `max-age=31536000` ; pas d'`includeSubDomains` (hôte localhost en démonstration)                                                                                                                                                                                           |
| 14.4.6 | `Referrer-Policy`                                      | Conforme | `same-origin`                                                                                                                                                                                                                                                              |
| 14.4.7 | Anti-framing                                           | Conforme | `X-Frame-Options: DENY` + `frame-ancestors 'none'`                                                                                                                                                                                                                         |
| 14.5.1 | Méthodes HTTP autorisées seulement                     | Conforme | Voir 13.2.1                                                                                                                                                                                                                                                                |
| 14.5.2 | `Origin` non utilisé pour l'authentification           | Conforme | `Origin` sert uniquement de défense CSRF en plus (D-20), jamais à authentifier                                                                                                                                                                                             |
| 14.5.3 | CORS en liste blanche                                  | Conforme | Aucun en-tête CORS : même origine uniquement                                                                                                                                                                                                                               |

## En-têtes de sécurité (ENF-03) et compromis CSP

**Politique de l'application** (Angular, et Swagger UI quand il est activé) :

```
default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self' blob:;
object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none';
upgrade-insecure-requests
```

**Politique de l'API JSON :**

```
default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'
```

**Pourquoi `style-src 'unsafe-inline'` :**

- Angular et PrimeNG insèrent les styles des composants à l'exécution (éléments `<style>`).
- ECharts et FullCalendar posent des attributs `style` en ligne. Un nonce ne couvre pas les attributs.

Le risque est limité : l'injection de CSS ne permet pas d'exécuter du code, et `script-src 'self'` reste strict (ni `'unsafe-inline'` ni `'unsafe-eval'`).

**Pourquoi `font-src data:` :** FullCalendar intègre sa police d'icônes dans son CSS sous forme d'URL `data:`. Une police ne peut pas exécuter de code.

**Changements nécessaires pour cette politique (T-48) :**

- Build de production : `inlineCritical: false`. Sans cela, le build ajoute un gestionnaire `onload` en ligne que la CSP bloque.
- Swagger UI : `SpectacularSwaggerSplitView`, qui ne contient aucun script en ligne.

**Note du scanner d'en-têtes :** le cahier demande une note A (ENF-03), mais le site n'est accessible qu'en local, donc les scanners en ligne ne peuvent pas l'analyser. Cette checklist et les tests e2e vérifient à la place les six en-têtes évalués par ces scanners :

- Strict-Transport-Security
- Content-Security-Policy
- X-Frame-Options
- X-Content-Type-Options
- Referrer-Policy
- Permissions-Policy

À vérifier par un scanner public seulement si l'application est un jour exposée sur Internet.
