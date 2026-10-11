# ASCPT 2.0 — Business Management Domain Audit
## Finance + Therapeutic Programs + Administration

> **Status:** Production Architecture Audit (Read-Only Specification)  
> **Source of Truth:** Legacy Production Codebase (`main` branch)  
> **Target Version:** ASCPT 2.0 Clean Architecture  
> **Date:** October 2026  

---

## 1. Executive Summary

This audit establishes the definitive, implementation-ready architectural specification for the business management sub-systems of ASCPT:
1. **Domain A:** Finance & Accounting
2. **Domain B:** Therapeutic Programs & Pricing Catalogs
3. **Domain C:** Administration & Center Management

### 1.1 Methodology & Scope
The findings in this document were extracted directly from the production legacy codebase (`main` branch) by auditing:
- Firestore security rules (`firestore.rules`)
- Production client managers (`js/finance.js`, `js/audit.js`, `js/clinic-config.js`, `js/roles.js`, `js/db.js`, `js/sessions.js`, `js/claims.js`)
- Privileged backend serverless APIs (`api/admin/users.js`)
- Unit and calculation test suites (`tests/calculations.test.js`, `tests/clinical-programs.test.js`)

### 1.2 Core Architectural Discoveries
1. **No Separate Transaction or Ledger Collection:**  
   Patient payments are stored directly inside individual session documents (`sessions/{sessionId}.amountPaid` and `payType`). The legacy system contains no independent transaction, ledger, invoice, or receivable collection. Patient "balance" in the UI refers exclusively to remaining authorized sessions within an insurance approval cycle, never a monetary credit/debt ledger.
2. **Ephemeral, Unpersisted Doctor Dues:**  
   Doctor dues are **not saved on session documents** and no doctor settlement records exist in Firestore. All doctor dues are calculated dynamically on-the-fly during financial report generation by evaluating the doctor's current profile rate against the session's program and body parts count. **A change to a doctor's profile rate retroactively mutates historical monthly financial reports.**
3. **Strict Three-Role RBAC:**  
   The application enforces exactly three roles: `admin`, `doctor`, and `receptionist`. There is **no accountant role**. Client-side user creation and deletion are strictly blocked by Firestore security rules and mediated exclusively by the `/api/admin/users` Vercel Serverless Function using the Firebase Admin SDK with transactional compensation and rollback.
4. **Therapeutic Programs Catalog with Fallback Resolution:**  
   Programs are maintained in `clinical_options/programs`. The built-in `'regular'` program is protected and cannot be deleted or deactivated. If a session lacks an explicit program identifier, a multi-tier fallback cascade resolves the program through patient defaults, diagnostic keyword heuristics, and finally the built-in program baseline.
5. **End-of-Day Cash Drawer Handoff:**  
   Daily cash drawer custody is calculated from the day's cash sessions, cash insurance settlements, and daily expenses, and is snapshotted into `cash_handoffs/{dateStr}` upon staff handover.

---

## 2. Finance Domain: Entity Model & Data Storage

The production finance domain operates on a single-entry cash-flow tracking pattern rather than double-entry accounting. It relies on four primary Firestore collections and one sub-document configuration.

```
Firestore Root
├── sessions/ {sessionId}
│     ├── date: "YYYY-MM-DD"
│     ├── amountPaid: number
│     ├── payType: "cash" | "contract" | "insurance"
│     ├── sessionPricingType: string (programId)
│     ├── bodyPartsCount: number
│     ├── isSpecial: boolean
│     ├── isPreSettled: boolean
│     └── therapistUid: string
│
├── expenses/ {expenseId}
│     ├── date: "YYYY-MM-DD"
│     ├── category: string
│     ├── amount: number
│     ├── notes: string
│     ├── createdBy: string
│     └── createdAt: Timestamp
│
├── insurance_settlements/ {settlementId}
│     ├── claimId: string
│     ├── companyName: string
│     ├── claimPeriod: string
│     ├── settlementDate: "YYYY-MM-DD"
│     ├── paymentMethod: "cash" | "bank" | "check"
│     ├── grossAmount: number
│     ├── deductions: number
│     ├── deductionReason: string
│     ├── netAmount: number
│     ├── createdBy: string
│     └── createdAt: Timestamp
│
├── cash_handoffs/ {YYYY-MM-DD}
│     ├── date: "YYYY-MM-DD"
│     ├── netCash: number
│     ├── time: "HH:mm"
│     ├── handedBy: string
│     ├── handedByUid: string
│     └── updatedAt: Timestamp
│
└── insurance_claims/ {claimId}
      ├── companyName: string
      ├── month: number
      ├── year: number
      ├── totalSessions: number
      ├── grossAmount: number
      ├── expectedAmount: number
      ├── status: "pending" | "settled" | "partial"
      ├── settledAmount: number
      ├── settlementId: string
      └── updatedAt: Timestamp
```

