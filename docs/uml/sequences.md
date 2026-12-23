# Diagrammes de séquence (L-03)

Quatre scénarios où l’ordre des échanges porte une règle de gestion. Nginx, point d’entrée unique (TLS), relaie `/api` à Django : il est omis des diagrammes.

## 1. Réserver un créneau, y compris en simultané (EF-26, EF-27, RG-08 à RG-11, CA-03)

```mermaid
sequenceDiagram
    actor S as Secrétaire
    participant A as Angular
    participant D as Django
    participant P as PostgreSQL

    S->>A: choisit patient, médecin, type et heure
    A->>D: POST /api/appointments
    D->>D: vérifie le droit (matrice §3.2), patient actif, durée
    D->>P: lit horaires, pauses, fermetures
    alt créneau passé, hors horaires ou fermé (RG-09, RG-10)
        D->>P: cherche les 3 prochains créneaux libres
        D-->>A: 409 et 3 suggestions
        A-->>S: affiche les 3 créneaux proposés
    else créneau ouvert
        D->>P: INSERT rendez-vous (transaction)
        alt chevauchement médecin ou patient (RG-08, RG-11)
            P-->>D: contrainte d’exclusion violée
            D->>P: cherche les 3 prochains créneaux libres
            D-->>A: 409 slot_conflict et 3 suggestions
            A-->>S: affiche les 3 créneaux proposés
        else créneau libre
            D->>P: INSERT historique « Planifié » (RG-12)
            D-->>A: 201 rendez-vous
            A-->>S: rendez-vous affiché dans l’agenda
        end
    end
```

C’est la base qui tranche : deux requêtes simultanées passent toutes deux les contrôles de Django, mais une seule insertion est acceptée. Si PostgreSQL détecte un interblocage entre elles, Django rejoue l’écriture (3 fois au plus) et obtient le 409.

## 2. Générer un brouillon SOAP (IA-F1, IA-01 à IA-07, RG-19)

```mermaid
sequenceDiagram
    actor M as Médecin
    participant A as Angular
    participant D as Django
    participant F as Service IA (FastAPI)
    participant O as Ollama
    participant P as PostgreSQL

    M->>A: « Générer le brouillon »
    A->>D: POST /api/consultations/{id}/ai/soap-draft (notes)
    D->>D: vérifie rôle, auteur et statut brouillon
    D->>D: masque nom, CIN, téléphone et e-mail (IA-05)
    D->>F: POST notes masquées, âge, sexe (X-Service-Token)
    F->>O: prompt versionné, sortie JSON contrainte
    O-->>F: réponse
    opt réponse hors schéma (IA-02)
        F->>O: une seule nouvelle tentative
        O-->>F: réponse
    end
    alt brouillon valide
        F->>F: vérifie les constantes et les consignes suspectes (RG-15, IA-09)
        F-->>D: 200 brouillon et métadonnées
        D->>P: trace AICall et audit, sans contenu (IA-07)
        D-->>A: 200 brouillon
        A-->>M: sections proposées à côté des notes
        M->>A: accepte, modifie ou rejette chaque section
        A->>D: PATCH /api/consultations/{id} (sections acceptées, version)
        D->>P: enregistre le brouillon de consultation
    else Ollama arrêté, délai dépassé ou sortie invalide (IA-04)
        F-->>D: 503, 504 ou 502
        D->>P: trace l’échec
        D-->>A: erreur maîtrisée
        A-->>M: « Assistant indisponible, vos notes sont conservées. »
    end
```

Rien n’est écrit dans la consultation avant l’action du médecin.

## 3. Valider une ordonnance avec une allergie (EF-40, EF-41, RG-17, RG-18)

```mermaid
sequenceDiagram
    actor M as Médecin
    participant A as Angular
    participant D as Django
    participant P as PostgreSQL

    M->>A: « Valider l’ordonnance »
    A->>D: POST /api/prescriptions/{id}/validate (version)
    D->>P: verrouille l’ordonnance et le patient
    D->>P: lit les lignes et les allergies actives
    D->>D: compare DCI et classe aux allergies
    alt allergie sans justification
        D-->>A: 409 et alertes
        A-->>M: alerte bloquante
        M->>A: corrige la ligne, ou justifie (10 caractères au moins)
        A->>D: PATCH /api/prescriptions/{id}
        D->>P: enregistre la ligne et audite la dérogation, sans le texte
        A->>D: POST /api/prescriptions/{id}/validate (nouvelle version)
    end
    D->>P: attribue le numéro ORD-AAAA-NNNNN
    D->>P: statut « Validée », traitements en cours, audit
    D-->>A: 200 ordonnance validée
    M->>A: « Télécharger le PDF »
    A->>D: GET /api/prescriptions/{id}/pdf
    D->>P: audite l’impression (EF-43)
    D-->>A: PDF
```

## 4. Émettre une facture et l’encaisser (EF-46 à EF-48, RG-20 à RG-24, CA-10)

```mermaid
sequenceDiagram
    actor S as Secrétaire
    participant A as Angular
    participant D as Django
    participant P as PostgreSQL

    S->>A: « Émettre la facture »
    A->>D: POST /api/invoices/{id}/issue (version)
    D->>P: BEGIN, verrouille la facture
    D->>P: verrouille le compteur de l’année (SELECT FOR UPDATE)
    P-->>D: numéro suivant
    D->>D: recalcule le total (RG-20)
    D->>P: enregistre FAC-AAAA-NNNNN et l’audit, COMMIT
    D-->>A: 200 facture émise, immuable (RG-21)

    S->>A: enregistre un paiement
    A->>D: POST /api/invoices/{id}/payments
    D->>P: verrouille la facture, relit le reste à payer
    alt montant supérieur au reste (RG-23)
        D-->>A: 400 overpayment
    else montant accepté
        D->>P: INSERT paiement, recalcule le statut (RG-24), audit
        D-->>A: 201 paiement
        A-->>S: « Partiellement payée » ou « Payée »
    end
```

Le compteur reste verrouillé jusqu’à la fin de la transaction : si l’émission échoue, le numéro est rendu et la suite reste sans trou (RG-22).
