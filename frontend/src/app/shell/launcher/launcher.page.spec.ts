import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';

import { Home, RoleEnum } from '../../core/api/models';
import { fr } from '../../i18n/fr';
import { settle } from '../../core/auth/testing/auth-fakes';
import { buttonByText, query } from '../../testing/dom';
import {
  HOME_URL,
  NO_CARDS,
  flushNotifications,
  shellProviders,
  signIn,
} from '../testing/shell-testing';
import { CommandPaletteService } from '../command-palette/command-palette.service';
import { LauncherPage, normalize } from './launcher.page';
import { SKELETON_DELAY_MS } from '../../ui/states/loading';
import { todayLabel } from './today-strip';

/** Each role's tiles, in launcher order (cahier §3.2 matrix, D-02, D-03). */
const EXPECTED_TILES: Record<RoleEnum, string[]> = {
  MEDECIN: [
    'patients',
    'agenda',
    'waiting-room',
    'consultations',
    'prescriptions',
    'billing',
    'dashboards',
  ],
  SECRETAIRE: ['patients', 'agenda', 'waiting-room', 'billing', 'dashboards'],
  RESPONSABLE: ['agenda', 'billing', 'dashboards', 'audit', 'settings'],
  ADMIN: ['dashboards', 'audit', 'users'],
};

const DOCTOR_CARDS: Home = {
  cards: [
    { key: 'appointments_today', app: 'agenda', value: '12', detail: 'Prochain : 10:20' },
    { key: 'waiting_room', app: 'waiting-room', value: null, detail: null },
    { key: 'drafts_to_finalize', app: 'consultations', value: '1', detail: null },
  ],
};

