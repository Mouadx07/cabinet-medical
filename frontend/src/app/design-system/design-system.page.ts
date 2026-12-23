import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { MessageService } from 'primeng/api';
import { Observable, map, of, switchMap, throwError, timer } from 'rxjs';

import { AppTone } from '../core/apps/app-registry';
import { ApiError } from '../core/http/api-error';
import { NotificationService } from '../core/notifications/notification.service';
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
import { Autocomplete, AutocompleteOption } from '../ui/forms/autocomplete';
import { CheckboxGroup, CheckboxOption } from '../ui/forms/checkbox-group';
import { ImageChange, ImageUpload, imageFileValidator } from '../ui/forms/image-upload';
import { PasswordInput } from '../ui/forms/password-input';
import { KanbanCard, KanbanStatus, KanbanTag } from '../ui/kanban-view/kanban-card';
import { KanbanCardTemplate, KanbanView } from '../ui/kanban-view/kanban-view';
import { KanbanColumn, KanbanMove } from '../ui/kanban-view/kanban-view.model';
import { HasUnsavedChanges } from '../ui/form-view/unsaved-changes.guard';
import {
  BulkAction,
  BulkActionEvent,
  ListView,
  RowAction,
  RowActionEvent,
} from '../ui/list-view/list-view';
import {
  ListColumn,
  ListGroup,
  SortState,
  groupRows,
  listQueryParams,
} from '../ui/list-view/list-view.model';
import { CalendarViewDemo } from './calendar-view-demo';
import { DashboardKitDemo } from './dashboard-kit-demo';
import { PatientKitDemo } from './patient-kit-demo';
import { FormViewDemo } from './form-view-demo';
import { FilterChips } from '../ui/filter-chips/filter-chips';
import { RiskBadge, RiskForecast } from '../ui/risk-badge/risk-badge';
import { KitGallery } from './kit-gallery';

/** Fictitious rows of the list view demo (approved Patients mockup). */
interface DemoPatient {
  readonly id: string;
  readonly name: string;
  readonly file: string;
  readonly age: number;
  readonly phone: string;
  readonly nextVisit: string | null;
  readonly balance: string;
  readonly status: 'active' | 'follow';
  readonly coverage: string;
}

type DemoListState = 'data' | 'loading' | 'empty' | 'error';

type DemoVisitStatus = 'confirmed' | 'arrived' | 'in_consultation' | 'done';

/** Fictitious appointment of the kanban demo (approved waiting-room mockup). */
interface DemoVisit {
  readonly id: string;
  readonly name: string;
  readonly time: string;
  readonly reason: string;
  readonly coverage: string;
  readonly status: DemoVisitStatus;
  /** Minutes until the appointment (confirmed) or since arrival (arrived, in consultation). */
  readonly minutes: number;
  readonly allergy: boolean;
  readonly invoiced: boolean;
}

interface DemoVisitAction {
  readonly label: string;
  readonly primary: boolean;
  /** Column the action moves the card to; `null` = it opens another screen. */
  readonly to: DemoVisitStatus | null;
}

function demoVisit(
  id: string,
  name: string,
  time: string,
  reason: string,
  coverage: string,
  status: DemoVisitStatus,
  minutes: number,
  extra: { allergy?: boolean; invoiced?: boolean } = {},
): DemoVisit {
  return {
    id,
    name,
    time,
    reason,
    coverage,
    status,
    minutes,
    allergy: extra.allergy ?? false,
    invoiced: extra.invoiced ?? false,
  };
}

/** Transitions of the demo: one column forward at a time (RG-12 style), anything else 409. */
const DEMO_VISIT_FLOW: readonly string[] = ['confirmed', 'arrived', 'in_consultation', 'done'];

const DEMO_SUGGESTIONS: readonly string[] = ['Paracétamol', 'Pantoprazole', 'Paroxétine'];

