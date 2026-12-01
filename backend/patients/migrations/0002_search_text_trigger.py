"""EF-14: accent- and case-insensitive search (unaccent) served by the trigram index.

`search_text` = lower(unaccent(last name, first name, file number, CIN, phone in its stored
form and in the other national form: +212 6… ↔ 06…)). A BEFORE trigger keeps it in step on
every insert and update — including bulk ones — so Python never computes it.
"""

from django.db import migrations

CREATE = r"""
CREATE OR REPLACE FUNCTION patients_patient_search_text() RETURNS trigger AS $$
DECLARE
    other_phone text := '';
BEGIN
    IF NEW.phone LIKE '+212%' THEN
        other_phone := '0' || substr(NEW.phone, 5);
    ELSIF NEW.phone LIKE '0%' THEN
        other_phone := '+212' || substr(NEW.phone, 2);
    END IF;
    NEW.search_text := lower(public.unaccent(concat_ws(' ',
        NEW.last_name, NEW.first_name, NEW.file_number, NEW.cin, NEW.phone, other_phone
    )));
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER patients_patient_search_text
BEFORE INSERT OR UPDATE ON patients_patient
FOR EACH ROW EXECUTE FUNCTION patients_patient_search_text();
"""

DROP = """
DROP TRIGGER IF EXISTS patients_patient_search_text ON patients_patient;
DROP FUNCTION IF EXISTS patients_patient_search_text();
"""


class Migration(migrations.Migration):
    dependencies = [("patients", "0001_initial")]

    operations = [migrations.RunSQL(CREATE, DROP)]
