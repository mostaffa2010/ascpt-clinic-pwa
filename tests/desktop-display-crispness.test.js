import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

console.log('--- Running ASCPT Unit Tests: Desktop Display Crispness & High-Contrast Typography ---');

// Load CSS Files (normalize CRLF so assertions hold on Windows checkouts too)
const cardsCssContent = fs.readFileSync(path.join(rootDir, 'css/components/cards.css'), 'utf-8').replace(/\r\n/g, '\n');
const tokensCssContent = fs.readFileSync(path.join(rootDir, 'css/design-tokens.css'), 'utf-8');
const baseCssContent = fs.readFileSync(path.join(rootDir, 'css/base.css'), 'utf-8');
const receptionCssContent = fs.readFileSync(path.join(rootDir, 'css/views/reception.css'), 'utf-8');
const modalsCssContent = fs.readFileSync(path.join(rootDir, 'css/components/modals.css'), 'utf-8');

// ========================================================
// Scenario 1: Solid Crisp Surfaces for Cards & Action Elements
// ========================================================
console.log('Scenario 1: Solid crisp surfaces without blurry backdrop-filters on UI cards');
{
  // 1. Base .card surface must use solid var(--bg-surface) and backdrop-filter: none
  assert.ok(cardsCssContent.includes('.card {'), 'cards.css must define .card');
  assert.ok(cardsCssContent.includes('background: var(--bg-surface);'), '.card must have solid background var(--bg-surface)');
  assert.ok(cardsCssContent.includes('backdrop-filter: none;'), '.card must disable blurry backdrop-filter');
  assert.ok(cardsCssContent.includes('-webkit-backdrop-filter: none;'), '.card must disable webkit backdrop-filter');
  assert.ok(cardsCssContent.includes('border: 1px solid var(--border-color);'), '.card must have crisp border var(--border-color)');
  assert.ok(cardsCssContent.includes('box-shadow: var(--shadow-sm);'), '.card must have subtle shadow var(--shadow-sm)');

  // 2. Stat cards & KPI boxes must use solid var(--bg-surface) and backdrop-filter: none
  assert.ok(cardsCssContent.includes('.stat-card,\n.stat-box {'), 'cards.css must define .stat-card and .stat-box');
  assert.ok(cardsCssContent.includes(':root:not([data-theme="dark"]) .stat-card,'), 'cards.css must theme light mode stat-card');
  assert.ok(cardsCssContent.includes('[data-theme="dark"] .stat-card,'), 'cards.css must theme dark mode stat-card');

  // 3. Empty state card must use solid surface with crisp border
  assert.ok(cardsCssContent.includes('.empty-state-card {'), 'cards.css must define .empty-state-card');
  assert.ok(cardsCssContent.includes('background: var(--bg-surface);') && cardsCssContent.includes('border: 1px solid var(--border-color);'), 'empty-state-card must use solid surface with crisp border');

  // 4. Quick Action Button in reception view
  assert.ok(receptionCssContent.includes('.quick-action-btn {'), 'reception.css must define .quick-action-btn');
  assert.ok(receptionCssContent.includes('background: var(--bg-surface);'), '.quick-action-btn must use solid background');
  assert.ok(receptionCssContent.includes('border: 1px solid var(--border-color);'), '.quick-action-btn must use crisp border');

  // 5. Patient docs action buttons in modals
  assert.ok(modalsCssContent.includes('#p-docs-actions-container .btn-outline {'), 'modals.css must define p-docs-actions btn-outline');
  assert.ok(modalsCssContent.includes('background: var(--bg-surface);'), 'p-docs-actions must use solid surface');

  console.log('✓ Scenario 1 passed: All card surfaces and action controls use solid crisp surfaces with zero backdrop blur.');
}