### 2.1 Collection Schemas & Field Invariants

#### `sessions` (Financial Attributes)
- `amountPaid`: `number` (non-negative float). Actual currency received from the patient at session intake.
- `payType`: `'cash' | 'contract' | 'insurance'`. Categorizes the intake source.
- `sessionPricingType`: `string`. Program catalog identifier (e.g., `'regular'`, `'scoliosis'`, `'hemiplegia'`).
- `bodyPartsCount`: `number` (integer $\ge 1$, default $1$). Direct multiplier for doctor dues and multi-site therapy.
- `isSpecial`: `boolean`. Flag indicating non-standard session terms.
- `isPreSettled`: `boolean`. Flag used when insurance sessions were pre-paid or settled upfront.

#### `expenses`
- Document ID: Auto-generated Firestore ID.
- `date`: `string` in format `YYYY-MM-DD`.
- `category`: `string` (must match configured categories or `'أخرى'`).
- `amount`: `number` (strictly positive float).
- `notes`: `string` (optional descriptive notes).
- `createdBy`: `string` (User display name or email).
- `createdAt`: `Timestamp` (Firestore server timestamp).

#### `insurance_settlements`
- Document ID: Auto-generated Firestore ID.
- `claimId`: `string` (Foreign key referencing `insurance_claims/{claimId}`).
- `companyName`: `string` (Insurance provider name).
- `claimPeriod`: `string` (e.g. `'2026-05'`).
- `settlementDate`: `string` in format `YYYY-MM-DD`.
- `paymentMethod`: `'cash' | 'bank' | 'check'`. If `'cash'`, net settlement directly increases the daily physical drawer cash.
- `grossAmount`: `number` (Billed amount approved).
- `deductions`: `number` (Withheld amount / penalty / disallowed items).
- `netAmount`: `number` ($\text{grossAmount} - \text{deductions}$).
- `deductionReason`: `string` (Mandatory if `deductions > 0`).
- `createdBy`: `string` (Admin/staff identifier).
- `createdAt`: `Timestamp`.

#### `cash_handoffs`
- Document ID: Deterministic `YYYY-MM-DD` string matching the target shift date.
- `date`: `string` (`YYYY-MM-DD`).
- `netCash`: `number` (Physical cash calculated in drawer at time of custody shift).
- `time`: `string` (`HH:mm`).
- `handedBy`: `string` (Staff display name relinquishing custody).
- `handedByUid`: `string` (Staff UID).
- `updatedAt`: `Timestamp`.

### 2.2 Lack of Double-Entry Ledger
The legacy architecture does not maintain debit/credit ledgers, journal entries, or balance sheet accounts. Revenues and expenses are computed entirely by running client-side aggregate loops over collection queries filtered by date range.

---

## 3. Finance Domain: Patient Payments & Receipts

### 3.1 Payment Intake & Storage Mechanics
1. **Intake Timing:** Payments are collected during session intake or registration.
2. **Coupling:** The payment is saved directly into the session document. There is no `payments` subcollection or top-level `transactions` collection.
3. **Payment Types:**
   - `'cash'`: Patient paid physical cash at reception. Included in daily drawer cash.
   - `'contract'`: Patient covered under corporate contract or agreement. Excluded from physical cash drawer; tracked as receivable or billed periodically.
   - `'insurance'`: Patient covered under formal medical insurance. Handled through claims batching.

### 3.2 Receipts & Proof of Payment
- Receipts are generated purely on the client side via the browser print subsystem using `window.print()` and CSS print stylesheets (`css/print.css`).
- No immutable server-side receipt number sequence exists. Receipt numbers are derived either from the session's auto-generated document ID or client-rendered timestamps.
- Clinic branding, receipt header, receipt footer, and tax information are pulled dynamically from `clinic_settings/general` cached in `localStorage`.

