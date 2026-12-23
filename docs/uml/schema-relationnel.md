# Schéma relationnel (L-03)

PostgreSQL 16. Les 33 tables métier, réparties en cinq domaines ; une table d’un autre domaine apparaît sans ses colonnes. « NULL » marque une colonne facultative. Les tables techniques de Django (`auth_*`, `django_*`) et de la liste de révocation des jetons (`token_blacklist_*`) ne sont pas dessinées.

Pour alléger les diagrammes, les colonnes communes aux entités versionnées ne sont pas répétées : `created_at`, `updated_at` (`timestamptz`), `created_by_id`, `updated_by_id` (clés étrangères facultatives vers `accounts_user`) et `version` (verrouillage optimiste, RG-26).

## Comptes et audit

```mermaid
erDiagram
    accounts_user ||--o{ accounts_passwordhistory : user_id
    accounts_user ||--o| accounts_userpreference : user_id
    accounts_user |o--o{ audit_auditevent : actor_id
    accounts_user ||--o{ audit_internalnote : author_id
    accounts_user {
        varchar password
        timestamptz last_login "NULL"
        uuid id PK
        varchar email UK
        varchar first_name
        varchar last_name
        varchar phone
        varchar_array roles
        boolean is_active
        boolean must_change_password
        smallint failed_login_attempts
        timestamptz locked_until "NULL"
        timestamptz failed_login_first_at "NULL"
    }
    accounts_passwordhistory {
        bigint id PK
        uuid user_id FK
        varchar password_hash
        timestamptz created_at
    }
    accounts_userpreference {
        uuid user_id PK, FK
        varchar theme
        timestamptz updated_at
    }
    audit_auditevent {
        bigint id PK
        uuid actor_id FK "NULL"
        varchar actor_role
        varchar action
        varchar resource_type
        varchar resource_id
        timestamptz created_at
        inet ip "NULL"
        varchar request_id
        varchar result
        jsonb details
    }
    audit_internalnote {
        uuid id PK
        uuid author_id FK
        varchar resource_type
        varchar resource_id
        text text
        timestamptz created_at
    }
    common_yearlycounter {
        bigint id PK
        varchar key
        smallint year
        integer last_value
    }
```

## Patients et dossier médical

```mermaid
erDiagram
    patients_patient |o--o{ patients_patient : merged_into_id
    patients_patient ||--o{ records_antecedent : patient_id
    patients_patient ||--o{ records_allergy : patient_id
    patients_patient ||--o{ records_currenttreatment : patient_id
    prescriptions_prescriptionline |o--o{ records_currenttreatment : prescription_line_id
    patients_patient ||--o{ documents_document : patient_id
    consultations_consultation |o--o{ documents_document : consultation_id
    accounts_user ||--o{ documents_document : author_id
    patients_patient {
        uuid id PK
        varchar file_number UK
        varchar last_name
        varchar first_name
        varchar sex
        date birth_date
        varchar cin UK "NULL"
        varchar phone
        varchar email
        varchar address
        varchar city
        varchar emergency_contact_name
        varchar emergency_contact_phone
        varchar coverage_organism
        varchar registration_number
        boolean is_ald
        boolean reminder_consent
        varchar status
        uuid merged_into_id FK "NULL"
        text search_text
    }
    records_antecedent {
        uuid id PK
        uuid patient_id FK
        boolean is_archived
        varchar type
        varchar label
        date date "NULL"
        text remark
    }
    records_allergy {
        uuid id PK
        uuid patient_id FK
        boolean is_archived
        varchar substance
        varchar dci_or_class
        varchar type
        varchar reaction
        varchar severity
    }
    records_currenttreatment {
        uuid id PK
        uuid patient_id FK
        boolean is_archived
        varchar medication
        varchar dosage
        date start_date
        date end_date "NULL"
        uuid prescription_line_id FK "NULL"
    }
    documents_document {
        uuid id PK
        uuid patient_id FK
        uuid consultation_id FK "NULL"
        varchar type
        varchar title
        varchar file_name
        varchar media_type
        integer size
        varchar sha256
        bytea content
        uuid author_id FK
        varchar status
        varchar number UK "NULL"
        text body
        varchar purpose
        varchar recipient
        date leave_start "NULL"
        smallint leave_days "NULL"
    }
```

## Agenda et paramètres du cabinet

