"""Fixed demo data for `manage.py seed` (T-25, Annexe B). Entirely fictitious.

Plain lists only (no sets, no dicts iterated for randomness): the generator draws from them with
a fixed random seed, so the same lists always give the same patients.
"""

from datetime import time
from decimal import Decimal

# E-mail domain of the demo accounts and patients: `.test` is reserved (RFC 2606), it can never
# reach a real mailbox.
DEMO_DOMAIN = "medicab.test"
PATIENT_EMAIL_DOMAIN = "exemple.test"

# (key, e-mail, first name, last name, role, phone, INPE for doctors)
STAFF = [
    ("medecin-1", "dr.benali", "Karim", "Benali", "MEDECIN", "0661234501", "100245678"),
    ("medecin-2", "dr.elidrissi", "Salma", "El Idrissi", "MEDECIN", "0661234502", "100245679"),
    ("secretaire", "secretariat", "Nadia", "Ouazzani", "SECRETAIRE", "0661234503", ""),
    ("responsable", "responsable", "Youssef", "Alaoui", "RESPONSABLE", "0661234504", ""),
    ("admin", "admin", "Rachid", "Tahiri", "ADMIN", "0661234505", ""),
]

CLINIC = {
    "name": "Cabinet médical Al Amal",
    "address": "12, boulevard Zerktouni, 20250 Casablanca",
    "phone": "0522471234",
    "document_mentions": "Médecine générale — consultations sur rendez-vous.",
}

# weekday (0 = lundi) → (start, end, break start, break end); a missing day is closed.
OPENING_HOURS = {
    0: (time(9), time(18), time(12, 30), time(14)),
    1: (time(9), time(18), time(12, 30), time(14)),
    2: (time(9), time(18), time(12, 30), time(14)),
    3: (time(9), time(18), time(12, 30), time(14)),
    4: (time(9), time(18), time(12, 30), time(14, 30)),
    5: (time(9), time(13), None, None),
}

# Annexe B: 10 acts (code, label, price in MAD).
ACTS = [
    ("CS", "Consultation de médecine générale", Decimal("200.00")),
    ("PV", "Première visite", Decimal("250.00")),
    ("CTRL", "Consultation de contrôle", Decimal("100.00")),
    ("VD", "Visite à domicile", Decimal("400.00")),
    ("ECG", "Électrocardiogramme", Decimal("200.00")),
    ("PANS", "Pansement simple", Decimal("80.00")),
    ("INJ", "Injection", Decimal("50.00")),
    ("SUT", "Suture de plaie", Decimal("300.00")),
    ("CERT", "Certificat médical", Decimal("100.00")),
    ("GLY", "Glycémie capillaire", Decimal("40.00")),
]

# EF-64, D-60: default AMO rules, all « À vérifier auprès de l’ANAM ». Base = approximate
# reference tariff of one unit, in MAD (0 = not reimbursed); rates in % (normal, ALD).
REIMBURSEMENT_BASES = {
    "CS": Decimal("80.00"),
    "PV": Decimal("80.00"),
    "CTRL": Decimal("80.00"),
    "VD": Decimal("120.00"),
    "ECG": Decimal("100.00"),
    "PANS": Decimal("30.00"),
    "INJ": Decimal("20.00"),
    "SUT": Decimal("150.00"),
    "CERT": Decimal("0.00"),
    "GLY": Decimal("20.00"),
}
REIMBURSEMENT_RATES = {
    "CNSS": (Decimal("70.00"), Decimal("100.00")),
    "CNOPS": (Decimal("80.00"), Decimal("100.00")),
    "AMO_TADAMON": (Decimal("70.00"), Decimal("100.00")),
}

# EF-61 types (preloaded by settings_app 0002) with their demo default act.
APPOINTMENT_TYPES = [
    ("Première visite", 30, "indigo", "PV"),
    ("Consultation", 20, "teal", "CS"),
    ("Contrôle", 15, "green", "CTRL"),
]

