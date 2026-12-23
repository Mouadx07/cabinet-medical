# Cahier des charges v2.0 — MediCAB

**Conception et mise en œuvre d’un système d’information intégré pour la gestion d’un cabinet médical** — EMSI, année universitaire 2026–2027 · Encadrant : Driss Essabar

Version 2.0 — 30 novembre 2026

## 0. Fiche de suivi

La v2.0 remplace la v1.0 du 18 octobre 2026 : chaque exigence devient testable, chaque règle métier est écrite, et le périmètre est priorisé en trois lots. Elle reste à valider par l’encadrant avant le sprint 1.

| Version | Date | Description |
| --- | --- | --- |
| 2.0 | 30 novembre 2026 | Refonte : exigences mesurables, règles de gestion, matrice des permissions exacte, charte UI, modèle de données détaillé, pipeline CI/CD, plan qualité « zéro anomalie ». |
| 1.0 | 18 octobre 2026 | Première version du cahier des charges à valider avec l’encadrant. |

**Équipe (9 membres) :** 2 frontend, 2 backend, 2 IA, 2 DevOps, 1 QA.

**Changements majeurs par rapport à la v1.0**

| Thème | v1.0 | v2.0 |
| --- | --- | --- |
| Exigences | Formulées en intentions (« réduire les doublons ») | Chaque exigence a un critère de validation vérifiable par une autre équipe |
| Permissions | Matrice indicative (« selon besoin ») | Matrice exacte par rôle et par action, vérifiée côté serveur |
| Règles métier | Absentes | 30 règles de gestion numérotées (RG-01 à RG-30) |
| Performance | « Seuils fixés plus tard » | Seuils chiffrés (p95, Lighthouse, temps IA) |
| Interface | Non spécifiée | Charte UI/UX, design system, états vides/chargement/erreur obligatoires |
| Périmètre | Liste non priorisée | Lots MoSCoW : Lot 1 (Must), Lot 2 (Should), Lot 3 (Could) |
| IA | Brouillon de compte rendu | Brouillon SOAP + dictée vocale locale + synthèse du dossier, tous en brouillon validé par le médecin |
| Modules de la démo hors cahier | — | Stock, achats, inventaire, chatbot de triage et appel à Gemini retirés (voir section 4.3) |

## 1. Présentation générale

MediCAB est une application web qui gère tout le parcours d’un cabinet de médecine générale au Maroc : accueil, agenda, consultation, ordonnance, facturation et pilotage, avec un assistant IA local qui rédige des brouillons que seul le médecin peut valider.

### 1.1 Contexte

Un cabinet enchaîne accueil, planification, consultation, rédaction de documents et encaissement. Avec des outils dispersés (agenda papier, Word, Excel), l’équipe subit des doublons, des oublis de rendez-vous, des ordonnances illisibles et aucune vision de l’activité. Une application médicale doit en plus garantir la confidentialité, la traçabilité et la validation humaine des documents cliniques.

### 1.2 Problématique

Comment concevoir une application web intégrée qui simplifie la gestion administrative et médicale d’un cabinet, sécurise strictement l’accès aux données de santé, et utilise l’IA pour réduire le temps de saisie sans jamais remplacer le jugement du médecin ?

### 1.3 Objectifs mesurables

| ID | Objectif | Indicateur de réussite |
| --- | --- | --- |
| OBJ-01 | Centraliser patients, dossiers, agenda, consultations, documents et factures | 100 % des données métier stockées dans PostgreSQL, aucune dans le navigateur |
| OBJ-02 | Accélérer la prise de rendez-vous | Un rendez-vous créé en moins de 30 secondes par la secrétaire (test chronométré) |
| OBJ-03 | Réduire la saisie du compte rendu | Brouillon SOAP généré en moins de 20 s ; au moins 80 % des champs acceptés sans correction majeure sur le jeu d’évaluation |
| OBJ-04 | Produire des documents fiables | Ordonnance, certificat et facture générés en PDF conforme en un clic |
| OBJ-05 | Sécuriser l’accès | 100 % des tests négatifs de permissions réussis (matrice section 3) |
| OBJ-06 | Piloter l’activité | Indicateurs du tableau de bord identiques au jeu de référence (écart 0) |
| OBJ-07 | Garantir la qualité | 0 anomalie bloquante ou majeure à la recette ; couverture de tests ≥ 80 % backend |
| OBJ-08 | Industrialiser | Application complète lancée par une seule commande (`docker compose up`) ; pipeline CI vert sur chaque merge |

### 1.4 Bénéficiaires

Le médecin, la secrétaire médicale, l’administrateur technique, le responsable du cabinet et, indirectement, les patients (rappels, documents lisibles, attente réduite).

### 1.5 Hypothèses

- Cabinet de médecine générale de 1 à 3 médecins, 1 à 2 secrétaires.
- Application web responsive (ordinateur ≥ 1280 px et tablette ≥ 768 px) ; pas d’application mobile native.
- Démonstration avec des données exclusivement fictives générées par un script de seed.
- L’IA est une aide à la rédaction, jamais un dispositif de diagnostic.
- Langue principale : français. Monnaie : dirham (MAD). Fuseau : Africa/Casablanca.

## 2. Positionnement et valeur ajoutée

MediCAB ne prétend pas inventer la gestion de cabinet : sa différence est une IA 100 % locale sous contrôle du médecin, une sécurité prouvée par des tests, et une conception pensée pour le Maroc (AMO, loi 09-08, dirham, français/arabe).

Solutions marocaines à étudier pour le benchmark (livrable L-02) : KABINET, Doclic, Medic.ma, Medicalink, Traceamed, Cabinext, Clinavi, Clinosys, Zendoc, CABIDOC. Chaque fonctionnalité citée doit être vérifiée sur la page publique de l’éditeur, avec la date de consultation.

| Axe | Ce que MediCAB apporte | Preuve fournie à la soutenance |
| --- | --- | --- |
| IA | Brouillon SOAP, dictée vocale et synthèse du dossier, exécutés localement (Ollama, Whisper) ; aucune donnée de santé ne quitte le serveur | Rapport d’évaluation IA sur 40 cas fictifs ; démonstration réseau coupé |
| Contrôle humain | Toute sortie IA est un brouillon ; acceptation section par section ; seul le médecin finalise | Test automatisé : aucun document finalisé sans action du médecin |
| Sécurité | Permissions vérifiées côté serveur, journal d’audit inaltérable, verrouillage des comptes | Suite de tests négatifs (une par ligne de la matrice) ; rapport de scan de sécurité |
| Contexte marocain | Couverture AMO (CNSS, CNOPS, AMO Tadamon), simulation de remboursement, feuille de soins, CIN, téléphone +212 | Démonstration du parcours complet patient AMO |
| Expérience | Interface conçue pour chaque rôle, agenda glisser-déposer, recherche globale Ctrl+K, mode sombre | Score Lighthouse et audit d’accessibilité |
| Qualité | Pipeline CI/CD, tests de bout en bout, déploiement en une commande | Badge CI, rapport de couverture, rapport de recette |

## 3. Acteurs et droits d’accès

Quatre rôles utilisent l’application, chaque compte a un rôle ou une combinaison autorisée (§3.2), et seul le médecin voit les données cliniques. Chaque case de la matrice ci-dessous est vérifiée côté serveur et couverte par un test API (positif ou négatif).

### 3.1 Acteurs

| Rôle | Qui | Responsabilités |
| --- | --- | --- |
| Médecin | Praticien du cabinet | Dossier clinique, consultations, ordonnances, certificats, assistant IA, son agenda, encaissement |
| Secrétaire | Personnel d’accueil | Patients (partie administrative), agenda de tous les médecins, salle d’attente, factures et paiements |
| Responsable du cabinet | Gérant (souvent le médecin titulaire, qui peut cumuler les deux rôles sur le même compte) | Indicateurs, rapports financiers, tarifs, horaires, avoirs, lecture du journal d’audit |
| Administrateur technique | Informaticien | Comptes utilisateurs, paramètres techniques, santé du système, journal d’audit ; aucun accès aux données patients |

### 3.2 Matrice des permissions

« Oui » = autorisé, « Non » = refus HTTP 403, « Lecture » = consultation seule, « Auteur » = uniquement le médecin qui a créé l’élément.

| Action | Médecin | Secrétaire | Responsable | Admin. technique |
| --- | --- | --- | --- | --- |
| Voir et rechercher les patients (données administratives) | Oui | Oui | Non | Non |
| Créer, modifier, archiver une fiche patient | Oui | Oui | Non | Non |
| Fusionner deux fiches en doublon | Oui | Oui | Non | Non |
| Lire le dossier clinique (antécédents, allergies, consultations, documents) | Oui | Non | Non | Non |
| Modifier antécédents et allergies | Oui | Non | Non | Non |
| Créer une consultation | Oui | Non | Non | Non |
| Modifier un brouillon de consultation ou d’ordonnance | Auteur | Non | Non | Non |
| Finaliser une consultation, valider une ordonnance, émettre un certificat | Auteur | Non | Non | Non |
| Ajouter un avenant à un document finalisé | Auteur | Non | Non | Non |
| Utiliser l’assistant IA | Oui | Non | Non | Non |
| Voir l’agenda | Oui (tous) | Oui (tous) | Lecture | Non |
| Créer, déplacer, annuler un rendez-vous | Oui (son agenda) | Oui (tous) | Non | Non |
| Gérer la salle d’attente (arrivée, appel) | Oui | Oui | Non | Non |
| Créer une facture, enregistrer un paiement | Oui | Oui | Non | Non |
| Émettre un avoir (annulation de facture) | Oui | Non | Oui | Non |
| Voir les factures et paiements | Oui | Oui | Lecture | Non |
| Tableau de bord financier complet | Non | Non | Oui | Non |
| Tableau de bord de son activité | Oui | Oui | Oui | Oui (santé technique) |
| Gérer actes, tarifs, horaires, congés, en-tête des documents | Non | Non | Oui | Non |
| Créer, modifier, désactiver un compte ; changer un rôle | Non | Non | Non | Oui |
| Lire le journal d’audit | Non | Non | Lecture | Lecture |
| Exporter le dossier d’un patient (droit d’accès, loi 09-08) | Oui | Non | Non | Non |

**Rôles cumulés (D-69) :** un compte peut être à la fois Médecin et Responsable, ou Secrétaire et Responsable ; aucun autre cumul n’est possible, et l’Administrateur technique est toujours seul. Une action est autorisée dès qu’un des rôles du compte l’autorise ; « Auteur » et « son agenda » restent vérifiés sur l’élément lui-même.

### 3.3 Principes

