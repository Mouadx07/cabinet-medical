import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';

import { settle } from '../../core/auth/testing/auth-fakes';
import { query } from '../../testing/dom';
import { SmartCounter, SmartCounters } from './smart-counter';

@Component({ template: 'liste', changeDetection: ChangeDetectionStrategy.OnPush })
class ListPage {
  protected readonly name = 'liste';
}

@Component({
  imports: [SmartCounter, SmartCounters],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mc-smart-counters label="Activité du patient">
      <mc-smart-counter
        data-testid="appointments"
        [count]="3"
        label="Rendez-vous"
        link="/agenda"
        [queryParams]="{ patient: 'p-1' }"
      />
      <mc-smart-counter data-testid="due" amount="450.00" label="Solde dû" link="/billing" />
      <mc-smart-counter data-testid="settled" amount="0.00" label="Solde dû" link="/billing" />
    </mc-smart-counters>
  `,
})
class HostPage {
  protected readonly name = 'fiche';
}

describe('SmartCounter (cahier §9.3, D-42)', () => {
  function render(): HTMLElement {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'agenda', component: ListPage },
          { path: 'billing', component: ListPage },
        ]),
      ],
    });
    const fixture = TestBed.createComponent(HostPage);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('test_s9_3_smart_counter_opens_filtered_list', async () => {
    const el = render();
    const list = query(el, '[role="list"]');
    expect(list.getAttribute('aria-label')).toBe('Activité du patient');
    expect(list.querySelectorAll('[role="listitem"]')).toHaveLength(3);
    const link = query<HTMLAnchorElement>(el, '[data-testid="appointments"] a');
    expect(link.textContent).toContain('3');
    expect(link.textContent).toContain('Rendez-vous');
    expect(link.getAttribute('href')).toBe('/agenda?patient=p-1');
    link.click();
    await settle();
    expect(TestBed.inject(Router).url).toBe('/agenda?patient=p-1');
  });

  it('test_s9_3_money_due_in_danger_colour_when_positive', () => {
    const el = render();
    const due = query(el, '[data-testid="due"] [data-testid="smart-counter-value"]');
    expect(due.textContent?.trim()).toBe('450,00 MAD');
    expect(due.classList).toContain('text-danger');
    const settled = query(el, '[data-testid="settled"] [data-testid="smart-counter-value"]');
    expect(settled.classList).not.toContain('text-danger');
  });
});
