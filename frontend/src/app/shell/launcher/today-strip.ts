import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';

import { Api, homeRetrieve } from '../../core/api';
import { HomeCard, HomeCardKeyEnum } from '../../core/api/models';
import { AppTone, appById } from '../../core/apps/app-registry';
import { AuthService } from '../../core/auth/auth.service';
import { silentErrors } from '../../core/http/http-context';
import { fr } from '../../i18n/fr';

/** Skeletons only appear when loading lasts longer than this (cahier §9.4). */
export const SKELETON_DELAY_MS = 300;

/** Dot colour of each card (approved launcher mockups, D-42). */
const CARD_TONES: Record<HomeCardKeyEnum, AppTone> = {
  appointments_today: 'teal',
  waiting_room: 'coral',
  drafts_to_finalize: 'amber',
  to_invoice: 'teal',
  collected_month: 'green',
  unpaid: 'coral',
  no_show_rate: 'amber',
  services: 'green',
  last_backup: 'indigo',
  active_accounts: 'slate',
};

const DATE_FORMAT = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'Africa/Casablanca',
});

/** "Mardi 1 décembre 2026", in the clinic's time zone. */
export function todayLabel(now: Date = new Date()): string {
  const text = DATE_FORMAT.format(now);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

type LoadState = 'loading' | 'ready' | 'error';

/**
 * Launcher "Aujourd’hui" strip (cahier §9.3, D-42): greeting, date, then the role's 3
 * live cards from `GET /api/home`, each opening its app. A card whose data does not exist
 * yet shows "—".
 */
@Component({
  selector: 'mc-today-strip',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="flex flex-col gap-4" [attr.aria-label]="text.today">
      <div>
        <p class="m-0 text-[13px] text-text-muted" data-testid="today-date">{{ date }}</p>
        <h1
          class="mt-1 font-display text-[30px] leading-tight font-extrabold tracking-[-0.6px] text-text"
        >
          {{ greeting() }}
        </h1>
      </div>

      @switch (state()) {
        @case ('ready') {
          <div class="grid grid-cols-3 gap-3.5" data-testid="today-cards">
            @for (card of cards(); track card.key) {
              <a
                [routerLink]="appPath(card)"
                class="flex flex-col gap-1.5 rounded-[16px] border border-border bg-surface px-[18px] py-4 text-text transition-shadow duration-200 hover:shadow-hover motion-reduce:transition-none"
                [attr.data-card]="card.key"
              >
                <span class="flex items-center gap-2 text-[13px] text-text-muted">
                  <span
                    class="size-2 rounded-full"
                    aria-hidden="true"
                    [style.background-color]="dot(card)"
                  ></span>
                  {{ label(card) }}
                </span>
                <span
                  class="font-display text-[28px] leading-tight font-extrabold tracking-[-0.5px] tabular-nums"
                  data-testid="card-value"
                  >{{ card.value ?? text.noValue }}</span
                >
                <span class="text-[13px]" [class.text-text-muted]="card.value === null">{{
                  card.detail ?? (card.value === null ? text.noValueDetail : '')
                }}</span>
              </a>
            }
          </div>
        }
        @case ('error') {
          <div
            class="flex flex-wrap items-center gap-3 rounded-[16px] border border-border bg-surface px-[18px] py-4"
            role="alert"
          >
            <p class="m-0 text-sm text-text">{{ text.cardsError }}</p>
            <button
              type="button"
              class="ml-auto inline-flex h-9 items-center rounded-control border border-border bg-surface px-3 text-sm font-medium text-text hover:bg-bg"
              (click)="load()"
            >
              {{ text.retry }}
            </button>
          </div>
        }
        @default {
          <div class="grid grid-cols-3 gap-3.5" aria-busy="true" data-testid="today-loading">
            <span class="sr-only">{{ text.loading }}</span>
            @for (i of placeholders; track i) {
              <div
                class="h-[110px] rounded-[16px] border border-border bg-surface"
                [class.animate-pulse]="showSkeleton()"
                [class.invisible]="!showSkeleton()"
                data-testid="today-skeleton"
                aria-hidden="true"
              ></div>
            }
          </div>
        }
      }
    </section>
  `,
})
export class TodayStrip {
  private readonly api = inject(Api);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly text = fr.pages.launcher;
  protected readonly date = todayLabel();
  protected readonly placeholders = [0, 1, 2];
  protected readonly state = signal<LoadState>('loading');
  protected readonly showSkeleton = signal(false);
  protected readonly cards = signal<readonly HomeCard[]>([]);

  protected readonly greeting = computed(() => {
    const user = this.auth.user();
    if (!user) {
      return '';
    }
    const name =
      user.role === 'MEDECIN' ? fr.pages.launcher.doctor(user.last_name) : user.first_name;
    return fr.pages.launcher.greeting(name);
  });

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    this.state.set('loading');
    this.showSkeleton.set(false);
    const timer = setTimeout(() => this.showSkeleton.set(true), SKELETON_DELAY_MS);
    this.destroyRef.onDestroy(() => clearTimeout(timer));
    try {
      const body = await this.api.invoke(homeRetrieve, undefined, silentErrors());
      this.cards.set(body.cards);
      this.state.set('ready');
    } catch {
      this.state.set('error');
    } finally {
      clearTimeout(timer);
    }
  }

  protected label(card: HomeCard): string {
    return fr.pages.launcher.cards[card.key];
  }

  protected dot(card: HomeCard): string {
    return `var(--mc-tile-${CARD_TONES[card.key]}-ink)`;
  }

  protected appPath(card: HomeCard): string {
    return appById(card.app)?.path ?? '/';
  }
}
