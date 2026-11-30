// ENF-15: the initial Angular bundle must stay ≤ 500 KB gzip.
// "Initial" = every script, modulepreload and stylesheet referenced by the built index.html
// (lazy route chunks are excluded). Run after `ng build` (production).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const LIMIT_BYTES = 500 * 1024;
const browserDir = join(import.meta.dirname, '..', 'dist', 'medicab', 'browser');

let html;
try {
  html = readFileSync(join(browserDir, 'index.html'), 'utf8');
} catch {
  console.error(`index.html introuvable dans ${browserDir} : lancez d'abord "npm run build".`);
  process.exit(2);
}

const assetPattern = /<(?:script[^>]*\ssrc|link[^>]*\shref)="([^"]+\.(?:js|css))"/g;
const files = [...new Set([...html.matchAll(assetPattern)].map((match) => match[1]))].filter(
  (file) => !/^[a-z]+:\/\//i.test(file),
);

if (files.length === 0) {
  console.error('Aucun fichier initial trouvé dans index.html.');
  process.exit(2);
}

let total = 0;
for (const file of files) {
  const size = gzipSync(readFileSync(join(browserDir, file)), { level: 9 }).length;
  total += size;
  console.log(`${file.padEnd(32)} ${(size / 1024).toFixed(1).padStart(8)} KB gzip`);
}

const summary = `Bundle initial : ${(total / 1024).toFixed(1)} KB gzip (limite ${LIMIT_BYTES / 1024} KB, ENF-15)`;
if (total > LIMIT_BYTES) {
  console.error(`ÉCHEC — ${summary}`);
  process.exit(1);
}
console.log(`OK — ${summary}`);
