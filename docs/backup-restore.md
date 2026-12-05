# Sauvegarde et restauration de la base MediCAB

Procédure de sauvegarde et de restauration (livrable L-10). Exigences couvertes : ENF-24, ENF-25 et CA-08. Le périmètre est celui de D-56 : MediCAB tourne comme environnement de démonstration, donc les sauvegardes sont prises à la demande. Il n’y a ni tâche planifiée à 02:00 ni job de sauvegarde nocturne dans la CI.

| Exigence                                                                                        | Mise en œuvre                                                                                      |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| ENF-24 : `pg_dump` chiffré à la demande et avant chaque déploiement                             | `make backup` (`scripts/backup.sh`)                                                                |
| ENF-25 : restauration testée et documentée dans un environnement isolé, remise en service ≤ 1 h | `make restore` (`scripts/restore.sh`) et la procédure de remise en service (§ 4)                   |
| CA-08 : une sauvegarde est restaurée dans un environnement isolé, avec procédure et rapport     | Rapport écrit par `make restore`. Exemple : [`reports/restore-check.md`](reports/restore-check.md) |

## 1. Prérequis

- La pile est démarrée (`make up`) pour `make backup` et pour la remise en service. `make restore` n’a besoin que de Docker.
- `gpg` est installé. Il est fourni par Git Bash sous Windows et par le paquet `gnupg` sous Linux.
- `BACKUP_PASSPHRASE` est renseignée dans `.env` (`make up` la génère).

> **Conservez la phrase secrète hors de la machine** (gestionnaire de mots de passe de l’équipe). Sans elle, aucune sauvegarde ne peut être déchiffrée. Si `.env` est perdu avec le disque, les sauvegardes deviennent inutilisables. Ne la changez pas sans refaire une sauvegarde : les anciennes sauvegardes restent chiffrées avec l’ancienne phrase.

## 2. Sauvegarder : `make backup`

À lancer **avant chaque déploiement** (mise à jour de la pile, `make seed`, démonstration), quand l’application est au repos.

```sh
make backup
```

Ce que fait la commande :

1. `pg_dump --format=custom` s’exécute dans le conteneur `postgres` de la pile.
2. Le résultat passe directement dans `gpg --symmetric --cipher-algo AES256`, avec `BACKUP_PASSPHRASE`. Le dump en clair n’est jamais écrit sur le disque, et la phrase secrète ne figure jamais dans une ligne de commande.
3. La commande écrit trois fichiers dans `backups/`. Ce dossier est ignoré par git : on n’y versionne jamais de données.
   - `medicab-<AAAAMMJJTHHMMSSZ>.dump.gpg` : la sauvegarde chiffrée.
   - `….dump.gpg.sha256` : son empreinte SHA-256.
   - `….dump.gpg.counts.tsv` : le nombre de lignes de chaque table, qui sert de référence au contrôle de restauration. Il ne contient que des nombres, aucune donnée clinique.
4. Le nombre de lignes est relevé avant et après le dump. S’il a changé, la base a été modifiée pendant la sauvegarde. Les fichiers sont alors supprimés et la commande échoue : relancez-la quand l’application est au repos.

Le dossier `backups/` est monté en lecture seule dans le conteneur `backend`. La carte « Dernière sauvegarde » du lanceur administrateur et l’état du système (EF-56) affichent donc la date de la dernière sauvegarde, ainsi que le verdict de sa vérification par `make restore`.

Copiez ensuite les trois fichiers hors de la machine (clé USB, stockage de l’équipe). Une sauvegarde qui reste sur le même disque ne protège pas d’une panne de ce disque.

## 3. Vérifier une sauvegarde : `make restore`

```sh
make restore                                              # la sauvegarde la plus récente de backups/
make restore BACKUP=backups/medicab-20261205T164137Z.dump.gpg
make restore REPORT=docs/reports/restore-check.md         # rapport à un autre endroit
```

La commande ne touche **jamais** à la base de la pile. Elle procède ainsi :

