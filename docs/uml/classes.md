# Diagrammes de classes (L-03)

Les entités métier héritent de `BaseModel`, sauf les journaux et traces. Les opérations montrées sont les fonctions de `services.py` de chaque application : la logique métier n’est ni dans les vues ni dans les modèles. Les colonnes complètes sont dans le [schéma relationnel](schema-relationnel.md).

## Socle et comptes

```mermaid
classDiagram
    class BaseModel {
        <<abstract>>
        +UUID id
        +datetime created_at
        +datetime updated_at
        +User created_by
        +User updated_by
        +int version
    }
    class User {
        +string email
        +string first_name
        +string last_name
        +Role[] roles
        +bool is_active
        +bool must_change_password
        +datetime locked_until
        +has_role(role) bool
    }
    class Role {
        <<enumeration>>
        MEDECIN
        SECRETAIRE
        RESPONSABLE
        ADMIN
    }
    class DoctorProfile {
        +string inpe
        +bytes signature
        +bytes stamp
    }
    class PasswordHistory {
        +string password_hash
        +datetime created_at
    }
    class UserPreference {
        +string theme
    }
    class AuditEvent {
        <<ajout seul>>
        +string actor_role
        +string action
        +string resource_type
        +string resource_id
        +string result
        +json details
    }
    class InternalNote {
        <<ajout seul>>
        +string resource_type
        +string resource_id
        +string text
    }
    BaseModel <|-- User
    BaseModel <|-- DoctorProfile
    User "1" --> "1..2" Role : roles
    User "1" -- "0..1" DoctorProfile : profil
    User "1" *-- "0..*" PasswordHistory : 3 dernières
    User "1" -- "0..1" UserPreference
    User "0..1" -- "0..*" AuditEvent : acteur
    User "1" -- "0..*" InternalNote : auteur
```

## Patients et dossier médical

```mermaid
classDiagram
    class Patient {
        +string file_number
        +string last_name
        +string first_name
        +date birth_date
        +string cin
        +string coverage_organism
        +string registration_number
        +bool is_ald
        +bool reminder_consent
        +PatientStatus status
        +create_patient()
        +merge_patients()
        +find_duplicates()
    }
    class RecordEntry {
        <<abstract>>
        +bool is_archived
    }
    class Antecedent {
        +string type
        +string label
        +date date
        +string remark
    }
    class Allergy {
        +string substance
        +string dci_or_class
        +string type
        +string reaction
        +string severity
    }
    class CurrentTreatment {
        +string medication
        +string dosage
        +date start_date
        +date end_date
    }
    class Document {
        +string type
        +string title
        +string number
        +string media_type
        +int size
        +bytes content
        +string status
    }
    RecordEntry <|-- Antecedent
    RecordEntry <|-- Allergy
    RecordEntry <|-- CurrentTreatment
    Patient "1" -- "0..*" RecordEntry : dossier
    Patient "1" -- "0..*" Document : documents
    Patient "0..1" <-- "0..*" Patient : fusionné dans
    Consultation "0..1" -- "0..*" Document : émis pendant
    PrescriptionLine "0..1" -- "0..*" CurrentTreatment : origine
```

## Agenda et paramètres

```mermaid
classDiagram
    class Appointment {
        +datetime start
        +datetime end
        +string reason
        +AppointmentStatus status
        +string cancel_reason
        +datetime arrived_at
        +datetime called_at
        +create_appointment()
        +update_appointment()
        +change_status()
        +free_slots()
    }
    class AppointmentStatus {
        <<enumeration>>
        Planifié
        Confirmé
        Arrivé
        En consultation
        Terminé
        Annulé
        Absent
    }
    class AppointmentStatusHistory {
        <<ajout seul>>
        +string from_status
        +string to_status
        +datetime changed_at
    }
    class AppointmentType {
        +string label
        +int default_duration
        +string color
        +bool is_active
    }
    class Act {
        +string code
        +string label
        +decimal price
        +bool is_active
    }
    class ReimbursementRule {
        +string organism
        +decimal base
        +decimal rate
        +decimal ald_rate
        +bool to_verify
    }
    class OpeningHours {
        +int weekday
        +time start
        +time end
        +time break_start
        +time break_end
    }
    class Closure {
        +string kind
        +date start_date
        +date end_date
        +string reason
    }
    class ClinicSettings {
        <<une seule ligne>>
        +string name
        +string address
        +string phone
        +bytes logo
    }
    Patient "1" -- "0..*" Appointment
    User "1" -- "0..*" Appointment : médecin
    Appointment --> AppointmentStatus
    Appointment "1" *-- "1..*" AppointmentStatusHistory : historique
    AppointmentType "1" -- "0..*" Appointment
    Act "0..1" -- "0..*" AppointmentType : acte par défaut
    Act "1" *-- "0..*" ReimbursementRule
    User "0..1" -- "0..*" Closure : congé du médecin
```

