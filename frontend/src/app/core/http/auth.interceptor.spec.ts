import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { AccessTokenStore } from '../auth/access-token.store';
import { authInterceptor } from './auth.interceptor';

describe('authInterceptor', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let tokens: AccessTokenStore;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
    tokens = TestBed.inject(AccessTokenStore);
  });

  afterEach(() => backend.verify());

  it('ENF-01 adds the Bearer token to /api requests', () => {
    tokens.set('access-123');
    http.get('/api/patients').subscribe();

    const req = backend.expectOne('/api/patients');
    expect(req.request.headers.get('Authorization')).toBe('Bearer access-123');
    req.flush([]);
  });

  it('ENF-01 sends no Authorization header without a token', () => {
    http.get('/api/patients').subscribe();

    const req = backend.expectOne('/api/patients');
    expect(req.request.headers.has('Authorization')).toBe(false);
    req.flush([]);
  });

  it('ENF-01 never sends the token to another origin', () => {
    tokens.set('access-123');
    http.get('https://evil.example.com/api/patients').subscribe();
    http.get('/assets/app-icons/patients.svg').subscribe();

    const external = backend.expectOne('https://evil.example.com/api/patients');
    const asset = backend.expectOne('/assets/app-icons/patients.svg');
    expect(external.request.headers.has('Authorization')).toBe(false);
    expect(asset.request.headers.has('Authorization')).toBe(false);
    external.flush({});
    asset.flush('');
  });

  it('ENF-01 clearing the store stops sending the token', () => {
    tokens.set('access-123');
    tokens.clear();
    http.get('/api/patients').subscribe();

    const req = backend.expectOne('/api/patients');
    expect(req.request.headers.has('Authorization')).toBe(false);
    req.flush([]);
  });
});
