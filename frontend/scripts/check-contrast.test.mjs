// ENF-18 / EF-72: tests of the token contrast check (node --test scripts/).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const script = join(import.meta.dirname, 'check-contrast.mjs');
const tokens = readFileSync(join(import.meta.dirname, '..', 'src', 'styles', 'tokens.css'), 'utf8');

function run(css) {
  const dir = mkdtempSync(join(tmpdir(), 'mc-contrast-'));
  try {
    const file = join(dir, 'tokens.css');
    writeFileSync(file, css);
    return spawnSync(process.execPath, [script, file], { encoding: 'utf8' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('ENF-18 every token text/background pair reaches 4.5:1 in light and dark', () => {
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8' });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /thèmes clair et sombre/);
});

test('ENF-18 a low-contrast text token fails the check', () => {
  const css = tokens.replace('--mc-color-text-muted: #5b6b76', '--mc-color-text-muted: #9aa8b2');

  const result = run(css);

  assert.equal(result.status, 1);
  assert.match(result.stderr, /\[clair\] --mc-color-text-muted \(#9aa8b2\) sur --mc-color-surface/);
});

test('ENF-18 a low-contrast dark tile ink fails the check', () => {
  const css = tokens.replace('--mc-tile-amber-ink: #fbbf24', '--mc-tile-amber-ink: #3a3010');

  const result = run(css);

  assert.equal(result.status, 1);
  assert.match(result.stderr, /\[sombre\] --mc-tile-amber-ink/);
});

test('EF-72 a colour token missing from the dark theme fails the check', () => {
  const css = tokens.replace('  --mc-color-info-tint: #1d2142;\n', '');

  const result = run(css);

  assert.equal(result.status, 1);
  assert.match(result.stderr, /--mc-color-info-tint absent du thème sombre/);
});

test('ENF-18 CRLF line endings are accepted', () => {
  const result = run(tokens.replace(/\r?\n/g, '\r\n'));

  assert.equal(result.status, 0, result.stderr);
});
