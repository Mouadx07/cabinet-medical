import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { fr } from '../../i18n/fr';
import { LoginPage } from './login.page';

describe('LoginPage (ENF-29)', () => {
  let backend: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [LoginPage],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    backend = TestBed.inject(HttpTestingController);
  });

  afterEach(() => backend.verify());

  async function render(respond: (req: ReturnType<HttpTestingController['expectOne']>) => void) {
    const fixture = TestBed.createComponent(LoginPage);
    respond(backend.expectOne('/api/health'));
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('test_enf29_login_shows_no_alert_when_service_is_up', async () => {
    const page = await render((req) => req.flush({ status: 'ok', database: 'ok', cache: 'ok' }));

    expect(page.querySelector('h1')?.textContent).toContain(fr.pages.login.heading);
    expect(page.querySelector('[role="alert"]')).toBeNull();
  });

  it('test_enf29_login_warns_when_service_is_down', async () => {
    const page = await render((req) =>
      req.flush(
        { status: 'error', database: 'down', cache: 'ok' },
        { status: 503, statusText: 'Service Unavailable' },
      ),
    );

    expect(page.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
      fr.pages.login.serviceDown,
    );
  });
});
