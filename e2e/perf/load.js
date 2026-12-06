// MediCAB load test (T-58, cahier §8.3, CA-11): `make perf` on the perf stack (`make perf-up`).
//
// Dataset: demo seed + perf seed (10 000 patients, 50 000 appointments, 30 000 consultations).
// Two scenarios run together for the same duration:
//   - `api`: 20 virtual users (the cahier's 20 concurrent users) on the API, as a secretary
//     and a doctor would use it, ~1 s of think time between requests. Each request is tagged
//     kind:read, kind:write or kind:pdf.
//   - `ui`: 2 browser users (k6 browser, Chromium) signed in as the secretary. They reload a
//     screen (first display, LCP) and go from screen to screen through the launcher, the
//     list rows and the home button (in-app navigation), while the API load runs.
// Each threshold is a cahier requirement: k6 exits non-zero when one is crossed.
//
// Sign-in: the login is limited to 10/min per IP (ENF-05). setup() signs in once per role and
// shares the access tokens (15 min, the run is shorter); each browser user signs in once.

import { browser } from 'k6/browser';
import { check, fail, sleep } from 'k6';
import exec from 'k6/execution';
import http from 'k6/http';
import { Counter, Trend } from 'k6/metrics';

// The app's own origin (the session refresh checks Origin); scripts/perf.sh maps localhost to
// the nginx container (NGINX_IP) for k6 and for its Chromium.
const BASE = 'https://localhost';
const PASSWORD = __ENV.DEMO_PASSWORD;
const DURATION = __ENV.DURATION || '3m';
// The browser users stop a little before the API load does (sign-in and last screen).
const UI_SECONDS = Number(__ENV.UI_SECONDS || 150);
const ACCOUNTS = {
  secretary: 'secretariat@medicab.test',
  doctor: 'dr.benali@medicab.test',
};
// Fragments of demo/perf last names: the search an assistant types (EF-11).
const SEARCHES = ['ala', 'ben', 'idr', 'tazi', 'el', 'fas', 'ouaz', 'cher'];

// ENF-14 (D-63): from the click to the new screen shown (its URL and its page; the data may
// still be loading behind a skeleton, §9.4). Also measured, without threshold: until the
// screen's data is shown (no request in flight, no skeleton, no aria-busy).
const shown = new Trend('screen_shown_ms', true);
const navigations = new Counter('navigations');
const navigation = new Trend('navigation_ms', true);

const READ_NAMES = [
  'patients list',
  'patients search',
  'global search',
  'patient',
  'agenda week',
  'waiting room',
  'invoices list',
  'home',
  'notifications',
  'medical record',
  'patient timeline',
  'consultations list',
  'consultation',
  'prescriptions list',
  'activity dashboard',
  'patient create',
  'patient update',
  'appointment create',
  'appointment cancel',
  'prescription pdf',
  'invoice pdf',
];
const SCREENS = ['patient', 'launcher', 'agenda', 'waiting-room', 'billing', 'patients'];

export const options = {
  insecureSkipTLSVerify: true, // the stack's certificate is local (mkcert / self-signed)
  hosts: __ENV.NGINX_IP ? { localhost: __ENV.NGINX_IP } : {},
  setupTimeout: '2m',
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'max', 'count'],
  scenarios: {
    api: { executor: 'constant-vus', exec: 'api', vus: 20, duration: DURATION },
    ui: {
      executor: 'per-vu-iterations',
      exec: 'ui',
      vus: 2,
      iterations: 1,
      maxDuration: DURATION,
      options: { browser: { type: 'chromium' } },
    },
  },
  thresholds: {
    'http_req_duration{kind:read}': ['p(95)<300'], // ENF-11: API read p95 ≤ 300 ms
    'http_req_duration{kind:write}': ['p(95)<500'], // ENF-12: API write p95 ≤ 500 ms
    browser_web_vital_lcp: ['p(95)<2500'], // ENF-13: first display (LCP) ≤ 2,5 s
    screen_shown_ms: ['p(95)<300'], // ENF-14 (D-63): screen to screen ≤ 300 ms
    navigations: ['count>=30'], // ENF-14: p95 over at least 30 navigations
    'http_req_duration{kind:pdf}': ['p(95)<2000'], // ENF-16: PDF generation ≤ 2 s
    'http_req_failed{scenario:api}': ['rate<0.01'],
    'checks{scenario:api}': ['rate>0.99'],
    // Per endpoint and per screen, for the report (docs/reports/performance.md): no limit.
    ...Object.fromEntries(
      [
        'navigation_ms',
        ...READ_NAMES.map((n) => `http_req_duration{name:${n}}`),
        ...SCREENS.flatMap((s) => [`navigation_ms{screen:${s}}`, `screen_shown_ms{screen:${s}}`]),
      ].map((metric) => [metric, ['max>=0']]),
    ),
  },
};

