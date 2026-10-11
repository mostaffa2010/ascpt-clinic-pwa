import type { DoctorSeniorityLevel } from '@/features/administration/types/doctorTypes';

/**
 * Canonical Therapeutic Program Model
 * Represents a recognized clinical program with patient pricing and doctor remuneration.
 */
export interface TherapeuticProgram {
  id: string;
  name: string;
  shortName?: string;
  defaultPatientPrice: number;
  juniorDoctorRate: number;
  seniorDoctorRate: number;
  defaultDoctorRate?: number;
  isActive: boolean;
  isBuiltIn?: boolean;
  description?: string;
  order?: number;
}

/**
 * Payload for creating a new custom clinical program
 */
export interface CreateProgramInput {
  id: string;
  name: string;
  shortName?: string;
  defaultPatientPrice: number;
  juniorDoctorRate: number;
  seniorDoctorRate: number;
  defaultDoctorRate?: number;
  isActive?: boolean;
  description?: string;
  order?: number;
}

/**
 * Payload for updating an existing clinical program
 */
export interface UpdateProgramInput {
  name?: string;
  shortName?: string;
  defaultPatientPrice?: number;
  juniorDoctorRate?: number;
  seniorDoctorRate?: number;
  defaultDoctorRate?: number;
  isActive?: boolean;
  description?: string;
  order?: number;
}

/**
 * Firestore document structure in clinical_options/programs
 */
export interface ProgramCatalogDoc {
  items: TherapeuticProgram[];
  updatedAt?: string;
  updatedBy?: string;
}

/**
 * Observable origin source for resolved doctor compensation rates
 */
export type ResolvedRateSource =
  | 'custom_program_rate'
  | 'legacy_flat_rate'
  | 'catalog_seniority_rate'
  | 'legacy_fallback';

/**
 * Structured resolution output for doctor session rates
 */
export interface ResolvedDoctorRate {
  rate: number;
  source: ResolvedRateSource;
  programId: string;
  doctorId?: string;
  seniorityLevel: DoctorSeniorityLevel;
}

/**
 * Diagnostic cascade source for session program resolution
 */
export type ProgramResolutionSource =
  | 'session_pricing_type'
  | 'session_program_type'
  | 'patient_program_type'
  | 'diagnosis_keyword'
  | 'special_session'
  | 'regular_fallback';

/**
 * Structured resolution output for session clinical program classification
 */
export interface ResolvedSessionProgram {
  programId: string;
  source: ProgramResolutionSource;
}