### 3.3 Patient "Balance" Clarification
In the legacy codebase (e.g. `js/patients.js`, `js/reception.js`):
$$\text{Patient Balance} \equiv \text{Remaining Sessions in Current Cycle / Package}$$
There is **no monetary patient debt tracking**. If a patient pays partial cash for a session, the reception either enters the actual cash received in `amountPaid` or records notes in `s.notes`. The system does not maintain an accounts receivable ledger per patient.

---

## 4. Finance Domain: Doctor Dues & Remuneration Architecture

### 4.1 Remuneration Calculation Formula
Doctor dues are determined per completed session according to the following mathematical rules:

For standard clinical sessions:
$$\text{Doctor Due} = \max(1, \text{bodyPartsCount}) \times \text{resolveDoctorRate}(\text{docObj}, \text{programId})$$

For examination entries (`entryType === 'examination'`):
$$\text{Doctor Due} = \text{docObj.examinationRate} \mathbin{\Vert} \text{DEFAULT\_EXAMINATION\_RATE}$$

### 4.2 Ephemeral Calculation vs Storage Invariant
Doctor dues are **never written to the `sessions` collection**.
- When generating daily or monthly financial reports, the client fetches all sessions matching the date criteria, fetches all doctor user records, and executes `calculateDoctorSessionDues(session, doctorUser, clinicalProgramsCatalog)`.
- **Critical Side Effect:** If an administrator edits a doctor's shift rate, seniority level, or custom program rate today, **all historical monthly reports recalculated for previous months will display the new rate**, altering past financial records.

### 4.3 Doctor Rate Resolution Hierarchy
The resolution function `resolveDoctorRate(docObj, progId)` executes a strict 3-tier precedence cascade:

```mermaid
flowchart TD
    Start(["resolveDoctorRate(docObj, progId)"]) --> CheckCustom{"1. Custom Rate in docObj?<br/>customProgramRates[progId]"}
    CheckCustom -- "Found (> 0)" --> UseCustom["Return customProgramRates[progId]"]
    CheckCustom -- "Not Found" --> CheckLegacyField{"1b. Legacy Flat Field?<br/>(e.g. regularSessionRate)"}
    
    CheckLegacyField -- "Found (> 0)" --> UseLegacy["Return flat legacy rate"]
    CheckLegacyField -- "Not Found" --> CheckCatalog{"2. Program in Catalog?<br/>clinical_options/programs"}
    
    CheckCatalog -- "Found" --> CheckSeniority{"docObj.seniorityLevel"}
    CheckSeniority -- "'senior'" --> SeniorCascade["Return seniorDoctorRate<br/>|| defaultDoctorRate<br/>|| juniorDoctorRate"]
    CheckSeniority -- "'junior' or undefined" --> JuniorCascade["Return juniorDoctorRate<br/>|| defaultDoctorRate<br/>|| seniorDoctorRate"]
    
    CheckCatalog -- "Not Found" --> HardcodedFallback["3. Hardcoded Legacy Fallback Constants<br/>regular: 50 (senior) / 40 (junior)<br/>scoliosis: 80, hemiplegia: 60"]
```

### 4.4 Shifts & Hours Linkage
Doctor remuneration is strictly **piece-rate (per session / per body part)**. Shift schedules (`shiftStart`, `shiftEnd`, `workingDays`) are used exclusively for calendar slot booking and receptionist awareness; they have zero bearing on salary calculations.

---

## 5. Finance Domain: Expenses & Cash Drawer Handoff

### 5.1 Expense Management
- Stored in `expenses` collection.
- Standard categories defined in `CLINIC_CONFIG.expenseCategories`:
  1. `مستلزمات طبية` (Medical Supplies)
  2. `صيانة` (Maintenance & Repairs)
  3. `فواتير ومرافق` (Utilities & Bills)
  4. `بوفيه ونظافة` (Hospitality & Cleaning)
  5. `إيجار` (Rent)
  6. `أخرى` (Miscellaneous)
- Validation: `amount` must be a positive float; `date` must conform to `YYYY-MM-DD`.

### 5.2 Daily Cash Drawer Calculation
The physical net cash expected in the clinic safe/drawer at any point during a business day is computed as:

