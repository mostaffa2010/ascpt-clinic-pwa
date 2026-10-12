# ASCPT 2.0 — Phase 10: Insurance, Claims & Settlements Foundation

## 1. Architectural Mission & Objective

Phase 10 implements the clean-slate domain foundation for **Insurance, Claims & Settlements** in the ASCPT React rewrite.

In the legacy application (`js/claims.js`, `js/db.js`), insurance claims were stored with loose schema guarantees, un-reconciled financial side-effects, and client-side mutable calculations.

Phase 10 models the canonical financial flow:

```text
Clinical Session
      ↓
Insurance Claim (CLM-YYMM-XX)
      ↓
Insurance Settlement (set_*)
      ↓
Financial Transaction (tx_settlement_*)
      ↓
Cash Drawer / Monthly Financial Reporting
```

The implementation preserves the verified production business semantics while eliminating legacy financial technical debt.

---

## 2. Canonical Domain Models & Collections

### 2.1 Insurance Claim (`insurance_claims`)
- **Document ID**: `claim_${timestamp}_${rand}`
- **Claim Code**: Deterministic sequence `CLM-YYMM-XX` (e.g. `CLM-2610-01`).
- **Attributes**:
  - `companyName`: Name of the syndicate or insurance entity.
  - `startDate`, `endDate`, `claimDate`: Target period and document issuance date.
  - `taxNumber`: Optional tax registration.
  - `totalPatients`: Aggregate patient count.
  - `totalSessions`: Aggregate attended session count.
  - `totalAmount`: Gross billed amount to the insurer.
  - `settledAmount`: Cumulative net funds collected.
  - `deductions`: Cumulative non-covered cuts or penalties.
  - `remainingAmount`: `totalAmount - (settledAmount + deductions)`.
  - `status`: Canonical lifecycle state (`draft` | `submitted` | `approved` | `partially_settled` | `settled` | `rejected` | `voided`).
  - `patientsData`: Itemized array of patients, approval numbers, session counts, rates, evaluation fees, and totals.
  - `settlementIds`: Linked settlement document IDs.
  - Audit timestamps and actor identities.

### 2.2 Insurance Settlement (`insurance_settlements`)
- **Document ID**: `set_${timestamp}_${rand}`
- **Attributes**:
  - `claimId` & `claimCode`: Linked claim (if settled against an issued claim batch).
  - `companyName`: Insurance entity.
  - `claimPeriod`: Cohort or billing period description.
  - `settlementDate`: Date payment was collected.
  - `paymentMethod`: `'bank'` | `'cash'` | `'other'`.
  - `grossAmount`: Gross claim value cleared.
  - `deductions`: Deductions applied by insurer (validated `deductions <= grossAmount`).
  - `deductionReason`: Mandatory explanation whenever `deductions > 0`.
  - `netAmount`: `grossAmount - deductions` (actual funds collected).
  - `referenceNumber`: Check number or bank transaction ID.
  - `status`: `'posted'` | `'voided'`.
  - `financialTransactionId`: Deterministic `tx_settlement_${settlementId}`.
  - Audit trail (`createdAt`, `createdBy`, `voidedAt`, `voidedBy`, `voidReason`).

### 2.3 Financial Transaction Integration (`financial_transactions`)
- **Type**: Extended with `'insurance_settlement'`.
- **Amount**: Exactly equals `netAmount`.
- **Payment Method**: `'cash'` (credited to physical daily cash drawer) or `'bank'` / `'other'` (credited to bank / monthly revenue).
- **Idempotency Key**: Deterministic `tx_settlement_${settlementId}`.
- **Fail-Closed Compensation**: If writing settlement or updating parent claim fails after posting the financial transaction, the financial transaction is rolled back.

---

## 3. Claim Lifecycle & Legal Transitions

The claim lifecycle follows a strict state transition graph enforced in `claimLifecycleEngine.ts`:

- `draft` → `submitted`, `voided`
- `submitted` → `approved`, `partially_settled`, `settled`, `rejected`, `voided`
- `approved` → `partially_settled`, `settled`, `rejected`, `voided`
- `partially_settled` → `settled`, `voided`
- `rejected` → `submitted`, `voided`
- `settled` → `voided` (terminal; can only be voided with audit reason)
- `voided` → Terminal (no subsequent transitions permitted).

Reversals like `settled` → `draft` or `voided` → `submitted` are strictly rejected.

---

## 4. Cash Drawer & Financial Reporting Integration

