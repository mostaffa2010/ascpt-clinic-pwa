import type {
  PatientBilling,
  PatientGender,
  ContractType,
} from '../schemas/patientSchemas';

/**
 * Canonical Domain Patient Model
 *
 * This is the application-facing patient domain model used across React
 * components, hooks, and UI pages. It is independent of Firestore-specific
 * storage representations (e.g. Timestamps, legacy property names).
 */
export interface Patient {
  id: string;
  clinicId?: string; // Optional business/deployment metadata (not a security boundary)
  name: string;
  phone: string;
  displayPhone: string;
  age?: number | null;
  gender: PatientGender;
  address?: string;
  billing: PatientBilling;

  // Insurance & Contract Details
  insuranceCompany?: string;
  contractType?: ContractType | null;
  approvedSessions?: number | null;
  approvedBodyParts?: number | null;
  currentApprovalStartDate?: string;
  approvalCycles?: Array<Record<string, unknown>>;
  lastRenewalDate?: string;
  lastRenewedBy?: string;
  insuranceApprovalNo?: string;

  // Clinical Summary & Assignment
  diagnosis?: string;
  affectedArea?: string;
  bodyParts?: string[];
  doctor?: string;
  doctorUid?: string;
  examiningDoctor?: string;
  examiningDoctorUid?: string;
  lastTreatingDoctor?: string;
  lastTreatingDoctorUid?: string;
  programType?: string;
  notes?: string;

  // Preserved Extension Data (Evaluation sheets, etc. to prevent loss on edit)
  clinicalSheet?: Record<string, unknown>;

  // Audit Metadata (Canonical ISO-8601 strings)
  createdAt: string;
  createdBy?: string;
  updatedAt: string;
  updatedBy?: string;
  lastUpdatedAt?: string;
  lastUpdatedBy?: string;
}

export interface PatientFilterState {
  search?: string;
  billing?: 'all' | PatientBilling;
  contractType?: 'all' | ContractType;
}

export interface PatientListResult {
  patients: Patient[];
  totalLoaded: number;
}