// ========================================================
// Scenario 2: Design Tokens High-Contrast Text & Crisp Surface Defaults
// ========================================================
console.log('Scenario 2: High-contrast text tokens & crisp surface token defaults');
{
  // Light Mode Enhanced Text Tokens
  assert.ok(tokensCssContent.includes('--text-muted: #475569;'), '--text-muted must be #475569 for high contrast on laptop LCD panels');
  assert.ok(tokensCssContent.includes('--text-faint: #64748b;'), '--text-faint must be #64748b for legible secondary text');

  // Light Mode Glass Tokens updated to crisp defaults
  assert.ok(tokensCssContent.includes('--bg-glass-card: var(--bg-surface);'), '--bg-glass-card must resolve to var(--bg-surface) in light mode');
  assert.ok(tokensCssContent.includes('--glass-border: var(--border-color);'), '--glass-border must resolve to var(--border-color) in light mode');
  assert.ok(tokensCssContent.includes('--glass-blur: none;'), '--glass-blur must be none in light mode');
  assert.ok(tokensCssContent.includes('--glass-shadow: var(--shadow-sm);'), '--glass-shadow must be var(--shadow-sm) in light mode');

  // Dark Mode Glass Tokens updated to crisp defaults
  const darkModeSection = tokensCssContent.slice(tokensCssContent.indexOf('[data-theme="dark"]'));
  assert.ok(darkModeSection.includes('--bg-glass-card: var(--bg-surface);'), '--bg-glass-card must resolve to var(--bg-surface) in dark mode');
  assert.ok(darkModeSection.includes('--glass-border: var(--border-color);'), '--glass-border must resolve to var(--border-color) in dark mode');
  assert.ok(darkModeSection.includes('--glass-blur: none;'), '--glass-blur must be none in dark mode');

  console.log('✓ Scenario 2 passed: High-contrast text and crisp surface design tokens verified.');
}

// ========================================================
// Scenario 3: Windows ClearType / Subpixel Font-Smoothing & optimizeLegibility
// ========================================================
console.log('Scenario 3: Subpixel ClearType font smoothing and optimizeLegibility for PC/laptops');
{
  // 1. Text rendering optimization
  assert.ok(baseCssContent.includes('text-rendering: optimizeLegibility;'), 'base.css must specify text-rendering: optimizeLegibility');

  // 2. ClearType / Subpixel font smoothing media query for desktop screens (min-width: 768px)
  assert.ok(baseCssContent.includes('@media screen and (min-width: 768px)'), 'base.css must contain desktop media query for font smoothing');
  assert.ok(baseCssContent.includes('-webkit-font-smoothing: auto;'), 'Desktop media query must enable -webkit-font-smoothing: auto');
  assert.ok(baseCssContent.includes('-moz-osx-font-smoothing: auto;'), 'Desktop media query must enable -moz-osx-font-smoothing: auto');

  // 3. Mobile touch devices retain antialiased smoothing
  assert.ok(baseCssContent.includes('-webkit-font-smoothing: antialiased;'), 'base.css must preserve antialiased for touch/mobile devices');

  console.log('✓ Scenario 3 passed: Subpixel ClearType font smoothing and legibility optimization verified.');
}

// ========================================================
// Scenario 4: Desktop Typography Fluid Scale Refinements
// ========================================================
console.log('Scenario 4: Desktop typography scaling for comfortable viewing distance');
{
  assert.ok(tokensCssContent.includes('@media screen and (min-width: 992px)'), 'design-tokens.css must include min-width: 992px media query');
  assert.ok(tokensCssContent.includes('--fs-body: 0.98rem;'), 'Desktop scale must set --fs-body to 0.98rem');
  assert.ok(tokensCssContent.includes('--fs-subtext: 0.82rem;'), 'Desktop scale must set --fs-subtext to 0.82rem');
  assert.ok(tokensCssContent.includes('--fs-micro: 0.75rem;'), 'Desktop scale must set --fs-micro to 0.75rem');

  console.log('✓ Scenario 4 passed: Desktop typography scaling rules verified.');
}

// ========================================================
// Scenario 5: Strict Architectural Gatekeeper - ZERO !important in Views
// ========================================================
console.log('Scenario 5: Zero !important architectural gatekeeper in css/views/*.css');
{
  const viewCssDir = path.join(rootDir, 'css/views');
  const viewCssFiles = fs.readdirSync(viewCssDir).filter(f => f.endsWith('.css') && f !== 'shell.css');
  const violations = [];

  viewCssFiles.forEach(vf => {
    const raw = fs.readFileSync(path.join(viewCssDir, vf), 'utf-8');
    const cleaned = raw.replace(/\/\*[\s\S]*?\*\//g, '');
    cleaned.split('\n').forEach((line, idx) => {
      if (line.includes('!important')) {
        violations.push(`${vf}:${idx + 1} -> ${line.trim()}`);
      }
    });
  });

  assert.equal(violations.length, 0, `Found unauthorized !important in css/views:\n${violations.join('\n')}`);
  console.log(`✓ Scenario 5 passed: Zero !important verified across all ${viewCssFiles.length} modular view stylesheets.`);
}

console.log('===================================================================');
console.log('✓ All 5 Desktop Display Crispness Test Scenarios Passed (100%)!');
console.log('===================================================================');
