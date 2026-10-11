/**
 * ASCPT 2.0 Session Sequence Domain Service
 *
 * Implements deterministic chronological session numbering within approval cycles.
 * Fully decoupled from Firebase and UI — 100% testable pure domain logic.
 *
 * Critical Domain Rules:
 * 1. Examinations (entryType === 'examination') are strictly EXCLUDED from cycle numbering.
 * 2. Cancelled sessions (status === 'cancelled') are strictly EXCLUDED from cycle numbering.
 * 3. Therapy sessions sort chronologically by date ascending, then creation time, then ID.
 * 4. When approval cycles exist, sessions are bucketed by cycle.startDate <= session.date.
 * 5. If no explicit cycles exist, chronological modulo rollover operates cleanly.
 */

import type { ClinicalSession } from '../types/clinicalSessionTypes';
import type {
  CycleOptions,
  ApprovalCycle,
  SessionSequenceInfo,
  PatientSequenceContext,
} from '../types/sequenceTypes';

/**
 * Deterministically compares two clinical sessions in ascending chronological order:
 * 1. date ASC
 * 2. createdAt / recordedAt ASC
 * 3. id ASC
 */
export function compareSessionsChronologicallyAsc(
  a: ClinicalSession,
  b: ClinicalSession
): number {
  const dateA = normalizeIsoDate(a.date);
  const dateB = normalizeIsoDate(b.date);
  const dComp = dateA.localeCompare(dateB);
  if (dComp !== 0) return dComp;

  const tA = a.createdAt || '';
  const tB = b.createdAt || '';
  if (tA && tB) {
    const tComp = tA.localeCompare(tB);
    if (tComp !== 0) return tComp;
  }

  return (a.id || '').localeCompare(b.id || '');
}

/**
 * Deterministically compares two clinical sessions in descending chronological order:
 * 1. date DESC
 * 2. createdAt / recordedAt DESC
 * 3. id DESC
 */
export function compareSessionsChronologicallyDesc(
  a: ClinicalSession,
  b: ClinicalSession
): number {
  return compareSessionsChronologicallyAsc(b, a);
}

/**
 * Normalizes any Arabic/English date string to standard ISO YYYY-MM-DD
 */
