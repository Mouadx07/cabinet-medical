import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { isApiRequest } from './api-url';
import { REQUEST_ID_HEADER, newRequestId, requestIdInterceptor } from './request-id.interceptor';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('requestIdInterceptor', () => {
  let http: HttpClient;
  let backend: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([requestIdInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
  });

  afterEach(() => backend.verify());

  it('ENF-23 adds a unique X-Request-ID to each /api request', () => {
    http.get('/api/patients').subscribe();
    http.get('/api/patients').subscribe();

    const [first, second] = backend.match('/api/patients');
    const firstId = first.request.headers.get(REQUEST_ID_HEADER);
    const secondId = second.request.headers.get(REQUEST_ID_HEADER);
    expect(firstId).toMatch(UUID);
    expect(secondId).toMatch(UUID);
    expect(firstId).not.toBe(secondId);
    first.flush([]);
    second.flush([]);
  });

  it('ENF-23 adds no X-Request-ID to other origins', () => {
    http.get('https://cdn.example.com/api/x').subscribe();

    const req = backend.expectOne('https://cdn.example.com/api/x');
    expect(req.request.headers.has(REQUEST_ID_HEADER)).toBe(false);
    req.flush({});
  });

  it('ENF-23 keeps an X-Request-ID already set by the caller', () => {
    http.get('/api/health', { headers: { [REQUEST_ID_HEADER]: 'given-id' } }).subscribe();

    const req = backend.expectOne('/api/health');
    expect(req.request.headers.get(REQUEST_ID_HEADER)).toBe('given-id');
    req.flush({});
  });
});

describe('newRequestId', () => {
  it('ENF-23 builds a v4 UUID without crypto.randomUUID (non-secure context)', () => {
    const original = crypto.randomUUID;
    Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
    try {
      const ids = new Set(Array.from({ length: 50 }, () => newRequestId()));
      expect(ids.size).toBe(50);
      for (const id of ids) expect(id).toMatch(UUID);
    } finally {
      Object.defineProperty(crypto, 'randomUUID', { value: original, configurable: true });
    }
  });
});

describe('isApiRequest', () => {
  it.each([
    ['/api', true],
    ['/api/patients', true],
    [`${window.location.origin}/api/patients`, true],
    ['/apis', false],
    ['/apps/patients', false],
    ['https://evil.example.com/api/patients', false],
    ['//evil.example.com/api', false],
    ['http://[invalid', false],
  ])('ENF-01 isApiRequest(%s) is %s', (url, expected) => {
    expect(isApiRequest(url)).toBe(expected);
  });
});