function demoPatient(
  id: string,
  name: string,
  age: number,
  phone: string,
  nextVisit: string | null,
  balance: string,
  status: DemoPatient['status'],
  coverage: string,
): DemoPatient {
  return { id, name, file: `P-2026-000${id}`, age, phone, nextVisit, balance, status, coverage };
}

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
  imports: [
    ReactiveFormsModule,
    RouterLink,
    FormField,
    PasswordInput,
    ImageUpload,
    Autocomplete,
    CheckboxGroup,
    ModalDialog,
    ControlPanel,
    ListView,
    KanbanView,
    KanbanCardTemplate,
    KanbanCard,
    FormViewDemo,
    CalendarViewDemo,
    DashboardKitDemo,
    PatientKitDemo,
    FilterChips,
    RiskBadge,
    KitGallery,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main
      data-testid="design-system-page"
      class="min-h-screen bg-bg px-4 py-10 text-text md:px-8"
      [attr.data-theme]="darkPreview() ? 'dark' : null"
    >
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 class="text-xl font-bold">{{ text.heading }}</h1>
          <p class="mt-2 max-w-3xl text-sm text-text-muted">{{ text.intro }}</p>
        </div>
        <div class="flex max-w-sm flex-col items-start gap-1">
          <button
            type="button"
            data-testid="dark-preview"
            [class]="secondaryClass"
            [attr.aria-pressed]="darkPreview()"
            (click)="darkPreview.set(!darkPreview())"
          >
            <span
              aria-hidden="true"
              class="inline-block size-3 rounded-full border border-border-strong"
              [class.bg-text]="darkPreview()"
            ></span>
            {{ text.darkPreview }}
          </button>
          <p class="text-12 text-text-muted">{{ text.darkPreviewBody }}</p>
        </div>
      </div>

      <h2 class="mt-8 text-lg font-bold">{{ text.colors }}</h2>
      <div class="mt-4 overflow-x-auto rounded-card border border-border bg-surface">
        <table class="w-full text-left text-13" data-testid="tokens-table">
          <caption class="sr-only">
            {{
              text.tokensTable
            }}
          </caption>
          <thead>
            <tr class="border-b border-border text-12 text-text-muted">
              <th scope="col" class="px-4 py-2 font-semibold">{{ text.tokenColumns.token }}</th>
              <th scope="col" class="px-4 py-2 font-semibold">{{ text.tokenColumns.role }}</th>
              <th scope="col" class="px-4 py-2 font-semibold">{{ text.tokenColumns.light }}</th>
              <th scope="col" class="px-4 py-2 font-semibold">{{ text.tokenColumns.dark }}</th>
            </tr>
          </thead>
          <tbody>
            @for (token of colors; track token.name) {
              <tr class="border-b border-border last:border-b-0" [attr.data-token]="token.name">
                <td class="px-4 py-2">
                  <code class="break-all">{{ token.name }}</code>
                </td>
                <td class="px-4 py-2">{{ token.label }}</td>
                @for (theme of themes; track theme.id) {
                  <td class="px-4 py-2" [attr.data-theme]="theme.id">
                    <span
                      class="block h-6 w-14 rounded-chip border border-border {{ token.swatch }}"
                    ></span>
                  </td>
                }
              </tr>
            }
          </tbody>
        </table>
      </div>
      <div class="mt-6 grid gap-6 lg:grid-cols-2">
        @for (theme of themes; track theme.id) {
          <section
            [attr.data-theme]="theme.id"
            [attr.aria-label]="theme.label"
            class="rounded-panel border border-border bg-bg p-4 text-text"
          >
            <h3 class="mb-3 text-base font-bold">{{ theme.label }}</h3>
            <h4 class="mb-2 text-sm font-semibold">{{ text.tiles }}</h4>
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
        <button
          type="button"
          data-testid="undo-toast-demo"
          [class]="secondaryClass"
          (click)="showUndo()"
        >
          {{ text.undoToast }}
        </button>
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
        <mc-form-field
          fieldId="ds-image"
          data-testid="image-upload-demo"
          [label]="text.imageLabel"
          [hint]="text.imageHint"
          [error]="imageError()"
        >
          <mc-image-upload
            inputId="ds-image"
            [control]="image"
            [alt]="text.imageAlt"
            [invalid]="!!imageError()"
            [describedBy]="describedBy('ds-image', true, imageError())"
          />
        </mc-form-field>
        <mc-form-field
          fieldId="ds-autocomplete"
          data-testid="autocomplete-demo"
          [label]="text.autocompleteLabel"
          [hint]="text.autocompleteHint"
        >
          <mc-autocomplete
            inputId="ds-autocomplete"
            [control]="suggestion"
            [search]="searchDemo"
            [listLabel]="text.autocompleteList"
            [describedBy]="describedBy('ds-autocomplete', true, null)"
          />
        </mc-form-field>
        <mc-checkbox-group
          groupId="ds-checkbox-group"
          data-testid="checkbox-group-demo"
          [label]="text.checkboxGroupLabel"
          [hint]="text.checkboxGroupHint"
          [options]="slotOptions"
          [blockedReason]="slotBlocked"
          [formControl]="slots"
        />
        <mc-form-field
          fieldId="ds-tagged"
          data-testid="tagged-field-demo"
          [label]="text.taggedLabel"
          [tag]="text.taggedTag"
        >
          <textarea
            id="ds-tagged"
            rows="2"
            aria-describedby="ds-tagged-tag"
            class="block w-full resize-y rounded-control border border-border-strong bg-surface px-3 py-2 text-sm text-text"
            >{{ text.taggedValue }}</textarea>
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

      <h2 class="mt-8 text-lg font-bold">{{ text.listView }}</h2>
      <p class="mt-2 text-sm text-text-muted">{{ text.listViewBody }}</p>
      <div
        role="group"
        [attr.aria-label]="text.listStates"
        class="mt-4 inline-flex rounded-control border border-border bg-surface p-[3px]"
      >
        @for (state of listStates; track state) {
          <button
            type="button"
            [attr.aria-pressed]="listState() === state"
            [attr.data-list-state]="state"
            class="h-8 rounded-[7px] px-3 text-13 font-medium"
            [class]="listState() === state ? 'bg-primary text-on-primary' : 'text-text hover:bg-bg'"
            (click)="listState.set(state)"
          >
            {{ text.listStateLabels[state] }}
          </button>
        }
      </div>
      <div class="mt-4" data-testid="list-view-demo">
        <mc-list-view
          [caption]="text.listCaption"
          [columns]="listColumns"
          [rows]="listState() === 'data' ? listRows : []"
          [groups]="listState() === 'data' ? listGroups() : null"
          [rowId]="listRowId"
          [rowLabel]="listRowLabel"
          [rowLink]="listRowLink"
          [loading]="listState() === 'loading'"
          [error]="listState() === 'error'"
          [emptyTitle]="text.emptyTitle"
          [emptyBody]="text.emptyBody"
          [emptyActionLabel]="text.emptyAction"
          emptyActionLink="/design-system"
          [bulkActions]="listBulkActions"
          [rowActions]="listRowActions"
          (sortChange)="listSort.set($event)"
          (bulkAction)="onBulkAction($event)"
          (rowAction)="onRowAction($event)"
          (retry)="listState.set('data')"
        />
      </div>
      <p class="mt-3 text-13 text-text-muted">{{ text.listQuery }}</p>
      <pre
        class="mt-1 overflow-x-auto rounded-card border border-border bg-surface p-3 text-xs"
        data-testid="list-query"
        >{{ listQueryJson() }}</pre>

      <h2 class="mt-8 text-lg font-bold">{{ text.kanbanView }}</h2>
      <p class="mt-2 text-sm text-text-muted">{{ text.kanbanViewBody }}</p>
      <div
        role="group"
        [attr.aria-label]="text.kanbanStates"
        class="mt-4 inline-flex rounded-control border border-border bg-surface p-[3px]"
      >
        @for (state of listStates; track state) {
          <button
            type="button"
            [attr.aria-pressed]="kanbanState() === state"
            [attr.data-kanban-state]="state"
            class="h-8 rounded-[7px] px-3 text-13 font-medium"
            [class]="
              kanbanState() === state ? 'bg-primary text-on-primary' : 'text-text hover:bg-bg'
            "
            (click)="kanbanState.set(state)"
          >
            {{ text.listStateLabels[state] }}
          </button>
        }
      </div>
      <div class="mt-4" data-testid="kanban-view-demo">
        <mc-kanban-view
          [caption]="text.kanbanCaption"
          [columns]="kanbanColumns"
          [cards]="kanbanState() === 'data' ? kanbanCards() : []"
          [cardId]="visitId"
          [cardLabel]="visitName"
          [columnOf]="visitStatus"
          [transition]="kanbanTransition"
          [movedMessage]="kanbanMovedMessage"
          [loading]="kanbanState() === 'loading'"
          [error]="kanbanState() === 'error'"
          [emptyTitle]="text.kanbanEmptyTitle"
          [emptyBody]="text.kanbanEmptyBody"
          [emptyActionLabel]="text.kanbanEmptyAction"
          emptyActionLink="/design-system"
          (moved)="onKanbanMoved($event)"
          (retry)="kanbanState.set('data')"
        >
          <ng-template
            [mcKanbanCard]="kanbanCards()"
            let-visit
            let-move="move"
            let-pending="pending"
          >
            <mc-kanban-card
              [title]="visit.name"
              [subtitle]="visit.time + ' · ' + visit.reason"
              [link]="'/design-system#patient-' + visit.id"
              [tags]="visitTags(visit)"
              [status]="visitChip(visit)"
            >
              @if (visitAction(visit); as action) {
                @if (action.to; as to) {
                  <button
                    type="button"
                    data-testid="card-action"
                    [class]="
                      (action.primary ? primaryClass : secondaryClass) + ' h-[34px] w-full text-13'
                    "
                    [disabled]="pending"
                    (click)="move(to)"
                  >
                    {{ action.label }}
                  </button>
                } @else {
                  <a
                    data-testid="card-action"
                    routerLink="/design-system"
                    [class]="
                      (action.primary ? primaryClass : secondaryClass) + ' h-[34px] w-full text-13'
                    "
                    >{{ action.label }}</a
                  >
                }
              }
            </mc-kanban-card>
          </ng-template>
        </mc-kanban-view>
      </div>

      <h2 class="mt-8 text-lg font-bold">{{ text.formView }}</h2>
      <p class="mt-2 text-sm text-text-muted">{{ text.formViewBody }}</p>
      <h3 class="mt-4 text-base font-bold">{{ text.chatter }}</h3>
      <p class="mt-1 text-sm text-text-muted">{{ text.chatterBody }}</p>
      <mc-form-view-demo class="mt-4" />

      <h2 class="mt-8 text-lg font-bold">{{ text.patientKit }}</h2>
      <p class="mt-2 text-sm text-text-muted">{{ text.patientKitBody }}</p>
      <mc-patient-kit-demo class="mt-4" />

      <h2 class="mt-8 text-lg font-bold">{{ text.dashboardKit }}</h2>
      <p class="mt-2 text-sm text-text-muted">{{ text.dashboardKitBody }}</p>
      <mc-dashboard-kit-demo class="mt-4" />

      <h2 class="mt-8 text-lg font-bold">{{ text.riskBadge }}</h2>
      <p class="mt-2 text-sm text-text-muted">{{ text.riskBadgeBody }}</p>
      <ul
        class="mt-4 flex flex-wrap items-start gap-3 rounded-card border border-border bg-surface p-4"
        data-testid="risk-badge-demo"
      >
        @for (forecast of riskDemo; track forecast.level) {
          <li><mc-risk-badge [forecast]="forecast" /></li>
        }
        <li><mc-risk-badge [pending]="true" /></li>
      </ul>

      <h2 class="mt-8 text-lg font-bold">{{ text.filterChips }}</h2>
      <p class="mt-2 text-sm text-text-muted">{{ text.filterChipsBody }}</p>
      <div
        class="mt-4 flex flex-col gap-3 rounded-card border border-border bg-surface p-4"
        data-testid="filter-chips-demo"
      >
        <mc-filter-chips
          [label]="riskFilter.label"
          [chips]="riskChips"
          [value]="riskChoice()"
          (valueChange)="riskChoice.set($event)"
        />
        <mc-filter-chips
          [label]="riskFilter.label"
          [chips]="riskChips"
          value=""
          [disabled]="true"
        />
      </div>

      <h2 class="mt-8 text-lg font-bold">{{ text.calendarView }}</h2>
      <p class="mt-2 text-sm text-text-muted">{{ text.calendarViewBody }}</p>
      <mc-calendar-view-demo class="mt-4" />

      <mc-kit-gallery />
    </main>
  `,
})
export class DesignSystemPage implements HasUnsavedChanges {
  private readonly formDemo = viewChild.required(FormViewDemo);

  /** Unsaved-changes guard of the route (cahier §9.4), shown by the form view demo. */
  canLeave(): boolean | Promise<boolean> {
    return this.formDemo().canLeave();
  }

  private readonly messages = inject(MessageService);
  private readonly notifications = inject(NotificationService);
  protected readonly text = fr.pages.designSystem;
  /** EF-74: the three levels of the forecast badge (fictitious factors). */
  protected readonly riskDemo: readonly RiskForecast[] = [
    { level: 'faible', factors: [] },
    { level: 'moyen', factors: fr.pages.designSystem.riskFactors.slice(0, 2) },
    { level: 'élevé', factors: fr.pages.designSystem.riskFactors },
  ];
  protected readonly riskFilter = fr.pages.agenda.riskFilter;
  protected readonly riskChips = [
    { value: '', label: this.riskFilter.all },
    { value: 'high', label: this.riskFilter.high },
    { value: 'medium', label: this.riskFilter.medium },
    { value: 'low', label: this.riskFilter.low },
  ];
  protected readonly riskChoice = signal('high');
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
  /** Image field of the kit (T-24): PNG or JPEG, 1 Mo at most. */
  protected readonly image = new FormControl<ImageChange>(null, {
    validators: imageFileValidator,
  });
  protected readonly imageError = toSignal(
    this.image.events.pipe(map(() => controlError(this.image))),
    { initialValue: null },
  );
  protected readonly modalOpen = signal(false);
  protected readonly suggestion = new FormControl('', { nonNullable: true });
  protected readonly slots = new FormControl<string[]>(['morning'], { nonNullable: true });
  protected readonly slotOptions: readonly CheckboxOption[] = Object.entries(
    this.text.checkboxGroupOptions,
  ).map(([value, label]) => ({ value, label }));
  protected readonly slotBlocked = (value: string, selected: readonly string[]): string | null =>
    selected.length > 0 && [...selected, value].includes('closed')
      ? this.text.checkboxGroupBlocked
      : null;
  /** Static suggestions of the autocomplete demo (no API on this page). */
  protected readonly searchDemo = (term: string): Promise<readonly AutocompleteOption<string>[]> =>
    Promise.resolve(
      DEMO_SUGGESTIONS.filter((label) => label.toLowerCase().includes(term.toLowerCase())).map(
        (label) => ({ id: label, label, value: label }),
      ),
    );
  /** Page-local dark preview; the user's own theme is the « Mode sombre » toggle (EF-72). */
  protected readonly darkPreview = signal(false);

  protected readonly demoBreadcrumb = [{ label: fr.apps.patients }];
  private readonly demo = fr.pages.designSystem.demoLabels;
  protected readonly demoFilters: readonly FilterOption[] = [
    { id: 'active', label: this.demo.active, group: this.demo.status },
    { id: 'archived', label: this.demo.archived, group: this.demo.status },
    // Single-choice group (`exclusive`): a patient has one coverage.
    { id: 'cnss', label: 'CNSS', group: this.demo.coverage, exclusive: true },
    { id: 'cnops', label: 'CNOPS', group: this.demo.coverage, exclusive: true },
    { id: 'uninsured', label: this.demo.uninsured, group: this.demo.coverage, exclusive: true },
  ];
  protected readonly demoGroupBys: readonly GroupByOption[] = [
    { id: 'coverage', label: this.demo.coverage },
    { id: 'status', label: this.demo.status },
  ];
  protected readonly demoViews: readonly ViewMode[] = ['list', 'kanban', 'calendar', 'graph'];
  protected readonly demoState = signal<ControlPanelState | null>(null);
  protected readonly demoStateJson = computed(() => JSON.stringify(this.demoState(), null, 2));

  protected readonly listStates: readonly DemoListState[] = ['data', 'loading', 'empty', 'error'];
  protected readonly listState = signal<DemoListState>('data');
  protected readonly listSort = signal<SortState | null>(null);
  private readonly columnLabels = fr.pages.designSystem.listColumns;
  protected readonly listColumns: readonly ListColumn<DemoPatient>[] = [
    { key: 'name', label: this.columnLabels.patient, sortable: true, avatar: true },
    { key: 'file', label: this.columnLabels.file, muted: true, sortable: true },
    {
      key: 'age',
      label: this.columnLabels.age,
      value: (row) => fr.pages.designSystem.age(row.age),
    },
    { key: 'phone', label: this.columnLabels.phone },
    { key: 'nextVisit', label: this.columnLabels.nextVisit, type: 'datetime', sortable: true },
    { key: 'balance', label: this.columnLabels.balance, type: 'money', sortable: true, sum: true },
    {
      key: 'status',
      label: this.columnLabels.status,
      type: 'status',
      statuses: {
        active: { label: this.demo.active, tone: 'success' },
        follow: { label: fr.pages.designSystem.followUp, tone: 'warning' },
      },
    },
  ];
  protected readonly listRows: readonly DemoPatient[] = [
    demoPatient(
      '12',
      'Youssef Amrani',
      42,
      '06 12 34 56 78',
      '2026-12-08T09:20:00Z',
      '250.00',
      'active',
      'CNSS',
    ),
    demoPatient(
      '31',
      'Sarah Bénali',
      28,
      '06 61 22 08 45',
      '2026-12-08T09:40:00Z',
      '0.00',
      'active',
      'CNSS',
    ),
    demoPatient(
      '47',
      'Omar Idrissi',
      51,
      '07 70 18 93 21',
      '2026-12-08T14:00:00Z',
      '200.00',
      'follow',
      'CNSS',
    ),
    demoPatient(
      '58',
      'Nadia El Fassi',
      31,
      '06 55 41 90 12',
      '2026-12-08T10:00:00Z',
      '0.00',
      'active',
      'CNOPS',
    ),
    demoPatient('63', 'Lina Haddad', 35, '06 47 33 12 09', null, '0.00', 'active', 'CNOPS'),
    demoPatient('71', 'Karim Tazi', 64, '06 98 76 54 32', null, '120.00', 'follow', ''),
  ];
  protected readonly listGroups = computed<ListGroup<DemoPatient>[] | null>(() => {
    const groupBy = this.demoState()?.groupBy[0];
    if (groupBy === 'coverage') {
      return groupRows(
        this.listRows,
        (row) => row.coverage,
        (key) => key || this.demo.uninsured,
      );
    }
    if (groupBy === 'status') {
      return groupRows(
        this.listRows,
        (row) => row.status,
        (key) => (key === 'active' ? this.demo.active : fr.pages.designSystem.followUp),
      );
    }
    return null;
  });
  protected readonly listBulkActions: readonly BulkAction[] = [
    { id: 'export', label: fr.pages.designSystem.bulkExport },
    { id: 'archive', label: fr.pages.designSystem.bulkArchive, danger: true },
  ];
  protected readonly listRowId = (row: DemoPatient) => row.id;
  protected readonly listRowLabel = (row: DemoPatient) => row.name;
  protected readonly listRowLink = (row: DemoPatient) => `/design-system#patient-${row.id}`;
  protected readonly listQueryJson = computed(() =>
    JSON.stringify(
      listQueryParams(this.demoState() ?? { page: 1 }, this.listSort(), this.listColumns),
      null,
      2,
    ),
  );

  protected readonly listRowActions: readonly RowAction<DemoPatient>[] = [
    {
      id: 'open',
      label: fr.pages.designSystem.rowOpen,
      ariaLabel: (row) => fr.pages.designSystem.rowOpenNamed(row.name),
    },
  ];

  protected onRowAction(event: RowActionEvent<DemoPatient>): void {
    this.messages.add({
      severity: 'info',
      summary: fr.pages.designSystem.rowActionDone(event.row.name),
    });
  }

  protected onBulkAction(event: BulkActionEvent<DemoPatient>): void {
    const label =
      this.listBulkActions.find((action) => action.id === event.action)?.label ?? event.action;
    this.messages.add({
      severity: 'info',
      summary: fr.pages.designSystem.bulkDone(label, event.ids.length),
    });
  }

  protected readonly kanbanState = signal<DemoListState>('data');
  private readonly kanbanLabels = fr.pages.designSystem.kanbanColumns;
  protected readonly kanbanColumns: readonly KanbanColumn[] = [
    { key: 'confirmed', label: this.kanbanLabels.confirmed, tone: 'info' },
    { key: 'arrived', label: this.kanbanLabels.arrived, tone: 'accent' },
    { key: 'in_consultation', label: this.kanbanLabels.inConsultation, tone: 'primary' },
    { key: 'done', label: this.kanbanLabels.done, tone: 'success' },
  ];
  protected readonly kanbanCards = signal<readonly DemoVisit[]>([
    demoVisit('58', 'Nadia El Fassi', '11:00', 'Contrôle', 'CNOPS', 'confirmed', 25),
    demoVisit('80', 'Adam Chraibi', '11:20', 'Première visite', '', 'confirmed', 45),
    demoVisit('63', 'Lina Haddad', '11:40', 'Consultation', 'CNOPS', 'confirmed', 65, {
      allergy: true,
    }),
    demoVisit('12', 'Youssef Amrani', '10:20', 'Suivi tension', 'CNSS', 'arrived', 18, {
      allergy: true,
    }),
    demoVisit('31', 'Sarah Bénali', '10:40', 'Consultation', 'CNSS', 'arrived', 6),
    demoVisit('47', 'Omar Idrissi', '10:00', 'Renouvellement', 'CNSS · ALD', 'in_consultation', 12),
    demoVisit('84', 'Mehdi Kettani', '09:40', 'Certificat', '', 'done', 0, { invoiced: true }),
    demoVisit('91', 'Hind Zerouali', '09:20', 'Consultation', 'AMO Tadamon', 'done', 0),
  ]);
  protected readonly visitId = (visit: DemoVisit) => visit.id;
  protected readonly visitName = (visit: DemoVisit) => visit.name;
  protected readonly visitStatus = (visit: DemoVisit) => visit.status;
  /** Fake server: answers after 700 ms; a move that skips a step or goes back gets a 409. */
  protected readonly kanbanTransition = (move: KanbanMove<DemoVisit>): Observable<null> =>
    timer(700).pipe(
      switchMap(() =>
        DEMO_VISIT_FLOW.indexOf(move.to) === DEMO_VISIT_FLOW.indexOf(move.from) + 1
          ? of(null)
          : throwError(
              () => new ApiError(409, 'invalid_transition', fr.pages.designSystem.kanbanRefused),
            ),
      ),
    );
  protected readonly kanbanMovedMessage = (move: KanbanMove<DemoVisit>) =>
    fr.pages.designSystem.kanbanMoved(
      move.card.name,
      this.kanbanColumns.find((column) => column.key === move.to)?.label ?? move.to,
    );

  /** A screen refetches after a move; the demo updates its fictitious data instead. */
  protected onKanbanMoved(move: KanbanMove<DemoVisit>): void {
    this.kanbanCards.update((cards) =>
      cards.map((card) =>
        card.id === move.card.id
          ? { ...card, status: move.to as DemoVisitStatus, minutes: 0 }
          : card,
      ),
    );
  }

  protected visitTags(visit: DemoVisit): KanbanTag[] {
    const tags: KanbanTag[] = [{ label: visit.coverage || fr.pages.designSystem.kanbanNone }];
    if (visit.allergy) {
      tags.push({ label: fr.pages.designSystem.kanbanAllergy, tone: 'danger' });
    }
    return tags;
  }

  protected visitChip(visit: DemoVisit): KanbanStatus {
    const labels = fr.pages.designSystem;
    switch (visit.status) {
      case 'confirmed':
        return { label: labels.kanbanIn(visit.minutes), tone: 'neutral', clock: true };
      case 'done':
        return visit.invoiced
          ? { label: labels.kanbanInvoiced, tone: 'success', clock: true }
          : { label: labels.kanbanToInvoice, tone: 'warning', clock: true };
      default:
        return {
          label: labels.kanbanWait(visit.minutes),
          tone: visit.minutes > 15 ? 'warning' : 'neutral',
          clock: true,
        };
    }
  }

  protected visitAction(visit: DemoVisit): DemoVisitAction | null {
    const actions = fr.pages.designSystem.kanbanActions;
    switch (visit.status) {
      case 'confirmed':
        return { label: actions.arrive, primary: false, to: 'arrived' };
      case 'arrived':
        return { label: actions.call, primary: true, to: 'in_consultation' };
      case 'in_consultation':
        return { label: actions.open, primary: true, to: null };
      default:
        return visit.invoiced ? null : { label: actions.invoice, primary: false, to: null };
    }
  }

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

  /** EF-28: the undo toast of the agenda (5 s, bottom centre). */
  protected showUndo(): void {
    this.notifications.undoable(this.text.undoToastDetail, () =>
      this.notifications.success(this.text.undoToastDone),
    );
  }
}