$$\text{Net Drawer Cash} = \sum_{\text{day}} \text{Sessions Cash} + \sum_{\text{day}} \text{Cash Insurance Settlements} - \sum_{\text{day}} \text{Expenses}$$

Where:
- $\sum_{\text{day}} \text{Sessions Cash} = \sum \{ s.\text{amountPaid} \mid s.\text{date} = \text{targetDate} \land s.\text{payType} = \text{'cash'} \}$
- $\sum_{\text{day}} \text{Cash Insurance Settlements} = \sum \{ set.\text{netAmount} \mid set.\text{settlementDate} = \text{targetDate} \land set.\text{paymentMethod} = \text{'cash'} \}$
- $\sum_{\text{day}} \text{Expenses} = \sum \{ e.\text{amount} \mid e.\text{date} = \text{targetDate} \}$

### 5.3 Cash Handoff Workflow
1. The receptionist on duty reviews the drawer glance summary in the reception/finance view.
2. Clicking "تسليم الخزينة" (Hand off Safe) opens a confirmation modal displaying the calculated `netCash`.
3. Submitting writes or updates `cash_handoffs/{targetDate}` recording:
   - `netCash`: The exact snapshot amount.
   - `time`: Local 24-hour time string (`HH:mm`).
   - `handedBy`: Current user display name.
   - `handedByUid`: Current user UID.
   - `updatedAt`: Server timestamp.
4. If a handoff record already exists for the day, the UI displays the handover status as locked/handed over.

---

## 6. Finance Domain: Insurance Settlements & Deductions

### 6.1 Insurance Lifecycle & Claims Linkage
1. **Accumulation:** Sessions with `payType === 'insurance'` accumulate under the patient's insurance contract.
2. **Claim Batching:** At month-end, the receptionist/admin batches sessions into an `insurance_claims` document with `status: 'pending'`, `grossAmount`, and `totalSessions`.
3. **Settlement Processing:** When the insurance company pays, the user opens `openSettleClaimModal` in `js/finance.js`.

### 6.2 Settlement Execution (`saveInsuranceSettlement`)
When an insurance settlement is saved:
1. An immutable record is created in `insurance_settlements`:
   - `grossAmount`: Billed amount approved by the insurer.
   - `deductions`: Financial penalties, non-covered services, or administrative cuts.
   - `netAmount`: $\text{grossAmount} - \text{deductions}$.
   - `deductionReason`: Required justification text if `deductions > 0`.
   - `paymentMethod`: `'cash' | 'bank' | 'check'`.
2. The linked document `insurance_claims/{claimId}` is updated:
   - If `deductions === 0`: `status = 'settled'`.
   - If `deductions > 0`: `status = 'partial'`.
   - `settledAmount = netAmount`.
   - `settlementId = newSettlementDoc.id`.
   - `updatedAt = serverTimestamp()`.
3. **Cash Drawer Impact:**
   - If `paymentMethod === 'cash'`, `netAmount` is incorporated into the daily physical cash drawer for `settlementDate`.
   - If `paymentMethod === 'bank'` or `'check'`, the amount is excluded from the physical cash drawer but accounted for in the monthly revenue report.

---

## 7. Finance Domain: Financial Reports & Calculations

### 7.1 Daily Financial Report (`loadDailyReport`)
The daily report inspects a single date (`YYYY-MM-DD`):
- **Inputs:** `sessions` where `date == targetDate`, `expenses` where `date == targetDate`, `insurance_settlements` where `settlementDate == targetDate`.
- **Calculations:**
  - Cash revenue from sessions: $\sum s.\text{amountPaid}$ where `payType == 'cash'`.
  - Contract intake: $\sum s.\text{amountPaid}$ where `payType == 'contract'`.
  - Insurance intake: $\sum s.\text{amountPaid}$ where `payType == 'insurance'`.
  - Cash insurance settlements: $\sum set.\text{netAmount}$ where `paymentMethod == 'cash'`.
  - Total daily expenses: $\sum e.\text{amount}$.
  - Expected drawer cash: $\text{Cash Sessions} + \text{Cash Settlements} - \text{Expenses}$.
- **Doctor Dues Breakdown:** For each doctor who performed sessions that day, the report aggregates total sessions completed and calculates their daily piece-rate earnings on-the-fly.

