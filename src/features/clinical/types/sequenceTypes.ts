/**
 * ASCPT 2.0 Clinical Session Sequence & Cycle Types (Phase 6)
 */

export interface ApprovalCycle {
  cycleNumber: number;
  startDate: string; // ISO YYYY-MM-DD
  approvedSessions?: number; // Defaults to 12
  _isSynthetic?: boolean;
}

export interface CycleOptions {
  currentApprovalStartDate?: string;
  approvalCycles?: ApprovalCycle[];
}

export interface PatientSequenceContext {
  id?: string;
  approvedSessions?: number;
  currentApprovalStartDate?: string;
  approvalCycles?: ApprovalCycle[];
}

export interface SessionSequenceInfo {
  sessionNumber: number; // 1-based index within the cycle (e.g. 1..12)
  cycleNumber: number; // 1-based cycle index (1, 2, 3...)
  overallNumber: number; // 1-based lifetime session index for patient
  displayLabel: string; // e.g. "جلسة ٤ من ١٢ (دورة ٢)" or "زيارة ١ من ١٢"
  shortLabel: string; // e.g. "جلسة ٤ (دورة ٢)"
}

export interface CycleSanitizationResult {
  modified: boolean;
  patientUpdates?: {
    approvalCycles?: ApprovalCycle[];
    lastRenewalDate?: string | null;
    lastRenewedBy?: string | null;
    currentApprovalStartDate?: string;
  };
  reason?: string;
}
