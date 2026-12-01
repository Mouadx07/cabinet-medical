import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MessageService } from 'primeng/api';

import { fr } from '../../i18n/fr';
import { authInterceptor } from '../http/auth.interceptor';
import { errorInterceptor } from '../http/error.interceptor';
import { AUTH_SYNC } from './auth-sync';
import { AuthService } from './auth.service';
import { BrowserLocation } from './browser-location';
import { InactivityService } from './inactivity.service';
import { InactivityWarningDialog } from './inactivity-warning.dialog';
import {
  FakeAuthSyncHub,
  FakeBrowserLocation,
  FakeTabSync,
  sessionFor,
} from './testing/auth-fakes';

const MINUTE = 60_000;

describe('InactivityService (EF-04)', () => {
  let backend: HttpTestingController;
  let auth: AuthService;
  let inactivity: InactivityService;
  let hub: FakeAuthSyncHub;
  let otherTab: FakeTabSync;
  let refresh: ReturnType<typeof vi.spyOn>;
  let expire: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    vi.useFakeTimers();
    hub = new FakeAuthSyncHub();
    const thisTab = hub.tab();
    otherTab = hub.tab();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([authInterceptor, errorInterceptor])),
        provideHttpClientTesting(),
        MessageService,
        { provide: AUTH_SYNC, useValue: thisTab },
        { provide: BrowserLocation, useValue: new FakeBrowserLocation() },
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(AuthService);
    inactivity = TestBed.inject(InactivityService);

    const done = auth.login('medecin@medicab.test', 'motdepasse-solide');
    backend.expectOne('/api/auth/login').flush(sessionFor());
    await done;
    TestBed.tick();
    refresh = vi.spyOn(auth, 'refresh').mockResolvedValue('ok');
    expire = vi.spyOn(auth, 'expire').mockResolvedValue();
  });

  afterEach(() => {
    vi.useRealTimers();
    backend.verify();
  });

  function act(type = 'keydown'): void {
    document.dispatchEvent(new Event(type));
  }

  it('test_ef04_inactivity_warning_appears_at_28_minutes', () => {
    vi.advanceTimersByTime(28 * MINUTE - 1_000);
    expect(inactivity.warningVisible()).toBe(false);

    vi.advanceTimersByTime(1_000);
    expect(inactivity.warningVisible()).toBe(true);
    expect(inactivity.secondsLeft()).toBe(120);

    vi.advanceTimersByTime(30_000);
    expect(inactivity.secondsLeft()).toBe(90);
    expect(expire).not.toHaveBeenCalled();
  });

  it('test_ef04_session_expires_after_30_minutes_without_activity', () => {
    vi.advanceTimersByTime(30 * MINUTE);

    expect(expire).toHaveBeenCalledTimes(1);
    expect(inactivity.warningVisible()).toBe(false);
  });

  it('test_ef04_activity_restarts_the_30_minutes', () => {
    vi.advanceTimersByTime(20 * MINUTE);
    act('pointerdown');
    vi.advanceTimersByTime(20 * MINUTE);

    expect(inactivity.warningVisible()).toBe(false);
    vi.advanceTimersByTime(8 * MINUTE);
    expect(inactivity.warningVisible()).toBe(true);
    expect(expire).not.toHaveBeenCalled();
  });

  it('test_d18_activity_in_another_tab_keeps_this_tab_alive', () => {
    vi.advanceTimersByTime(25 * MINUTE);
    otherTab.post({ type: 'activity', at: Date.now() });
    vi.advanceTimersByTime(25 * MINUTE);

    expect(inactivity.warningVisible()).toBe(false);
    expect(expire).not.toHaveBeenCalled();
  });

  it('test_d18_activity_in_another_tab_closes_the_warning', () => {
    vi.advanceTimersByTime(28 * MINUTE);
    otherTab.post({ type: 'activity', at: Date.now() });

    expect(inactivity.warningVisible()).toBe(false);
  });

  it('test_d18_activity_is_shared_at_most_every_15_seconds', () => {
    const shared = () => hub.posted.filter((message) => message.type === 'activity');
    act();
    act();
    vi.advanceTimersByTime(10_000);
    act();
    expect(shared()).toHaveLength(1);

    vi.advanceTimersByTime(5_000);
    expect(shared()).toHaveLength(2);
    vi.advanceTimersByTime(60_000);
    expect(shared()).toHaveLength(2);
  });

  it('test_d18_the_last_activity_of_a_burst_reaches_the_other_tabs', () => {
    act();
    vi.advanceTimersByTime(14_000);
    act();
    const lastActivity = Date.now();
    vi.advanceTimersByTime(1_000);

    expect(hub.posted.at(-1)).toEqual({ type: 'activity', at: lastActivity });
  });

  it('test_ef04_passive_activity_does_not_dismiss_the_warning', () => {
    vi.advanceTimersByTime(28 * MINUTE);
    act('mousemove');

    expect(inactivity.warningVisible()).toBe(true);
  });

  it('test_ef04_stay_connected_closes_the_warning_and_slides_the_session', () => {
    vi.advanceTimersByTime(28 * MINUTE);

    inactivity.stayConnected();

    expect(inactivity.warningVisible()).toBe(false);
    expect(refresh).toHaveBeenCalled();
    expect(hub.posted.at(-1)).toEqual({ type: 'activity', at: Date.now() });
    vi.advanceTimersByTime(29 * MINUTE);
    expect(expire).not.toHaveBeenCalled();
  });

  it('test_d17_active_user_gets_a_refresh_before_the_token_expires', () => {
    vi.advanceTimersByTime(5 * MINUTE);
    act();
    vi.advanceTimersByTime(9 * MINUTE - 1_000);
    expect(refresh).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1_000);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('test_d17_idle_user_gets_no_refresh', () => {
    vi.advanceTimersByTime(27 * MINUTE);

    expect(refresh).not.toHaveBeenCalled();
  });

  it('test_d17_returning_user_with_an_expired_token_is_refreshed_at_once', () => {
    vi.advanceTimersByTime(20 * MINUTE);
    act();
    vi.advanceTimersByTime(0);

    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('test_ef05_logout_stops_the_timer', async () => {
    vi.spyOn(auth, 'logout').mockImplementation(async () => {
      auth.switchAccount();
    });
    await inactivity.logoutNow();
    TestBed.tick();
    vi.advanceTimersByTime(30 * MINUTE);

    expect(inactivity.warningVisible()).toBe(false);
    expect(expire).not.toHaveBeenCalled();
  });

  it('test_ef04_warning_dialog_shows_the_countdown_and_keeps_the_session', async () => {
    const fixture = TestBed.createComponent(InactivityWarningDialog);
    vi.advanceTimersByTime(28 * MINUTE);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const dialog = element.querySelector('[role="alertdialog"]');

    expect(dialog?.textContent).toContain(fr.pages.inactivity.heading);
    expect(element.querySelector('[data-testid="inactivity-countdown"]')?.textContent).toContain(
      '2:00',
    );
    const stay = [...element.querySelectorAll('button')].find((button) =>
      button.textContent?.includes(fr.pages.inactivity.stay),
    );
    expect(stay).toBeDefined();
    stay?.click();
    await fixture.whenStable();

    expect(element.querySelector('[role="alertdialog"]')).toBeNull();
    expect(refresh).toHaveBeenCalled();
  });
});
