// =========================================================================
// Shared release-version facts for the ASCPT Clinic PWA test suite.
// One implementation, used by every suite that must not ship a mixed version:
// version-sync.test.js (owner of the release identity) and
// pwa-cache-lifecycle.test.js (the cache namespace follows the release).
// =========================================================================

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Asserts every place the release version is written agrees with package.json,
 * that no stale cache-buster survives in index.html, and that the on-screen
 * version label is rendered from config instead of being hardcoded.
 *
 * @param {string} rootDir repository root
 * @returns {{version: string, cacheName: string}}
 */
export function assertVersionFacts(rootDir) {
  const read = (file) => fs.readFileSync(path.join(rootDir, file), 'utf-8');

  const pkg = JSON.parse(read('package.json'));
  const versionJson = JSON.parse(read('version.json'));
  const manifest = JSON.parse(read('manifest.json'));
  const config = read('js/clinic-config.js');
  const sw = read('sw.js');
  const html = read('index.html');
  const appJs = read('js/app.js');

  assert.ok(/^\d+\.\d+\.\d+$/.test(pkg.version), 'package.json version must be semver');
  const version = pkg.version;

  assert.equal(versionJson.version, version, `version.json must match package.json (${version})`);
  assert.equal(manifest.version, version, `manifest.json must match package.json (${version})`);

  const configVersion = (config.match(/version:\s*'([^']+)'/) || [])[1];
  assert.equal(configVersion, version, `js/clinic-config.js version must match package.json (${version})`);

  const cacheName = `ascpt-prod-v${version}`;
  assert.ok(
    sw.includes(`const CACHE_NAME = '${cacheName}';`),
    `sw.js CACHE_NAME must be exactly '${cacheName}' so a new release gets a new cache`
  );

  const staleBusters = [...new Set(
    [...html.matchAll(/\?v=(\d+\.\d+\.\d+)/g)].map((m) => m[1]).filter((v) => v !== version)
  )];
  assert.equal(
    staleBusters.length,
    0,
    `index.html must not retain stale ?v= cache-busters (found: ${staleBusters.join(', ') || 'none'})`
  );

  // The label used to be a literal inside index.html; it is now rendered from
  // CLINIC_CONFIG.version into the settings span, so a hardcoded copy must not
  // come back and go stale after a bump.
  const hardcodedLabel = html.match(/الإصدار\s+\d+\.\d+\.\d+/);
  assert.equal(
    hardcodedLabel,
    null,
    `index.html must not hardcode a version label (found: ${hardcodedLabel ? hardcodedLabel[0] : 'none'})`
  );
  assert.ok(
    appJs.includes("getElementById('admin-system-version-label')") && appJs.includes('CLINIC_CONFIG.version'),
    'js/app.js must render the settings version label from CLINIC_CONFIG.version'
  );
  assert.ok(
    html.includes('id="admin-system-version-label"'),
    'index.html must keep the empty settings label span that js/app.js fills'
  );

  // The label belongs to app settings, not to the admin panel.
  const sliceBetween = (startId, endId) => {
    const a = html.indexOf(`id="${startId}"`);
    const b = html.indexOf(`id="${endId}"`, a);
    assert.ok(a > -1 && b > a, `could not locate ${startId}..${endId} in index.html`);
    return html.slice(a, b);
  };
  assert.ok(
    !sliceBetween('view-admin', 'view-notifications').includes('admin-system-version-label'),
    'the version label must not be rendered in the admin panel'
  );
  assert.ok(
    sliceBetween('view-settings', 'view-clinic-settings').includes('admin-system-version-label'),
    'the version label must be rendered in app settings'
  );

  return { version, cacheName };
}
