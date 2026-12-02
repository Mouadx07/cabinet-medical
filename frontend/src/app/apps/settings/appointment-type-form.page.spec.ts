import { fr } from '../../i18n/fr';
import { AppointmentTypeFormPage } from './appointment-type-form.page';
import { PageHarness } from './testing/page-harness';
import { aPage, aType, anAct } from './testing/settings-fixtures';

const text = fr.pages.settings.types;
const LIST = '/api/settings/appointment-types';
const ONE = `${LIST}/type-1`;
const ACTS = '/api/settings/acts';

describe('AppointmentTypeFormPage (EF-61, RG-10, RG-26)', () => {
  let page: PageHarness<AppointmentTypeFormPage>;

  async function render(id: string): Promise<void> {
    page = new PageHarness(AppointmentTypeFormPage);
    await page.render({ id });
    page.backend
      .expectOne((request) => request.url === ACTS)
      .flush(
        aPage([anAct(), anAct({ id: 'act-2', code: 'OLD', label: 'Ancien', is_active: false })]),
      );
    await page.done();
  }

  afterEach(() => page.verify());

  it('test_ef61_create_type_with_duration_color_and_default_act', async () => {
    await render('new');
    const options = [...page.root.querySelectorAll('#type-act option')].map((o) => o.textContent);
    expect(options.map((label) => label?.trim())).toEqual([text.noAct, 'CS — Consultation simple']);
    page.type('#type-label', 'Bilan');
    page.type('#type-duration', '45');
    page.type('#type-act', 'act-1');
    const coral = [...page.root.querySelectorAll('[data-testid="type-colors"] label')].find(
      (label) => label.textContent?.includes(text.colors.coral),
    );
    coral?.querySelector<HTMLInputElement>('input')?.click();
    await page.save();
    const request = page.backend.expectOne({ method: 'POST', url: LIST });
    expect(request.request.body).toEqual({
      label: 'Bilan',
      default_duration: 45,
      color: 'coral',
      default_act: 'act-1',
    });
    request.flush(aType({ id: 'type-5', label: 'Bilan' }));
    await page.done();
    expect(page.success).toHaveBeenCalledWith(text.created('Bilan'));
  });

  it('test_ef61_duration_bounds_5_120', async () => {
    await render('new');
    page.type('#type-label', 'Bilan');
    page.type('#type-duration', '125');
    await page.save();
    page.backend.expectNone(LIST);
    expect(page.text('#type-duration-error')).toBe(text.durationError);
  });

  it('EF-61 edits the default duration of a type', async () => {
    await render('type-1');
    page.backend.expectOne({ method: 'GET', url: ONE }).flush(aType());
    await page.done();
    expect(page.root.querySelector<HTMLInputElement>('#type-duration')?.value).toBe('15');
    page.type('#type-duration', '10');
    await page.save();
    const request = page.backend.expectOne({ method: 'PATCH', url: ONE });
    expect(request.request.body).toEqual({
      label: 'Contrôle',
      default_duration: 10,
      color: 'green',
      default_act: null,
      version: 1,
    });
    request.flush(aType({ default_duration: 10, version: 2 }));
    await page.done();
    expect(page.success).toHaveBeenCalledWith(text.saved('Contrôle'));
  });

  it('EF-61 a deactivated type is reactivated after confirmation', async () => {
    await render('type-1');
    page.backend.expectOne(ONE).flush(aType({ is_active: false }));
    await page.done();
    const active = [
      ...page.root.querySelectorAll<HTMLButtonElement>('mc-status-control button'),
    ].find((button) => button.textContent?.includes('Actif'));
    active?.click();
    await page.done();
    (document.querySelector('[data-testid="action-confirm"]') as HTMLButtonElement).click();
    await page.done();
    const request = page.backend.expectOne({ method: 'PATCH', url: ONE });
    expect(request.request.body).toEqual({ is_active: true, version: 1 });
    request.flush(aType({ version: 2 }));
    await page.done();
    expect(page.success).toHaveBeenCalledWith(text.statusAction.active.done('Contrôle'));
  });
});
