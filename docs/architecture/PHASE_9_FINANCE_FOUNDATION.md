# ASCPT 2.0 — Phase 9: Finance + Doctor Dues + Cash Management Foundation

## 1. Executive Summary

Phase 9 establishes the production-grade financial domain for ASCPT 2.0.
It strictly adheres to the core architectural principle:

> **«Preserve production business meaning, not production technical debt.»**

In legacy ASCPT, doctor dues and financial reports were computed retroactively on the fly from current doctor rate profiles and session counts. Any modification to a doctor's seniority level, program rates, or catalog pricing silently rewritten past financial records and prior months' earnings.

Phase 9 permanently eliminates this vulnerability by decoupling clinical events from financial transactions and attaching **immutable snapshots** (`PricingSnapshot` and `DoctorDueSnapshot`) to every posted financial event.

---

## 2. Architectural Pivot: Immutable Snapshots vs Retroactive Recalculations

| Dimension | Legacy Implementation | Phase 9 ASCPT 2.0 Architecture |
| :--- | :--- | :--- |
| **Doctor Dues** | Calculated dynamically on report load from current user doc | Frozen into `DoctorDueSnapshot` at the moment payment is posted |
| **Catalog Pricing** | Re-read or hardcoded fallback | Frozen into `PricingSnapshot` (`program_catalog` vs `manual_override`) |
| **Historical Safety** | Mutating doctor rate retroactively altered past months | Past transactions strictly immutable; historical dues never change |
| **Event Model** | Stored inside `sessions/{id}` (`amountPaid`, `payType`) | Dedicated `financial_transactions` collection with dual session sync |
| **Idempotency** | Multiple clicks could double-charge or create duplicate rows | Deterministic key `tx_session_${sessionId}` prevents duplicate charges |
| **Record Corrections** | Silent destructive document deletes | Non-destructive `status: 'voided'` with mandatory audit reason |
| **Cash Drawer** | Ad-hoc totals with untracked cash handoffs | Formal `calculateDailyCashDrawer` with custody reconciliation & handoffs |

---

## 3. Core Domain Models & Schemas

### 3.1 Immutable Pricing Snapshot
```ts
export interface PricingSnapshot {
  programId: string;
  programName: string;
  patientPrice: number;
  pricingSource: 'program_catalog' | 'legacy_compatibility' | 'manual_override';
  capturedAt: string; // ISO 8601
}
```

### 3.2 Immutable Doctor Due Snapshot
```ts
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
```

### 3.3 Financial Transaction
```ts
export interface FinancialTransaction {
  id: string; // Deterministic idempotency key: tx_session_${sessionId}
  type: 'patient_payment' | 'expense' | 'doctor_due';
  patientId?: string;
  patientName?: string;
  sessionId?: string;
  doctorId?: string;
  doctorName?: string;
  amount: number;
  paymentMethod: 'cash' | 'contract' | 'insurance' | 'bank' | 'other';
  pricingSnapshot?: PricingSnapshot;
  doctorDueSnapshot?: DoctorDueSnapshot;
  status: 'posted' | 'voided';
  date: string; // YYYY-MM-DD
  occurredAt: string;
  createdAt: string;
  createdBy: string;
  createdByName?: string;
  voidedAt?: string;
  voidedBy?: string;
  voidReason?: string;
  notes?: string;
}
```

---

## 4. Pure Business Services

1. **`calculateDoctorDue`** (`doctorDueCalculator.ts`):
   - Examination: `due = examinationRate` (flat per entry).
   - Treatment Session: `due = resolvedRate * Math.max(bodyPartsCount, 1)`.
   - Special Sessions: uses special rate cascade * bodyPartsCount.
   - Consumes Phase 8 canonical Rate Engine (`resolveDoctorRate`).

2. **`capturePricingSnapshot`** (`pricingSnapshotService.ts`):
   - Freezes catalog patient price into `PricingSnapshot`.
   - Flags source as `'program_catalog'` if matching catalog default, or `'manual_override'` if customized.

3. **`calculateDailyCashDrawer`** (`cashDrawerCalculator.ts`):
   - `expectedCash = cashPayments - cashExpenses`.
   - Non-cash payments (contract / insurance) tracked as revenue but excluded from physical drawer cash.
   - Non-cash expenses (bank / other) tracked as expenses but excluded from physical drawer cash.
   - Voided transactions strictly excluded.
   - Reconciles custody handoff difference (`actualCash - expectedCash`).

