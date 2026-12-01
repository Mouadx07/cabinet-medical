import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { MessageService } from 'primeng/api';

import { AppTone } from '../core/apps/app-registry';
import { fr } from '../i18n/fr';
import {
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  SPINNER_CLASS,
} from '../ui/buttons/button-classes';
import { ControlPanel } from '../ui/control-panel/control-panel';
import {
  ControlPanelState,
  FilterOption,
  GroupByOption,
  ViewMode,
} from '../ui/control-panel/control-panel.state';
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
 * Living style guide (cahier §9.6): every design token of identity v2 (D-42, T-14) in light
 * and dark side by side, the type scale, radii, shadows, motion and the PrimeNG toast; the
 * view-kit tasks add their components and states.
 */
@Component({
  selector: 'mc-design-system-page',
  imports: [ReactiveFormsModule, FormField, PasswordInput, ModalDialog, ControlPanel],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="min-h-screen bg-bg px-4 py-10 text-text md:px-8">
      <h1 class="text-xl font-bold">{{ text.heading }}</h1>
      <p class="mt-2 text-sm text-text-muted">{{ text.intro }}</p>

      <h2 class="mt-8 text-lg font-bold">{{ text.colors }}</h2>
      <div class="mt-4 grid gap-6 lg:grid-cols-2">
        @for (theme of themes; track theme.id) {
          <section
            [attr.data-theme]="theme.id"
            [attr.aria-label]="theme.label"
            class="rounded-panel border border-border bg-bg p-4 text-text"
          >
            <h3 class="mb-3 text-base font-bold">{{ theme.label }}</h3>
            <ul class="grid grid-cols-2 gap-3 sm:grid-cols-3">
              @for (token of colors; track token.name) {
                <li class="flex items-center gap-2">
                  <span
                    class="h-8 w-8 shrink-0 rounded-chip border border-border {{ token.swatch }}"
                  ></span>
                  <span class="min-w-0 text-xs">
                    <span class="block font-medium">{{ token.label }}</span>
                    <code class="break-all text-text-muted">{{ token.name }}</code>
                  </span>
                </li>
              }
            </ul>

            <h4 class="mt-4 mb-2 text-sm font-semibold">{{ text.tiles }}</h4>
            <ul class="flex flex-wrap gap-2">
              @for (tone of tones; track tone) {
                <li
                  class="rounded-chip px-3 py-1.5 text-13 font-semibold"
                  [style.background-color]="'var(--mc-tile-' + tone + '-tint)'"
                  [style.color]="'var(--mc-tile-' + tone + '-ink)'"
                >
                  {{ text.tones[tone] }}
                </li>
              }
            </ul>

            <div class="mt-4 rounded-card border border-border bg-surface p-4">
              <p class="text-sm">{{ text.sample }}</p>
              <p class="mt-1 text-13 text-text-muted">{{ text.hint }}</p>
              <div class="mt-3 flex flex-wrap gap-2">
                <span
                  class="inline-flex h-9 items-center rounded-control bg-primary px-4 text-sm font-semibold text-on-primary"
                  >{{ text.primaryButton }}</span
                >
                @for (status of statuses; track status.label) {
                  <span
                    class="inline-flex items-center rounded-pill px-3 text-13 font-medium {{
                      status.cls
                    }}"
                  >
                    {{ status.label }}
                  </span>
                }
              </div>
            </div>
          </section>
        }
      </div>

      <h2 class="mt-8 text-lg font-bold">{{ text.typography }}</h2>
      <ul class="mt-4 space-y-2 rounded-card border border-border bg-surface p-4">
        @for (size of typeScale; track size.cls) {
          <li [class]="size.cls">
            <span class="inline-block w-14 text-xs text-text-muted">{{ size.px }}</span>
            <span [class.font-display]="size.display" [class.font-bold]="size.display">{{
              text.sample
            }}</span>
          </li>
        }
      </ul>

      <h2 class="mt-8 text-lg font-bold">{{ text.radii }}</h2>
      <ul class="mt-4 flex flex-wrap gap-4">
        @for (radius of radii; track radius.cls) {
          <li
            class="flex h-16 w-24 flex-col items-center justify-center border border-border-strong bg-surface text-xs {{
              radius.cls
            }}"
          >
            <span class="font-semibold">{{ radius.px }}</span>
            <code class="text-text-muted">{{ radius.cls }}</code>
          </li>
        }
      </ul>

      <h2 class="mt-8 text-lg font-bold">{{ text.shadows }}</h2>
      <ul class="mt-4 flex flex-wrap gap-6">
        <li
          class="flex h-20 w-40 items-center justify-center rounded-card border border-border bg-surface text-xs"
        >
          {{ text.shadowRest }}
        </li>
        <li
          class="flex h-20 w-40 items-center justify-center rounded-card border border-border bg-surface text-xs shadow-hover"
        >
          {{ text.shadowHover }}
        </li>
        <li
          class="flex h-20 w-40 items-center justify-center rounded-card border border-border bg-surface text-xs shadow-overlay"
        >
          {{ text.shadowOverlay }}
        </li>
      </ul>

      <h2 class="mt-8 text-lg font-bold">{{ text.motion }}</h2>
      <p class="mt-2 text-sm text-text-muted">{{ text.motionBody }}</p>
      <div
        class="mt-4 inline-flex h-20 w-64 items-center justify-center rounded-card border border-border bg-surface text-xs transition-[translate,box-shadow] duration-base hover:-translate-y-1 hover:shadow-hover"
      >
        {{ text.motionDemo }}
      </div>

      <h2 class="mt-8 text-lg font-bold">{{ text.toasts }}</h2>
      <div class="mt-4 flex flex-wrap gap-2">
        @for (severity of severities; track severity.id) {
          <button type="button" [class]="secondaryClass" (click)="showToast(severity.id)">
            {{ text.showToast(severity.label) }}
          </button>
        }
      </div>

      <h2 class="mt-8 text-lg font-bold">{{ text.forms }}</h2>
      <div class="mt-4 grid max-w-md gap-4 rounded-card border border-border bg-surface p-4">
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

      <h2 class="mt-8 text-lg font-bold">{{ text.controlPanel }}</h2>
      <p class="mt-2 text-sm text-text-muted">{{ text.controlPanelBody }}</p>
      <div class="mt-4 rounded-panel border border-border bg-bg">
        <mc-control-panel
          [breadcrumb]="demoBreadcrumb"
          [subtitle]="text.demoSubtitle"
          [newLabel]="text.demoNew"
          [searchLabel]="text.demoSearchLabel"
          [searchPlaceholder]="text.demoSearchPlaceholder"
          [filters]="demoFilters"
          [groupBys]="demoGroupBys"
          [views]="demoViews"
          [total]="200"
          favoritesKey="design-system"
          (stateChange)="demoState.set($event)"
        />
        <pre
          class="mx-5 mb-5 overflow-x-auto rounded-card border border-border bg-surface p-3 text-xs"
          data-testid="control-panel-state"
          >{{ demoStateJson() }}</pre>
      </div>
    </main>
  `,
})
export class DesignSystemPage {
  private readonly messages = inject(MessageService);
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

  protected readonly demoBreadcrumb = [{ label: fr.apps.patients }];
  private readonly demo = fr.pages.designSystem.demoLabels;
  protected readonly demoFilters: readonly FilterOption[] = [
    { id: 'active', label: this.demo.active, group: this.demo.status },
    { id: 'archived', label: this.demo.archived, group: this.demo.status },
    { id: 'cnss', label: 'CNSS', group: this.demo.coverage },
    { id: 'cnops', label: 'CNOPS', group: this.demo.coverage },
    { id: 'uninsured', label: this.demo.uninsured, group: this.demo.coverage },
  ];
  protected readonly demoGroupBys: readonly GroupByOption[] = [
    { id: 'coverage', label: this.demo.coverage },
    { id: 'status', label: this.demo.status },
  ];
  protected readonly demoViews: readonly ViewMode[] = ['list', 'kanban', 'calendar', 'graph'];
  protected readonly demoState = signal<ControlPanelState | null>(null);
  protected readonly demoStateJson = computed(() => JSON.stringify(this.demoState(), null, 2));

  protected emailError(): string | null {
    return controlError(this.email);
  }

  protected readonly themes = [
    { id: 'light', label: fr.pages.designSystem.light },
    { id: 'dark', label: fr.pages.designSystem.dark },
  ] as const;

  protected readonly colors: readonly ColorToken[] = [
    { name: '--mc-color-primary', label: fr.tokens.primary, swatch: 'bg-primary' },
    { name: '--mc-color-primary-hover', label: fr.tokens.primaryHover, swatch: 'bg-primary-hover' },
    { name: '--mc-color-primary-tint', label: fr.tokens.primaryTint, swatch: 'bg-primary-tint' },
    { name: '--mc-color-on-primary', label: fr.tokens.onPrimary, swatch: 'bg-on-primary' },
    { name: '--mc-color-accent', label: fr.tokens.accent, swatch: 'bg-accent' },
    { name: '--mc-color-accent-tint', label: fr.tokens.accentTint, swatch: 'bg-accent-tint' },
    { name: '--mc-color-bg', label: fr.tokens.bg, swatch: 'bg-bg' },
    { name: '--mc-color-surface', label: fr.tokens.surface, swatch: 'bg-surface' },
    { name: '--mc-color-surface-muted', label: fr.tokens.surfaceMuted, swatch: 'bg-surface-muted' },
    { name: '--mc-color-text', label: fr.tokens.text, swatch: 'bg-text' },
    { name: '--mc-color-text-muted', label: fr.tokens.textMuted, swatch: 'bg-text-muted' },
    { name: '--mc-color-border', label: fr.tokens.border, swatch: 'bg-border' },
    { name: '--mc-color-border-strong', label: fr.tokens.borderStrong, swatch: 'bg-border-strong' },
    { name: '--mc-color-success', label: fr.tokens.success, swatch: 'bg-success' },
    { name: '--mc-color-success-tint', label: fr.tokens.successTint, swatch: 'bg-success-tint' },
    { name: '--mc-color-warning', label: fr.tokens.warning, swatch: 'bg-warning' },
    { name: '--mc-color-warning-tint', label: fr.tokens.warningTint, swatch: 'bg-warning-tint' },
    { name: '--mc-color-danger', label: fr.tokens.danger, swatch: 'bg-danger' },
    { name: '--mc-color-danger-tint', label: fr.tokens.dangerTint, swatch: 'bg-danger-tint' },
    { name: '--mc-color-info', label: fr.tokens.info, swatch: 'bg-info' },
    { name: '--mc-color-info-tint', label: fr.tokens.infoTint, swatch: 'bg-info-tint' },
  ];

  protected readonly tones: readonly AppTone[] = [
    'teal',
    'coral',
    'indigo',
    'amber',
    'green',
    'slate',
  ];

  protected readonly statuses = [
    { label: fr.tokens.success, cls: 'bg-success-tint text-success' },
    { label: fr.tokens.warning, cls: 'bg-warning-tint text-warning' },
    { label: fr.tokens.danger, cls: 'bg-danger-tint text-danger' },
    { label: fr.tokens.info, cls: 'bg-info-tint text-info' },
  ] as const;

  protected readonly typeScale = [
    { cls: 'text-12', px: '12 px', display: false },
    { cls: 'text-13', px: '13 px', display: false },
    { cls: 'text-14', px: '14 px', display: false },
    { cls: 'text-15', px: '15 px', display: false },
    { cls: 'text-16', px: '16 px', display: false },
    { cls: 'text-18', px: '18 px', display: true },
    { cls: 'text-20', px: '20 px', display: true },
    { cls: 'text-24', px: '24 px', display: true },
    { cls: 'text-30', px: '30 px', display: true },
  ] as const;

  protected readonly radii = [
    { cls: 'rounded-chip', px: '8 px' },
    { cls: 'rounded-control', px: '10 px' },
    { cls: 'rounded-card', px: '14 px' },
    { cls: 'rounded-panel', px: '16 px' },
    { cls: 'rounded-pill', px: '20 px' },
    { cls: 'rounded-launcher-tile', px: '22 px' },
  ] as const;

  protected readonly severities = [
    { id: 'success', label: fr.tokens.success },
    { id: 'info', label: fr.tokens.info },
    { id: 'warn', label: fr.tokens.warning },
    { id: 'error', label: fr.tokens.danger },
  ] as const;

  protected showToast(severity: 'success' | 'info' | 'warn' | 'error'): void {
    this.messages.add({ severity, summary: this.text.toastSummary, detail: this.text.toastDetail });
  }
}
