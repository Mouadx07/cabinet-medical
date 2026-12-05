# Rapport de restauration MediCAB (CA-08)

| Élément                                                     | Valeur                                                                              |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Date (UTC)                                                  | 2026-12-05 16:45:34                                                                 |
| Sauvegarde                                                  | `medicab-20261205T164137Z.dump.gpg`                                                 |
| Empreinte SHA-256                                           | vérifiée (`d253d0e11f1f5b11dd9ea6d808f8e679a2722840fff04626a121d1c2fecff80f`)       |
| Déchiffrement (gpg AES-256) et `pg_restore --exit-on-error` | réussis                                                                             |
| Environnement isolé                                         | conteneur jetable `postgres:16-alpine`, sans réseau, supprimé après la vérification |
| Tables comparées                                            | 38 (dont 0 en écart)                                                                |
| Lignes dans la sauvegarde                                   | 27721                                                                               |
| Durée de la restauration                                    | 6 s (RTO ≤ 1 h : respecté)                                                          |
| **Verdict**                                                 | **RÉUSSIE**                                                                         |

## Nombre de lignes par table

| Table                                        | Sauvegarde | Restaurée | Contrôle |
| -------------------------------------------- | ---------: | --------: | -------- |
| `public.accounts_passwordhistory`            |        112 |       112 | OK       |
| `public.accounts_user`                       |        108 |       108 | OK       |
| `public.ai_gateway_aicall`                   |          5 |         5 | OK       |
| `public.audit_auditevent`                    |        633 |       633 | OK       |
| `public.audit_internalnote`                  |          0 |         0 | OK       |
| `public.auth_group`                          |          0 |         0 | OK       |
| `public.auth_group_permissions`              |          0 |         0 | OK       |
| `public.auth_permission`                     |        144 |       144 | OK       |
| `public.billing_creditnote`                  |         53 |        53 | OK       |
| `public.billing_invoice`                     |       1697 |      1697 | OK       |
| `public.billing_invoiceline`                 |       1892 |      1892 | OK       |
| `public.billing_payment`                     |       1527 |      1527 | OK       |
| `public.billing_refund`                      |         46 |        46 | OK       |
| `public.common_yearlycounter`                |          6 |         6 | OK       |
| `public.consultations_amendment`             |          4 |         4 | OK       |
| `public.consultations_consultation`          |       1749 |      1749 | OK       |
| `public.django_content_type`                 |         36 |        36 | OK       |
| `public.django_migrations`                   |         53 |        53 | OK       |
| `public.documents_document`                  |          4 |         4 | OK       |
| `public.patients_patient`                    |        310 |       310 | OK       |
| `public.prescriptions_medication`            |         50 |        50 | OK       |
| `public.prescriptions_prescription`          |        706 |       706 | OK       |
| `public.prescriptions_prescriptionline`      |       1387 |      1387 | OK       |
| `public.prescriptions_prescriptiontemplate`  |          0 |         0 | OK       |
| `public.prescriptions_templateline`          |          0 |         0 | OK       |
| `public.records_allergy`                     |         71 |        71 | OK       |
| `public.records_antecedent`                  |        280 |       280 | OK       |
| `public.records_currenttreatment`            |       1387 |      1387 | OK       |
| `public.scheduling_appointment`              |       2716 |      2716 | OK       |
| `public.scheduling_appointmentstatushistory` |      10499 |     10499 | OK       |
| `public.settings_app_act`                    |         29 |        29 | OK       |
| `public.settings_app_appointmenttype`        |          7 |         7 | OK       |
| `public.settings_app_clinicsettings`         |          1 |         1 | OK       |
| `public.settings_app_closure`                |         30 |        30 | OK       |
| `public.settings_app_doctorprofile`          |          2 |         2 | OK       |
| `public.settings_app_openinghours`           |          7 |         7 | OK       |
| `public.token_blacklist_blacklistedtoken`    |       1084 |      1084 | OK       |
| `public.token_blacklist_outstandingtoken`    |       1086 |      1086 | OK       |
