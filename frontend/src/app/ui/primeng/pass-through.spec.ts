import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MessageService } from 'primeng/api';
import { providePrimeNG } from 'primeng/config';
import { ToastModule } from 'primeng/toast';

import { fr } from '../../i18n/fr';
import {
  MEDICAB_PASS_THROUGH,
  TOAST_PASS_THROUGH,
  toastIconClass,
  toastMessageClass,
} from './pass-through';

@Component({
  imports: [ToastModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<p-toast [pt]="pt" />`,
})
class ToastHost {
  protected readonly pt = TOAST_PASS_THROUGH;
}

describe('PrimeNG pass-through', () => {
  it.each([
    ['error', 'bg-danger-tint', 'text-danger'],
    ['success', 'bg-success-tint', 'text-success'],
    ['warn', 'bg-warning-tint', 'text-warning'],
    ['info', 'bg-info-tint', 'text-info'],
    [undefined, 'bg-info-tint', 'text-info'],
    ['contrast', 'bg-info-tint', 'text-info'],
  ])('ENF-27 a %s toast uses the %s token tint and %s ink (no hex)', (severity, box, icon) => {
    const classes = toastMessageClass({ severity, detail: 'x' });

    expect(classes).toContain(box);
    expect(toastIconClass({ severity })).toContain(icon);
    expect(classes).not.toMatch(/#[0-9a-f]{3,6}/i);
  });

  it('ENF-27 toasts have no left-border accent (D-42: no left-border cards)', () => {
    expect(toastMessageClass({ severity: 'error' })).not.toMatch(/border-l/);
  });

  it('ENF-27 the pass-through dresses a rendered toast with token classes and a French close label', async () => {
    await TestBed.configureTestingModule({
      imports: [ToastHost],
      providers: [providePrimeNG({ unstyled: true, pt: MEDICAB_PASS_THROUGH }), MessageService],
    }).compileComponents();
    const fixture = TestBed.createComponent(ToastHost);
    await fixture.whenStable();

    TestBed.inject(MessageService).add({ severity: 'error', summary: 'Erreur', detail: 'Échec' });
    fixture.detectChanges();
    await fixture.whenStable();

    const root = fixture.nativeElement as HTMLElement;
    const message = root.querySelector('[data-pc-section="message"]');
    expect(message?.className).toContain('bg-danger-tint');
    expect(root.querySelector('[data-pc-section="messageicon"]')?.getAttribute('class')).toContain(
      'text-danger',
    );
    expect(root.querySelector('[data-pc-section="closebutton"]')?.getAttribute('aria-label')).toBe(
      fr.actions.close,
    );
    expect(root.textContent).toContain('Échec');
  });
});
