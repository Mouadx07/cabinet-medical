import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { HasUnsavedChanges, unsavedChangesGuard } from './unsaved-changes.guard';

let answer: boolean | Promise<boolean> = true;

@Component({ template: 'fiche', changeDetection: ChangeDetectionStrategy.OnPush })
class FormPage implements HasUnsavedChanges {
  canLeave(): boolean | Promise<boolean> {
    return answer;
  }
}

@Component({ template: 'liste', changeDetection: ChangeDetectionStrategy.OnPush })
class ListPage {
  protected readonly name = 'liste';
}

describe('unsavedChangesGuard (cahier §9.4)', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'fiche', component: FormPage, canDeactivate: [unsavedChangesGuard] },
          { path: 'liste', component: ListPage },
        ]),
      ],
    });
  });

  it('test_s9_4_guard_blocks_navigation_when_the_user_stays', async () => {
    const harness = await RouterTestingHarness.create('/fiche');
    answer = Promise.resolve(false);
    await harness.navigateByUrl('/liste');
    expect(TestBed.inject(Router).url).toBe('/fiche');
  });

  it('test_s9_4_guard_leaves_at_once_when_nothing_is_unsaved', async () => {
    const harness = await RouterTestingHarness.create('/fiche');
    answer = true;
    await harness.navigateByUrl('/liste');
    expect(TestBed.inject(Router).url).toBe('/liste');
  });

  it('test_s9_4_guard_leaves_when_the_user_confirms', async () => {
    const harness = await RouterTestingHarness.create('/fiche');
    answer = Promise.resolve(true);
    await harness.navigateByUrl('/liste');
    expect(TestBed.inject(Router).url).toBe('/liste');
  });
});