## Consultations, ordonnances et IA

```mermaid
classDiagram
    class Consultation {
        +datetime date
        +string visit_reason
        +string anamnesis
        +string examination
        +string diagnosis
        +string plan
        +int systolic
        +int diastolic
        +decimal temperature
        +decimal bmi
        +string[] ai_sections
        +ConsultationStatus status
        +datetime finalized_at
        +finalize()
        +generate_soap_draft()
    }
    class Amendment {
        <<ajout seul>>
        +string text
        +string motive
    }
    class Prescription {
        +string number
        +PrescriptionStatus status
        +datetime validated_at
        +string cancel_reason
        +allergy_alerts()
        +validate()
        +cancel()
        +renew()
    }
    class LineContent {
        <<abstract>>
        +int position
        +string label
        +string dosage
        +string form
        +string posology
        +int duration_days
        +int quantity
    }
    class PrescriptionLine {
        +string override_justification
    }
    class TemplateLine
    class PrescriptionTemplate {
        +string name
        +bool is_archived
    }
    class Medication {
        +string brand_name
        +string dci
        +string therapeutic_class
        +string form
        +string strength
    }
    class AICall {
        <<sans contenu clinique>>
        +string feature
        +string model
        +string prompt_version
        +int duration_ms
        +string result
    }
    Patient "1" -- "0..*" Consultation
    User "1" -- "0..*" Consultation : médecin auteur
    Appointment "0..1" -- "0..1" Consultation
    Consultation "1" *-- "0..*" Amendment : avenants
    Consultation "1" -- "0..*" Prescription
    Consultation "0..1" -- "0..*" AICall
    Prescription "1" *-- "0..*" PrescriptionLine
    Prescription "0..1" <-- "0..*" Prescription : renouvelle
    PrescriptionTemplate "1" *-- "0..*" TemplateLine
    User "1" -- "0..*" PrescriptionTemplate : favoris
    LineContent <|-- PrescriptionLine
    LineContent <|-- TemplateLine
    Medication "0..1" -- "0..*" LineContent
```

Une ordonnance brouillon peut être vide ; il faut au moins une ligne pour la valider (RG-17).

## Facturation

```mermaid
classDiagram
    class Invoice {
        +string number
        +InvoiceStatus status
        +datetime issued_at
        +string discount_type
        +decimal discount_value
        +decimal subtotal
        +decimal total
        +decimal credited
        +decimal paid
        +decimal remaining
        +create_draft()
        +issue()
        +record_payment()
        +issue_credit_note()
    }
    class InvoiceStatus {
        <<enumeration>>
        Brouillon
        Émise
        Partiellement payée
        Payée
        Annulée
    }
    class InvoiceLine {
        +int position
        +string label
        +int quantity
        +decimal unit_price
        +decimal amount
    }
    class Payment {
        +decimal amount
        +PaymentMode mode
        +date paid_on
        +string reference
    }
    class CreditNote {
        +string number
        +decimal amount
        +string reason
        +datetime issued_at
    }
    class Refund {
        +decimal amount
        +PaymentMode mode
        +date refunded_on
    }
    class YearlyCounter {
        +string key
        +int year
        +int last_value
        +next_value()
    }
    Patient "1" -- "0..*" Invoice
    Consultation "0..1" -- "0..*" Invoice : au plus une non annulée
    Invoice --> InvoiceStatus
    Invoice "1" *-- "0..*" InvoiceLine
    Act "1" -- "0..*" InvoiceLine
    Invoice "1" *-- "0..*" Payment
    Invoice "1" *-- "0..*" CreditNote
    CreditNote "1" -- "0..1" Refund : remboursement
    Invoice ..> YearlyCounter : numéro FAC
    CreditNote ..> YearlyCounter : numéro AV
```
