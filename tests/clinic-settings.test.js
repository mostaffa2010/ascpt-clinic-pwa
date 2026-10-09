import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

// ========================================================
// Unit Tests: Clinic Settings, Dynamic Branding & Zero Hardcoding
// ========================================================

import { CLINIC_CONFIG, applyConfigOverrides } from '../js/clinic-config.js';
import { formatCurrencyArabic, isDoctorExamining, getDoctorRankWeight } from '../js/utils.js';

console.log('--- Running Unit Tests: Clinic Settings & Dynamic Branding Engine ---');

// Scenario 1: applyConfigOverrides and Dynamic Currency
console.log('Scenario 1: applyConfigOverrides and Dynamic Currency Verification');
const initialCurrency = CLINIC_CONFIG.settings.defaultCurrency;
assert.ok(initialCurrency, 'Default currency must exist');

const formattedDefault = formatCurrencyArabic(150);
assert.ok(formattedDefault.includes(initialCurrency), `Formatted amount must contain default currency: ${initialCurrency}`);

// Apply new overrides (simulate Saudi Riyal clinic)
applyConfigOverrides({
  brandName: 'مركز الأمل للعلاج الطبيعي والتأهيل',
  shortName: 'مركز الأمل',
  abbreviation: 'AMAL',
  director: {
    name: 'د. خالد عبد الرحمن',
    title: 'استشاري العلاج الطبيعي والتأهيل الحركي'
  },
  settings: {
    defaultCurrency: 'ر.س'
  }
});

assert.equal(CLINIC_CONFIG.brandName, 'مركز الأمل للعلاج الطبيعي والتأهيل');
assert.equal(CLINIC_CONFIG.shortName, 'مركز الأمل');
assert.equal(CLINIC_CONFIG.abbreviation, 'AMAL');
assert.equal(CLINIC_CONFIG.director.name, 'د. خالد عبد الرحمن');
assert.equal(CLINIC_CONFIG.settings.defaultCurrency, 'ر.س');

const formattedSAR = formatCurrencyArabic(250);
assert.ok(formattedSAR.includes('ر.س'), 'Formatted amount must dynamically include "ر.س"');
console.log('✓ Scenario 1 passed: Dynamic branding and currency verified.');

// Scenario 2: Dynamic Director Recognition (Zero Hardcoded Names)
console.log('Scenario 2: Dynamic Director Recognition');
assert.equal(isDoctorExamining('د. خالد عبد الرحمن'), true, 'Configured director must be recognized as examining doctor');
assert.equal(isDoctorExamining('خالد عبد الرحمن'), true, 'Configured director without "د." must be recognized');
assert.equal(isDoctorExamining('د. مصطفى محمود'), false, 'Non-director doctor must NOT be recognized as examining without privilege');

const rankDirector = getDoctorRankWeight({ name: 'د. خالد عبد الرحمن', role: 'doctor' });
assert.equal(rankDirector, 1, 'Configured clinic director must receive rank weight 1');

const rankRegular = getDoctorRankWeight({ name: 'د. حسني مجدي', role: 'doctor', seniorityLevel: 'junior' });
assert.equal(rankRegular, 3, 'Doctor named Hosny who is not director or admin must NOT be falsely identified as Director');
console.log('✓ Scenario 2 passed: Dynamic director recognition and zero-hardcoding guardrail verified.');

// Scenario 3: HTML Markup & data-clinic attribute integrity
console.log('Scenario 3: HTML Markup & data-clinic attribute integrity');
const htmlPath = path.join(rootDir, 'index.html');
const htmlContent = fs.readFileSync(htmlPath, 'utf-8');

assert.ok(
  htmlContent.includes('<p class="modal-sub-gradient" data-clinic="brand-name">'),
  'modal-sub-gradient in index.html must have data-clinic="brand-name"'
);
console.log('✓ Scenario 3 passed: HTML template data-clinic binding verified.');

// Scenario 4: Firestore Rules Clinic Settings Definition
console.log('Scenario 4: Firestore Security Rules clinic_settings');
const rulesPath = path.join(rootDir, 'firestore.rules');
const rulesContent = fs.readFileSync(rulesPath, 'utf-8');

