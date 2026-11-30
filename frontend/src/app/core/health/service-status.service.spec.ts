import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { MessageService } from 'primeng/api';

import { errorInterceptor } from '../http/error.interceptor';
import { NotificationService } from '../notifications/notification.service';
import { ServiceStatusService } from './service-status.service';

describe('ServiceStatusService (ENF-29)', () => {
  let service: ServiceStatusService;
  let backend: HttpTestingController;
  let toastError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        MessageService,
        provideHttpClient(withInterceptors([errorInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    service = TestBed.inject(ServiceStatusService);
    backend = TestBed.inject(HttpTestingController);
    toastError = vi.spyOn(TestBed.inject(NotificationService), 'error');
  });

  afterEach(() => backend.verify());

  async function check(
    respond: (req: ReturnType<HttpTestingController['expectOne']>) => void,
  ): Promise<string> {
    const result = service.refresh();
    const req = backend.expectOne({ method: 'GET', url: '/api/health' });
    respond(req);
    return result;
  }

  it('test_enf29_health_is_called_through_the_generated_client', async () => {
    expect(service.status()).toBe('unknown');
    const status = await check((req) => req.flush({ status: 'ok', database: 'ok', cache: 'ok' }));
    expect(status).toBe('ok');
    expect(service.status()).toBe('ok');
  });

  it('test_enf29_health_reports_degraded_when_cache_is_down', async () => {
    const status = await check((req) =>
      req.flush({ status: 'degraded', database: 'ok', cache: 'down' }),
    );
    expect(status).toBe('degraded');
  });

  it('test_enf29_health_503_means_down_without_toast', async () => {
    const status = await check((req) =>
      req.flush(
        { status: 'error', database: 'down', cache: 'ok' },
        { status: 503, statusText: 'Service Unavailable' },
      ),
    );
    expect(status).toBe('down');
    expect(service.status()).toBe('down');
    expect(toastError).not.toHaveBeenCalled();
  });

  it('test_enf29_health_network_error_means_down_without_toast', async () => {
    const status = await check((req) => req.error(new ProgressEvent('error')));
    expect(status).toBe('down');
    expect(toastError).not.toHaveBeenCalled();
  });
});