```mermaid
erDiagram
    accounts_user |o--o{ settings_app_closure : doctor_id
    settings_app_act |o--o{ settings_app_appointmenttype : default_act_id
    settings_app_act ||--o{ settings_app_reimbursementrule : act_id
    accounts_user ||--o| settings_app_doctorprofile : user_id
    patients_patient ||--o{ scheduling_appointment : patient_id
    accounts_user ||--o{ scheduling_appointment : doctor_id
    settings_app_appointmenttype ||--o{ scheduling_appointment : type_id
    scheduling_appointment ||--o{ scheduling_appointmentstatushistory : appointment_id
    accounts_user |o--o{ scheduling_appointmentstatushistory : changed_by_id
    settings_app_clinicsettings {
        uuid id PK
        boolean singleton
        varchar name
        varchar address
        varchar phone
        text document_mentions
        bytea logo "NULL"
        varchar logo_type
    }
    settings_app_openinghours {
        uuid id PK
        smallint weekday UK
        boolean is_open
        time start "NULL"
        time end "NULL"
        time break_start "NULL"
        time break_end "NULL"
    }
    settings_app_closure {
        uuid id PK
        varchar kind
        date start_date
        date end_date
        varchar reason
        uuid doctor_id FK "NULL"
        boolean is_active
    }
    settings_app_act {
        uuid id PK
        varchar code UK
        varchar label
        numeric price
        boolean is_active
    }
    settings_app_appointmenttype {
        uuid id PK
        varchar label UK
        smallint default_duration
        varchar color
        uuid default_act_id FK "NULL"
        boolean is_active
    }
    settings_app_reimbursementrule {
        uuid id PK
        uuid act_id FK
        varchar organism
        numeric base
        numeric rate
        numeric ald_rate
        boolean to_verify
        boolean is_active
    }
    settings_app_doctorprofile {
        uuid id PK
        uuid user_id FK, UK
        varchar inpe
        bytea signature "NULL"
        varchar signature_type
        bytea stamp "NULL"
        varchar stamp_type
    }
    scheduling_appointment {
        uuid id PK
        uuid patient_id FK
        uuid doctor_id FK
        uuid type_id FK
        timestamptz start
        timestamptz end
        varchar reason
        varchar status
        varchar cancel_reason
        timestamptz arrived_at "NULL"
        timestamptz called_at "NULL"
        timestamptz reminder_sent_for "NULL"
    }
    scheduling_appointmentstatushistory {
        bigint id PK
        uuid appointment_id FK
        varchar from_status
        varchar to_status
        uuid changed_by_id FK "NULL"
        timestamptz changed_at
    }
```

## Consultations, ordonnances et IA

```mermaid
erDiagram
    patients_patient ||--o{ consultations_consultation : patient_id
    accounts_user ||--o{ consultations_consultation : doctor_id
    scheduling_appointment |o--o| consultations_consultation : appointment_id
    consultations_consultation ||--o{ consultations_amendment : consultation_id
    accounts_user ||--o{ consultations_amendment : author_id
    consultations_consultation ||--o{ prescriptions_prescription : consultation_id
    accounts_user ||--o{ prescriptions_prescription : doctor_id
    prescriptions_prescription |o--o{ prescriptions_prescription : renewed_from_id
    prescriptions_medication |o--o{ prescriptions_prescriptionline : medication_id
    prescriptions_prescription ||--o{ prescriptions_prescriptionline : prescription_id
    accounts_user ||--o{ prescriptions_prescriptiontemplate : doctor_id
    prescriptions_medication |o--o{ prescriptions_templateline : medication_id
    prescriptions_prescriptiontemplate ||--o{ prescriptions_templateline : template_id
    accounts_user ||--o{ ai_gateway_aicall : user_id
    consultations_consultation |o--o{ ai_gateway_aicall : consultation_id
    consultations_consultation {
        uuid id PK
        uuid patient_id FK
        uuid doctor_id FK
        uuid appointment_id FK, UK "NULL"
        timestamptz date
        varchar status
        timestamptz finalized_at "NULL"
        text visit_reason
        text anamnesis
        text examination
        text diagnosis
        varchar icd10_code
        text plan
        smallint systolic "NULL"
        smallint diastolic "NULL"
        smallint heart_rate "NULL"
        numeric temperature "NULL"
        numeric weight "NULL"
        numeric height "NULL"
        numeric bmi "NULL"
        smallint spo2 "NULL"
        numeric glycemia "NULL"
        jsonb ai_sections
    }
    consultations_amendment {
        uuid id PK
        uuid consultation_id FK
        text text
        varchar motive
        uuid author_id FK
    }
    prescriptions_medication {
        uuid id PK
        varchar brand_name
        varchar dci
        varchar therapeutic_class
        varchar form
        varchar strength
        boolean is_active
    }
    prescriptions_prescription {
        uuid id PK
        uuid consultation_id FK
        uuid doctor_id FK
        varchar status
        varchar number UK "NULL"
        timestamptz validated_at "NULL"
        timestamptz cancelled_at "NULL"
        varchar cancel_reason
        uuid renewed_from_id FK "NULL"
    }
    prescriptions_prescriptionline {
        uuid id PK
        smallint position
        uuid medication_id FK "NULL"
        varchar label
        varchar dosage
        varchar form
        varchar posology
        smallint duration_days "NULL"
        smallint quantity
        uuid prescription_id FK
        text override_justification
    }
    prescriptions_prescriptiontemplate {
        uuid id PK
        uuid doctor_id FK
        varchar name
        boolean is_archived
    }
    prescriptions_templateline {
        uuid id PK
        smallint position
        uuid medication_id FK "NULL"
        varchar label
        varchar dosage
        varchar form
        varchar posology
        smallint duration_days "NULL"
        smallint quantity
        uuid template_id FK
    }
    ai_gateway_aicall {
        uuid id PK
        uuid user_id FK
        uuid consultation_id FK "NULL"
        varchar feature
        varchar model
        varchar model_version
        varchar prompt_version
        integer duration_ms
        integer prompt_tokens "NULL"
        integer completion_tokens "NULL"
        smallint attempts "NULL"
        varchar result
        timestamptz created_at
    }
```

