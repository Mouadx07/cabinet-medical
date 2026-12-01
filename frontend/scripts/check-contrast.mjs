// ENF-18 (WCAG 2.1 AA): every text/background pair of the design tokens must reach a
// contrast ratio ≥ 4.5:1, in the light AND the dark theme (docs/ui-identity.md §2, D-42).
// Also checks that both themes define the same colour tokens (EF-72: dark mode readable).
// Reads src/styles/tokens.css (or the file given as first argument); exits 1 on any failure.
// Run: npm run check:contrast.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const MIN_RATIO = 4.5;
const TONES = ['teal', 'coral', 'indigo', 'amber', 'green', 'slate'];
const STATUSES = ['success', 'warning', 'danger', 'info'];

/**
 * Text (foreground) / background pairs actually used by the UI. `accent` is decorative
 * only and never text (ui-identity §1), so it only appears as a background (badge).
 */
const PAIRS = [
  // Main and secondary text on every neutral and tinted background.
  ...['bg', 'surface', 'surface-muted', 'primary-tint', 'accent-tint'].flatMap((bg) => [
    ['text', bg],
    ['text-muted', bg],
  ]),
  ...STATUSES.map((status) => ['text', `${status}-tint`]),
  // Links, active menu, progress.
  ...['bg', 'surface', 'surface-muted', 'primary-tint'].map((bg) => ['primary', bg]),
  ['primary-hover', 'surface'],
  ['primary-hover', 'bg'],
  // Text on filled buttons and badges.
  ['on-primary', 'primary'],
  ['on-primary', 'primary-hover'],
  ['on-accent', 'accent'],
  ...STATUSES.map((status) => ['on-status', status]),
  // Status ink on its tint (chips, toasts) and on cards / page (inline messages).
  ...STATUSES.flatMap((status) => [
    [status, `${status}-tint`],
    [status, 'surface'],
    [status, 'bg'],
  ]),
].map(([fg, bg]) => [`--mc-color-${fg}`, `--mc-color-${bg}`]);

// App tiles: ink on tint (launcher tiles, small app icons, coloured counters).
for (const tone of TONES) {
  PAIRS.push([`--mc-tile-${tone}-ink`, `--mc-tile-${tone}-tint`]);
}

/** WCAG 2.1 relative luminance of a #rrggbb colour. */
export function luminance(hex) {
  const value = hex.replace('#', '');
  const full = value.length === 3 ? [...value].map((c) => c + c).join('') : value;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
  const linear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** WCAG 2.1 contrast ratio between two #rrggbb colours (1 → 21). */
export function contrastRatio(foreground, background) {
  const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

/** The `--name: #hex` declarations of the first rule whose selector matches. */
function readBlock(css, selectorStart) {
  const start = css.indexOf(selectorStart);
  if (start < 0) throw new Error(`Bloc « ${selectorStart} » introuvable dans tokens.css.`);
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  const tokens = new Map();
  for (const match of css
    .slice(open + 1, close)
    .matchAll(/(--[a-z0-9-]+)\s*:\s*(#[0-9a-f]{3,6})\b/gi)) {
    tokens.set(match[1], match[2].toLowerCase());
  }
  return tokens;
}

// Sanity check of the formula against WCAG reference values.
const reference = contrastRatio('#000000', '#ffffff');
if (Math.abs(reference - 21) > 0.01 || contrastRatio('#777777', '#777777') !== 1) {
  console.error('Formule de contraste incorrecte.');
  process.exit(2);
}

const tokensFile =
  process.argv[2] ?? join(import.meta.dirname, '..', 'src', 'styles', 'tokens.css');
const css = readFileSync(tokensFile, 'utf8').replace(/\r\n/g, '\n');
const themes = {
  clair: readBlock(css, ":root,\n[data-theme='light']"),
  sombre: readBlock(css, ":root[data-theme='dark']"),
};

const failures = [];

// Same colour tokens in both themes.
const [lightNames, darkNames] = Object.values(themes).map((tokens) => new Set(tokens.keys()));
for (const name of lightNames)
  if (!darkNames.has(name)) failures.push(`${name} absent du thème sombre`);
for (const name of darkNames)
  if (!lightNames.has(name)) failures.push(`${name} absent du thème clair`);

let checked = 0;
for (const [theme, tokens] of Object.entries(themes)) {
  for (const [fg, bg] of PAIRS) {
    const foreground = tokens.get(fg);
    const background = tokens.get(bg);
    if (!foreground || !background) {
      failures.push(`[${theme}] ${fg} sur ${bg} : jeton manquant`);
      continue;
    }
    const ratio = contrastRatio(foreground, background);
    checked += 1;
    if (ratio < MIN_RATIO) {
      failures.push(
        `[${theme}] ${fg} (${foreground}) sur ${bg} (${background}) : ${ratio.toFixed(2)}:1 < ${MIN_RATIO}:1`,
      );
    }
  }
}

if (failures.length > 0) {
  console.error(`ENF-18 contraste : ${failures.length} échec(s)\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
console.log(
  `ENF-18 contraste : ${checked} couples texte/fond ≥ ${MIN_RATIO}:1 (thèmes clair et sombre), ` +
    `${lightNames.size} jetons de couleur identiques dans les deux thèmes.`,
);
