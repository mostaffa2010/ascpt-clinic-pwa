/**
 * ASCPT 2.0 Patient Cycle Sanitization Domain Service
 *
 * Automatically sanitizes and rolls back patient approval cycles based on actual remaining sessions.
 * Prevents orphaned / sticky renewal cycles when historical sessions are deleted or cancelled.
 *
 * Critical Business Rules:
 * 1. If 0 therapy sessions remain:
 *    - Reset approvalCycles to []
 *    - Delete lastRenewalDate and lastRenewedBy
 * 2. If all remaining sessions belong cleanly to Cycle 1:
 *    - Multi-cycle structure is orphaned -> prune approvalCycles to []
 *    - Reset lastRenewalDate and lastRenewedBy
 *    - Set currentApprovalStartDate to patient creation date or earliest session date
 * 3. If remaining sessions populate up to Cycle K (< total cycles in approvalCycles):
 *    - Prune trailing empty cycles (keep only cycleNumber <= K)
 *    - Update currentApprovalStartDate and lastRenewalDate to the last remaining cycle's startDate
 * 4. Deleting an examination NEVER alters therapy cycles or triggers cycle changes.
 */

import type { ClinicalSession } from '../types/clinicalSessionTypes';
import type { ApprovalCycle, CycleSanitizationResult } from '../types/sequenceTypes';
import {
  sequencePatientSessionsChronologically,
  normalizeIsoDate,
} from './sessionSequenceService';

export interface PatientCycleState {
  id: string;
  createdAt?: string;
  approvedSessions?: number;
  currentApprovalStartDate?: string;
  lastRenewalDate?: string;
  lastRenewedBy?: string;
  approvalCycles?: ApprovalCycle[];
}

export function sanitizePatientCycles(
  patient: PatientCycleState,
  remainingSessions: ClinicalSession[] = []
): CycleSanitizationResult {
  if (!patient || typeof patient !== 'object') {
    return { modified: false };
  }

  // 1. Filter remaining therapy sessions only (examinations and cancelled sessions do not affect cycles)
  const therapySessions = remainingSessions.filter(
    (s) =>
      (s.entryType === 'session' || s.entryType === 'home_visit' || !s.entryType) &&
      s.status !== 'cancelled'
  );

  // Case 1: Zero therapy sessions exist for this patient
  if (therapySessions.length === 0) {
    const hasExistingCycles =
      Array.isArray(patient.approvalCycles) && patient.approvalCycles.length > 0;
    const hasRenewalDate = Boolean(patient.lastRenewalDate || patient.lastRenewedBy);

    if (hasExistingCycles || hasRenewalDate) {
      return {
        modified: true,
        patientUpdates: {
          approvalCycles: [],
          lastRenewalDate: null,
          lastRenewedBy: null,
        },
        reason: 'Zero sessions remain; all approval cycles and renewal dates reset.',
      };
    }
    return { modified: false };
  }

  // Case 2: Patient has remaining sessions and multi-cycle approval configuration
  const approvedTotal = patient.approvedSessions ? Number(patient.approvedSessions) : 12;
  const hasMultiCycles =
    Array.isArray(patient.approvalCycles) && patient.approvalCycles.length > 1;
  const hasExplicitRenewal = Boolean(patient.lastRenewalDate || hasMultiCycles);

  if (hasExplicitRenewal && hasMultiCycles && patient.approvalCycles) {
    const seqMap = sequencePatientSessionsChronologically(therapySessions, approvedTotal, {
      currentApprovalStartDate: patient.currentApprovalStartDate,
      approvalCycles: patient.approvalCycles,
    });

    const activeCycleNumbers = new Set<number>();
    therapySessions.forEach((s) => {
      const seq = seqMap.get(s.id);
      if (seq?.cycleNumber) {
        activeCycleNumbers.add(seq.cycleNumber);
      } else if (s.cycleNumber) {
        activeCycleNumbers.add(s.cycleNumber);
      }
    });

    const maxActiveCycle =
      activeCycleNumbers.size > 0 ? Math.max(...Array.from(activeCycleNumbers)) : 1;

    // Subcase 2a: All remaining sessions belong cleanly to Cycle 1
    if (maxActiveCycle === 1 && patient.approvalCycles.length > 1) {
      const earliestSessionDate =
        therapySessions[0]?.date ? normalizeIsoDate(therapySessions[0].date) : '';
      const fallbackStart =
        patient.createdAt?.substring(0, 10) || earliestSessionDate || new Date().toISOString().substring(0, 10);

      return {
        modified: true,
        patientUpdates: {
          approvalCycles: [],
          lastRenewalDate: null,
          lastRenewedBy: null,
          currentApprovalStartDate: fallbackStart,
        },
        reason: 'All remaining sessions belong to Cycle 1; orphaned renewal cycles pruned.',
      };
    }

    // Subcase 2b: Trailing cycles are empty (e.g. cycles 3 & 4 empty after deleting cycle 3/4 sessions)
    if (maxActiveCycle < patient.approvalCycles.length) {
      const remainingCycles = patient.approvalCycles.filter(
        (c) => (c.cycleNumber || 1) <= maxActiveCycle
      );
      const lastRemainingCycle = remainingCycles[remainingCycles.length - 1];

      return {
        modified: true,
        patientUpdates: {
          approvalCycles: remainingCycles,
          currentApprovalStartDate:
            lastRemainingCycle?.startDate || patient.currentApprovalStartDate,
          lastRenewalDate:
            lastRemainingCycle?.startDate || patient.lastRenewalDate,
        },
        reason: `Pruned empty trailing cycles beyond Cycle ${maxActiveCycle}.`,
      };
    }
  }

  return { modified: false };
}
