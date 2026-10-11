# ASCPT 2.0 — Phase 6: Clinical Sessions & Medical Documentation Foundation

## 1. Executive Summary

Phase 6 implements the first production-grade Clinical feature slice for ASCPT 2.0: **Clinical Sessions & Medical Documentation Foundation**.
Built on top of the hardened Phase 2–5.1 foundations (React, TypeScript, TanStack Query v5, Zod, and Firebase Adapters), this phase formalizes the clinical encounter and patient medical sheet domains while strictly preserving verified legacy business behavior and calculations.

Key accomplishments:
- **Pure Domain Engine**: Decoupled chronological session sequencing (`sequencePatientSessionsChronologically`) and cycle sanitization rollback (`sanitizePatientCycles`).
- **Quota & Cycle Integrity**: Enforced 12-session quota bucketing, modulo rollover, and strict exclusion of examinations and cancelled encounters.
- **Legacy Compatibility**: Full parity with legacy Firestore session documents, field aliases (`doctor`, `doctorUid`, `sessionPricingType`, `sessionNum`), and Timestamp normalizations.
- **Bounded Queries**: All Firestore reads are strictly constrained (`limit(50)` for patient history, targeted single-date lookups for queues). Zero unbound scans or client-side filtering traps.
- **Capability-Based RBAC**: Enforced `clinical:read` and `clinical:write` permissions for Admin and Doctor roles, while preventing unauthorized access from Reception and Accounting roles.
- **Tenant Boundary Alignment**: Complies with the canonical tenant rule: One Clinic = One Firebase Project. Zero `clinicId` query parameters or database-level sharding logic.

---

## 2. Verified Legacy Clinical Behavior Preserved

Legacy clinical logic was audited in detail (`js/sessions.js`, `js/patients.js`, `js/db.js`, `tests/calculations.test.js`):
1. **Chronological Sequencing**: Regardless of creation order or database ID generation, sessions are sorted chronologically by date ascending (`date ASC, createdAt ASC, id ASC`).
2. **Quota Tracking**: In a standard cycle, patients receive 12 therapy sessions. When a session exceeds 12, it moves into Cycle 2 (Session 13 becomes Session 1 of Cycle 2).
3. **Examination vs Session Separation**:
   - `entryType === 'examination'` is an evaluative encounter. It does **not** consume a session quota number.
   - Examinations never increment session count towards renewal thresholds.
4. **Deletion Rollback Parity (`sanitizePatientCycles`)**:
   - If historical sessions are deleted and remaining session count drops to 0: all approval cycles and renewal dates are cleanly cleared.
   - If remaining sessions fit completely within Cycle 1: subsequent renewal cycles are pruned to prevent orphaned renewals.
   - If trailing renewal cycles have no assigned sessions: they are pruned and `lastRenewalDate` rolls back to the latest active cycle.
5. **Doctor Prefix Standardization**: All treating and examining doctors are dynamically formatted with the honorific prefix `د.` via `formatDoctorHonorific`.

---

## 3. Clean Domain Boundaries

ASCPT 2.0 maintains a strict separation of concerns across clinical domains:

```
┌────────────────────────────────────────────────────────┐
│                        Patients                        │
│   (Demographics, Billing Type, Approval Quota, Notes)  │
└───────────────────────────▲────────────────────────────┘
                            │
            ┌───────────────┼───────────────┐
            │                               │
┌───────────┴───────────┐       ┌───────────┴───────────┐
│     Appointments      │       │   Clinical Sessions   │
│ (Scheduling, Queue,   │       │ (Medical Encounters,  │
│  Slots, Recurring)    │       │  Sequencing, Cycles)  │
└───────────────────────┘       └───────────▲───────────┘
                                            │
                                ┌───────────┴───────────┐
                                │    Clinical Profile   │
                                │ (clinicalSheet: Dx,   │
                                │  modalities, Rx plan) │
                                └───────────────────────┘
```

- **Patients**: Master demographic record and administrative billing profile (`patients/{id}`).
- **Appointments**: Operational calendar and scheduling (`appointments/{id}`).
- **Clinical Sessions**: Specific medical encounters and physical therapy visits (`sessions/{id}`).
- **Clinical Profile**: Long-lived medical documentation and rehabilitation plan stored under `patient.clinicalSheet`.
- **Finance (Phase 7 Boundary)**: Invoices, claims, and ledgers remain distinct. Clinical sessions store payment modality metadata (`payType`, `amountPaid`) as input signals, but contain zero financial reconciliation logic.

---

## 4. Domain Models & TypeScript Interfaces

Defined under `src/features/clinical/types/`:

### Clinical Session
```typescript
export interface ClinicalSession {
  id: string;
  patientId: string;
  doctorId: string;
  doctorUid: string;
  patientName: string;
  patientPhone?: string;
  doctorName: string;
  date: string; // ISO YYYY-MM-DD
  entryType: ClinicalEntryType; // 'session' | 'examination' | 'home_visit'
  status: ClinicalSessionStatus; // 'completed' | 'cancelled'
  programType: ClinicalProgramType; // 'regular' | 'scoliosis' | 'hemiplegia' | 'quadriplegia'
  bodyParts: string[];
  bodyPartsCount: number;
  notes?: string;
  sessionNumber?: number; // 1-12 within cycle
  cycleNumber?: number; // 1, 2, 3...
  approvedSessionsTotal?: number;
  visitType: 'clinic' | 'home';
  isHomeVisit: boolean;
  batchId?: string;
  letterRef?: string;
  payType?: 'cash' | 'contract';
  insuranceName?: string;
  contractType?: string;
  amountPaid?: number;
  createdAt: string;
  updatedAt: string;
}
```

### Clinical Profile (clinicalSheet)
```typescript
export interface ClinicalProfile {
  diagnosis: string;
  affectedArea?: string;
  programType: ClinicalProgramType;
  modalities: string[];
  procedures: string[];
  exercises: string[];
  exerciseDetails?: string;
  plannedSessions?: number | string;
  doctorNotes?: string;
  lastUpdated?: string;
  updatedBy?: string;
}
```

---

## 5. Session Sequencing Algorithm & Cycle Logic

Implemented in `src/features/clinical/services/sessionSequenceService.ts`:
1. **Filtering**: Strictly isolates physical therapy sessions (`s.entryType === 'session' || s.entryType === 'home_visit'`) with status `completed` (or legacy default). Examinations and cancelled sessions are excluded from quota consumption.
2. **Chronological Sorting**: Sorts by ISO date ascending (`normalizeIsoDate(date)`), then creation timestamp, then document ID.
3. **Explicit Cycle Bucketing**: When `approvalCycles` exist on the patient, sessions are bucketed by cycle start dates.
4. **Modulo Rollover**: If no explicit cycles match, sessions rollover cleanly using integer division:
   $$\text{cycleNumber} = \lfloor(i - 1) / \text{quota}\rfloor + 1$$
   $$\text{sessionNumber} = ((i - 1) \pmod{\text{quota}}) + 1$$

---

## 6. Legacy Sanitization Parity (`sanitizePatientCycles`)

Implemented in `src/features/clinical/services/patientCycleSanitizer.ts`:
- **Scenario A (Zero sessions remain)**: If all sessions of a patient are deleted, resets `approvalCycles` to `[]` and removes `lastRenewalDate` / `lastRenewedBy`.
- **Scenario B (All remaining sessions fit in Cycle 1)**: If remaining sessions fit within Cycle 1 quota, prunes orphaned renewal cycles and resets `lastRenewalDate`.
- **Scenario C (Trailing empty cycles)**: If sessions span up to Cycle $K$ while approval cycles extend to $K+N$, prunes trailing empty cycles and resets `lastRenewalDate` to the start date of Cycle $K$.

---

## 7. Exclusion of Examinations and Cancelled Sessions

- **Examinations (`entryType === 'examination'`)**: Never consume session numbers in the 12-session quota. In the UI and reports, they display as `كشف طبي وتقييم` and do not receive session or cycle index labels.
- **Cancelled Sessions (`status === 'cancelled'`)**: Excluded from sequence counting to prevent patient quota degradation for missed appointments.

---

## 8. Zod Validation Schemas

Located in `src/features/clinical/schemas/`:
- `createClinicalSessionSchema`: Enforces required patient ID, doctor ID, ISO date, entry type, program type, visit type, and body parts array.
- `updateClinicalSessionSchema`: Allows safe partial updates (doctor, program type, body parts, notes, status).
- `clinicalProfileSchema`: Enforces diagnosis requirement (max 500 characters), therapeutic modalities, rehabilitation procedures, and exercise protocols.

---

## 9. Firestore Normalization Layer

Implemented in `normalizeClinicalSessionDocument` and `normalizeClinicalProfile`:
- Converts Firestore `Timestamp` objects (`toDate()`), numbers, or strings into ISO `YYYY-MM-DD` strings.
- Handles legacy alias resolution:
  - `doctorUid` / `doctorId` $\to$ `doctorId` & `doctorUid`
  - `doctor` / `doctorName` $\to$ formatted `doctorName` (`د.`)
  - `sessionPricingType` / `programType` $\to$ `programType`
  - `sessionNum` / `sessionNumber` $\to$ `sessionNumber`
  - `cycleNum` / `cycleNumber` $\to$ `cycleNumber`
- Rejects malformed documents missing required relationships (`id`, `patientId`, `doctorId`) with controlled `AppError` (`category: 'validation'`).

