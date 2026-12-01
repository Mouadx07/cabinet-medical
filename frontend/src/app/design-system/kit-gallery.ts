import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';

import { APPS } from '../core/apps/app-registry';
import { fr } from '../i18n/fr';
import { AppIcon } from '../ui/app-icon/app-icon';
import {
  DANGER_BUTTON_CLASS,
  LINK_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  SPINNER_CLASS,
} from '../ui/buttons/button-classes';
import { StatusBadge, StatusTone } from '../ui/status-badge/status-badge';

type ButtonState = 'default' | 'disabled' | 'pending';
type ButtonKind = 'primary' | 'secondary' | 'danger';

const BUTTON_CLASS: Record<ButtonKind, string> = {
  primary: PRIMARY_BUTTON_CLASS,
  secondary: SECONDARY_BUTTON_CLASS,
  danger: DANGER_BUTTON_CLASS,
};

/**
 * Small kit pieces of the style guide (cahier §9.6, T-20): app pictograms at both sizes,
 * status pills in every tone, buttons in every state, and the 403 / 404 pages.
 */
@Component({
  selector: 'mc-kit-gallery',
  imports: [AppIcon, RouterLink, StatusBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <h2 class="mt-8 text-lg font-bold">{{ text.appIcons }}</h2>
    <p class="mt-2 text-sm text-text-muted">{{ text.appIconsBody }}</p>
    <ul class="mt-4 flex flex-wrap gap-6" data-testid="app-icons">
      @for (app of apps; track app.id) {
        <li class="flex w-[96px] flex-col items-center gap-2 text-center" [attr.data-app]="app.id">
          <mc-app-icon [app]="app" />
          <span class="flex items-center gap-1.5 text-13 font-medium">
            <mc-app-icon [app]="app" size="small" />
            {{ app.label }}
          </span>
        </li>
      }
    </ul>

    <h2 class="mt-8 text-lg font-bold">{{ text.statusBadges }}</h2>
    <ul class="mt-4 flex flex-wrap gap-2" data-testid="status-badges">
      @for (tone of tones; track tone) {
        <li><mc-status-badge [label]="text.statusBadgeLabels[tone]" [tone]="tone" /></li>
      }
    </ul>

    <h2 class="mt-8 text-lg font-bold">{{ text.buttons }}</h2>
    <div class="mt-4 overflow-x-auto rounded-card border border-border bg-surface">
      <table class="w-full text-left text-sm" data-testid="button-states">
        <caption class="sr-only">
          {{
            text.buttons
          }}
        </caption>
        <thead>
          <tr class="border-b border-border text-12 text-text-muted">
            <th scope="col" class="px-4 py-2 font-semibold"></th>
            @for (state of buttonStates; track state) {
              <th scope="col" class="px-4 py-2 font-semibold">{{ text.buttonStates[state] }}</th>
            }
          </tr>
        </thead>
        <tbody>
          @for (kind of buttonKinds; track kind) {
            <tr class="border-b border-border last:border-b-0">
              <th scope="row" class="px-4 py-3 text-13 font-medium text-text-muted">
                {{ text.buttonKindNames[kind] }}
              </th>
              @for (state of buttonStates; track state) {
                <td class="px-4 py-3">
                  <button
                    type="button"
                    [class]="buttonClass[kind]"
                    [disabled]="state !== 'default'"
                    [attr.aria-busy]="state === 'pending' ? true : null"
                    [attr.data-button-state]="state"
                  >
                    @if (state === 'pending') {
                      <span [class]="spinnerClass" aria-hidden="true"></span>
                    }
                    {{ text.buttonKinds[kind] }}
                  </button>
                </td>
              }
            </tr>
          }
          <tr>
            <th scope="row" class="px-4 py-3 text-13 font-medium text-text-muted">
              {{ text.buttonKindNames.link }}
            </th>
            <td class="px-4 py-3" colspan="3">
              <a routerLink="/design-system" [class]="linkClass">{{ text.buttonKinds.link }}</a>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <h2 class="mt-8 text-lg font-bold">{{ text.messagePages }}</h2>
    <p class="mt-2 text-sm text-text-muted">{{ text.messagePagesBody }}</p>
    <ul class="mt-4 flex flex-wrap gap-4">
      <li>
        <a routerLink="/403" [class]="linkClass">{{ forbidden }}</a>
      </li>
      <li>
        <a routerLink="/404" [class]="linkClass">{{ notFound }}</a>
      </li>
    </ul>
  `,
})
export class KitGallery {
  protected readonly text = fr.pages.designSystem;
  protected readonly apps = APPS;
  protected readonly tones: readonly StatusTone[] = [
    'success',
    'warning',
    'danger',
    'info',
    'neutral',
  ];
  protected readonly buttonStates: readonly ButtonState[] = ['default', 'disabled', 'pending'];
  protected readonly buttonKinds: readonly ButtonKind[] = ['primary', 'secondary', 'danger'];
  protected readonly buttonClass = BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly linkClass = LINK_CLASS;
  protected readonly forbidden = `403 · ${fr.pages.forbidden.heading}`;
  protected readonly notFound = `404 · ${fr.pages.notFound.heading}`;
}
