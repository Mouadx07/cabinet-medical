import { AUTOSAVE_INTERVAL_MS, Autosave, changedFields } from './autosave';

interface Value extends Record<string, unknown> {
  a: string;
  b: string;
}

interface Call {
  changes: Partial<Value>;
  keepalive: boolean;
  resolve: () => void;
  reject: (error: unknown) => void;
}

describe('Autosave (EF-36, RG-26)', () => {
  let current: Value;
  let calls: Call[];
  let autosave: Autosave<Value>;
  let onError: (error: unknown) => 'stop' | 'retry';

  function make(): Autosave<Value> {
    return new Autosave<Value>(
      {
        current: () => current,
        changes: (value, saved) =>
          Object.fromEntries(changedFields(value, saved).map((field) => [field, value[field]])),
        send: (changes, keepalive) =>
          new Promise<void>((resolve, reject) =>
            calls.push({ changes, keepalive, resolve, reject }),
          ),
        onError: (error) => onError(error),
      },
      { a: '', b: '' },
    );
  }

  async function flushMicrotasks(): Promise<void> {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  }

  beforeEach(() => {
    vi.useFakeTimers();
    current = { a: '', b: '' };
    calls = [];
    onError = () => 'retry';
    autosave = make();
  });

  afterEach(() => {
    autosave.stop();
    vi.useRealTimers();
  });

  it('test_ef36_saves_every_10_s_only_when_something_changed', async () => {
    autosave.start();
    vi.advanceTimersByTime(AUTOSAVE_INTERVAL_MS);
    expect(calls).toHaveLength(0);

    current = { a: 'notes', b: '' };
    autosave.changed();
    expect(autosave.dirty()).toBe(true);
    vi.advanceTimersByTime(AUTOSAVE_INTERVAL_MS - 1);
    expect(calls).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(calls).toHaveLength(1);
    expect(calls[0].changes).toEqual({ a: 'notes' });
    expect(autosave.status()).toBe('saving');

    calls[0].resolve();
    await flushMicrotasks();
    expect(autosave.status()).toBe('saved');
    expect(autosave.savedAt()).toMatch(/^\d{2}:\d{2}$/);
    expect(autosave.dirty()).toBe(false);
  });

  it('test_ef36_sends_one_request_at_a_time', async () => {
    current = { a: 'x', b: '' };
    const first = autosave.flush();
    current = { a: 'x', b: 'y' };
    const second = autosave.flush();
    await flushMicrotasks();
    expect(calls).toHaveLength(1);
    calls[0].resolve();
    await first;
    await flushMicrotasks();
    expect(calls).toHaveLength(2);
    expect(calls[1].changes).toEqual({ b: 'y' });
    calls[1].resolve();
    expect(await second).toBe(true);
  });

  it('test_ef36_baseline_is_the_sent_value_an_edit_typed_during_the_save_stays_unsaved', async () => {
    current = { a: 'first', b: '' };
    const done = autosave.flush();
    current = { a: 'first and more', b: '' };
    calls[0].resolve();
    await done;
    expect(autosave.savedValue).toEqual({ a: 'first', b: '' });
    expect(autosave.dirty()).toBe(true);
    expect(autosave.hasUnsaved()).toBe(true);
  });

  it('test_ef36_flush_with_keepalive_is_passed_to_the_request', async () => {
    current = { a: 'x', b: '' };
    void autosave.flush({ keepalive: true });
    await flushMicrotasks();
    expect(calls[0].keepalive).toBe(true);
  });

  it('test_ef36_nothing_to_send_resolves_true_without_a_request', async () => {
    expect(await autosave.flush()).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('test_ef36_a_failed_save_is_retried_at_the_next_tick', async () => {
    autosave.start();
    current = { a: 'x', b: '' };
    autosave.changed();
    vi.advanceTimersByTime(AUTOSAVE_INTERVAL_MS);
    calls[0].reject(new Error('network'));
    await flushMicrotasks();
    expect(autosave.status()).toBe('error');
    expect(autosave.dirty()).toBe(true);
    vi.advanceTimersByTime(AUTOSAVE_INTERVAL_MS);
    expect(calls).toHaveLength(2);
  });

  it('test_rg26_a_stale_version_stops_the_autosave_until_the_record_is_reloaded', async () => {
    onError = () => 'stop';
    autosave.start();
    current = { a: 'x', b: '' };
    autosave.changed();
    vi.advanceTimersByTime(AUTOSAVE_INTERVAL_MS);
    calls[0].reject({ status: 409 });
    await flushMicrotasks();
    expect(autosave.status()).toBe('stopped');
    vi.advanceTimersByTime(AUTOSAVE_INTERVAL_MS * 3);
    expect(calls).toHaveLength(1);
    expect(await autosave.flush()).toBe(false);

    autosave.reset({ a: 'theirs', b: '' });
    expect(autosave.status()).toBe('idle');
    expect(autosave.savedValue).toEqual({ a: 'theirs', b: '' });
  });
});
