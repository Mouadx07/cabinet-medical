import { PrescriptionsList$Params } from '../../core/api/fn/prescriptions/prescriptions-list';
import { Prescription } from '../../core/api/models/prescription';
import { fr } from '../../i18n/fr';
import { ControlPanelState, FilterOption } from '../../ui/control-panel/control-panel.state';
import { ListColumn } from '../../ui/list-view/list-view.model';
import { patientName, todayIso } from '../patients/patients.model';
import { PRESCRIPTION_STATUSES, prescriptionLabel } from './prescriptions.model';

const text = fr.pages.prescriptions.list;

const STATUS_PREFIX = 'status:';
const STATUSES = ['draft', 'validated', 'cancelled'] as const;

/** The API takes one status, one period: both groups are single choice. */
export const PRESCRIPTION_FILTERS: readonly FilterOption[] = [
  ...STATUSES.map((status) => ({
    id: STATUS_PREFIX + status,
    label: PRESCRIPTION_STATUSES[status].label,
    group: text.statusGroup,
    exclusive: true,
  })),
  { id: 'mine', label: text.filters.mine, group: text.doctorGroup },
  { id: 'period:today', label: text.filters.today, group: text.periodGroup, exclusive: true },
  { id: 'period:month', label: text.filters.month, group: text.periodGroup, exclusive: true },
];

export const prescriptionPatientName = (prescription: Prescription): string =>
  prescription.patient_detail ? patientName(prescription.patient_detail) : '';

export const PRESCRIPTION_COLUMNS: readonly ListColumn<Prescription>[] = [
  {
    key: 'number',
    label: text.columns.number,
    value: (prescription) => prescription.number ?? text.draftNumber,
  },
  {
    key: 'date',
    label: text.columns.date,
    type: 'datetime',
    value: (prescription) => prescription.validated_at ?? prescription.created_at,
  },
  {
    key: 'patient',
    label: text.columns.patient,
    avatar: true,
    value: prescriptionPatientName,
  },
  {
    key: 'file_number',
    label: text.columns.fileNumber,
    muted: true,
    value: (prescription) => prescription.patient_detail?.file_number ?? '',
  },
  {
    key: 'medications',
    label: text.columns.medications,
    value: (prescription) => text.medications(prescription.lines.length),
  },
  { key: 'doctor_name', label: text.columns.doctor },
  {
    key: 'status',
    label: text.columns.status,
    type: 'status',
    statuses: PRESCRIPTION_STATUSES,
  },
];

/** « Ordonnance ORD-2026-00012 de Youssef Amrani » (row link and screen readers). */
export const prescriptionRowLabel = (prescription: Prescription): string =>
  text.rowLabel(prescriptionLabel(prescription), prescriptionPatientName(prescription));

/** API query of the prescription list from the control panel; `me` backs « Mes ordonnances ». */
export function prescriptionsListParams(
  state: Pick<ControlPanelState, 'filters' | 'search' | 'page'>,
  me: string | null,
  today: string = todayIso(),
): PrescriptionsList$Params {
  const params: PrescriptionsList$Params = { page: state.page };
  const status = state.filters
    .find((id) => id.startsWith(STATUS_PREFIX))
    ?.slice(STATUS_PREFIX.length);
  if (status === 'draft' || status === 'validated' || status === 'cancelled') {
    params.status = status;
  }
  if (state.filters.includes('mine') && me) params.doctor = me;
  if (state.filters.includes('period:today')) {
    params.date_from = today;
    params.date_to = today;
  } else if (state.filters.includes('period:month')) {
    params.date_from = `${today.slice(0, 8)}01`;
    params.date_to = today;
  }
  const term = state.search.at(-1)?.trim();
  if (term) params.search = term.slice(0, 100);
  return params;
}
