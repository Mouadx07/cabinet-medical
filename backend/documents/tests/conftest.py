# The medical-record fixtures (doctor, patient, clients) are shared with the records tests.
from records.tests.conftest import client_for, doctor, doctor_client, patient

__all__ = ["client_for", "doctor", "doctor_client", "patient"]
