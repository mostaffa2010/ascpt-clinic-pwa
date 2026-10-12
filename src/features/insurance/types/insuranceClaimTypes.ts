/**
 * Canonical Insurance Claims Domain Types for ASCPT 2.0.
 *
 * Models insurance claims submitted to healthcare funds, TPAs, and syndicates
 * for clinical sessions rendered to insured patients.
 */

export type ClaimStatus =
  | 'draft'             // Claim created, editable, not yet finalized
  | 'submitted'         // Finalized and submitted to insurance company (legacy: 'pending')
  | 'approved'          // Claim approved by company awaiting settlement
  | 'partially_settled' // Claim partially settled with remaining balance (legacy: 'partial')
  | 'settled'           // Claim fully settled
  | 'rejected'          // Claim rejected by insurer
  | 'voided';           // Claim canceled / voided

export interface ClaimSessionItem {
  id: string; // Session document ID
  date: string; // YYYY-MM-DD
  doctorName?: string;
  recordedAt?: string;
  isHomeVisit?: boolean;
  sessionNumber?: number | null;
  cycleNumber?: number | null;
}

export interface ClaimPatientItem {
  claimItemId: string;
  patientId: string;
  patientName: string;
  patientPhone?: string;
  insuranceMembershipNo?: string;
  insuranceApprovalNo?: string;
  attendedSessions: ClaimSessionItem[];
  sessionCount: number;
  sessionRate: number;
  evalFee?: number;
  sessionsCost: number;
  total: number;
  notes?: string;
}

export interface InsuranceClaim {
  id: string;
  claimCode: string; // e.g. CLM-2610-01
  companyName: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  claimDate: string; // YYYY-MM-DD
  taxNumber?: string;
  defaultSessionRate?: number;
  defaultEvalFee?: number;

  totalPatients: number;
  totalSessions: number;
  totalAmount: number; // Gross billed amount

  // Settlement reconciliation state
  settledAmount: number; // Cumulative net cash/bank settled
  deductions: number; // Cumulative insurer deductions/cuts
  remainingAmount: number; // totalAmount - (settledAmount + deductions)
  deductionReason?: string;
  settledDate?: string; // Date of latest settlement
  settlementIds?: string[]; // IDs of linked settlements

  status: ClaimStatus;
  patientsData: ClaimPatientItem[];

  // Audit trail
  createdAt: string; // ISO 8601
  createdBy: string; // Actor UID
  createdByName?: string;
  submittedAt?: string;
  submittedBy?: string;
  updatedAt?: string;
  updatedBy?: string;
  voidedAt?: string;
  voidedBy?: string;
  voidReason?: string;
  notes?: string;
}

export interface CreateInsuranceClaimInput {
  idempotencyKey?: string;
  companyName: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  claimDate: string; // YYYY-MM-DD
  taxNumber?: string;
  defaultSessionRate?: number;
  defaultEvalFee?: number;
  patientsData: ClaimPatientItem[];
  notes?: string;
}

export interface UpdateClaimStatusInput {
  claimId: string;
  status: ClaimStatus;
  reason?: string;
}

export interface VoidInsuranceClaimInput {
  claimId: string;
  reason: string;
}

export interface InsuranceClaimFilters {
  companyName?: string;
  status?: ClaimStatus | 'all';
  startDate?: string;
  endDate?: string;
  searchQuery?: string;
}
