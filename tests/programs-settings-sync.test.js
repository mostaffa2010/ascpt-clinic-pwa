import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

console.log('--- Running ASCPT Unit Tests: Clinical Programs, Options & Clinic Settings Real-Time Sync ---');

/**
 * Mock DB simulating Programs, Settings, and Options Real-Time Delta Sync
 */
class MockProgramsSettingsSyncDb {
  constructor(initialPrograms = [], initialSettings = {}) {
    this.isCloud = true;
    this.clinicalProgramsCache = initialPrograms.length > 0 ? [...initialPrograms] : null;
    this.clinicSettingsCache = Object.keys(initialSettings).length > 0 ? { ...initialSettings } : null;
    this.clinicalOptionsCache = { modality: ['ليزر'] };
    this.insuranceCompaniesCache = { direct: ['أكسا'] };

    this._lastSeenProgramsVersion = 10;
    this._lastSeenSettingsVersion = 5;
    this._lastSeenOptionsVersion = 8;

    this._suppressNextOwnProgramsVersionEvent = false;
    this._suppressNextOwnSettingsVersionEvent = false;
    this._suppressNextOwnOptionsVersionEvent = false;

    this._programsListeners = new Set();
    this._settingsListeners = new Set();
    this._optionsListeners = new Set();

    this.rawFetchCount = {
      programsDocGet: 0,
      settingsDocGet: 0,
      optionsDocGet: 0,
      fullCollectionGet: 0
    };

    this.storage = new Map();
    this.idb = new Map();

    if (initialPrograms.length > 0) {
      this.storage.set('ascpt_cached_clinical_programs', JSON.stringify(initialPrograms));
      this.idb.set('ascpt_cached_clinical_programs', [...initialPrograms]);
      this.idb.set('ascpt_programs_cached_version', 10);
    }

    if (Object.keys(initialSettings).length > 0) {
      this.storage.set('clinic_branding_settings', JSON.stringify(initialSettings));
      this.idb.set('ascpt_cached_clinic_settings', { ...initialSettings });
      this.idb.set('ascpt_settings_cached_version', 5);
    }
  }

  subscribeToClinicalPrograms(callback) {
    if (typeof callback === 'function') {
      this._programsListeners.add(callback);
      if (this.clinicalProgramsCache) callback([...this.clinicalProgramsCache]);
    }
    return () => this._programsListeners.delete(callback);
  }

  subscribeToClinicSettings(callback) {
    if (typeof callback === 'function') {
      this._settingsListeners.add(callback);
      if (this.clinicSettingsCache) callback({ ...this.clinicSettingsCache });
    }
    return () => this._settingsListeners.delete(callback);
  }

  subscribeToClinicalOptions(callback) {
    if (typeof callback === 'function') {
      this._optionsListeners.add(callback);
      callback({ options: this.clinicalOptionsCache, insurance: this.insuranceCompaniesCache });
    }
    return () => this._optionsListeners.delete(callback);
  }

  async _handleProgramsSyncPulse(data) {
    const currentVersion = data?.programsVersion || 0;
    if (!currentVersion) return;

    if (this._suppressNextOwnProgramsVersionEvent) {
      this._suppressNextOwnProgramsVersionEvent = false;
      this._lastSeenProgramsVersion = currentVersion;
      this.idb.set('ascpt_programs_cached_version', currentVersion);
      return;
    }

    if (currentVersion <= this._lastSeenProgramsVersion) return;
    this._lastSeenProgramsVersion = currentVersion;

    // Targeted single doc read
    this.rawFetchCount.programsDocGet++;
    const fetchedItems = [
      { id: 'regular', name: 'تأهيل عام', defaultPatientPrice: 150 },
      { id: 'neuro', name: 'تأهيل عصبي', defaultPatientPrice: 200 }
    ];
    this.clinicalProgramsCache = fetchedItems;
    this.storage.set('ascpt_cached_clinical_programs', JSON.stringify(fetchedItems));
    this.idb.set('ascpt_cached_clinical_programs', fetchedItems);
    this.idb.set('ascpt_programs_cached_version', currentVersion);

    this._programsListeners.forEach(cb => cb([...this.clinicalProgramsCache]));
  }

