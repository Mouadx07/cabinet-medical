import { TestBed } from '@angular/core/testing';
import { MessageService, ToastMessageOptions } from 'primeng/api';

import { NotificationService, UNDO_LIFE_MS, UNDO_TOAST_KEY } from './notification.service';

describe('NotificationService (§9.4, EF-28)', () => {
  let service: NotificationService;
  let add: ReturnType<typeof vi.spyOn>;
  let clear: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [MessageService] });
    service = TestBed.inject(NotificationService);
    const messages = TestBed.inject(MessageService);
    add = vi.spyOn(messages, 'add');
    clear = vi.spyOn(messages, 'clear');
  });

  it('test_ef28_undo_toast_lives_5_s_on_its_own_host_and_replaces_the_previous_one', () => {
    service.undoable('Rendez-vous déplacé.', () => undefined);

    expect(UNDO_LIFE_MS).toBe(5000);
    expect(clear).toHaveBeenCalledWith(UNDO_TOAST_KEY);
    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({
        key: UNDO_TOAST_KEY,
        severity: 'success',
        detail: 'Rendez-vous déplacé.',
        life: 5000,
      }),
    );
  });

  it('test_ef28_undo_runs_once_and_closes_the_toast', () => {
    const undo = vi.fn();
    service.undoable('Rendez-vous déplacé.', undo);
    const message = add.mock.calls[0][0] as ToastMessageOptions;

    service.runUndo(message);
    service.runUndo(message);

    expect(undo).toHaveBeenCalledOnce();
    expect(clear).toHaveBeenLastCalledWith(UNDO_TOAST_KEY);
  });
});
