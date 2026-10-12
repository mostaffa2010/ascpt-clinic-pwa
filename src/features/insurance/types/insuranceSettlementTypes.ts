/**
 * Canonical Insurance Settlements Domain Types for ASCPT 2.0.
 *
 * Models payments collected from insurance entities against submitted claims,
 * creating corresponding financial transactions and reconciling claims.
 */

export type SettlementPaymentMethod = 'cash' | 'bank' | 'other';

export interface InsuranceSettlement {
  id: string; // Deterministic or Firestore ID e.g. set_claim_{claimId}_{sequence}
  claimId?: string; // Optional linked claim ID
  claimCode?: string; // e.g. CLM-2610-01
  companyName: string;
  claimPeriod: string; // e.g. "فترة 2026-05-01 إلى 2026-05-31" or "2026-05"
  settlementDate: string; // YYYY-MM-DD
  paymentMethod: SettlementPaymentMethod;

  grossAmount: number; // Gross amount of claim cleared
  deductions: number; // Non-covered cuts or penalties
  deductionReason?: string; // Required if deductions > 0
  netAmount: number; // grossAmount - deductions (actual funds received)

  referenceNumber?: string; // Check number, bank transaction reference
  notes?: string;

  status: 'posted' | 'voided';
  financialTransactionId?: string; // ID of posted FinancialTransaction

  // Audit trail
  createdAt: string; // ISO 8601
  createdBy: string; // Actor UID
  createdByName?: string;
  voidedAt?: string;
  voidedBy?: string;
  voidReason?: string;
}

export interface RecordInsuranceSettlementInput {
  claimId?: string;
  companyName: string;
  claimPeriod: string;
  settlementDate: string; // YYYY-MM-DD
  paymentMethod: SettlementPaymentMethod;
  grossAmount: number;
  deductions: number;
  deductionReason?: string;
  referenceNumber?: string;
  notes?: string;
  idempotencyKey?: string;
}

export interface VoidInsuranceSettlementInput {
  settlementId: string;
  reason: string;
}

export interface InsuranceSettlementFilters {
  companyName?: string;
  startDate?: string;
  endDate?: string;
  paymentMethod?: SettlementPaymentMethod | 'all';
  status?: 'posted' | 'voided' | 'all';
}