// --- setup: tokens and the ids the users pick from --------------------------------------------

function login(email) {
  const response = http.post(
    `${BASE}/api/auth/login`,
    JSON.stringify({ email, password: PASSWORD }),
    {
      headers: { 'Content-Type': 'application/json' },
      tags: { kind: 'auth' },
    },
  );
  if (response.status !== 200) fail(`connexion ${email} : HTTP ${response.status}`);
  return response.json('access');
}

function getJson(token, path) {
  const response = http.get(`${BASE}${path}`, { headers: auth(token), tags: { kind: 'setup' } });
  if (response.status !== 200) fail(`${path} : HTTP ${response.status}`);
  return response.json();
}

function rows(page) {
  return page.results || page;
}

function ids(page) {
  return rows(page).map((row) => row.id);
}

function isoDay(date) {
  return date.toISOString().slice(0, 10);
}

// Free 20-minute slots of a doctor, far in the future (no demo or perf appointment there).
function freeSlots(token, doctor, minutes) {
  const slots = [];
  for (let week = 0; week < 8; week += 1) {
    const start = new Date(Date.now() + (200 + week * 7) * 86400000);
    const end = new Date(start.getTime() + 7 * 86400000);
    const agenda = getJson(
      token,
      `/api/agenda/availability?doctor=${doctor}&start=${isoDay(start)}&end=${isoDay(end)}`,
    );
    for (const day of agenda.days) {
      const busy = day.busy.map((b) => [Date.parse(b.start), Date.parse(b.end)]);
      for (const open of day.open) {
        for (
          let t = Date.parse(open.start);
          t + minutes * 60000 <= Date.parse(open.end);
          t += minutes * 60000
        ) {
          const until = t + minutes * 60000;
          if (!busy.some(([from, to]) => from < until && t < to))
            slots.push(new Date(t).toISOString());
        }
      }
    }
  }
  return slots;
}

export function setup() {
  if (!PASSWORD) fail('DEMO_PASSWORD manquant (valeur du fichier .env).');
  const secretary = login(ACCOUNTS.secretary);
  const doctor = login(ACCOUNTS.doctor);
  const doctors = ids(getJson(secretary, '/api/agenda/doctors'));
  const type = rows(getJson(secretary, '/api/appointment-types')).find(
    (t) => t.label === 'Consultation',
  );
  const patients = [];
  for (let page = 1; page <= 25; page += 1)
    patients.push(...ids(getJson(secretary, `/api/patients?page=${page}`)));
  return {
    run: letters(Math.floor(Date.now() / 1000)),
    secretary,
    doctor,
    doctors,
    type: type.id,
    minutes: type.default_duration,
    slots: doctors.map((d) => freeSlots(secretary, d, type.default_duration)),
    patients,
    consultations: ids(getJson(doctor, '/api/consultations?status=finalized')),
    prescriptions: ids(getJson(doctor, '/api/prescriptions?status=validated')),
    invoices: ['paid', 'issued', 'partially_paid'].flatMap((s) =>
      ids(getJson(secretary, `/api/invoices?status=${s}`)),
    ),
  };
}

