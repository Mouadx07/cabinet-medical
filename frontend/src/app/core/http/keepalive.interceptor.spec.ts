import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { keepAlive } from './http-context';
import { KEEPALIVE_MAX_BYTES, keepaliveInterceptor } from './keepalive.interceptor';

describe('keepaliveInterceptor (EF-36)', () => {
  let http: HttpClient;
  let backend: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([keepaliveInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
  });

  afterEach(() => backend.verify());

  it('test_ef36_sends_a_request_tagged_keepalive_with_fetch_keepalive', () => {
    http.patch('/api/x', { a: 1 }, { context: keepAlive() }).subscribe();
    expect(backend.expectOne('/api/x').request.keepalive).toBe(true);
  });

  it('test_ef36_leaves_other_requests_untouched', () => {
    http.patch('/api/x', { a: 1 }).subscribe();
    expect(backend.expectOne('/api/x').request.keepalive).toBe(false);
  });

  it('test_ef36_sends_a_body_over_the_browser_keepalive_limit_normally', () => {
    const big = { notes: 'x'.repeat(KEEPALIVE_MAX_BYTES + 1) };
    http.patch('/api/x', big, { context: keepAlive() }).subscribe();
    expect(backend.expectOne('/api/x').request.keepalive).toBe(false);
  });
});
