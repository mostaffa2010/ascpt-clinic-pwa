# ASCPT 2.0 — Phase 6.1: Clinical Sessions Hardening & Historical Consistency

## 1. Executive Summary

Phase 6.1 is a focused corrective hardening phase for the ASCPT 2.0 Clinical Sessions domain.
Following the independent architecture review of Phase 6, this phase resolves critical edge cases in historical consistency, query bounding, chronological sequencing, cycle sanitization, and error handling without rewriting domain architecture or modifying production data.

Key achievements:
- **Bounded Daily Queries**: Explicit query bounding ceiling (`MAX_DAILY_CLINICAL_SESSIONS = 100`) on `fetchDailySessions` and `fetchDoctorDailySessions`, eliminating unbounded Firestore reads.
- **Complete Historical Retrieval**: Implemented cursor-paginated chunked retrieval (`fetchAllPatientTherapySessions`) using single-field index queries (`where('patientId', '==', id)`), ensuring 100% complete history retrieval without requiring composite indexes.
- **Single Source of Truth**: Unified sequencing under `resolvePatientSessionSequence` and `enrichSessionsWithCanonicalSequence`, eliminating duplicate numbering logic between sequence computation and cycle sanitization.
- **UI Presentation Slicing vs Complete Domain Resolution**: UI requests (e.g. `limitCount = 50`) receive canonical lifetime sequence numbers computed across the patient's entire historical dataset rather than resetting numbering to 1..50.
- **Robust Deterministic Ordering**: Triple tie-breaker `(date ASC, createdAt/recordedAt ASC, id ASC)` guaranteed across all sequencing algorithms.
- **Deletion Consistency & Sanitization Failure Surfacing**: Patient cycle sanitization failure during session deletion is surfaced explicitly as an `AppError` rather than silently swallowed.
- **Zero Phase 7 Contamination**: Maintained clean boundaries between Clinical, Finance, Claims, and Dues.

---

## 2. Identified Review Findings & Root Causes

| Issue | Finding in Phase 6 | Root Cause | Phase 6.1 Resolution |
| :--- | :--- | :--- | :--- |
| **Issue A** | Unbounded daily sessions query | `fetchDailySessions` and `fetchDoctorDailySessions` queried by date without a `.limit()` constraint | Enforced `limit(MAX_DAILY_CLINICAL_SESSIONS)` (100) on all daily list queries |
| **Issue B** | Arbitrary 100-session limit in patient history queries | `fetchSessionsForPatient` defaulted to `limit(100)`, causing patients with > 100 sessions to truncate history | Implemented chunked cursor-paginated `fetchAllPatientTherapySessions` |
| **Issue C** | Local sequence calculation resetting in paginated slices | Computing sequence numbers on a paginated slice reset patient session numbering to 1..50 | Resolved complete history to determine canonical sequence numbers before applying UI limit slice |
| **Issue D** | Dual sequencing logic between service and sanitizer | Duplicate rollover calculation in `sequencePatientSessionsChronologically` and `patientCycleSanitizer` | Consolidated into canonical `resolvePatientSessionSequence` engine |
| **Issue E** | Tie-breaking ambiguity on same-day sessions | Sorting only by `date` resulted in non-deterministic ordering when multiple sessions occurred on same date | Enforced deterministic 3-tuple sort: `(date, createdAt/recordedAt, id)` |
| **Issue F** | Silent swallow of cycle sanitization failure on session deletion | Session was deleted, but if patient cycle update failed, it was caught and only logged with `console.warn` | Removed `console.warn`; propagated sanitization failures as `AppError({ category: 'unknown' })` |
| **Issue G** | Potential bleeding of financial/claims concerns | Ambiguous status flags and payment handling in clinical forms | Kept clinical sessions strictly focused on clinical delivery; deferred billing/claims handoff to Phase 7 |

---

## 3. Architecture of Historical Consistency: Complete Retrieval vs UI Slicing

