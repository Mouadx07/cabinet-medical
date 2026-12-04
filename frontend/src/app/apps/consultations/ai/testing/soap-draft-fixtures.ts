import { SoapDraft } from '../../../../core/api/models/soap-draft';
import { SoapDraftResponse } from '../../../../core/api/models/soap-draft-response';

/** A SOAP draft as the API returns it (cahier §7.3, fictitious content). */
export function aSoapDraft(overrides: Partial<SoapDraft> = {}): SoapDraft {
  return {
    subjectif: 'Céphalées matinales depuis une semaine, sans douleur thoracique.',
    objectif: {
      examen: 'Examen cardio-pulmonaire sans particularité.',
      constantes: {
        ta_systolique: 145,
        ta_diastolique: 92,
        fc: 78,
        temperature: 38.2,
        poids: null,
        spo2: null,
      },
    },
    analyse: 'HTA insuffisamment contrôlée.',
    plan: 'Bilan rénal et ionogramme. Contrôle dans 4 semaines.',
    informations_manquantes: ['Glycémie'],
    avertissements: ['« MAPA ? » est une question dans vos notes : reprise telle quelle.'],
    ...overrides,
  };
}

export function aSoapDraftResponse(draft: SoapDraft = aSoapDraft()): SoapDraftResponse {
  return { draft, model: 'qwen2.5:7b', prompt_version: 'soap_v1' };
}