describe('LauncherPage', () => {
  let backend: HttpTestingController;
  let navigate: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [LauncherPage],
      providers: [provideRouter([]), ...shellProviders()],
    });
    backend = TestBed.inject(HttpTestingController);
    navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
    backend.verify();
  });

  async function render(
    role: RoleEnum | readonly RoleEnum[] = 'MEDECIN',
    home: Home | 'error' = NO_CARDS,
  ) {
    await signIn(role);
    const fixture = TestBed.createComponent(LauncherPage);
    fixture.detectChanges();
    TestBed.tick();
    const request = backend.expectOne(HOME_URL);
    if (home === 'error') {
      request.flush(
        { code: 'server_error', message: 'x', fields: {} },
        {
          status: 500,
          statusText: 'Erreur',
        },
      );
    } else {
      request.flush(home);
    }
    flushNotifications();
    await settle();
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    const search = query<HTMLInputElement>(page, '#launcher-search');
    const tiles = () => [...page.querySelectorAll<HTMLAnchorElement>('a[data-app]')];
    const tileIds = () => tiles().map((tile) => tile.dataset['app']);
    const type = async (value: string) => {
      search.value = value;
      search.dispatchEvent(new Event('input'));
      await fixture.whenStable();
    };
    const key = async (target: EventTarget, init: KeyboardEventInit) => {
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
      target.dispatchEvent(event);
      await fixture.whenStable();
      return event;
    };
    return { fixture, page, search, tiles, tileIds, type, key };
  }

  it.each(Object.entries(EXPECTED_TILES))(
    'test_enf01_%s_launcher_shows_exactly_its_apps',
    async (role, expected) => {
      const { tileIds } = await render(role as RoleEnum);

      expect(tileIds()).toEqual(expected);
    },
  );

  it('test_d69_a_combined_account_sees_the_union_of_its_roles_apps', async () => {
    const { tileIds } = await render(['MEDECIN', 'RESPONSABLE']);

    expect(tileIds()).toEqual([...EXPECTED_TILES.MEDECIN, 'audit', 'settings']);
  });

  it.each(Object.keys(EXPECTED_TILES))('test_d03_no_assistant_ia_tile_for_%s', async (role) => {
    const { page } = await render(role as RoleEnum);

    expect(page.textContent).not.toContain('Assistant');
  });

  it('test_d02_settings_tile_only_for_the_responsable', async () => {
    for (const [role, tiles] of Object.entries(EXPECTED_TILES)) {
      expect(tiles.includes('settings')).toBe(role === 'RESPONSABLE');
    }
    const { page } = await render('RESPONSABLE');

    expect(query(page, 'a[data-app="settings"]').getAttribute('href')).toBe('/apps/settings');
  });

  it('test_d42_tile_shows_label_and_tinted_icon', async () => {
    const { page } = await render('MEDECIN');
    const tile = query(page, 'a[data-app="consultations"]');

    expect(tile.textContent?.trim()).toBe('Consultations');
    expect(query(tile, '[data-testid="app-icon"]').dataset['tone']).toBe('coral');
  });

  it('test_t13_typing_filters_tiles', async () => {
    const { type, tileIds } = await render('MEDECIN');

    await type('fact');

    expect(tileIds()).toEqual(['billing']);
  });

  it('test_t13_filter_ignores_accents_and_case', async () => {
    const { type, tileIds } = await render('RESPONSABLE');

    await type('PARAMETRES');

    expect(tileIds()).toEqual(['settings']);
    expect(normalize('Salle d’attente')).toBe("salle d'attente");
  });

  it('test_t13_typing_outside_the_field_starts_filtering', async () => {
    const { page, search, tileIds, key } = await render('MEDECIN');

    const event = await key(document.body, { key: 'f' });

    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(search);
    expect(search.value).toBe('f');
    expect(tileIds()).toEqual(['billing']);
    expect(page.querySelector('[data-testid="no-match"]')).toBeNull();
  });

  it('test_ef69_ctrl_k_key_of_the_search_field_opens_the_command_palette', async () => {
    const { page } = await render('SECRETAIRE');
    const palette = TestBed.inject(CommandPaletteService);

    const shortcut = page.querySelector<HTMLButtonElement>('[data-testid="palette-shortcut"]');
    expect(shortcut?.getAttribute('aria-label')).toMatch(/^Ctrl K/);
    shortcut?.click();

    expect(palette.isOpen()).toBe(true);
  });

  it('test_t13_enter_opens_first_match', async () => {
    const { search, type, key } = await render('MEDECIN');
    await type('ord');

    await key(search, { key: 'Enter' });

    expect(navigate).toHaveBeenCalledWith('/apps/prescriptions');
  });

  it('test_t13_escape_clears_the_search', async () => {
    const { search, type, key, tileIds } = await render('ADMIN');
    await type('audit');
    expect(tileIds()).toEqual(['audit']);

    await key(search, { key: 'Escape' });

    expect(search.value).toBe('');
    expect(tileIds()).toEqual(EXPECTED_TILES.ADMIN);
  });

  it('test_t13_no_match_shows_empty_state_with_clear_action', async () => {
    const { page, type, tileIds, fixture } = await render('ADMIN');
    await type('ordonnances');

    const empty = query(page, '[data-testid="no-match"]');
    expect(tileIds()).toEqual([]);
    expect(empty.textContent).toContain(fr.pages.launcher.noMatch('ordonnances'));

    buttonByText(empty, fr.pages.launcher.clearSearch).click();
    await fixture.whenStable();

    expect(tileIds()).toEqual(EXPECTED_TILES.ADMIN);
  });

  it('test_t13_arrow_keys_move_focus_between_tiles', async () => {
    const { search, tiles, key } = await render('MEDECIN');

    await key(search, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(tiles()[0]);

    await key(tiles()[0], { key: 'ArrowRight' });
    expect(document.activeElement).toBe(tiles()[1]);

    await key(tiles()[1], { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(tiles()[0]);

    await key(tiles()[0], { key: 'End' });
    expect(document.activeElement).toBe(tiles()[6]);

    await key(tiles()[6], { key: 'ArrowRight' });
    expect(document.activeElement).toBe(tiles()[6]);

    await key(tiles()[6], { key: 'Home' });
    expect(document.activeElement).toBe(tiles()[0]);

    await key(tiles()[0], { key: 'ArrowUp' });
    expect(document.activeElement).toBe(search);
  });

  it('test_d42_greets_the_doctor_by_title_and_others_by_first_name', async () => {
    const doctor = await render('MEDECIN');
    expect(query(doctor.page, 'h1').textContent?.trim()).toBe('Bonjour, Dr Bennani');
    expect(query(doctor.page, '[data-testid="today-date"]').textContent).toBe(todayLabel());
  });

  it('test_d42_greets_the_secretary_by_first_name', async () => {
    const { page } = await render('SECRETAIRE');

    expect(query(page, 'h1').textContent?.trim()).toBe('Bonjour, Salma');
  });

  it('test_d42_date_is_shown_in_casablanca_time', () => {
    // 23:30 UTC on 1 July is already 2 July in Casablanca (UTC+1 in summer).
    expect(todayLabel(new Date('2026-07-01T23:30:00Z'))).toBe('Jeudi 2 juillet 2026');
  });

  it('test_d42_today_cards_show_endpoint_values_and_open_their_app', async () => {
    const { page } = await render('MEDECIN', DOCTOR_CARDS);
    const cards = [...page.querySelectorAll<HTMLAnchorElement>('a[data-card]')];

    expect(cards.map((card) => card.dataset['card'])).toEqual([
      'appointments_today',
      'waiting_room',
      'drafts_to_finalize',
    ]);
    expect(cards[0].textContent).toContain('Rendez-vous aujourd’hui');
    expect(cards[0].textContent).toContain('12');
    expect(cards[0].textContent).toContain('Prochain : 10:20');
    expect(cards[0].getAttribute('href')).toBe('/apps/agenda');
    expect(cards[1].getAttribute('href')).toBe('/apps/waiting-room');
  });

  it('test_d42_card_without_data_yet_shows_a_dash', async () => {
    const { page } = await render('MEDECIN', DOCTOR_CARDS);
    const card = query(page, 'a[data-card="waiting_room"]');

    expect(query(card, '[data-testid="card-value"]').textContent).toBe(fr.pages.launcher.noValue);
    expect(card.textContent).toContain(fr.pages.launcher.noValueDetail);
  });

  it('test_d42_today_cards_error_offers_retry', async () => {
    const { page, fixture } = await render('MEDECIN', 'error');
    const alert = query(page, '[role="alert"]');
    expect(alert.textContent).toContain(fr.pages.launcher.cardsError);

    buttonByText(alert, fr.pages.launcher.retry).click();
    backend.expectOne(HOME_URL).flush(DOCTOR_CARDS);
    await settle();
    await fixture.whenStable();

    expect(page.querySelector('[role="alert"]')).toBeNull();
    expect(page.querySelectorAll('a[data-card]')).toHaveLength(3);
  });

  it('test_t13_skeleton_appears_only_after_300_ms', async () => {
    await signIn('MEDECIN');
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(LauncherPage);
    fixture.detectChanges();
    TestBed.tick();
    const page = fixture.nativeElement as HTMLElement;
    const skeleton = () => query(page, '[data-testid="today-skeleton"]');

    expect(skeleton().classList).toContain('invisible');
    vi.advanceTimersByTime(SKELETON_DELAY_MS);
    fixture.detectChanges();
    expect(skeleton().classList).toContain('animate-pulse');
    expect(query(page, '[data-testid="today-loading"]').getAttribute('aria-busy')).toBe('true');

    vi.useRealTimers();
    backend.expectOne(HOME_URL).flush(NO_CARDS);
    flushNotifications();
    await settle();
    await fixture.whenStable();
    expect(page.querySelector('[data-testid="today-skeleton"]')).toBeNull();
  });
});