---

## 10. Bounded and Indexed Queries

All queries in `clinicalSessionApi.ts` are bounded and indexed:
1. `fetchSessionsForPatient`: `where('patientId', '==', id)` with `limit(50)`.
2. `fetchDailySessions`: `where('date', '==', dateStr)` with `limit(100)`.
3. `fetchDoctorDailySessions`: `where('date', '==', dateStr)` + `where('doctorUid', '==', doctorId)`.
4. Zero arbitrary `limit(100)` followed by client-side filtering.
5. Zero unconstrained collection scans.

---

## 11. Dynamic Doctor Sourcing

- Doctors are never hardcoded as static strings.
- Loaded dynamically from Firestore `/users` collection via `useDoctors()`.
- Standardized with Arabic honorific prefix `د.` via `formatDoctorHonorific`.

---

## 12. Friday Clinic Closure Rule

- Single-date clinical sessions registered for clinic attendance (`visitType === 'clinic'`) are rejected if scheduled on a Friday (`isFriday(date) === true`).
- Date picker and stepper controls automatically skip Fridays.
- Home visits (`visitType === 'home'`) are permitted on Fridays if medically necessary.

---

## 13. Role-Based Access Control (RBAC)

Enforced via capability-oriented checks (`usePermissions()`):
- **Admin**: Full read and write access (`clinical:read`, `clinical:write`).
- **Doctor**: Full read and write access (`clinical:read`, `clinical:write`).
- **Receptionist**: Restricted from clinical records (does not hold `clinical:read` or `clinical:write`).
- **Accountant**: Restricted from clinical records (does not hold `clinical:read` or `clinical:write`).

---

## 14. Server-Confirmed Mutations

- Mutation hooks (`useCreateClinicalSession`, `useUpdateClinicalSession`, `useDeleteClinicalSession`, `useUpdateClinicalProfile`) strictly wait for server confirmation before invalidating query caches.
- Zero blind optimistic updates on sensitive medical records.

---

## 15. UI Components Architecture

1. `ClinicalProfileCard`: Medical documentation overview with diagnosis, program type, modalities, procedures, and exercises tags.
2. `ClinicalProfileModal`: Accessible modal dialog for editing the patient's clinical sheet.
3. `SessionCard`: Chronological encounter card displaying session number, cycle index, doctor, date, body parts tags, and notes.
4. `SessionHistoryList`: Virtualized-friendly list with encounter type filtering and quick search.
5. `SessionForm`: Complete encounter recording form with dynamic doctor dropdown, date picker, body part selector, and validation.
6. `SessionDetailsModal`: Modal dialog displaying encounter details and administrative delete action.

---

## 16. Route Definitions

Registered in `src/app/router.tsx`:
- `/patients/:id/clinical` $\to$ `PatientClinicalPage` (requires `clinical:read`)
- `/patients/:id/clinical/new` $\to$ `NewSessionPage` (requires `clinical:write`)
- `/sessions` $\to$ `ClinicalQueuePage` (requires `clinical:read`)
- `/sessions/:sessionId` $\to$ `SessionDetailsPage` (requires `clinical:read`)

---

## 17. Tenant Architecture Conformance

- Conforms strictly to the SaaS deployment model: One Clinic = One Firebase Project.
- Zero `clinicId` query equality filters or routing parameters across `clinicalSessionApi.ts` and `clinicalProfileApi.ts`.

---

## 18. Verification & Test Results

All verification suites executed and passed:

1. **Unit & Domain Tests**:
   - `src/__tests__/clinicalSequence.test.ts`: 9 tests passed (100%).
   - `src/__tests__/clinicalSchemas.test.ts`: 9 tests passed (100%).
   - `src/__tests__/clinicalApi.test.ts`: 8 tests passed (100%).
   - `src/__tests__/clinicalRbac.test.ts`: 4 tests passed (100%).
   - `src/__tests__/clinicalArchitecture.test.ts`: 5 tests passed (100%).
2. **Full React Test Suite**: 24 test files, 166 tests passed (100%).
3. **Legacy Calculation Suite**: `npm run test:legacy` passed 100% (all 4 cycle rollback and doctor prefix scenarios passed).
4. **TypeScript Typecheck**: `npm run typecheck` passed with 0 errors.
5. **ESLint**: `npm run lint` passed with 0 errors and 0 warnings.
6. **Production Build**: `npm run build` completed successfully (`dist/assets/app-*.js` and PWA service worker generated).

---

## 19. Readiness Assessment for Phase 7

Phase 6 provides complete clinical encounter records, program pricing tags (`regular`, `scoliosis`, `hemiplegia`, `quadriplegia`), body parts counts, and payment modality metadata needed for Phase 7 (Finance, Invoicing & Insurance Claims).

**Status: PHASE 7 READY**
