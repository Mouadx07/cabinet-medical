import { ConsultationsList$Params } from '../../core/api/fn/consultations/consultations-list';
import { Consultation } from '../../core/api/models/consultation';
import { fr } from '../../i18n/fr';
import { ControlPanelState, FilterOption } from '../../ui/control-panel/control-panel.state';
import { formatDate } from '../../ui/format/format';
import { ListColumn, StatusOption } from '../../ui/list-view/list-view.model';
import { patientName, todayIso } from '../patients/patients.model';

const text = fr.pages.consultations.list;

const STATUS_PREFIX = 'status:';
const STATUSES = ['draft', 'finalized'] as const;
type ConsultationStatus = (typeof STATUSES)[number];

/** Same tones as the patient's « Consultations » tab: a draft still needs the doctor. */
export const CONSULTATION_STATUSES: Readonly<Record<ConsultationStatus, StatusOption>> = {
  draft: { label: fr.pages.consultations.statuses.draft, tone: 'warning' },
  finalized: { label: fr.pages.consultations.statuses.finalized, tone: 'success' },
};

/** The API takes one status, one period: both groups are single choice. */
export const CONSULTATION_FILTERS: readonly FilterOption[] = [
  ...STATUSES.map((status) => ({
    id: STATUS_PREFIX + status,
    label: CONSULTATION_STATUSES[status].label,
    group: text.statusGroup,
    exclusive: true,
  })),
  { id: 'mine', label: text.filters.mine, group: text.doctorGroup },
  { id: 'period:today', label: text.filters.today, group: text.periodGroup, exclusive: true },
  { id: 'period:month', label: text.filters.month, group: text.periodGroup, exclusive: true },
];

export const consultationPatientName = (consultation: Consultation): string =>
  consultation.patient_detail ? patientName(consultation.patient_detail) : '';

export const CONSULTATION_COLUMNS: readonly ListColumn<Consultation>[] = [
  { key: 'date', label: text.columns.date, type: 'datetime' },
  {
    key: 'patient',
    label: text.columns.patient,
    avatar: true,
    value: consultationPatientName,
  },
  {
    key: 'file_number',
    label: text.columns.fileNumber,
    muted: true,
    value: (consultation) => consultation.patient_detail?.file_number ?? '',
  },
  { key: 'visit_reason', label: text.columns.reason },
  { key: 'doctor_name', label: text.columns.doctor },
  {
    key: 'status',
    label: text.columns.status,
    type: 'status',
    statuses: CONSULTATION_STATUSES,
  },
];

/** « Consultation du 03/12/2026 de Youssef Amrani » (row link and screen readers). */
export const consultationRowLabel = (consultation: Consultation): string =>
  text.rowLabel(formatDate(consultation.date), consultationPatientName(consultation));

/** API query of the consultation list from the control panel; `me` backs « Mes consultations ». */
export function consultationsListParams(
  state: Pick<ControlPanelState, 'filters' | 'search' | 'page'>,
  me: string | null,
  today: string = todayIso(),
): ConsultationsList$Params {
  const params: ConsultationsList$Params = { page: state.page };
  const status = state.filters
    .find((id) => id.startsWith(STATUS_PREFIX))
    ?.slice(STATUS_PREFIX.length);
  if (status === 'draft' || status === 'finalized') params.status = status;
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