### 7.2 Monthly Financial Report (`loadMonthlyReport`)
The monthly report aggregates an entire calendar month (`YYYY-MM-01` to `YYYY-MM-31`):
- **Gross Revenue:**
  $$\text{Total Gross Income} = \sum \text{Session Income} + \sum \text{Settled Insurance Net Amounts}$$
- **Doctor Salaries Total:**
  $$\text{totalAllDoctorsSalaries} = \sum_{d \in \text{Doctors}} \sum_{s \in \text{Sessions}_d} \text{calculateDoctorSessionDues}(s, d, \text{programs})$$
- **Total Operational Expenses:**
  $$\text{totalOperationalExpenses} = \sum_{e \in \text{Expenses}} e.\text{amount}$$
- **Total Combined Expenses:**
  In the monthly summary, doctor salaries are dynamically injected into the expense breakdown as an aggregate category:
  $$\text{Total Expenses} = \text{totalOperationalExpenses} + \text{totalAllDoctorsSalaries}$$
- **Net Clinic Profit:**
  $$\text{Net Profit} = \text{Total Gross Income} - \text{Total Expenses}$$

### 7.3 Admin Dashboard Cockpit (3-Card Summary)
The admin home view renders three summary KPI cards:
1. **إجمالي الدخل (Total Income):** All session payments + insurance settlements received this month.
2. **إجمالي المصروفات (Total Expenses):** Operational expenses + computed doctor salaries for the month.
3. **صافي الأرباح (Net Profit):** Income minus expenses. Color-coded (green if $> 0$, red if $< 0$).

---

## 8. Therapeutic Programs: Catalog & Definition Architecture

### 8.1 Catalog Storage & Schema
The therapeutic programs master catalog is stored in Firestore under:
`clinical_options/programs`
Containing an array field `items`:

```typescript
interface ProgramDefinition {
  id: string;                  // Unique slug (e.g. "regular", "scoliosis", "hemiplegia")
  name: string;                // Arabic display name (e.g. "علاج طبيعي عادي")
  defaultPatientPrice: number; // Recommended standard patient fee
  juniorDoctorRate: number;    // Baseline piece-rate for junior doctors
  seniorDoctorRate: number;    // Baseline piece-rate for senior doctors
  defaultDoctorRate: number;   // Fallback rate if seniority not set
  isActive: boolean;           // Whether available for new sessions
  isBuiltIn?: boolean;         // Protected system program (true for "regular")
  description?: string;        // Optional clinical description
}
```

### 8.2 Built-in Program Protection
- The program with `id === 'regular'` is marked `isBuiltIn: true`.
- In `js/audit.js`, the program management UI explicitly prevents deleting or deactivating `'regular'`. It serves as the unremovable baseline for all sessions where no other program is specified.

---

## 9. Therapeutic Programs: Doctor Seniority & Custom Rate Resolution

### 9.1 Seniority Levels
Doctors in ASCPT have a `seniorityLevel` stored on their `users/{uid}` profile:
- `'senior'`: Senior Physiotherapist.
- `'junior'`: Junior / Assistant Physiotherapist (default).

### 9.2 Rate Precedence Rules in Detail
When resolving a doctor's rate for a program `progId`:
1. **Doctor Custom Rate (`customProgramRates[progId]`):**  
   If the doctor user document contains a numeric value $> 0$ in `customProgramRates[progId]`, that value is returned immediately.
2. **Legacy Flat Field Compatibility:**  
   If no custom map exists, the system checks legacy profile properties:
   - `progId === 'regular'` $\to$ `regularSessionRate`
   - `progId === 'scoliosis'` $\to$ `scoliosisRate`
   - `progId === 'hemiplegia'` $\to$ `hemiplegiaRate`
   - `progId === 'quadriplegia'` $\to$ `quadriplegiaRate`
3. **Catalog Seniority Rate:**  
   If the program exists in `clinical_options/programs`:
   - If `seniorityLevel === 'senior'`:
     $$\text{rate} = \text{seniorDoctorRate} \mathbin{\Vert} \text{defaultDoctorRate} \mathbin{\Vert} \text{juniorDoctorRate}$$
   - If `seniorityLevel === 'junior'` or undefined:
     $$\text{rate} = \text{juniorDoctorRate} \mathbin{\Vert} \text{defaultDoctorRate} \mathbin{\Vert} \text{seniorDoctorRate}$$