LAST_NAMES = [
    "Alaoui", "Amrani", "Bennani", "Benjelloun", "Berrada", "Chraibi", "El Amrani", "El Fassi",
    "Tazi", "Idrissi", "Lahlou", "Sqalli", "Kettani", "Benkirane", "Ouazzani", "Filali",
    "Naciri", "Bouzidi", "Haddad", "Ziani", "Benali", "Cherkaoui", "Daoudi", "El Khattabi",
    "Fikri", "Ghazali", "Hajji", "Jabri", "Kabbaj", "Lamrani", "Mansouri", "Nejjar", "Ouali",
    "Raji", "Saidi", "Tahiri", "Wahbi", "Yacoubi", "Zouhair", "Belhaj", "Bouazza", "Chakir",
    "El Mansouri", "Essaidi", "Guessous", "Hassani", "Iraqi", "Jaidi", "Karimi", "Lazrak",
    "Mernissi", "Naji", "Rami", "Sebti", "Talbi", "Zemmouri", "Benmoussa", "Ait Ouahi",
    "Boukhari", "Choukri", "Dahbi", "El Ouafi", "Fassi Fihri", "Hamdaoui", "Jamai", "Kadiri",
    "Laraki", "Moutawakil", "Nouri", "Rhazi", "Slaoui", "Tounsi", "Zerouali", "Ait Lahcen",
]  # fmt: skip

FEMALE_FIRST_NAMES = [
    "Fatima", "Khadija", "Aïcha", "Meryem", "Salma", "Nadia", "Imane", "Hanane", "Samira",
    "Laila", "Zineb", "Sanaa", "Hajar", "Kawtar", "Siham", "Nora", "Asmae", "Ghita", "Houda",
    "Wafae", "Latifa", "Malika", "Rachida", "Souad", "Hind", "Yasmine", "Sara", "Rim", "Douae",
    "Chaïmae", "Amina", "Btissam", "Ikram", "Loubna", "Najat", "Fadoua", "Ilham", "Jamila",
    "Khaoula", "Oumaïma",
]  # fmt: skip

MALE_FIRST_NAMES = [
    "Mohammed", "Ahmed", "Youssef", "Hamza", "Omar", "Ali", "Hassan", "Karim", "Mehdi", "Amine",
    "Rachid", "Saïd", "Mustapha", "Abdellah", "Driss", "Khalid", "Hicham", "Anas", "Ayoub",
    "Ilyas", "Othmane", "Reda", "Soufiane", "Tarik", "Yassine", "Zakaria", "Abdelkader",
    "Brahim", "Jamal", "Nabil", "Adil", "Badr", "Fouad", "Ismaïl", "Mourad", "Noureddine",
    "Samir", "Taha", "Walid", "Younes",
]  # fmt: skip

# (city, CIN letter prefixes issued there, weight)
CITIES = [
    ("Casablanca", ["BE", "BK", "BH", "BJ", "BL"], 60),
    ("Mohammédia", ["T", "TA"], 8),
    ("Rabat", ["A", "AB"], 6),
    ("Salé", ["AE"], 4),
    ("Fès", ["C", "CD"], 4),
    ("Marrakech", ["E", "EE"], 4),
    ("Tanger", ["K", "KB"], 3),
    ("Meknès", ["D", "DA"], 3),
    ("Agadir", ["J", "JB"], 3),
    ("Oujda", ["F", "FA"], 2),
    ("Kénitra", ["G", "GA"], 2),
    ("El Jadida", ["M", "MC"], 1),
]

STREETS = [
    "rue Ibn Battouta", "boulevard d’Anfa", "avenue Hassan II", "rue Moulay Youssef",
    "boulevard Mohammed V", "rue Abou Bakr Seddik", "avenue des FAR", "rue Allal Ben Abdellah",
    "boulevard Ghandi", "rue Ahmed Touki", "rue Al Moutanabbi", "avenue Mohammed VI",
    "rue Oued Sebou", "boulevard Al Massira", "rue Ibn Sina", "rue Tarik Ibn Ziad",
]  # fmt: skip

