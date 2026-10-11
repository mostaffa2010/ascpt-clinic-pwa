import { describe, it, expect } from 'vitest';
import {
  sequencePatientSessionsChronologically,
  normalizeIsoDate,
} from '@/features/clinical/services/sessionSequenceService';
import {
  sanitizePatientCycles,
  type PatientCycleState,
} from '@/features/clinical/services/patientCycleSanitizer';
import type { ClinicalSession } from '@/features/clinical/types/clinicalSessionTypes';

function createMockSession(overrides: Partial<ClinicalSession>): ClinicalSession {
  return {
    id: `sess-${Math.random().toString(36).substring(7)}`,
    patientId: 'patient-123',
    patientName: 'أحمد علي',
    doctorId: 'doc-1',
    doctorName: 'د. سمير',
    date: '2026-05-01',
    entryType: 'session',
    status: 'completed',
    programType: 'regular',
    bodyParts: ['الركبة اليمنى'],
    bodyPartsCount: 1,
    visitType: 'clinic',
    createdAt: '2026-05-01T10:00:00.000Z',
    updatedAt: '2026-05-01T10:00:00.000Z',
    ...overrides,
  };
}

describe('Clinical Session Sequencing Service', () => {
  it('normalizes various date formats to ISO YYYY-MM-DD', () => {
    expect(normalizeIsoDate('2026-05-15')).toBe('2026-05-15');
    expect(normalizeIsoDate('2026-5-5')).toBe('2026-05-05');
    expect(normalizeIsoDate('2026-05-15T10:00:00Z')).toBe('2026-05-15');
    expect(normalizeIsoDate(null)).toBe('');
  });

  it('chronologically sequences sessions regardless of database insertion order', () => {
    const rawSessions: ClinicalSession[] = [
      createMockSession({ id: 's3', date: '2026-05-10' }),
      createMockSession({ id: 's1', date: '2026-05-01' }),
      createMockSession({ id: 's2', date: '2026-05-05' }),
    ];

    const seqMap = sequencePatientSessionsChronologically(rawSessions, 12);

    expect(seqMap.size).toBe(3);
    expect(seqMap.get('s1')?.sessionNumber).toBe(1);
    expect(seqMap.get('s1')?.cycleNumber).toBe(1);

    expect(seqMap.get('s2')?.sessionNumber).toBe(2);
    expect(seqMap.get('s2')?.cycleNumber).toBe(1);

    expect(seqMap.get('s3')?.sessionNumber).toBe(3);
    expect(seqMap.get('s3')?.cycleNumber).toBe(1);
  });

  it('strictly excludes examinations and cancelled sessions from quota consumption', () => {
    const rawSessions: ClinicalSession[] = [
      createMockSession({ id: 's1', date: '2026-05-01', entryType: 'session' }),
      createMockSession({ id: 'exam1', date: '2026-05-02', entryType: 'examination' }),
      createMockSession({ id: 's2', date: '2026-05-03', entryType: 'session' }),
      createMockSession({ id: 'sCancelled', date: '2026-05-04', entryType: 'session', status: 'cancelled' }),
      createMockSession({ id: 's3', date: '2026-05-05', entryType: 'session' }),
    ];

    const seqMap = sequencePatientSessionsChronologically(rawSessions, 12);

    // Examination is NOT given a session number
    expect(seqMap.has('exam1')).toBe(false);

    // Cancelled session is NOT given a session number
    expect(seqMap.has('sCancelled')).toBe(false);

    // Active sessions are numbered consecutively: 1, 2, 3
    expect(seqMap.get('s1')?.sessionNumber).toBe(1);
    expect(seqMap.get('s2')?.sessionNumber).toBe(2);
    expect(seqMap.get('s3')?.sessionNumber).toBe(3);
  });

  it('correctly handles multi-cycle rollover beyond the 12-session quota', () => {
    const rawSessions: ClinicalSession[] = [];
    for (let i = 1; i <= 26; i++) {
      const day = i < 10 ? `0${i}` : `${i}`;
      rawSessions.push(createMockSession({ id: `s${i}`, date: `2026-05-${day}` }));
    }

    const seqMap = sequencePatientSessionsChronologically(rawSessions, 12);

    expect(seqMap.size).toBe(26);

    // Session 12 -> Cycle 1, Session 12
    expect(seqMap.get('s12')?.cycleNumber).toBe(1);
    expect(seqMap.get('s12')?.sessionNumber).toBe(12);

    // Session 13 -> Cycle 2, Session 1
    expect(seqMap.get('s13')?.cycleNumber).toBe(2);
    expect(seqMap.get('s13')?.sessionNumber).toBe(1);

    // Session 24 -> Cycle 2, Session 12
    expect(seqMap.get('s24')?.cycleNumber).toBe(2);
    expect(seqMap.get('s24')?.sessionNumber).toBe(12);

    // Session 25 -> Cycle 3, Session 1
    expect(seqMap.get('s25')?.cycleNumber).toBe(3);
    expect(seqMap.get('s25')?.sessionNumber).toBe(1);
  });

  it('respects explicit approval cycle date boundaries when provided', () => {
    const approvalCycles = [
      {
        cycleNumber: 1,
        startDate: '2026-05-01',
        approvedSessions: 12,
      },
      {
        cycleNumber: 2,
        startDate: '2026-06-01',
        approvedSessions: 12,
      },
    ];

    const rawSessions: ClinicalSession[] = [
      createMockSession({ id: 's1', date: '2026-05-10' }),
      createMockSession({ id: 's2', date: '2026-05-20' }),
      createMockSession({ id: 's3', date: '2026-06-05' }), // falls in Cycle 2
    ];

    const seqMap = sequencePatientSessionsChronologically(rawSessions, 12, {
      currentApprovalStartDate: '2026-05-01',
      approvalCycles,
    });

    expect(seqMap.get('s1')?.cycleNumber).toBe(1);
    expect(seqMap.get('s1')?.sessionNumber).toBe(1);

    expect(seqMap.get('s2')?.cycleNumber).toBe(1);
    expect(seqMap.get('s2')?.sessionNumber).toBe(2);

    expect(seqMap.get('s3')?.cycleNumber).toBe(2);
    expect(seqMap.get('s3')?.sessionNumber).toBe(1);
  });
});

