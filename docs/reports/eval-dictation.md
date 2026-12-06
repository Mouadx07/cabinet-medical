# Dictée vocale — précision et vitesse par modèle Whisper (D-62, IA-10)

Mesure du 06/12/2026 à 01:24 UTC · 5 dictées fictives, 1 passage(s) · 4 threads CPU · prompt `dictation_v1` · beam 5, VAD, condition_on_previous_text désactivé.

| Modèle         | Matériel |    WER | Ratio moyen | Ratio p95 | IA-10 (p95 ≤ 1,5) |
| -------------- | -------- | -----: | ----------: | --------: | ----------------- |
| small          | cpu/int8 | 34,8 % |        0,26 |      0,32 | OK                |
| medium         | cpu/int8 | 17,7 % |        0,58 |      0,65 | OK                |
| large-v3-turbo | cpu/int8 | 11,6 % |        0,63 |      0,86 | OK                |

## Par fichier (WER · ratio max)

| Fichier | Mots |         small |        medium | large-v3-turbo |
| ------- | ---: | ------------: | ------------: | -------------: |
| d01     |   34 | 29,4 % · 0,32 | 14,7 % · 0,53 |   8,8 % · 0,49 |
| d02     |   30 | 43,3 % · 0,26 | 16,7 % · 0,62 |  10,0 % · 0,59 |
| d03     |   23 | 34,8 % · 0,26 | 17,4 % · 0,65 |   8,7 % · 0,66 |
| d04     |   40 | 15,0 % · 0,21 |  5,0 % · 0,52 |  12,5 % · 0,86 |
| d05     |   37 | 54,1 % · 0,25 | 35,1 % · 0,61 |  16,2 % · 0,56 |

**Modèle retenu : `large-v3-turbo`** — WER le plus bas (11,6 %) parmi les modèles dont le ratio p95 ≤ 1,5 (p95 0,86).

## Transcriptions (textes fictifs)

- small · d01 : Patient de 58 ans suivi pour HTA, TA 15 sur 9, FC 88 par minute, SPO2 à 97 %, IMC à 31. Céphalées au l'hôpital le matin depuis deux semaines, pas de trouble visuel.
- small · d02 : J'ai prescrit amlodipine 10 mg, un comprimé le matin, le bisoprolol 2,7 mg, un comprimé le soir, de pendre trois mois. Contrôle d'attention par MAPA avant l'approcher de consultation.
- small · d03 : Auscultation cardiaque, souffle systolique, offoyé, arctique. Auscultation pulmonaire, crépitant aux deux bases. EDM des membres inférieurs prenant le godet, disponé des forts.
- small · d04 : Diabète de type 2 sous metformine 1000 mg, 2 fois par jour, glycémie à jeûne à 1,45 gramme par litre. Je demande une NFS, une ilgogramme sanguin, une créatininémie avec TFG, une HbA1c ambulance, l'épidique et une TSH.
- small · d05 : En fond de 4 ans, fièvre à 38h37 depuis hier. Autalgie droite, otoscopie, chimpanzee droite tombée et congestif. Autite moyenne egg, amoxiciline, 80.000 g par kilo et par jour on de prise pendant 8 jours par cet amol si fièvre.
- medium · d01 : Patient de 58 ans, suivi pour HTA, TA à 15 sur 9, FC à 88 par minute, SpO2 à 97 %, IMC à 31. Céphalées au hôpital le matin depuis deux semaines, pas de troubles visuels.
- medium · d02 : Je prescris amlodipine 10 mg, un comprimé le matin, le bisoprolol 2,5 mg, un comprimé le soir de pendant trois mois. Contrôle d'attention par MAPA avant la prochaine consultation.
- medium · d03 : Auscultation cardiaque, souffle systolique au foyer aortique, auscultation pulmonaire, crépiton aux deux bases et des membres inférieurs prenant le godet disponibles d'efforts.
- medium · d04 : Diabète de type 2 sous metformine 1000 mg, deux fois par jour, glycémie à jeûne à 1,45 g par litre. Je demande une NFS, un ionogramme sanguin, une créatininémie avec TFG, une HbA1c, un bilan lipidique et une TSH.
- medium · d05 : Enfants de 4 ans, fièvre à 38,7. Depuis hier, autargie droite, autoscopie, tympan droite tombé et congestif, otite moyenne ECG, amoxiciline 80 mg par kg et par jour on déprise pendant 8 jours par acétamol C-fièvre.
- large-v3-turbo · d01 : Patient de 58 ans suivi pour HTA, TA à 15 sur 9, FC à 88 par minute, SPO2 à 97 %, IMC à 31. Céphalées occipitales le matin depuis deux semaines, pas de troubles visuels.
- large-v3-turbo · d02 : Je prescris amlodipine 10 mg, un comprimé le matin, le bisoprolol 2,5 mg, un comprimé le soir, pendant trois mois. Contrôle de l'attention par MAPA avant la prochaine consultation.
- large-v3-turbo · d03 : Auscultation cardiaque, souffle systolique au foyer aortique, auscultation pulmonaire, répitant aux deux bases, EDM des membres inférieurs prenant le godet, dyspnée d'effort.
- large-v3-turbo · d04 : Diabète de type 2 sous metformine 1000 mg 2 fois par jour. Glycémie à jeûne à 1,45 g par litre. Je demande une NFS, un immunogramme sanguin, une créatinémie avec TFG, une HbA1c, un bilan lipidique et une TSH. Merci.
- large-v3-turbo · d05 : Enfant de 4 ans, fièvre à 38,7 depuis hier, otalgie droite, otoscopie, typon droit tombé et congestif, otite moyenne EG, amoxicilline 80 mg par kilo et par jour en déprise pendant 8 jours, paracétamol 6 fièvre.
