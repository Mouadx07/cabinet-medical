import { fr } from '../../i18n/fr';
import { ClinicPage } from './clinic.page';
import { PageHarness } from './testing/page-harness';
import { aClinic } from './testing/settings-fixtures';

const text = fr.pages.settings.clinic;
const CLINIC = '/api/settings/clinic';

describe('ClinicPage (EF-62, RG-26)', () => {
  let page: PageHarness<ClinicPage>;

  async function open(clinic = aClinic()): Promise<void> {
    page = new PageHarness(ClinicPage);
    await page.render();
    page.backend.expectOne({ method: 'GET', url: CLINIC }).flush(clinic);
    await page.done();
  }

  afterEach(() => page.verify());

  it('EF-62 shows the header fields and the saved logo', async () => {
    await open(aClinic({ logo: 'data:image/png;base64,AAAA' }));
    expect(page.root.querySelector<HTMLInputElement>('#clinic-name')?.value).toBe(
      'Cabinet Al Amal',
    );
    expect(page.root.querySelector('img')?.getAttribute('alt')).toBe(text.logoAlt);
  });

  it('EF-62 saves the header as multipart with the version and the new logo', async () => {
    stubObjectUrls();
    await open();
    page.type('#clinic-address', '5 avenue Hassan II, Rabat');
    const logo = new File([new Uint8Array(8)], 'logo.png', { type: 'image/png' });
    const input = page.root.querySelector<HTMLInputElement>('#clinic-logo');
    Object.defineProperty(input, 'files', { value: [logo] });
    input?.dispatchEvent(new Event('change'));
    await page.save();
    const request = page.backend.expectOne({ method: 'PATCH', url: CLINIC });
    const fields = PageHarness.fields(request.request.body);
    expect(fields['address']).toBe('5 avenue Hassan II, Rabat');
    expect(fields['version']).toBe('2');
    expect(fields['logo']).toBeInstanceOf(File);
    expect(fields['remove_logo']).toBeUndefined();
    request.flush(aClinic({ version: 3, address: '5 avenue Hassan II, Rabat' }));
    await page.done();
    expect(page.success).toHaveBeenCalledWith(text.saved);
  });

  it('EF-62 validation: name required, Moroccan phone (RG-06)', async () => {
    await open();
    page.type('#clinic-name', '');
    page.type('#clinic-phone', '12345');
    await page.save();
    page.backend.expectNone(CLINIC);
    expect(page.text('#clinic-name-error')).toBe(fr.validation.required);
    expect(page.text('#clinic-phone-error')).toBeTruthy();
    expect(document.activeElement?.id).toBe('clinic-name');
  });

  it('RG-26 a stale version opens the 409 dialog', async () => {
    await open();
    page.type('#clinic-name', 'Cabinet Ibn Sina');
    await page.save();
    page.backend.expectOne({ method: 'PATCH', url: CLINIC }).flush(
      {
        code: 'stale_version',
        message: 'Modifié',
        fields: {},
        modified_by: 'Nadia Tazi',
        modified_at: '2026-12-01T10:00:00Z',
      },
      { status: 409, statusText: 'Conflict' },
    );
    await page.done();
    expect(document.body.textContent).toContain('Nadia Tazi');
  });
});

function stubObjectUrls(): void {
  URL.createObjectURL = vi.fn(() => 'blob:logo');
  URL.revokeObjectURL = vi.fn();
}
