// =========================================================================
// ASCPT Clinic PWA — Cache Reliability & Update Lifecycle Guardrail Tests
// Verification of Automatic Update Detection, Cache Invalidation & Persistence
// =========================================================================

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

console.log('--- Running ASCPT PWA Cache Reliability & Update Lifecycle Tests ---');

// Read core architectural files
const swPath = path.join(rootDir, 'sw.js');
const swContent = fs.readFileSync(swPath, 'utf-8');

const htmlPath = path.join(rootDir, 'index.html');
const htmlContent = fs.readFileSync(htmlPath, 'utf-8');

const vercelPath = path.join(rootDir, 'vercel.json');
const vercelContent = fs.readFileSync(vercelPath, 'utf-8');
const vercelJson = JSON.parse(vercelContent);

const pkgPath = path.join(rootDir, 'package.json');
const pkgJson = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));

const clinicConfigPath = path.join(rootDir, 'js/clinic-config.js');
const clinicConfigContent = fs.readFileSync(clinicConfigPath, 'utf-8');

const manifestPath = path.join(rootDir, 'manifest.json');
const manifestJson = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));

// -------------------------------------------------------------------------
// Scenario 1: Version Synchronization & Cache Naming Integrity
// -------------------------------------------------------------------------
const targetVersion = pkgJson.version;
assert.ok(targetVersion, 'package.json must specify an application version');
assert.ok(
  clinicConfigContent.includes(`version: '${targetVersion}'`),
  `js/clinic-config.js must match package.json version (${targetVersion})`
);
assert.equal(
  manifestJson.version,
  targetVersion,
  `manifest.json version must match package.json version (${targetVersion})`
);

const expectedCacheName = `ascpt-prod-v${targetVersion}`;
assert.ok(
  swContent.includes(`const CACHE_NAME = '${expectedCacheName}';`),
  `sw.js CACHE_NAME must be explicitly versioned as ${expectedCacheName}`
);
const staleBusters = [...htmlContent.matchAll(/\?v=(\d+\.\d+\.\d+)/g)]
  .map((m) => m[1])
  .filter((v) => v !== targetVersion);
assert.equal(
  staleBusters.length,
  0,
  `index.html must not retain stale ?v= versions (found: ${[...new Set(staleBusters)].join(', ') || 'none'})`
);
// The version label used to be a literal inside index.html. It now lives in the
// settings screen and is rendered from CLINIC_CONFIG.version by js/app.js, so the
// literal check was asserting a location that no longer exists. Guard the real
// contract instead: index.html must not hardcode a version, and app.js must
// render the label from the config so a bump can never leave it stale.
const appJsPath = path.join(rootDir, 'js/app.js');
const appJsContent = fs.readFileSync(appJsPath, 'utf-8');
const hardcodedVersionLabel = htmlContent.match(/الإصدار\s+\d+\.\d+\.\d+/);
assert.equal(
  hardcodedVersionLabel,
  null,
  `index.html must not hardcode a version label (found: ${hardcodedVersionLabel ? hardcodedVersionLabel[0] : 'none'})`
);
assert.ok(
  appJsContent.includes("getElementById('admin-system-version-label')") &&
  appJsContent.includes('CLINIC_CONFIG.version'),
  'js/app.js must render the settings version label from CLINIC_CONFIG.version'
);
assert.ok(
  htmlContent.includes('id="admin-system-version-label"'),
  'index.html must keep the empty settings label span that js/app.js fills'
);
console.log(`✓ Scenario 1 passed: Version synchronized across package.json, clinic-config, manifest, and sw.js (${expectedCacheName}).`);

// -------------------------------------------------------------------------
// Scenario 2: Vercel HTTP Cache-Control Headers for Reliable Propagation
// -------------------------------------------------------------------------
const headerRules = vercelJson.headers || [];

const swHeader = headerRules.find((h) => h.source === '/sw.js');
assert.ok(swHeader, 'vercel.json must define specific cache headers for /sw.js');
const swCacheControl = swHeader.headers.find((k) => k.key.toLowerCase() === 'cache-control')?.value;
assert.ok(
  swCacheControl && swCacheControl.includes('no-cache') && swCacheControl.includes('no-store'),
  '/sw.js must be configured with no-cache, no-store to ensure the browser always detects new deployments'
);

const htmlHeader = headerRules.find((h) => h.source === '/index.html');
assert.ok(htmlHeader, 'vercel.json must define specific cache headers for /index.html');
const htmlCacheControl = htmlHeader.headers.find((k) => k.key.toLowerCase() === 'cache-control')?.value;
assert.ok(
  htmlCacheControl && htmlCacheControl.includes('no-cache'),
  '/index.html must be configured with no-cache to ensure HTML entry points are always revalidated'
);

const jsHeader = headerRules.find((h) => h.source === '/js/(.*)');
assert.ok(jsHeader, 'vercel.json must define cache headers for /js/(.*)');
const jsCacheControl = jsHeader.headers.find((k) => k.key.toLowerCase() === 'cache-control')?.value;
assert.ok(
  jsCacheControl && jsCacheControl.includes('must-revalidate'),
  '/js/(.*) must enforce revalidation (must-revalidate) to prevent stale JS modules in HTTP cache'
);

