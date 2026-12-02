import { ChangeDetectionStrategy, Component, inject, viewChild } from '@angular/core';
import { FormBuilder, FormControl, ReactiveFormsModule, Validators } from '@angular/forms';

import { Api, settingsClinicPartialUpdate, settingsClinicRetrieve } from '../../core/api';
import { ClinicSettings } from '../../core/api/models/clinic-settings';
import { silentErrors } from '../../core/http/http-context';
import { fr } from '../../i18n/fr';
import { FormField, INPUT_CLASS, controlError, describedBy } from '../../ui/forms/form-field';
import {
  ImageChange,
  ImageUpload,
  imageFileValidator,
  imageRequestFields,
} from '../../ui/forms/image-upload';
import { FORM_COLUMNS_CLASS, FormLatest, FormView } from '../../ui/form-view/form-view';
import { CompareFields } from '../../ui/form-view/form-view.model';
import { HasUnsavedChanges } from '../../ui/form-view/unsaved-changes.guard';
import { phoneValidator } from '../patients/patients.model';
import { recordState } from './settings-state';

type TextField = 'name' | 'address' | 'phone' | 'document_mentions';

/**
 * Header of the clinic's documents (EF-62, §11 « Paramètres du cabinet », one row): name,
 * address, phone, mentions and logo. Responsable only. Saved in one multipart request,
 * version-checked (RG-26).
 */
@Component({
  selector: 'mc-clinic-page',
  imports: [FormField, FormView, ImageUpload, ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 flex-col gap-4 px-5 py-5' },
  template: `
    <mc-form-view
      [form]="form"
      [save]="save"
      [recordName]="text.recordName"
      [saveLabel]="text.save"
      [pendingLabel]="common.saving"
      [savedMessage]="text.saved"
      [loading]="state.loading()"
      [error]="state.loadError()"
      [errorTitle]="text.loadError"
      [compareFields]="compareFields"
      [fetchLatest]="fetchLatest"
      (saved)="onSaved($event)"
      (reload)="load()"
      (retry)="load()"
    >
      <div class="flex flex-col gap-1">
        <h1 class="font-display text-24 font-extrabold tracking-tight">{{ text.title }}</h1>
        <p class="text-13 text-text-muted">{{ text.intro }}</p>
      </div>
      <div [class]="columnsClass">
        <mc-form-field fieldId="clinic-name" [label]="labels.name" [error]="error('name')">
          <input
            id="clinic-name"
            type="text"
            autocomplete="organization"
            [class]="inputClass"
            [formControl]="form.controls.name"
            [attr.aria-invalid]="!!error('name')"
            [attr.aria-describedby]="describedBy('clinic-name', false, error('name'))"
          />
        </mc-form-field>
        <mc-form-field
          fieldId="clinic-phone"
          [label]="labels.phone"
          [hint]="text.phoneHint"
          [error]="error('phone')"
        >
          <input
            id="clinic-phone"
            type="tel"
            autocomplete="tel"
            [class]="inputClass"
            [formControl]="form.controls.phone"
            [attr.aria-invalid]="!!error('phone')"
            [attr.aria-describedby]="describedBy('clinic-phone', true, error('phone'))"
          />
        </mc-form-field>
        <mc-form-field
          class="md:col-span-2"
          fieldId="clinic-address"
          [label]="labels.address"
          [error]="error('address')"
        >
          <input
            id="clinic-address"
            type="text"
            autocomplete="street-address"
            [class]="inputClass"
            [formControl]="form.controls.address"
            [attr.aria-invalid]="!!error('address')"
            [attr.aria-describedby]="describedBy('clinic-address', false, error('address'))"
          />
        </mc-form-field>
        <mc-form-field
          class="md:col-span-2"
          fieldId="clinic-mentions"
          [label]="labels.document_mentions"
          [hint]="text.mentionsHint"
          [error]="error('document_mentions')"
        >
          <textarea
            id="clinic-mentions"
            rows="3"
            [class]="textareaClass"
            [formControl]="form.controls.document_mentions"
            [attr.aria-invalid]="!!error('document_mentions')"
            [attr.aria-describedby]="
              describedBy('clinic-mentions', true, error('document_mentions'))
            "
          ></textarea>
        </mc-form-field>
        <mc-form-field
          class="md:col-span-2"
          fieldId="clinic-logo"
          [label]="labels.logo"
          [hint]="text.logoHint"
          [error]="logoError()"
        >
          <mc-image-upload
            inputId="clinic-logo"
            [control]="form.controls.logo"
            [current]="state.record()?.logo ?? null"
            [alt]="text.logoAlt"
            [invalid]="!!logoError()"
            [describedBy]="describedBy('clinic-logo', true, logoError())"
          />
        </mc-form-field>
      </div>
    </mc-form-view>
  `,
})
export class ClinicPage implements HasUnsavedChanges {
  protected readonly text = fr.pages.settings.clinic;
  protected readonly common = fr.pages.settings;
  protected readonly labels = this.text.fields;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly textareaClass = INPUT_CLASS.replace('h-10', 'min-h-20 py-2');
  protected readonly columnsClass = FORM_COLUMNS_CLASS;
  protected readonly describedBy = describedBy;
  protected readonly compareFields: CompareFields = {
    name: this.labels.name,
    address: this.labels.address,
    phone: this.labels.phone,
    document_mentions: this.labels.document_mentions,
  };

  private readonly api = inject(Api);
  private readonly view = viewChild.required(FormView);
  protected readonly state = recordState<ClinicSettings>();

  protected readonly form = inject(FormBuilder).nonNullable.group({
    name: ['', [Validators.required, Validators.maxLength(150)]],
    address: ['', Validators.maxLength(255)],
    phone: ['', phoneValidator],
    document_mentions: ['', Validators.maxLength(1000)],
    logo: new FormControl<ImageChange>(null, { validators: imageFileValidator }),
  });

  constructor() {
    void this.load();
  }

  canLeave(): boolean | Promise<boolean> {
    return this.view().canLeave();
  }

  protected error(name: TextField): string | null {
    return controlError(this.form.controls[name]);
  }

  protected logoError(): string | null {
    return controlError(this.form.controls.logo);
  }

  load(): Promise<void> {
    return this.state.load(
      () => this.api.invoke(settingsClinicRetrieve, {}, silentErrors()),
      (clinic) => this.reset(clinic),
    );
  }

  private reset(clinic: ClinicSettings): void {
    this.form.reset({
      name: clinic.name,
      address: clinic.address,
      phone: clinic.phone,
      document_mentions: clinic.document_mentions,
      logo: null,
    });
  }

  protected readonly save = (value: ReturnType<typeof this.form.getRawValue>) => {
    const clinic = this.state.record();
    return this.api.invoke(
      settingsClinicPartialUpdate,
      {
        body: {
          name: value.name,
          address: value.address,
          phone: value.phone,
          document_mentions: value.document_mentions,
          version: clinic?.version ?? 1,
          ...imageRequestFields('logo', value.logo),
        },
      },
      silentErrors(),
    );
  };

  protected readonly fetchLatest: FormLatest = () =>
    this.api.invoke(settingsClinicRetrieve, {}, silentErrors()).then((clinic) => ({
      name: clinic.name,
      address: clinic.address,
      phone: clinic.phone,
      document_mentions: clinic.document_mentions,
    }));

  protected onSaved(result: unknown): void {
    const clinic = result as ClinicSettings;
    this.state.record.set(clinic);
    this.reset(clinic);
  }
}
