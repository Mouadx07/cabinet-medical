import { HttpErrorResponse } from '@angular/common/http';

import { fr } from '../../i18n/fr';
import { ApiError, toApiError } from './api-error';

function response(status: number, error: unknown): HttpErrorResponse {
  return new HttpErrorResponse({ status, error, url: '/api/patients' });
}

describe('toApiError', () => {
  it('ENF-10 keeps code/message/fields from a standard error body', () => {
    const error = toApiError(
      response(400, {
        code: 'validation_error',
        message: 'Certains champs sont invalides.',
        fields: { last_name: ['Ce champ est obligatoire.'], phone: 'Numéro invalide.' },
      }),
    );

    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(400);
    expect(error.code).toBe('validation_error');
    expect(error.message).toBe('Certains champs sont invalides.');
    expect(error.fields).toEqual({
      last_name: ['Ce champ est obligatoire.'],
      phone: ['Numéro invalide.'],
    });
  });

  it('ENF-10 flattens nested field errors to dotted paths', () => {
    const error = toApiError(
      response(400, {
        code: 'validation_error',
        message: 'x',
        fields: { address: { city: ['Ville obligatoire.'] }, ignored: 42 },
      }),
    );

    expect(error.fields).toEqual({ 'address.city': ['Ville obligatoire.'] });
  });

  it('ENF-10 flattens errors of a nested list serializer to indexed dotted paths', () => {
    const error = toApiError(
      response(400, {
        code: 'validation_error',
        message: 'x',
        fields: {
          lines: [{}, { qty: ['Quantité invalide.'], drug: { name: ['Nom obligatoire.'] } }],
          tags: ['Trop d’étiquettes.', { 0: ['ignorée'] }],
        },
      }),
    );

    expect(error.fields).toEqual({
      'lines.1.qty': ['Quantité invalide.'],
      'lines.1.drug.name': ['Nom obligatoire.'],
      tags: ['Trop d’étiquettes.'],
      'tags.1.0': ['ignorée'],
    });
  });

  it('ENF-10 parses a standard body received as a JSON string', () => {
    const error = toApiError(response(404, '{"code":"not_found","message":"Introuvable."}'));

    expect(error.code).toBe('not_found');
    expect(error.message).toBe('Introuvable.');
    expect(error.fields).toEqual({});
  });

  it('ENF-10 status 0 maps to network_error with a French message', () => {
    const error = toApiError(response(0, new ProgressEvent('error')));

    expect(error.code).toBe('network_error');
    expect(error.message).toBe(fr.errors.network_error);
  });

  it('ENF-10 non-JSON 502 body maps to a generic message without technical text', () => {
    const error = toApiError(response(502, '<html><body>502 Bad Gateway nginx/1.27</body></html>'));

    expect(error.code).toBe('server_error');
    expect(error.message).toBe(fr.errors.server_error);
    expect(error.message).not.toMatch(/nginx|Bad Gateway|<html>/);
  });

  it('ENF-10 non-JSON 413 and 429 bodies map to generic French messages', () => {
    expect(toApiError(response(413, '<html>413 Request Entity Too Large</html>'))).toMatchObject({
      code: 'payload_too_large',
      message: fr.errors.payload_too_large,
    });
    expect(toApiError(response(429, 'Too Many Requests'))).toMatchObject({
      code: 'throttled',
      message: fr.errors.throttled,
    });
  });

  it.each([
    [400, 'validation_error'],
    [401, 'not_authenticated'],
    [403, 'permission_denied'],
    [404, 'not_found'],
    [409, 'stale_version'],
    [418, 'request_rejected'],
    [500, 'server_error'],
    [504, 'server_error'],
  ])('ENF-10 non-standard %i body maps to %s with a French message', (status, code) => {
    const error = toApiError(response(status, null));

    expect(error.code).toBe(code);
    expect(Object.values(fr.errors)).toContain(error.message);
  });

  it('D-23 409 stale_version keeps modified_by and modified_at', () => {
    const error = toApiError(
      response(409, {
        code: 'stale_version',
        message: 'Modifié par Salma Idrissi à 10:20',
        fields: {},
        modified_by: 'Salma Idrissi',
        modified_at: '2026-12-02T09:20:00Z',
      }),
    );

    expect(error.code).toBe('stale_version');
    expect(error.extra).toEqual({
      modified_by: 'Salma Idrissi',
      modified_at: '2026-12-02T09:20:00Z',
    });
  });
});