4. **`financialAggregator`** (`financialAggregator.ts`):
   - `aggregateDoctorDuesReport`: aggregates dues exclusively from snapshots across doctors and programs.
   - `aggregateMonthlyFinancialReport`: computes gross revenue, operational expenses by category, doctor dues, and net operational result.

---

## 5. Security & RBAC Scoping

- **Authentication Assertion**: Fails closed. Mutations require verified `actor.uid` and `actor.name`. Never invents fallback `admin` identity.
- **Audit Logging**: Every financial event (`postPayment`, `voidTransaction`, `createExpense`, `voidExpense`, `recordCashHandoff`) logs structured audit entries to `audit_logs`.
- **Role Visibility**:
  - `admin`: Full access to Cash Drawer, Expenses, Doctor Dues, and Monthly Financial Reports.
  - `receptionist`: Desk operations (Cash Drawer, Daily Expenses, Patient Payments).
  - `doctor`: Scoped to own doctor dues report.

---

---

## 6. Test Suite & Verification Results

All test files pass with 0 errors:
- `src/__tests__/financeSnapshotsAndDue.test.ts` (9 tests)
- `src/__tests__/financeTransactionsApi.test.ts` (8 tests)
- `src/__tests__/financeExpensesAndDrawer.test.ts` (6 tests)
- `src/__tests__/financeAggregatorAndReports.test.ts` (5 tests)
- `src/__tests__/financeComponentsAndRbac.test.tsx` (7 tests)
- `src/__tests__/financeHardening.test.ts` (12 tests)
- `src/__tests__/financeRbac.test.ts` (9 tests)
- Full suite: 39 test files, 338 tests passed.
- Production build: `npm run build` succeeds cleanly.

---

## 7. Phase 9.1 Hardening — Production Safety & Data Integrity

Phase 9.1 addressed critical architectural and data integrity blockers discovered during architecture review:

### 1. Firestore Security Rules Hardening (`firestore.rules`)
- **`financial_transactions`**: Writes restricted to `admin` and `receptionist` with schema constraints (status must be `'posted'`, valid amounts, timestamp formats). Reads restricted to `admin`, `receptionist`, and `doctor` (scoped strictly to own transactions: `resource.data.doctorId == request.auth.uid`). Deletions are forbidden.
- **`expenses`**: Restricted to `admin` and `receptionist`. Receptionist can update only to transition status to `'voided'`. Deletions forbidden.
- **`cash_handoffs`**: Document ID keyed deterministically by `dateStr`. Updates and deletions forbidden. Doctors completely forbidden.
- **RBAC**: Strictly confined to canonical roles (`admin`, `doctor`, `receptionist`). Fictional `accountant` role is not supported.

### 2. Fail-Closed Writes & Zero Silent Approximations
- Replaced `Promise.allSettled` and default catalog fallbacks with strict `Promise.all` in `postPatientPayment`.
- Fails closed immediately if doctor profile or program catalog cannot be loaded or is empty.
- Validates clinical session document existence in Firestore prior to creating financial transactions.

### 3. Session Synchronization & Deterministic Compensation
- Two-phase financial transaction write:
  1. Transaction record created with deterministic ID `tx_session_${sessionId}`.
  2. Clinical session updated with `amountPaid`, `payType`, `paymentRecordedAt`, `paymentTxId`.
- If session update fails, transaction is deterministically deleted (`deleteDocument`), compensating state and unblocking future retry attempts.

### 4. Fail-Closed Malformed Document Handling
- Replaced silent `.filter()` omission with explicit `AppError` throwing (`malformed-financial-transaction`, `malformed-clinic-expense`, `malformed-cash-handoff`).
- Reports fail closed rather than generating inaccurate or incomplete financial figures from corrupted data.

### 5. Cursor-Based Pagination & Safety Bounds
- Replaced unbounded array retrieval with deterministic cursor-based pagination loop (`queryDocumentsWithCursor`) using 100-doc chunks.
- Enforces hard safety ceiling: 50 chunks (5,000 records). Throws `financial-query-ceiling-exceeded` instead of silently truncating data or risking out-of-memory errors.

