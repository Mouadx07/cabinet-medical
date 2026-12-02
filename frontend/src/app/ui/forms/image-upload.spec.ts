import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl } from '@angular/forms';

import { fr } from '../../i18n/fr';
import { query } from '../../testing/dom';
import {
  IMAGE_MAX_BYTES,
  ImageChange,
  ImageUpload,
  imageFileValidator,
  imageRequestFields,
} from './image-upload';

const text = fr.imageUpload;
const SAVED = 'data:image/png;base64,iVBORw0KGgo=';

function file(type: string, size = 10): File {
  return new File([new Uint8Array(size)], 'image', { type });
}

describe('ImageUpload (EF-62)', () => {
  let fixture: ComponentFixture<ImageUpload>;
  let control: FormControl<ImageChange>;
  let root: HTMLElement;

  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:chosen');
    URL.revokeObjectURL = vi.fn();
    control = new FormControl<ImageChange>(null, { validators: imageFileValidator });
    fixture = TestBed.createComponent(ImageUpload);
    fixture.componentRef.setInput('inputId', 'logo');
    fixture.componentRef.setInput('control', control);
    fixture.componentRef.setInput('alt', 'Logo du cabinet');
    fixture.componentRef.setInput('current', SAVED);
    fixture.detectChanges();
    root = fixture.nativeElement as HTMLElement;
  });

  function choose(chosen: File | null): void {
    const input = query<HTMLInputElement>(root, '[data-testid="image-input"]');
    Object.defineProperty(input, 'files', { value: chosen ? [chosen] : [], configurable: true });
    input.dispatchEvent(new Event('change'));
    fixture.detectChanges();
  }

  it('EF-62 shows the saved image with its text alternative', () => {
    const image = query<HTMLImageElement>(root, 'img');
    expect(image.getAttribute('src')).toBe(SAVED);
    expect(image.alt).toBe('Logo du cabinet');
    expect(query(root, '#logo').getAttribute('accept')).toBe('image/png,image/jpeg');
  });

  it('the coding conventions §6 the file chooser speaks French, not the browser language', () => {
    expect(query(root, '[data-testid="image-choose"]').textContent?.trim()).toBe(text.choose);
    expect(query(root, '[data-testid="image-name"]').textContent?.trim()).toBe(text.noFile);
  });

  it('EF-62 previews a chosen file and marks the control dirty', () => {
    choose(file('image/png'));
    expect(query(root, '[data-testid="image-name"]').textContent?.trim()).toBe('image');
    expect(control.value).toBeInstanceOf(File);
    expect(control.dirty).toBe(true);
    expect(query<HTMLImageElement>(root, 'img').getAttribute('src')).toBe('blob:chosen');
  });

  it('EF-62 removes the saved image', () => {
    query<HTMLButtonElement>(root, '[data-testid="image-remove"]').click();
    fixture.detectChanges();
    expect(control.value).toBe('remove');
    expect(query(root, '[data-testid="image-empty"]').textContent).toContain(text.empty);
  });

  it('EF-62 a form reset shows the saved image again and frees the preview', () => {
    choose(file('image/jpeg'));
    control.reset(null);
    fixture.detectChanges();
    expect(query<HTMLImageElement>(root, 'img').getAttribute('src')).toBe(SAVED);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:chosen');
  });

  it('test_ef62_png_jpeg_only_and_size_limit', () => {
    const check = (value: ImageChange) => imageFileValidator(new FormControl(value));
    expect(check(null)).toBeNull();
    expect(check('remove')).toBeNull();
    expect(check(file('image/png'))).toBeNull();
    expect(check(file('image/jpeg'))).toBeNull();
    expect(check(file('image/svg+xml'))).toEqual({ imageType: text.invalidType });
    expect(check(file('image/png', IMAGE_MAX_BYTES + 1))).toEqual({ imageSize: text.tooLarge });
  });

  it('EF-62 request fields: new file, removal flag or nothing', () => {
    const chosen = file('image/png');
    expect(imageRequestFields('logo', chosen)).toEqual({ logo: chosen });
    expect(imageRequestFields('logo', 'remove')).toEqual({ remove_logo: true });
    expect(imageRequestFields('logo', null)).toEqual({});
  });
});
