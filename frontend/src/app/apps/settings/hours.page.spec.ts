import { fr } from '../../i18n/fr';
import { HoursPage } from './hours.page';
import { PageHarness } from './testing/page-harness';
import { aWeek } from './testing/settings-fixtures';

const text = fr.pages.settings.hours;
const URL = '/api/settings/opening-hours';

describe('HoursPage (EF-60, RG-26)', () => {
  let page: PageHarness<HoursPage>;

  async function open(week = aWeek()): Promise<void> {
    page = new PageHarness(HoursPage);
    await page.render();
    page.backend.expectOne({ method: 'GET', url: URL }).flush(week);
    await page.done();
  }

  afterEach(() => page.verify());

  it('EF-60 shows the 7 days; a closed day has its time inputs disabled', async () => {
    await open(aWeek({ is_open: true, start: '09:00:00', end: '18:00:00' }));
    expect(page.root.querySelectorAll('fieldset')).toHaveLength(7);
    expect(page.text('[data-testid="day-0"] legend')).toBe('Lundi');
    const mondayEnd = page.root.querySelector<HTMLInputElement>('#hours-0-end');
    expect(mondayEnd?.value).toBe('18:00');
    expect(mondayEnd?.disabled).toBe(false);
    expect(page.root.querySelector<HTMLInputElement>('#hours-1-start')?.disabled).toBe(true);
  });

  it('test_ef60_invalid_hours_end_equal_start_blocks_the_save', async () => {
    await open();
    await page.click('[data-testid="open-0"]');
    page.type('#hours-0-start', '09:00');
    page.type('#hours-0-end', '09:00');
    await page.save();
    page.backend.expectNone(URL);
    expect(page.text('#hours-0-end-error')).toBe(text.errors.endAfterStart);
    expect(document.activeElement?.id).toBe('hours-0-end');
  });

  it('EF-60 saves the whole week with each day version, closed days without times', async () => {
    await open();
    await page.click('[data-testid="open-0"]');
    page.type('#hours-0-start', '09:00');
    page.type('#hours-0-end', '18:00');
    page.type('#hours-0-break_start', '13:00');
    page.type('#hours-0-break_end', '14:00');
    await page.save();
    const request = page.backend.expectOne({ method: 'PUT', url: URL });
    const days = (request.request.body as { days: Record<string, unknown>[] }).days;
    expect(days).toHaveLength(7);
    expect(days[0]).toEqual({
      weekday: 0,
      version: 1,
      is_open: true,
      start: '09:00',
      end: '18:00',
      break_start: '13:00',
      break_end: '14:00',
    });
    expect(days[6]).toEqual({
      weekday: 6,
      version: 1,
      is_open: false,
      start: null,
      end: null,
      break_start: null,
      break_end: null,
    });
    request.flush(aWeek({ is_open: true, start: '09:00:00', end: '18:00:00', version: 2 }));
    await page.done();
    expect(page.success).toHaveBeenCalledWith(text.saved);
  });

  it('EF-60 a server field error lands under its field', async () => {
    await open(aWeek({ is_open: true, start: '09:00:00', end: '18:00:00' }));
    page.type('#hours-0-end', '17:00');
    await page.save();
    page.backend
      .expectOne({ method: 'PUT', url: URL })
      .flush(
        { code: 'validation_error', message: 'Invalide', fields: { 'days.0.end': ['Trop tôt.'] } },
        { status: 400, statusText: 'Bad Request' },
      );
    await page.done();
    expect(page.text('#hours-0-end-error')).toBe('Trop tôt.');
  });

  it('§9.4 load error offers « Réessayer »', async () => {
    page = new PageHarness(HoursPage);
    await page.render();
    page.backend
      .expectOne(URL)
      .flush({ code: 'server_error', message: 'x' }, { status: 500, statusText: 'Error' });
    await page.done();
    expect(page.text('[data-testid="form-error"]')).toContain(text.loadError);
    await page.click('[data-testid="retry"]');
    page.backend.expectOne(URL).flush(aWeek());
    await page.done();
    expect(page.root.querySelectorAll('fieldset')).toHaveLength(7);
  });
});
