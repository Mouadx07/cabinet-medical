import { FormArray, FormControl, FormGroup } from '@angular/forms';

import { ApiError } from '../http/api-error';
import { SERVER_ERROR_KEY, applyServerErrors } from './apply-server-errors';

describe('applyServerErrors', () => {
  it('ENF-10 sets server errors on matching controls and returns unmatched messages', () => {
    const form = new FormGroup({
      last_name: new FormControl(''),
      address: new FormGroup({ city: new FormControl('') }),
    });
    const error = new ApiError(400, 'validation_error', 'Certains champs sont invalides.', {
      last_name: ['Ce champ est obligatoire.', 'Deux caractères minimum.'],
      'address.city': ['Ville obligatoire.'],
      non_field_errors: ['Un patient identique existe déjà.'],
      unknown_field: ['Erreur inattendue.'],
    });

    const unmatched = applyServerErrors(form, error);

    const lastName = form.controls.last_name;
    expect(lastName.errors?.[SERVER_ERROR_KEY]).toBe(
      'Ce champ est obligatoire. Deux caractères minimum.',
    );
    expect(lastName.touched).toBe(true);
    expect(form.get('address.city')?.errors?.[SERVER_ERROR_KEY]).toBe('Ville obligatoire.');
    expect(unmatched).toEqual(['Un patient identique existe déjà.', 'Erreur inattendue.']);
  });

  it('ENF-10 reaches a FormArray row through an indexed path', () => {
    const form = new FormGroup({
      lines: new FormArray([
        new FormGroup({ qty: new FormControl(1) }),
        new FormGroup({ qty: new FormControl(0) }),
      ]),
    });

    const unmatched = applyServerErrors(
      form,
      new ApiError(400, 'validation_error', 'x', { 'lines.1.qty': ['Quantité invalide.'] }),
    );

    expect(form.get('lines.1.qty')?.errors?.[SERVER_ERROR_KEY]).toBe('Quantité invalide.');
    expect(form.get('lines.0.qty')?.errors).toBeNull();
    expect(unmatched).toEqual([]);
  });

  it('ENF-10 keeps existing client-side errors next to the server error', () => {
    const form = new FormGroup({ email: new FormControl('') });
    form.controls.email.setErrors({ required: true });

    applyServerErrors(
      form,
      new ApiError(400, 'validation_error', 'x', { email: ['Adresse déjà utilisée.'] }),
    );

    expect(form.controls.email.errors).toEqual({
      required: true,
      [SERVER_ERROR_KEY]: 'Adresse déjà utilisée.',
    });
  });

  it('ENF-10 returns nothing when the error has no fields', () => {
    const form = new FormGroup({ email: new FormControl('') });

    expect(applyServerErrors(form, new ApiError(500, 'server_error', 'x'))).toEqual([]);
    expect(form.controls.email.errors).toBeNull();
  });
});
