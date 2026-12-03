import { ChangeDetectionStrategy, Component, OnInit, effect, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { LucideRotateCw, LucideTriangleAlert } from '@lucide/angular';

import { Api } from '../../core/api/api';
import { consultationsCreate, consultationsList } from '../../core/api/functions';
import { ConsultationCreateRequest } from '../../core/api/models/consultation-create-request';
import { asApiError } from '../../core/http/api-error';
import { silentErrors } from '../../core/http/http-context';
import { fr } from '../../i18n/fr';
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from '../../ui/buttons/button-classes';
import { SKELETON_DELAY_MS } from '../../ui/states/loading';
import { WAITING_ROOM_URL, consultationUrl } from './consultations.model';

/**
 * Start of a consultation (EF-33): `nouvelle?rendez-vous=<id>` (« Appeler » in the waiting
 * room) or `nouvelle?patient=<id>` (« Démarrer une consultation » on the record). Creates
 * the draft, then replaces this address with the workspace's, so « Retour » never creates
 * a second one. An appointment that already has one (RG-14: looked up first, or a 409
 * `consultation_exists` on a race) opens it. A refusal is shown, « Réessayer » on errors.
 */
@Component({
  selector: 'mc-consultation-start-page',
  imports: [LucideRotateCw, LucideTriangleAlert, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 flex-col px-4 py-6 md:px-6' },
  template: `
    @if (error(); as message) {
      <div
        role="alert"
        data-testid="start-error"
        class="mx-auto w-full max-w-[640px] rounded-panel border border-border bg-surface px-6 py-12 text-center"
      >
        <div
          class="mx-auto mb-3 flex size-12 items-center justify-center rounded-card bg-danger-tint text-danger"
          aria-hidden="true"
        >
          <svg lucideTriangleAlert [size]="22"></svg>
        </div>
        <p class="text-15 font-semibold text-text">{{ text.errorTitle }}</p>
        <p class="mt-1 text-sm text-text-muted" data-testid="start-error-message">{{ message }}</p>
        <div class="mt-5 flex flex-wrap justify-center gap-2">
          @if (canRetry()) {
            <button type="button" data-testid="retry" [class]="primaryClass" (click)="start()">
              <svg lucideRotateCw [size]="14" aria-hidden="true"></svg>{{ text.retry }}
            </button>
          }
          <a [routerLink]="roomUrl" [class]="secondaryClass">{{ text.backToRoom }}</a>
        </div>
      </div>
    } @else {
      <div role="status" aria-busy="true" [attr.aria-label]="text.loading">
        @if (showSkeleton()) {
          <div
            data-testid="start-skeleton"
            class="mx-auto flex w-full max-w-[1100px] flex-col gap-4 rounded-panel border border-border bg-surface px-6 py-5"
          >
            <span class="block h-14 w-1/2 animate-pulse rounded-chip bg-surface-muted"></span>
            <span class="block h-40 animate-pulse rounded-chip bg-surface-muted"></span>
          </div>
        }
      </div>
    }
  `,
})
export class ConsultationStartPage implements OnInit {
  protected readonly text = fr.pages.consultations.start;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly roomUrl = WAITING_ROOM_URL;

  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly error = signal<string | null>(null);
  protected readonly canRetry = signal(true);
  protected readonly pending = signal(false);
  protected readonly showSkeleton = signal(false);

  constructor() {
    effect((onCleanup) => {
      if (!this.pending()) {
        this.showSkeleton.set(false);
        return;
      }
      const timer = setTimeout(() => this.showSkeleton.set(true), SKELETON_DELAY_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }

  ngOnInit(): void {
    void this.start();
  }

  protected async start(): Promise<void> {
    if (this.pending()) return;
    const params = this.route.snapshot.queryParamMap;
    const appointment = params.get('rendez-vous');
    const patient = params.get('patient');
    const body: ConsultationCreateRequest = appointment
      ? { appointment }
      : patient
        ? { patient }
        : {};
    if (!body.appointment && !body.patient) {
      this.canRetry.set(false);
      this.error.set(this.text.missing);
      return;
    }
    this.error.set(null);
    this.pending.set(true);
    try {
      // « Ouvrir la consultation » of the waiting room: the appointment may have one already.
      if (body.appointment) {
        const found = await this.api.invoke(
          consultationsList,
          { appointment: body.appointment },
          silentErrors(),
        );
        const existing = found.results[0];
        if (existing) {
          await this.open(existing.id);
          return;
        }
      }
      const created = await this.api.invoke(consultationsCreate, { body }, silentErrors());
      await this.open(created.id);
    } catch (failure: unknown) {
      const apiError = asApiError(failure);
      const existing = apiError.extra['consultation_id'];
      if (apiError.code === 'consultation_exists' && typeof existing === 'string') {
        await this.open(existing);
        return;
      }
      if (apiError.status === 401) return; // the session-expired dialog takes over
      if (apiError.status === 403) {
        void this.router.navigateByUrl('/403', { skipLocationChange: true });
        return;
      }
      // « Réessayer » only for network / server errors: a refusal (appointment not « En
      // consultation », archived patient) would be refused again.
      this.canRetry.set(apiError.status === 0 || apiError.status >= 500);
      this.error.set(apiError.message);
    } finally {
      this.pending.set(false);
    }
  }

  private async open(id: string): Promise<void> {
    await this.router.navigateByUrl(consultationUrl(id), { replaceUrl: true });
  }
}