1. **Daily Cash Drawer (`calculateDailyCashDrawer`)**:
   - `expectedCash = cashPayments + cashInsuranceSettlements - cashExpenses`.
   - Cash received from insurance settlements is physically in the reception cash box and must be accounted for in the end-of-day handoff.
   - Non-cash insurance settlements (bank transfer/check) are recorded in the summary (`nonCashInsuranceSettlements`) but do not alter the physical drawer count.

2. **Monthly Financial Report (`aggregateMonthlyFinancialReport`)**:
   - `grossIncome` includes all active `'insurance_settlement'` transactions.
   - `insuranceIncome` tracks net collected insurance revenue.
   - `netOperationalResult = grossIncome - totalCombinedExpenses`.

---

## 5. Firestore Security Rules

1. `/insurance_settlements/{settlementId}`:
   - Creation restricted to active Admin and Receptionist with `status: 'posted'`.
   - Update restricted strictly to transitioning from `posted` to `voided`, with immutable financial fields (`grossAmount`, `netAmount`, `companyName`) protected.
   - Deletion is permanently forbidden (`allow delete: if false;`).

2. `/insurance_claims/{claimId}`:
   - Read allowed for active authenticated staff.
   - Creation and status updates restricted to Admin and Receptionist.
   - Deletion restricted to Admin and strictly allowed only if the claim has never had settlements applied (`settledAmount == 0`).

---

## 6. Verification and Test Suite

- **Unit and Domain Tests**:
  - `src/__tests__/insuranceClaims.test.ts`: Claim code generation (`CLM-YYMM-XX`), calculation services, schema validation, legacy status normalization, status transitions, bounded pagination, deletion and void protection.
  - `src/__tests__/insuranceSettlements.test.ts`: Settlement schemas, deduction constraints, over-settlement prevention, claim balance reconciliation, fail-closed financial transactions, voiding and rollback, physical cash drawer integration, monthly revenue reporting.
- **Suite Results**:
  - 43 test files passed (408 total tests).
  - TypeScript typecheck passed (`tsc --noEmit`).
  - ESLint verification passed (0 errors, 0 warnings).
  - Production build passed (`vite build`).

---

## 7. Phase 10.1 — Consistency, Recovery & Claim Integrity Hardening

Phase 10.1 hardens the insurance architecture against concurrency, partial failures, and data tampering:

1. **Atomic Concurrency-Safe Claim Sequencing**:
   - Sequential claim codes (`CLM-YYMM-XX`) are allocated via Firestore transactions on `/meta/claims_counter_{YYMM}` using `runInTransaction`.
   - Baseline discovery establishes the counter if not present, preventing collisions or race conditions under concurrent submissions.

2. **Fail-Closed Settlement Consistency & Recovery**:
   - Financial transactions are posted with deterministic IDs `tx_settlement_${settlementId}`.
   - Compensation deletion on financial transactions is permitted ONLY if writing the settlement document fails.
   - If the settlement document is committed but claim balance reconciliation fails, the settlement is NOT marked as success, nor is the financial transaction deleted. Instead, an explicit `claim-reconciliation-failed` error is thrown, leaving the settlement in a clean state that can be recovered.
   - `recoverInsuranceSettlementReconciliation(settlementId, actor)` enables any authorized Admin or Receptionist (independent of `createdBy`) to retry and complete the reconciliation.

3. **Strict Idempotency**:
   - Creating a settlement with an existing `idempotencyKey` checks for an existing settlement and returns it idempotently without generating duplicate financial records.
   - Retrying against a voided settlement is strictly rejected.

4. **Fail-Closed Malformed Document Handling**:
   - `fetchClaims` and `fetchSettlements` reject malformed or corrupt Firestore documents with typed `AppError` (`malformed-insurance-claim` / `malformed-insurance-settlement`), preventing silent corruption or phantom omission.

5. **Firestore Security Rule Hardening**:
   - `/insurance_claims/{claimId}`: Enforces immutability on `id`, `claimCode`, `companyName`, `totalAmount`, `createdAt`, `createdBy`. Reconciliations can only modify balance counters (`settledAmount`, `deductions`, `remainingAmount`, `settlementIds`).
   - `/financial_transactions/{txId}`: Compensation deletion for `insurance_settlement` transactions is strictly guarded by `!exists(/databases/$(database)/documents/insurance_settlements/$(resource.data.settlementId))`. Once the settlement document exists, deletion is permanently blocked.