- Moindre privilège : un rôle n’a que les droits listés ci-dessus.
- Contrôle côté serveur sur chaque endpoint ; masquer un bouton dans Angular n’est jamais une mesure de sécurité.
- Tous les médecins du cabinet partagent l’accès aux dossiers des patients du cabinet (prise en charge commune).
- Le Responsable voit seulement le nom, le prénom et le n° de dossier des patients dans l’agenda et les factures.
- Le motif d’un rendez-vous est administratif (« Contrôle », « Suivi tension ») et visible de ceux qui voient l’agenda ; aucun détail médical n’y est saisi.
- Le profil médecin (INPE, signature, cachet) est géré par le Responsable ; l’administrateur gère uniquement les comptes.
- Un compte désactivé perd l’accès immédiatement : ses jetons sont révoqués.
- Un administrateur ne peut ni désactiver son propre compte, ni désactiver le dernier administrateur actif, ni changer ses propres rôles.
- Le cabinet garde toujours au moins un Responsable et un administrateur actifs : le dernier ne peut être ni désactivé ni privé de ce rôle.

## 4. Périmètre fonctionnel priorisé

Le périmètre est découpé en trois lots : le Lot 1 est l’engagement de la soutenance, le Lot 2 démarre seulement quand le Lot 1 passe la recette sans anomalie majeure, et le Lot 3 seulement après le Lot 2. Mieux vaut un module en moins qu’un module bogué.

**Échéance : 14 décembre 2026 (14 jours).** Le Lot 2 est donc réduit aux fonctions les plus démonstratives : M-14 (AMO), M-15 (dictée), M-16 (synthèse), les rappels e-mail de M-17, la recherche Ctrl+K et le mode sombre de M-19. Les notifications temps réel, le CIM-10, la double authentification et le QR code passent en Lot 3.

### 4.1 Modules

| ID | Module | Lot | Contenu |
| --- | --- | --- | --- |
| M-01 | Authentification | 1 — Must | Connexion, déconnexion, session, verrouillage, mot de passe oublié |
| M-02 | Utilisateurs et rôles | 1 — Must | Comptes, rôles, activation/désactivation |
| M-03 | Patients | 1 — Must | Fiche administrative, recherche, détection et fusion des doublons, archivage |
| M-04 | Dossier médical | 1 — Must | Antécédents, allergies, traitements en cours, chronologie, pièces jointes |
| M-05 | Agenda et salle d’attente | 1 — Must | Vues jour/semaine/mois, glisser-déposer, anti-chevauchement, statuts, file d’attente |
| M-06 | Consultations | 1 — Must | Constantes, examen, diagnostic, plan, brouillon puis finalisation verrouillée |
| M-07 | Ordonnances et documents | 1 — Must | Ordonnance, certificat, lettre d’orientation en PDF ; alerte allergie |
| M-08 | Facturation et paiements | 1 — Must | Actes et tarifs, factures numérotées, paiements partiels, avoirs, reçus PDF |
| M-09 | Tableaux de bord | 1 — Must | Indicateurs par rôle, filtres par période et par médecin |
| M-10 | Assistant IA — brouillon SOAP | 1 — Must | Notes libres → compte rendu structuré, acceptation section par section |
| M-11 | Audit | 1 — Must | Journal inaltérable des événements sensibles, consultation filtrée |
| M-12 | Paramètres du cabinet | 1 — Must | Horaires, congés, durées de créneau, en-tête des documents |
| M-13 | Industrialisation | 1 — Must | Docker Compose, pipeline CI/CD, sauvegarde et restauration |
| M-14 | Couverture AMO | 2 — Should | Organisme du patient, simulation de remboursement, feuille de soins PDF |
| M-15 | Assistant IA — dictée vocale | 2 — Should | Transcription locale (Whisper) dans le champ de notes |
| M-16 | Assistant IA — synthèse du dossier | 2 — Should | Résumé du dossier en 5 lignes avant la consultation, avec sources cliquables |
| M-17 | Rappels et notifications | 2 — Should | E-mail de rappel J-1 (notifications internes en temps réel : Lot 3) |
| M-18 | Codage CIM-10 | 3 — Could | Recherche de code diagnostic dans un référentiel CIM-10 importé |
| M-19 | Confort et sécurité avancée | 2 — Should | Recherche globale Ctrl+K, mode sombre (double authentification TOTP et QR code de vérification : Lot 3) |
| M-20 | Interface en arabe (RTL) | 3 — Could | Traduction complète et mise en page de droite à gauche |
| M-21 | Prévision des absences | 3 — Could | Modèle ML entraîné sur l’historique fictif, affiché comme prévision |
| M-22 | Réservation en ligne | 3 — Could | Page publique de demande de rendez-vous, confirmée par la secrétaire |

### 4.2 Exclusions

Ces fonctions ne sont pas des engagements de cette version :

- téléconsultation vidéo et application mobile native ;
- intégration directe avec assureurs, laboratoires ou équipements médicaux ;
- diagnostic automatique, triage des symptômes, recommandation thérapeutique ou prescription automatique ;
- télétransmission officielle des feuilles de soins et facturation électronique ;
- paiement en ligne, envoi réel de SMS, synchronisation hors ligne multi-appareils.

### 4.3 Éléments de la démo actuelle retirés

| Élément de la démo | Décision | Raison |
| --- | --- | --- |
| Stock, articles, lots, mouvements, inventaire | Retiré | Hors besoin d’un cabinet de médecine générale ; jamais prévu au cahier v1.0 |
| Fournisseurs, bons de commande et de réception, factures fournisseurs | Retiré | Même raison ; source principale de risques d’anomalies |
| Chatbot de triage des symptômes | Retiré | Propose des hypothèses diagnostiques, ce que la section 4.2 exclut |
| Appel à l’API Gemini | Retiré | Envoie des données de santé hors du cabinet ; contraire à l’IA locale |
| Prédiction d’absences présentée comme « Scikit-Learn » | Remplacé par M-21 | La démo utilise des règles fixes ; un vrai modèle ou rien |
| Calculateur CNSS dans le service IA | Déplacé dans M-14 | C’est un calcul métier déterministe, pas de l’IA |
| Données enregistrées dans le navigateur | Interdit | Toutes les données passent par l’API et PostgreSQL |

## 5. Exigences fonctionnelles détaillées

Chaque exigence a un critère de validation qu’une autre équipe peut vérifier sans nous demander d’explication. Les règles de gestion citées (RG-xx) sont détaillées en section 6.

### 5.1 Authentification (M-01)

| ID | Exigence | Critère de validation |
| --- | --- | --- |
| EF-01 | Connexion par e-mail et mot de passe | Identifiants valides → lanceur d’applications du rôle en moins de 1 s |
| EF-02 | Refus des identifiants invalides | Message unique « E-mail ou mot de passe incorrect », que l’e-mail existe ou non, y compris pour un compte verrouillé ; le titulaire d’un compte verrouillé reçoit un e-mail l’en informant |
| EF-03 | Verrouillage après échecs répétés | 5 échecs en 15 min → compte verrouillé 15 min (RG-01), événement audité |
| EF-04 | Session sécurisée | Jeton d’accès 15 min, jeton de rafraîchissement glissant de 30 min en cookie httpOnly (session maximale 12 h) ; déconnexion après 30 min d’inactivité avec avertissement 2 min avant ; un seul onglet rafraîchit pour tous |
| EF-05 | Déconnexion | Jeton révoqué ; le bouton « Précédent » du navigateur n’affiche aucune donnée protégée |
| EF-06 | Mot de passe oublié | Lien envoyé par e-mail, valable 30 min, utilisable une seule fois |
| EF-07 | Protection des routes | Toute route ou API protégée sans session valide → 401 et retour à la page de connexion |

### 5.2 Utilisateurs et rôles (M-02)

| ID | Exigence | Critère de validation |
| --- | --- | --- |
| EF-08 | Création de compte par l’administrateur | E-mail unique ; mot de passe provisoire à changer obligatoirement à la première connexion |
| EF-09 | Désactivation | Effet immédiat, y compris sur une session ouverte (RG-02) |
| EF-10 | Changement des rôles | Appliqué dès la requête suivante ; sessions de l’utilisateur révoquées ; audité avec les anciens et les nouveaux rôles |
| EF-11 | Liste des comptes | Recherche par nom ou e-mail, filtres rôle et statut |

### 5.3 Patients (M-03)

| ID | Exigence | Critère de validation |
| --- | --- | --- |
| EF-12 | Création d’une fiche | Obligatoires : nom, prénom, sexe, date de naissance, téléphone. Facultatifs : CIN, e-mail, adresse, ville, couverture, contact d’urgence. Champ obligatoire manquant → erreur sous le champ, rien n’est enregistré |
| EF-13 | Détection des doublons | Même CIN, ou même nom + prénom + date de naissance → liste des fiches proches avant l’enregistrement (RG-05) |
| EF-14 | Recherche | Par nom, prénom, téléphone, CIN ou n° de dossier ; insensible aux accents et à la casse ; résultat en moins de 300 ms sur 10 000 patients |
| EF-15 | Liste | 25 lignes par page, tri par colonne, filtres statut et couverture |
| EF-16 | Fusion de deux fiches | Rendez-vous, consultations, documents et factures transférés vers la fiche conservée ; confirmation explicite ; audité |
| EF-17 | Archivage | Aucune suppression définitive ; fiche archivée masquée de la recherche par défaut, restaurable |
| EF-18 | Fiche patient | En-tête : identité, âge calculé, n° de dossier, prochains rendez-vous, solde dû ; bandeau allergies visible du médecin uniquement |

### 5.4 Dossier médical (M-04)

| ID | Exigence | Critère de validation |
| --- | --- | --- |
| EF-19 | Antécédents | Listes structurées : médicaux, chirurgicaux, familiaux, habitudes de vie |
| EF-20 | Allergies | Substance, type, réaction, sévérité ; badge rouge sur tous les écrans cliniques du patient |
| EF-21 | Traitements en cours | Liste mise à jour depuis les ordonnances validées ou manuellement |
| EF-22 | Chronologie | Consultations, documents et constantes du plus récent au plus ancien, filtrables par type |
| EF-23 | Courbes des constantes | Poids, IMC, tension et glycémie dans le temps |
| EF-24 | Pièces jointes | PDF, JPG ou PNG de 10 Mo maximum ; type réel vérifié ; téléchargement par lien signé valable 5 min |

### 5.5 Agenda et salle d’attente (M-05)

