import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';

import { fr } from '../i18n/fr';
import {
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  SPINNER_CLASS,
} from '../ui/buttons/button-classes';
import { ModalDialog } from '../ui/dialog/modal-dialog';
import { FormField, INPUT_CLASS, controlError, describedBy } from '../ui/forms/form-field';
import { PasswordInput } from '../ui/forms/password-input';

interface ColorToken {
  readonly name: string;
  readonly label: string;
  /** Tailwind class mapped to the token (styles.css @theme). */
  readonly swatch: string;
}

/**
 * Living style guide (cahier §9.6). T-03 shows the minimal tokens (D-35) in light and
 * dark side by side; T-14 and the view-kit tasks add components and their states.
 */
@Component({
  selector: 'mc-design-system-page',
  imports: [ReactiveFormsModule, FormField, PasswordInput, ModalDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="min-h-screen bg-bg px-4 py-10 text-text md:px-8">
      <h1 class="text-xl font-semibold">{{ text.heading }}</h1>
      <p class="mt-2 text-sm text-text-muted">{{ text.intro }}</p>

      <h2 class="mt-8 text-lg font-semibold">{{ text.colors }}</h2>
      <div class="mt-4 grid gap-6 lg:grid-cols-2">
        @for (theme of themes; track theme.id) {
          <section
            [attr.data-theme]="theme.id"
            [attr.aria-label]="theme.label"
            class="rounded-tile border border-border bg-bg p-4 text-text"
          >
            <h3 class="mb-3 text-base font-semibold">{{ theme.label }}</h3>
            <ul class="grid grid-cols-2 gap-3 sm:grid-cols-3">
              @for (token of colors; track token.name) {
                <li class="flex items-center gap-2">
                  <span
                    class="h-8 w-8 rounded-control border border-border {{ token.swatch }}"
                  ></span>
                  <span class="text-xs">
                    <span class="block font-medium">{{ token.label }}</span>
                    <code class="text-text-muted">{{ token.name }}</code>
                  </span>
                </li>
              }
            </ul>
            <div class="mt-4 rounded-tile border border-border bg-surface p-4">
              <p class="text-sm">{{ text.sample }}</p>
              <span
                class="mt-3 inline-flex h-9 items-center rounded-control bg-primary px-4 text-sm font-medium text-on-primary"
                >{{ text.sample }}</span
              >
            </div>
          </section>
        }
      </div>

      <h2 class="mt-8 text-lg font-semibold">{{ text.typography }}</h2>
      <ul class="mt-4 space-y-2 rounded-tile border border-border bg-surface p-4">
        @for (size of typeScale; track size.cls) {
          <li [class]="size.cls">{{ size.px }} — {{ text.sample }}</li>
        }
      </ul>

      <h2 class="mt-8 text-lg font-semibold">{{ text.radii }}</h2>
      <div class="mt-4 flex gap-6">
        <div
          class="flex h-16 w-24 items-center justify-center rounded-control border border-border bg-surface text-xs"
        >
          6 px
        </div>
        <div
          class="flex h-16 w-24 items-center justify-center rounded-tile border border-border bg-surface text-xs"
        >
          12 px
        </div>
      </div>

      <h2 class="mt-8 text-lg font-semibold">{{ text.forms }}</h2>
      <div class="mt-4 grid max-w-md gap-4 rounded-tile border border-border bg-surface p-4">
        <mc-form-field
          fieldId="ds-email"
          [label]="text.emailLabel"
          [hint]="text.hint"
          [error]="emailError()"
        >
          <input
            id="ds-email"
            type="email"
            [formControl]="email"
            [class]="inputClass"
            [attr.aria-invalid]="emailError() ? true : null"
            [attr.aria-describedby]="describedBy('ds-email', true, emailError())"
            (blur)="email.markAsTouched()"
          />
        </mc-form-field>
        <mc-form-field fieldId="ds-password" [label]="text.passwordLabel">
          <mc-password-input inputId="ds-password" [control]="password" />
        </mc-form-field>
        <div class="flex flex-wrap gap-2">
          <button type="button" [class]="primaryClass">{{ text.primaryButton }}</button>
          <button type="button" [class]="primaryClass" disabled>
            <span [class]="spinnerClass" aria-hidden="true"></span>
            {{ text.pendingButton }}
          </button>
          <button type="button" [class]="secondaryClass" (click)="modalOpen.set(true)">
            {{ text.openModal }}
          </button>
        </div>
      </div>
      <mc-modal-dialog
        [open]="modalOpen()"
        [heading]="text.modalHeading"
        [dismissible]="true"
        (dismissed)="modalOpen.set(false)"
      >
        <p body>{{ text.modalBody }}</p>
        <div class="flex justify-end">
          <button type="button" [class]="primaryClass" (click)="modalOpen.set(false)">
            {{ text.closeModal }}
          </button>
        </div>
      </mc-modal-dialog>
    </main>
  `,
})
export class DesignSystemPage {
  protected readonly text = fr.pages.designSystem;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly describedBy = describedBy;
  protected readonly email = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, Validators.email],
  });
  protected readonly password = new FormControl('', { nonNullable: true });
  protected readonly modalOpen = signal(false);

  protected emailError(): string | null {
    return controlError(this.email);
  }

  protected readonly themes = [
    { id: 'light', label: fr.pages.designSystem.light },
    { id: 'dark', label: fr.pages.designSystem.dark },
  ] as const;

  protected readonly colors: readonly ColorToken[] = [
    { name: '--mc-color-primary', label: fr.tokens.primary, swatch: 'bg-primary' },
    { name: '--mc-color-secondary', label: fr.tokens.secondary, swatch: 'bg-secondary' },
    { name: '--mc-color-bg', label: fr.tokens.bg, swatch: 'bg-bg' },
    { name: '--mc-color-surface', label: fr.tokens.surface, swatch: 'bg-surface' },
    { name: '--mc-color-text', label: fr.tokens.text, swatch: 'bg-text' },
    { name: '--mc-color-text-muted', label: fr.tokens.textMuted, swatch: 'bg-text-muted' },
    { name: '--mc-color-border', label: fr.tokens.border, swatch: 'bg-border' },
    { name: '--mc-color-success', label: fr.tokens.success, swatch: 'bg-success' },
    { name: '--mc-color-warning', label: fr.tokens.warning, swatch: 'bg-warning' },
    { name: '--mc-color-danger', label: fr.tokens.danger, swatch: 'bg-danger' },
    { name: '--mc-color-info', label: fr.tokens.info, swatch: 'bg-info' },
  ];

  protected readonly typeScale = [
    { cls: 'text-xs', px: '12 px' },
    { cls: 'text-sm', px: '14 px' },
    { cls: 'text-base', px: '16 px' },
    { cls: 'text-lg', px: '20 px' },
    { cls: 'text-xl', px: '24 px' },
  ] as const;
}
