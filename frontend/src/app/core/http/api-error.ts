import { HttpErrorResponse } from '@angular/common/http';

import { fr } from '../../i18n/fr';

/** Field errors as sent by the API: `{"field": ["message", ...]}` (the coding conventions §5). */
export type FieldErrors = Record<string, string[]>;

/**
 * Every failed API call surfaces as an ApiError with the standard shape
 * `{code, message, fields}` (the coding conventions §5, ENF-10). The message is always a French
 * sentence for the user, never a technical trace. Extra keys of the body (for example
 * `modified_by` / `modified_at` of a 409 stale_version, D-23) are kept in `extra`.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    override readonly message: string,
    readonly fields: FieldErrors = {},
    readonly extra: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const STANDARD_KEYS = new Set(['code', 'message', 'fields']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseBody(body: unknown): unknown {
  if (typeof body !== 'string') {
    return body;
  }
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return null;
  }
}

/**
 * Flattens DRF's error tree to dotted paths that `AbstractControl.get()` understands:
 * nested serializer → "address.city"; list serializer (`many=True`) → "lines.1.qty"
 * (index of the item, empty items skipped). Plain strings stay on their own path.
 */
function flattenErrors(value: unknown, path: string, fields: FieldErrors): void {
  if (typeof value === 'string') {
    (fields[path] ??= []).push(value);
  } else if (Array.isArray(value)) {
    value.forEach((item, index) => {
      if (typeof item === 'string') {
        flattenErrors(item, path, fields);
      } else {
        flattenErrors(item, `${path}.${index}`, fields);
      }
    });
  } else if (isRecord(value)) {
    for (const [key, child] of Object.entries(value)) {
      flattenErrors(child, path ? `${path}.${key}` : key, fields);
    }
  }
}

function normalizeFields(value: unknown): FieldErrors {
  const fields: FieldErrors = {};
  if (isRecord(value)) {
    flattenErrors(value, '', fields);
  }
  return fields;
}

/** Fallback when the body is not our standard format (nginx page, proxy error, network). */
function fallback(status: number): { code: string; message: string } {
  if (status === 0) return { code: 'network_error', message: fr.errors.network_error };
  if (status === 400) return { code: 'validation_error', message: fr.errors.validation_error };
  if (status === 401) return { code: 'not_authenticated', message: fr.errors.not_authenticated };
  if (status === 403) return { code: 'permission_denied', message: fr.errors.permission_denied };
  if (status === 404) return { code: 'not_found', message: fr.errors.not_found };
  if (status === 409) return { code: 'stale_version', message: fr.errors.stale_version };
  if (status === 413) return { code: 'payload_too_large', message: fr.errors.payload_too_large };
  if (status === 429) return { code: 'throttled', message: fr.errors.throttled };
  if (status >= 400 && status < 500) {
    return { code: 'request_rejected', message: fr.errors.request_rejected };
  }
  return { code: 'server_error', message: fr.errors.server_error };
}

export function toApiError(response: HttpErrorResponse): ApiError {
  const status = response.status;
  const body = parseBody(response.error);
  if (isRecord(body) && typeof body['code'] === 'string' && typeof body['message'] === 'string') {
    const extra: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(body)) {
      if (!STANDARD_KEYS.has(key)) extra[key] = value;
    }
    return new ApiError(
      status,
      body['code'],
      body['message'],
      normalizeFields(body['fields']),
      extra,
    );
  }
  const { code, message } = fallback(status);
  return new ApiError(status, code, message);
}

/**
 * Any failure as an ApiError: already mapped by the error interceptor, a raw
 * HttpErrorResponse (request made outside the interceptor chain), or anything else
 * (programming error, aborted promise) → generic server error, never a trace.
 */
export function asApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof HttpErrorResponse) return toApiError(error);
  return new ApiError(0, 'server_error', fr.errors.server_error);
}