// --- api scenario ------------------------------------------------------------------------------

function auth(token) {
  return { Authorization: `Bearer ${token}` };
}

function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

function get(token, path, kind, name) {
  const response = http.get(`${BASE}${path}`, { headers: auth(token), tags: { kind, name } });
  check(response, { [`${name} 200`]: (r) => r.status === 200 });
  return response;
}

function send(method, token, path, body, name) {
  const response = http.request(method, `${BASE}${path}`, JSON.stringify(body), {
    headers: { ...auth(token), 'Content-Type': 'application/json' },
    tags: { kind: 'write', name },
  });
  const ok = check(response, { [`${name} 2xx`]: (r) => r.status >= 200 && r.status < 300 });
  if (!ok) console.warn(`${name} : HTTP ${response.status} ${String(response.body).slice(0, 300)}`);
  return response;
}

function weekRange(offsetDays) {
  const start = new Date(Date.now() + offsetDays * 86400000);
  const monday = new Date(start.getTime() - ((start.getUTCDay() + 6) % 7) * 86400000);
  const sunday = new Date(monday.getTime() + 7 * 86400000);
  return `start=${isoDay(monday)}&end=${isoDay(sunday)}`;
}

const READS = [
  // Secretary
  (d) =>
    get(
      d.secretary,
      `/api/patients?page=${1 + Math.floor(Math.random() * 400)}`,
      'read',
      'patients list',
    ),
  (d) => get(d.secretary, `/api/patients?search=${pick(SEARCHES)}`, 'read', 'patients search'),
  (d) => get(d.secretary, `/api/search?q=${pick(SEARCHES)}`, 'read', 'global search'),
  (d) => get(d.secretary, `/api/patients/${pick(d.patients)}`, 'read', 'patient'),
  (d) =>
    get(
      d.secretary,
      `/api/appointments/calendar?doctor=${pick(d.doctors)}&${weekRange(0)}`,
      'read',
      'agenda week',
    ),
  (d) => {
    const today = isoDay(new Date());
    return get(
      d.secretary,
      `/api/appointments?date_from=${today}&date_to=${today}`,
      'read',
      'waiting room',
    );
  },
  (d) => get(d.secretary, '/api/invoices', 'read', 'invoices list'),
  (d) => get(d.secretary, '/api/home', 'read', 'home'),
  (d) => get(d.secretary, '/api/notifications', 'read', 'notifications'),
  // Doctor
  (d) => get(d.doctor, `/api/patients/${pick(d.patients)}/record`, 'read', 'medical record'),
  (d) => get(d.doctor, `/api/patients/${pick(d.patients)}/timeline`, 'read', 'patient timeline'),
  (d) => get(d.doctor, '/api/consultations', 'read', 'consultations list'),
  (d) => get(d.doctor, `/api/consultations/${pick(d.consultations)}`, 'read', 'consultation'),
  (d) => get(d.doctor, '/api/prescriptions', 'read', 'prescriptions list'),
  (d) => get(d.doctor, '/api/dashboards/activity?period=month', 'read', 'activity dashboard'),
];

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';

function letters(n) {
  let text = '';
  do {
    text += LETTERS[n % 26];
    n = Math.floor(n / 26);
  } while (n > 0);
  return text;
}

function uniqueName(d) {
  // Letters only (a name), unique per run, user and iteration: no RG-05 duplicate warning,
  // even against the patients of the previous runs.
  return `Perf${d.run}${letters(exec.vu.idInTest * 100000 + exec.vu.iterationInScenario)}`;
}

function createAndEditPatient(d) {
  const created = send(
    'POST',
    d.secretary,
    '/api/patients',
    {
      last_name: uniqueName(d),
      first_name: 'Charge',
      sex: 'F',
      birth_date: '1990-05-17',
      phone: `06${String(10000000 + exec.vu.iterationInScenario).slice(-8)}`,
    },
    'patient create',
  );
  if (created.status !== 201) return;
  sleep(1);
  send(
    'PATCH',
    d.secretary,
    `/api/patients/${created.json('id')}`,
    {
      address: '12, rue de la Charge',
      version: created.json('version'),
    },
    'patient update',
  );
}