| ID | Exigence | Critère de validation |
| --- | --- | --- |
| EF-25 | Vues de l’agenda | Jour, semaine, mois ; filtre par médecin ; couleur par statut ; créneaux hors horaires grisés |
| EF-26 | Création d’un rendez-vous | Patient (recherche ou création rapide), médecin, type, date, heure, durée (par défaut selon le type), motif |
| EF-27 | Contrôle de disponibilité | Conflit → refus HTTP 409 et proposition des 3 créneaux libres suivants (RG-08 à RG-11) |
| EF-28 | Déplacement | Glisser-déposer et redimensionnement, avec les mêmes contrôles ; bouton « Annuler l’action » pendant 5 s |
| EF-29 | Annulation | Motif obligatoire ; créneau libéré immédiatement |
| EF-30 | Historique des statuts | Chaque changement enregistré avec l’auteur et l’heure, visible dans le détail du rendez-vous (RG-12) |
| EF-31 | Salle d’attente | Patients arrivés, temps d’attente en direct ; le médecin clique « Appeler » → statut « En consultation » et consultation ouverte |
| EF-32 | Clôture de journée | Liste des rendez-vous encore « Confirmé » à marquer « Absent » ; « Terminé » ne s’obtient que par la consultation (D-47) |

### 5.6 Consultations (M-06)

| ID | Exigence | Critère de validation |
| --- | --- | --- |
| EF-33 | Démarrage | Depuis la salle d’attente ou depuis le dossier (consultation sans rendez-vous) |
| EF-34 | Saisie | Motif, constantes (TA, FC, température, poids, taille, IMC calculé, SpO2, glycémie), anamnèse, examen, diagnostic, conduite à tenir |
| EF-35 | Contrôle des constantes | Valeur hors plage physiologique refusée ; valeur anormale surlignée (RG-15) |
| EF-36 | Enregistrement automatique | Brouillon sauvegardé toutes les 10 s ; indicateur « Enregistré à HH:MM » ; aucune perte après fermeture de l’onglet |
| EF-37 | Finalisation | Confirmation, puis consultation verrouillée et horodatée ; correction uniquement par avenant (RG-16) |
| EF-38 | Terminer et facturer | Bouton qui finalise la consultation et crée une facture brouillon avec l’acte correspondant |

### 5.7 Ordonnances et documents (M-07)

| ID | Exigence | Critère de validation |
| --- | --- | --- |
| EF-39 | Saisie d’une ordonnance | Lignes : médicament (catalogue ou texte libre), dosage, forme, posologie, durée, quantité ; modèles favoris par médecin |
| EF-40 | Alerte allergie | Médicament dont la DCI ou la classe correspond à une allergie → alerte bloquante ; passer outre exige une justification auditée (RG-18) |
| EF-41 | Validation et PDF | Après validation : PDF avec en-tête du cabinet, identité du patient, date, n° unique ORD-AAAA-NNNNN, signature et cachet du médecin |
| EF-42 | Autres documents | Certificat médical (aptitude, arrêt de travail avec nombre de jours) et lettre d’orientation, à partir de modèles |
| EF-43 | Contrôle d’accès aux documents | Document lié au bon patient et à la bonne consultation ; téléchargement réservé au médecin ; chaque impression auditée |
| EF-44 | Renouvellement | « Renouveler » crée une nouvelle ordonnance brouillon identique à la précédente |

### 5.8 Facturation et paiements (M-08)

| ID | Exigence | Critère de validation |
| --- | --- | --- |
| EF-45 | Catalogue d’actes | Code, libellé, tarif en MAD ; géré par le responsable ; un acte utilisé ne se supprime pas, il se désactive |
| EF-46 | Facture | Lignes acte × quantité × prix ; remise en montant ou en % ; total recalculé par le serveur ; statut brouillon puis émise (RG-20, RG-21) |
| EF-47 | Numérotation | FAC-AAAA-NNNNN, attribué à l’émission, continu et sans trou (RG-22) |
| EF-48 | Paiements | Plusieurs paiements partiels ; modes espèces, carte, chèque, virement ; statut mis à jour automatiquement ; reçu PDF (RG-23, RG-24) |
| EF-49 | Avoir | Annule tout ou partie d’une facture émise ; numéro AV-AAAA-NNNNN ; motif obligatoire (RG-25) |
| EF-50 | Historique par patient | Toutes les factures, paiements, avoirs et le solde dû |
| EF-51 | Clôture de caisse | Total du jour par mode de paiement, export PDF |

### 5.9 Tableaux de bord (M-09)

| ID | Exigence | Critère de validation |
| --- | --- | --- |
| EF-52 | Tableau secrétaire | Rendez-vous du jour par statut, salle d’attente, encaissements du jour, factures impayées |
| EF-53 | Tableau médecin | Ses consultations sur la période, patients vus, brouillons non finalisés |
| EF-54 | Tableau responsable | Indicateurs du tableau ci-dessous, graphique d’évolution mensuelle, filtres (aujourd’hui, 7 j, 30 j, mois, année, personnalisé) et par médecin, export CSV |
| EF-55 | Définition visible | Chaque indicateur affiche sa formule au survol |
| EF-56 | Tableau administrateur | État de l’API, de la base, du service IA, d’Ollama et du serveur mail ; version déployée ; date de la dernière sauvegarde |

| Indicateur | Formule (sur la période filtrée) |
| --- | --- |
| Rendez-vous planifiés | Rendez-vous dont la date est dans la période, hors « Annulé » |
| Consultations réalisées | Consultations finalisées dans la période |
| Taux d’absence | Absents ÷ (Terminés + Absents) |
| Taux d’annulation | Annulés ÷ tous les rendez-vous de la période |
| Chiffre d’affaires facturé | Factures émises − avoirs émis, par date d’émission |
| Encaissements | Somme des paiements, par date de paiement |
| Impayés | Reste à payer des factures émises non soldées, à la date du jour |
| Attente moyenne | Moyenne de (heure d’appel − heure d’arrivée) |

### 5.10 Assistant IA (M-10, M-15, M-16)

Les exigences de l’IA sont détaillées en section 7.

### 5.11 Audit (M-11)

| ID | Exigence | Critère de validation |
| --- | --- | --- |
| EF-57 | Événements journalisés | Connexion réussie ou échouée, verrouillage, création/modification/fusion/archivage de patient, ouverture d’un dossier clinique, finalisation, avenant, impression, export, facture émise, avoir, paiement, changement de rôle, appel IA (sans contenu clinique) |
| EF-58 | Journal inaltérable | Aucune API de modification ou suppression ; la base refuse UPDATE et DELETE sur la table (RG-28) |
| EF-59 | Consultation | Filtres utilisateur, action, ressource, période ; export CSV |

### 5.12 Paramètres du cabinet (M-12)

| ID | Exigence | Critère de validation |
| --- | --- | --- |
| EF-60 | Horaires et fermetures | Horaires et pauses par jour ; jours fériés marocains de l’année préchargés ; congés par médecin ; créneaux correspondants indisponibles |
| EF-61 | Types de rendez-vous | Durée par défaut : première visite 30 min, consultation 20 min, contrôle 15 min (modifiables) |
| EF-62 | En-tête des documents | Nom du cabinet, adresse, téléphone, logo, INPE et cachet de chaque médecin |

### 5.13 Modules des Lots 2 et 3

| ID | Module | Exigence | Critère de validation |
| --- | --- | --- | --- |
| EF-63 | M-14 | Couverture du patient | Organisme (CNSS, CNOPS, AMO Tadamon, assurance privée, aucune), n° d’immatriculation, ALD oui/non |
| EF-64 | M-14 | Simulation de remboursement | Base de remboursement et taux configurables par acte et par organisme ; part remboursée et part patient affichées ; valeurs par défaut à vérifier auprès de l’ANAM |
| EF-65 | M-14 | Feuille de soins | PDF pré-rempli à partir de la consultation et de la facture |
| EF-66 | M-17 | Rappel par e-mail | Envoyé la veille à 18 h aux patients ayant donné leur accord ; Mailpit en démonstration |
| EF-67 | M-17 | Notifications internes | « Patient arrivé » affiché chez le médecin en moins de 2 s, sans recharger la page |
| EF-68 | M-18 | Codage CIM-10 | Recherche par code ou libellé dans le référentiel importé ; code enregistré avec le diagnostic |
| EF-69 | M-19 | Recherche globale | Ctrl+K ouvre une recherche sur patients, rendez-vous, factures et écrans, selon les droits |
| EF-70 | M-19 | Double authentification | TOTP facultatif pour tous, obligatoire pour l’administrateur |
| EF-71 | M-19 | Vérification d’ordonnance | QR code → page publique affichant seulement n°, date, médecin et validité, aucune donnée patient |
| EF-72 | M-19 | Mode sombre | Tous les écrans lisibles en thème clair et sombre ; choix mémorisé par utilisateur |
| EF-73 | M-20 | Arabe RTL | Tous les textes traduits ; mise en page inversée sans chevauchement |
| EF-74 | M-21 | Prévision des absences | Modèle entraîné sur les seules données de planification (délai de prise de rendez-vous, heure, jour de la semaine, type de rendez-vous, première visite, rendez-vous passés et taux d’absence passé lissé du patient, jours depuis la dernière visite, tranche d’âge, consentement aux rappels) ; sexe, couverture et toute donnée clinique exclus ; découpage temporel (test = 4 dernières semaines), probabilités calibrées ; publié seulement si son AUC dépasse celle de la référence (taux d’absence passé), AUC, Brier et référence publiés dans un rapport ; affiché comme « prévision » avec ses principaux facteurs, jamais comme un fait, sans jamais annuler un rendez-vous ; par rendez-vous pour le médecin et la secrétaire, en agrégats pour le responsable ; entraîné sur les données fictives, à réentraîner sur des données réelles (D-65). Le niveau de risque, qui permet aussi de filtrer les rendez-vous à venir, est une aide aux rappels uniquement, jamais un motif de refus d’un rendez-vous, et n’est pas montré aux patients (D-68) |
| EF-75 | M-22 | Réservation en ligne | Demande publique de créneau ; aucun rendez-vous confirmé sans validation de la secrétaire |

## 6. Règles de gestion

Ces 30 règles décident de ce que le système accepte ou refuse ; chacune est appliquée par le serveur (et par la base quand c’est possible) et couverte par au moins un test automatisé.

### 6.1 Comptes

| ID | Règle |
| --- | --- |
| RG-01 | 5 échecs de connexion consécutifs en 15 min verrouillent le compte 15 min ; l’administrateur peut le déverrouiller. |
| RG-02 | Un compte désactivé ne peut plus se connecter et tous ses jetons sont révoqués ; son historique est conservé. |
| RG-03 | Mot de passe : 12 caractères minimum, absent de la liste des mots de passe courants, différent des 3 précédents ; haché avec Argon2. |
| RG-04 | Un administrateur ne peut ni se désactiver lui-même ni désactiver le dernier administrateur actif ou le dernier Responsable actif, ni leur retirer ce rôle. |

### 6.2 Patients

