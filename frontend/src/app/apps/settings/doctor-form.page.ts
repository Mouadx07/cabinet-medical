import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  untracked,
  viewChild,
} from '@angular/core';
import { FormBuilder, FormControl, ReactiveFormsModule, Validators } from '@angular/forms';

import { Api, settingsDoctorsPartialUpdate, settingsDoctorsRetrieve } from '../../core/api';
import { DoctorDetail } from '../../core/api/models/doctor-detail';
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
import { RecordBreadcrumb } from './record-breadcrumb';
import { DOCTORS_URL } from './settings.model';
import { recordState } from './settings-state';

type ImageField = 'signature' | 'stamp';

/**
 * Profile of one doctor (D-09, EF-62): INPE, signature and stamp, printed on the doctor's
 * documents. Managed by the Responsable; the profile is created on the first save, then
 * version-checked (RG-26).
 */
@Component({
  selector: 'mc-doctor-form-page',
  imports: [FormField, FormView, ImageUpload, ReactiveFormsModule, RecordBreadcrumb],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 flex-col gap-4 px-5 py-5' },
  template: `
    <mc-record-breadcrumb [listUrl]="listUrl" [listLabel]="menus.doctors" [current]="name()" />
    <mc-form-view
      [form]="form"
      [save]="save"
      [recordName]="name()"
      [saveLabel]="text.save"
      [pendingLabel]="common.saving"
      [savedMessage]="savedMessage"
      [loading]="state.loading()"
      [error]="state.loadError()"
      [errorTitle]="common.loadErrorOne"
      [compareFields]="compareFields"
      [fetchLatest]="fetchLatest"
      (saved)="onSaved($event)"
      (reload)="load()"
      (retry)="load()"
    >
      <div class="flex flex-col gap-1">
        <h1 class="font-display text-24 font-extrabold tracking-tight" data-testid="doctor-heading">
          {{ name() }}
        </h1>
        @if (state.record(); as doctor) {
          <p class="text-13 text-text-muted">
            {{ doctor.email }}
            @if (!doctor.is_active) {
              · <span data-testid="doctor-inactive">{{ text.inactive }}</span>
            }
          </p>
        }
        <p class="text-13 text-text-muted">{{ text.intro }}</p>
      </div>
      <div [class]="columnsClass">
        <mc-form-field
          fieldId="doctor-inpe"
          [label]="labels.inpe"
          [hint]="text.inpeHint"
          [error]="inpeError()"
        >
          <input
            id="doctor-inpe"
            type="text"
            autocomplete="off"
            [class]="inputClass"
            [formControl]="form.controls.inpe"
            [attr.aria-invalid]="!!inpeError()"
            [attr.aria-describedby]="describedBy('doctor-inpe', true, inpeError())"
          />
        </mc-form-field>
      </div>
      <div [class]="columnsClass">
        @for (field of imageFields; track field) {
          <mc-form-field
            [fieldId]="'doctor-' + field"
            [label]="labels[field]"
            [hint]="text.imageHint"
            [error]="imageError(field)"
          >
            <mc-image-upload
              [inputId]="'doctor-' + field"
              [control]="form.controls[field]"
              [current]="state.record()?.[field] ?? null"
              [alt]="field === 'signature' ? text.signatureAlt(name()) : text.stampAlt(name())"
              [invalid]="!!imageError(field)"
              [describedBy]="describedBy('doctor-' + field, true, imageError(field))"
            />
          </mc-form-field>
        }
      </div>
    </mc-form-view>
  `,
})
export class DoctorFormPage implements HasUnsavedChanges {
  /** Route parameter: the doctor's account id. */
  readonly id = input.required<string>();

  protected readonly text = fr.pages.settings.doctors;
  protected readonly common = fr.pages.settings;
  protected readonly menus = fr.pages.settings.menus;
  protected readonly labels = this.text.fields;
  protected readonly listUrl = DOCTORS_URL;
  protected readonly imageFields: readonly ImageField[] = ['signature', 'stamp'];
  protected readonly inputClass = INPUT_CLASS;
  protected readonly columnsClass = FORM_COLUMNS_CLASS;
  protected readonly describedBy = describedBy;
  protected readonly compareFields: CompareFields = { inpe: this.labels.inpe };

  private readonly api = inject(Api);
  private readonly view = viewChild.required(FormView);
  protected readonly state = recordState<DoctorDetail>();
  protected readonly name = computed(() => this.state.record()?.full_name ?? '');

  protected readonly form = inject(FormBuilder).nonNullable.group({
    inpe: ['', [Validators.required, Validators.maxLength(20)]],
    signature: new FormControl<ImageChange>(null, { validators: imageFileValidator }),
    stamp: new FormControl<ImageChange>(null, { validators: imageFileValidator }),
  });

  constructor() {
    effect(() => {
      this.id();
      untracked(() => void this.load());
    });
  }

  canLeave(): boolean | Promise<boolean> {
    return this.view().canLeave();
  }

  protected inpeError(): string | null {
    return controlError(this.form.controls.inpe);
  }

  protected imageError(field: ImageField): string | null {
    return controlError(this.form.controls[field]);
  }

  load(): Promise<void> {
    return this.state.load(
      () => this.api.invoke(settingsDoctorsRetrieve, { id: this.id() }, silentErrors()),
      (doctor) => this.reset(doctor),
    );
  }

  private reset(doctor: DoctorDetail): void {
    this.form.reset({ inpe: doctor.inpe, signature: null, stamp: null });
  }

  protected readonly save = (value: ReturnType<typeof this.form.getRawValue>) => {
    const version = this.state.record()?.version;
    return this.api.invoke(
      settingsDoctorsPartialUpdate,
      {
        id: this.id(),
        body: {
          inpe: value.inpe,
          ...(version ? { version } : {}),
          ...imageRequestFields('signature', value.signature),
          ...imageRequestFields('stamp', value.stamp),
        },
      },
      silentErrors(),
    );
  };

  protected readonly savedMessage = (result: unknown): string =>
    this.text.saved((result as DoctorDetail).full_name);

  protected readonly fetchLatest: FormLatest = () =>
    this.api
      .invoke(settingsDoctorsRetrieve, { id: this.id() }, silentErrors())
      .then((doctor) => ({ inpe: doctor.inpe }));

  protected onSaved(result: unknown): void {
    const doctor = result as DoctorDetail;
    this.state.record.set(doctor);
    this.reset(doctor);
  }
}
