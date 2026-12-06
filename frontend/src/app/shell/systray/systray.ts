import { CdkMenu, CdkMenuItem, CdkMenuItemCheckbox, CdkMenuTrigger } from '@angular/cdk/menu';
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';

import { appById } from '../../core/apps/app-registry';
import { AuthService } from '../../core/auth/auth.service';
import { ThemeService } from '../../core/theme/theme.service';
import { fr } from '../../i18n/fr';
import { NotificationsService } from './notifications.service';

const MENU_CLASS =
  'mt-2 flex min-w-64 flex-col rounded-card border border-border bg-surface p-1.5 text-sm ' +
  'text-text shadow-overlay';
const ITEM_CLASS =
  'flex w-full items-center gap-2 rounded-chip px-3 py-2 text-left text-text ' +
  'hover:bg-bg focus:bg-bg focus:outline-none focus-visible:outline-none';

/**
 * Right side of the launcher header and of every app navbar (cahier §9.3): the bell with
 * the polled notifications (D-04) and the avatar menu (identity, password, dark mode toggle
 * remembered per user — EF-72, logout).
 */
@Component({
  selector: 'mc-systray',
  imports: [CdkMenuTrigger, CdkMenu, CdkMenuItem, CdkMenuItemCheckbox, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex items-center gap-2.5' },
  template: `
    <button
      type="button"
      class="relative grid place-items-center border border-border bg-surface text-text hover:bg-bg"
      [class]="buttonSize()"
      [cdkMenuTriggerFor]="bellMenu"
      [attr.aria-label]="bellLabel()"
      data-testid="bell"
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        aria-hidden="true"
      >
        <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
        <path d="M10.3 21a1.9 1.9 0 0 0 3.4 0" />
      </svg>
      @if (total() > 0) {
        <span
          class="absolute -top-1 -right-1 min-w-[18px] rounded-full border-2 border-bg bg-accent px-1 text-[10px] leading-[14px] font-bold text-on-accent"
          aria-hidden="true"
          data-testid="bell-count"
          >{{ badge() }}</span
        >
      }
    </button>

    <ng-template #bellMenu>
      <div cdkMenu [class]="menuClass" [attr.aria-label]="text.notifications">
        @for (item of items(); track item.key) {
          <a cdkMenuItem [class]="itemClass" [routerLink]="appPath(item.app)">
            {{ itemLabel(item.key, item.count) }}
          </a>
        } @empty {
          <p class="px-3 py-2 text-text-muted" role="none">{{ text.noNotifications }}</p>
        }
      </div>
    </ng-template>

    <button
      type="button"
      class="grid place-items-center bg-primary text-sm font-semibold text-on-primary hover:opacity-90"
      [class]="buttonSize()"
      [cdkMenuTriggerFor]="userMenu"
      [attr.aria-label]="buttonLabel()"
      data-testid="avatar"
    >
      <span aria-hidden="true">{{ initials() }}</span>
    </button>

    <ng-template #userMenu>
      <div cdkMenu [class]="menuClass" [attr.aria-label]="userLabel()">
        <div class="border-b border-border px-3 pt-2 pb-3" role="none" data-testid="identity">
          <p class="font-semibold">{{ user()?.full_name }}</p>
          <p class="text-text-muted">{{ user()?.email }}</p>
          <p class="text-text-muted">{{ roleLabel() }}</p>
        </div>
        <a cdkMenuItem [class]="itemClass + ' mt-1'" routerLink="/changer-mot-de-passe">{{
          text.changePassword
        }}</a>
        <button
          type="button"
          cdkMenuItemCheckbox
          [class]="itemClass"
          [cdkMenuItemChecked]="dark()"
          [cdkMenuItemDisabled]="themeSaving()"
          (cdkMenuItemTriggered)="toggleTheme()"
          data-testid="theme-toggle"
        >
          <span class="flex-1">{{ text.darkMode }}</span>
          <span
            class="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-border-strong transition-colors duration-fast"
            [class]="dark() ? 'bg-primary' : 'bg-surface-muted'"
            aria-hidden="true"
          >
            <span
              class="absolute size-3.5 rounded-full bg-surface shadow-sm transition-[left] duration-fast"
              [class]="dark() ? 'left-[18px]' : 'left-0.5'"
            ></span>
          </span>
        </button>
        <button
          type="button"
          cdkMenuItem
          [class]="itemClass"
          (cdkMenuItemTriggered)="logout()"
          data-testid="logout"
        >
          {{ text.logout }}
        </button>
      </div>
    </ng-template>
  `,
})
export class Systray {
  /** `launcher`: 40 px buttons of the home header; `navbar`: 36 px buttons of the app navbar. */
  readonly size = input<'launcher' | 'navbar'>('launcher');

  private readonly auth = inject(AuthService);
  private readonly notifications = inject(NotificationsService);
  private readonly theme = inject(ThemeService);

  protected readonly text = fr.shell;
  protected readonly menuClass = MENU_CLASS;
  protected readonly itemClass = ITEM_CLASS;
  protected readonly user = this.auth.user;
  protected readonly items = this.notifications.items;
  protected readonly total = this.notifications.total;
  protected readonly dark = computed(() => this.theme.theme() === 'dark');
  protected readonly themeSaving = this.theme.saving;

  protected readonly buttonSize = computed(() =>
    this.size() === 'launcher' ? 'size-10 rounded-[12px]' : 'size-9 rounded-control',
  );
  protected readonly badge = computed(() => (this.total() > 99 ? '99+' : String(this.total())));
  protected readonly bellLabel = computed(() =>
    this.total() > 0 ? fr.shell.notificationsUnread(this.total()) : fr.shell.notifications,
  );
  protected readonly initials = computed(() => {
    const user = this.user();
    return `${user?.first_name.charAt(0) ?? ''}${user?.last_name.charAt(0) ?? ''}`.toUpperCase();
  });
  protected readonly userLabel = computed(() => fr.shell.userMenu(this.user()?.full_name ?? ''));
  protected readonly buttonLabel = computed(() =>
    fr.shell.userButton(this.initials(), this.user()?.full_name ?? ''),
  );
  protected readonly roleLabel = computed(() => {
    const role = this.user()?.role;
    return role ? fr.shell.roles[role] : '';
  });

  protected appPath(app: string): string {
    return appById(app)?.path ?? '/';
  }

  protected itemLabel(key: keyof typeof fr.shell.notificationItems, count: number): string {
    return fr.shell.notificationItems[key](count);
  }

  protected toggleTheme(): void {
    void this.theme.toggle();
  }

  protected logout(): void {
    void this.auth.logout();
  }
}
