import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertVersionFacts } from './helpers/version-facts.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

console.log('--- Running ASCPT Unit Tests: Version & Service Worker Cache Sync ---');

// The release-version facts live in tests/helpers/version-facts.js so the same
// assertions are implemented once and shared with pwa-cache-lifecycle.test.js.
const { version, cacheName } = assertVersionFacts(rootDir);

console.log(`\u2713 Version strings identical across package.json, version.json, manifest.json, clinic-config.js and sw.js CACHE_NAME (${cacheName}).`);
console.log(`\u2713 All index.html cache-busting ?v= strings match the current version (${version}).`);
console.log('\u2713 Version label lives in app settings, not in the admin panel, and is rendered from CLINIC_CONFIG.version.');
console.log('\u2713 All Version & Service Worker Cache Sync assertions passed.');
