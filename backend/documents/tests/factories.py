import hashlib

import factory
from factory.django import DjangoModelFactory

from accounts.models import Role
from accounts.tests.factories import UserFactory
from documents.models import Document
from patients.tests.factories import PatientFactory

PDF_BYTES = b"%PDF-1.7\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n"


class AttachmentFactory(DjangoModelFactory[Document]):
    class Meta:
        model = Document

    patient = factory.SubFactory(PatientFactory)
    type = "attachment"
    title = "Bilan sanguin"
    file_name = "bilan.pdf"
    media_type = "application/pdf"
    content = PDF_BYTES
    size = len(PDF_BYTES)
    sha256 = hashlib.sha256(PDF_BYTES).hexdigest()
    author = factory.SubFactory(UserFactory, role=Role.MEDECIN)