### 6. Cash Handoff Determinism & Idempotency
- Rejects conflicting confirmation attempts on the same date with `cash-handoff-already-confirmed`.
- Idempotently accepts identical re-submissions without creating duplicate writes or audit noise.

### 7. Canonical DatePicker Enforcement
- Added `allowFridays?: boolean` prop to canonical Arabic `DatePicker`.
- Completely removed native `<input type="date">` from all finance views (`FinanceOverviewPage`, `DoctorDuesReportView`, `ExpenseModal`, `RecordPaymentModal`).
- Verified zero native date inputs exist across `src/features/finance` and `src/pages/finance`.

### 8. End-to-End Clinical Session Payment Workflow
- Integrated `RecordPaymentModal` directly into `SessionDetailsPage` and `ClinicalQueuePage` (`SessionDetailsModal`).
- Renders payment status badges (`مسدد` vs `غير مسدد`) and provides authorized payment recording actions.

---

## 8. Phase 9.1.1 Hardening — Transaction Consistency & Firestore Immutability

### 1. Payment Compensation & Recovery Strategy (Blocker #1)
- **Narrowly Scoped Compensation Delete in Firestore Rules**: Rather than broad delete permissions, deletion of a financial transaction is strictly permitted ONLY when:
  1. Actor is active `admin` or `receptionist`.
  2. Actor matches `resource.data.createdBy`.
  3. Status is `'posted'`.
  4. Attached session exists in `sessions/{sessionId}`.
  5. Session document was NEVER synced with this transaction (`session.paymentTxId != transaction.id` or `paymentTxId` absent).
  Once the session is synced, deletion is permanently forbidden for all users.
- **Fail-Closed Compensation Handling**: When session sync fails during `postPatientPayment`, `deleteDocument` is awaited directly. If compensation fails, `session-sync-and-compensation-failed` is thrown rather than silently swallowed.
- **Deterministic Orphan Recovery on Retry**: If a prior payment attempt succeeded in writing the transaction but failed at session sync, a subsequent payment attempt detects that `sessionDoc.paymentTxId !== deterministicId`. It compensates by removing the orphaned transaction before creating the fresh payment, preventing false duplicate rejections.

### 2. Payment Void / Session Synchronization Behavior (Blocker #2)
- **Fail-Closed Void Session Sync**: When voiding a transaction, the session update to reverse `amountPaid` is required. If the session update fails:
  - The error is NEVER swallowed.
  - No false success audit log is written.
  - A clear `AppError` (`void-session-sync-failed`) is thrown to the caller.
- **Deterministic Reversal Reconciliation on Retry**: If `voidTransaction` is retried on an already-voided transaction whose attached session is still un-reversed (`session.amountPaid > 0`), it completes the session reversal, logs `FINANCIAL_TRANSACTION_VOID_RECONCILED`, and returns successfully. If the session is already reversed, it throws `already-voided`.
- **UI Consistency**: Session detail views verify `sessionTx?.status !== 'voided'` before displaying the session as paid.

### 3. Firestore Financial Immutability Rules (Blocker #3)
- **`financial_transactions`**:
  - Update is strictly limited to the `posted → voided` transition.
  - `diff().affectedKeys()` is constrained to `['status', 'voidedAt', 'voidedBy', 'voidReason']`.
  - Immutable business fields (id, type, amount, paymentMethod, date, occurredAt, createdAt, createdBy) cannot be modified.
  - Voided transactions can never be modified again.
- **`expenses`**:
  - Update is strictly limited to the `posted → voided` transition.
  - `diff().affectedKeys()` is constrained to `['status', 'voidedAt', 'voidedBy', 'voidReason']`.
  - Deletions are strictly forbidden (`allow delete: if false;`).
- **`cash_handoffs`**:
  - Once created, confirmed daily custody handoffs are completely immutable (`allow update: if false; allow delete: if false;`).

### 4. Known Consistency Boundary
- The client-side Firestore architecture maintains consistency through deterministic document IDs (`tx_session_${sessionId}`), strictly guarded compensation rules, idempotent retries, and observable failure states without silent errors.

---

## 9. Phase 9.1.2 Hardening — Payment Lifecycle & Safe Recovery

