import { HttpTestingController } from '@angular/common/http/testing';
import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { APPS, appById } from '../../core/apps/app-registry';
import { settle } from '../../core/auth/testing/auth-fakes';
import { fr } from '../../i18n/fr';
import { query } from '../../testing/dom';
import { FOCUS_SEARCH_STATE } from '../launcher/launcher.page';
import { AppNavbar } from '../navbar/app-navbar';
import { flushNotifications, shellProviders, signIn } from '../testing/shell-testing';
import { AppLayout, appIdFromUrl } from './app-layout';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '<p data-testid="screen">{{ text }}</p>',
})
class DummyScreen {
  protected readonly text = 'Écran';
}

describe('AppLayout and AppNavbar', () => {
  let backend: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: 'apps',
            component: AppLayout,
            children: [
              { path: 'billing', component: DummyScreen },
              { path: 'patients/doublons', component: DummyScreen },
            ],
          },
        ]),
        ...shellProviders(),
      ],
    });
    backend = TestBed.inject(HttpTestingController);
  });

  afterEach(() => backend.verify());

  it('test_t13_navbar_shows_the_current_app_and_a_launcher_button', async () => {
    await signIn('SECRETAIRE');
    const harness = await RouterTestingHarness.create('/apps/billing');
    TestBed.tick();
    flushNotifications();
    await settle();
    const page = harness.routeNativeElement?.ownerDocument.body ?? document.body;

    expect(query(page, '[data-testid="app-name"]').textContent?.trim()).toBe('Facturation');
    expect(query(page, '[data-testid="home-button"]').getAttribute('href')).toBe('/');
    expect(query(page, '[data-testid="home-button"]').getAttribute('aria-label')).toBe(
      fr.shell.home,
    );
    expect(query(page, '[data-testid="screen"]').textContent).toBe('Écran');
    expect(query(page, '[data-testid="bell"]')).toBeTruthy();
    expect(query(page, '[data-testid="avatar"]')).toBeTruthy();
  });

  it('test_t13_navbar_search_and_ctrl_k_open_the_launcher_search', async () => {
    await signIn('MEDECIN');
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const fixture = TestBed.createComponent(AppNavbar);
    fixture.componentRef.setInput('app', appById('agenda'));
    fixture.detectChanges();
    TestBed.tick();
    flushNotifications();
    await fixture.whenStable();

    query<HTMLButtonElement>(fixture.nativeElement, '[data-testid="search-button"]').click();
    const event = new KeyboardEvent('keydown', {
      key: 'k',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    document.body.dispatchEvent(event);

    expect(navigate).toHaveBeenCalledTimes(2);
    expect(navigate).toHaveBeenCalledWith('/', { state: { [FOCUS_SEARCH_STATE]: true } });
    expect(event.defaultPrevented).toBe(true);
  });

  it('test_t13_navbar_renders_the_app_menus_as_pills', async () => {
    await signIn('MEDECIN');
    const patients = APPS[0];
    const fixture = TestBed.createComponent(AppNavbar);
    fixture.componentRef.setInput('app', {
      ...patients,
      menus: [
        { label: 'Patients', path: '/apps/patients' },
        { label: 'Doublons', path: '/apps/patients/doublons' },
      ],
    });
    fixture.detectChanges();
    TestBed.tick();
    flushNotifications();
    await fixture.whenStable();

    const nav = query(fixture.nativeElement, 'nav');
    expect(nav.getAttribute('aria-label')).toBe('Menu Patients');
    expect([...nav.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      '/apps/patients',
      '/apps/patients/doublons',
    ]);
  });

  it('test_ef17_patients_menus_mark_only_the_current_page', async () => {
    await signIn('SECRETAIRE');
    const harness = await RouterTestingHarness.create('/apps/patients/doublons?q=amrani');
    TestBed.tick();
    flushNotifications();
    await settle();
    harness.detectChanges();
    const page = harness.routeNativeElement?.ownerDocument.body ?? document.body;

    const links = [...query(page, 'nav').querySelectorAll('a')];
    expect(links.map((a) => a.textContent?.trim())).toEqual(['Patients', 'Doublons', 'Archivés']);
    // « Patients » is exact: its sub-page « Doublons » is the current one, not both.
    expect(links.map((a) => a.getAttribute('aria-current'))).toEqual([null, 'page', null]);
  });

  it('test_t13_app_without_menus_has_no_menu_bar', async () => {
    await signIn('ADMIN');
    const fixture = TestBed.createComponent(AppNavbar);
    fixture.componentRef.setInput('app', appById('users'));
    fixture.detectChanges();
    TestBed.tick();
    flushNotifications();
    await fixture.whenStable();

    expect((fixture.nativeElement as HTMLElement).querySelector('nav')).toBeNull();
  });

  it('test_t13_app_id_is_read_from_the_url', () => {
    expect(appIdFromUrl('/apps/patients/12?x=1')).toBe('patients');
    expect(appIdFromUrl('/apps/waiting-room')).toBe('waiting-room');
    expect(appIdFromUrl('/')).toBeNull();
  });
});