function bookAndCancel(d) {
  // One slot per (user, iteration): two users never book the same one (RG-08) and a user
  // books its own patients only (RG-11).
  const doctorIndex = exec.vu.idInTest % d.doctors.length;
  const slots = d.slots[doctorIndex];
  const slot =
    slots[(exec.vu.iterationInScenario * 20 + Math.floor(exec.vu.idInTest / 2)) % slots.length];
  const patient = d.patients[exec.vu.idInTest % d.patients.length];
  const booked = send(
    'POST',
    d.secretary,
    '/api/appointments',
    {
      patient,
      doctor: d.doctors[doctorIndex],
      type: d.type,
      start: slot,
      reason: 'Test de charge',
    },
    'appointment create',
  );
  if (booked.status !== 201) return;
  sleep(1);
  send(
    'POST',
    d.secretary,
    `/api/appointments/${booked.json('id')}/cancel`,
    {
      reason: 'Test de charge',
      version: booked.json('version'),
    },
    'appointment cancel',
  );
}

function pdf(d) {
  if (Math.random() < 0.5 && d.prescriptions.length) {
    return get(
      d.doctor,
      `/api/prescriptions/${pick(d.prescriptions)}/pdf`,
      'pdf',
      'prescription pdf',
    );
  }
  return get(d.secretary, `/api/invoices/${pick(d.invoices)}/pdf`, 'pdf', 'invoice pdf');
}

export function api(d) {
  const roll = Math.random();
  if (roll < 0.05) pdf(d);
  else if (roll < 0.1) createAndEditPatient(d);
  else if (roll < 0.15) bookAndCancel(d);
  else pick(READS)(d);
  sleep(0.5 + Math.random());
}

// --- ui scenario -------------------------------------------------------------------------------

// Counts the requests in flight (fetch and XHR), so a screen counts as shown once its data is,
// and keeps the time of the last click: navigations are timed in the page, from the user's
// click to the screen (k6's own round trips to the browser are not counted).
const PENDING = `
  window.__pending = 0;
  window.__clickAt = 0;
  document.addEventListener('click', () => { window.__clickAt = performance.now(); }, true);
  const fetch0 = window.fetch;
  window.fetch = (...args) => {
    window.__pending += 1;
    return fetch0(...args).finally(() => { window.__pending -= 1; });
  };
  const send0 = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    window.__pending += 1;
    this.addEventListener('loadend', () => { window.__pending -= 1; }, { once: true });
    return send0.apply(this, args);
  };
`;

// Runs in the page: k6 sends its source, so an arrow function (an expression) with no
// closure. `path`: a regular expression on the path.
// Once true, it keeps the time in `__readyAt` (k6's waitForFunction returns no value).
const isShown = (path, selector) =>
  new RegExp(path).test(location.pathname) &&
  window.__pending === 0 &&
  !document.querySelector('[aria-busy="true"], [data-testid^="skeleton"]') &&
  !!document.querySelector(selector) &&
  ((window.__readyAt = performance.now()), true);

// Polled every 25 ms in the page (`raf` polling does not fire in k6's headless Chromium): a
// measure is at most 25 ms late, never early.
async function waitShown(page, path, selector, timeout = 10000) {
  try {
    await page.waitForFunction(isShown, { polling: 25, timeout }, path, selector);
    return page.evaluate(() => window.__readyAt - window.__clickAt);
  } catch (error) {
    // Say which condition was missing: the path, a request in flight, a loading state, the
    // screen's own element.
    const state = await page.evaluate(
      (s) => ({
        path: location.pathname,
        pending: window.__pending,
        busy: [...document.querySelectorAll('[aria-busy="true"], [data-testid^="skeleton"]')].map(
          (e) => e.outerHTML.slice(0, 100),
        ),
        found: !!document.querySelector(s),
      }),
      selector,
    );
    throw new Error(
      `écran ${path} (${selector}) non affiché : ${JSON.stringify(state)} — ${error}`,
    );
  }
}

