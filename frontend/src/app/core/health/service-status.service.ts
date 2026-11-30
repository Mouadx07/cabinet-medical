import { Injectable, inject, signal } from '@angular/core';

import { Api, health } from '../api';
import { silentErrors } from '../http/http-context';

/** `unknown` until the first check; `down` when the API does not answer or reports an error. */
export type ServiceStatus = 'unknown' | 'ok' | 'degraded' | 'down';

/**
 * Backend availability, read from `GET /api/health` through the generated API client
 * (ENF-29). Errors are silent: the caller shows the status itself, never a toast.
 */
@Injectable({ providedIn: 'root' })
export class ServiceStatusService {
  private readonly api = inject(Api);
  private readonly current = signal<ServiceStatus>('unknown');

  readonly status = this.current.asReadonly();

  async refresh(): Promise<ServiceStatus> {
    let next: ServiceStatus;
    try {
      const body = await this.api.invoke(health, undefined, silentErrors());
      next = body.status === 'error' ? 'down' : body.status;
    } catch {
      next = 'down';
    }
    this.current.set(next);
    return next;
  }
}
