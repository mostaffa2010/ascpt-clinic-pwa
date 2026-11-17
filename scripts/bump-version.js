#!/usr/bin/env node
// ========================================================
// ASCPT - Atomic Version & Service Worker Cache Synchronizer
// Keeps package.json, version.json, manifest.json, js/clinic-config.js,
// index.html (?v= & badge), and sw.js (CACHE_NAME) strictly in sync.
// Usage: npm run bump -- [newVersion] [optionalNotes]
// ========================================================

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function incrementPatch(ver) {
  const parts = String(ver || '1.1.11').trim().split('.').map(n => parseInt(n, 10) || 0);
  while (parts.length < 3) parts.push(0);
  parts[parts.length - 1] += 1;
  return parts.join('.');
}

const pkgPath = path.join(rootDir, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const currentVersion = pkg.version || '1.1.11';

const targetVersion = (process.argv[2] && /^\d+\.\d+\.\d+/.test(process.argv[2].trim()))
  ? process.argv[2].trim()
  : incrementPatch(currentVersion);

const releaseNotes = process.argv[3]
  ? process.argv[3].trim()
  : 'تحديث أمني وتحسينات في الأداء والتزامن اللحظي واستقرار النظام';

const buildTime = new Date().toISOString();

// 1. Update package.json
pkg.version = targetVersion;
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');

// 1b. Update package-lock.json root version
const lockPath = path.join(rootDir, 'package-lock.json');
if (fs.existsSync(lockPath)) {
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  lock.version = targetVersion;
  if (lock.packages && lock.packages['']) {
    lock.packages[''].version = targetVersion;
  }
  fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n', 'utf8');
}

// 2. Update version.json
const versionJsonPath = path.join(rootDir, 'version.json');
const versionPayload = {
  version: targetVersion,
  buildTime,
  notes: releaseNotes
};
fs.writeFileSync(versionJsonPath, JSON.stringify(versionPayload, null, 2) + '\n', 'utf8');

// 3. Update manifest.json
const manifestPath = path.join(rootDir, 'manifest.json');
if (fs.existsSync(manifestPath)) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.version = targetVersion;
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
}

// 4. Update js/clinic-config.js
const configPath = path.join(rootDir, 'js/clinic-config.js');
if (fs.existsSync(configPath)) {
  let configCode = fs.readFileSync(configPath, 'utf8');
  configCode = configCode.replace(/version:\s*'[^']+'/, `version: '${targetVersion}'`);
  fs.writeFileSync(configPath, configCode, 'utf8');
}

// 5. Update index.html (?v=... query strings and #admin-system-version-label)
const htmlPath = path.join(rootDir, 'index.html');
if (fs.existsSync(htmlPath)) {
  let html = fs.readFileSync(htmlPath, 'utf8');
  html = html.replace(/(\.(?:css|js)\?v=)[0-9]+\.[0-9]+\.[0-9]+/g, `$1${targetVersion}`);
  html = html.replace(
    /(id="admin-system-version-label"[^>]*>نظام ASCPT — الإصدار\s*)[0-9]+\.[0-9]+\.[0-9]+/,
    `$1${targetVersion}`
  );
  fs.writeFileSync(htmlPath, html, 'utf8');
}

// 6. Update sw.js (Version header & CACHE_NAME)
const swPath = path.join(rootDir, 'sw.js');
if (fs.existsSync(swPath)) {
  let swCode = fs.readFileSync(swPath, 'utf8');
  const cacheMatch = swCode.match(/const CACHE_NAME = 'ascpt-prod-v([0-9]+\.[0-9]+\.[0-9]+)';/);
  const nextCacheVer = targetVersion;
  swCode = swCode.replace(
    /\/\/ Version:\s*[^\n]+/,
    `// Version: ${targetVersion} (Cache: ascpt-prod-v${nextCacheVer})`
  );
  swCode = swCode.replace(
    /const CACHE_NAME = 'ascpt-prod-v[^']+';/,
    `const CACHE_NAME = 'ascpt-prod-v${nextCacheVer}';`
  );
  fs.writeFileSync(swPath, swCode, 'utf8');
}

process.stdout.write(`✓ Synchronized ASCPT version to v${targetVersion} across all 6 target files.\n`);
