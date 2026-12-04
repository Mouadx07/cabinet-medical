"""Demonstration medication catalog (cahier §11 Médicament, Annexe B: 50 medications).

Common general-practice generics: (DCI, therapeutic class, form, dosage). No brand names: the
catalog is fictitious reference data, not a drug database. The class is what RG-18 matches
against an allergy entered as a class (e.g. « Pénicillines » blocks amoxicillin).

Loaded by the data migration `0002_medication_catalog` and again by `manage.py seed`; both are
idempotent (an existing (DCI, form, dosage) is left as it is).
"""

from typing import Any

CATALOG: tuple[tuple[str, str, str, str], ...] = (
    # Anti-infectives
    ("Amoxicilline", "Pénicillines", "gélule", "500 mg"),
    ("Amoxicilline", "Pénicillines", "comprimé", "1 g"),
    ("Amoxicilline", "Pénicillines", "poudre pour suspension buvable", "250 mg/5 ml"),
    ("Amoxicilline + acide clavulanique", "Pénicillines", "comprimé", "1 g/125 mg"),
    ("Azithromycine", "Macrolides", "comprimé", "500 mg"),
    ("Clarithromycine", "Macrolides", "comprimé", "500 mg"),
    ("Céfuroxime", "Céphalosporines", "comprimé", "500 mg"),
    ("Ciprofloxacine", "Fluoroquinolones", "comprimé", "500 mg"),
    (
        "Sulfaméthoxazole + triméthoprime",
        "Sulfamides antibactériens",
        "comprimé",
        "800 mg/160 mg",
    ),
    ("Métronidazole", "Nitro-imidazolés", "comprimé", "500 mg"),
    ("Fluconazole", "Antifongiques azolés", "gélule", "150 mg"),
    # Pain, fever, inflammation
    ("Paracétamol", "Antalgiques non opioïdes", "comprimé", "500 mg"),
    ("Paracétamol", "Antalgiques non opioïdes", "comprimé", "1 g"),
    ("Paracétamol", "Antalgiques non opioïdes", "suspension buvable", "2,4 %"),
    ("Ibuprofène", "AINS", "comprimé", "400 mg"),
    ("Diclofénac", "AINS", "comprimé", "50 mg"),
    ("Kétoprofène", "AINS", "gélule", "100 mg"),
    ("Acide acétylsalicylique", "AINS", "comprimé", "500 mg"),
    ("Tramadol", "Antalgiques opioïdes", "gélule", "50 mg"),
    ("Prednisolone", "Corticoïdes", "comprimé orodispersible", "20 mg"),
    # Digestive
    ("Oméprazole", "Inhibiteurs de la pompe à protons", "gélule", "20 mg"),
    ("Ésoméprazole", "Inhibiteurs de la pompe à protons", "comprimé", "40 mg"),
    ("Dompéridone", "Antiémétiques", "comprimé", "10 mg"),
    ("Métoclopramide", "Antiémétiques", "comprimé", "10 mg"),
    ("Phloroglucinol", "Antispasmodiques", "comprimé", "80 mg"),
    ("Lopéramide", "Antidiarrhéiques", "gélule", "2 mg"),
    # Cardiovascular and metabolic
    ("Amlodipine", "Inhibiteurs calciques", "comprimé", "5 mg"),
    ("Amlodipine", "Inhibiteurs calciques", "comprimé", "10 mg"),
    ("Énalapril", "IEC", "comprimé", "20 mg"),
    ("Périndopril", "IEC", "comprimé", "5 mg"),
    ("Losartan", "ARA II", "comprimé", "50 mg"),
    ("Hydrochlorothiazide", "Diurétiques thiazidiques", "comprimé", "25 mg"),
    ("Bisoprolol", "Bêtabloquants", "comprimé", "5 mg"),
    ("Acide acétylsalicylique", "Antiagrégants plaquettaires", "comprimé", "100 mg"),
    ("Atorvastatine", "Statines", "comprimé", "20 mg"),
    ("Rosuvastatine", "Statines", "comprimé", "10 mg"),
    ("Metformine", "Biguanides", "comprimé", "850 mg"),
    ("Metformine", "Biguanides", "comprimé", "1000 mg"),
    ("Gliclazide", "Sulfamides hypoglycémiants", "comprimé à libération modifiée", "60 mg"),
    ("Lévothyroxine", "Hormones thyroïdiennes", "comprimé", "50 µg"),
    # Respiratory and allergy
    ("Salbutamol", "Bêta-2 agonistes", "suspension pour inhalation", "100 µg/dose"),
    ("Budésonide", "Corticoïdes inhalés", "suspension pour inhalation", "200 µg/dose"),
    ("Desloratadine", "Antihistaminiques H1", "comprimé", "5 mg"),
    ("Cétirizine", "Antihistaminiques H1", "comprimé", "10 mg"),
    ("Ambroxol", "Mucolytiques", "sirop", "30 mg/5 ml"),
    ("Carbocistéine", "Mucolytiques", "sirop", "5 %"),
    # Other
    ("Sulfate ferreux", "Antianémiques", "comprimé", "80 mg"),
    ("Acide folique", "Vitamines", "comprimé", "5 mg"),
    ("Colécalciférol", "Vitamines", "solution buvable", "200 000 UI"),
    ("Sertraline", "Antidépresseurs ISRS", "gélule", "50 mg"),
)


def load_catalog(medication_model: Any) -> int:
    """Create the missing catalog entries; returns how many were created.

    Takes the model class so the data migration can pass its historical model.
    """
    created = 0
    for dci, therapeutic_class, form, strength in CATALOG:
        _, was_created = medication_model.objects.get_or_create(
            dci=dci,
            form=form,
            strength=strength,
            defaults={"therapeutic_class": therapeutic_class},
        )
        created += int(was_created)
    return created
