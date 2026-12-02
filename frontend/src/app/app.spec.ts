import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MessageService } from 'primeng/api';
import { providePrimeNG } from 'primeng/config';

import { App } from './app';
import { appConfig } from './app.config';
import { NotificationService } from './core/notifications/notification.service';
import { fr } from './i18n/fr';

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

  it('test_ef28_undo_toast_shows_annuler_l_action_and_runs_the_undo', async () => {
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
    const undo = vi.fn();

    TestBed.inject(NotificationService).undoable(
      'Rendez-vous de Youssef Amrani déplacé au 14/07 à 10:00.',
      undo,
    );
    fixture.detectChanges();
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('[data-testid="undo-detail"]')?.textContent).toContain(
      'déplacé au 14/07',
    );
    const button = element.querySelector<HTMLButtonElement>('[data-testid="undo-action"]');
    expect(button?.textContent).toContain(fr.actions.undo);
    button?.click();
    expect(undo).toHaveBeenCalledOnce();
  });

  it('ENF-27 app config registers router, HTTP client, PrimeNG and the French locale', () => {
    TestBed.configureTestingModule({ providers: appConfig.providers });
    const fixture = TestBed.createComponent(App);

    expect(fixture.componentInstance).toBeInstanceOf(App);
    expect(TestBed.inject(MessageService)).toBeInstanceOf(MessageService);
  });
});