4. **Hardcoded Legacy Fallbacks (`CLINIC_CONFIG.doctorRates`):**  
   If the catalog is unreachable or does not contain `progId`:
   - Regular: 50 (senior) / 40 (junior)
   - Scoliosis: 80
   - Hemiplegia: 60
   - Quadriplegia: 60
   - Default: 40

---

## 10. Therapeutic Programs: Session Program Type Resolution Logic

When evaluating historical or newly created sessions, `resolveSessionProgram(session, patient, catalog)` applies a four-step diagnostic heuristic:

```mermaid
flowchart TD
    S1["1. session.sessionPricingType"] -->|Defined?| Ret1["Return session.sessionPricingType"]
    S1 -->|No| S2["2. session.programType"]
    S2 -->|Defined?| Ret2["Return session.programType"]
    S2 -->|No| S3["3. patient.programType"]
    S3 -->|Defined?| Ret3["Return patient.programType"]
    S3 -->|No| S4["4. Keyword Scan on:<br/>• patient.clinicalSheet.diagnosis<br/>• patient.affectedArea<br/>• session.notes"]
    
    S4 -->|Matches "جنف" / "اعوجاج" / "scoliosis"| ProgScoliosis["Return 'scoliosis'"]
    S4 -->|Matches "شلل نصفي" / "hemiplegia" / "stroke"| ProgHemi["Return 'hemiplegia'"]
    S4 -->|Matches "شلل رباعي" / "quadriplegia" / "tetraplegia"| ProgQuad["Return 'quadriplegia'"]
    S4 -->|Matches "ضمور" / "cp" / "cerebral palsy"| ProgCP["Return 'cp'"]
    S4 -->|No keyword match| Def["Return 'regular'"]
```

This guarantees backward compatibility for thousands of legacy sessions that were recorded without explicit program dropdown selections.

---

## 11. Administration Domain: Staff Lifecycle & Role Architecture

### 11.1 RBAC Roles & Permissions Matrix
The legacy system defines exactly three roles in `js/roles.js`. **There is no dedicated accountant role.**

| Capability | `admin` | `doctor` | `receptionist` |
| :--- | :---: | :---: | :---: |
| Access Admin & Audit Settings | Yes | No | No |
| User Provisioning & Deletion | Yes | No | No |
| Doctor Rate & Seniority Editing | Yes | No | No |
| Edit Clinic Settings & Branding | Yes | No | No |
| View Monthly Profit & Doctor Salaries | Yes | No | No |
| Add Operational Expenses | Yes | No | Yes |
| Record Daily Cash Drawer Handoff | Yes | No | Yes |
| Settle Insurance Claims | Yes | No | Yes |
| Create/Edit Sessions & Payments | Yes | Yes (restricted) | Yes |
| View Assigned Appointments | Yes | Yes (own) | Yes (all) |
| Clinical Medical Documentation | Yes | Yes | No |

### 11.2 User Provisioning Flow & Serverless Architecture
Under `firestore.rules`:
```
match /users/{userId} {
  allow read: if isAuthenticated();
  allow create, delete: if false; // STRICTLY FORBIDDEN FROM CLIENT
  allow update: if isAdmin() || isSelf(userId);
}
```
Client applications cannot create or delete users. All user provisioning is mediated by `/api/admin/users.js` (Vercel Serverless Function running Firebase Admin SDK).

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Admin Browser
    participant API as /api/admin/users (Vercel Function)
    participant Auth as Firebase Auth (Admin SDK)
    participant FS as Firestore (Admin SDK)

    Admin->>API: POST /api/admin/users (Bearer Token + User Data)
    API->>API: Verify caller token has role === 'admin'
    API->>Auth: auth.createUser({ email, password, displayName })
    Auth-->>API: Created User (uid)
    API->>FS: users/{uid}.set({ role, seniorityLevel, shift, ... })
    alt Firestore write fails
        API->>Auth: auth.deleteUser(uid) [Compensating Rollback]
        API-->>Admin: 500 Error (Cleaned up)
    else Firestore write succeeds
        API-->>Admin: 201 Created { uid, email, role }
    end