## Facturation

```mermaid
erDiagram
    patients_patient ||--o{ billing_invoice : patient_id
    consultations_consultation |o--o{ billing_invoice : consultation_id
    billing_invoice ||--o{ billing_invoiceline : invoice_id
    settings_app_act ||--o{ billing_invoiceline : act_id
    billing_invoice ||--o{ billing_payment : invoice_id
    accounts_user ||--o{ billing_payment : received_by_id
    billing_invoice ||--o{ billing_creditnote : invoice_id
    billing_invoice ||--o{ billing_refund : invoice_id
    billing_creditnote ||--o| billing_refund : credit_note_id
    accounts_user ||--o{ billing_refund : refunded_by_id
    billing_invoice {
        uuid id PK
        uuid patient_id FK
        uuid consultation_id FK "NULL"
        varchar number UK "NULL"
        varchar status
        timestamptz issued_at "NULL"
        varchar discount_type
        numeric discount_value
        numeric subtotal
        numeric discount
        numeric total
        numeric credited
        numeric paid
        numeric remaining
        boolean is_archived
    }
    billing_invoiceline {
        uuid id PK
        uuid invoice_id FK
        smallint position
        uuid act_id FK
        varchar label
        smallint quantity
        numeric unit_price
        numeric amount
    }
    billing_payment {
        uuid id PK
        uuid invoice_id FK
        numeric amount
        varchar mode
        date paid_on
        uuid received_by_id FK
        varchar reference
    }
    billing_creditnote {
        uuid id PK
        uuid invoice_id FK
        varchar number UK
        numeric amount
        varchar reason
        timestamptz issued_at
    }
    billing_refund {
        uuid id PK
        uuid invoice_id FK
        uuid credit_note_id FK, UK
        numeric amount
        varchar mode
        date refunded_on
        uuid refunded_by_id FK
    }
```

## Contraintes portées par la base

Les règles critiques tiennent même si le code applicatif se trompe.

| Règle                                      | Table                                    | Mécanisme                                                                                          |
| ------------------------------------------ | ---------------------------------------- | -------------------------------------------------------------------------------------------------- |
| RG-08 Pas de chevauchement pour un médecin | `scheduling_appointment`                 | Contrainte d’exclusion `appointment_no_doctor_overlap` (`btree_gist`), rendez-vous annulés ignorés |
| RG-11 Pas de chevauchement pour un patient | `scheduling_appointment`                 | Contrainte d’exclusion `appointment_no_patient_overlap`                                            |
| RG-05 CIN unique si renseignée             | `patients_patient`                       | `UNIQUE`, `NULL` accepté, chaîne vide refusée (`patient_cin_null_not_blank`)                       |
| RG-14 Une consultation par rendez-vous     | `consultations_consultation`             | `UNIQUE (appointment_id)`                                                                          |
| RG-15 Constantes plausibles                | `consultations_consultation`             | Contraintes `CHECK` par constante (`consultation_*_range`)                                         |
| RG-22 Numérotation sans trou               | `common_yearlycounter`                   | Ligne unique par clé et année, verrouillée jusqu’à la fin de la transaction                        |
| RG-20 Total cohérent                       | `billing_invoice`                        | `CHECK` `invoice_total_formula`, `invoice_balance_formula`                                         |
| RG-23 Paiement positif                     | `billing_payment`                        | `CHECK` `payment_amount_positive`                                                                  |
| RG-28 Journal inaltérable                  | `audit_auditevent`, `audit_internalnote` | Déclencheur qui refuse `UPDATE` et `DELETE`                                                        |
| RG-16 Avenants en ajout seul               | `consultations_amendment`                | Même déclencheur                                                                                   |
| D-69 Rôles autorisés                       | `accounts_user`                          | `CHECK` `accounts_user_roles_valid` : six combinaisons (D-69)                                      |
| EF-14 Recherche sans accents               | `patients_patient`                       | Déclencheur qui calcule `search_text`, extensions `unaccent` et `pg_trgm`                          |

Au total : 2 contraintes d’exclusion, 10 contraintes d’unicité nommées et 69 contraintes de validation, en plus des clés primaires, des clés étrangères et des colonnes `UNIQUE`.