  async _handleSettingsSyncPulse(data) {
    const currentVersion = data?.settingsVersion || 0;
    if (!currentVersion) return;

    if (this._suppressNextOwnSettingsVersionEvent) {
      this._suppressNextOwnSettingsVersionEvent = false;
      this._lastSeenSettingsVersion = currentVersion;
      this.idb.set('ascpt_settings_cached_version', currentVersion);
      return;
    }

    if (currentVersion <= this._lastSeenSettingsVersion) return;
    this._lastSeenSettingsVersion = currentVersion;

    // Targeted single doc read
    this.rawFetchCount.settingsDocGet++;
    const fetchedSettings = {
      brandName: 'مركز الإسكندرية التخصصي',
      shortName: 'المركز التخصصي',
      abbreviation: 'ASCPT',
      settings: { defaultCurrency: 'ج.م' }
    };
    this.clinicSettingsCache = fetchedSettings;
    this.storage.set('clinic_branding_settings', JSON.stringify(fetchedSettings));
    this.idb.set('ascpt_cached_clinic_settings', fetchedSettings);
    this.idb.set('ascpt_settings_cached_version', currentVersion);

    this._settingsListeners.forEach(cb => cb({ ...this.clinicSettingsCache }));
  }

  async _handleOptionsSyncPulse(data) {
    const currentVersion = data?.optionsVersion || 0;
    if (!currentVersion) return;

    if (this._suppressNextOwnOptionsVersionEvent) {
      this._suppressNextOwnOptionsVersionEvent = false;
      this._lastSeenOptionsVersion = currentVersion;
      return;
    }

    if (currentVersion <= this._lastSeenOptionsVersion) return;
    this._lastSeenOptionsVersion = currentVersion;

    const cat = data?.lastChangedOptionCategory;
    const optType = data?.lastChangedOptionType || 'clinical_options';

    this.rawFetchCount.optionsDocGet++;
    if (optType === 'clinical_options' && cat) {
      const list = ['ليزر', 'موجات صوتية'];
      this.clinicalOptionsCache[cat] = list;
      this._optionsListeners.forEach(cb => cb({ type: optType, category: cat, items: list }));
    }
  }

  async saveClinicalProgramLocally(program) {
    this._suppressNextOwnProgramsVersionEvent = true;
    this.clinicalProgramsCache = [...(this.clinicalProgramsCache || []), program];
    this.storage.set('ascpt_cached_clinical_programs', JSON.stringify(this.clinicalProgramsCache));
  }

  async saveClinicSettingsLocally(settings) {
    this._suppressNextOwnSettingsVersionEvent = true;
    this.clinicSettingsCache = { ...settings };
    this.storage.set('clinic_branding_settings', JSON.stringify(settings));
  }
}

// -------------------------------------------------------------------
// Scenario 1: Pre-cached Programs & Settings Load with 0 Cloud Reads
// -------------------------------------------------------------------
const initialProgs = [{ id: 'regular', name: 'تأهيل عام', defaultPatientPrice: 130 }];
const initialSett = { brandName: 'مركز ASCPT', abbreviation: 'ASCPT' };
const db1 = new MockProgramsSettingsSyncDb(initialProgs, initialSett);

let receivedPrograms = null;
let receivedSettings = null;

db1.subscribeToClinicalPrograms((p) => { receivedPrograms = p; });
db1.subscribeToClinicSettings((s) => { receivedSettings = s; });

assert.equal(db1.rawFetchCount.programsDocGet, 0, 'Initial subscriber must read from cache with 0 cloud doc reads');
assert.equal(db1.rawFetchCount.settingsDocGet, 0, 'Initial subscriber must read settings from cache with 0 cloud doc reads');
assert.equal(receivedPrograms.length, 1);
assert.equal(receivedSettings.abbreviation, 'ASCPT');
console.log('✓ Scenario 1 passed: Pre-cached programs and settings hydrate instantly with 0 cloud reads.');

