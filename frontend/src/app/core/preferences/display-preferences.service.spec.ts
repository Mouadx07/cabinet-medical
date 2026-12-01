import { TestBed } from '@angular/core/testing';

import { DISPLAY_PREFERENCE_KEYS, DisplayPreferencesService } from './display-preferences.service';

describe('DisplayPreferencesService', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.resetTestingModule();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('EF-72 stores and reads a display preference under its namespaced key', () => {
    const service = TestBed.inject(DisplayPreferencesService);

    service.set('theme', 'dark');

    expect(service.get('theme')).toBe('dark');
    expect(localStorage.getItem(DISPLAY_PREFERENCE_KEYS.theme)).toBe('dark');
  });

  it('EF-72 returns null for a preference never stored', () => {
    expect(TestBed.inject(DisplayPreferencesService).get('theme')).toBeNull();
  });

  it('EF-72 keeps working when browser storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    const service = TestBed.inject(DisplayPreferencesService);

    expect(() => service.set('theme', 'dark')).not.toThrow();
    expect(service.get('theme')).toBeNull();
  });
});