describe('Patient Cycle Sanitizer (Deletions & Rollback Parity)', () => {
  it('resets approvalCycles to empty and clears renewal date if 0 sessions remain', () => {
    const patientState: PatientCycleState = {
      id: 'patient-123',
      approvedSessions: 12,
      approvalCycles: [
        { cycleNumber: 1, startDate: '2026-05-01', approvedSessions: 12 },
        { cycleNumber: 2, startDate: '2026-06-01', approvedSessions: 12 },
      ],
      lastRenewalDate: '2026-06-01',
    };

    const result = sanitizePatientCycles(patientState, []);

    expect(result.modified).toBe(true);
    expect(result.patientUpdates?.approvalCycles).toEqual([]);
    expect(result.patientUpdates?.lastRenewalDate).toBeNull();
  });

  it('prunes orphaned renewal cycles when remaining sessions all fit in Cycle 1', () => {
    const patientState: PatientCycleState = {
      id: 'patient-123',
      approvedSessions: 12,
      approvalCycles: [
        { cycleNumber: 1, startDate: '2026-05-01', approvedSessions: 12 },
        { cycleNumber: 2, startDate: '2026-06-01', approvedSessions: 12 },
      ],
      lastRenewalDate: '2026-06-01',
    };

    // 3 sessions remain, all dated in May (Cycle 1)
    const remainingSessions: ClinicalSession[] = [
      createMockSession({ id: 's1', date: '2026-05-02' }),
      createMockSession({ id: 's2', date: '2026-05-05' }),
      createMockSession({ id: 's3', date: '2026-05-10' }),
    ];

    const result = sanitizePatientCycles(patientState, remainingSessions);

    expect(result.modified).toBe(true);
    expect(result.patientUpdates?.approvalCycles).toEqual([]);
    expect(result.patientUpdates?.lastRenewalDate).toBeNull();
  });

  it('prunes trailing empty cycle when sessions span only up to Cycle 2 of 3', () => {
    const patientState: PatientCycleState = {
      id: 'patient-123',
      approvedSessions: 12,
      approvalCycles: [
        { cycleNumber: 1, startDate: '2026-05-01', approvedSessions: 12 },
        { cycleNumber: 2, startDate: '2026-06-01', approvedSessions: 12 },
        { cycleNumber: 3, startDate: '2026-07-01', approvedSessions: 12 },
      ],
      lastRenewalDate: '2026-07-01',
    };

    // Sessions exist only in Cycle 1 and Cycle 2. Cycle 3 is empty.
    const remainingSessions: ClinicalSession[] = [
      createMockSession({ id: 's1', date: '2026-05-15' }),
      createMockSession({ id: 's2', date: '2026-06-05' }),
    ];

    const result = sanitizePatientCycles(patientState, remainingSessions);

    expect(result.modified).toBe(true);
    expect(result.patientUpdates?.approvalCycles).toHaveLength(2);
    expect(result.patientUpdates?.approvalCycles?.map((c) => c.cycleNumber)).toEqual([1, 2]);
    expect(result.patientUpdates?.lastRenewalDate).toBe('2026-06-01');
  });

  it('reports modified = false when approval cycles match existing session distribution', () => {
    const patientState: PatientCycleState = {
      id: 'patient-123',
      approvedSessions: 12,
      approvalCycles: [
        { cycleNumber: 1, startDate: '2026-05-01', approvedSessions: 12 },
        { cycleNumber: 2, startDate: '2026-06-01', approvedSessions: 12 },
      ],
      lastRenewalDate: '2026-06-01',
    };

    const remainingSessions: ClinicalSession[] = [
      createMockSession({ id: 's1', date: '2026-05-10' }),
      createMockSession({ id: 's2', date: '2026-06-05' }), // active session in cycle 2
    ];

    const result = sanitizePatientCycles(patientState, remainingSessions);

    expect(result.modified).toBe(false);
  });
});
