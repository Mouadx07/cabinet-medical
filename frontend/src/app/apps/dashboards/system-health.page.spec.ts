import { fr } from '../../i18n/fr';
import { formatDateTime } from '../../ui/format/format';
import { PageHarness } from '../settings/testing/page-harness';
import { SystemHealthPage } from './system-health.page';
import { HEALTH_URL, aSystemHealth } from './testing/dashboard-fixtures';
import { A_MODEL } from '../agenda/testing/noshow-fixtures';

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

  it('test_ef56_ef74_noshow_model_version_date_and_auc_vs_baseline', async () => {
    await open();
    page.backend
      .expectOne(HEALTH_URL)
      .flush(aSystemHealth({ noshow_model: { available: true, ...A_MODEL } }));
    await page.done();
    expect(page.text('[data-testid="health-noshow"] h2')).toBe(text.noshow);
    expect(page.text('[data-testid="health-noshow-kind"]')).toBe('Régression logistique');
    expect(page.text('[data-testid="health-noshow-version"]')).toBe('20261207-235900');
    expect(page.text('[data-testid="health-noshow-trained"]')).toBe(
      formatDateTime('2026-12-07T23:59:00Z'),
    );
    expect(page.text('[data-testid="health-noshow-auc"]')).toBe('0,59 (référence 0,56)');
    // The Administrateur gets the model only: never a forecast.
    page.backend.expectNone((r) => r.url.startsWith('/api/predictions'));
  });

  it('test_ef56_ef74_no_model_says_aucun_modele_entraine', async () => {
    await open();
    page.backend.expectOne(HEALTH_URL).flush(aSystemHealth());
    await page.done();
    expect(page.text('[data-testid="health-noshow-none"]')).toBe('Aucun modèle entraîné');
    expect(page.root.querySelector('[data-testid="health-noshow-auc"]')).toBeNull();
  });

  it('test_s9_4_noshow_block_follows_loading_and_error', async () => {
    await open();
    // Loading: no block before the health answers; error: none either, « Réessayer » instead.
    expect(page.root.querySelector('[data-testid="health-noshow"]')).toBeNull();
    page.backend
      .expectOne(HEALTH_URL)
      .flush({ code: 'x', message: 'x', fields: {} }, { status: 500, statusText: 'Error' });
    await page.done();
    expect(page.root.querySelector('[data-testid="health-noshow"]')).toBeNull();
    await page.click('[data-testid="retry"]');
    page.backend.expectOne(HEALTH_URL).flush(aSystemHealth());
    await page.done();
    expect(page.root.querySelector('[data-testid="health-noshow"]')).not.toBeNull();
  });

  it('test_enf26_grafana_link_when_monitoring_enabled', async () => {
    await open();
    page.backend
      .expectOne(HEALTH_URL)
      .flush(
        aSystemHealth({ monitoring: { enabled: true, grafana_url: 'http://127.0.0.1:3000' } }),
      );
    await page.done();
    expect(page.text('[data-testid="health-monitoring"] h2')).toBe(text.monitoring);
    const link = page.root.querySelector<HTMLAnchorElement>('[data-testid="health-grafana-link"]');
    expect(link).not.toBeNull();
    expect(link?.getAttribute('href')).toBe('http://127.0.0.1:3000');
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toBe('noopener');
    expect(link?.textContent).toContain('Ouvrir la supervision (Grafana)');
    expect(link?.getAttribute('aria-describedby')).toBe('health-grafana-hint');
    expect(page.text('[data-testid="health-grafana-hint"]')).toBe(
      'Accessible uniquement depuis le serveur du cabinet',
    );
    expect(page.root.querySelector('[data-testid="health-monitoring-off"]')).toBeNull();
  });

  it('test_enf26_supervision_non_activee_when_off', async () => {
    await open();
    page.backend.expectOne(HEALTH_URL).flush(aSystemHealth());
    await page.done();
    expect(page.text('[data-testid="health-monitoring-off"]')).toBe('Supervision non activée');
    expect(page.root.querySelector('[data-testid="health-grafana-link"]')).toBeNull();
  });

  it('test_enf26_monitoring_block_follows_loading_and_error', async () => {
    await open();
    // Loading: no block yet; error: none either, « Réessayer » instead.
    expect(page.root.querySelector('[data-testid="health-monitoring"]')).toBeNull();
    page.backend
      .expectOne(HEALTH_URL)
      .flush({ code: 'x', message: 'x', fields: {} }, { status: 500, statusText: 'Error' });
    await page.done();
    expect(page.root.querySelector('[data-testid="health-monitoring"]')).toBeNull();
    expect(page.root.textContent).toContain(text.loadError);
    await page.click('[data-testid="retry"]');
    page.backend
      .expectOne(HEALTH_URL)
      .flush(
        aSystemHealth({ monitoring: { enabled: true, grafana_url: 'http://127.0.0.1:3000' } }),
      );
    await page.done();
    expect(page.root.querySelector('[data-testid="health-grafana-link"]')).not.toBeNull();
  });
});
