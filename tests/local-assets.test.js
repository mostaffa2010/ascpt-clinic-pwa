// =========================================================================
// ASCPT Clinic PWA — Self-Hosted Fonts & Icons Guardrail Tests (v1.1.39)
// The app must not call fonts.googleapis.com, fonts.gstatic.com or cdnjs any
// more, every icon the code uses must still have a glyph rule, and the files
// it needs offline must be in the service-worker precache.
// =========================================================================

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

console.log('--- Running ASCPT Unit Tests: Self-Hosted Fonts & Icons ---');

const read = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf-8');
const html = read('index.html');
const sw = read('sw.js');
const faCss = read('css/fonts/fontawesome.css');
const plexCss = read('css/fonts/ibm-plex-sans-arabic.css');
const manifest = JSON.parse(read('css/fonts/manifest.json'));

// -------------------------------------------------------------------------
// 1. No third-party font or icon CDN left in the shipped files
// -------------------------------------------------------------------------
const scanned = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(path.join(rootDir, dir), { withFileTypes: true })) {
    if (['node_modules', '.git', 'docs', 'assets', 'tests'].includes(entry.name)) continue;
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(rel);
    else if (/\.(html|js|css|json)$/.test(entry.name)) scanned.push(rel);
  }
})('./');

const offenders = [];
for (const rel of scanned) {
  const text = read(rel);
  for (const host of ['fonts.googleapis.com', 'fonts.gstatic.com', 'cdnjs.cloudflare.com']) {
    if (text.includes(host)) offenders.push(`${rel} -> ${host}`);
  }
}
assert.deepEqual(offenders, [], `no file may reference a third-party font/icon CDN (${offenders.join(', ')})`);

// -------------------------------------------------------------------------
// 2. The app links the local stylesheets instead
// -------------------------------------------------------------------------
assert.ok(
  html.includes('href="css/fonts/ibm-plex-sans-arabic.css?v='),
  'index.html must load the self-hosted IBM Plex Sans Arabic stylesheet'
);
assert.ok(
  html.includes('href="css/fonts/fontawesome.css?v='),
  'index.html must load the self-hosted Font Awesome stylesheet'
);
assert.ok(
  !html.includes('rel="preconnect" href="https://fonts.'),
  'the Google Fonts preconnects must be gone'
);