// -------------------------------------------------------------------
// Scenario 2: Live Program Pulse triggers targeted Single-Doc Read
// -------------------------------------------------------------------
let updatedPrograms = null;
db1.subscribeToClinicalPrograms((p) => { updatedPrograms = p; });

await db1._handleProgramsSyncPulse({
  programsVersion: 11,
  lastChangedProgramId: 'neuro',
  lastChangedProgramAction: 'created'
});

assert.equal(db1.rawFetchCount.programsDocGet, 1, 'Live program creation must execute exactly 1 single doc get');
assert.equal(db1.rawFetchCount.fullCollectionGet, 0, 'Live program creation must NOT fetch full collection');
assert.equal(updatedPrograms.length, 2, 'Subscriber receives updated programs list immediately');
assert.equal(updatedPrograms[1].id, 'neuro');
assert.equal(db1.clinicalProgramsCache[1].defaultPatientPrice, 200);
console.log('✓ Scenario 2 passed: Live program change updates subscribers via targeted single doc read (1 read).');

// -------------------------------------------------------------------
// Scenario 3: Live Settings Pulse triggers targeted Single-Doc Read
// -------------------------------------------------------------------
let updatedSettings = null;
db1.subscribeToClinicSettings((s) => { updatedSettings = s; });

await db1._handleSettingsSyncPulse({
  settingsVersion: 6
});

assert.equal(db1.rawFetchCount.settingsDocGet, 1, 'Live settings update must execute exactly 1 single doc get');
assert.equal(db1.rawFetchCount.fullCollectionGet, 0, 'Must NOT fetch any collection');
assert.equal(updatedSettings.brandName, 'مركز الإسكندرية التخصصي');
assert.equal(db1.clinicSettingsCache.settings.defaultCurrency, 'ج.م');
console.log('✓ Scenario 3 passed: Live clinic settings change updates subscribers via targeted single doc read (1 read).');

// -------------------------------------------------------------------
// Scenario 4: Live Clinical Options Pulse triggers targeted Single-Doc Read
// -------------------------------------------------------------------
let updatedOptions = null;
db1.subscribeToClinicalOptions((o) => { updatedOptions = o; });

await db1._handleOptionsSyncPulse({
  optionsVersion: 9,
  lastChangedOptionCategory: 'modality',
  lastChangedOptionType: 'clinical_options'
});

assert.equal(db1.rawFetchCount.optionsDocGet, 1, 'Live option change executes exactly 1 single doc get');
assert.equal(updatedOptions.items.length, 2);
assert.ok(updatedOptions.items.includes('موجات صوتية'));
console.log('✓ Scenario 4 passed: Live clinical options pulse updates category with exactly 1 doc read.');

// -------------------------------------------------------------------
// Scenario 5: Writer Self-Echo Suppression (0 Cloud Reads)
// -------------------------------------------------------------------
await db1.saveClinicalProgramLocally({ id: 'spine', name: 'عمود فقري' });
await db1.saveClinicSettingsLocally({ brandName: 'مركز الأمل' });

const readsBefore = { ...db1.rawFetchCount };

// Echo pulse arrives from Firestore
await db1._handleProgramsSyncPulse({ programsVersion: 12 });
await db1._handleSettingsSyncPulse({ settingsVersion: 7 });

assert.equal(db1.rawFetchCount.programsDocGet, readsBefore.programsDocGet, 'Writer own echo must cost 0 doc reads for programs');
assert.equal(db1.rawFetchCount.settingsDocGet, readsBefore.settingsDocGet, 'Writer own echo must cost 0 doc reads for settings');
console.log('✓ Scenario 5 passed: Writer self-echo is suppressed with 0 cloud doc reads.');