```

### 11.3 User Deactivation & Deletion
- **Deactivation (PATCH):** Updates `users/{uid}.active = false` and revokes refresh tokens via `auth.revokeRefreshTokens(uid)`.
- **Deletion (DELETE):** Deletes the Firestore document and calls `auth.deleteUser(uid)`. If either operation fails, compensation logic attempts to restore consistency.

---

## 12. Administration Domain: Shift, Scheduling & Doctor Rate Management

### 12.1 Shift & Scheduling Fields on `users/{uid}`
- `workingDays`: `number[]` or `string[]` (Days of week doctor is present in clinic).
- `shiftStart`: `string` in 24h format (e.g. `'14:00'`).
- `shiftEnd`: `string` in 24h format (e.g. `'21:00'`).
- `maxPatientsPerShift`: `number` (optional capacity constraint).
- **Purpose:** Used by the reception appointment scheduler to prevent booking appointments outside the doctor's declared working hours.

### 12.2 Doctor Rate Management
Administrators configure doctor rates in `js/audit.js` via the "تعديل الشفت والنسبة" (Edit Shift & Rates) modal:
- Seniority toggle: Junior (`junior`) vs Senior (`senior`).
- Examination Rate (`examinationRate`): Flat payout for initial assessments.
- Custom Rates Map (`customProgramRates`): Program-specific overrides.
- Changes are persisted to `users/{uid}` and logged in `audit_logs`.

---

## 13. Administration Domain: Clinic Settings & Dynamic Branding

### 13.1 Storage & Sync Architecture
- Stored at `clinic_settings/general`.
- Whenever clinic settings are saved via `DB.saveClinicSettings()`, the system performs an atomic batch or transaction:
  1. Writes the new settings to `clinic_settings/general`.
  2. Increments `meta/syncVersion.settingsVersion` by 1.
- **Client Cache:** The client stores branding settings in `localStorage` (`clinic_branding_settings`). During application bootstrap, the client reads `meta/syncVersion`. If `settingsVersion` has not changed, the cached branding is used, saving Firestore read operations.

### 13.2 Configurable Settings Schema
- `clinicName`: Arabic legal or trade name.
- `tagline`: Subtitle or clinical specialization description.
- `phone`: Contact telephone / WhatsApp.
- `address`: Physical address displayed on invoices and receipts.
- `taxNumber`: Commercial tax registration number.
- `commercialReg`: Commercial register number.
- `receiptHeader`: Custom greeting or instructions at top of receipt.
- `receiptFooter`: Legal disclaimer, return policy, or clinic terms.
- `logoUrl`: Storage download URL for the clinic emblem.

---

## 14. Audit Trail & Compliance Architecture

### 14.1 Audit Log Schema (`audit_logs/{id}`)
```typescript
interface AuditLogEntry {
  action: string;             // e.g. "USER_CREATE", "EXPENSE_ADD", "CLAIM_SETTLE", "SETTINGS_UPDATE"
  performedBy: string;        // Display name of user
  performedByUid: string;     // Firebase Auth UID
  timestamp: Timestamp;       // Firestore server timestamp
  details: {
    targetId?: string;
    targetType?: string;
    before?: Record<string, unknown>;
    after?: Record<string, unknown>;
    description?: string;
  };
  ip?: string;                // Client IP (when mediated by serverless API)
}
```

### 14.2 Log Lifecycle & Security
- Under `firestore.rules`:
  ```
  match /audit_logs/{logId} {
    allow read: if isAdmin();
    allow create: if isAuthenticated();
    allow update, delete: if false; // STRICT IMMUTABILITY
  }
  ```
- Logs are strictly append-only. No client or admin can alter an existing audit log.
- In `js/audit.js`, the admin interface provides pagination (`limit(50)`) and filtering by action type.

---

## 15. Cross-Cutting Financial Invariants & Edge Cases

### 15.1 Body Parts Multiplier (`bodyPartsCount`)
When a patient undergoes therapy across multiple distinct anatomical sites in a single session (e.g. bilateral knee rehabilitation):
- `bodyPartsCount` is set to $2$.
- The doctor earns:
  $$\text{Dues} = 2 \times \text{rate}$$
- The patient fee may remain standard or be scaled depending on receptionist input at intake.

### 15.2 Inactive / Terminated Doctors with Historical Sessions
- When calculating monthly reports for past periods, the system queries all sessions.
- If a session references a `therapistUid` belonging to a deleted or deactivated doctor, the report resolution must not crash. The legacy code falls back to matching by doctor name or applying the default catalog junior rate.

### 15.3 Timezone & Day Boundaries
- All financial dates (`session.date`, `expense.date`, `cash_handoffs.date`) are stored as ISO calendar dates (`YYYY-MM-DD`) anchored to local clinic time (**Africa/Cairo, UTC+2 / UTC+3 DST**).
- This avoids UTC midnight boundary shifts where a session conducted at 11:30 PM local time would otherwise roll over into the next day.

---

## 16. Legacy Architectural Flaws & Technical Debt

| Area | Flaw / Technical Debt | Risk Level | Impact |
| :--- | :--- | :---: | :--- |
| **Doctor Dues** | Dues are not snapshotted on sessions; calculated dynamically from current user rate. | **CRITICAL** | Modifying a doctor's rate corrupts all past historical monthly financial reports. |
| **Ledger Model** | No separate payment or transaction collection; payments stored directly on `sessions`. | **HIGH** | Impossible to support partial payments, advance deposits, refunds, or patient debt balances cleanly. |
| **Client Calculation** | Financial reports download all raw session documents and calculate aggregations in the browser. | **HIGH** | Exceeds memory limits as database grows; triggers excessive Firestore document read quotas. |
| **RBAC Roles** | No dedicated `accountant` role; receptionists handle cash without accounting oversight. | **MEDIUM** | Separation of duties violation; financial operations lack segregation between cashiers and auditors. |
| **Concurrency** | Cash handoffs and claim settlements lack distributed transaction locks. | **MEDIUM** | Simultaneous settlement entries or handoffs could cause race conditions in daily net totals. |

---

## 17. ASCPT 2.0 Implementation Roadmap & Architectural Recommendations

To preserve verified legacy business rules while eliminating architectural debt, ASCPT 2.0 should implement the following target design:

```mermaid
flowchart TD
    subgraph Clinical Boundary
        SessionRecord["Clinical Session Complete<br/>(Doctor, Program, Body Parts)"]
    end
    
    subgraph Snapshot & Remuneration
        RateEngine["Doctor Rate Engine"]
        SessionSnapshot["Persisted Immutable Snapshot:<br/>• doctorDueSnapshot<br/>• programPricingSnapshot"]
    end
    
    subgraph Financial Boundary
        PaymentEvent["Patient Payment Event"]
        Ledger["Immutable Ledger / Transactions<br/>(type: debit/credit, method, cashier)"]
        CashDrawer["Cash Drawer Shift Session<br/>(Opening, In, Out, Expected, Actual)"]
    end
    
    SessionRecord --> RateEngine
    RateEngine --> SessionSnapshot
    SessionSnapshot -.->|Emits Charge| PaymentEvent
    PaymentEvent --> Ledger
    Ledger --> CashDrawer
