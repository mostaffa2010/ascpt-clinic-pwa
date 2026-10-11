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

## 6. Test Suite & Verification Results

All 37 test files and 317 tests pass with 0 errors:
- `src/__tests__/financeSnapshotsAndDue.test.ts` (9 tests)
- `src/__tests__/financeTransactionsApi.test.ts` (8 tests)
- `src/__tests__/financeExpensesAndDrawer.test.ts` (6 tests)
- `src/__tests__/financeAggregatorAndReports.test.ts` (5 tests)
- `src/__tests__/financeComponentsAndRbac.test.tsx` (7 tests)
- Full suite: 37 test files, 317 tests passed.
- Production build: `npm run build` succeeds cleanly.