### 1. Problem A: Legitimate New Payment After Void
- **Permanent Audit Trail Preservation**: Historical voided transactions (`tx_session_${sessionId}`) are NEVER deleted, overwritten, or reactivated. They remain permanently in Firestore with `status: 'voided'`.
- **Sequential Attempt Identity (`tx_session_${sessionId}_${attemptIndex}`)**: When a subsequent legitimate payment is recorded for a session whose prior transaction was voided:
  - First attempt uses `tx_session_${sessionId}`.
  - Subsequent attempts after voiding advance sequentially to `tx_session_${sessionId}_2`, `_3`, etc.
  - The session updates its `paymentTxId` to the new attempt ID, records `paymentSequence: attemptIndex`, and updates `amountPaid`.
  - Both records exist simultaneously in Firestore without collision.
- **Active Duplicate Prevention**: If an active payment with `status: 'posted'` exists and is linked to the session, subsequent submissions are strictly rejected with `duplicate-financial-transaction`.
- **Session Payment State Clearance on Void**: When voiding an active payment, `voidTransaction` explicitly sets `paymentTxId: null` alongside `amountPaid: 0`, accurately reflecting unpaid status.
- **Sequential Attempt Resolution in Queries**: `fetchTransactionForSession` inspects sequential attempts when the base transaction is voided, returning the currently active posted transaction or latest attempt.

### 2. Problem B: Staff-Independent Orphan Recovery & Firestore Rules
- **Firestore Rules Hardening**: The compensation delete rule for `/financial_transactions/{txId}` permits deletion by any active authorized staff member (`isAdmin() || isReceptionist()`) when `type == 'patient_payment'`, `status == 'posted'`, linked session exists in `sessions`, and `session.paymentTxId != transaction.id`. The restrictive `createdBy == request.auth.uid` condition was removed so Receptionist B or Admin can recover or compensate an un-synced payment left by Receptionist A.
- **Explicit Recovery API (`recoverOrphanedPayment`)**:
  - Validates actor is an authenticated Admin or Receptionist (`permission` error if doctor or unauthorized).
  - Verifies transaction exists, is malformed-free, has `status == 'posted'`, and linked session exists with unsynced status (`paymentTxId != transaction.id`).
  - Completes session synchronization non-destructively (`amountPaid`, `payType`, `paymentRecordedAt`, `paymentTxId`).
  - Records `FINANCIAL_PAYMENT_RECOVERY_COMPLETED` audit log with details of both original creator and recovering staff member.
  - Operates fail-closed: if session sync fails, no false success audit log is written.
- **Implicit Recovery / Compensation in `postPatientPayment`**:
  - If an un-synced orphan is encountered during a fresh payment attempt, any authorized staff member cleanly compensates (deletes) the uncompleted transaction and posts the new payment document.

---

## 10. Phase 9.1.3 Alignment — Finance Firestore Compensation Rule Alignment

### 1. Alignment of Compensation Deletion Rule in `firestore.rules`
- The narrowly scoped compensation deletion rule under `/financial_transactions/{txId}` is confirmed and aligned:
  ```rules
  allow delete: if isUserActive() && (isAdmin() || isReceptionist()) &&
    resource.data.type == 'patient_payment' &&
    resource.data.status == 'posted' &&
    resource.data.sessionId is string &&
    exists(/databases/$(database)/documents/sessions/$(resource.data.sessionId)) &&
    (
      !('paymentTxId' in get(/databases/$(database)/documents/sessions/$(resource.data.sessionId)).data) ||
      get(/databases/$(database)/documents/sessions/$(resource.data.sessionId)).data.paymentTxId != resource.data.id
    );
  ```
- **Staff-Independent Recovery & Compensation**: The rule strictly omits `resource.data.createdBy == request.auth.uid`. A valid un-synced orphan created by Receptionist A can be safely compensated/deleted by Receptionist B or an Admin.
- **Strict Invariant Protection**:
  - Requires authenticated active user with role `admin` or `receptionist`.
  - Transaction type must be exactly `patient_payment`.
  - Transaction status must be exactly `posted`.
  - Linked clinical session must exist and must NOT have this transaction as active payment (`paymentTxId != resource.data.id`).
  - Denied for: doctors, unauthenticated requests, synchronized payments, voided transactions, expenses, doctor dues, missing sessions.
- **Comprehensive Verification Suite**: Automated verification across Tests A through I in `src/__tests__/financePaymentLifecycle.test.ts` and `src/__tests__/financeTransactionConsistency.test.ts`.




