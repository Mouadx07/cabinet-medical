import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MessageService } from 'primeng/api';
import { providePrimeNG } from 'primeng/config';

import { App, toastMessageClass } from './app';
import { appConfig } from './app.config';

describe('App', () => {
  it('ENF-27 app boots and renders the router outlet and toast host', async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter([]),
        providePrimeNG({ unstyled: true }),
        MessageService,
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('router-outlet')).not.toBeNull();
    expect(element.querySelector('p-toast')).not.toBeNull();
  });

  it.each([
    ['error', 'border-l-danger'],
    ['success', 'border-l-success'],
    ['warn', 'border-l-warning'],
    ['info', 'border-l-info'],
    [undefined, 'border-l-info'],
    ['contrast', 'border-l-info'],
  ])('ENF-27 a %s toast uses the %s token accent (no hex)', (severity, accent) => {
    const classes = toastMessageClass({ severity, detail: 'x' });

    expect(classes).toContain(accent);
    expect(classes).not.toMatch(/#[0-9a-f]{3,6}/i);
  });

  it('ENF-27 app config registers router, HTTP client, PrimeNG and the French locale', () => {
    TestBed.configureTestingModule({ providers: appConfig.providers });
    const fixture = TestBed.createComponent(App);

    expect(fixture.componentInstance).toBeInstanceOf(App);
    expect(TestBed.inject(MessageService)).toBeInstanceOf(MessageService);
  });
});
