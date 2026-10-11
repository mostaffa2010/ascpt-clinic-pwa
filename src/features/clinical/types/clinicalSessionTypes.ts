/**
 * ASCPT 2.0 Clinical Session Domain Types (Phase 6)
 *
 * Distinguishes:
 * - 'session': Physical therapy treatment session (participates in cycle numbering)
 * - 'examination': Clinical intake / doctor evaluation (excluded from cycle numbering)
 * - 'home_visit': Specialized home visit session
 */

import type { ClinicalProgramType } from './clinicalProfileTypes';

export type ClinicalEntryType = 'session' | 'examination' | 'home_visit';

export type ClinicalSessionStatus = 'completed' | 'cancelled';

export interface ClinicalSession {
  // Canonical Identifiers
  id: string;
  patientId: string;
  doctorId: string; // Canonical treating/examining doctor identity

  // Denormalized Snapshots (Read optimization only, not identity)
  patientName: string;
  patientPhone?: string;
  doctorName: string; // Standardized with "د." prefix
  doctorUid?: string; // Compatibility field mirroring doctorId

  // Clinical Details
  date: string; // ISO YYYY-MM-DD
  entryType: ClinicalEntryType;
  status: ClinicalSessionStatus;
  programType: ClinicalProgramType;
  bodyParts: string[]; // Anatomical treatment regions
  bodyPartsCount: number; // Derived: bodyParts.length
  notes?: string;

  // Recurrence / Cycle Information (Undefined for examinations)
  sessionNumber?: number; // 1-based relative number within cycle (e.g. 1..12)
  cycleNumber?: number; // 1-based cycle index
  approvedSessionsTotal?: number; // Total approved in this cycle (default 12)

  // Visit Type
  visitType: 'clinic' | 'home';
  isHomeVisit?: boolean;
  batchId?: string; // For home visit package batches
  letterRef?: string; // Reference for home visit insurance letters

  // Financial / Insurance Boundary Metadata (Read-only / compatibility snapshot)
  payType?: 'cash' | 'contract';
  insuranceName?: string;
  contractType?: string;
  amountPaid?: number;
  isPreSettled?: boolean;

  // Audit Metadata
  createdAt: string;
  createdBy?: string;
  updatedAt: string;
  updatedBy?: string;
  recordedAt?: string; // Legacy HH:mm time
  lastEditedAt?: string;
}

export interface CreateClinicalSessionInput {
  patientId: string;
  doctorId: string;
  date: string; // YYYY-MM-DD
  entryType: ClinicalEntryType;
  programType?: ClinicalProgramType;
  bodyParts?: string[];
  notes?: string;
  visitType?: 'clinic' | 'home';
  payType?: 'cash' | 'contract';
  insuranceName?: string;
  contractType?: string;
  amountPaid?: number;
  letterRef?: string;
  batchId?: string;
}

export interface UpdateClinicalSessionInput {
  doctorId?: string;
  programType?: ClinicalProgramType;
  bodyParts?: string[];
  notes?: string;
  status?: ClinicalSessionStatus;
}

export interface ClinicalSessionFilterState {
  patientId?: string;
  doctorId?: string;
  date?: string;
  entryType?: ClinicalEntryType | 'all';
  status?: ClinicalSessionStatus | 'all';
  visitType?: 'clinic' | 'home' | 'all';
  search?: string;
}