Clinical session numbering in ASCPT is lifetime-cumulative within approval cycles (e.g. Session 10 of Cycle 3 is Session #34 overall).
If the client queries only the most recent 50 sessions and computes sequence numbers in-memory from that slice, the numbering is corrupted:
- Session #34 would incorrectly be computed as Session #10.
- Patients undergoing long-term rehabilitation (> 100 sessions) would suffer cycle desynchronization.

### The Two-Tier Strategy:
1. **Domain Layer**: `fetchAllPatientTherapySessions(patientId)`
   - Retrieves 100% of the patient's historical therapy sessions using deterministic cursor pagination chunks of 100 records.
   - Computes canonical session numbers and cycle assignments using `resolvePatientSessionSequence`.
2. **Presentation Layer**: `fetchSessionsForPatient(patientId, limitCount = 50)`
   - Computes canonical sequence numbers against the full historical dataset.
   - Slices the sorted result to `limitCount` (e.g., 50) for fast UI rendering.
   - Result: Fast rendering with 100% correct lifetime cycle and session numbering.

```mermaid
flowchart TD
    A[Client calls fetchSessionsForPatient id, limit=50] --> B[fetchAllPatientTherapySessions id]
    B --> C[Loop: queryDocumentsWithCursor chunk=100]
    C --> D[100% Historical Sessions Assembled]
    D --> E[resolvePatientSessionSequence patientContext, allSessions]
    E --> F[enrichSessionsWithCanonicalSequence]
    F --> G[Sort Descending: date, createdAt, id]
    G --> H[Slice 0..50 for UI presentation]
    H --> I[Return enriched sessions with accurate lifetime sequence numbers]
```

---

## 4. Single Source of Truth for Session Sequencing

The function `resolvePatientSessionSequence` in `src/features/clinical/services/sessionSequenceService.ts` is now the single source of truth for all clinical sequence and cycle calculations across the entire application:

```typescript
export interface PatientSequenceContext {
  approvedSessions?: number | null;
  currentApprovalStartDate?: string | null;
  approvalCycles?: Array<Record<string, unknown>> | null;
}

export function resolvePatientSessionSequence(
  patientContext: PatientSequenceContext,
  sessions: ClinicalSession[]
): Map<string, SessionSequenceResult>;
```

### Unification Across Modules:
- **`clinicalSessionApi.ts:createClinicalSession`**: Calls `resolvePatientSessionSequence` with candidate session to determine next sequential number.
- **`clinicalSessionApi.ts:fetchSessionsForPatient`**: Calls `resolvePatientSessionSequence` via `enrichSessionsWithCanonicalSequence` to decorate records.
- **`patientCycleSanitizer.ts:sanitizePatientCycles`**: Calls `resolvePatientSessionSequence` to inspect active cycles across all therapy sessions and prune orphaned cycles upon deletion.

---

## 5. Deterministic Chronological Sorting & Tie-Breaking

To avoid non-deterministic session numbering when multiple sessions or home visits occur on the same day, all chronological operations use the standard tuple comparator:
1. **Primary**: `date` (normalized ISO `YYYY-MM-DD`, ascending)
2. **Secondary**: `createdAt` or legacy `recordedAt` (ISO timestamp or time string, ascending)
3. **Tertiary**: `id` (alphanumeric string comparison, ascending)

Exported helper comparators:
- `compareSessionsChronologicallyAsc(a, b)`
- `compareSessionsChronologicallyDesc(a, b)`

---

## 6. Safe Bounded Daily Queries (`MAX_DAILY_CLINICAL_SESSIONS = 100`)

Daily queue queries (`fetchDailySessions` and `fetchDoctorDailySessions`) now enforce a strict ceiling:

```typescript
export const MAX_DAILY_CLINICAL_SESSIONS = 100;
```

**Capacity Rationale**: The clinic physical capacity operates at $\le 60$ patients/day across 4 therapy rooms. A limit of 100 sessions per day provides ample headroom while establishing a hard boundary that prevents unbounded Firestore reads on high-volume days or during testing.

---

## 7. Cycle Sanitization Hardening & Deletion Consistency

When a session is deleted via `deleteClinicalSession`:
1. The session document is removed from Firestore.
2. If the deleted record was a therapy session or home visit, `patientDoc` is retrieved and all remaining historical therapy sessions are fetched via `fetchAllPatientTherapySessions`.
3. `sanitizePatientCycles` evaluates whether cycle rollback is required (e.g. 0 sessions remain $\rightarrow$ reset cycles; remaining sessions fit in Cycle 1 $\rightarrow$ prune renewal cycles).
4. If patient updates are required, `updateDocument('patients', patientId, ...)` is executed.
5. **Error Propagation (No Silent Swallow)**: If the patient update fails, the error is NOT swallowed or logged with `console.warn`. Instead, it throws:
   ```typescript
   throw new AppError({
     category: 'unknown',
     message: 'تم حذف الجلسة لكن تعذر تعقيم دورات المريض تلقائياً',
     originalError: sanErr,
   });
   ```

---

## 8. Isolation from Finance, Claims, and Dues

In strict compliance with architectural boundaries:
- Clinical sessions represent clinical encounter delivery and medical documentation.
- No direct mutations or calculations are performed on patient balances, doctor dues ledger, cash handoff logs, or insurance claims.
- Financial resolution, invoice generation, claims submission, and doctor commission dues belong strictly to Phase 7.

---

## 9. Legacy Compatibility & Index Safety

- **Index Safety on Spark Plan**:
  - `fetchAllPatientTherapySessions` queries `where('patientId', '==', id)` with `limit(100)` and `startAfter(lastDoc)`.
  - Because no `orderBy` constraint is added on the Firestore query, Firestore orders by `__name__` by default.
  - This utilizes Firestore's built-in single-field index on `patientId`, requiring **zero composite indexes** and avoiding Spark plan index creation failures.
  - True chronological sorting (`date`, `createdAt`, `id`) is performed deterministically in-memory.
- **Legacy Aliases Preserved**:
  - `doctorUid`, `doctor`, `doctorName`, `sessionPricingType`, `sessionNum`, and `visitType`.

---

## 10. Test Matrix & Verification Results

| Test Category | Suite / Command | Status | Notes |
| :--- | :--- | :--- | :--- |
| **Sequence Service Tests** | `src/__tests__/clinicalSequence.test.ts` | **PASS (13/13)** | Verifies tie-breaking, 240-session multi-cycle rollover, home visits, and pruning |
| **Clinical API Tests** | `src/__tests__/clinicalApi.test.ts` | **PASS (10/10)** | Verifies chunked pagination, bounded daily queries, and sanitization error surfacing |
| **Architecture Boundaries** | `src/__tests__/clinicalArchitecture.test.ts` | **PASS (6/6)** | Verifies zero direct Firebase SDK, zero clinicId filters, bounded queries, zero console.log |
| **All Vitest Suites** | `npm test -- --run` | **PASS (173/173)** | 24 test files passed with 100% success rate |
| **Legacy Compatibility** | `npm run test:legacy` | **PASS (8/8)** | Cycle renewal rollback & doctor prefix consistency verified against legacy contracts |
| **TypeScript Typecheck** | `npm run typecheck` | **PASS** | 0 type errors across whole project (`tsc --noEmit`) |
| **ESLint Validation** | `npm run lint` | **PASS** | 0 lint errors, 0 warnings |
| **Production Vite Build** | `npm run build` | **PASS** | PWA assets and bundles compiled cleanly in 5.69s |
| **Playwright E2E** | `npx playwright test` | **BROWSER PENDING** | Browser binaries not installed in Codespaces container; reported honestly |

---

## 11. Readiness Declaration for Phase 7

All architectural findings from the Phase 6 review have been completely resolved. The Clinical Sessions and Historical Consistency foundations are verified, tested, and sealed.

```text
PHASE 7 READY
```
