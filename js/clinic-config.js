// ========================================================
// Alexandria Specialized Center for Physical Therapy (ASCPT)
// Central Clinic Configuration & Production Branding
// ========================================================

export const DEFAULT_CLINICAL_PROGRAMS = [
  {
    id: 'regular',
    code: 'regular',
    name: 'تأهيل عام / عظام',
    shortName: 'تأهيل عام / عظام',
    defaultPatientPrice: 0,
    // No hardcoded doctor rate: the admin must set it when the program is created.
    juniorDoctorRate: 0,
    seniorDoctorRate: 0,
    defaultDoctorRate: 0,
    icon: 'fa-solid fa-bone',
    active: true,
    isBuiltIn: true,
    order: 1
  }
];

export const CLINIC_CONFIG = {
 id: 'ascpt-clinic-pwa',
 brandName: 'مركز الإسكندرية التخصصي للعلاج الطبيعي',
 shortName: 'مركز الإسكندرية التخصصي',
 englishName: 'Alexandria Specialized Center for Physical Therapy',
 abbreviation: 'ASCPT',
 tagline: 'نظام إدارة مراكز وعيادات العلاج الطبيعي',
 version: '1.1.40',
 director: {
  name: 'د. حسني أحمد الجويلي',
  title: 'إستشاري العلاج الطبيعي والتقويم الحركي للعمود الفقري'
 },
 contact: {
  address: '17 شارع حسين شيرين - لوران - الإسكندرية',
  city: 'الإسكندرية',
  phone: '03-5702356',
  email: 'algewelyspinecare@yahoo.com'
 },
 settings: {
  defaultCurrency: 'ج.م',
  allowDoctorDeletePatient: false,
  enableInsuranceClaims: true,
  enableAttendanceCards: true
 },
 features: {
  insuranceClaims: true,
  attendanceCards: true,
  homeVisits: true,
  exportReports: true
 },
 defaultClinicalPrograms: DEFAULT_CLINICAL_PROGRAMS,
 // Production Firebase Web Client Configuration
 firebase: {
  apiKey: "AIzaSyBBVMHo-Rya1iFnE-7QEVPKeoBibDgqXKw",
  authDomain: "ascpt-clinic-pwa.firebaseapp.com",
  projectId: "ascpt-clinic-pwa",
  storageBucket: "ascpt-clinic-pwa.firebasestorage.app",
  messagingSenderId: "480756686941",
  appId: "1:480756686941:web:ccd6a8a1f6aeafca5fadb4",
  vapidKey: "BNxVekL4fNFFrfCdSFf8KQaB0dWM3YrMfl59uku4lxI5Anwiat1fIMv7ZQOsLNommf3Ub_hSgmlXUquBHbzYJNs"
 },
 logoUrl: ''
};

/**
 * Checks whether a particular feature is enabled for this clinic.
 * @param {string} featureKey
 * @returns {boolean}
 */
export function hasFeature(featureKey) {
  if (!featureKey || !CLINIC_CONFIG.features) return false;
  return Boolean(CLINIC_CONFIG.features[featureKey]);
}

/**
 * Merges runtime or cloud overrides directly into the central CLINIC_CONFIG singleton.
 * @param {Object} overrides
 * @returns {Object} updated CLINIC_CONFIG
 */
export function applyConfigOverrides(overrides) {
  if (!overrides || typeof overrides !== 'object') return CLINIC_CONFIG;
  if (overrides.brandName) CLINIC_CONFIG.brandName = overrides.brandName;
  if (overrides.shortName) CLINIC_CONFIG.shortName = overrides.shortName;
  if (overrides.englishName) CLINIC_CONFIG.englishName = overrides.englishName;
  if (overrides.abbreviation !== undefined) CLINIC_CONFIG.abbreviation = overrides.abbreviation;
  if (overrides.tagline) CLINIC_CONFIG.tagline = overrides.tagline;
  if (overrides.logoUrl !== undefined) CLINIC_CONFIG.logoUrl = overrides.logoUrl;
  if (overrides.director && typeof overrides.director === 'object') {
    CLINIC_CONFIG.director = { ...CLINIC_CONFIG.director, ...overrides.director };
  }
  if (overrides.contact && typeof overrides.contact === 'object') {
    CLINIC_CONFIG.contact = { ...CLINIC_CONFIG.contact, ...overrides.contact };
  }
  if (overrides.settings && typeof overrides.settings === 'object') {
    CLINIC_CONFIG.settings = { ...CLINIC_CONFIG.settings, ...overrides.settings };
  }
  if (overrides.features && typeof overrides.features === 'object') {
    CLINIC_CONFIG.features = { ...CLINIC_CONFIG.features, ...overrides.features };
  }
  return CLINIC_CONFIG;
}

// Immediate 0ms local storage hydration for instant custom branding on startup
try {
  if (typeof localStorage !== 'undefined') {
    const cachedOverrides = localStorage.getItem('clinic_branding_settings');
    if (cachedOverrides) {
      applyConfigOverrides(JSON.parse(cachedOverrides));
    }
  }
} catch (_) {}
