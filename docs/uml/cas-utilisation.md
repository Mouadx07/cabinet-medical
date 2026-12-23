# Diagrammes de cas d’utilisation (L-03)

Mermaid n’a pas de notation « cas d’utilisation » : un acteur est un rectangle, un cas une forme arrondie, et le cadre délimite le système. Les droits suivent la matrice du cahier (§3.2). Un compte peut cumuler Médecin et Responsable, ou Secrétaire et Responsable (D-69) : il a alors les cas des deux acteurs.

## Vue d’ensemble

```mermaid
flowchart LR
    med["Médecin"]
    sec["Secrétaire"]
    resp["Responsable du cabinet"]
    adm["Administrateur technique"]

    subgraph medicab["MediCAB"]
        auth(["S’authentifier (EF-01 à EF-07)"])
        pat(["Gérer les fiches patients (EF-12 à EF-18)"])
        rdv(["Gérer l’agenda et la salle d’attente (EF-25 à EF-32)"])
        dossier(["Tenir le dossier médical (EF-19 à EF-24)"])
        consult(["Réaliser une consultation (EF-33 à EF-38)"])
        ordo(["Prescrire et émettre des documents (EF-39 à EF-44)"])
        fact(["Facturer et encaisser (EF-46 à EF-51)"])
        avoir(["Émettre un avoir (EF-49)"])
        tdb(["Consulter son tableau de bord (EF-52 à EF-56)"])
        param(["Paramétrer le cabinet (EF-45, EF-60 à EF-62)"])
        audit(["Lire le journal d’audit (EF-59)"])
        users(["Gérer les comptes (EF-08 à EF-11)"])
    end

    med --- auth
    med --- pat
    med --- rdv
    med --- dossier
    med --- consult
    med --- ordo
    med --- fact
    med --- avoir
    med --- tdb
    sec --- auth
    sec --- pat
    sec --- rdv
    sec --- fact
    sec --- tdb
    auth --- resp
    avoir --- resp
    tdb --- resp
    param --- resp
    audit --- resp
    auth --- adm
    tdb --- adm
    audit --- adm
    users --- adm
```

Le Responsable lit aussi l’agenda et les factures, sans les modifier.

## Médecin : de la consultation à l’ordonnance

```mermaid
flowchart LR
    med["Médecin"]
    ollama["Ollama (modèle local)"]

    subgraph systeme["MediCAB"]
        appeler(["Appeler le patient (EF-31)"])
        demarrer(["Démarrer une consultation (EF-33)"])
        saisir(["Saisir constantes et notes (EF-34, EF-35)"])
        dicter(["Dicter les notes (IA-F2)"])
        brouillon(["Générer un brouillon SOAP (IA-F1)"])
        synthese(["Générer la synthèse du dossier (IA-F3)"])
        accepter(["Accepter, modifier ou rejeter une section (RG-19)"])
        finaliser(["Finaliser la consultation (EF-37)"])
        avenant(["Ajouter un avenant (RG-16)"])
        prescrire(["Saisir une ordonnance (EF-39)"])
        allergie(["Contrôler les allergies (EF-40)"])
        outre(["Passer outre avec justification (RG-18)"])
        valider(["Valider et éditer le PDF (EF-41)"])
    end

    med --- appeler
    med --- demarrer
    med --- saisir
    med --- finaliser
    med --- avenant
    med --- prescrire
    med --- valider
    appeler -. "inclut" .-> demarrer
    dicter -. "étend" .-> saisir
    brouillon -. "étend" .-> saisir
    synthese -. "étend" .-> saisir
    brouillon -. "inclut" .-> accepter
    valider -. "inclut" .-> allergie
    outre -. "étend" .-> allergie
    brouillon --- ollama
    synthese --- ollama
```

## Secrétaire : de l’accueil à l’encaissement

```mermaid
flowchart LR
    sec["Secrétaire"]
    mail["Serveur de messagerie"]

    subgraph systeme["MediCAB"]
        creer(["Créer une fiche patient (EF-12)"])
        doublon(["Détecter un doublon (EF-13)"])
        reserver(["Créer ou déplacer un rendez-vous (EF-26, EF-28)"])
        dispo(["Contrôler la disponibilité (EF-27)"])
        annuler(["Annuler un rendez-vous avec motif (EF-29)"])
        arrivee(["Marquer l’arrivée (EF-31)"])
        cloturer(["Clôturer la journée (EF-32)"])
        facturer(["Créer et émettre une facture (EF-46)"])
        payer(["Enregistrer un paiement (EF-48)"])
        amo(["Simuler le remboursement AMO (EF-64)"])
        rappel(["Envoyer les rappels de la veille (EF-66)"])
    end

    sec --- creer
    sec --- reserver
    sec --- annuler
    sec --- arrivee
    sec --- cloturer
    sec --- facturer
    sec --- payer
    sec --- amo
    creer -. "inclut" .-> doublon
    reserver -. "inclut" .-> dispo
    creer -. "étend" .-> reserver
    rappel --- mail
```

L’envoi des rappels est déclenché chaque jour à 18 h par le planificateur (Celery), sans action de la secrétaire.
