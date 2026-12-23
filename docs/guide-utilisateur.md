# Guide utilisateur — MediCAB (L-11)

Ce guide présente MediCAB rôle par rôle : **Médecin**, **Secrétaire**, **Responsable du cabinet** et **Administrateur technique**. Chacun ne voit que les applications et les données de son rôle (cahier §3.2) ; un bouton absent n’est pas un oubli, c’est un droit que le rôle n’a pas. Un compte peut réunir deux rôles, Médecin et Responsable ou Secrétaire et Responsable : il a alors les applications et les droits des deux.

Les captures proviennent des données de démonstration **fictives** (`make seed`, cabinet « Cabinet médical Al Amal ») ; elles se régénèrent avec `make screenshots`.

## Sommaire

1. [Principes communs](#1-principes-communs)
2. [Médecin](#2-médecin)
3. [Secrétaire](#3-secrétaire)
4. [Responsable du cabinet](#4-responsable-du-cabinet)
5. [Administrateur technique](#5-administrateur-technique)
6. [Questions fréquentes](#6-questions-fréquentes)

## 1. Principes communs

### Connexion

![Écran de connexion](guide/img/01-connexion.png)

Saisissez votre adresse e-mail et votre mot de passe, puis **Entrée**. Après 5 échecs, le compte est verrouillé 15 minutes. « Mot de passe oublié ? » envoie un lien de réinitialisation par e-mail. À la première connexion, ou après une réinitialisation par l’administrateur, MediCAB demande un nouveau mot de passe (12 caractères au moins).

La session se ferme après **30 minutes d’inactivité**, avec un avertissement 2 minutes avant. Si elle expire pendant une saisie, une fenêtre de reconnexion apparaît : votre saisie est conservée.

### Lanceur et navigation

Après la connexion, le **lanceur** affiche les applications de votre rôle. Cliquez sur une tuile, ou tapez son nom dans « Rechercher une application ».

Partout dans l’application :

- **Ctrl+K** (ou « Rechercher (Ctrl+K) ») ouvre la recherche globale : patients, rendez-vous, factures et écrans, selon vos droits.
- La barre de recherche des listes accepte des **filtres** (facettes) et des **regroupements** ; « Enregistrer la recherche actuelle… » la garde en favori.
- Chaque liste existe en vue **liste** et, selon l’écran, **kanban**, **calendrier** ou **graphique**.
- **Échap** ferme une fenêtre, **Entrée** valide le bouton principal ; tout se fait au clavier.
- Le menu de votre compte (en haut à droite) donne **Thème clair / Thème sombre** et **Se déconnecter**. La cloche affiche vos notifications (actualisées toutes les 30 secondes).

### Ce que MediCAB garantit

- **Enregistrement concurrent** : si quelqu’un a modifié la même fiche entre-temps, MediCAB refuse votre enregistrement et indique qui l’a modifiée et quand ; rechargez puis refaites votre modification.
- **Rien ne s’efface** : patients, actes et comptes s’archivent ou se désactivent.
- **Documents immuables** : une consultation finalisée, une ordonnance validée et une facture émise ne se modifient plus ; on ajoute un avenant, on annule une ordonnance (elle reste visible, barrée) ou on émet un avoir.
- **Journal d’audit** : connexions, consultations du dossier, validations, exports, paiements et changements de droits sont tracés, sans contenu médical.

## 2. Médecin

![Lanceur du médecin](guide/img/10-medecin-lanceur.png)

Applications : Patients, Agenda, Salle d’attente, Consultations, Ordonnances, Facturation, Tableaux de bord.

### Agenda

![Agenda du médecin](guide/img/10-medecin-agenda.png)

L’agenda montre les rendez-vous de tous les médecins ; vous créez, déplacez et annulez ceux de **votre** agenda. Cliquez sur un créneau libre ou sur **Nouveau rendez-vous**, choisissez le patient (« Prendre ce patient »), le type (première visite 30 min, consultation 20 min, contrôle 15 min) puis **Enregistrer le rendez-vous**. Un créneau déjà pris est refusé et MediCAB propose les trois prochains créneaux libres. Les jours fermés et les pauses sont grisés.

Sur les rendez-vous à venir, un badge **« Prévision : risque d’absence moyen / élevé »** peut apparaître : c’est une prévision statistique (ses trois facteurs s’affichent au survol ou au focus), jamais un fait ; MediCAB n’annule rien de lui-même. Action suggérée : vérifier le rappel (moyen) ou appeler le patient (élevé). Les puces **Risque : Tous · Élevé · Moyen · Faible** limitent l’agenda aux rendez-vous d’un niveau.

### Salle d’attente

![Salle d’attente](guide/img/10-medecin-salle-attente.png)

Les colonnes suivent le parcours du jour : Planifié/Confirmé → **Arrivé** → **En consultation** → **Terminé**. **Marquer arrivé** à l’accueil, puis **Appeler** fait passer le patient en consultation et ouvre la consultation. Un patient non venu après l’heure se marque **Marquer absent**. En fin de journée, **Clôture de journée** liste les rendez-vous restés ouverts.

### Dossier patient

![Dossier patient](guide/img/10-medecin-dossier-patient.png)

Le dossier réunit l’identité, la couverture (CNSS, CNOPS, AMO Tadamon, assurance privée, ALD), les **antécédents**, les **allergies** (signalées en tête du dossier), les traitements, l’historique des consultations, les documents et les pièces jointes. **Ajouter un antécédent / une allergie / un traitement** pour compléter. **Exporter le dossier** (droit d’accès, loi 09-08) produit un résumé PDF et les données en JSON.

Une fiche en double (menu « Doublons » de l’application Patients) se traite avec **Fusionner un doublon** : vous choisissez la fiche conservée, l’autre est archivée et son historique rattaché.

### Consultation et assistant IA

![Consultation](guide/img/10-medecin-consultation.png)

Depuis la salle d’attente (**Appeler**) ou le dossier (**Démarrer une consultation**). Saisissez le motif, les constantes (une valeur hors plage est refusée, une tension élevée est surlignée) et vos notes ; l’enregistrement est automatique.

- **Dicter** : le micro transcrit votre dictée (60 secondes au plus) et insère le texte au curseur. L’audio n’est jamais conservé.
- **Générer la synthèse** : résumé du dossier en 5 lignes au plus, chaque phrase renvoyant à sa consultation source.
- **Générer le brouillon** : l’assistant propose une note **SOAP** à partir de vos notes, de l’âge et du sexe du patient seulement (aucun nom, CIN, téléphone ni e-mail n’est envoyé). Le brouillon reste un brouillon : relisez, modifiez si besoin, puis **Accepter** (ou **Accepter la version modifiée**). Rien n’entre dans le dossier sans cette action ; le texte reste étiqueté « issu d’un brouillon IA ».

L’assistant tourne sur le serveur du cabinet. S’il est arrêté ou trop lent, MediCAB affiche « Assistant indisponible, vos notes sont conservées. » et vous continuez sans lui.

Pour clore : **Finaliser** (la consultation devient immuable) ou **Terminer et facturer** (finalise et prépare la facture). Une correction ultérieure passe par **Ajouter un avenant** (texte et motif), affiché sous l’original. Les certificats et lettres se rédigent depuis la consultation puis **Émettre le document**.

### Ordonnance

![Ordonnance](guide/img/10-medecin-ordonnance.png)

**Ajouter une ligne** : médicament (catalogue), posologie, durée. Les favoris (« Enregistrer comme favori », « Ajouter ses lignes ») accélèrent les prescriptions courantes. Si un médicament correspond à une **allergie** du patient, MediCAB alerte : vous pouvez corriger, ou **Passer outre et valider** avec une justification de 10 caractères au moins (tracée). **Valider l’ordonnance** la rend immuable et produit le PDF (**Télécharger le PDF**). **Annuler l’ordonnance** (avec motif) la laisse visible, barrée ; une nouvelle ordonnance brouillon identique peut être créée.

### Facturation

Comme la secrétaire (voir § 3), vous créez des factures et enregistrez des paiements ; vous pouvez aussi **Émettre un avoir**.

### Tableau de bord

« Mon activité » : vos consultations finalisées, vos patients vus et vos brouillons en cours. Chaque indicateur affiche sa formule au survol.

## 3. Secrétaire

![Lanceur de la secrétaire](guide/img/20-secretaire-lanceur.png)

Applications : Patients, Agenda, Salle d’attente, Facturation, Tableaux de bord. La secrétaire voit les **données administratives** des patients, jamais le dossier clinique.

### Patients

![Liste des patients](guide/img/20-secretaire-patients.png)

Recherche par nom (sans accents), n° de dossier `P-AAAA-NNNNN`, CIN ou téléphone. **Nouveau patient** → **Enregistrer le patient** : la CIN est unique ; une identité déjà connue (même nom, prénom et date de naissance) déclenche un avertissement, avec **Créer quand même** et une justification. **Archiver la fiche** la retire des listes sans rien effacer (menu « Archivés » pour la retrouver).

### Agenda

![Agenda de la secrétaire](guide/img/20-secretaire-agenda.png)

La secrétaire gère l’agenda de **tous** les médecins : création (y compris **Créer une fiche patient** à la volée pour un nouveau patient), **Confirmer le rendez-vous**, déplacement par glisser-déposer ou **Enregistrer l’horaire**, **Annuler le rendez-vous** (motif obligatoire, le créneau est libéré). La veille à 18 h, les patients qui l’ont accepté reçoivent un rappel par e-mail.

### Salle d’attente

![Salle d’attente de la secrétaire](guide/img/20-secretaire-salle-attente.png)

**Marquer arrivé** à l’arrivée du patient (un rendez-vous encore « Planifié » est confirmé au passage). Le médecin est notifié. Une fois la consultation terminée, **Créer la facture** ou **Ouvrir la facture** depuis la carte.

### Facturation

![Liste des factures](guide/img/20-secretaire-facturation.png)

**Nouvelle facture** (ou depuis la salle d’attente) : **Ajouter un acte**, remise éventuelle, **Créer le brouillon**, puis **Émettre la facture** : elle reçoit son numéro `FAC-AAAA-NNNNN` (séquentiel, sans trou) et devient immuable. Le total est toujours recalculé par le serveur.

![Facture](guide/img/20-secretaire-facture.png)

- **Enregistrer un paiement** : espèces, carte, chèque ou virement ; montant positif, au plus le reste à payer. Le statut (Émise, Partiellement payée, Payée) se met à jour seul.
- **Simulation du remboursement AMO** : part remboursée et part patient selon l’organisme et l’ALD du patient (taux indicatifs « à vérifier auprès de l’ANAM »). **Imprimer la feuille de soins** produit le formulaire pré-rempli.
- **Imprimer la facture** : PDF à l’en-tête du cabinet.
- Une erreur sur une facture émise se corrige par un **avoir** (médecin ou responsable).

### Tableau de bord

« Activité du jour » : rendez-vous, salle d’attente, encaissements et impayés d’aujourd’hui.

## 4. Responsable du cabinet

![Lanceur du responsable](guide/img/30-responsable-lanceur.png)

Applications : Agenda (lecture), Facturation (lecture et avoirs), Tableaux de bord, Journal d’audit (lecture), Paramètres. Le responsable voit seulement le nom, le prénom et le n° de dossier des patients, jamais leurs données médicales.

### Tableaux de bord

![Tableau de bord du responsable](guide/img/30-responsable-tableau-de-bord.png)

« Pilotage du cabinet » : indicateurs sur la période choisie, pour tous les médecins ou un seul : rendez-vous planifiés, consultations réalisées, taux d’absence et d’annulation, chiffre d’affaires facturé, encaissements, impayés, attente moyenne, et l’évolution mensuelle sur 12 mois. Chaque indicateur affiche sa formule au survol ; **Exporter en CSV**. La carte **Prévision des absences** donne les absences attendues pour les prochains jours et compare, sur la fenêtre de test du modèle, absences prévues et constatées.

### Clôture de caisse et avoirs

![Clôture de caisse](guide/img/30-responsable-cloture-caisse.png)

**Clôture de caisse** : paiements et remboursements du jour par mode de paiement (**Afficher la clôture**, **Exporter en PDF**). Depuis une facture, **Émettre un avoir** : **Annuler toute la facture** ou **Annuler une partie** ; si le patient avait déjà payé plus que le nouveau total, un remboursement est enregistré. L’avoir reçoit son numéro `AV-AAAA-NNNNN`.

### Paramètres du cabinet

![Paramètres](guide/img/30-responsable-parametres.png)

- **En-tête des documents** : nom, adresse, téléphone, logo du cabinet (**Enregistrer l’en-tête**).
- **Horaires** par jour et pauses ; **fermetures** (congés, jours fériés marocains préchargés).
- **Types de rendez-vous** (durée, acte associé) et **actes** (tarif en MAD) ; désactiver plutôt que supprimer.
- **Règles de remboursement** AMO (organisme, acte, base, taux, taux ALD), à vérifier auprès de l’ANAM.
- Menu **Médecins** : INPE, signature et cachet (**Enregistrer le profil**).

### Journal d’audit

Lecture seule, comme pour l’administrateur (voir § 5).

## 5. Administrateur technique

![Lanceur de l’administrateur](guide/img/40-admin-lanceur.png)

Applications : Utilisateurs, Journal d’audit, Tableaux de bord (santé du système). L’administrateur n’a **aucun accès aux données des patients**.

### Utilisateurs

![Utilisateurs](guide/img/40-admin-utilisateurs.png)

**Nouvel utilisateur** : nom, e-mail, rôles, mot de passe provisoire (changé à la première connexion) → **Créer le compte**. Les rôles se cochent ; une combinaison interdite est désactivée et sa raison affichée. Changer les rôles (l’utilisateur devra se reconnecter), **Déverrouiller le compte** bloqué après 5 échecs de connexion, **Désactiver le compte** (accès coupé immédiatement, sessions révoquées) ou **Réactiver le compte**. Par sécurité, un administrateur ne peut ni se désactiver, ni changer ses propres rôles, et le dernier administrateur ou le dernier Responsable actif ne peut être ni désactivé ni privé de ce rôle.

### Journal d’audit

![Journal d’audit](guide/img/40-admin-journal-audit.png)

Chaque événement : date, acteur, action, ressource, résultat (succès, échec, refus), adresse IP. Filtres par période, acteur, action et résultat ; **Exporter en CSV**. Le journal ne contient jamais de contenu médical et ne peut être ni modifié ni effacé, y compris par l’administrateur.

### Santé du système

![Santé du système](guide/img/40-admin-etat-systeme.png)

État de l’API, de la base, du service IA, d’Ollama et du serveur mail, version déployée, **date de la dernière sauvegarde** (et résultat de sa restauration de contrôle), modèle de prévision des absences. **Actualiser l’état** relance les contrôles. Sauvegarde et restauration se font sur le serveur : `make backup`, `make restore` ([procédure](backup-restore.md)).

## 6. Questions fréquentes

| Question                                       | Réponse                                                                                                                   |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Je ne vois pas une application ou un bouton.   | Votre rôle n’a pas ce droit (cahier §3.2). Demandez à l’administrateur si votre rôle est le bon.                          |
| « Cette fiche a été modifiée par … »           | Quelqu’un a enregistré la même fiche avant vous. Rechargez, puis refaites votre modification.                             |
| Je dois corriger une consultation finalisée.   | **Ajouter un avenant** : l’original reste intact.                                                                         |
| Je dois corriger une facture émise.            | **Émettre un avoir** (médecin ou responsable), puis une nouvelle facture.                                                 |
| L’assistant IA ne répond pas.                  | Continuez sans lui : vos notes sont conservées. Prévenez l’administrateur (Santé du système).                             |
| « L’assistant traite déjà une autre demande. » | Une génération à la fois : réessayez dans un instant.                                                                     |
| Le badge de risque d’absence est-il fiable ?   | C’est une prévision statistique entraînée sur l’historique ; elle aide à prioriser les rappels, sans jamais rien décider. |
| Mes données restent-elles au cabinet ?         | Oui : l’application et l’assistant IA tournent sur le serveur du cabinet, sans service en ligne.                          |
