import { registerLocaleData } from '@angular/common';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import localeFr from '@angular/common/locales/fr';
import {
  ApplicationConfig,
  LOCALE_ID,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
  provideZonelessChangeDetection,
} from '@angular/core';
import { TitleStrategy, provideRouter, withComponentInputBinding } from '@angular/router';
import { MessageService } from 'primeng/api';
import { providePrimeNG } from 'primeng/config';

import { routes } from './app.routes';
import { authInterceptor } from './core/http/auth.interceptor';
import { errorInterceptor } from './core/http/error.interceptor';
import { keepaliveInterceptor } from './core/http/keepalive.interceptor';
import { requestIdInterceptor } from './core/http/request-id.interceptor';
import { MedicabTitleStrategy } from './core/routing/title-strategy';
import { ThemeService } from './core/theme/theme.service';
import { MEDICAB_PASS_THROUGH } from './ui/primeng/pass-through';

registerLocaleData(localeFr);

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZonelessChangeDetection(),
    provideRouter(routes, withComponentInputBinding()),
    { provide: TitleStrategy, useClass: MedicabTitleStrategy },
    provideHttpClient(
      withFetch(),
      withInterceptors([
        requestIdInterceptor,
        authInterceptor,
        errorInterceptor,
        keepaliveInterceptor,
      ]),
    ),
    // PrimeNG gives behaviour and accessibility; the look comes from our tokens through
    // the global pass-through (§9.1, D-42).
    providePrimeNG({ unstyled: true, pt: MEDICAB_PASS_THROUGH }),
    // Applies the remembered theme on <html> before the first screen (EF-72, D-06).
    provideAppInitializer(() => {
      inject(ThemeService);
    }),
    MessageService,
    { provide: LOCALE_ID, useValue: 'fr' },
  ],
};