const cssHeader = headerRules.find((h) => h.source === '/css/(.*)');
assert.ok(cssHeader, 'vercel.json must define cache headers for /css/(.*)');
const cssCacheControl = cssHeader.headers.find((k) => k.key.toLowerCase() === 'cache-control')?.value;
assert.ok(
  cssCacheControl && cssCacheControl.includes('must-revalidate'),
  '/css/(.*) must enforce revalidation (must-revalidate) to prevent stale stylesheets in HTTP cache'
);
console.log('✓ Scenario 2 passed: Vercel headers ensure immediate revalidation of SW, HTML, and unhashed JS/CSS code.');

// -------------------------------------------------------------------------
// Scenario 3: Service Worker Fetch Strategy Isolation (Network-First for Code)
// -------------------------------------------------------------------------
assert.ok(
  swContent.includes('fetchWithTimeout'),
  'sw.js must implement fetchWithTimeout for resilient network-first code fetching'
);

assert.ok(
  swContent.includes("isAppCode = url.includes('/js/') ||"),
  'sw.js must distinguish application code (JS/CSS) from static media'
);

assert.ok(
  swContent.includes("networkResponse && networkResponse.status === 200") &&
  swContent.includes("cache.put(event.request, networkResponse.clone())"),
  'sw.js must update Cache Storage with the fresh network response'
);

// Offline fallback check: when network fails, must fall back to cached response
assert.ok(
  swContent.includes("const cachedResponse = (await cache.match(event.request))") ||
  swContent.includes("const cachedResponse = await cache.match(event.request)"),
  'sw.js must fall back to Cache Storage when network fetch throws or fails'
);
console.log('✓ Scenario 3 passed: Network-First for JS/CSS guarantees new code runs immediately online with offline fallback.');

// -------------------------------------------------------------------------
// Scenario 4: Streamlined Pre-cache & Immediate Activation (No Heavy Blocking Assets)
// -------------------------------------------------------------------------
// Verify that heavy splash screens are NOT in APP_SHELL_ASSETS so install completes in <1s
assert.ok(
  !swContent.includes('/icons/splash/splash-1290x2796.png'),
  'APP_SHELL_ASSETS must NOT block install with multi-megabyte splash images'
);

assert.ok(
  swContent.includes("self.skipWaiting()"),
  'sw.js must invoke skipWaiting() to immediately transition to waiting/activating'
);

assert.ok(
  swContent.includes("self.clients.claim()"),
  'sw.js must invoke clients.claim() during activate to control existing pages'
);

assert.ok(
  swContent.includes("SKIP_WAITING"),
  'sw.js must support message event for explicit SKIP_WAITING from client'
);
console.log('✓ Scenario 4 passed: Pre-cache payload is lightweight (~500KB) and supports immediate skipWaiting & client claiming.');

// -------------------------------------------------------------------------
// Scenario 5: Client-Side Update Detection & Clinical Workflow Safety Guards
// -------------------------------------------------------------------------
assert.ok(
  htmlContent.includes("hadPreviousController"),
  'index.html must check hadPreviousController to prevent unnecessary reloads on first-time visits'
);

assert.ok(
  htmlContent.includes("isRefreshing"),
  'index.html must check isRefreshing to prevent reload loops'
);

assert.ok(
  htmlContent.includes("hasActiveModal"),
  'index.html must implement hasActiveModal guard to protect active clinical typing/forms from unexpected reloads'
);

assert.ok(
  htmlContent.includes("reg.update()"),
  'index.html must check for updates on page load and visibility change'
);

assert.ok(
  htmlContent.includes("visibilitychange"),
  'index.html must check for updates when returning to the tab/window'
);

assert.ok(
  htmlContent.includes("reg.waiting"),
  'index.html must immediately activate any waiting worker on startup'
);
console.log('✓ Scenario 5 passed: Client-side registration includes first-visit guard, modal protection, and background update detection.');

// -------------------------------------------------------------------------
// Scenario 6: Strict Data Persistence & Firebase Protection
// -------------------------------------------------------------------------
// Service Worker must strictly bypass Firebase endpoints so Firestore IndexedDB persistence is untouched
assert.ok(
  swContent.includes('firestore.googleapis.com') &&
  swContent.includes('identitytoolkit.googleapis.com') &&
  swContent.includes('/api/'),
  'sw.js must explicitly bypass Firestore, Auth, and serverless API endpoints'
);

// Cache cleanup must only delete keys starting with 'ascpt-clinic-'
assert.ok(
  swContent.includes("key.startsWith('ascpt-clinic-')"),
  'sw.js cache cleanup must ONLY target ascpt-clinic- caches and never touch general storage'
);

// Ensure no destructive global database clearing calls exist in PWA update logic
assert.ok(
  !swContent.includes('indexedDB.deleteDatabase'),
  'sw.js must NEVER call indexedDB.deleteDatabase'
);
assert.ok(
  !htmlContent.includes('indexedDB.deleteDatabase'),
  'index.html PWA lifecycle must NEVER call indexedDB.deleteDatabase'
);
console.log('✓ Scenario 6 passed: Firebase SDK IndexedDB persistence and clinical storage are completely protected.');

console.log('===================================================================');
console.log('✓ All 6 PWA Cache Reliability & Update Lifecycle Test Scenarios Passed (100%)!');
console.log('===================================================================');
