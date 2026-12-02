import { TestBed } from '@angular/core/testing';

import { fr } from '../../i18n/fr';
import { FreshnessIndicator } from './freshness-indicator';
import { NavbarStatus } from './navbar-status.service';

const NOW = new Date('2025-07-14T09:00:00Z');

describe('FreshnessIndicator (D-42, EF-31)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'], now: NOW });
  });

  afterEach(() => vi.useRealTimers());

  function render(): { root: HTMLElement; status: NavbarStatus; detect: () => void } {
    const fixture = TestBed.createComponent(FreshnessIndicator);
    fixture.detectChanges();
    return {
      root: fixture.nativeElement as HTMLElement,
      status: TestBed.inject(NavbarStatus),
      detect: () => fixture.detectChanges(),
    };
  }

  it('test_d42_shows_nothing_until_a_screen_reports_a_refresh', () => {
    const { root } = render();
    expect(root.querySelector('[data-testid="freshness"]')).toBeNull();
  });

  it('test_d42_counts_seconds_since_the_last_refresh', () => {
    const { root, status, detect } = render();
    status.updated();
    detect();
    expect(root.textContent?.trim()).toBe(fr.shell.updatedAgo(0));

    vi.advanceTimersByTime(4000);
    detect();
    expect(root.textContent?.trim()).toBe(fr.shell.updatedAgo(4));
  });

  it('test_d42_failed_refresh_shows_a_warning_and_clear_hides_it', () => {
    const { root, status, detect } = render();
    status.updated();
    vi.advanceTimersByTime(12_000);
    status.failed();
    detect();
    const pill = root.querySelector<HTMLElement>('[data-testid="freshness"]');
    expect(pill?.dataset['failed']).toBe('true');
    expect(pill?.textContent?.trim()).toBe(fr.shell.updateFailed(12));
    expect(pill?.className).toContain('text-warning');

    status.clear();
    detect();
    expect(root.querySelector('[data-testid="freshness"]')).toBeNull();
  });

  it('test_d42_failed_without_a_refresh_stays_hidden', () => {
    const { root, status, detect } = render();
    status.failed();
    detect();
    expect(status.freshness()).toBeNull();
    expect(root.querySelector('[data-testid="freshness"]')).toBeNull();
  });
});