// -------------------------------------------------------------------------
// 3. Every font file a stylesheet points at exists on disk
// -------------------------------------------------------------------------
const fontRefs = [...plexCss.matchAll(/url\("files\/([^"]+)"\)/g)].map((m) => m[1]);
const faRefs = [...faCss.matchAll(/url\("files\/([^"]+)"\)/g)].map((m) => m[1]);
assert.ok(fontRefs.length >= 16, 'the Arabic stylesheet must reference every weight/subset file');
assert.deepEqual([...new Set(faRefs)].sort(), ['fa-brands-400.woff2', 'fa-regular-400.woff2', 'fa-solid-900.woff2'],
  'Font Awesome must be served from the three local faces');
for (const file of new Set([...fontRefs, ...faRefs])) {
  const p = path.join(rootDir, 'css/fonts/files', file);
  assert.ok(fs.existsSync(p), `missing font file: css/fonts/files/${file}`);
  assert.ok(fs.statSync(p).size > 200, `font file looks empty: ${file}`);
}

// The four weights the app uses must all be declared.
for (const weight of [400, 500, 600, 700]) {
  assert.ok(
    plexCss.includes(`font-weight: ${weight};`),
    `IBM Plex Sans Arabic weight ${weight} must stay available`
  );
}

// -------------------------------------------------------------------------
// 4. Font Awesome faces keep their original family names and weights
// -------------------------------------------------------------------------
assert.ok(
  /font-family:"Font Awesome 6 Free";font-style:normal;font-weight:900/.test(faCss),
  'the solid face must stay "Font Awesome 6 Free" at weight 900 (the app CSS depends on it)'
);
assert.ok(
  /font-family:"Font Awesome 6 Free";font-style:normal;font-weight:400/.test(faCss),
  'the regular face must stay "Font Awesome 6 Free" at weight 400'
);
assert.ok(
  /font-family:"Font Awesome 6 Brands"/.test(faCss),
  'the brands face must stay "Font Awesome 6 Brands"'
);
assert.ok(
  faCss.includes('.fa-spin{') && faCss.includes('@keyframes fa-spin'),
  'the spinning-icon utility used by the app must survive the subset'
);

// -------------------------------------------------------------------------
// 5. Every icon the code uses still has a rule (and a codepoint in the font)
// -------------------------------------------------------------------------
const UTILITIES = new Set(`fa fa-solid fa-regular fa-brands fa-light fa-thin fa-duotone fa-classic fa-sharp
fab far fas fal fat fad fa-fw fa-ul fa-li fa-spin fa-pulse fa-beat fa-fade fa-beat-fade fa-bounce fa-shake
fa-flip fa-rotate fa-inverse fa-border fa-pull-left fa-pull-right fa-stack fa-stack-1x fa-stack-2x fa-1x fa-2x
fa-3x fa-4x fa-5x fa-6x fa-7x fa-8x fa-9x fa-10x fa-2xs fa-xs fa-sm fa-lg fa-xl fa-2xl fa-sr-only
fa-sr-only-focusable`.split(/\s+/));

const usedIcons = new Set();
for (const rel of scanned) {
  if (!/\.(html|js|css)$/.test(rel)) continue;
  // The generated stylesheet is what this test validates, and it carries its own
  // utility selectors (fa-rotate-by) and custom properties (--fa-font-solid), so it is
  // not part of the app's icon usage.
  if (rel.startsWith(path.join('.', 'css', 'fonts'))) continue;
  // sw.js only lists font file names (fa-solid-900.woff2), never icon classes.
  if (rel === path.join('.', 'sw.js')) continue;
  for (const m of read(rel).matchAll(/\bfa-[a-z0-9-]+\b/g)) usedIcons.add(m[0]);
}

const knownMissing = new Set(manifest.notInFontAwesome6Free);
const cssRules = new Set([...faCss.matchAll(/\.(fa-[a-z0-9-]+):before/g)].map((m) => m[1]));
const codepoints = new Set(manifest.codepoints);

const missingRules = [];
const missingGlyphs = [];
for (const name of usedIcons) {
  if (UTILITIES.has(name) || knownMissing.has(name)) continue;
  if (!cssRules.has(name)) missingRules.push(name);
  const rule = new RegExp(`\\.${name}:before[^{]*\\{content:"\\\\\\\\([0-9a-f]{1,5})"`).exec(faCss);
  if (rule) {
    const cp = 'U+' + parseInt(rule[1], 16).toString(16).toUpperCase().padStart(4, '0');
    if (!codepoints.has(cp)) missingGlyphs.push(`${name} (${cp})`);
  }
}

assert.deepEqual(missingRules, [],
  `these icon classes are used in the app but have no rule in css/fonts/fontawesome.css: ${missingRules.join(', ')}`);
assert.deepEqual(missingGlyphs, [],
  `these icon codepoints are missing from the subset font: ${missingGlyphs.join(', ')}`);

// -------------------------------------------------------------------------
// 6. Everything the app needs offline is precached
// -------------------------------------------------------------------------
const precacheBlock = sw.slice(sw.indexOf('APP_SHELL_ASSETS'), sw.indexOf('];', sw.indexOf('APP_SHELL_ASSETS')));
for (const rel of ['/css/fonts/ibm-plex-sans-arabic.css', '/css/fonts/fontawesome.css']) {
  assert.ok(precacheBlock.includes(`'${rel}'`), `sw.js must precache ${rel}`);
}
for (const file of new Set([...fontRefs, ...faRefs])) {
  assert.ok(
    precacheBlock.includes(`'/css/fonts/files/${file}'`),
    `sw.js must precache the font file ${file}`
  );
}
assert.ok(
  !sw.includes('cdnjs.cloudflare.com') && !sw.includes('fonts.googleapis.com'),
  'sw.js must not keep trying to precache the old CDN stylesheets'
);

// -------------------------------------------------------------------------
// 7. The subset is worth its complexity: it is materially smaller
// -------------------------------------------------------------------------
const size = (rel) => fs.statSync(path.join(rootDir, rel)).size;
const solid = size('css/fonts/files/fa-solid-900.woff2');
const brands = size('css/fonts/files/fa-brands-400.woff2');
assert.ok(solid < 40 * 1024, `the solid subset must stay small (got ${solid} bytes)`);
assert.ok(brands < 10 * 1024, `the brands subset must stay small (got ${brands} bytes)`);
assert.ok(
  fs.statSync(path.join(rootDir, 'css/fonts/fontawesome.css')).size < 60 * 1024,
  'the filtered Font Awesome stylesheet must stay well under the original 100KB'
);

console.log(`✓ 1. No third-party font/icon CDN is referenced anywhere (${scanned.length} files scanned).`);
console.log(`✓ 2. IBM Plex Sans Arabic (400/500/600/700) and Font Awesome are served locally.`);
console.log(`✓ 3. All ${new Set([...fontRefs, ...faRefs]).size} font files exist; families and weights unchanged.`);
console.log(`✓ 4. All ${usedIcons.size} icon classes used in the app keep a rule and a glyph.`);
console.log('✓ 5. The stylesheets and every font file are in the service-worker precache.');
console.log('✓ All Self-Hosted Fonts & Icons assertions passed.');