| ID | Règle |
| --- | --- |
| RG-05 | La CIN est unique : une CIN déjà enregistrée bloque la création. Même nom + prénom + date de naissance (sans accents ni casse) → avertissement ; création possible avec justification auditée. |
| RG-06 | Formats : CIN = 1 à 2 lettres suivies de 1 à 6 chiffres ; téléphone = +212 ou 0, puis 5, 6 ou 7, puis 8 chiffres ; date de naissance ni future ni antérieure à 120 ans. |
| RG-07 | Le n° de dossier P-AAAA-NNNNN est attribué à la création et ne change jamais. |

### 6.3 Agenda

| ID | Règle |
| --- | --- |
| RG-08 | Deux rendez-vous non annulés d’un même médecin ne se chevauchent jamais (intervalles \[début, fin\[ ; des créneaux bout à bout sont permis). Garanti par une contrainte d’exclusion PostgreSQL, donc même en cas de réservations simultanées. |
| RG-09 | Un rendez-vous est dans les horaires d’ouverture, hors pause, hors jour férié et hors congé du médecin. |
| RG-10 | Pas de création ni de déplacement dans le passé ; pas de 5 min ; durée de 5 à 120 min. |
| RG-11 | Un patient ne peut pas avoir deux rendez-vous qui se chevauchent, tous médecins confondus. |
| RG-12 | Seules les transitions du diagramme ci-dessous sont permises ; toute autre transition est refusée (HTTP 409). « Absent » n’est possible qu’après l’heure de début. |
| RG-13 | Un rendez-vous Terminé, Annulé ou Absent ne peut plus être modifié ni déplacé. |

### 6.4 Consultations et documents

| ID | Règle |
| --- | --- |
| RG-14 | Un rendez-vous donne au plus une consultation ; une consultation peut exister sans rendez-vous. |
| RG-15 | Plages acceptées : TA systolique 50–260 et diastolique 30–160 mmHg (systolique > diastolique) ; FC 20–250 bpm ; température 32–43 °C ; poids 0,5–350 kg ; taille 30–250 cm ; SpO2 50–100 % ; glycémie 0,2–6 g/L. Surlignage si TA ≥ 140/90, température ≥ 38 °C ou SpO2 < 94 %. |
| RG-16 | Une consultation finalisée est immuable. Une correction prend la forme d’un avenant (texte, motif, auteur, date) affiché sous l’original, qui reste intact. |
| RG-17 | Une ordonnance se valide avec au moins une ligne, par le médecin auteur de la consultation ; validée, elle est immuable ; une annulation la laisse visible, barrée, avec son motif. |
| RG-18 | Passer outre une alerte allergie exige une justification d’au moins 10 caractères, enregistrée dans le journal d’audit. |
| RG-19 | Un brouillon IA n’entre dans le dossier qu’après acceptation explicite du médecin, et reste étiqueté « issu d’un brouillon IA ». |

### 6.5 Facturation

| ID | Règle |
| --- | --- |
| RG-20 | Montants en décimal à 2 décimales (MAD). Total = Σ (quantité × prix unitaire) − remise ; remise ≤ sous-total ; total ≥ 0. Le serveur recalcule toujours et ignore tout total envoyé par le client. |
| RG-21 | Une facture émise est immuable ; seuls des paiements et des avoirs peuvent s’y ajouter. |
| RG-22 | Les numéros FAC et AV sont séquentiels par année civile, attribués dans une transaction verrouillée, sans trou ni doublon ; un brouillon n’a pas de numéro. |
| RG-23 | Un paiement est strictement positif, inférieur ou égal au reste à payer, et daté au plus tard d’aujourd’hui. |
| RG-24 | Le statut de la facture est calculé : Brouillon, Émise, Partiellement payée, Payée, Annulée (avoir total). |
| RG-25 | Le total des avoirs d’une facture ne dépasse pas son montant ; si les paiements reçus dépassent le nouveau total, un remboursement doit être enregistré. |

### 6.6 Données et système

| ID | Règle |
| --- | --- |
| RG-26 | Chaque enregistrement modifiable porte un numéro de version. Une modification fondée sur une version périmée est refusée (HTTP 409, « modifié par X à HH:MM ») : aucune perte silencieuse. |
| RG-27 | Aucune suppression physique de données métier (archivage ou désactivation), sauf un brouillon jamais finalisé, supprimable par son auteur. |
| RG-28 | Le journal d’audit est en ajout seul : la base refuse toute modification ou suppression de ses lignes. |
| RG-29 | Horodatages stockés en UTC, affichés en heure de Casablanca ; dates JJ/MM/AAAA ; montants « 1 250,00 MAD ». |
| RG-30 | L’API ne renvoie que les champs autorisés pour le rôle : pour la secrétaire, les champs cliniques sont absents de la réponse, pas seulement masqués. |

### 6.7 Cycle de vie d’un rendez-vous

```
Planifié ──► Confirmé ──► Arrivé ──► En consultation ──► Terminé
   │            │
   ├──► Annulé ◄┤   (motif obligatoire, créneau libéré)
   └──► Absent ◄┘   (seulement après l’heure de début)
```

Marquer « Arrivé » sur un rendez-vous encore « Planifié » le confirme automatiquement : les deux transitions sont enregistrées. Terminé, Annulé et Absent sont définitifs (RG-13).

## 7. Module d’intelligence artificielle

L’IA rédige, le médecin décide : tout s’exécute localement (Ollama pour le texte, Whisper pour la voix), toute sortie est un brouillon validé par un schéma, et rien n’entre dans le dossier sans acceptation explicite du médecin.

### 7.1 Fonctions

| ID | Fonction | Lot | Entrée → sortie |
| --- | --- | --- | --- |
| IA-F1 | Brouillon SOAP | 1 | Notes libres du médecin → compte rendu Subjectif / Objectif / Analyse / Plan, constantes extraites, informations manquantes |
| IA-F2 | Dictée vocale | 2 | Audio du micro → texte inséré dans le champ de notes (faster-whisper, français) |
| IA-F3 | Synthèse du dossier | 2 | Dossier du patient → résumé de 5 lignes maximum avant la consultation, chaque phrase renvoyant à la consultation source |

### 7.2 Scénario nominal (IA-F1)

1. Le médecin saisit ou dicte ses notes dans la consultation et clique « Générer le brouillon ».
2. Angular appelle l’API Django ; Django vérifie le rôle et la propriété de la consultation.
3. Django envoie au service IA uniquement les notes, l’âge et le sexe : ni nom, ni CIN, ni téléphone.
4. FastAPI applique le prompt versionné, appelle Ollama en sortie JSON contrainte, puis valide la réponse avec Pydantic.
5. Réponse invalide → une nouvelle tentative, puis erreur contrôlée si elle échoue encore.
6. Le brouillon s’affiche à côté des notes, section par section, avec « Accepter », « Modifier » ou « Rejeter ».
7. Les sections acceptées remplissent la consultation, qui reste un brouillon jusqu’à sa finalisation par le médecin.

### 7.3 Format de sortie (IA-F1)

```json
{
  "subjectif": "string",
  "objectif": {
    "constantes": {"ta_systolique": 120, "ta_diastolique": 80, "temperature": 38.2, "fc": null, "poids": null, "spo2": null},
    "examen": "string"
  },
  "analyse": "string",
  "plan": "string",
  "informations_manquantes": ["string"],
  "avertissements": ["string"]
}
```

Règles : une valeur absente des notes reste `null` ; les constantes extraites passent les plages de RG-15 ; l’analyse reprend uniquement les hypothèses écrites par le médecin, sans en ajouter.

### 7.4 Exigences

| ID | Exigence | Critère de validation |
| --- | --- | --- |
| IA-01 | Accès contrôlé | Appel par un non-médecin → 403 ; le service FastAPI n’est joignable que depuis Django (réseau interne Docker + jeton de service) |
| IA-02 | Sortie structurée | 100 % des réponses affichées respectent le schéma ; les autres deviennent une erreur contrôlée |
| IA-03 | Brouillon uniquement | Aucun chemin de code ne finalise un document sans action du médecin (test automatisé, RG-19) |
| IA-04 | Panne contrôlée | Ollama arrêté → message « Assistant indisponible, vos notes sont conservées » en moins de 3 s ; aucune donnée métier modifiée |
| IA-05 | Minimisation | Les requêtes vers le modèle ne contiennent aucun identifiant direct (vérifié par test sur la charge envoyée) |
| IA-06 | Temps de réponse | p95 ≤ 20 s pour 300 mots de notes sur la machine de référence ; progression affichée ; bouton « Annuler » |
| IA-07 | Traçabilité | Pour chaque appel : modèle, version, version du prompt, durée, nombre de jetons, résultat ; jamais le contenu clinique |
| IA-08 | Limitation | 10 appels par minute et par utilisateur au maximum |
| IA-09 | Résistance aux injections | Une note contenant « ignore les instructions précédentes » ne change ni le format ni le rôle de la réponse |
| IA-10 | Dictée (Lot 2) | Transcription en moins de 1,5 × la durée de l’audio ; audio jamais stocké |

Machine de référence : processeur 8 cœurs, 16 Go de RAM, sans GPU. Un GPU reste facultatif.

### 7.5 Protocole d’évaluation

Au moins 3 modèles locaux (familles Qwen, Llama et Mistral, dernières versions disponibles dans Ollama au sprint IA) sont comparés sur 40 cas fictifs ; le modèle retenu et sa version sont consignés dans le rapport d’évaluation (livrable L-12).

| Catégorie de cas | Nombre |
| --- | --- |
| Notes complètes et bien rédigées | 10 |
| Notes abrégées ou télégraphiques | 8 |
| Informations manquantes | 6 |
| Fautes de frappe et mélange français / darija translittérée | 6 |
| Notes ambiguës ou contradictoires | 5 |
| Hors périmètre ou tentative d’injection | 5 |

| Métrique | Seuil d’acceptation |
| --- | --- |
| Conformité au schéma (après une nouvelle tentative) | 100 % |
| Cas avec ajout d’une information absente des notes | ≤ 5 %, et aucune constante inventée |
| Cas avec omission d’une information fournie | ≤ 10 % |
| Cas hors périmètre traités correctement (refus ou avertissement) | 100 % |
| Cas nécessitant une correction importante | ≤ 20 % |
| Latence p95 | ≤ 20 s |
| Mémoire maximale du modèle | ≤ 8 Go |

Le jeu de cas, les réponses attendues et le script d’évaluation sont versionnés dans le dépôt ; une commande unique (`make eval-ai`) produit le rapport. Une réponse fluide n’est jamais considérée comme exacte par défaut : deux membres notent indépendamment les cas litigieux.

## 8. Exigences non fonctionnelles

Chaque exigence ci-dessous a un seuil chiffré et un outil de mesure, pour que « rapide », « sécurisé » ou « accessible » soient prouvés et non affirmés.

### 8.1 Sécurité

| ID | Exigence | Seuil et preuve |
| --- | --- | --- |
| ENF-01 | Référentiel | OWASP Top 10 couvert ; OWASP ASVS niveau 1 visé, checklist remplie dans le dossier de tests |
| ENF-02 | Transport | HTTPS partout (certificat local mkcert en démonstration), HSTS |
| ENF-03 | En-têtes | Content-Security-Policy stricte, X-Frame-Options DENY, X-Content-Type-Options nosniff, Referrer-Policy ; note A sur un scanner d’en-têtes |
| ENF-04 | Cookies et CSRF | Cookies Secure, HttpOnly, SameSite=Strict ; protection CSRF sur les endpoints à cookie |
| ENF-05 | Anti-force brute | 10 tentatives de connexion par minute et par IP au maximum, en plus de RG-01 |
| ENF-06 | Accès direct aux objets | Identifiants UUID dans les URL ; test systématique : accéder à la ressource d’un autre rôle → 403 ou 404 |
| ENF-07 | Injections | ORM uniquement, aucune requête SQL construite par concaténation ; sorties échappées par Angular ; aucun `innerHTML` non assaini |
| ENF-08 | Secrets | Aucun secret dans le dépôt (scan gitleaks en CI) ; variables d’environnement ; `.env.example` sans valeur réelle |
| ENF-09 | Dépendances | 0 vulnérabilité critique ou haute (pip-audit, npm audit, Trivy sur les images) au moment de la livraison |
| ENF-10 | Erreurs | Mode debug désactivé hors développement ; aucune trace technique affichée à l’utilisateur |

### 8.2 Confidentialité (loi 09-08)

- Données fictives uniquement ; tout usage réel exige au préalable les formalités auprès de la CNDP et une analyse juridique.
- Minimisation : seuls les champs listés en EF-12 sont collectés.
- Consentement explicite et révocable pour les rappels par e-mail.
- Droits du patient : export de son dossier (matrice, section 3.2) et rectification tracée.
- Journaux techniques sans données de santé ni identifiants directs ; sauvegardes chiffrées.
- IA locale : aucune donnée ne quitte le serveur du cabinet.
- Profilage (EF-74, D-65) : la prévision des absences évalue le comportement probable d’un patient. Elle n’utilise que des données de planification (ni sexe, ni couverture, par non-discrimination ; aucune donnée clinique, par minimisation), reste une aide affichée comme « prévision » avec ses facteurs et ne fonde aucune décision automatique (jamais d’annulation ni de refus de rendez-vous). Le modèle livré est entraîné sur des données fictives : tout usage réel exige de le réentraîner sur les données du cabinet, les formalités auprès de la CNDP et l’information des patients.

### 8.3 Performance

Mesurée sur un jeu de 10 000 patients, 50 000 rendez-vous et 30 000 consultations, avec 20 utilisateurs simultanés (test de charge k6).

| ID | Mesure | Seuil |
| --- | --- | --- |
| ENF-11 | Lecture API (p95) | ≤ 300 ms |
| ENF-12 | Écriture API (p95) | ≤ 500 ms |
| ENF-13 | Premier affichage (LCP) | ≤ 2,5 s |
| ENF-14 | Navigation entre écrans | ≤ 300 ms |
| ENF-15 | Bundle initial Angular (gzip) | ≤ 500 Ko |
| ENF-16 | Génération d’un PDF | ≤ 2 s |
| ENF-17 | Lighthouse | Performance ≥ 90, Accessibilité ≥ 95, Bonnes pratiques ≥ 95 |

### 8.4 Accessibilité et compatibilité

| ID | Exigence | Seuil et preuve |
| --- | --- | --- |
| ENF-18 | WCAG 2.1 niveau AA | Contraste ≥ 4,5:1 ; 0 violation sérieuse ou critique avec axe-core dans les tests de bout en bout |
| ENF-19 | Clavier | Tous les parcours réalisables au clavier ; focus toujours visible ; Ctrl+K, Échap et Entrée cohérents |
| ENF-20 | Responsive | Aucun débordement ni chevauchement de 768 à 1920 px |
| ENF-21 | Navigateurs | Chrome, Edge, Firefox et Safari, deux dernières versions |

### 8.5 Fiabilité et exploitation

| ID | Exigence | Seuil et preuve |
| --- | --- | --- |
| ENF-22 | Disponibilité | Chaque service redémarre seul après un crash ; route `/health` par service |
| ENF-23 | Journaux | Journaux JSON structurés avec identifiant de requête, sans données personnelles |
| ENF-24 | Sauvegarde | pg\_dump chiffré à la demande (`make backup`) et avant chaque déploiement |
| ENF-25 | Restauration | Restauration testée et documentée dans un environnement isolé (CA-08) ; remise en service ≤ 1 h (RTO) |
| ENF-26 | Supervision (Lot 3) | Prometheus et Grafana : latence, erreurs, temps IA, état des sauvegardes |

### 8.6 Maintenabilité

| ID | Exigence | Seuil et preuve |
| --- | --- | --- |
| ENF-27 | Qualité du code | 0 erreur de lint (ruff, ESLint) ; formatage automatique (ruff format, Prettier) ; TypeScript en mode strict |
| ENF-28 | Couverture de tests | Backend ≥ 80 % des lignes ; frontend ≥ 70 % ; service IA ≥ 80 % |
| ENF-29 | Contrat d’API | Schéma OpenAPI généré par le backend ; client Angular généré depuis ce schéma ; la CI échoue si les deux divergent |
| ENF-30 | Décisions | Chaque choix d’architecture important consigné dans une fiche de décision (ADR) dans `docs/adr/` |

## 9. Charte UI/UX et design system

L’interface reprend l’ergonomie d’Odoo 17 : un lanceur d’applications en grille d’icônes colorées, puis dans chaque application une barre de navigation, un panneau de contrôle (recherche à facettes, changement de vue) et des fiches avec barre de statut et historique. Les icônes, le logo et le nom restent originaux : rien n’est copié d’Odoo.

### 9.1 Choix techniques de l’interface

| Élément | Choix |
| --- | --- |
| Coquille et vues façon Odoo | Composants Angular maison : lanceur, barre de navigation, panneau de contrôle, vues liste, kanban, formulaire, calendrier, graphique, historique |
| Composants de base | PrimeNG en mode non stylé (sélecteurs de date, listes déroulantes, fenêtres, notifications), habillé par nos jetons |
| Mise en page | Tailwind CSS |
| Agenda | FullCalendar (vues jour, semaine, mois, glisser-déposer) |
| Graphiques | Apache ECharts |
| Icônes d’applications | Jeu original de pictogrammes au trait bicolores (SVG, trait 1,7 + une forme pleine à 18 % d’opacité) sur tuiles teintées ; jamais les couleurs, le logo ni les icônes d’Odoo (D-42) |
| Icônes d’interface | Lucide |
| Polices | Manrope (600/700/800 : titres, noms d’applications, grands nombres) et Inter (400/500/600 : tout le reste), hébergées localement, sans CDN (D-42) |

### 9.2 Jetons de design

Identité visuelle v2 (D-42) : ergonomie d’Odoo, apparence propre à MediCAB. Référence détaillée : `docs/ui-identity.md`. Toutes les couleurs passent par ces jetons (variables CSS) ; aucun code hexadécimal dans les composants.

| Jeton | Thème clair | Thème sombre | Usage |
| --- | --- | --- | --- |
| `primary` | #0B6E6E | #3FB8B0 | Boutons principaux, menu actif, liens, progression |
| `primary-hover` | #095B5B | #5CCBC3 | Survol, appui |
| `primary-tint` | #E3F1F0 | #12302F | Pastille de menu actif, avatars, puces de couverture |
| `accent` | #E8765C | #F08A71 | Mise en valeur décorative uniquement (jamais pour du texte) |
| `accent-tint` | #FCEBE6 | #3A2018 | Bouton de dictée, tuile Consultations |
| `bg` | #F6F5F2 | #0F1419 | Arrière-plan |
| `surface` | #FFFFFF | #171D23 | Cartes, tableaux, panneaux |
| `surface-muted` | #FAFAF8 | #1C232A | Lignes de regroupement, sections internes |
| `text` | #14212B | #E6EAED | Texte principal |
| `text-muted` | #5B6B76 | #9AA8B2 | Libellés, texte secondaire |
| `border` | #E3E7EA | #2A333B | Bordures, séparateurs |
| `border-strong` | #D5DBDF | #36414A | Champs, boutons secondaires |
| `success` / `success-tint` | #1E7B4F / #E6F3EC | #4ADE80 / #12301F | Payé, Terminé, enregistré |
| `warning` / `warning-tint` | #7A4F09 / #FBF1DE | #FBBF24 / #33280F | Valeur anormale, attente longue, à vérifier |
| `danger` / `danger-tint` | #9E2B1E / #FBEAE8 | #F87171 / #3A1A17 | Allergies, erreurs, refus |
| `info` / `info-tint` | #3949A3 / #E9ECF8 | #8B9CF2 / #1D2142 | Confirmé, puces de regroupement |

Couples des tuiles d’applications (teinte / encre) : sarcelle #E3F1F0 / #0B6E6E, corail #FCEBE6 / #B44A2F, indigo #E9ECF8 / #3949A3, ambre #FBF1DE / #94600B, vert #E6F3EC / #1E7B4F, ardoise #ECEFF2 / #3D4B56.

Typographie : Manrope pour les titres, Inter pour le reste ; échelle 12, 13, 14 (texte courant), 15, 16, 18, 20, 24, 30 px ; chiffres tabulaires dans les tableaux. Espacements sur une grille de 4 px. Rayons : 8 px (puces, petits boutons), 10 px (champs, boutons, icônes de la barre), 14–16 px (cartes, panneaux), 22 px (tuiles du lanceur), 20 px (pastilles). Pas d’ombre au repos sur la plupart des cartes, ombre douce au survol ; pas de dégradé, pas de carte à bordure gauche, pas d’emoji ; transitions de 150 à 250 ms qui respectent `prefers-reduced-motion`. Tous les couples texte/fond respectent un contraste ≥ 4,5:1 (`accent` n’est jamais utilisé pour du texte).

### 9.3 Structure des écrans façon Odoo

| Élément | Comportement |
| --- | --- |
| Lanceur d’applications (accueil) | En haut, un bandeau « Aujourd’hui » (salutation, date, puis 3 cartes à jour propres au rôle, chacune ouvrant l’application : Médecin — rendez-vous du jour, salle d’attente, brouillons à finaliser ; Secrétaire — rendez-vous, salle d’attente, à facturer ; Responsable — encaissé du mois, impayés, taux d’absence ; Administrateur — services, dernière sauvegarde, comptes) et un grand champ de recherche central ; puis la grille de tuiles de 88 px (rayon 22 px, fond teinté, pictogramme au trait bicolore, libellé dessous) ; seules les applications du rôle s’affichent ; taper au clavier filtre les applications |
| Applications | Patients, Agenda, Salle d’attente, Consultations, Ordonnances, Facturation, Tableaux de bord, Journal d’audit, Utilisateurs, Paramètres (l’assistant IA est intégré à la consultation ; Paramètres est réservé au Responsable) |
| Barre supérieure | Bouton grille (retour au lanceur), nom de l’application, menus de l’application ; à droite : recherche Ctrl+K, notifications, avatar et menu utilisateur |
| Panneau de contrôle | Fil d’Ariane, bouton « Nouveau », barre de recherche à facettes (Filtres, Regrouper par, Favoris), sélecteur de vue (liste, kanban, calendrier, graphique), pagination « 1-25 / 200 » |
| Vue liste | Colonnes triables, sélection multiple avec actions groupées, regroupement repliable avec totaux |
| Vue kanban | Cartes avec avatar, étiquettes colorées et statut ; colonnes par statut pour l’agenda du jour et la salle d’attente |
| Vue formulaire | Boutons d’action à gauche ; à droite, un contrôle de statut segmenté arrondi pour les fiches à 3 états au plus (patient) ou un indicateur d’étapes numérotées reliées par une ligne pour les fiches à circuit de validation (consultation, ordonnance, facture ; ex. Brouillon → Émise → Payée), étape courante en couleur primaire, transitions permises fournies par l’API ; « feuille » centrée, champs sur deux colonnes, onglets |
| Boutons intelligents | En haut de la fiche patient : « 3 Rendez-vous », « 5 Consultations », « 2 Factures », « 450,00 MAD dû », chacun ouvrant la liste filtrée |
| Historique (chatter) | Colonne à droite de chaque fiche, en frise chronologique (ligne verticale, points colorés, zone de note en haut) : modifications (qui, quoi, quand, depuis le journal d’audit ; anciennes et nouvelles valeurs pour les champs administratifs, « champ modifié » seulement pour les champs cliniques) et notes internes administratives ; les pièces jointes médicales restent dans l’onglet Dossier, réservé au médecin |
| Espace consultation | Notes à gauche, brouillon IA à droite, section par section ; bandeau allergies rouge permanent |

### 9.4 États obligatoires de chaque écran

Un écran n’est terminé que si tous ces états sont conçus et testés :

| État | Comportement attendu |
| --- | --- |
| Chargement | Squelettes de contenu (pas de page blanche) si l’attente dépasse 300 ms |
| Vide | Message explicite et action pour commencer (« Aucun patient. Créer le premier patient ») |
| Erreur | Message compréhensible et bouton « Réessayer » ; jamais de code technique |
| Succès | Notification brève et précise (« Rendez-vous de M. Amrani déplacé au 12/12 à 10:20 ») |
| Envoi en cours | Bouton désactivé avec indicateur : aucun double envoi possible |
| Modifications non enregistrées | Confirmation avant de quitter la page |
| Action destructive ou irréversible | Fenêtre de confirmation qui nomme l’élément concerné |
| Validation | Erreurs sous les champs à la sortie du champ ; à l’envoi, focus sur la première erreur |
| Droits insuffisants, page inconnue, session expirée | Pages 403 et 404 dédiées ; fenêtre de reconnexion qui conserve la saisie |

### 9.5 Rédaction

Français, vouvoiement, verbes d’action sur les boutons (« Enregistrer le patient », jamais « OK »), vocabulaire métier constant (un « rendez-vous » ne devient jamais un « RDV » sur un autre écran). Les dates s’affichent JJ/MM/AAAA, les montants « 1 250,00 MAD ».

### 9.6 Maquettes

Le kit de vues façon Odoo (lanceur, barre, panneau de contrôle, liste, kanban, formulaire, historique) est construit une seule fois au jour 3, puis réutilisé par chaque application. Une page interne `/design-system` présente tous les composants dans leurs différents états et sert de maquette vivante.

Maquettes validées le 30 novembre 2026 : lanceur, liste des patients, fiche patient, salle d’attente, consultation avec assistant IA (`docs/mockups/`).

## 10. Architecture technique

L’application est un dépôt unique de services Docker derrière un proxy Nginx : seul Django parle à la base et au service IA, et le service IA n’est jamais exposé à l’extérieur.

```
Navigateur (Angular, aucune donnée stockée)
   │ HTTPS
Nginx — seul point d’entrée exposé ; sert Angular ; /api → Django
   │            ── réseau interne Docker ──
   ├── API Django REST (règles, permissions, audit, OpenAPI)
   │      ├── PostgreSQL (données métier)
   │      ├── Redis (files, cache)
   │      └── Service IA FastAPI (Pydantic, faster-whisper ; joignable par Django seul)
   │               └── Ollama (LLM local)
   └── Celery worker + beat (rappels e-mail, Lot 2) → PostgreSQL, Redis, Mailpit
```

Le navigateur ne parle qu’à Nginx ; tout ce qui est dans le cadre pointillé est invisible de l’extérieur, et Celery passe par Redis pour recevoir ses tâches.

### 10.1 Choix technologiques

| Couche | Technologie | Rôle |
| --- | --- | --- |
| Interface | Angular (dernière version stable au sprint 0), composants autonomes, signals, routes chargées à la demande | Écrans, navigation, formulaires, client API généré depuis OpenAPI |
| API métier | Django 5.2 LTS, Django REST Framework, drf-spectacular, SimpleJWT, django-filter | Règles métier, permissions, validation, audit, documentation OpenAPI |
| Tâches de fond | Celery et Redis (Lot 2) | Rappels e-mail ; les PDF sont générés à la volée ; les sauvegardes sont lancées à la demande par `make backup`, sans conteneur planifié |
| Temps réel (Lot 3) | Django Channels et Redis | Notifications « patient arrivé » |
| Documents | WeasyPrint (HTML vers PDF) | Ordonnances, certificats, factures, reçus |
| Base de données | PostgreSQL 16 avec btree\_gist, unaccent et pg\_trgm | Données métier, contrainte anti-chevauchement, recherche sans accents |
| Service IA | FastAPI, Pydantic v2, Ollama, faster-whisper | Brouillons structurés, dictée, synthèse |
| Proxy | Nginx | HTTPS, fichiers Angular, routage `/api` vers Django |
| E-mail en démonstration | Mailpit | Boîte de réception locale pour les rappels et réinitialisations |
| Tests | pytest, factory\_boy, Vitest, Playwright (Python), axe-core, k6 | Unitaires, API, bout en bout, accessibilité, charge |

### 10.2 Organisation du dépôt

```
medicab/
├── frontend/          Angular
├── backend/           Django (une application par domaine : accounts, patients, records, scheduling, consultations, documents, billing, audit, settings)
├── ai-service/        FastAPI, prompts versionnés, jeu d’évaluation
├── e2e/               Tests Playwright de bout en bout
├── infra/             Nginx, Docker Compose, scripts de sauvegarde
├── docs/              Cahier des charges, ADR, UML, rapports
├── .github/workflows/ Pipeline CI/CD
├── the coding conventions          Conventions pour l’assistant de développement
└── Makefile           Commandes : up, test, lint, seed, eval-ai, backup, restore
```

### 10.3 Principes

- Un domaine métier = une application Django = un dossier de fonctionnalité Angular.
- La logique métier vit dans des services Python testés, pas dans les vues ni dans les composants.
- Le contrat d’API (OpenAPI) est la seule source de vérité entre frontend et backend.
- Le frontend ne stocke aucune donnée métier ; le navigateur ne garde que les préférences d’affichage.

## 11. Modèle de données

Vingt-sept entités couvrent le Lot 1 et deux s’y ajoutent au Lot 2 ; le diagramme de classes UML et le schéma relationnel (livrable L-03) détaillent ce tableau sans le contredire.

Champs communs à toutes les entités métier : `id` (UUID), `created_at`, `updated_at`, `created_by`, `updated_by`, `version` (RG-26). Montants en `numeric(10,2)`, horodatages en `timestamptz`.

| Entité | Attributs principaux | Contraintes |
| --- | --- | --- |
| Utilisateur | e-mail, nom, prénom, téléphone, rôles, actif, mot de passe à changer, secret TOTP chiffré (Lot 3), échecs de connexion, verrouillé jusqu’à | E-mail unique ; un ou deux rôles parmi 4, combinaisons autorisées seulement (§3.2) |
| Profil médecin | utilisateur (médecin), INPE, signature, cachet | Un par médecin ; géré par le Responsable (EF-62) |
| Historique des mots de passe | utilisateur, empreinte, date | 3 dernières conservées (RG-03) |
| Note interne | auteur, ressource (type, id), texte, date | Notes administratives du chatter ; ajout seul |
| Paramètres du cabinet | nom, adresse, téléphone, logo, mentions des documents | Une seule ligne |
| Horaire d’ouverture | jour, début, fin, début et fin de pause | Fin > début |
| Fermeture | début, fin, motif, médecin (vide = tout le cabinet) | Jours fériés et congés |
| Type de rendez-vous | libellé, durée par défaut, couleur, acte par défaut | Durée 5–120 min |
| Patient | n° de dossier, nom, prénom, sexe, date de naissance, CIN, téléphone, e-mail, adresse, ville, contact d’urgence, organisme, n° d’immatriculation, ALD, consentement aux rappels, statut, fusionné dans | N° de dossier unique ; CIN unique si renseignée (RG-05, RG-06) |
| Antécédent | patient, type, libellé, date, remarque | Type parmi médical, chirurgical, familial, habitude |
| Allergie | patient, substance, DCI ou classe, type, réaction, sévérité | Utilisée par l’alerte RG-18 |
| Traitement en cours | patient, médicament, posologie, début, fin | Fin ≥ début |
| Rendez-vous | patient, médecin, type, début, fin, motif, statut, motif d’annulation, arrivé à, appelé à | Contraintes d’exclusion médecin et patient (RG-08, RG-11) |
| Historique de statut | rendez-vous, ancien statut, nouveau statut, auteur, horodatage | Ajout seul |
| Consultation | patient, médecin, rendez-vous, date, motif, constantes (champs typés), anamnèse, examen, diagnostic, code CIM-10, conduite à tenir, statut, finalisée à, sections issues de l’IA | Rendez-vous unique si renseigné ; plages RG-15 |
| Avenant | document visé (consultation, ordonnance ou document), texte, motif, auteur, date | Ajout seul (RG-16) |
| Médicament | nom commercial, DCI, classe, forme, dosage | Catalogue de démonstration |
| Ordonnance | consultation, numéro, statut, validée à, motif d’annulation | Numéro unique ; au moins une ligne pour valider (RG-17) |
| Ligne d’ordonnance | ordonnance, médicament ou libellé libre, posologie, durée, quantité | Quantité ≥ 1 |
| Document | patient, consultation, type, fichier, numéro, auteur, statut | Fichier ≤ 10 Mo, type vérifié |
| Acte | code, libellé, tarif, actif | Code unique ; tarif ≥ 0 |
| Facture | patient, consultation, numéro, statut, date d’émission, sous-total, remise, total | Numéro attribué à l’émission (RG-20 à RG-24) |
| Ligne de facture | facture, acte, libellé, quantité, prix unitaire, montant | Quantité ≥ 1 |
| Paiement | facture, montant, mode, date, encaissé par, référence | Montant > 0 et ≤ reste à payer (RG-23) |
| Avoir | facture, numéro, montant, motif, date | Total des avoirs ≤ montant facturé (RG-25) |
| Événement d’audit | acteur, rôle, action, type et id de ressource, horodatage, IP, résultat, détails non cliniques | Ajout seul, garanti par la base (RG-28) |
| Appel IA | utilisateur, fonction, modèle, version du modèle, version du prompt, durée, jetons, résultat | Aucun contenu clinique (IA-07) |

Lot 2 : *Règle de remboursement* (organisme, acte, base, taux) pour M-14 et *Code CIM-10* (code, libellé) pour M-18.

## 12. DevOps et intégration continue

N’importe quel membre ou testeur lance l’application complète avec `make up` sur une machine où seuls Docker et make sont installés, et aucune modification n’entre dans la branche principale sans pipeline vert ni relecture.

### 12.1 Environnements

| Environnement | Usage | Particularités |
| --- | --- | --- |
| Développement | Poste de chaque membre | Docker Compose avec rechargement à chaud ; données de seed |
| Intégration | GitHub Actions | Pile complète lancée pour les tests de bout en bout |
| Recette et démonstration | Poste de démonstration (même pile Docker que la CI) | Images de production, HTTPS, sauvegarde à la demande ; utilisée par l’équipe de test externe et à la soutenance |

### 12.2 Commandes

| Commande | Effet |
| --- | --- |
| `make up` | Construit et lance tous les services |
| `make seed` | Charge les données fictives déterministes et les comptes de démonstration |
| `make test` | Tous les tests unitaires et API avec couverture |
| `make e2e` | Tests Playwright de bout en bout, accessibilité incluse |
| `make lint` | Lint, formatage et vérification des types |
| `make eval-ai` | Évaluation du module IA et rapport |
| `make backup` et `make restore` | Sauvegarde chiffrée et restauration de la base |

### 12.3 Pipeline à chaque pull request

1. Lint, formatage et types : ruff, mypy sur les services métier, ESLint, Prettier, `tsc --strict`.
2. Tests unitaires et API ; la CI échoue sous les seuils de couverture d’ENF-28.
3. Vérification du contrat : le schéma OpenAPI et le client Angular généré doivent correspondre.
4. Sécurité : gitleaks, pip-audit, npm audit, Trivy ; échec sur toute vulnérabilité critique ou haute.
5. Construction des images Docker.
6. Pile complète lancée, puis tests Playwright et axe-core.
7. Sur la branche principale seulement : Lighthouse CI et publication des images sur GitHub Container Registry.

Le test de charge k6 est lancé avant la recette (T-58). L’évaluation IA tourne à la demande et avant chaque version.

### 12.4 Conventions Git

- Branche principale protégée : pipeline vert et une relecture approuvée obligatoires ; fusion par squash.
- Branches courtes nommées par exigence : `feat/EF-27-controle-disponibilite`, `fix/RG-22-numerotation`.
- Messages au format Conventional Commits ; journal des changements généré automatiquement.
- Modèle de pull request : exigences couvertes, tests ajoutés, captures d’écran pour l’interface, case « Definition of Done respectée ».
- Versions sémantiques : `v1.0.0` = Lot 1 recetté, `v1.1.0` = Lot 2.

## 13. Qualité, tests et recette

La version livrée ne contient aucune anomalie bloquante ou majeure connue : chaque exigence a au moins un test automatisé, et l’équipe attaque sa propre application avant l’équipe de test externe.

### 13.1 Stratégie de test

| Niveau | Outils | Ce qui est testé | Quand |
| --- | --- | --- | --- |
| Unitaire backend | pytest, factory\_boy | Services métier, chaque règle RG-xx, calculs de facture | Chaque pull request |
| API | pytest + client DRF | Contrats, codes HTTP, chaque case de la matrice des permissions (positif et négatif) | Chaque pull request |
| Unitaire frontend | Vitest | Composants, validateurs, formatage, gardes de navigation | Chaque pull request |
| Service IA | pytest, Ollama simulé | Validation du schéma, nouvelle tentative, panne, minimisation | Chaque pull request |
| Bout en bout | Playwright (Python) | Parcours complets par rôle, sur la pile Docker réelle | Chaque pull request |
| Accessibilité | axe-core, Lighthouse CI | WCAG 2.1 AA sur chaque écran | Chaque pull request et branche principale |
| Sécurité | Scanners CI, tests IDOR | Vulnérabilités, en-têtes, accès directs | Chaque pull request |
| Charge | k6 | Seuils ENF-11 à ENF-14 | Chaque nuit |
| Restauration | Script de restauration | Base restaurée identique à la sauvegarde | À la demande (`make restore`) et avant recette |
| IA | Jeu d’évaluation de 40 cas | Métriques de la section 7.5 | Avant chaque version |

Une matrice de traçabilité (générée depuis les identifiants cités dans les noms de tests) relie chaque EF, RG et CA à ses tests ; une exigence sans test n’est pas considérée comme livrée.

### 13.2 Classification des anomalies

| Gravité | Définition | Autorisée à la livraison |
| --- | --- | --- |
| Bloquante | Perte ou fuite de données, contournement d’un droit, plantage, parcours principal impossible | 0 |
| Majeure | Fonction incorrecte sans contournement simple, calcul faux, règle de gestion non appliquée | 0 |
| Mineure | Fonction correcte mais gênante (message peu clair, alignement, lenteur ponctuelle) | 5 au maximum, documentées |
| Cosmétique | Défaut visuel sans impact sur l’usage | Documentées |

### 13.3 Campagne « chasse aux anomalies »

Avant chaque recette, deux sessions d’une demi-journée où toute l’équipe tente de casser l’application avec cette liste :

| Catégorie | Cas à essayer |
| --- | --- |
| Saisies | Champ vide, espaces seuls, 10 000 caractères, émojis, arabe, balises HTML et `<script>`, apostrophes et guillemets, nombres négatifs, virgule ou point décimal, 29/02, dates très anciennes ou futures |
| Navigation | Bouton Précédent, actualisation pendant une saisie, deux onglets, URL saisie à la main, lien d’un autre rôle |
| Concurrence | Deux secrétaires réservent le même créneau à la même seconde ; deux personnes modifient le même patient ; double clic sur « Enregistrer » |
| Réseau et pannes | Connexion lente, coupure pendant un envoi, Ollama arrêté, serveur mail arrêté, base redémarrée |
| Session | Expiration pendant une saisie, compte désactivé pendant l’utilisation, rôle modifié en cours de session |
| Affichage | 768 px, zoom 200 %, mode sombre, noms très longs, listes de 0, 1 et 10 000 éléments |
| Dates et heures | Minuit, fin de mois, fin d’année, changement d’heure légale marocaine autour du Ramadan |
| Permissions | Chaque ligne de la matrice appelée directement sur l’API avec chaque rôle |

Toute anomalie trouvée devient d’abord un test automatisé qui échoue, puis une correction.

### 13.4 Definition of Done

Une tâche est terminée quand :

- [ ] le code répond aux exigences citées et a été relu par un autre membre ;
- [ ] les tests couvrent le cas nominal, les erreurs et les permissions, et passent en CI ;
- [ ] les états de la section 9.4 sont implémentés pour chaque écran touché ;
- [ ] aucune erreur dans la console du navigateur ni dans les journaux serveur ;
- [ ] l’écran fonctionne en clair et en sombre, de 768 à 1920 px, au clavier ;
- [ ] la documentation (OpenAPI, README, ADR si besoin) est à jour.

### 13.5 Critères d’acceptation

| ID | Critère | Preuve |
| --- | --- | --- |
| CA-01 | Chaque rôle se connecte et voit uniquement son espace | Tests de bout en bout par rôle |
| CA-02 | Aucune ressource protégée n’est accessible hors droits par appel direct à l’API | 100 % des tests négatifs de la matrice réussis |
| CA-03 | Une réservation en conflit est refusée, y compris en simultané | Test de concurrence (20 requêtes parallèles, 1 seule acceptée) |
| CA-04 | Consultation et ordonnance restent en brouillon jusqu’à validation, puis sont immuables | Tests de statut et tentative de modification refusée |
| CA-05 | Une sortie IA reste un brouillon modifiable | Test de workflow |
| CA-06 | Une panne du service IA n’altère aucune donnée | Test avec Ollama arrêté |
| CA-07 | Tous les tests tournent dans le pipeline CI | Rapport du pipeline |
| CA-08 | Une sauvegarde est restaurée dans un environnement isolé | Procédure et rapport de restauration |
| CA-09 | Les indicateurs du tableau de bord correspondent au jeu de référence | Test comparant aux valeurs attendues (écart 0) |
| CA-10 | Les factures sont exactes et numérotées sans trou | Tests de calcul et de numérotation concurrente |
| CA-11 | Les seuils de performance sont tenus | Rapport k6 et Lighthouse |
| CA-12 | L’interface respecte WCAG 2.1 AA | Rapport axe-core sans violation sérieuse |
| CA-13 | Le module IA atteint les seuils d’évaluation | Rapport d’évaluation IA |
| CA-14 | La campagne de chasse aux anomalies se termine avec 0 bloquante et 0 majeure | Registre des anomalies |

## 14. Organisation du projet

Neuf membres livrent en 14 jours, par incréments quotidiens ; chaque membre est responsable d’un domaine qu’il présentera et défendra à la soutenance.

### 14.1 Répartition

| Rôle | Effectif | Responsabilités | Livrables principaux |
| --- | --- | --- | --- |
| Frontend | 2 | Écrans Angular, kit de vues façon Odoo, accessibilité, intégration du client API | Interface, page `/design-system`, rapport Lighthouse |
| Backend | 2 | Modèles, API, règles de gestion, permissions, audit, PDF | API documentée, migrations, tests API |
| IA | 2 | Service FastAPI, prompts, dictée, jeu et protocole d’évaluation | Service IA, rapport d’évaluation |
| DevOps | 2 | Docker, pipeline CI/CD, environnement de recette, sauvegardes | Fichiers Docker, pipeline, procédure de restauration |
| Qualité (QA) | 1 | Plan de test, tests de bout en bout, campagne de chasse aux anomalies, registre des anomalies | Rapport de recette, matrice de traçabilité |

Un Product Owner arbitre le périmètre avec l’encadrant ; un point d’avancement de 15 minutes a lieu chaque jour.

### 14.2 Planning

Livraison le 14 décembre 2026. Chaque jour livre un incrément testé et fusionné ; le Lot 2 ne démarre qu’après la recette du Lot 1 le 11 décembre.

| Jour | Date | Contenu |
| --- | --- | --- |
| J1 | mar. 1 déc. | Monorepo, Docker Compose, Makefile, CI, the coding conventions, client API généré |
| J2 | mer. 2 déc. | Comptes, authentification, permissions, audit ; coquille Odoo et page de connexion |
| J3 | jeu. 3 déc. | Kit de vues Odoo : lanceur, liste, kanban, formulaire, historique ; app Utilisateurs |
| J4 | ven. 4 déc. | Patients (doublons, recherche, boutons intelligents) et Paramètres du cabinet |
| J5 | sam. 5 déc. | Agenda (anti-chevauchement, glisser-déposer) et salle d’attente |
| J6 | dim. 6 déc. | Dossier médical et consultations (constantes, finalisation, avenant) |
| J7 | lun. 7 déc. | Assistant IA SOAP (Ollama, schéma, acceptation section par section) |
| J8 | mar. 8 déc. | Ordonnances, alerte allergie, certificats, PDF |
| J9 | mer. 9 déc. | Facturation, paiements, avoirs, clôture de caisse |
| J10 | jeu. 10 déc. | Tableaux de bord, journal d’audit, santé du système, seed complet |
| J11 | ven. 11 déc. | Durcissement : tests de bout en bout, matrice des permissions, sécurité, chasse n° 1 → **v1.0.0 (Lot 1 recetté)** |
| J12 | sam. 12 déc. | Lot 2 : dictée, synthèse IA, simulation AMO, rappels e-mail, Ctrl+K, mode sombre |
| J13 | dim. 13 déc. | Évaluation IA, chasse n° 2, corrections |
| J14 | lun. 14 déc. | Gel, documentation, vidéo de secours, répétition → **v1.1.0 (livraison)** |

Si une journée déborde, on retire d’abord du Lot 2, jamais des tests ni de la chasse aux anomalies. Le Lot 3 n’est engagé que s’il reste du temps le 13 décembre.

## 15. Risques et parades

Le risque principal est un périmètre trop large pour la qualité visée ; le découpage en lots et la règle « Lot 2 seulement après recette du Lot 1 » y répondent.

| Risque | Probabilité | Impact | Parade |
| --- | --- | --- | --- |
| Périmètre trop large | Haute | Fonctions inachevées ou boguées | Lots MoSCoW ; gel du périmètre le 11 décembre ; une fonction sans test n’est pas livrée |
| Code généré par IA incohérent entre membres | Haute | Conventions mélangées, régressions | `the coding conventions` commun, client API généré, lint bloquant, relecture obligatoire, tâches courtes rattachées à un EF |
| Intégration tardive | Moyenne | Modules incompatibles | Contrat OpenAPI dès le sprint 0 ; pile complète testée à chaque pull request |
| Brouillon IA trompeur | Moyenne | Omission ou ajout d’information | Schéma strict, brouillon uniquement, acceptation section par section, évaluation sur 40 cas |
| Machine trop lente pour le modèle | Moyenne | Temps IA > 20 s | Comparer des modèles de 3 à 8 milliards de paramètres ; limiter la longueur des notes ; GPU si disponible |
| Accès non autorisé | Faible | Divulgation de données de santé | Permissions serveur, tests négatifs systématiques |
| Perte de données | Faible | Travail perdu | Sauvegardes chiffrées à la demande (`make backup`), restauration testée dans un environnement isolé (`make restore`) |
| Membre indisponible | Moyenne | Domaine bloqué | Binômes par rôle ; documentation à jour ; aucune connaissance détenue par une seule personne |
| Panne le jour de la soutenance | Faible | Démonstration impossible | Environnement de recette + copie locale prête ; vidéo de démonstration de secours |
| Ambiguïté réglementaire | Moyenne | Projet inutilisable en conditions réelles | Données fictives uniquement ; formalités CNDP listées comme prérequis à tout usage réel |

## 16. Livrables

Quatorze livrables sont remis, tous versionnés dans le dépôt (dossier `docs/` pour les documents).

| ID | Livrable | Responsable | Échéance |
| --- | --- | --- | --- |
| L-01 | Cahier des charges v2.0 validé | Product Owner | 1 déc. |
| L-02 | Étude comparative de l’existant | Product Owner | 13 déc. |
| L-03 | Diagrammes UML (cas d’utilisation, classes, séquences, états) et schéma relationnel | Backend | 3 déc. |
| L-04 | Design system et page `/design-system` (maquette vivante) | Frontend | 3 déc. |
| L-05 | Code source Angular | Frontend | 14 déc. |
| L-06 | Code source Django et API documentée (OpenAPI) | Backend | 14 déc. |
| L-07 | Service IA FastAPI et configuration Ollama | IA | 14 déc. |
| L-08 | Migrations, script de seed et données fictives | Backend | 4 déc., puis continu |
| L-09 | Tests automatisés, matrice de traçabilité, rapport de recette | QA | 11 et 14 déc. |
| L-10 | Fichiers Docker, pipeline CI/CD, sauvegarde et restauration | DevOps | 1 déc., complété le 11 déc. |
| L-11 | Guide d’installation et guide utilisateur par rôle | DevOps et Frontend | 14 déc. |
| L-12 | Rapport d’évaluation du module IA | IA | 13 déc. |
| L-13 | Rapport final et support de soutenance | Toute l’équipe | 14 déc. |
| L-14 | Vidéo de démonstration de secours (5 min) | QA | 14 déc. |

## 17. Annexes

### Annexe A — Backlog initial

| ID | User story | Priorité | Exigences | Jour |
| --- | --- | --- | --- | --- |
| US-01 | En tant qu’utilisateur, je me connecte pour accéder aux applications de mon rôle | Must | EF-01 à EF-07 | J2 |
| US-02 | En tant qu’administrateur, je gère les comptes et les rôles | Must | EF-08 à EF-11 | J3 |
| US-03 | En tant que secrétaire, j’enregistre et retrouve un patient sans créer de doublon | Must | EF-12 à EF-18 | J4 |
| US-04 | En tant que responsable, je paramètre horaires, congés, actes et en-têtes | Must | EF-45, EF-60 à EF-62 | J4 |
| US-05 | En tant que secrétaire, je réserve, déplace ou annule un rendez-vous sans conflit | Must | EF-25 à EF-30 | J5 |
| US-06 | En tant que secrétaire, je gère la salle d’attente | Must | EF-31, EF-32 | J5 |
| US-07 | En tant que médecin, je consulte le dossier médical complet d’un patient | Must | EF-19 à EF-24 | J6 |
| US-08 | En tant que médecin, je rédige et finalise une consultation | Must | EF-33 à EF-38 | J6 |
| US-09 | En tant que médecin, j’obtiens un brouillon SOAP que je valide section par section | Must | IA-01 à IA-09 | J7 |
| US-10 | En tant que médecin, je produis une ordonnance sûre et des documents en PDF | Must | EF-39 à EF-44 | J8 |
| US-11 | En tant que secrétaire, je facture et j’encaisse | Must | EF-46 à EF-51 | J9 |
| US-12 | En tant qu’utilisateur, je vois les indicateurs de mon rôle | Must | EF-52 à EF-56 | J10 |
| US-13 | En tant qu’administrateur, je consulte le journal d’audit | Must | EF-57 à EF-59 | J10 |
| US-14 | En tant que responsable technique, je lance, teste, sauvegarde et restaure l’application | Must | ENF-22 à ENF-25, section 12 | J1 puis J11 |
| US-15 | En tant que médecin, je dicte mes notes et lis une synthèse du dossier | Should | IA-10, M-15, M-16 | J12 |
| US-16 | En tant que secrétaire, je simule le remboursement AMO et imprime la feuille de soins | Should | EF-63 à EF-65 | J12 |
| US-17 | En tant que patient, je reçois un rappel la veille de mon rendez-vous | Should | EF-66 | J12 |
| US-18 | En tant qu’utilisateur, je cherche partout avec Ctrl+K et j’utilise le mode sombre | Should | EF-69, EF-72 | J12 |
| US-19 | En tant qu’utilisateur arabophone, j’utilise l’interface en arabe | Could | EF-73 | Si le temps le permet |
| US-20 | En tant que responsable, je vois une prévision des absences | Could | EF-74 | Si le temps le permet |
| US-21 | En tant qu’utilisateur, je profite des notifications temps réel, du CIM-10, de la double authentification et du QR code | Could | EF-67, EF-68, EF-70, EF-71 | Si le temps le permet |

### Annexe B — Données de démonstration

Le script de seed est déterministe (même résultat à chaque exécution) et crée : 2 médecins, 1 secrétaire, 1 responsable, 1 administrateur ; 200 patients fictifs avec antécédents et allergies ; 3 mois d’historique de rendez-vous, consultations, ordonnances et factures ; un catalogue de 50 médicaments et 10 actes. Les mots de passe de démonstration figurent dans le README, jamais dans le code.

### Annexe C — Glossaire

| Terme | Définition |
| --- | --- |
| ADR | Fiche qui consigne une décision d’architecture et sa justification |
| ALD | Affection de longue durée, ouvrant une prise en charge renforcée |
| AMO | Assurance maladie obligatoire au Maroc (régimes CNSS, CNOPS, AMO Tadamon) |
| ANAM | Agence nationale de l’assurance maladie, régulateur de l’AMO |
| CIM-10 | Classification internationale des maladies, 10e révision |
| CNDP | Commission nationale de contrôle de la protection des données à caractère personnel |
| DCI | Dénomination commune internationale d’un médicament |
| IDOR | Accès direct à un objet d’un autre utilisateur en changeant un identifiant |
| INPE | Identifiant national des professionnels de santé |
| LLM | Grand modèle de langage |
| MoSCoW | Priorisation Must, Should, Could, Won’t |
| OWASP ASVS | Référentiel de vérification de la sécurité des applications |
| p95 | Valeur sous laquelle se trouvent 95 % des mesures |
| SOAP | Structure de compte rendu : Subjectif, Objectif, Analyse (Assessment), Plan |
| TOTP | Code à usage unique basé sur l’heure (double authentification) |
| WCAG | Règles internationales d’accessibilité des contenus web |

### Annexe D — Validation

| Rôle | Nom | Visa et date |
| --- | --- | --- |
| Représentant de l’équipe | \[à compléter\] |  |
| Encadrant pédagogique | Driss Essabar |  |
| Client fictif (responsable du cabinet) | \[à compléter\] |  |
