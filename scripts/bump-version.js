/**
 * bump-version.js — Single source of truth for the app version.
 *
 * Usage:
 *   node scripts/bump-version.js 1.1.3   # set new version everywhere
 *   node scripts/bump-version.js          # re-sync all files to package.json version
 *
 * Propagates the version to: package.json, manifest.json,
 * js/clinic-config.js, sw.js (CACHE_NAME + header), index.html (?v= + label).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

const arg = process.argv[2];
if (arg && !/^\d+\.\d+\.\d+$/.test(arg)) {
  console.error('Version must be MAJOR.MINOR.PATCH, e.g. 1.1.3');
  process.exit(1);
}

const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const write = (f, c) => fs.writeFileSync(path.join(root, f), c);

const pkgPath = path.join(root, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const target = arg || pkg.version;
if (!/^\d+\.\d+\.\d+$/.test(target)) {
  console.error('Invalid target version: ' + target);
  process.exit(1);
}
const prev = pkg.version;
pkg.version = target;
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');

const manifestPath = path.join(root, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
manifest.version = target;
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

let cfg = read('js/clinic-config.js');
cfg = cfg.replace(/version: '\d+\.\d+\.\d+'/, `version: '${target}'`);
write('js/clinic-config.js', cfg);

let sw = read('sw.js');
sw = sw.replace(/\/\/ Version: \d+\.\d+\.\d+ \(Cache: ascpt-prod-v\d+\.\d+\.\d+\)/,
  `// Version: ${target} (Cache: ascpt-prod-v${target})`);
sw = sw.replace(/const CACHE_NAME = 'ascpt-prod-v\d+\.\d+\.\d+'/,
  `const CACHE_NAME = 'ascpt-prod-v${target}'`);
write('sw.js', sw);

let html = read('index.html');
html = html.replace(/\?v=\d+\.\d+\.\d+/g, `?v=${target}`);
html = html.replace(/الإصدار \d+\.\d+\.\d+/g, `الإصدار ${target}`);
write('index.html', html);

console.log(`Version ${prev} -> ${target} synced across package.json, manifest.json, clinic-config.js, sw.js, index.html`);
