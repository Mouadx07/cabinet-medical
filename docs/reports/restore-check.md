# Rapport de restauration MediCAB (CA-08)

| Élément                                                     | Valeur                                                                                  |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Date (UTC)                                                  | 2026-12-12 17:16:32                                                                     |
| Sauvegarde                                                  | `medicab-20261212T171623Z.dump.gpg`                                                     |
| Empreinte SHA-256                                           | vérifiée (`c491d90f8b4b14b2d612bdd71ae20db49ad417545663f142e0606042a2f4e64c`)           |
| Déchiffrement (gpg AES-256) et `pg_restore --exit-on-error` | réussis                                                                                 |
| Environnement isolé                                         | conteneur jetable `medicab/postgres:local`, sans réseau, supprimé après la vérification |
| Tables comparées                                            | 40 (dont 0 en écart)                                                                    |
| Lignes dans la sauvegarde                                   | 24520                                                                                   |
| Durée de la restauration                                    | 6 s (RTO ≤ 1 h : respecté)                                                              |
| **Verdict**                                                 | **RÉUSSIE**                                                                             |

## Nombre de lignes par table

| Table                                        | Sauvegarde | Restaurée | Contrôle |
| -------------------------------------------- | ---------: | --------: | -------- |
| `public.accounts_passwordhistory`            |          5 |         5 | OK       |
| `public.accounts_user`                       |          5 |         5 | OK       |
| `public.accounts_userpreference`             |          0 |         0 | OK       |
| `public.ai_gateway_aicall`                   |          0 |         0 | OK       |
| `public.audit_auditevent`                    |         38 |        38 | OK       |
| `public.audit_internalnote`                  |          0 |         0 | OK       |
| `public.auth_group`                          |          0 |         0 | OK       |
| `public.auth_group_permissions`              |          0 |         0 | OK       |
| `public.auth_permission`                     |        152 |       152 | OK       |
| `public.billing_creditnote`                  |         56 |        56 | OK       |
| `public.billing_invoice`                     |       1689 |      1689 | OK       |
| `public.billing_invoiceline`                 |       1878 |      1878 | OK       |
| `public.billing_payment`                     |       1518 |      1518 | OK       |
| `public.billing_refund`                      |         48 |        48 | OK       |
| `public.common_yearlycounter`                |          4 |         4 | OK       |
| `public.consultations_amendment`             |          0 |         0 | OK       |
| `public.consultations_consultation`          |       1691 |      1691 | OK       |
| `public.django_content_type`                 |         38 |        38 | OK       |
| `public.django_migrations`                   |         63 |        63 | OK       |
| `public.documents_document`                  |          0 |         0 | OK       |
| `public.patients_patient`                    |        200 |       200 | OK       |
| `public.prescriptions_medication`            |         50 |        50 | OK       |
| `public.prescriptions_prescription`          |        676 |       676 | OK       |
| `public.prescriptions_prescriptionline`      |       1372 |      1372 | OK       |
| `public.prescriptions_prescriptiontemplate`  |          0 |         0 | OK       |
| `public.prescriptions_templateline`          |          0 |         0 | OK       |
| `public.records_allergy`                     |         59 |        59 | OK       |
| `public.records_antecedent`                  |        280 |       280 | OK       |
| `public.records_currenttreatment`            |       1372 |      1372 | OK       |
| `public.scheduling_appointment`              |       2629 |      2629 | OK       |
| `public.scheduling_appointmentstatushistory` |      10411 |     10411 | OK       |
| `public.settings_app_act`                    |         10 |        10 | OK       |
| `public.settings_app_appointmenttype`        |          3 |         3 | OK       |
| `public.settings_app_clinicsettings`         |          1 |         1 | OK       |
| `public.settings_app_closure`                |         30 |        30 | OK       |
| `public.settings_app_doctorprofile`          |          2 |         2 | OK       |
| `public.settings_app_openinghours`           |          7 |         7 | OK       |
| `public.settings_app_reimbursementrule`      |         30 |        30 | OK       |
| `public.token_blacklist_blacklistedtoken`    |         92 |        92 | OK       |
| `public.token_blacklist_outstandingtoken`    |        111 |       111 | OK       |
