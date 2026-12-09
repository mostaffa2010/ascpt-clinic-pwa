#!/usr/bin/env node

/**
 * ASCPT Smart DOM Checker CLI Tool
 *
 * Fast, scoped validation of protected DOM coupling IDs for developers and AI agents.
 * Validates index.html against docs/DOM_COUPLING_MAP.md per module or system-wide.
 *
 * Usage:
 *   node tools/check-dom.js [module|view|--all]
 *   npm run check-dom [module|view|--all]
 *
 * Examples:
 *   node tools/check-dom.js reception
 *   node tools/check-dom.js patient-forms
 *   node tools/check-dom.js finance
 *   node tools/check-dom.js --all
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

// ANSI Colors for terminal output
const colors = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
  magenta: '\x1b[35m',
  bgRed: '\x1b[41m',
  bgGreen: '\x1b[42m',
};

const domMapPath = path.join(rootDir, 'docs/DOM_COUPLING_MAP.md');
const htmlPath = path.join(rootDir, 'index.html');

if (!fs.existsSync(domMapPath)) {
  console.error(`${colors.red}[ERROR] docs/DOM_COUPLING_MAP.md not found at ${domMapPath}${colors.reset}`);
  process.exit(1);
}

if (!fs.existsSync(htmlPath)) {
  console.error(`${colors.red}[ERROR] index.html not found at ${htmlPath}${colors.reset}`);
  process.exit(1);
}

const domMapContent = fs.readFileSync(domMapPath, 'utf-8');
const htmlContent = fs.readFileSync(htmlPath, 'utf-8');

// Parse modular sections from DOM_COUPLING_MAP.md
// Matches: #### `module.js` — Title (N معرّف محمي) ... ```text ... ```
const moduleRegex = /#### `([^`]+)` — ([^\n]+)\n> \*\*الوصف والمسؤولية:\*\* ([^\n]+)\n\n<details>[\s\S]*?```text([\s\S]*?)```/g;
const modules = new Map();

let match;
while ((match = moduleRegex.exec(domMapContent)) !== null) {
  const modFile = match[1].trim();
  const modTitle = match[2].trim();
  const modDesc = match[3].trim();
  const rawItems = match[4].trim().split('\n');

  const items = [];
  let currentCategory = 'DISPLAY';

  for (const line of rawItems) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (trimmed.includes('Containers & Modals')) {
      currentCategory = 'CONTAINERS';
      continue;
    } else if (trimmed.includes('Action Buttons & Triggers') || trimmed.includes('Action Buttons')) {
      currentCategory = 'BUTTONS';
      continue;
    } else if (trimmed.includes('Form Inputs & Pickers') || trimmed.includes('Form Inputs')) {
      currentCategory = 'INPUTS';
      continue;
    } else if (trimmed.includes('Display Elements & Badges') || trimmed.includes('Display Elements')) {
      currentCategory = 'DISPLAY';
      continue;
    }

    const idMatch = trimmed.match(/^- #([a-zA-Z0-9_\-\$\{\}]+)\s+\[(موجود في index\.html|ديناميكي في JS)\]/);
    if (idMatch) {
      items.push({
        id: idMatch[1],
        isStatic: idMatch[2] === 'موجود في index.html',
        category: currentCategory,
        raw: trimmed,
      });
    }
  }

  modules.set(modFile, {
    file: modFile,
    title: modTitle,
    desc: modDesc,
    items,
  });
}

// Keyword-to-module friendly alias mapping
const aliasMap = {
  reception: ['appointments-waiting.js', 'patients.js', 'appointments.js', 'today-sessions.js'],
  patients: ['patients.js', 'patient-forms.js', 'patient-sheet.js', 'patient-documents.js', 'patient-images.js'],
  patient: ['patients.js', 'patient-forms.js', 'patient-sheet.js', 'patient-documents.js', 'patient-images.js'],
  doctor: ['doctor-dashboard.js', 'appointments-doctor.js'],
  workstation: ['doctor-dashboard.js', 'patient-sheet.js'],
  appointments: ['appointments.js', 'appointments-grid.js', 'appointments-doctor.js', 'appointments-operations.js', 'appointments-waiting.js'],
  appt: ['appointments.js', 'appointments-grid.js', 'appointments-doctor.js', 'appointments-operations.js', 'appointments-waiting.js'],
  finance: ['finance.js', 'finance-daily.js', 'finance-monthly.js', 'finance-analytics.js', 'finance-settlements.js'],
  money: ['finance.js', 'finance-daily.js', 'finance-monthly.js', 'finance-analytics.js', 'finance-settlements.js'],
  sessions: ['sessions.js', 'home-visits.js', 'today-sessions.js', 'therapeutic-programs.js'],
  app: ['app.js', 'app-calendar.js', 'app-custom-select.js', 'app-dialogs.js', 'app-profile.js', 'app-shell.js'],
  dialogs: ['app-dialogs.js'],
  profile: ['app-profile.js'],
  calendar: ['app-calendar.js'],
  select: ['app-custom-select.js'],
  claims: ['claims.js'],
  insurance: ['claims.js', 'patient-documents.js'],
  audit: ['audit.js'],
  auth: ['auth.js'],
  export: ['export.js'],
  notifications: ['notifications.js'],
  pwa: ['pwa.js'],
};

// Parse CLI input argument
const rawArg = (process.argv[2] || '').trim().toLowerCase();

console.log(`${colors.bold}${colors.cyan}======================================================${colors.reset}`);
console.log(`${colors.bold}${colors.cyan}     ASCPT Smart DOM Coupling Checker (v1.1.23)       ${colors.reset}`);
console.log(`${colors.bold}${colors.cyan}======================================================${colors.reset}\n`);

if (!rawArg || rawArg === '--help' || rawArg === '-h') {
  console.log(`${colors.bold}Available Views & Module Scopes:${colors.reset}`);
  console.log(`  ${colors.green}reception${colors.reset}       Reception desk, waiting list & today sessions`);
  console.log(`  ${colors.green}patients${colors.reset}        Patient directory, forms, clinical sheets & scans`);
  console.log(`  ${colors.green}doctor${colors.reset}          Doctor dashboard, workstation & doctor schedule`);
  console.log(`  ${colors.green}appointments${colors.reset}    Weekly grid, operations & appointments coordinator`);
  console.log(`  ${colors.green}finance${colors.reset}         Cash drawer, monthly reports, analytics & settlements`);
  console.log(`  ${colors.green}sessions${colors.reset}        Daily attendance cards, batch home visits & programs`);
  console.log(`  ${colors.green}dialogs${colors.reset}         Alerts, prompts, confirm modals & toasts`);
  console.log(`  ${colors.green}claims${colors.reset}          Insurance claims & company settlements`);
  console.log(`  ${colors.green}audit${colors.reset}           Audit trail & administration logs`);
  console.log(`  ${colors.green}--all${colors.reset}           Exhaustive check across all 28 modular managers\n`);
  console.log(`${colors.dim}Usage: npm run check-dom <scope> (e.g. npm run check-dom reception)${colors.reset}\n`);
  process.exit(0);
}

// Determine target modules
let targetModuleKeys = [];

if (rawArg === '--all' || rawArg === 'all') {
  targetModuleKeys = Array.from(modules.keys());
} else if (aliasMap[rawArg]) {
  targetModuleKeys = aliasMap[rawArg];
} else {
  // Search partial match in module keys
  const matched = Array.from(modules.keys()).filter(k => k.toLowerCase().includes(rawArg));
  if (matched.length > 0) {
    targetModuleKeys = matched;
  } else {
    console.error(`${colors.yellow}[WARNING] No exact match for '${rawArg}'.${colors.reset}`);
    console.log(`Showing all available modules:\n  ${Array.from(modules.keys()).join('\n  ')}\n`);
    process.exit(1);
  }
}

let totalChecked = 0;
let totalOk = 0;
let totalMissing = 0;
let totalDynamic = 0;
const missingDetails = [];

console.log(`${colors.bold}Inspecting target scope: ${colors.magenta}${rawArg}${colors.reset} (${targetModuleKeys.length} module(s))\n`);

for (const modKey of targetModuleKeys) {
  const modData = modules.get(modKey);
  if (!modData) continue;

  console.log(`${colors.bold}${colors.cyan}▶ Module: ${modKey}${colors.reset} — ${colors.dim}${modData.title}${colors.reset}`);

  const catGroups = {
    CONTAINERS: [],
    BUTTONS: [],
    INPUTS: [],
    DISPLAY: [],
  };

  for (const item of modData.items) {
    catGroups[item.category].push(item);
  }

  const categoryNames = [
    ['CONTAINERS', 'الحاويات والمودالات (Containers & Modals)'],
    ['BUTTONS', 'أزرار العمليات (Action Triggers & Buttons)'],
    ['INPUTS', 'حقول الإدخال (Form Inputs & Pickers)'],
    ['DISPLAY', 'عناصر العرض (Display Elements & Badges)'],
  ];

  for (const [cKey, cLabel] of categoryNames) {
    const list = catGroups[cKey];
    if (!list || list.length === 0) continue;

    console.log(`  ${colors.dim}${cLabel}:${colors.reset}`);
    for (const item of list) {
      totalChecked++;
      if (!item.isStatic) {
        totalDynamic++;
        console.log(`    ${colors.dim}[DYN]  #${item.id} (generated in JS runtime)${colors.reset}`);
        continue;
      }

      // Check presence in index.html
      const existsInHtml = htmlContent.includes(`id="${item.id}"`) || htmlContent.includes(`id='${item.id}'`);
      if (existsInHtml) {
        totalOk++;
        console.log(`    ${colors.green}✓ OK${colors.reset}    #${item.id}`);
      } else {
        totalMissing++;
        missingDetails.push({ module: modKey, id: item.id, category: item.category });
        console.log(`    ${colors.red}${colors.bold}✗ MISS${colors.reset}  #${item.id} ${colors.red}(NOT FOUND IN index.html!)${colors.reset}`);
      }
    }
  }
  console.log('');
}

// Summary Box
console.log(`${colors.bold}------------------------------------------------------${colors.reset}`);
console.log(`${colors.bold}DOM Scoped Check Summary:${colors.reset}`);
console.log(`  Total IDs Evaluated: ${colors.bold}${totalChecked}${colors.reset}`);
console.log(`  Static IDs in HTML : ${colors.green}${colors.bold}${totalOk} OK${colors.reset}`);
if (totalDynamic > 0) {
  console.log(`  Dynamic JS IDs     : ${colors.dim}${totalDynamic} (runtime templates)${colors.reset}`);
}

if (totalMissing > 0) {
  console.log(`  Missing Protected  : ${colors.red}${colors.bold}${totalMissing} ERROR(S)${colors.reset}\n`);
  console.log(`${colors.bgRed}${colors.bold} [ACTION REQUIRED] Missing Protected DOM Elements: ${colors.reset}`);
  for (const miss of missingDetails) {
    console.log(`  - #${colors.bold}${miss.id}${colors.reset} (expected by ${colors.cyan}${miss.module}${colors.reset} [${miss.category}])`);
  }
  console.log(`\n${colors.yellow}Please ensure these elements exist with their exact IDs in index.html before committing.${colors.reset}\n`);
  process.exit(1);
} else {
  console.log(`  Missing Protected  : ${colors.green}${colors.bold}0 (100% Verified)${colors.reset}`);
  console.log(`\n${colors.green}${colors.bold}✓ All protected DOM IDs in '${rawArg}' exist and are fully wired in index.html!${colors.reset}\n`);
  process.exit(0);
}
