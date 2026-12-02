import { fr } from '../../i18n/fr';
import { ClosureFormPage } from './closure-form.page';
import { PageHarness } from './testing/page-harness';
import { aClosure, aDoctor, aPage } from './testing/settings-fixtures';

const text = fr.pages.settings.closures;
const LIST = '/api/settings/closures';
const ONE = `${LIST}/closure-1`;
const DOCTORS = '/api/settings/doctors';

describe('ClosureFormPage (EF-60, RG-26, RG-27)', () => {
  let page: PageHarness<ClosureFormPage>;

  async function render(id: string): Promise<void> {
    page = new PageHarness(ClosureFormPage);
    await page.render({ id });
    page.backend
      .expectOne((request) => request.url === DOCTORS)
      .flush(aPage([aDoctor({ id: 'doc-1' })]));
    await page.done();
  }

  async function open(closure = aClosure()): Promise<void> {
    await render(closure.id);
    page.backend.expectOne({ method: 'GET', url: `${LIST}/${closure.id}` }).flush(closure);
    await page.done();
  }

  afterEach(() => page.verify());

  it('test_ef60_leave_requires_doctor', async () => {
    await render('new');
    page.type('#closure-kind', 'leave');
    page.type('#closure-reason', 'Congé annuel');
    page.type('#closure-start_date', '2027-07-01');
    page.type('#closure-end_date', '2027-07-15');
    await page.save();
    page.backend.expectNone(LIST);
    expect(page.text('#closure-doctor-error')).toBe(text.leaveNeedsDoctor);
    expect(page.text('#closure-doctor-hint')).toBe(text.leaveDoctorHint);

    page.type('#closure-doctor', 'doc-1');
    await page.save();
    const request = page.backend.expectOne({ method: 'POST', url: LIST });
    expect(request.request.body).toEqual({
      kind: 'leave',
      reason: 'Congé annuel',
      start_date: '2027-07-01',
      end_date: '2027-07-15',
      doctor: 'doc-1',
    });
    request.flush(aClosure({ id: 'closure-7', kind: 'leave', reason: 'Congé annuel' }));
    await page.done();
    expect(page.success).toHaveBeenCalledWith(text.created('Congé annuel'));
    expect(page.navigate).toHaveBeenCalledWith('/apps/settings/fermetures/closure-7', {
      replaceUrl: true,
    });
  });

  it('test_ef60_closure_end_before_start_rejected', async () => {
    await render('new');
    page.type('#closure-kind', 'closure');
    page.type('#closure-reason', 'Travaux');
    page.type('#closure-start_date', '2027-02-02');
    page.type('#closure-end_date', '2027-02-01');
    await page.save();
    page.backend.expectNone(LIST);
    expect(page.text('#closure-end_date-error')).toBe(text.endBeforeStart);
  });

  it('EF-60 without a doctor the closure concerns the whole clinic', async () => {
    await open();
    expect(page.root.querySelector<HTMLSelectElement>('#closure-doctor')?.value).toBe('');
    page.type('#closure-reason', 'Inventaire');
    await page.save();
    const request = page.backend.expectOne({ method: 'PATCH', url: ONE });
    expect(request.request.body).toMatchObject({ doctor: null, version: 1 });
    request.flush(aClosure({ reason: 'Inventaire', version: 2 }));
    await page.done();
  });

  it('test_rg27_closure_is_cancelled_after_confirmation_then_read_only', async () => {
    await open();
    await page.click('[data-testid="closure-cancel"]');
    expect(document.body.textContent).toContain(text.cancelHeading('Travaux'));
    (document.querySelector('[data-testid="action-confirm"]') as HTMLButtonElement).click();
    await page.done();
    const request = page.backend.expectOne({ method: 'POST', url: `${ONE}/cancel` });
    expect(request.request.body).toEqual({ version: 1 });
    request.flush(aClosure({ is_active: false, version: 2 }));
    await page.done();
    expect(page.success).toHaveBeenCalledWith(text.cancelled('Travaux'));
    expect(page.text('[data-testid="closure-cancelled"]')).toBe(text.cancelledLine);
    expect(page.root.querySelector('[data-testid="form-save"]')).toBeNull();
    expect(page.root.querySelector('[data-testid="closure-cancel"]')).toBeNull();
    expect(page.root.querySelector<HTMLInputElement>('#closure-reason')?.disabled).toBe(true);
  });

  it('EF-60 an estimated holiday tells to confirm its date', async () => {
    await open(aClosure({ kind: 'holiday', reason: 'Aïd Al Adha (date prévisionnelle)' }));
    expect(page.text('[data-testid="closure-estimated"]')).toBe(text.estimatedHint);
  });
});
