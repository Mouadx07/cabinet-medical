import { convertToParamMap } from '@angular/router';

import {
  ControlPanelConfig,
  parseControlPanelState,
  parseFavorites,
  toQueryParams,
  withExclusiveFilters,
} from './control-panel.state';

const CONFIG: ControlPanelConfig = {
  filters: [
    { id: 'active', label: 'Actif', group: 'Statut' },
    { id: 'archived', label: 'Archivé', group: 'Statut' },
  ],
  groupBys: [{ id: 'coverage', label: 'Couverture' }],
  views: ['list', 'kanban'],
};

describe('control panel state', () => {
  it('test_ef11_exclusive_group_keeps_last_filter_from_url', () => {
    const config: ControlPanelConfig = {
      ...CONFIG,
      filters: [
        { id: 'MEDECIN', label: 'Médecin', group: 'Rôle', exclusive: true },
        { id: 'ADMIN', label: 'Administrateur', group: 'Rôle', exclusive: true },
        { id: 'active', label: 'Actif', group: 'Statut' },
        { id: 'archived', label: 'Archivé', group: 'Statut' },
      ],
    };

    const state = parseControlPanelState(
      convertToParamMap({ filter: ['MEDECIN', 'active', 'ADMIN', 'archived'] }),
      config,
    );

    expect(state.filters).toEqual(['active', 'ADMIN', 'archived']);
    expect(withExclusiveFilters(['ADMIN', 'MEDECIN'], config.filters)).toEqual(['MEDECIN']);
    expect(withExclusiveFilters(['active', 'archived'], config.filters)).toEqual([
      'active',
      'archived',
    ]);
  });

  it('test_ef11_single_search_keeps_last_term_from_url', () => {
    const params = convertToParamMap({ q: ['Amrani', ' Tazi '] });

    expect(parseControlPanelState(params, { ...CONFIG, singleSearch: true }).search).toEqual([
      'Tazi',
    ]);
    expect(parseControlPanelState(params, CONFIG).search).toEqual(['Amrani', 'Tazi']);
  });

  it('test_t15_parse_drops_unknown_ids_and_bad_page_view', () => {
    const state = parseControlPanelState(
      convertToParamMap({
        q: ['  Amrani ', 'amrani', '', 'x'.repeat(150)],
        filter: ['active', 'hacked', 'active'],
        groupby: ['coverage', 'unknown'],
        view: 'graph',
        page: '-3',
      }),
      CONFIG,
    );

    expect(state).toEqual({
      search: ['Amrani', 'x'.repeat(100)],
      filters: ['active'],
      groupBy: ['coverage'],
      view: 'list',
      page: 1,
    });
    expect(parseControlPanelState(convertToParamMap({ page: '2.5' }), CONFIG).page).toBe(1);
    expect(parseControlPanelState(convertToParamMap({ page: 'abc' }), CONFIG).page).toBe(1);
  });

  it('test_t15_query_params_roundtrip_omits_defaults', () => {
    const defaults = parseControlPanelState(convertToParamMap({}), CONFIG);
    expect(toQueryParams(defaults, CONFIG)).toEqual({
      q: null,
      filter: null,
      groupby: null,
      view: null,
      page: null,
    });

    const state = {
      search: ['Amrani'],
      filters: ['active', 'archived'],
      groupBy: ['coverage'],
      view: 'kanban' as const,
      page: 3,
    };
    const params = toQueryParams(state, CONFIG);
    expect(params).toEqual({
      q: ['Amrani'],
      filter: ['active', 'archived'],
      groupby: ['coverage'],
      view: 'kanban',
      page: '3',
    });
    expect(parseControlPanelState(convertToParamMap(params), CONFIG)).toEqual(state);
  });

  it('test_t15_corrupt_favorites_are_treated_as_empty', () => {
    expect(parseFavorites(null)).toEqual([]);
    expect(parseFavorites('{not json')).toEqual([]);
    expect(parseFavorites('{"name":"x"}')).toEqual([]);
    expect(
      parseFavorites(
        JSON.stringify([
          null,
          { name: '', filters: [], groupBy: [], view: 'list' },
          { name: 'Ok', filters: [1], groupBy: [], view: 'list' },
          { name: 'Actifs', filters: ['active'], groupBy: [], view: 'list' },
        ]),
      ),
    ).toEqual([{ name: 'Actifs', filters: ['active'], groupBy: [], view: 'list' }]);
  });
});