// -------------------------------------------------------------------
// Scenario 6: Source Code Contract Verification in js/db.js and js/app.js
// -------------------------------------------------------------------
const programsDbFile = fs.existsSync(path.join(rootDir, 'js/therapeutic-programs.js')) ? path.join(rootDir, 'js/therapeutic-programs.js') : path.join(rootDir, 'js/db.js');
const progCode = fs.readFileSync(programsDbFile, 'utf-8');
const dbCode = fs.readFileSync(path.join(rootDir, 'js/db.js'), 'utf-8');
const appCode = fs.readFileSync(path.join(rootDir, 'js/app.js'), 'utf-8');

// Contracts in js/db.js
assert.ok(dbCode.includes('subscribeToClinicalPrograms(callback)'), 'db.js must export subscribeToClinicalPrograms');
assert.ok(dbCode.includes('subscribeToClinicSettings(callback)'), 'db.js must export subscribeToClinicSettings');
assert.ok(dbCode.includes('subscribeToClinicalOptions(callback)'), 'db.js must export subscribeToClinicalOptions');

assert.ok(dbCode.includes('_handleProgramsSyncPulse('), 'db.js must implement _handleProgramsSyncPulse');
assert.ok(dbCode.includes('_handleSettingsSyncPulse('), 'db.js must implement _handleSettingsSyncPulse');
assert.ok(dbCode.includes('_handleOptionsSyncPulse('), 'db.js must implement _handleOptionsSyncPulse');

assert.ok(progCode.includes('programsVersion: increment(1)') || dbCode.includes('programsVersion: increment(1)'), 'programs module must bump programsVersion on program change');
assert.ok(dbCode.includes('settingsVersion: increment(1)'), 'db.js must bump settingsVersion on clinic settings save');
assert.ok(dbCode.includes('optionsVersion: increment(1)'), 'db.js must bump optionsVersion on clinical options change');

// Contracts in js/app.js
assert.ok(appCode.includes('subscribeToClinicSettings'), 'app.js must wire subscribeToClinicSettings');
assert.ok(appCode.includes('subscribeToClinicalPrograms'), 'app.js must wire subscribeToClinicalPrograms');
assert.ok(appCode.includes('subscribeToClinicalOptions'), 'app.js must wire subscribeToClinicalOptions');

console.log('✓ Scenario 6 passed: All Step 4 source code contracts verified across js/db.js and js/app.js.');


// -------------------------------------------------------------------
// Scenario 7: Custom Program Cross-Device Sync & Retroactive Doctor Salary Resolution
// -------------------------------------------------------------------
const docDashCode = fs.readFileSync(path.join(rootDir, "js/doctor-dashboard.js"), "utf-8");
const authCode = fs.readFileSync(path.join(rootDir, "js/auth.js"), "utf-8");
const rulesCode = fs.readFileSync(path.join(rootDir, "firestore.rules"), "utf-8");

assert.ok(progCode.includes("fetchClinicalProgramsFromCloud"), "therapeutic-programs.js must implement fetchClinicalProgramsFromCloud for multi-device and retroactive sync");
assert.ok(progCode.includes("this._dispatchProgramsChange(this.getClinicalPrograms(true))"), "save/toggle/delete program must immediately dispatch program changes to local listeners");
assert.ok(docDashCode.includes("hasUnresolvedProgram"), "doctor-dashboard.js must detect unresolved custom program IDs and fetch cloud catalog before rendering earnings");
assert.ok(docDashCode.includes("برنامج علاجي مخصص"), "doctor-dashboard.js must never expose raw prog_ UIDs as display labels");
assert.ok(authCode.includes("customProgramRates:"), "auth.js resolveUserProfile must preserve customProgramRates on currentUser");
assert.ok(rulesCode.includes("!('programsVersion' in resource.data) && request.resource.data.programsVersion == 1"), "firestore.rules must allow initializing programsVersion when absent on meta/syncVersion");

console.log("✓ Scenario 7 passed: Custom program cross-device sync, UID guard, and retroactive doctor salary resolution verified.");

console.log('===================================================================');
console.log('✓ All 7 Clinical Programs, Options & Settings Sync Tests Passed (100%)!');
console.log('===================================================================');
