import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { MessageService } from 'primeng/api';

import { NotificationService } from '../notifications/notification.service';
import { ApiError } from './api-error';
import { errorInterceptor } from './error.interceptor';
import { silentErrors } from './http-context';

describe('errorInterceptor', () => {
  let http: HttpClient;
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
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
    toastError = vi.spyOn(TestBed.inject(NotificationService), 'error');
  });

  afterEach(() => backend.verify());

  async function failingCall(
    status: number,
    body: Parameters<ReturnType<HttpTestingController['expectOne']>['flush']>[0],
    options: Parameters<HttpClient['get']>[1] = {},
  ): Promise<unknown> {
    const call = firstValueFrom(http.get('/api/patients', options)).catch((e: unknown) => e);
    backend.expectOne('/api/patients').flush(body, { status, statusText: 'Error' });
    return call;
  }

  it('ENF-10 maps a 400 into field errors and shows a toast', async () => {
    const error = await failingCall(400, {
      code: 'validation_error',
      message: 'Certains champs sont invalides.',
      fields: { cin: ['Ce CIN est déjà utilisé.'] },
    });

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).fields).toEqual({ cin: ['Ce CIN est déjà utilisé.'] });
    expect(toastError).toHaveBeenCalledWith('Certains champs sont invalides.');
  });

  it('ENF-10 SILENT_ERRORS context suppresses the toast', async () => {
    const error = await failingCall(
      400,
      { code: 'validation_error', message: 'x', fields: {} },
      { context: silentErrors() },
    );

    expect(error).toBeInstanceOf(ApiError);
    expect(toastError).not.toHaveBeenCalled();
  });

  it('ENF-10 401 does not toast', async () => {
    const error = await failingCall(401, {
      code: 'not_authenticated',
      message: 'Vous devez être connecté.',
      fields: {},
    });

    expect((error as ApiError).status).toBe(401);
    expect(toastError).not.toHaveBeenCalled();
  });

  it('ENF-10 a 500 HTML page shows only the generic French message', async () => {
    const error = await failingCall(500, '<h1>Traceback (most recent call last)</h1>');

    expect((error as ApiError).code).toBe('server_error');
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError.mock.calls[0][0]).not.toContain('Traceback');
  });

  it('ENF-10 successful responses pass through untouched', async () => {
    const call = firstValueFrom(http.get('/api/health'));
    backend.expectOne('/api/health').flush({ status: 'ok' });

    await expect(call).resolves.toEqual({ status: 'ok' });
    expect(toastError).not.toHaveBeenCalled();
  });
});
