// ========================================================
// Alexandria Specialized Center for Physical Therapy (ASCPT)
// Central Clinic Configuration & Production Branding
// ========================================================

export const DEFAULT_CLINICAL_PROGRAMS = [
  {
    id: 'regular',
    code: 'regular',
    name: 'تأهيل عام / عظام',
    shortName: 'عام / عظام',
    defaultPatientPrice: 0,
    juniorDoctorRate: 0,
    seniorDoctorRate: 0,
    defaultDoctorRate: 0,
    icon: 'fa-solid fa-bone',
    active: true,
    isBuiltIn: true,
    order: 1
  },
  {
    id: 'scoliosis',
    code: 'scoliosis',
    name: 'Scoliosis (اعوجاج العمود الفقري)',
    shortName: 'Scoliosis',
    defaultPatientPrice: 0,
    juniorDoctorRate: 0,
    seniorDoctorRate: 0,
    defaultDoctorRate: 0,
    icon: 'fa-solid fa-arrows-split-up-and-left',
    active: true,
    isBuiltIn: true,
    order: 2
  },
  {
    id: 'hemiplegia',
    code: 'hemiplegia',
    name: 'Hemiplegia (تأهيل عصبي / شلل نصفي)',
    shortName: 'Hemiplegia',
    defaultPatientPrice: 0,
    juniorDoctorRate: 0,
    seniorDoctorRate: 0,
    defaultDoctorRate: 0,
    icon: 'fa-solid fa-brain',
    active: true,
    isBuiltIn: true,
    order: 3
  },
  {
    id: 'quadriplegia',
    code: 'quadriplegia',
    name: 'Quadriplegia (شلل رباعي / تأهيل أطفال)',
    shortName: 'Quadriplegia',
    defaultPatientPrice: 0,
    juniorDoctorRate: 0,
    seniorDoctorRate: 0,
    defaultDoctorRate: 0,
    icon: 'fa-solid fa-wheelchair',
    active: true,
    isBuiltIn: true,
    order: 4
  }
];

export const CLINIC_CONFIG = {
 id: 'ascpt-clinic-pwa',
 brandName: 'مركز الإسكندرية التخصصي للعلاج الطبيعي',
 shortName: 'مركز الإسكندرية التخصصي',
 englishName: 'Alexandria Specialized Center for Physical Therapy',
 abbreviation: 'ASCPT',
 tagline: 'نظام إدارة مراكز وعيادات العلاج الطبيعي',
 version: '1.0.1',
 director: {
  name: 'د. حسني أحمد الجويلي',
  title: 'إستشاري العلاج الطبيعي والتقويم الحركي للعمود الفقري'
 },
 contact: {
  address: '١٧ شارع حسين شيرين - لوران - الإسكندرية',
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
 }
};
