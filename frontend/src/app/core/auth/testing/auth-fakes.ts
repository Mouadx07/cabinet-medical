import { RoleEnum, Session } from '../../api/models';
import { AuthSync, AuthSyncMessage } from '../auth-sync';

/**
 * Test doubles for the cross-tab coordination (D-18): one hub = one browser, each
 * `tab()` = one tab. The lock is a FIFO queue like Web Locks; messages reach every other
 * tab, never the sender, like BroadcastChannel.
 */
export class FakeAuthSyncHub {
  readonly posted: AuthSyncMessage[] = [];
  private readonly tabs: FakeTabSync[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  lockRequests = 0;

  tab(): FakeTabSync {
    const tab = new FakeTabSync(this);
    this.tabs.push(tab);
    return tab;
  }

  runExclusive<T>(task: () => Promise<T>): Promise<T> {
    this.lockRequests += 1;
    const run = this.queue.then(task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  deliver(from: FakeTabSync, message: AuthSyncMessage): void {
    this.posted.push(message);
    this.tabs.filter((tab) => tab !== from).forEach((tab) => tab.emit(message));
  }
}

export class FakeTabSync implements AuthSync {
  private readonly listeners: ((message: AuthSyncMessage) => void)[] = [];

  constructor(private readonly hub: FakeAuthSyncHub) {}

  withRefreshLock<T>(task: () => Promise<T>): Promise<T> {
    return this.hub.runExclusive(task);
  }

  post(message: AuthSyncMessage): void {
    this.hub.deliver(this, message);
  }

  listen(listener: (message: AuthSyncMessage) => void): void {
    this.listeners.push(listener);
  }

  /** A message "from another tab". */
  emit(message: AuthSyncMessage): void {
    this.listeners.forEach((listener) => listener(message));
  }
}

let tokenCounter = 0;

export function sessionFor(
  role: RoleEnum | readonly RoleEnum[] = 'MEDECIN',
  user: Partial<Session['user']> = {},
  accessTtlMs = 15 * 60_000,
): Session {
  tokenCounter += 1;
  const roles = typeof role === 'string' ? [role] : [...role];
  const slug = roles.join('-').toLowerCase();
  const now = Date.now();
  return {
    access: `access-${tokenCounter}`,
    access_expires_at: new Date(now + accessTtlMs).toISOString(),
    session_expires_at: new Date(now + 12 * 3_600_000).toISOString(),
    user: {
      id: `user-${slug}`,
      email: `${slug}@medicab.test`,
      first_name: 'Salma',
      last_name: 'Bennani',
      full_name: 'Salma Bennani',
      roles,
      must_change_password: false,
      theme: 'light',
      ...user,
    },
  };
}

/** Records full-page navigations instead of performing them. */
export class FakeBrowserLocation {
  readonly replaced: string[] = [];
  reloads = 0;

  replace(url: string): void {
    this.replaced.push(url);
  }

  reload(): void {
    this.reloads += 1;
  }
}

/** Lets pending promise callbacks and zero-delay timers run. */
export function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
