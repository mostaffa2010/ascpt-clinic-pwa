import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(rootDir, f), 'utf-8');

console.log('--- Running ASCPT Unit Tests: Version & Service Worker Cache Sync ---');

const pkg = JSON.parse(read('package.json'));
const versionJson = JSON.parse(read('version.json'));
const manifest = JSON.parse(read('manifest.json'));
const config = read('js/clinic-config.js');
const sw = read('sw.js');
const html = read('index.html');

const configVersion = (config.match(/version:\s*'([^']+)'/) || [])[1];
const cacheName = (sw.match(/const CACHE_NAME = 'ascpt-prod-v([^']+)'/) || [])[1];

assert.ok(/^\d+\.\d+\.\d+$/.test(pkg.version), 'package.json version must be semver');
assert.strictEqual(versionJson.version, pkg.version, 'version.json must match package.json');
assert.strictEqual(manifest.version, pkg.version, 'manifest.json must match package.json');
assert.strictEqual(configVersion, pkg.version, 'js/clinic-config.js version must match package.json');
assert.strictEqual(cacheName, pkg.version, 'sw.js CACHE_NAME must match package.json');
console.log('✓ Version strings identical across package.json, version.json, manifest.json, clinic-config.js and sw.js CACHE_NAME.');

const staleLinks = [...html.matchAll(/\?v=(\d+\.\d+\.\d+)/g)].map(m => m[1]).filter(v => v !== pkg.version);
assert.strictEqual(staleLinks.length, 0, 'index.html ?v= strings must all equal ' + pkg.version + ' (found: ' + [...new Set(staleLinks)].join(', ') + ')');
console.log('✓ All index.html cache-busting ?v= strings match the current version.');

const sliceBetween = (startId, endId) => {
  const a = html.indexOf(`id="${startId}"`);
  const b = html.indexOf(`id="${endId}"`, a);
  assert.ok(a > -1 && b > a, `could not locate ${startId}..${endId} in index.html`);
  return html.slice(a, b);
};
assert.ok(!sliceBetween('view-admin', 'view-notifications').includes('admin-system-version-label'),
  'the version label must be removed from the admin panel');
assert.ok(sliceBetween('view-settings', 'view-clinic-settings').includes('admin-system-version-label'),
  'the version label must be rendered in app settings');
console.log('✓ Version label lives in app settings, not in the admin panel.');
