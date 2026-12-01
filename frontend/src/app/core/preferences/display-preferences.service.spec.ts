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

  it('test_t15_scoped_preference_key', () => {
    const service = TestBed.inject(DisplayPreferencesService);

    service.set('favorites', '[]', 'user-1.patients');
    service.set('favorites', '[1]', 'user/2 patients');

    expect(localStorage.getItem('mc.favorites.user-1.patients')).toBe('[]');
    expect(localStorage.getItem('mc.favorites.user_2_patients')).toBe('[1]');
    expect(service.get('favorites', 'user-1.patients')).toBe('[]');
    expect(service.get('favorites')).toBeNull();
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
