import type { DoctorSeniorityLevel } from '@/features/administration/types/doctorTypes';
import type { ResolvedRateSource } from '@/features/programs/types/programTypes';
import type { ClinicalEntryType } from '@/features/clinical/types/clinicalSessionTypes';

/**
 * Immutable snapshot of therapeutic program pricing captured at the time of a financial event.
 * Eliminates the legacy vulnerability where editing catalog prices changes historical records.
 */
export type PricingSource =
  | 'program_catalog'
  | 'legacy_compatibility'
  | 'manual_override';

export interface PricingSnapshot {
  programId: string;
  programName: string;
  patientPrice: number;
  pricingSource: PricingSource;
  capturedAt: string; // ISO 8601
}

/**
 * Immutable snapshot of doctor remuneration captured at the time of a financial event.
 * Eliminates the legacy vulnerability where updating a doctor's profile rates retroactively
 * mutates historical monthly reports and past doctor dues.
 */
export interface DoctorDueSnapshot {
  doctorId: string;
  doctorName: string;
  seniorityLevel: DoctorSeniorityLevel;
  rateSource: ResolvedRateSource;
  programId: string;
  programName: string;
  baseRate: number;
  bodyPartsCount: number; // >= 1
  calculatedDue: number; // baseRate * Math.max(bodyPartsCount, 1) or examinationRate
  entryType: ClinicalEntryType;
  examinationRate?: number;
  capturedAt: string; // ISO 8601
}

/**
 * Canonical Financial Transaction Model for ASCPT 2.0.
 * Decouples what happened clinically (ClinicalSession) from what happened financially.
 */
export type TransactionType = 'patient_payment' | 'expense' | 'doctor_due' | 'insurance_settlement';

export type PaymentMethod =
  | 'cash'
  | 'contract'
  | 'insurance'
  | 'bank'
  | 'other';

export type TransactionStatus = 'posted' | 'voided';

export interface FinancialTransaction {
  id: string; // Deterministic idempotency key e.g. tx_session_{sessionId} or tx_settlement_{settlementId}
  type: TransactionType;
  patientId?: string;
  patientName?: string;
  sessionId?: string;
  doctorId?: string;
  doctorName?: string;
  claimId?: string;
  companyName?: string;
  settlementId?: string;
  referenceNumber?: string;

  amount: number;
  paymentMethod: PaymentMethod;

  pricingSnapshot?: PricingSnapshot;
  doctorDueSnapshot?: DoctorDueSnapshot;

  status: TransactionStatus;
  date: string; // YYYY-MM-DD (target business date)
  occurredAt: string; // ISO 8601
  createdAt: string; // ISO 8601
  createdBy: string; // Actor UID
  createdByName?: string; // Actor display name

  // Voiding / Correction trail
  voidedAt?: string;
  voidedBy?: string;
  voidReason?: string;

  notes?: string;
}

/**
 * Input for recording a patient payment associated with a clinical session
 */
export interface PostPatientPaymentInput {
  patientId: string;
  patientName: string;
  sessionId: string;
  doctorId: string;
  doctorName: string;
  amount: number;
  paymentMethod: 'cash' | 'contract' | 'insurance';
  date: string; // YYYY-MM-DD
  programId?: string;
  bodyPartsCount?: number;
  isSpecial?: boolean;
  entryType?: ClinicalEntryType;
  notes?: string;
}

/**
 * Input for voiding a posted financial transaction
 */
export interface VoidTransactionInput {
  transactionId: string;
  reason: string;
}

/**
 * Input for recovering an uncompleted / orphaned financial transaction
 */
export interface RecoverOrphanedPaymentInput {
  transactionId: string;
}

/**
 * Operational Expense Model
 */
export type ExpenseCategory =
  | 'مستلزمات طبية'
  | 'صيانة'
  | 'فواتير ومرافق'
  | 'بوفيه ونظافة'
  | 'إيجار'
  | 'أخرى';

export interface ClinicExpense {
  id: string;
  amount: number;
  category: ExpenseCategory | string;
  description: string;
  paymentMethod: 'cash' | 'bank' | 'other';
  date: string; // YYYY-MM-DD
  status: TransactionStatus;
  occurredAt: string; // ISO 8601
  createdAt: string; // ISO 8601
  createdBy: string;
  createdByName?: string;

  // Voiding / Correction trail
  voidedAt?: string;
  voidedBy?: string;
  voidReason?: string;
  notes?: string;
}

export interface CreateExpenseInput {
  amount: number;
  category: ExpenseCategory | string;
  description: string;
  paymentMethod: 'cash' | 'bank' | 'other';
  date: string; // YYYY-MM-DD
  notes?: string;
}

export interface VoidExpenseInput {
  expenseId: string;
  reason: string;
}

/**
 * Daily Cash Drawer custody & reconciliation
 */
export interface CashHandoff {
  id: string; // YYYY-MM-DD
  date: string; // YYYY-MM-DD
  expectedCash: number;
  actualCash: number;
  difference: number; // actualCash - expectedCash
  handedBy: string; // User display name
  handedByUid: string; // User UID
  time: string; // HH:mm
  handedAt: string; // ISO 8601
  notes?: string;
  status: 'confirmed' | 'pending';
}

export interface RecordCashHandoffInput {
  date: string; // YYYY-MM-DD
  actualCash: number;
  notes?: string;
}

export interface CashDrawerSummary {
  date: string; // YYYY-MM-DD
  cashPayments: number; // Sum of patient cash payments
  cashExpenses: number; // Sum of cash expenses
  expectedCash: number; // cashPayments + cashInsuranceSettlements - cashExpenses
  contractPayments: number; // Revenue tracked, not in physical drawer
  insurancePayments: number; // Insurance intake, not in physical drawer
  cashInsuranceSettlements?: number; // Cash received from insurance settlements
  nonCashInsuranceSettlements?: number; // Non-cash insurance settlements (bank/check)
  totalTransactionsCount: number;
  handoffStatus: 'open' | 'handed_over';
  handoff?: CashHandoff;
}

/**
 * Doctor Due Reporting Models
 */
export interface DoctorDueProgramBreakdown {
  count: number;
  totalDues: number;
}

export interface DoctorDueSummaryItem {
  doctorId: string;
  doctorName: string;
  seniorityLevel: DoctorSeniorityLevel;
  sessionCount: number;
  examinationCount: number;
  totalDues: number;
  programBreakdown: Record<string, DoctorDueProgramBreakdown>;
}

export interface DoctorDuesReport {
  doctorId?: string; // Optional if querying single doctor
  doctorName?: string;
  startDate: string;
  endDate: string;
  totalSessions: number;
  totalExaminations: number;
  totalDues: number;
  doctors: DoctorDueSummaryItem[];
}

/**
 * Monthly Operational Financial Aggregation
 */
export interface MonthlyFinancialReport {
  year: number;
  month: number;
  monthString: string; // YYYY-MM

  // Gross Income
  grossIncome: number;
  cashIncome: number;
  contractIncome: number;
  insuranceIncome: number;
  totalPaidSessions: number;

  // Operational Expenses
  operationalExpensesTotal: number;
  expensesByCategory: Record<string, number>;

  // Doctor Dues
  totalDoctorDues: number;
  doctorDuesBreakdown: DoctorDueSummaryItem[];

  // Operational Summary
  totalCombinedExpenses: number; // operationalExpensesTotal + totalDoctorDues
  netOperationalResult: number; // grossIncome - totalCombinedExpenses
}
