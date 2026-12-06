# Dictation benchmark (`make eval-dictation`, D-62)

Five short, **fictitious** French consultation dictations used to compare the Whisper models
(`small`, `medium`, `large-v3-turbo`) on word error rate (WER) and speed (IA-10: transcription
time ≤ 1.5 × the audio length). The reference texts are in `cases.json`; the recordings
`d01.webm` … `d05.webm` sit next to it. **They are the owner's voice: `.gitignore` keeps
them out of git; never commit them.**

## Recording the five files

1. Open `recorder.html` (this folder) in Chrome or Edge, straight from the disk. It captures
   the microphone exactly like the « Dicter » button of MediCAB (mono, echo cancellation, noise
   suppression, automatic gain, Opus 32 kbit/s) and downloads `dNN.webm` when you stop. Nothing
   is sent over the network.
2. For each case, click « Enregistrer », read the text below **once, at your normal dictation
   pace**, in a quiet room, then click « Arrêter ». Read numbers and abbreviations the way you
   would dictate them (« TA à quinze neuf », « SpO2 », « HbA1c »…); punctuation is not read.
3. Move the five downloaded files into `ai-service/eval/dictation/`. Other formats
   (`.ogg`, `.wav`, `.m4a`, `.mp4`) work too, as long as the name is the case id.
4. Run `make eval-dictation` (all three models) or `make eval-dictation MODELS=small,medium`.
   Models absent from the `whisper-models` volume are downloaded once (≈ 0.5 to 1.6 GB each).

## Texts to read

| Id  | Theme                              | Text                                                                                                                                                                                                                            |
| --- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| d01 | Constantes et abréviations         | Patiente de 58 ans suivie pour HTA. TA à 15/9, FC à 88 par minute, SpO2 à 97 %, IMC à 31. Céphalées occipitales le matin depuis deux semaines, pas de troubles visuels.                                                         |
| d02 | Prescription                       | Je prescris amlodipine 10 mg, un comprimé le matin, et bisoprolol 2,5 mg, un comprimé le soir, pendant trois mois. Contrôle de la tension par MAPA avant la prochaine consultation.                                             |
| d03 | Examen clinique                    | Auscultation cardiaque : souffle systolique au foyer aortique. Auscultation pulmonaire : crépitants aux deux bases. Œdèmes des membres inférieurs prenant le godet, dyspnée d'effort.                                           |
| d04 | Bilan biologique                   | Diabète de type 2 sous metformine 1000 mg deux fois par jour, glycémie à jeun à 1,45 g/l. Je demande une NFS, un ionogramme sanguin, une créatininémie avec DFG, une HbA1c, un bilan lipidique et une TSH.                      |
| d05 | Pédiatrie, vocabulaire hors prompt | Enfant de 4 ans, fièvre à 38,7 depuis hier, otalgie droite. Otoscopie : tympan droit bombé et congestif, otite moyenne aiguë. Amoxicilline 80 mg par kilo et par jour en deux prises pendant huit jours, paracétamol si fièvre. |

d01–d04 use words of the dictation prompt (`ai-service/prompts/dictation_v1.txt`) and words it
does not contain (bisoprolol, crépitants, DFG, TSH…); d05 is almost entirely outside it, to
check that the prompt helps without overfitting.

## What the report says

`make eval-dictation` runs inside the ai-service image (same code path as `/v1/transcribe`:
device detection, int8 on CPU / float16 on CUDA, VAD, the prompt, 4 CPU threads) and writes
`docs/reports/eval-dictation.md`:

- **WER**: word errors (substitutions + deletions + insertions) / reference words, over the
  five files, after a light normalisation applied to both sides: lower case, punctuation
  removed, `œ` → `oe`, number words up to twenty → digits, `milligrammes` → `mg`, `kilo` → `kg`,
  `pour cent` → `%`, `grammes par litre` → `g/l`, `par minute` → `/min`.
- **Duration ratio**: transcription time / audio length per file (model load excluded:
  the first file is transcribed once more first, not counted); mean and p95.
- **Choice**: the lowest WER among the models whose p95 ratio is ≤ 1.5 (IA-10).

Options: `MODELS=small,medium`, `REPEAT=3` (each file several times, steadier p95),
`PROMPT=off` (without the prompt), `COMPARE_PROMPT=1` (adds a row without the prompt per
model), `SHOW_TEXT=1` (prints each transcript, the texts being fictitious).