// The new screen is on screen: its path and its page component (its frame and headings; the
// data may still be loading behind a skeleton, cahier §9.4).
const isOpened = (path, host) =>
  new RegExp(path).test(location.pathname) &&
  !!document.querySelector(host) &&
  ((window.__openedAt = performance.now()), true);

// One navigation: `screen_shown_ms` until the screen's page is displayed, `navigation_ms` until
// it is displayed with its data (no request in flight, no skeleton, its own element present).
async function measure(page, label, click, path, host, ready) {
  await click();
  await page.waitForFunction(isOpened, { polling: 25, timeout: 10000 }, path, host);
  shown.add(await page.evaluate(() => window.__openedAt - window.__clickAt), { screen: label });
  navigation.add(await waitShown(page, path, ready), { screen: label });
  navigations.add(1);
}

async function signIn(page) {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.getByLabel('Adresse e-mail').fill(ACCOUNTS.secretary);
  await page.getByLabel('Mot de passe', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await waitShown(page, '^/$', 'a[data-app="patients"]', 15000);
}

const HOME = '[data-testid="home-button"]';
const ROW = '[data-testid="row-link"]';
// [app, its page component, what shows its data]
const APPS = [
  ['agenda', 'mc-agenda-page', '.fc'],
  ['waiting-room', 'mc-waiting-room-page', 'h1'],
  ['billing', 'mc-invoices-list-page', ROW],
  ['patients', 'mc-patients-list-page', ROW],
];

export async function ui() {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  await context.addInitScript(PENDING);
  const page = await context.newPage();
  const until = Date.now() + UI_SECONDS * 1000;
  try {
    await signIn(page);
    while (Date.now() < until) {
      // First display of a signed-in screen (ENF-13): a full load, the session from the cookie.
      await page.goto(`${BASE}/apps/patients`, { waitUntil: 'load' });
      await waitShown(page, '^/apps/patients$', ROW, 15000);
      // In-app navigation (ENF-14).
      await measure(
        page,
        'patient',
        () => page.locator(ROW).first().click(),
        '^/apps/patients/[0-9a-f-]{36}$',
        'mc-patient-form-page',
        'h1',
      );
      for (const [app, host, ready] of APPS) {
        await measure(
          page,
          'launcher',
          () => page.locator(HOME).click(),
          '^/$',
          'mc-launcher-page',
          `a[data-app="${app}"]`,
        );
        await measure(
          page,
          app,
          () => page.locator(`a[data-app="${app}"]`).click(),
          `^/apps/${app}$`,
          host,
          ready,
        );
        await page.waitForTimeout(1000);
      }
    }
  } finally {
    await page.close();
    await context.close();
  }
}

// The report keeps the options and the metrics only: `setup_data` holds the run's access
// tokens and record ids, which must never land in docs/reports.
export function handleSummary(data) {
  const report = { options: data.options, metrics: data.metrics };
  return {
    stdout: textSummary(data),
    [__ENV.SUMMARY || 'summary.json']: JSON.stringify(report, null, 2),
  };
}

function textSummary(data) {
  const lines = ['', 'MediCAB — seuils de performance (T-58)'];
  for (const [name, metric] of Object.entries(data.metrics)) {
    if (!metric.thresholds) continue;
    for (const [rule, result] of Object.entries(metric.thresholds)) {
      lines.push(
        `  ${result.ok ? 'OK ' : 'KO '} ${name} ${rule}  (p95 = ${fmt(metric.values['p(95)'])})`,
      );
    }
  }
  return `${lines.join('\n')}\n`;
}

function fmt(value) {
  return value === undefined ? '-' : `${value.toFixed(1)}`;
}