export function normalizeIsoDate(rawDate?: string | null): string {
  if (!rawDate) return '';
  const clean = String(rawDate).trim();
  if (clean.includes('T')) {
    return clean.split('T')[0] || '';
  }
  const match = clean.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (match && match[1] && match[2] && match[3]) {
    const y = match[1];
    const m = match[2].padStart(2, '0');
    const d = match[3].padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return clean;
}

/**
 * Sequences a patient's physical therapy sessions chronologically and assigns each session
 * its relative number and cycle index.
 */
export function sequencePatientSessionsChronologically(
  sessions: ClinicalSession[] = [],
  approvedTotal = 12,
  cycleOptions?: CycleOptions | null
): Map<string, SessionSequenceInfo> {
  // 1. Filter: Therapy sessions only (examinations and cancelled sessions NEVER consume numbering)
  const therapySessions = sessions.filter(
    (s) =>
      (s.entryType === 'session' || s.entryType === 'home_visit' || !s.entryType) &&
      s.status !== 'cancelled'
  );

  // 2. Sort chronologically ascending
  therapySessions.sort((a, b) => {
    const dateA = normalizeIsoDate(a.date);
    const dateB = normalizeIsoDate(b.date);
    const dComp = dateA.localeCompare(dateB);
    if (dComp !== 0) return dComp;

    const tA = a.createdAt || a.recordedAt || '';
    const tB = b.createdAt || b.recordedAt || '';
    if (tA && tB) {
      const tComp = tA.localeCompare(tB);
      if (tComp !== 0) return tComp;
    }

    return (a.id || '').localeCompare(b.id || '');
  });

  const total = approvedTotal > 0 ? approvedTotal : 12;
  const resultMap = new Map<string, SessionSequenceInfo>();

  // 3. Prepare explicit cycles
  let cycles: ApprovalCycle[] = [];
  if (
    cycleOptions &&
    Array.isArray(cycleOptions.approvalCycles) &&
    cycleOptions.approvalCycles.length > 0
  ) {
    cycles = [...cycleOptions.approvalCycles]
      .filter((c) => Boolean(c && c.startDate))
      .sort((a, b) =>
        normalizeIsoDate(a.startDate).localeCompare(normalizeIsoDate(b.startDate))
      );
  } else if (cycleOptions?.currentApprovalStartDate) {
    cycles = [
      {
        cycleNumber: 1,
        startDate: '1970-01-01',
        approvedSessions: total,
        _isSynthetic: true,
      },
      {
        cycleNumber: 2,
        startDate: normalizeIsoDate(cycleOptions.currentApprovalStartDate),
        approvedSessions: total,
        _isSynthetic: true,
      },
    ];
  }

  // 4. Calculate sequencing
  if (cycles.length > 0) {
    // Map each session to its corresponding cycle bucket based on date >= cycle.startDate
    const cycleBuckets: ClinicalSession[][] = cycles.map(() => []);

    for (const s of therapySessions) {
      const sDate = normalizeIsoDate(s.date);
      let matchedCycleIdx = 0;
      for (let i = cycles.length - 1; i >= 0; i--) {
        const cycle = cycles[i];
        if (!cycle) continue;
        const cStart = normalizeIsoDate(cycle.startDate);
        if (!cStart || sDate.localeCompare(cStart) >= 0) {
          matchedCycleIdx = i;
          break;
        }
      }
      const targetBucket = cycleBuckets[matchedCycleIdx];
      if (targetBucket) {
        targetBucket.push(s);
      }
    }

    // If earlier cycle buckets are empty (e.g. earlier sessions were deleted),
    // normalize cycle numbers so the first populated cycle starts at Cycle 1.
    const firstBucket = cycleBuckets[0];
    if (cycleBuckets.length >= 2 && firstBucket && firstBucket.length === 0) {
      const firstPopulatedIdx = cycleBuckets.findIndex((b) => b.length > 0);
      if (firstPopulatedIdx > 0) {
        const shift = firstPopulatedIdx;
        cycles.forEach((c, idx) => {
          c.cycleNumber = Math.max(1, idx - shift + 1);
        });
      }
    }

    let globalOverall = 0;
    cycles.forEach((c, cIdx) => {
      const cSessions = cycleBuckets[cIdx] || [];
      const cTotal = c.approvedSessions && c.approvedSessions > 0 ? c.approvedSessions : total;
      const baseCycleNum = c.cycleNumber || cIdx + 1;

      cSessions.forEach((s, idxInCycle) => {
        globalOverall++;
        const numInCycle = (idxInCycle % cTotal) + 1;
        const subCycleRollover = Math.floor(idxInCycle / cTotal);
        const effectiveCycleNum = baseCycleNum + subCycleRollover;

        const isHome = s.visitType === 'home' || s.isHomeVisit;
        const label = isHome ? 'زيارة' : 'جلسة';
        const cycleSuffix = effectiveCycleNum > 1 ? ` (دورة ${effectiveCycleNum})` : '';

        resultMap.set(s.id, {
          sessionNumber: numInCycle,
          cycleNumber: effectiveCycleNum,
          overallNumber: globalOverall,
          displayLabel: `${label} ${numInCycle} من ${cTotal}${cycleSuffix}`,
          shortLabel: `${label} ${numInCycle}${cycleSuffix}`,
        });
      });
    });
  } else {
    // Default fallback: Pure chronological modulo rollover (100% backward compatible)
    therapySessions.forEach((s, idx) => {
      const numInCycle = (idx % total) + 1;
      const cycleNum = Math.floor(idx / total) + 1;
      const isHome = s.visitType === 'home' || s.isHomeVisit;
      const label = isHome ? 'زيارة' : 'جلسة';
      const cycleSuffix = cycleNum > 1 ? ` (دورة ${cycleNum})` : '';

      resultMap.set(s.id, {
        sessionNumber: numInCycle,
        cycleNumber: cycleNum,
        overallNumber: idx + 1,
        displayLabel: `${label} ${numInCycle} من ${total}${cycleSuffix}`,
        shortLabel: `${label} ${numInCycle}${cycleSuffix}`,
      });
    });
  }

  return resultMap;
}

/**
 * Canonical Single Source of Truth for resolving a patient's session sequence.
 * Parameterized by the full patient approval configuration and all therapy sessions.
 */
export function resolvePatientSessionSequence(
  patientContext: PatientSequenceContext | null | undefined,
  sessions: ClinicalSession[]
): Map<string, SessionSequenceInfo> {
  const approvedTotal =
    patientContext?.approvedSessions && patientContext.approvedSessions > 0
      ? patientContext.approvedSessions
      : 12;

  const cycleOptions: CycleOptions = {
    currentApprovalStartDate: patientContext?.currentApprovalStartDate,
    approvalCycles: Array.isArray(patientContext?.approvalCycles)
      ? patientContext.approvalCycles
      : undefined,
  };

  return sequencePatientSessionsChronologically(sessions, approvedTotal, cycleOptions);
}

/**
 * Enriches an array of sessions with canonical numbering based on complete patient context.
 * Examinations strictly receive undefined sessionNumber and cycleNumber.
 */
export function enrichSessionsWithCanonicalSequence(
  sessions: ClinicalSession[],
  patientContext: PatientSequenceContext | null | undefined
): ClinicalSession[] {
  const seqMap = resolvePatientSessionSequence(patientContext, sessions);

  return sessions.map((s) => {
    if (s.entryType === 'examination') {
      return {
        ...s,
        sessionNumber: undefined,
        cycleNumber: undefined,
      };
    }
    const seq = seqMap.get(s.id);
    if (seq) {
      return {
        ...s,
        sessionNumber: seq.sessionNumber,
        cycleNumber: seq.cycleNumber,
      };
    }
    return s;
  });
}
