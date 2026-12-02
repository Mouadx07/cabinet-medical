import { fr } from '../../i18n/fr';
import { DoctorFormPage } from './doctor-form.page';
import { PageHarness } from './testing/page-harness';
import { aDoctor } from './testing/settings-fixtures';

const text = fr.pages.settings.doctors;
const ONE = '/api/settings/doctors/doc-1';

describe('DoctorFormPage (D-09, EF-62)', () => {
  let page: PageHarness<DoctorFormPage>;

  async function open(doctor = aDoctor()): Promise<void> {
    page = new PageHarness(DoctorFormPage);
    await page.render({ id: doctor.id });
    page.backend.expectOne({ method: 'GET', url: ONE }).flush(doctor);
    await page.done();
  }

  afterEach(() => page.verify());

  it('test_ef62_doctor_profile_first_save_has_no_version', async () => {
    await open();
    expect(page.text('[data-testid="doctor-heading"]')).toBe('Karim Benali');
    page.type('#doctor-inpe', '123456789');
    await page.save();
    const request = page.backend.expectOne({ method: 'PATCH', url: ONE });
    const fields = PageHarness.fields(request.request.body);
    expect(fields).toEqual({ inpe: '123456789' });
    request.flush(aDoctor({ inpe: '123456789', version: 1 }));
    await page.done();
    expect(page.success).toHaveBeenCalledWith(text.saved('Karim Benali'));
  });

  it('test_ef62_doctor_profile_update_sends_version_and_removal', async () => {
    await open(
      aDoctor({
        inpe: '123',
        version: 2,
        stamp: 'data:image/png;base64,AAAA',
        has_stamp: true,
      }),
    );
    expect(page.root.querySelector('img')?.getAttribute('alt')).toBe(text.stampAlt('Karim Benali'));
    await page.click('[data-testid="image-remove"]');
    await page.save();
    const request = page.backend.expectOne({ method: 'PATCH', url: ONE });
    expect(PageHarness.fields(request.request.body)).toEqual({
      inpe: '123',
      version: '2',
      remove_stamp: 'true',
    });
    request.flush(aDoctor({ inpe: '123', version: 3 }));
    await page.done();
  });

  it('EF-62 INPE is required; an inactive account is flagged', async () => {
    await open(aDoctor({ is_active: false }));
    expect(page.text('[data-testid="doctor-inactive"]')).toBe(text.inactive);
    await page.save();
    page.backend.expectNone(ONE);
    expect(page.text('#doctor-inpe-error')).toBe(fr.validation.required);
  });

  it('D-09 an unknown doctor opens the 404 page', async () => {
    page = new PageHarness(DoctorFormPage);
    await page.render({ id: 'doc-1' });
    page.backend
      .expectOne(ONE)
      .flush({ code: 'not_found', message: 'x' }, { status: 404, statusText: 'Not Found' });
    await page.done();
    expect(page.navigate).toHaveBeenCalledWith('/404', { skipLocationChange: true });
  });
});
