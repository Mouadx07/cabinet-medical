import { fr } from '../../i18n/fr';
import { formatDateTime } from '../../ui/format/format';
import { PageHarness } from '../settings/testing/page-harness';
import { SystemHealthPage } from './system-health.page';
import { HEALTH_URL, aSystemHealth } from './testing/dashboard-fixtures';

const text = fr.pages.dashboards.health;

describe('SystemHealthPage (EF-56, D-02)', () => {
  let page: PageHarness<SystemHealthPage>;

  afterEach(() => page.verify());

  async function open(): Promise<void> {
    page = new PageHarness(SystemHealthPage, 'ADMIN');
    await page.render();
  }

  it('test_ef56_services_version_and_last_backup', async () => {
    await open();
    page.backend.expectOne(HEALTH_URL).flush(aSystemHealth());
    await page.done();
    const rows = [...page.root.querySelectorAll('tbody tr')].map((r) => r.textContent ?? '');
    expect(rows).toHaveLength(6);
    expect(rows[0]).toContain('API');
    expect(rows[0]).toContain(text.statuses.up);
    expect(rows[4]).toContain('Ollama');
    expect(rows[4]).toContain(text.statuses.down);
    expect(rows[5]).toContain(text.statuses.unknown);
    const tones = [...page.root.querySelectorAll('[data-testid="status-badge"]')].map((b) =>
      b.getAttribute('data-tone'),
    );
    expect(tones).toEqual(['success', 'success', 'success', 'success', 'danger', 'neutral']);
    expect(page.text('[data-testid="health-version"]')).toBe('1.0.0-rc.1');
    expect(page.text('[data-testid="health-backup"]')).toBe(formatDateTime('2026-12-04T22:30:00Z'));
    expect(page.text('[data-testid="health-checked"]')).toBe(
      formatDateTime('2026-12-05T09:15:00Z'),
    );
  });

  it('test_ef56_no_backup_yet', async () => {
    await open();
    page.backend.expectOne(HEALTH_URL).flush(aSystemHealth({ last_backup_at: null }));
    await page.done();
    expect(page.text('[data-testid="health-backup"]')).toBe(text.noBackup);
  });

  it('test_ef56_refresh_checks_again', async () => {
    await open();
    page.backend.expectOne(HEALTH_URL).flush(aSystemHealth());
    await page.done();
    await page.click('[data-testid="health-refresh"]');
    expect(
      page.root.querySelector<HTMLButtonElement>('[data-testid="health-refresh"]')?.disabled,
    ).toBe(true);
    page.backend.expectOne(HEALTH_URL).flush(aSystemHealth({ version: '1.0.1' }));
    await page.done();
    expect(page.text('[data-testid="health-version"]')).toBe('1.0.1');
  });

  it('test_s9_4_health_load_error_offers_retry', async () => {
    await open();
    page.backend
      .expectOne(HEALTH_URL)
      .flush({ code: 'x', message: 'x', fields: {} }, { status: 500, statusText: 'Error' });
    await page.done();
    expect(page.root.textContent).toContain(text.loadError);
    expect(page.root.querySelector('[data-testid="health-facts"]')).toBeNull();
    await page.click('[data-testid="retry"]');
    page.backend.expectOne(HEALTH_URL).flush(aSystemHealth());
    await page.done();
    expect(page.root.textContent).not.toContain(text.loadError);
  });
});