# (organism, weight). D-11: coverage and ALD are administrative data.
COVERAGE = [("CNSS", 40), ("CNOPS", 20), ("AMO_TADAMON", 15), ("NONE", 22), ("OTHER", 3)]

# --- Agenda (T-26, D-49) ---------------------------------------------------------------------

# Share of the free slots that get booked, and the gaps left between appointments (minutes).
BOOKING_RATE = 0.6
GAPS = [10, 15, 20]
# Type mix: (label from APPOINTMENT_TYPES, weight).
TYPE_WEIGHTS = [("Consultation", 6), ("Contrôle", 3), ("Première visite", 1)]
# Administrative reasons only (cahier §3.3, D-11): never a medical detail.
REASONS = [
    "", "Contrôle", "Suivi tension", "Renouvellement d’ordonnance", "Certificat médical",
    "Bilan annuel", "Vaccination", "Résultats d’analyses", "Suivi", "",
]  # fmt: skip
CANCEL_REASONS = [
    "Empêchement du patient", "Patient en voyage", "Rendez-vous reporté par le patient",
    "Indisponibilité du médecin", "Doublon de réservation",
]  # fmt: skip
# Outcome of a past appointment: (status, weight). Only « cancelled » is kept as drawn: a slot
# drawn « done » or « no_show » is then seen or missed by the absence factors of
# `common.seed_agenda` (EF-74, D-65); the weights still fix the draw sequence of the agenda.
OUTCOMES = [("done", 78), ("no_show", 8), ("cancelled", 14)]
CONFIRMED_SHARE = 0.7
# SEED_TODAY: share of the day's appointments already seen, then 1 in consultation, 2 arrived.
TODAY_DONE_SHARE = 0.4
TODAY_ARRIVED = 2

# --- Medical record (T-29, Annexe B « antécédents et allergies ») ---------------------------
# (type, label) — EF-19 lists. `ANTECEDENT_COUNTS` weighs how many lines a patient gets.
ANTECEDENTS = [
    ("medical", "Hypertension artérielle"),
    ("medical", "Diabète de type 2"),
    ("medical", "Asthme"),
    ("medical", "Hypothyroïdie"),
    ("medical", "Dyslipidémie"),
    ("medical", "Migraine"),
    ("surgical", "Appendicectomie"),
    ("surgical", "Cholécystectomie"),
    ("surgical", "Césarienne"),
    ("surgical", "Amygdalectomie"),
    ("family", "Diabète chez la mère"),
    ("family", "Hypertension chez le père"),
    ("family", "Cardiopathie ischémique chez le père"),
    ("habit", "Tabagisme actif"),
    ("habit", "Ancien fumeur"),
    ("habit", "Activité physique régulière"),
    ("habit", "Sédentarité"),
]
ANTECEDENT_COUNTS = [(0, 30), (1, 30), (2, 25), (3, 15)]
# (substance, DCI or class, type, reaction, severity) — EF-20, matched by RG-18 (T-37).
ALLERGIES = [
    ("Pénicilline", "Pénicillines", "drug", "Urticaire généralisée", "severe"),
    ("Amoxicilline", "Pénicillines", "drug", "Éruption cutanée", "moderate"),
    ("Aspirine", "Acide acétylsalicylique", "drug", "Bronchospasme", "severe"),
    ("Ibuprofène", "AINS", "drug", "Œdème des lèvres", "moderate"),
    ("Sulfamides", "Sulfamides antibactériens", "drug", "Éruption cutanée", "moderate"),
    ("Arachide", "", "food", "Œdème de Quincke", "severe"),
    ("Fruits de mer", "", "food", "Urticaire", "moderate"),
    ("Pollens", "", "environment", "Rhinite", "mild"),
    ("Acariens", "", "environment", "Rhinite, conjonctivite", "mild"),
    ("Latex", "", "other", "Eczéma de contact", "mild"),
]
ALLERGY_COUNTS = [(0, 75), (1, 20), (2, 5)]
