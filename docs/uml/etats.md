# Diagrammes d’états (L-03)

## Rendez-vous (cahier §6.7, RG-12, RG-13)

```mermaid
stateDiagram-v2
    state "Planifié" as planifie
    state "Confirmé" as confirme
    state "Arrivé" as arrive
    state "En consultation" as consultation
    state "Terminé" as termine
    state "Annulé" as annule
    state "Absent" as absent

    [*] --> planifie : créer (EF-26)
    planifie --> confirme : confirmer, ou marquer arrivé
    confirme --> arrive : marquer arrivé / heure d’arrivée
    arrive --> consultation : appeler / heure d’appel
    consultation --> termine : finaliser la consultation (D-47)
    planifie --> annule : annuler [motif saisi]
    confirme --> annule : annuler [motif saisi]
    planifie --> absent : marquer absent [heure de début passée]
    confirme --> absent : marquer absent [heure de début passée]
    termine --> [*]
    annule --> [*]
    absent --> [*]
```

- Marquer « Arrivé » un rendez-vous encore « Planifié » le confirme au passage : les **deux** transitions sont enregistrées dans l’historique.
- Terminé, Annulé et Absent sont définitifs (RG-13). Toute autre transition est refusée : HTTP 409 `invalid_transition`.
- « Annulé » libère le créneau aussitôt : les contraintes d’exclusion de la base ignorent cet état.
- Chaque transition écrit une ligne d’historique avec l’auteur et l’heure (RG-12, EF-30).

## Documents verrouillés

Une fois sorti de l’état « Brouillon », le contenu d’un document ne se modifie plus (RG-16, RG-17, RG-21).

### Consultation

```mermaid
stateDiagram-v2
    state "Brouillon" as brouillon
    state "Finalisée" as finalisee
    [*] --> brouillon : démarrer (EF-33)
    brouillon --> brouillon : enregistrer, accepter une section IA
    brouillon --> finalisee : finaliser (EF-37)
    finalisee --> finalisee : ajouter un avenant (RG-16)
    finalisee --> [*]
```

### Ordonnance

```mermaid
stateDiagram-v2
    state "Brouillon" as brouillon
    state "Validée" as validee
    state "Annulée" as annulee
    [*] --> brouillon : créer ou renouveler (EF-39, EF-44)
    brouillon --> validee : valider [au moins une ligne, allergies traitées] / numéro ORD
    brouillon --> annulee : annuler [motif]
    validee --> annulee : annuler [motif]
    annulee --> [*]
```

### Facture

```mermaid
stateDiagram-v2
    state "Brouillon" as brouillon
    state "Émise" as emise
    state "Partiellement payée" as partielle
    state "Payée" as payee
    state "Annulée" as annulee
    [*] --> brouillon : créer (EF-46)
    brouillon --> emise : émettre [au moins une ligne] / numéro FAC
    emise --> partielle : paiement inférieur au reste
    emise --> payee : paiement du reste
    partielle --> payee : paiement du reste
    emise --> annulee : avoir total (RG-25)
    partielle --> annulee : avoir total et remboursement
    payee --> annulee : avoir total et remboursement
    annulee --> [*]
```

Le statut d’une facture est recalculé par le serveur à chaque paiement et à chaque avoir (RG-24). Un avoir partiel peut donc aussi solder une facture partiellement payée.
