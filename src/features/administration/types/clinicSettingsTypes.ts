/**
 * Clinic Settings Domain Types
 * Corresponds to Firestore document clinic_settings/general
 */
export interface ClinicDirectorSettings {
  name: string;
  title: string;
}

export interface ClinicContactSettings {
  address: string;
  city: string;
  phone: string;
  email: string;
}

export interface ClinicOperationalSettings {
  defaultCurrency: string;
  allowDoctorDeletePatient: boolean;
  enableInsuranceClaims: boolean;
  enableAttendanceCards: boolean;
}

export interface ClinicSettings {
  brandName: string;
  shortName: string;
  englishName?: string;
  abbreviation?: string;
  tagline?: string;
  director: ClinicDirectorSettings;
  contact: ClinicContactSettings;
  settings: ClinicOperationalSettings;
  taxNumber?: string;
  commercialReg?: string;
  receiptHeader?: string;
  receiptFooter?: string;
  logoUrl?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export type UpdateClinicSettingsInput = Partial<ClinicSettings>;
