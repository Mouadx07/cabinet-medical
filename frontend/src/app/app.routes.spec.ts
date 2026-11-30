import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { Router, TitleStrategy, provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { routes } from './app.routes';
import { APPS } from './core/apps/app-registry';
import { MedicabTitleStrategy } from './core/routing/title-strategy';
import { fr } from './i18n/fr';

async function navigate(url: string): Promise<{ harness: RouterTestingHarness; text: string }> {
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url);
  harness.detectChanges();
  return { harness, text: (harness.routeNativeElement as HTMLElement).textContent ?? '' };
}

describe('app routes', () => {
  // @lucide/angular ships one 11 MB ES module; the first import in jsdom takes ~10 s.
  // Production builds tree-shake it (see `make bundle-size`). Load it once, up front.
  beforeAll(async () => {
    await import('@lucide/angular');
  }, 60_000);

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes, withComponentInputBinding()),
        { provide: TitleStrategy, useClass: MedicabTitleStrategy },
      ],
    });
  });

  it('ENF-10 /403 renders the forbidden page', async () => {
    const { text } = await navigate('/403');

    expect(text).toContain(fr.pages.forbidden.heading);
  });

  it('ENF-10 unknown URL renders the 404 page', async () => {
    const { text } = await navigate('/cette-page-n-existe-pas');

    expect(text).toContain(fr.pages.notFound.heading);
    expect(text).toContain(fr.actions.backToLauncher);
    expect(TestBed.inject(Title).getTitle()).toBe(`${fr.pages.notFound.title} · MediCAB`);
  });

  it('ENF-10 unknown sub-route of an app redirects to 404', async () => {
    const { text } = await navigate('/apps/patients/inconnu');

    expect(TestBed.inject(Router).url).toBe('/404');
    expect(text).toContain(fr.pages.notFound.heading);
  });

  it('ENF-10 unknown app redirects to 404', async () => {
    await navigate('/apps/stock');

    expect(TestBed.inject(Router).url).toBe('/404');
  });

  it('ENF-27 apps/patients is lazy-loaded and renders the app placeholder', async () => {
    const { text } = await navigate('/apps/patients');

    expect(text).toContain(fr.apps.patients);
    expect(text).toContain(fr.pages.appPlaceholder.pending);
    expect(TestBed.inject(Title).getTitle()).toBe('Patients · MediCAB');
  });

  it('ENF-27 every launcher app has a lazy route (10 apps, no AI tile — D-03)', async () => {
    expect(APPS).toHaveLength(10);
    const harness = await RouterTestingHarness.create();
    for (const app of APPS) {
      await harness.navigateByUrl(app.path);
      harness.detectChanges();
      expect((harness.routeNativeElement as HTMLElement).textContent).toContain(app.label);
    }
  });

  it('ENF-27 / renders the launcher placeholder with the 10 apps', async () => {
    const { harness } = await navigate('/');
    const links = (harness.routeNativeElement as HTMLElement).querySelectorAll('a');

    expect(links).toHaveLength(10);
  });

  it('ENF-27 /design-system renders the token page in light and dark', async () => {
    const { harness, text } = await navigate('/design-system');
    const element = harness.routeNativeElement as HTMLElement;

    expect(text).toContain(fr.pages.designSystem.heading);
    expect(element.querySelector('[data-theme="light"]')).not.toBeNull();
    expect(element.querySelector('[data-theme="dark"]')).not.toBeNull();
  });

  it('ENF-27 /login renders the login placeholder', async () => {
    const { text } = await navigate('/login');

    expect(text).toContain(fr.pages.login.heading);
    expect(text).not.toContain(fr.actions.backToLauncher);
  });
});
