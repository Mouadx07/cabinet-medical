# Guide d’installation — MediCAB (L-11)

Ce guide installe MediCAB sur le poste ou le serveur du cabinet, de zéro jusqu’à la première connexion. Il complète le [README](../README.md) (référence des commandes) et la [procédure de sauvegarde et restauration](backup-restore.md).

L’application tourne entièrement **en local** : aucune donnée ne quitte la machine, l’assistant IA compris (Ollama sur l’hôte, D-29).

## 1. Machine

|              | Minimum                                                                                        | Recommandé                                                     |
| ------------ | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Système      | Windows 10/11 avec Docker Desktop (WSL 2), ou Linux avec Docker Engine                         | Windows 11 ou Ubuntu 24.04 LTS                                 |
| Processeur   | 4 cœurs x86-64                                                                                 | 8 cœurs ; carte NVIDIA facultative (dictée et IA plus rapides) |
| Mémoire      | 16 Go                                                                                          | 32 Go                                                          |
| Disque libre | 25 Go (images Docker ≈ 6 Go, modèle IA ≈ 3 Go, modèle de dictée ≈ 1,6 Go, base et sauvegardes) | 50 Go SSD                                                      |
| Réseau       | Aucun accès Internet nécessaire après l’installation                                           | —                                                              |

Ports utilisés sur la machine : **443** et **80** (application ; 80 redirige vers 443), **127.0.0.1:8025** (Mailpit, e-mails de démonstration), et **127.0.0.1:3000** (Grafana) si la supervision facultative est activée. Ils doivent être libres. Rien d’autre n’est publié (D-28, D-66).

## 2. Logiciels à installer

### Windows

1. **Docker Desktop** : <https://www.docker.com/products/docker-desktop/>, moteur WSL 2, puis le démarrer.
2. **Git** avec Git Bash : `winget install Git.Git`, puis `git config --global core.autocrlf input` (fins de ligne LF, indispensables aux scripts).
3. **make** : `winget install ezwinports.make` (D-26), puis ouvrir un nouveau terminal.
4. **Ollama** (assistant IA local) : `winget install Ollama.Ollama`.
5. Facultatif : **mkcert** pour un certificat HTTPS reconnu par le navigateur : `winget install FiloSottile.mkcert`.

### Linux (Ubuntu / Debian)

```bash
sudo apt install git make
# Docker Engine et le plugin Compose : https://docs.docker.com/engine/install/ubuntu/
curl -fsSL https://ollama.com/install.sh | sh
```

Les commandes suivantes se lancent dans **Git Bash** sous Windows, dans un terminal sous Linux.

## 3. Modèle d’IA

```bash
ollama pull ministral-3:3b
```

C’est le modèle retenu par l’évaluation (D-64, [rapport](reports/evaluation-ia.md)). Ollama doit tourner (sous Windows il démarre avec la session ; sous Linux, service `ollama`). Sans Ollama l’application fonctionne, seul l’assistant affiche « Assistant indisponible » (IA-04).

Sans Ollama natif, un conteneur facultatif existe : `docker compose --profile ollama up -d`, puis `OLLAMA_BASE_URL=http://ollama:11434` dans `.env`.

## 4. Installer et démarrer

```bash
git clone https://github.com/Mouadx07/cabinet-medical.git medicab
cd medicab
git checkout main
make up
```

`make up` :

1. crée `.env` à partir de `.env.example` et génère une valeur aléatoire pour chaque secret vide (`DJANGO_SECRET_KEY`, `POSTGRES_PASSWORD`, `AI_SERVICE_TOKEN`, `BACKUP_PASSPHRASE`, `GRAFANA_ADMIN_PASSWORD`), sans jamais écraser une valeur existante ;
2. construit les images (10 à 20 minutes la première fois) ;
3. démarre la pile et attend que chaque service soit sain.

À la fin : `MediCAB : https://localhost`. Au premier démarrage, le service IA télécharge en arrière-plan le modèle de dictée (`large-v3-turbo`, ≈ 1,6 Go, une seule fois, volume `whisper-models`) ; tant qu’il n’est pas prêt, le bouton de dictée répond « Assistant indisponible ».

**Carte NVIDIA.** Si `nvidia-smi` fonctionne sur l’hôte, `make up` ajoute automatiquement `infra/compose/gpu.yml` (dictée en CUDA). Forcer : `make up GPU=1` ou `make up GPU=0`.

## 5. Données de démonstration et prévision des absences

```bash
make seed            # données fictives déterministes : 5 comptes, 200 patients, 3 mois d’activité
make train-noshow    # entraîne la prévision des absences (EF-74) sur ces données
```