assert.ok(
  rulesContent.includes('match /clinic_settings/{settingId}'),
  'firestore.rules must include match /clinic_settings/{settingId}'
);
assert.ok(
  rulesContent.includes('allow write: if isAdmin();'),
  'firestore.rules must restrict clinic_settings write to admin only'
);
console.log('✓ Scenario 4 passed: Firestore security rules verified.');

// Scenario 5: Modular Feature Flags Engine Foundation
console.log('Scenario 5: Modular Feature Flags Engine Foundation');
import { hasFeature } from '../js/clinic-config.js';

assert.equal(typeof hasFeature, 'function', 'hasFeature helper must be exported');
assert.equal(hasFeature('insuranceClaims'), true, 'Default insuranceClaims feature must be enabled');
assert.equal(hasFeature('nonExistentModule'), false, 'Non-existent feature must return false');

// Override features dynamically
applyConfigOverrides({
  features: {
    loyaltyPoints: true,
    insuranceClaims: false
  }
});
assert.equal(hasFeature('loyaltyPoints'), true, 'Dynamically enabled feature must return true');
assert.equal(hasFeature('insuranceClaims'), false, 'Dynamically disabled feature must return false');
console.log('✓ Scenario 5 passed: Modular Feature Flags Engine Foundation verified.');

// Scenario 6: Clinic Admin Panel HTML Elements Integrity
console.log('Scenario 6: Clinic Admin Panel HTML Elements Integrity');
const requiredAdminPanelIds = [
  'card-profile-clinic-settings',
  'btn-profile-to-clinic-settings',
  'view-clinic-settings',
  'card-admin-clinic-settings',
  'form-clinic-settings',
  'btn-upload-clinic-logo',
  'clinic-logo-file-input',
  'clinic-setting-brand-name',
  'clinic-setting-short-name',
  'clinic-setting-currency',
  'clinic-setting-director-name',
  'clinic-setting-director-title',
  'clinic-setting-phone',
  'clinic-setting-address',
  'clinic-setting-email',
  'clinic-setting-logo-url',
  'btn-save-clinic-settings'
];

requiredAdminPanelIds.forEach(elemId => {
  assert.ok(
    htmlContent.includes(`id="${elemId}"`),
    `index.html must contain element with id="${elemId}" in Clinic Settings Panel`
  );
});
console.log('✓ Scenario 6 passed: Clinic Admin Panel HTML Elements Integrity verified.');

// Scenario 7: Audit & Admin Manager Clinic Settings Wiring Parity
console.log('Scenario 7: Audit & Admin Manager Clinic Settings Wiring Parity');
const auditJsPath = path.join(rootDir, 'js/audit.js');
const auditJsContent = fs.readFileSync(auditJsPath, 'utf-8');

assert.ok(auditJsContent.includes('populateClinicSettingsForm('), 'audit.js must define populateClinicSettingsForm');
assert.ok(auditJsContent.includes('handleSaveClinicSettings('), 'audit.js must define handleSaveClinicSettings');
assert.ok(auditJsContent.includes("'form-clinic-settings'"), 'audit.js must bind submit event to form-clinic-settings');
console.log('✓ Scenario 7 passed: Audit & Admin Manager Clinic Settings Wiring Parity verified.');

// Scenario 8: Admin Stylesheet Clinic Settings Specificity & Zero !important
console.log('Scenario 8: Admin Stylesheet Clinic Settings Specificity & Zero !important');
const adminCssPath = path.join(rootDir, 'css/views/admin.css');
const adminCssContent = fs.readFileSync(adminCssPath, 'utf-8');

assert.ok(adminCssContent.includes('#card-admin-clinic-settings'), 'admin.css must define #card-admin-clinic-settings');
assert.ok(adminCssContent.includes('.admin-settings-section-title'), 'admin.css must define .admin-settings-section-title');
const cleanAdminCss = adminCssContent.replace(/\/\*[\s\S]*?\*\//g, '');
assert.ok(!cleanAdminCss.includes('!important'), 'css/views/admin.css must maintain zero !important declarations');
console.log('✓ Scenario 8 passed: Admin Stylesheet Clinic Settings Specificity & Zero !important verified.');

console.log('===================================================================');
console.log('✓ All 8 Clinic Settings, Dynamic Branding & Feature Flag Tests Passed (100%)!');
console.log('===================================================================');
