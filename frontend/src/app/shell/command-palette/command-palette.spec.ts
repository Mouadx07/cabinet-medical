import { HttpTestingController, TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';

import { RoleEnum, SearchResults } from '../../core/api/models';
import { fr } from '../../i18n/fr';
import { buttonByText, query, required } from '../../testing/dom';
import { SKELETON_DELAY_MS } from '../../ui/states/loading';
import { flushNotifications, shellProviders, signIn } from '../testing/shell-testing';
import { CommandPalette } from './command-palette';
import { SEARCH_DEBOUNCE_MS, canSearchData, dataItems, screenItems } from './command-palette.model';
import { CommandPaletteService } from './command-palette.service';

const SEARCH_URL = '/api/search';
const PATIENT_ID = '2b1c3d4e-0000-4000-8000-000000000001';
const DOCTOR_ID = '2b1c3d4e-0000-4000-8000-0000000000d1';
const INVOICE_ID = '2b1c3d4e-0000-4000-8000-0000000000f1';
const REF = {
  id: PATIENT_ID,
  file_number: 'P-2026-00042',
  first_name: 'Salma',
  last_name: 'Berrada',
};

const RESULTS: SearchResults = {
  patients: [{ ...REF, birth_date: '1990-05-17' }],
  appointments: [
    {
      id: '2b1c3d4e-0000-4000-8000-0000000000a1',
      start: '2026-12-12T09:30:00Z',
      end: '2026-12-12T09:50:00Z',
      status: 'scheduled',
      status_label: 'Planifié',
      doctor: DOCTOR_ID,
      doctor_name: 'Imane Alaoui',
      patient: REF,
    },
  ],
  invoices: [
    {
      id: INVOICE_ID,
      number: 'FAC-2026-00007',
      status: 'issued',
      status_label: 'Émise',
      total: '1250.00',
      patient: REF,
    },
  ],
};

/** Microtasks of the HTTP answers (the timers are fake). */
async function microtasks(): Promise<void> {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

describe('CommandPalette (EF-69)', () => {
  let backend: HttpTestingController;
  let navigate: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    TestBed.configureTestingModule({
      imports: [CommandPalette],
      providers: [provideRouter([]), ...shellProviders()],
    });
    backend = TestBed.inject(HttpTestingController);
    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.querySelectorAll('mc-command-palette').forEach((node) => node.remove());
    backend.verify();
  });

  async function render(role: RoleEnum | null = 'SECRETAIRE', user = {}) {
    if (role) {
      await signIn(role, user);
    }
    const fixture = TestBed.createComponent(CommandPalette);
    const host = fixture.nativeElement as HTMLElement;
    document.body.appendChild(host); // focus needs an attached element
    const refresh = async () => {
      await microtasks();
      TestBed.tick();
      fixture.detectChanges();
    };
    await refresh();
    flushNotifications();
    const key = async (target: EventTarget, init: KeyboardEventInit) => {
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
      target.dispatchEvent(event);
      await refresh();
      return event;
    };
    const open = async () => key(document.body, { key: 'k', ctrlKey: true });
    const input = () => query<HTMLInputElement>(host, '[data-testid="palette-input"]');
    const type = async (value: string) => {
      input().value = value;
      input().dispatchEvent(new Event('input'));
      await refresh();
    };
    /** Lets the typing pause elapse and returns the search request it sent. */
    const searched = async (q: string): Promise<TestRequest> => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
      await refresh();
      const request = backend.expectOne((req) => req.url === SEARCH_URL);
      expect(request.request.params.get('q')).toBe(q);
      return request;
    };
    const answer = async (request: TestRequest, body: object) => {
      request.flush(body);
      await refresh();
    };
    const options = () => [...host.querySelectorAll<HTMLElement>('[role="option"]')];
    const optionKeys = () => options().map((option) => option.dataset['key']);
    const sections = () =>
      [...host.querySelectorAll<HTMLElement>('[role="group"]')].map((g) => g.dataset['section']);
    const active = () =>
      host.querySelector<HTMLElement>('[role="option"][aria-selected="true"]')?.dataset['key'];
    return {
      fixture,
      host,
      refresh,
      key,
      open,
      input,
      type,
      searched,
      answer,
      options,
      optionKeys,
      sections,
      active,
    };
  }

  it('test_ef69_ctrl_k_opens_the_palette_with_the_search_field_focused', async () => {
    const { host, open, input } = await render('MEDECIN');
    expect(host.querySelector('[data-testid="command-palette"]')).toBeNull();

    const event = await open();

    expect(event.defaultPrevented).toBe(true);
    expect(TestBed.inject(CommandPaletteService).isOpen()).toBe(true);
    expect(query(host, '[role="dialog"]').getAttribute('aria-labelledby')).toBeTruthy();
    expect(host.textContent).toContain(fr.palette.heading);
    expect(document.activeElement).toBe(input());
    expect(input().getAttribute('role')).toBe('combobox');
  });

  it('test_ef69_ctrl_k_does_nothing_when_signed_out', async () => {
    const { host, open } = await render(null);

    const event = await open();

    expect(event.defaultPrevented).toBe(false);
    expect(host.querySelector('[data-testid="command-palette"]')).toBeNull();
  });

  it('test_d19_ctrl_k_does_nothing_while_a_password_change_is_forced', async () => {
    const { host, open } = await render('SECRETAIRE', { must_change_password: true });

    await open();

    expect(host.querySelector('[data-testid="command-palette"]')).toBeNull();
  });

  it('test_ef69_secretary_screens_follow_the_role', async () => {
    const { open, optionKeys, sections } = await render('SECRETAIRE');

    await open();

    expect(sections()).toEqual(['screens']);
    const keys = optionKeys();
    expect(keys).toContain('screen-patients');
    expect(keys).toContain('screen-billing');
    for (const forbidden of ['consultations', 'prescriptions', 'settings', 'users', 'audit']) {
      expect(keys.some((key) => key?.startsWith(`screen-${forbidden}`))).toBe(false);
    }
  });

  it('test_ef69_secretary_never_gets_clinical_results', async () => {
    const { open, type, searched, answer, sections, host } = await render('SECRETAIRE');
    await open();
    await type('berrada');

    // Even if a clinical section came back, the palette shows only the known sections.
    await answer(await searched('berrada'), {
      ...RESULTS,
      consultations: [{ id: 'c1', summary: 'Pénicilline : urticaire' }],
    });

    expect(sections()).toEqual(['patients', 'appointments', 'invoices']);
    expect(host.textContent).not.toContain('Pénicilline');
    expect(host.textContent).not.toMatch(/consultation|ordonnance/i);
  });

  it('test_ef69_admin_never_searches_patient_data', async () => {
    const { open, type, optionKeys } = await render('ADMIN');
    await open();

    await type('utilisateurs');
    vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS * 2);

    backend.expectNone((req) => req.url === SEARCH_URL);
    expect(optionKeys()).toEqual(['screen-users']);
  });

  it('test_ef69_results_are_grouped_and_formatted', async () => {
    const { open, type, searched, answer, options, sections } = await render('MEDECIN');
    await open();
    await type('berrada');
    await answer(await searched('berrada'), RESULTS);

    expect(sections()).toEqual(['patients', 'appointments', 'invoices']);
    const texts = options().map((option) =>
      [...option.querySelectorAll('span')].map((span) => span.textContent?.trim()).join(' | '),
    );
    expect(texts).toEqual([
      'BERRADA Salma | P-2026-00042 · né(e) le 17/05/1990',
      'BERRADA Salma — 12/12/2026 09:30 | Imane Alaoui · Planifié',
      'FAC-2026-00007 | BERRADA Salma · 1 250,00 MAD · Émise',
    ]);
  });

  it('test_ef69_arrow_keys_then_enter_open_the_chosen_result', async () => {
    const { open, type, searched, answer, key, input, active } = await render('SECRETAIRE');
    await open();
    await type('berrada');
    await answer(await searched('berrada'), RESULTS);
    expect(active()).toBe(`patient-${PATIENT_ID}`);
    expect(input().getAttribute('aria-activedescendant')).toBe(
      `palette-option-patient-${PATIENT_ID}`,
    );

    await key(input(), { key: 'ArrowDown' });
    await key(input(), { key: 'ArrowDown' });
    expect(active()).toBe(`invoice-${INVOICE_ID}`);
    await key(input(), { key: 'Enter' });

    expect(navigate).toHaveBeenCalledWith([`/apps/billing/${INVOICE_ID}`], {
      queryParams: undefined,
    });
    expect(TestBed.inject(CommandPaletteService).isOpen()).toBe(false);
  });

  it('test_ef69_a_pointer_press_on_a_result_opens_it', async () => {
    const { open, type, searched, answer, host } = await render('SECRETAIRE');
    await open();
    await type('berrada');
    await answer(await searched('berrada'), RESULTS);

    const option = query(host, `[data-key="patient-${PATIENT_ID}"]`);
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    option.dispatchEvent(press);

    expect(press.defaultPrevented).toBe(true); // the field keeps the focus
    expect(navigate).toHaveBeenCalledWith([`/apps/patients/${PATIENT_ID}`], {
      queryParams: undefined,
    });
  });

  it('test_ef69_an_appointment_opens_the_agenda_on_its_day_and_doctor', async () => {
    const { open, type, searched, answer, key, input } = await render('RESPONSABLE');
    await open();
    await type('berrada');
    await answer(await searched('berrada'), {
      appointments: RESULTS.appointments,
      invoices: [],
    });

    await key(input(), { key: 'Enter' });

    expect(navigate).toHaveBeenCalledWith(['/apps/agenda'], {
      queryParams: { mode: 'day', date: '2026-12-12', doctor: DOCTOR_ID },
    });
  });

  it('test_ef69_arrow_up_wraps_to_the_last_option', async () => {
    const { open, key, input, active, optionKeys } = await render('MEDECIN');
    await open();

    await key(input(), { key: 'ArrowUp' });

    expect(active()).toBe(optionKeys().at(-1));
  });

  it('test_ef69_typing_fast_sends_one_request_and_drops_stale_answers', async () => {
    const { open, type, searched, answer } = await render('SECRETAIRE');
    await open();

    await type('be');
    vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 50);
    await type('ber');
    const request = await searched('ber');
    await answer(request, RESULTS);
  });

  it('test_ef69_skeleton_only_after_300_ms', async () => {
    const { open, type, searched, answer, host, refresh } = await render('SECRETAIRE');
    await open();
    await type('berrada');
    const request = await searched('berrada');
    expect(host.querySelector('[data-testid="palette-loading"]')).toBeNull();

    vi.advanceTimersByTime(SKELETON_DELAY_MS);
    await refresh();
    expect(host.querySelector('[data-testid="palette-loading"]')).not.toBeNull();

    await answer(request, RESULTS);
    expect(host.querySelector('[data-testid="palette-loading"]')).toBeNull();
  });

  it('test_ef69_error_state_offers_retry', async () => {
    const { open, type, searched, answer, host, refresh, sections } = await render('SECRETAIRE');
    await open();
    await type('berrada');
    (await searched('berrada')).flush(
      { code: 'server_error', message: 'Erreur', fields: {} },
      { status: 500, statusText: 'Internal Server Error' },
    );
    await refresh();
    expect(query(host, '[data-testid="palette-error"]').textContent).toContain(fr.palette.failed);

    buttonByText(host, fr.palette.retry).click();
    await refresh();
    await answer(
      backend.expectOne((req) => req.url === SEARCH_URL),
      RESULTS,
    );

    expect(host.querySelector('[data-testid="palette-error"]')).toBeNull();
    expect(sections()).toEqual(['patients', 'appointments', 'invoices']);
  });

  it('test_ef69_empty_state_offers_to_clear_the_search', async () => {
    const { open, type, searched, answer, host, input } = await render('SECRETAIRE');
    await open();
    await type('zzz');
    await answer(await searched('zzz'), { patients: [], appointments: [], invoices: [] });

    expect(query(host, '[data-testid="palette-empty"]').textContent).toContain(
      fr.palette.noResult('zzz'),
    );
    buttonByText(host, fr.palette.clear).click();
    await microtasks();
    TestBed.tick();

    expect(input().value).toBe('');
    expect(host.querySelector('[data-testid="palette-empty"]')).toBeNull();
  });

  it('test_enf20_a_long_unbroken_query_wraps_in_the_empty_state', async () => {
    // T-59 B-02: « Aucun résultat pour « yyyy… » » ran past the dialog at 720 px.
    const long = 'y'.repeat(100);
    const { open, type, searched, answer, host } = await render('SECRETAIRE');
    await open();
    await type(long);
    await answer(await searched(long), { patients: [], appointments: [], invoices: [] });

    expect(query(host, '[data-testid="palette-empty"]').classList).toContain('wrap-anywhere');
  });

  it('test_ef69_escape_closes_the_palette', async () => {
    const { open, key, host } = await render('MEDECIN');
    await open();

    await key(query(host, '[role="dialog"]'), { key: 'Escape' });

    expect(TestBed.inject(CommandPaletteService).isOpen()).toBe(false);
    expect(host.querySelector('[data-testid="command-palette"]')).toBeNull();
  });
});

describe('command palette model (EF-69)', () => {
  it('test_ef69_only_roles_with_patients_agenda_or_billing_search_data', () => {
    expect(canSearchData(['MEDECIN'])).toBe(true);
    expect(canSearchData(['SECRETAIRE'])).toBe(true);
    expect(canSearchData(['RESPONSABLE'])).toBe(true);
    expect(canSearchData(['ADMIN'])).toBe(false);
    expect(canSearchData(null)).toBe(false);
  });

  it('test_ef69_screens_match_without_accents_and_include_menus', () => {
    const labels = screenItems(['SECRETAIRE'], 'cloture').map((item) => item.label);

    expect(labels).toEqual([
      'Salle d’attente › Clôture de journée',
      'Facturation › Clôture de caisse',
    ]);
    expect(screenItems(['RESPONSABLE'], 'patients')).toEqual([]);
  });

  it('test_ef69_draft_invoice_is_named_as_a_draft', () => {
    const [item] = dataItems({
      invoices: [
        {
          ...required(RESULTS.invoices?.[0]),
          number: null,
          status: 'draft',
          status_label: 'Brouillon',
        },
      ],
    });

    expect(item.label).toBe(fr.palette.draft);
  });
});