Comptes et mot de passe de démonstration : voir le [README](../README.md#données-de-démonstration). **Hors démonstration**, changer `DEMO_PASSWORD` dans `.env` avant `make seed`, ou ne pas lancer `make seed` et créer les comptes réels depuis l’application « Utilisateurs » (administrateur technique).

## 6. Certificat HTTPS

Par défaut Nginx génère un certificat auto-signé : le navigateur affiche un avertissement à accepter une fois. Pour un certificat reconnu sur ce poste (D-27) :

```bash
mkcert -install
mkcert -cert-file infra/certs/cert.pem -key-file infra/certs/key.pem localhost 127.0.0.1 ::1
make up
```

Pour un accès depuis les autres postes du cabinet, ajouter le nom ou l’adresse IP du serveur à la commande `mkcert`, à `DJANGO_ALLOWED_HOSTS` et à `APP_ORIGIN` dans `.env`, puis `make up` ; installer l’autorité mkcert (`mkcert -CAROOT`) sur chaque poste.

## 7. Vérifier l’installation

| Contrôle                                                                                      | Résultat attendu                                                                                                                                       |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| https://localhost                                                                             | Écran « Connexion »                                                                                                                                    |
| https://localhost/api/health                                                                  | `{"status": "ok", …}`                                                                                                                                  |
| Connexion `admin@medicab.test` → Tableaux de bord                                             | « Santé du système » : chaque service « Opérationnel » (API, base, service IA, Ollama, serveur mail), version déployée, date de la dernière sauvegarde |
| Connexion `dr.benali@medicab.test` → une consultation en brouillon → « Générer le brouillon » | Brouillon SOAP en moins d’une minute (selon la machine)                                                                                                |
| `make backup` puis `make restore`                                                             | Rapport « RÉUSSIE » (CA-08)                                                                                                                            |

## 8. Réglages (`.env`)

Ne modifier que ces valeurs ; après chaque changement : `make up`.

| Variable                                           | Défaut                              | Rôle                                                                                                         |
| -------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `DEMO_PASSWORD`                                    | valeur de démonstration             | Mot de passe des comptes créés par `make seed`                                                               |
| `SEED_TODAY`                                       | vide (aujourd’hui)                  | Jour de référence des données de démonstration (`AAAA-MM-JJ`)                                                |
| `DJANGO_ALLOWED_HOSTS`, `APP_ORIGIN`               | `localhost`, `https://localhost`    | Nom d’accès au serveur (voir § 6)                                                                            |
| `OLLAMA_MODEL`                                     | `ministral-3:3b`                    | Modèle de l’assistant (D-64)                                                                                 |
| `OLLAMA_BASE_URL`                                  | `http://host.docker.internal:11434` | Adresse d’Ollama                                                                                             |
| `WHISPER_MODEL`                                    | `large-v3-turbo`                    | Modèle de dictée : `small`, `medium` ou `large-v3-turbo` (D-62)                                              |
| `AI_DEVICE`                                        | `auto`                              | `auto`, `cpu` ou `cuda`                                                                                      |
| `NOSHOW_THRESHOLD_MEDIUM`, `NOSHOW_THRESHOLD_HIGH` | `0.10`, `0.25`                      | Seuils « moyen » / « élevé » de la prévision des absences                                                    |
| `BACKUP_PASSPHRASE`                                | générée                             | Phrase de chiffrement des sauvegardes : **la conserver hors de la machine** ([procédure](backup-restore.md)) |

Les secrets (`DJANGO_SECRET_KEY`, `POSTGRES_PASSWORD`, `AI_SERVICE_TOKEN`, `BACKUP_PASSPHRASE`) sont générés une fois ; ne jamais les communiquer ni committer `.env`.

## 9. Exploitation courante

| Besoin                                         | Commande                                                                        |
| ---------------------------------------------- | ------------------------------------------------------------------------------- |
| Arrêter / redémarrer                           | `make down` / `make up` (les données sont conservées dans les volumes Docker)   |
| Journaux                                       | `make logs`                                                                     |
| Sauvegarde chiffrée (avant chaque mise à jour) | `make backup` → `backups/medicab-<date>.dump.gpg`                               |
| Restauration vérifiée dans un conteneur isolé  | `make restore` ([procédure, RTO ≤ 1 h](backup-restore.md))                      |
| Mise à jour                                    | `make backup`, `git pull`, `make up` (les migrations s’appliquent au démarrage) |
| Rappels e-mail tout de suite                   | `make reminders` (sinon chaque jour à 18 h)                                     |
| Ré-entraîner la prévision des absences         | `make train-noshow`                                                             |
| Supervision facultative (Prometheus, Grafana)  | `make up MONITORING=1` ([README](../README.md#supervision-enf-26-optionnelle))  |

## 10. Problèmes fréquents

| Symptôme                                           | Cause et solution                                                                                                                                   |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `make up` : « port is already allocated »          | Un autre logiciel utilise le port 443 ou 80 (IIS, Skype, autre pile Docker) : l’arrêter, puis `make up`.                                            |
| `make: command not found`                          | Installer make (§ 2) et ouvrir un nouveau terminal.                                                                                                 |
| `bad interpreter` ou `\r` dans un script           | Fins de ligne CRLF : `git config --global core.autocrlf input`, puis recloner.                                                                      |
| Avertissement de certificat                        | Normal avec le certificat auto-signé ; voir § 6.                                                                                                    |
| « Assistant indisponible »                         | Ollama arrêté ou modèle absent : `ollama list`, `ollama pull ministral-3:3b`. État détaillé : Tableaux de bord → Santé du système (administrateur). |
| « L’assistant traite déjà une autre demande »      | Une seule génération à la fois sur processeur (D-61) : réessayer après quelques secondes.                                                           |
| Dictée indisponible juste après l’installation     | Le modèle de dictée se télécharge en arrière-plan (≈ 1,6 Go, une seule fois) : patienter quelques minutes.                                          |
| Brouillon IA très lent                             | Machine sans carte graphique ; voir les mesures du [rapport d’évaluation](reports/evaluation-ia.md).                                                |
| « Prévision indisponible : aucun modèle entraîné » | Lancer `make train-noshow` après `make seed`.                                                                                                       |
| Session expirée                                    | Après 30 minutes d’inactivité (avertissement 2 minutes avant, EF-04) ; se reconnecter : la saisie en cours est conservée.                           |
