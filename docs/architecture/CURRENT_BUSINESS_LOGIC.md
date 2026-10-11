# ASCPT Clinic PWA — Current Business Logic & Clinical Rules Audit
**Version:** 1.0.4 | **Audit Phase:** Greenfield Rewrite Pre-Migration Analysis  
**Repository Working Directory:** `/workspaces/ascpt-clinic-pwa`  
**Target Architecture:** Modern React + TypeScript Architecture (ASCPT 2.0)

---

## 1. Executive Summary

This document formalizes all business, medical, financial, and scheduling rules discovered in the ASCPT codebase. Because the current application is built with Vanilla JavaScript without explicit domain models, **business logic is frequently co-located with DOM rendering and duplicated across multiple files**.

Understanding these rules in exact detail is essential so that the React + TypeScript rewrite (ASCPT 2.0) implements identical, mathematically equivalent behaviors without regressing clinic operations.

---

## 2. Scheduling & Appointment Rules

### Rule 2.1: Weekly Recurring Schedule Matrix
- **Behavior:** The clinic schedule is a fixed recurring weekly template rather than a dynamic calendar. Appointments repeat every week on specific days.
- **Days of Week Definition:** Saturday through Thursday (Days 0, 1, 2, 3, 4, 6 in JS Date mapping).
- **Friday Exclusion (Critical Medical Rule):**  
  **Friday (Day 5) is permanently closed.** Friday is strictly excluded from all appointment booking, slot generation, waiting lists, and weekly schedules.
