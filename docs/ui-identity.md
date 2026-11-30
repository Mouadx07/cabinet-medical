# UI identity v2 — MediCAB (approved 30 Nov 2026)

Replaces the first visual direction (Odoo colours). **Odoo ergonomics stay** (launcher, navbar, control panel with facet search, list/kanban/form/calendar/graph views, smart counters, history panel). **The look is MediCAB's own.** Approved mockups: `docs/mockups/*.dc.html` and https://claude.ai/artifact/SaHuJHGPBPqNp1A8EKoeYH.

## 1. Rules

- Never use Odoo's brand colours (`#714B67`, `#017E84`), logo, icons or name.
- Coral (`accent`) is decorative only: badges, the dictation button, the AI icon. Never for body text on white.
- No gradients, no left-border cards, no emoji. Flat tints, soft shadows, short transitions (150–250 ms).
- All colours come from these tokens (CSS variables); no hex in components.

## 2. Tokens

| Token                      | Light                 | Dark                  | Use                                        |
| -------------------------- | --------------------- | --------------------- | ------------------------------------------ |
| `primary`                  | `#0B6E6E`             | `#3FB8B0`             | Main buttons, active menu, links, progress |
| `primary-hover`            | `#095B5B`             | `#5CCBC3`             | Hover/pressed                              |
| `primary-tint`             | `#E3F1F0`             | `#12302F`             | Active menu pill, avatars, coverage chips  |
| `accent`                   | `#E8765C`             | `#F08A71`             | Decorative highlight only                  |
| `accent-tint`              | `#FCEBE6`             | `#3A2018`             | Dictation button, consultation app tile    |
| `bg`                       | `#F6F5F2`             | `#0F1419`             | Page background                            |
| `surface`                  | `#FFFFFF`             | `#171D23`             | Cards, tables, panels                      |
| `surface-muted`            | `#FAFAF8`             | `#1C232A`             | Group rows, inner sections                 |
| `text`                     | `#14212B`             | `#E6EAED`             | Main text                                  |
| `text-muted`               | `#5B6B76`             | `#9AA8B2`             | Labels, secondary text                     |
| `border`                   | `#E3E7EA`             | `#2A333B`             | Borders, separators                        |
| `border-strong`            | `#D5DBDF`             | `#36414A`             | Inputs, secondary buttons                  |
| `success` / `success-tint` | `#1E7B4F` / `#E6F3EC` | `#4ADE80` / `#12301F` | Paid, Done, saved                          |
| `warning` / `warning-tint` | `#7A4F09` / `#FBF1DE` | `#FBBF24` / `#33280F` | Abnormal value, long wait, to verify       |
| `danger` / `danger-tint`   | `#9E2B1E` / `#FBEAE8` | `#F87171` / `#3A1A17` | Allergies, errors, rejection               |
| `info` / `info-tint`       | `#3949A3` / `#E9ECF8` | `#8B9CF2` / `#1D2142` | Confirmed, grouping chips                  |

App tile pairs (tint / ink): teal `#E3F1F0/#0B6E6E`, coral `#FCEBE6/#B44A2F`, indigo `#E9ECF8/#3949A3`, amber `#FBF1DE/#94600B`, green `#E6F3EC/#1E7B4F`, slate `#ECEFF2/#3D4B56`.

All text/background pairs above meet WCAG AA (≥ 4.5:1) except `accent`, which is never used for text.

## 3. Type, shape, motion

- **Manrope** 600/700/800 for headings, app names, big numbers; **Inter** 400/500/600 for everything else. Both self-hosted (no CDN).
- Scale: 12 · 13 · 14 (body) · 15 · 16 · 18 · 20 · 24 · 30 px. Numbers use `font-variant-numeric: tabular-nums` in tables.
- Radius: 8 (chips, small buttons) · 10 (inputs, buttons, navbar icons) · 14–16 (cards, panels) · 22 (launcher tiles) · 20 (pills).
- Shadows: none at rest on most cards; hover `0 8px 20px rgba(20,33,43,.08)`.
- Motion: 150–250 ms ease; respect `prefers-reduced-motion`.

## 4. Signature components (build them in the view kit)

| Component                        | Where                                                         | Behaviour                                                                                                                                                                                                                                                                                                   |
| -------------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Launcher "Aujourd’hui" strip** | Home                                                          | Greeting + date, then 3 live cards per role (Médecin: rendez-vous du jour, salle d’attente, brouillons à finaliser · Secrétaire: rendez-vous, salle d’attente, à facturer · Responsable: encaissé du mois, impayés, taux d’absence · Admin: services, dernière sauvegarde, comptes). Cards link to the app. |
| **Launcher grid**                | Home                                                          | Tiles 88 px, radius 22, tinted background, two-tone line icon (stroke 1.7 + one filled shape at 18 % opacity), label below. Only the role's apps (10 apps max).                                                                                                                                             |
| **Central search**               | Home + navbar                                                 | Large search field on the home screen; icon in app navbars; Ctrl+K opens the command palette (Lot 2, T-54).                                                                                                                                                                                                 |
| **App navbar**                   | Every app                                                     | Grid button (home), small tinted app icon + app name (Manrope), menu pills, search, notifications, avatar.                                                                                                                                                                                                  |
| **Patient identity bar**         | Patient form, consultation, prescriptions                     | Avatar, name, sex·age, CIN, file number, coverage chip, allergy chips (danger), status control and main actions. Allergy chips visible to doctors only (D-11).                                                                                                                                              |
| **Status control**               | Records with ≤ 3 states (patient)                             | Rounded segmented switch instead of Odoo arrows.                                                                                                                                                                                                                                                            |
| **Stepper**                      | Records with a workflow (consultation, prescription, invoice) | Numbered steps joined by a line; current step in primary. Shows allowed transitions from the API.                                                                                                                                                                                                           |
| **Smart counters**               | Form top                                                      | Cards with a big number + label; money in danger colour when due > 0.                                                                                                                                                                                                                                       |
| **History timeline**             | Form right column                                             | Vertical line with coloured dots; administrative changes show old → new; clinical changes show "champ modifié" only (D-13); note field on top.                                                                                                                                                              |
| **Vital-sign trend**             | Patient record, consultation                                  | Small line chart (last 6 months) with the alert threshold as a dashed line; value in warning colour when abnormal.                                                                                                                                                                                          |
| **Live timer chip**              | Waiting room                                                  | Clock icon + duration; turns warning after 15 min; "Mis à jour il y a N s" indicator in the navbar.                                                                                                                                                                                                         |
| **AI draft panel**               | Consultation                                                  | Tinted header, "À valider" label, progress bar of accepted sections, section cards that change tint when accepted/rejected, missing-info + "à vérifier" boxes, lock icon + "Généré localement … aucune donnée identifiante envoyée".                                                                        |