1. Elle compare l’empreinte SHA-256 du fichier avec celle du `.sha256`. Un fichier altéré est refusé.
2. Elle démarre un conteneur PostgreSQL jetable : même image que la pile (`medicab/postgres:local`, construite par `make up`), **sans réseau** (`--network none`) et sans volume. Le conteneur est supprimé à la fin, même en cas d’échec.
3. Elle déchiffre la sauvegarde et l’envoie directement à `pg_restore --exit-on-error`. Une erreur arrête la restauration, et une mauvaise phrase secrète fait échouer la commande.
4. Elle compte les lignes de chaque table restaurée, les compare à l’inventaire `.counts.tsv`, puis écrit le rapport `….dump.gpg.restore.md`.

Le rapport donne l’empreinte, l’environnement isolé, la durée (comparée au RTO d’une heure), le contrôle table par table et le verdict **RÉUSSIE** ou **ÉCHEC**. La commande se termine en erreur (code 1) dès qu’une table manque ou que son nombre de lignes diffère.

Pour CA-08, lancez `make restore` après chaque sauvegarde importante et gardez le rapport avec la sauvegarde.

## 4. Remise en service à partir d’une sauvegarde (ENF-25, RTO ≤ 1 h)

À suivre quand la base de la pile est perdue ou corrompue. Les commandes se lancent dans Git Bash, depuis la racine du dépôt, avec la pile démarrée. Comptez 10 à 15 minutes pour la base de démonstration, bien en dessous du RTO d’une heure.

L’ancienne base n’est **jamais supprimée** : elle est renommée, ce qui permet de revenir en arrière (RG-27).

```sh
# 0. Choisir la sauvegarde et la vérifier (verdict RÉUSSIE obligatoire).
BACKUP=backups/medicab-20261205T164137Z.dump.gpg
make restore BACKUP=$BACKUP
export MSYS_NO_PATHCONV=1

# 1. Si la base actuelle est encore lisible, la sauvegarder aussi (make backup).
#    Puis arrêter l'application : plus aucune connexion à la base.
docker compose stop nginx backend

# 2. Restaurer dans une nouvelle base du serveur de la pile.
docker compose exec -T postgres sh -c 'createdb -U "$POSTGRES_USER" medicab_restauree'
gpg --batch --quiet --no-symkey-cache --pinentry-mode loopback \
    --passphrase-file <(grep '^BACKUP_PASSPHRASE=' .env | cut -d= -f2- | tr -d '\r') \
    --decrypt "$BACKUP" |
  docker compose exec -T postgres sh -c \
    'pg_restore --exit-on-error --no-owner -U "$POSTGRES_USER" -d medicab_restauree'

# 3. Échanger les bases : l'ancienne est conservée sous medicab_avant_restauration.
docker compose exec -T postgres sh -c 'psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres \
  -c "ALTER DATABASE \"$POSTGRES_DB\" RENAME TO medicab_avant_restauration" \
  -c "ALTER DATABASE medicab_restauree RENAME TO \"$POSTGRES_DB\""'

# 4. Vider le cache (Redis) et redémarrer l'application.
docker compose restart redis
make up
```

Vérifications après la remise en service :

- `make up` se termine avec tous les services sains, et `https://localhost/api/health` répond.
- Une connexion avec un compte de démonstration fonctionne. La liste des patients et l’agenda du jour s’affichent.
- `make backup`, puis `make restore` : le nombre de lignes de chaque table est identique à celui du rapport de la sauvegarde restaurée.

Pour revenir en arrière, arrêtez `nginx` et `backend`. Renommez la base courante (par exemple en `medicab_restauree_rejetee`), puis renommez `medicab_avant_restauration` en `medicab` avec la même commande qu’à l’étape 3. Relancez enfin `make up`. Une fois la remise en service validée, l’ancienne base reste en place jusqu’à la décision du responsable technique. Elle n’est pas supprimée par la procédure.
