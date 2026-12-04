// `make check-task`: the spec files related to the changed frontend files, like `vitest --related`
// (which `ng test` does not expose). Builds the import graph of src/app (static imports, re-exports,
// lazy `import()` of the routes, templateUrl / styleUrl(s)) and prints every *.spec.ts that
// imports a changed file, directly or transitively, one path per line (relative to frontend/).
// Usage: node scripts/related-specs.mjs <changed file relative to frontend/> ...
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const APP = join(ROOT, 'src', 'app');

const toPosix = (p) => p.split('\\').join('/');
const rel = (abs) => toPosix(relative(ROOT, abs));

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) walk(abs, out);
    else if (name.endsWith('.ts')) out.push(abs);
  }
  return out;
}

// Module specifiers and component resources referenced by a TypeScript file.
const SPECIFIER =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\btemplateUrl\s*:\s*|\bstyleUrls?\s*:\s*\[?\s*)['"](\.{1,2}\/[^'"]+)['"]/g;

function resolveSpecifier(fromFile, specifier) {
  const base = resolve(dirname(fromFile), specifier);
  for (const candidate of [base, `${base}.ts`, join(base, 'index.ts')]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

// importedBy: file -> files that import (or use as template/style) that file.
const importedBy = new Map();
for (const file of walk(APP)) {
  const source = readFileSync(file, 'utf8');
  for (const match of source.matchAll(SPECIFIER)) {
    const target = resolveSpecifier(file, match[1]);
    if (!target) continue;
    if (!importedBy.has(target)) importedBy.set(target, new Set());
    importedBy.get(target).add(file);
  }
}

const seen = new Set();
const queue = process.argv.slice(2).map((p) => resolve(ROOT, p));
while (queue.length > 0) {
  const file = queue.pop();
  if (seen.has(file)) continue;
  seen.add(file);
  for (const importer of importedBy.get(file) ?? []) queue.push(importer);
}

const specs = [...seen]
  .filter((file) => file.endsWith('.spec.ts') && existsSync(file))
  .map(rel)
  .sort();
process.stdout.write(specs.length > 0 ? `${specs.join('\n')}\n` : '');
