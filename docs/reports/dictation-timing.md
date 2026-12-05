# Dictée vocale — mesure du temps de transcription (IA-10, T-51)

**Exigence IA-10 :** transcription en moins de 1,5 × la durée de l’audio ; audio jamais stocké.

## Mesure du 5 décembre 2026

| Fichier (fictif)                                               | Audio  | Transcription | Ratio | Verdict |
| -------------------------------------------------------------- | ------ | ------------- | ----- | ------- |
| `dictee-15s.wav`                                               | 10,9 s | 2,4 s         | 0,22  | OK      |
| `dictee-45s.wav`                                               | 44,2 s | 9,4 s         | 0,21  | OK      |
| `dictee-45s.wav`, de bout en bout (Django → ai-service Docker) | 44,2 s | 9,1 s         | 0,21  | OK      |

- **Modèle :** faster-whisper `small` (1.2.1, ctranslate2 4.9.2), français, `beam_size=5`, filtre VAD.
- **Matériel :** PC de développement Windows 11, processeur 12 threads, **sans GPU** → `cpu` / `int8`
  (détection `AI_DEVICE=auto`). La machine de référence (8 cœurs, 16 Go, sans GPU) dispose de
  moins de threads : la marge reste large (ratio ≈ 0,2 contre 1,5 autorisé).
- **Audio :** deux dictées médicales fictives lues par la voix française de Windows (Hortense).
  Le premier passage, qui charge le modèle, n’est pas compté.
- **Commande (reproductible) :**

  ```
  cd ai-service
  python -m eval.dictation_timing dictee-15s.wav dictee-45s.wav --model-dir <dossier> --download
  ```

  Le dernier cas passe par l’API réelle (`POST /api/consultations/{id}/ai/transcribe`, compte médecin
  de démonstration, transaction annulée) : la durée vient du journal `whisper_transcribe`.

## Observations

- **Threads :** 4 par défaut (`WHISPER_CPU_THREADS`). Avec un thread par vCPU (12), Docker sous WSL2
  sursouscrit les cœurs : 11 s d’audio en 20,9 s (8 threads : 14,9 s ; 6 : 3,6 s ; 4 : 2,5 s ;
  2 : 2,4 s). La première version, à 12 threads, dépassait le délai de 120 s sur 44 s d’audio.

- Une dictée dure au plus 60 s (D-59) : au pire 90 s de transcription autorisées, sous les délais de
  la chaîne (ai-service 120 s, Django 130 s, gunicorn et nginx 150 s).
- Qualité : les phrases courantes et les chiffres (« 145 sur 92 », « 5 mg ») sont bien reconnus ;
  certains termes médicaux rares sont déformés avec une voix de synthèse (« amlodipine »,
  « céphalées »). Le texte inséré est enregistré par la sauvegarde automatique comme une saisie :
  le médecin le relit et le corrige dans le champ avant de finaliser.
- Le modèle est chargé en arrière-plan dès qu’il est présent (au démarrage ou à la fin du
  téléchargement) : la première dictée après `make up` ne paie pas le chargement.
- Une dictée arrêtée automatiquement à 60 s dure un peu plus (minuterie, remplissage du
  conteneur) : le service accepte 2 s de marge au-delà de 60 s.
- Les noms de fichiers sont indicatifs : `dictee-15s.wav` dure 10,9 s.
