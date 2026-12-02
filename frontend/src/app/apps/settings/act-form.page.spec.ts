import { fr } from '../../i18n/fr';
import { ActFormPage } from './act-form.page';
import { PageHarness } from './testing/page-harness';
import { anAct } from './testing/settings-fixtures';

const text = fr.pages.settings.acts;
const LIST = '/api/settings/acts';
const ONE = `${LIST}/act-1`;

describe('ActFormPage (EF-45, RG-26)', () => {
  let page: PageHarness<ActFormPage>;

  async function open(act = anAct()): Promise<void> {
    page = new PageHarness(ActFormPage);
    await page.render({ id: act.id });
    page.backend.expectOne({ method: 'GET', url: `${LIST}/${act.id}` }).flush(act);
    await page.done();
  }

  afterEach(() => page.verify());

  it('test_ef45_create_act_sends_code_label_and_decimal_price', async () => {
    page = new PageHarness(ActFormPage);
    await page.render({ id: 'new' });
    expect(page.root.querySelector('[data-testid="act-delete"]')).toBeNull();
    page.type('#act-code', 'ECG');
    page.type('#act-label', 'Électrocardiogramme');
    page.type('#act-price', '150,5');
    await page.save();
    const request = page.backend.expectOne({ method: 'POST', url: LIST });
    expect(request.request.body).toEqual({
      code: 'ECG',
      label: 'Électrocardiogramme',
      price: '150.50',
    });
    request.flush(anAct({ id: 'act-9', code: 'ECG', label: 'Électrocardiogramme' }));
    await page.done();
    expect(page.success).toHaveBeenCalledWith(text.created('ECG — Électrocardiogramme'));
    expect(page.navigate).toHaveBeenCalledWith('/apps/settings/actes/act-9', {
      replaceUrl: true,
    });
  });

  it('test_ef45_price_must_be_a_positive_amount', async () => {
    page = new PageHarness(ActFormPage);
    await page.render({ id: 'new' });
    page.type('#act-code', 'X');
    page.type('#act-label', 'Acte');
    page.type('#act-price', '-12');
    await page.save();
    page.backend.expectNone(LIST);
    expect(page.text('#act-price-error')).toBe(text.priceError);
  });

  it('EF-45 edits an act with its version', async () => {
    await open();
    expect(page.root.querySelector<HTMLInputElement>('#act-price')?.value).toBe('250,00');
    page.type('#act-price', '300');
    await page.save();
    const request = page.backend.expectOne({ method: 'PATCH', url: ONE });
    expect(request.request.body).toEqual({
      code: 'CS',
      label: 'Consultation simple',
      price: '300.00',
      version: 1,
    });
    request.flush(anAct({ price: '300.00', version: 2 }));
    await page.done();
    expect(page.success).toHaveBeenCalledWith(text.saved('CS — Consultation simple'));
  });

  it('test_ef45_act_in_use_cannot_be_deleted', async () => {
    await open();
    await page.click('[data-testid="act-delete"]');
    expect(document.body.textContent).toContain(text.deleteHeading('CS — Consultation simple'));
    (document.querySelector('[data-testid="action-confirm"]') as HTMLButtonElement).click();
    await page.done();
    page.backend
      .expectOne({ method: 'DELETE', url: ONE })
      .flush(
        { code: 'act_in_use', message: 'Cet acte est déjà utilisé : désactivez-le.', fields: {} },
        { status: 409, statusText: 'Conflict' },
      );
    await page.done();
    expect(page.failure).toHaveBeenCalledWith('Cet acte est déjà utilisé : désactivez-le.');
    expect(page.navigate).not.toHaveBeenCalled();
  });

  it('EF-45 an unused act is deleted and the list opens', async () => {
    await open();
    await page.click('[data-testid="act-delete"]');
    (document.querySelector('[data-testid="action-confirm"]') as HTMLButtonElement).click();
    await page.done();
    page.backend.expectOne({ method: 'DELETE', url: ONE }).flush(null, {
      status: 204,
      statusText: 'No Content',
    });
    await page.done();
    expect(page.success).toHaveBeenCalledWith(text.deleted('CS — Consultation simple'));
    expect(page.navigate).toHaveBeenCalledWith('/apps/settings/actes');
  });

  it('EF-45 deactivates an act after a confirmation naming it', async () => {
    await open();
    const inactive = [
      ...page.root.querySelectorAll<HTMLButtonElement>('mc-status-control button'),
    ].find((button) => button.textContent?.includes('Inactif'));
    inactive?.click();
    await page.done();
    expect(document.body.textContent).toContain(
      text.statusAction.inactive.heading('CS — Consultation simple'),
    );
    (document.querySelector('[data-testid="action-confirm"]') as HTMLButtonElement).click();
    await page.done();
    const request = page.backend.expectOne({ method: 'PATCH', url: ONE });
    expect(request.request.body).toEqual({ is_active: false, version: 1 });
    request.flush(anAct({ is_active: false, version: 2 }));
    await page.done();
    expect(page.success).toHaveBeenCalledWith(
      text.statusAction.inactive.done('CS — Consultation simple'),
    );
  });
});