```

### 17.1 Concrete Implementation Guidelines for Future Phases
1. **Immutable Session Doctor Due Snapshot:**  
   When a session is marked completed, the system must calculate and persist `doctorDueSnapshot`:
   ```typescript
   interface DoctorDueSnapshot {
     rateId: string;
     resolvedRate: number;
     seniorityAtTime: 'senior' | 'junior';
     bodyPartsMultiplier: number;
     totalDoctorDue: number;
     calculatedAt: string;
   }
   ```
   Historical reports must read this snapshot instead of dynamically resolving current doctor rates.
2. **Dedicated Financial Ledger (`transactions` collection):**  
   Decouple payments from sessions into an append-only ledger:
   ```typescript
   interface FinancialTransaction {
     id: string;
     patientId: string;
     sessionId?: string;
     type: 'session_payment' | 'deposit' | 'refund' | 'insurance_settlement' | 'expense';
     amount: number;
     paymentMethod: 'cash' | 'card' | 'bank_transfer' | 'insurance';
     cashierUid: string;
     createdAt: string;
   }
   ```
3. **Structured Cash Drawer Shifts:**  
   Replace flat date handoffs with structured cash drawer shifts (`drawer_shifts`) supporting opening balances, ongoing cash ins/outs, expected vs actual reconciliation, and digital signatures.
4. **Server-Side Aggregations:**  
   Implement monthly and daily summary caching or Firestore aggregation queries (`count()`, `sum()`) to protect client memory and eliminate excessive document reads.

---
**BUSINESS DOMAIN AUDIT COMPLETE**
