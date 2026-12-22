import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MessageService } from 'primeng/api';

import { settle } from '../core/auth/testing/auth-fakes';
import { APPS } from '../core/apps/app-registry';
import { NotificationService } from '../core/notifications/notification.service';
import { fr } from '../i18n/fr';
import { query } from '../testing/dom';
import { inMemoryPreferences } from '../testing/preferences';
import { CHART_FACTORY } from '../ui/charts/chart-engine';
import { DesignSystemPage } from './design-system.page';

const text = fr.pages.designSystem;

describe('DesignSystemPage (cahier §9.6, L-04)', () => {
  let fixture: ComponentFixture<DesignSystemPage>;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        MessageService,
        inMemoryPreferences(),
        {
          provide: CHART_FACTORY,
          useValue: () =>
            Promise.resolve({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn() }),
        },
      ],
    });
    fixture = TestBed.createComponent(DesignSystemPage);
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
  });

  afterEach(() => document.documentElement.removeAttribute('data-theme'));

  function el(): HTMLElement {
    return fixture.nativeElement as HTMLElement;
  }

  it('L-04 shows every app pictogram at both sizes', () => {
    const icons = query(el(), '[data-testid="app-icons"]');
    for (const app of APPS) {
      const item = query(icons, `[data-app="${app.id}"]`);
      expect(item.querySelectorAll('[data-testid="app-icon"]')).toHaveLength(2);
      expect(item.textContent).toContain(app.label);
    }
  });

  it('L-04 shows a status pill in every tone', () => {
    const tones = [
      ...query(el(), '[data-testid="status-badges"]').querySelectorAll<HTMLElement>(
        '[data-testid="status-badge"]',
      ),
    ].map((badge) => badge.dataset['tone']);
    expect(tones).toEqual(['success', 'warning', 'danger', 'info', 'neutral']);
  });

  it('L-04 shows each button kind enabled, disabled and pending', () => {
    const table = query(el(), '[data-testid="button-states"]');
    const states = (state: string) => [
      ...table.querySelectorAll<HTMLButtonElement>(`[data-button-state="${state}"]`),
    ];
    expect(states('default').every((button) => !button.disabled)).toBe(true);
    expect(states('disabled').every((button) => button.disabled)).toBe(true);
    expect(states('pending').every((button) => button.disabled && button.ariaBusy === 'true')).toBe(
      true,
    );
    expect(states('pending')).toHaveLength(3);
  });

  it('L-04 T-24 shows the image field of the kit, labelled, with its hint', () => {
    const demo = query(el(), '[data-testid="image-upload-demo"]');
    expect(query(demo, 'label').textContent).toContain(text.imageLabel);
    expect(query(demo, '#ds-image').getAttribute('accept')).toBe('image/png,image/jpeg');
    expect(query(demo, '#ds-image').getAttribute('aria-describedby')).toBe('ds-image-hint');
  });

  it('L-04 tokens table lists every colour token with a light and a dark swatch', () => {
    const rows = query(el(), '[data-testid="tokens-table"]').querySelectorAll('tbody tr');
    expect(rows.length).toBeGreaterThanOrEqual(21);
    const first = rows[0];
    expect(first.querySelector('[data-theme="light"]')).not.toBeNull();
    expect(first.querySelector('[data-theme="dark"]')).not.toBeNull();
  });

  it('L-04 shows the chatter next to the form demo, with its states', () => {
    const demo = query(el(), '[data-testid="form-view-demo"]');
    expect(demo.querySelector('mc-form-view')).not.toBeNull();
    expect(query(demo, '[data-testid="chatter"]').getAttribute('aria-label')).toBe(
      fr.chatter.heading,
    );
    for (const state of ['data', 'loading', 'empty', 'error', 'readonly']) {
      expect(demo.querySelector(`[data-chatter-state="${state}"]`)).not.toBeNull();
    }
  });

  it('test_ef25_shows_the_calendar_view_with_its_states_and_the_undo_toast', () => {
    const demo = query(el(), '[data-testid="calendar-view-demo"]');
    expect(demo.querySelector('[data-testid="calendar-title"]')).not.toBeNull();
    for (const state of ['data', 'loading', 'empty', 'error']) {
      expect(el().querySelector(`[data-calendar-state="${state}"]`)).not.toBeNull();
    }
    const undoable = vi.spyOn(TestBed.inject(NotificationService), 'undoable');
    query<HTMLButtonElement>(el(), '[data-testid="undo-toast-demo"]').click();
    expect(undoable).toHaveBeenCalledWith(text.undoToastDetail, expect.any(Function));
  });

  it('D-06 the dark preview applies the dark tokens to this page only', () => {
    const page = query(el(), '[data-testid="design-system-page"]');
    const toggle = query<HTMLButtonElement>(el(), '[data-testid="dark-preview"]');
    expect(page.getAttribute('data-theme')).toBeNull();

    toggle.click();
    fixture.detectChanges();
    expect(page.getAttribute('data-theme')).toBe('dark');
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(toggle.textContent).toContain(text.darkPreview);
    expect(document.documentElement.getAttribute('data-theme')).not.toBe('dark');

    toggle.click();
    fixture.detectChanges();
    expect(page.getAttribute('data-theme')).toBeNull();
  });
  it('D-42 shows the patient identity bar, the vital trend and the line chart', () => {
    const demo = query(el(), '[data-testid="patient-kit-demo"]');
    expect(demo.querySelectorAll('mc-patient-identity-bar')).toHaveLength(2);
    expect(demo.querySelectorAll('[data-testid="allergy-chip"]')).toHaveLength(2);
    expect(query(demo, '[data-testid="vital-trend-threshold"]')).toBeTruthy();
    expect(demo.querySelector('mc-line-chart [data-testid="chart-data"]')).not.toBeNull();
  });

  it('test_ef74_shows_the_risk_badge_at_each_level_and_pending', () => {
    const demo = query(el(), '[data-testid="risk-badge-demo"]');
    const levels = [...demo.querySelectorAll<HTMLElement>('[data-testid="risk-badge"]')].map(
      (badge) => badge.dataset['level'],
    );
    expect(levels).toEqual(['faible', 'moyen', 'élevé']);
    expect(demo.querySelectorAll('[data-testid="risk-tooltip"]')).toHaveLength(3);
    expect(demo.querySelector('[data-testid="risk-badge-pending"]')).not.toBeNull();
  });

  it('test_ef74_shows_the_filter_chips_enabled_and_without_forecast', () => {
    const demo = query(el(), '[data-testid="filter-chips-demo"]');
    const chips = [...demo.querySelectorAll<HTMLButtonElement>('[data-testid="filter-chip"]')];
    expect(chips.map((chip) => chip.disabled)).toEqual([
      ...[false, false, false, false],
      ...[false, true, true, true],
    ]);
  });

  it('test_ef55_shows_the_kpi_cards_and_the_graph_view', () => {
    const demo = query(el(), '[data-testid="dashboard-kit-demo"]');
    expect(demo.querySelectorAll('mc-kpi-card')).toHaveLength(4);
    expect(demo.querySelectorAll('[data-testid="kpi-formula"]')).toHaveLength(4);
    expect(demo.querySelectorAll('[data-testid="kpi-icon"]')).toHaveLength(4);
    expect(demo.querySelectorAll('[data-testid="kpi-sparkline"]')).toHaveLength(2);
    expect(demo.querySelector('mc-graph-view [data-testid="graph-types"]')).not.toBeNull();
    expect(demo.querySelector('mc-graph-view [data-testid="graph-measure"]')).not.toBeNull();
  });

  it('L-04 list rows carry their actions, named for screen readers', () => {
    const action = query(el(), '[data-testid="list-view-demo"] [data-testid="row-action"]');
    expect(action.textContent?.trim()).toBe(text.rowOpen);
    expect(action.getAttribute('aria-label')).toContain('Ouvrir la fiche de');
  });
});