- **Implemented In:** [`js/appointments.js#L87`](file:///workspaces/ascpt-clinic-pwa/js/appointments.js#L87), [`js/utils.js#L540`](file:///workspaces/ascpt-clinic-pwa/js/utils.js#L540), verified in [`tests/calculations.test.js#L13`](file:///workspaces/ascpt-clinic-pwa/tests/calculations.test.js#L13).

### Rule 2.2: Doctor Shift Allocation & On-Duty Resolution
- **Shift Types:**
  1. `sat_mon_wed` (السبت / الاثنين / الأربعاء): Saturday, Monday, Wednesday.
  2. `sun_tue_thu` (الأحد / الثلاثاء / الخميس): Sunday, Tuesday, Thursday.
  3. `all` (طوال أيام الأسبوع): Full-time doctor working all 6 operating days.
- **On-Duty Logic (`isDoctorOnDuty` in `js/utils.js#L552`):**
  A doctor is on duty on date `D` if:
  - Doctor's shift is `'all'`, OR
  - Doctor's shift matches `getDayShiftKey(D)`, OR
  - A shift coverage override exists in `shift_overrides` for that doctor on date `D`.
- **Implemented In:** [`js/utils.js`](file:///workspaces/ascpt-clinic-pwa/js/utils.js#L552), [`js/appointments.js`](file:///workspaces/ascpt-clinic-pwa/js/appointments.js#L99), duplicated in [`js/doctor-dashboard.js`](file:///workspaces/ascpt-clinic-pwa/js/doctor-dashboard.js#L140).

### Rule 2.3: Appointment Lifecycle & Status Transitions
- **Allowed Statuses:**
  - `scheduled`: Standard active recurring appointment.
  - `attended`: Patient arrived and session was conducted today.
  - `apology`: Patient called and apologized for absence today (only affects today's attendance; appointment recurs next week).
  - `finished`: Patient completed their rehabilitation course (archived from recurring schedule).
- **Check-In to Session Handshake:**  
  When staff clicks "Check In" on an appointment, it creates a daily session record, copies the patient and assigned doctor, and sets appointment status to `attended` for today.
- **Implemented In:** [`js/appointments.js#L1531-L1650`](file:///workspaces/ascpt-clinic-pwa/js/appointments.js#L1531-L1650).

---

## 3. Session & Treatment Rules

### Rule 3.1: Session Entry Types (`entryType`)
- **`session` (جلسة علاج طبيعي):** A rehabilitation session. Qualifies for doctor dues, increments cycle session counter, and deducts from approval cycles.
- **`examination` (كشف طبي / استشارة سريرية):** An initial consultation or medical follow-up.  
  - Doctor must have `canExamine == true`.
  - Doctor receives flat `examinationRate`.
  - **Does NOT increment therapy cycle counters** and is ignored during last-session auto-restore.
- **Implemented In:** [`js/sessions.js#L1200-L1350`](file:///workspaces/ascpt-clinic-pwa/js/sessions.js#L1200-L1350), [`js/finance.js#L1200`](file:///workspaces/ascpt-clinic-pwa/js/finance.js#L1200).

### Rule 3.2: Body Parts Multiplier
- **Behavior:** Physical therapy treatments can target multiple anatomical regions (e.g., Neck + Shoulder, Lumbar Spine + Knee).
- **Multiplier Logic:**  
  `bodyPartsCount = s.bodyParts.length || 1;`  
  Doctor dues and clinic pricing multiply by `bodyPartsCount` unless marked as a single composite session.
- **Implemented In:** [`js/finance.js#L1220`](file:///workspaces/ascpt-clinic-pwa/js/finance.js#L1220), [`js/sessions.js#L1240`](file:///workspaces/ascpt-clinic-pwa/js/sessions.js#L1240).

### Rule 3.3: Doctor Dues Calculation Formula
For each session conducted by doctor `Doc`:
```text
If entryType == 'examination':
  doctorDues = Doc.examinationRate || 0

Else (entryType == 'session'):
  Rate = ResolveProgramRate(session.programCode, Doc.seniorityLevel, Doc.rates)
  If session.isSpecial == true:
    Rate = Doc.specialSessionRate || Rate
  doctorDues = Rate * (session.bodyPartsCount || 1)
```
- **Seniority Levels:**
  - `junior`: Uses program `juniorDoctorRate` (e.g., 40 EGP for regular).
  - `senior`: Uses program `seniorDoctorRate` (e.g., 50 EGP for regular).
  - `consultant`: Uses custom negotiated doctor rates.
- **Implemented In:** [`js/finance.js#L1210-L1310`](file:///workspaces/ascpt-clinic-pwa/js/finance.js#L1210-L1310) and [`js/doctor-dashboard.js#L500-L580`](file:///workspaces/ascpt-clinic-pwa/js/doctor-dashboard.js#L500-L580) (**Duplicate implementation**).

### Rule 3.4: Patient Last Session Auto-Restore
- **Behavior:** When registering a new session for an existing patient, the system automatically pre-fills the form with the settings from their **most recent therapy session** (doctor, treated body parts, program, special flag, fee paid).
- **Critical Guard:** It **MUST ignore any intermediate `examination` records**. If a patient had a session on Monday, an examination on Wednesday, and returns on Friday, Friday's form pre-fills from Monday's therapy session, NOT Wednesday's examination.
- **Implemented In:** [`js/utils.js#L880-L930`](file:///workspaces/ascpt-clinic-pwa/js/utils.js#L880-L930), [`js/sessions.js#L1069`](file:///workspaces/ascpt-clinic-pwa/js/sessions.js#L1069), verified in [`tests/calculations.test.js#L62`](file:///workspaces/ascpt-clinic-pwa/tests/calculations.test.js#L62).

### Rule 3.5: Home Visits & Batch Clinic Sessions
- **Types:**
  - `clinic_batch`: Batch of regular clinic sessions registered in one form.
  - `home_individual`: Home visit rehabilitation.
- **Decoupling Rule:** Home visits are categorized separately and isolated from the clinic's daily in-person queue. They can be deleted as a group (`deleteHomeVisitsGroup`) or settled as a group (`settleHomeVisitsGroup`).
- **Implemented In:** [`js/sessions.js#L2435-L2850`](file:///workspaces/ascpt-clinic-pwa/js/sessions.js#L2435-L2850).

---

## 4. Patient & Approval Cycle Rules

### Rule 4.1: Contract Types
1. **`direct` (كشف خاص / نقدي):** Patient pays directly in cash or electronic card. No renewal letters or insurance claims needed.
2. **`insurance` (تعاقد / تأمين صحي / نقابات):** Patient is covered under an approved healthcare contract (Direct syndicate contract or TPA company).

### Rule 4.2: Approval Cycles Tracking (`approvalCycles`)
- **Behavior:** Insured patients receive medical insurance approvals for a fixed block of sessions (e.g., 12 sessions per approval letter).
- **Cycle Structure:**
  ```json
  {
    "cycleNumber": 1,
    "approvedSessions": 12,
    "startDate": "2026-09-01",
    "endDate": "2026-09-30",
    "renewalLetterRef": "REF-2026-001"
  }
  ```
- **Active Cycle Definition:** The last cycle in the `approvalCycles` array.
- **Cycle Expiration:** A cycle is finished when the number of completed sessions equals `approvedSessions` or current date exceeds `endDate`.
- **Implemented In:** [`js/patients.js#L2332-L2450`](file:///workspaces/ascpt-clinic-pwa/js/patients.js#L2332-L2450).

### Rule 4.3: Cycle Renewal Rollback Safeguards (`sanitizePatientCycles`)
- **Failure Mode Handled:** Staff accidentally marks an approval cycle as renewed, or deletes prior sessions that made the renewal valid.
- **Safeguards:**
  1. **Confirmation Checkbox:** Staff must explicitly tick a safety confirmation checkbox (`#renew-confirm-checkbox`) before renewing.
  2. **Automatic Rollback:** If a patient's historical sessions are deleted, `sanitizePatientCycles()` automatically evaluates remaining sessions. If remaining sessions do not justify the cycle count, the invalid renewal cycle is automatically purged to prevent orphaned billing data.
  3. **Manual Rollback:** Staff can manually roll back the last renewal cycle via `promptRollbackLastApprovalCycle()`.
- **Implemented In:** [`js/utils.js#L967-L1030`](file:///workspaces/ascpt-clinic-pwa/js/utils.js#L967-L1030), [`js/patients.js#L2569-L2700`](file:///workspaces/ascpt-clinic-pwa/js/patients.js#L2569-L2700), verified in [`tests/cycle-renewal-rollback-safeguards.test.js`](file:///workspaces/ascpt-clinic-pwa/tests/cycle-renewal-rollback-safeguards.test.js).

---

## 5. Financial & Settlement Rules

### Rule 5.1: Daily Cash Drawer Balance
- **Cash Inflow:**  
  `TotalCash = Sum(amountPaid where paymentMethod == 'cash') + Sum(insuranceSettlement where paymentMethod == 'cash')`
- **Cash Outflow:**  
  `TotalExpenses = Sum(expense.amount on today's date)`
- **Net Daily Cash in Drawer:**  
  `NetCash = TotalCash - TotalExpenses`
- **Implemented In:** [`js/finance.js#L861-L980`](file:///workspaces/ascpt-clinic-pwa/js/finance.js#L861-L980).

### Rule 5.2: Monthly Financial Report & Doctor Dues Settlement
At month's end, the system generates a settlement report:
1. Aggregates all sessions in the month.
2. Groups sessions by treating doctor (`doctorUid`).
3. Breaks down sessions by clinical program (`regular`, `scoliosis`, `hemiplegia`, etc.).
4. Calculates each doctor's total earnings (`doctorDues`).
5. Subtracts doctor dues and clinic expenses from total clinic receipts to yield **Clinic Net Profit**.
- **Implemented In:** [`js/finance.js#L2528-L2900`](file:///workspaces/ascpt-clinic-pwa/js/finance.js#L2528-L2900).

---

## 6. Doctor Name Normalization Rules

### Rule 6.1: System-wide Prefix Enforcement ("د.")
- **Rule:** Every doctor name entered anywhere in the system MUST have the standardized Arabic prefix `"د. "`.
- **Normalization Algorithm (`cleanDoctorName` & `formatDoctorName` in `js/utils.js`):**
  1. Trims whitespace.
  2. Regex strips any existing honorific variations: `/^(دكتورة|دكتور|د\.|د\/|د\s)\s*/`.
  3. Prepends standard `"د. "`.
  4. Example: `"دكتور مصطفى محمود"` → `"د. مصطفى محمود"`.
- **Enforcement:** Enforced in `db.saveSession()`, `db.savePatient()`, `db.addAppointment()`, and `api/admin/users.js`.
- **Verified In:** [`tests/doctor-prefix-systemwide.test.js`](file:///workspaces/ascpt-clinic-pwa/tests/doctor-prefix-systemwide.test.js).

---

## 7. Business Logic Duplication Map

The following table documents where the same business logic is implemented in multiple separate files:

| Business Rule | Primary Implementation | Duplicate Implementation(s) | Risk in Current System |
| :--- | :--- | :--- | :--- |
| **Doctor Dues Calculation** | `js/finance.js` (`calculateDoctorDues`) | `js/doctor-dashboard.js` (`renderTodayKPIs`) | Calculations can diverge between doctor's screen and final monthly report. |
| **Doctor Shift On-Duty Check**| `js/utils.js` (`isDoctorOnDuty`) | `js/appointments.js` & `js/doctor-dashboard.js` | Changes to shift schedule logic must be updated in 3 files. |
| **Doctor Name Cleaning** | `js/utils.js` (`cleanDoctorName`) | `api/admin/users.js` & `js/doctor-dashboard.js` | Serverless API and client can have regex drift. |
| **Arabic Digit Normalization** | `js/utils.js` (`toArabicDigits`) | `js/export.js`, `js/finance.js`, `js/app.js` | Inconsistent numeral rendering in UI and print templates. |
| **Insurance Chips Rendering** | `js/patients.js` (`renderInsuranceChips`) | `js/sessions.js` (`renderInsuranceChips`) | UI dropdown discrepancies when insurance companies are added. |
| **Clinical Programs Rendering**| `js/patients.js` (`renderAllProgramsLists`)| `js/sessions.js` & `js/audit.js` | New programs might appear in sessions but fail to update in patient forms. |
