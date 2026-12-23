# Diagrammes UML et schéma relationnel (L-03)

Les diagrammes décrivent l’application livrée (`v1.1.0`) et sont écrits en [Mermaid](https://mermaid.js.org/) : GitHub les affiche directement, et ils se relisent et se comparent comme du code.

| Document                                    | Contenu                                                                   | Source dans le code                                 |
| ------------------------------------------- | ------------------------------------------------------------------------- | --------------------------------------------------- |
| [Cas d’utilisation](cas-utilisation.md)     | Ce que chaque rôle peut faire                                             | cahier §3.2, `backend/common/permissions_matrix.py` |
| [Classes](classes.md)                       | Entités métier, attributs principaux, opérations et associations          | `backend/*/models.py`, `backend/*/services.py`      |
| [Séquences](sequences.md)                   | Réservation en conflit, brouillon SOAP, ordonnance avec allergie, facture | `backend/*/services.py`, `ai-service/app/soap.py`   |
| [États](etats.md)                           | Cycle de vie d’un rendez-vous, puis des documents verrouillés             | `backend/scheduling/services.py` (`TRANSITIONS`)    |
| [Schéma relationnel](schema-relationnel.md) | Tables, colonnes, clés et contraintes PostgreSQL                          | migrations Django                                   |

Le cahier (§11) reste la référence des entités ; ces diagrammes le détaillent sans le contredire.
