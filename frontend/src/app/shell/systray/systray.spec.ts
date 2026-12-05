import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { Notifications } from '../../core/api/models';
import { BrowserLocation } from '../../core/auth/browser-location';
import { FakeBrowserLocation, settle } from '../../core/auth/testing/auth-fakes';
import { fr } from '../../i18n/fr';
import { query } from '../../testing/dom';
import {
  NOTIFICATIONS_URL,
  flushNotifications,
  shellProviders,
  signIn,
} from '../testing/shell-testing';
import { NOTIFICATIONS_POLL_MS } from './notifications.service';
import { Systray } from './systray';

const THREE: Notifications = {
  items: [
    { key: 'arrived_patients', app: 'waiting-room', count: 2 },
    { key: 'stale_drafts', app: 'consultations', count: 1 },
  ],
  total: 3,
};

describe('Systray', () => {
  let backend: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [Systray],
      providers: [provideRouter([]), ...shellProviders()],
    });
    backend = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.querySelectorAll('.cdk-overlay-container').forEach((node) => node.remove());
    backend.verify();
  });

  async function render() {
    const fixture = TestBed.createComponent(Systray);
    fixture.detectChanges();
    TestBed.tick();
    const host = fixture.nativeElement as HTMLElement;
    const stable = async () => {
      await settle();
      await fixture.whenStable();
    };
    const open = async (testId: string) => {
      query<HTMLButtonElement>(host, `[data-testid="${testId}"]`).click();
      await stable();
      return query(document.body, '[role="menu"]');
    };
    return { fixture, host, stable, open };
  }

  it('test_d04_bell_count_matches_polled_endpoint', async () => {
    await signIn('MEDECIN');
    const { host, stable, open } = await render();

    expect(flushNotifications(THREE)).toBe(1);
    await stable();

    const bell = query(host, '[data-testid="bell"]');
    expect(query(bell, '[data-testid="bell-count"]').textContent?.trim()).toBe('3');
    expect(bell.getAttribute('aria-label')).toBe(fr.shell.notificationsUnread(3));

    const menu = await open('bell');
    const items = [...menu.querySelectorAll<HTMLAnchorElement>('a')];
    expect(items.map((item) => item.textContent?.trim())).toEqual([
      '2 patients arrivés pour vous',
      '1 brouillon non finalisé depuis plus de 24 h',
    ]);
    expect(items.map((item) => item.getAttribute('href'))).toEqual([
      '/apps/waiting-room',
      '/apps/consultations',
    ]);
  });

  it('test_d04_polls_every_30_seconds', async () => {
    await signIn('SECRETAIRE');
    vi.useFakeTimers();
    const { host, fixture } = await render();
    expect(flushNotifications()).toBe(1);

    vi.advanceTimersByTime(NOTIFICATIONS_POLL_MS - 1);
    expect(backend.match(NOTIFICATIONS_URL)).toHaveLength(0);

    vi.advanceTimersByTime(1);
    expect(
      flushNotifications({
        items: [{ key: 'appointments_to_confirm', app: 'agenda', count: 4 }],
        total: 4,
      }),
    ).toBe(1);
    vi.useRealTimers();
    await settle();
    await fixture.whenStable();

    expect(query(host, '[data-testid="bell-count"]').textContent?.trim()).toBe('4');
  });

  it('test_d04_no_badge_when_nothing_to_report', async () => {
    await signIn('RESPONSABLE');
    const { host, stable, open } = await render();
    flushNotifications();
    await stable();

    const bell = query(host, '[data-testid="bell"]');
    expect(bell.querySelector('[data-testid="bell-count"]')).toBeNull();
    expect(bell.getAttribute('aria-label')).toBe(fr.shell.notifications);
    expect((await open('bell')).textContent).toContain(fr.shell.noNotifications);
  });

  it('test_d04_poll_error_keeps_the_last_counts', async () => {
    await signIn('MEDECIN');
    vi.useFakeTimers();
    const { host, fixture } = await render();
    flushNotifications(THREE);

    vi.advanceTimersByTime(NOTIFICATIONS_POLL_MS);
    backend
      .expectOne(NOTIFICATIONS_URL)
      .flush({ code: 'server_error', message: 'x', fields: {} }, { status: 500, statusText: 'x' });
    vi.useRealTimers();
    await settle();
    await fixture.whenStable();

    expect(query(host, '[data-testid="bell-count"]').textContent?.trim()).toBe('3');
  });

  it('test_d04_no_polling_when_signed_out', async () => {
    await render();

    backend.expectNone(NOTIFICATIONS_URL);
  });

  it('test_d19_no_polling_while_a_password_change_is_forced', async () => {
    await signIn('MEDECIN', { must_change_password: true });
    await render();

    backend.expectNone(NOTIFICATIONS_URL);
  });

  it('test_d06_avatar_menu_shows_identity_and_hides_the_theme_item', async () => {
    await signIn('MEDECIN');
    const { host, open } = await render();
    flushNotifications();

    expect(query(host, '[data-testid="avatar"]').textContent?.trim()).toBe('SB');
    const menu = await open('avatar');

    const identity = query(menu, '[data-testid="identity"]');
    expect(identity.textContent).toContain('Salma Bennani');
    expect(identity.textContent).toContain('medecin@medicab.test');
    expect(identity.textContent).toContain('Médecin');
    expect(menu.textContent).toContain(fr.shell.changePassword);
    expect(menu.textContent).not.toMatch(/th[eè]me|sombre/i);
  });

  it('test_enf18_avatar_name_starts_with_the_visible_initials', async () => {
    // WCAG 2.5.3 (label in name): the button shows « SB », so its name contains it.
    await signIn('MEDECIN');
    const { host } = await render();
    flushNotifications();

    const avatar = query(host, '[data-testid="avatar"]');
    expect(avatar.getAttribute('aria-label')).toBe('SB · menu utilisateur de Salma Bennani');
  });

  it('test_ef05_logout_from_avatar_menu', async () => {
    await signIn('ADMIN');
    const { open } = await render();
    flushNotifications();
    const menu = await open('avatar');

    query<HTMLButtonElement>(menu, '[data-testid="logout"]').click();
    backend.expectOne('/api/auth/logout').flush(null, { status: 204, statusText: 'No Content' });
    await settle();

    const location = TestBed.inject(BrowserLocation) as unknown as FakeBrowserLocation;
    expect(location.replaced).toEqual(['/login']);
  });
});
