# ASCPT Clinic PWA — Greenfield Rewrite Recommendations & Migration Guardrails
**Version:** 1.0.4 | **Audit Phase:** Greenfield Rewrite Pre-Migration Analysis  
**Repository Working Directory:** `/workspaces/ascpt-clinic-pwa`  
**Target Architecture:** Modern React + TypeScript Architecture (ASCPT 2.0)

---

## 1. Scope & Intent of Rewrite Recommendations

This document outlines **architectural guidelines, preservation boundaries, discard candidates, and migration safeguards** for the planned transition from Vanilla JavaScript to a modern React + TypeScript architecture (ASCPT 2.0).

> [!IMPORTANT]
> This document does **NOT** finalize or implement the React architecture. It serves as an authoritative bridge between the architectural audit findings and the upcoming greenfield design phase.

---

## 2. What Must Be Preserved Conceptually

The current system embodies several years of specialized physical therapy clinic operational experience. The following core concepts and workflows are fundamentally sound and **MUST be preserved conceptually** in ASCPT 2.0:

1. **The Single-Tenant Clinic Architecture:**  
   The clinic operates as a dedicated, independent Firebase project with flat, root-level collections (`/patients`, `/sessions`, `/expenses`, `/users`). Do not complicate the schema with artificial `tenantId` or `clinicId` partitioning unless a multi-branch business requirement is explicitly requested by clinic ownership.
2. **Offline-First & Low-Bandwidth Operation:**  
   The clinic relies on fast local caching (PWA, IndexedDB persistence) to operate seamlessly during unstable internet connectivity and to strictly respect Firebase Spark's 50,000 read/day quota.
3. **The 3-Tier Staff Role Model (RBAC):**  
   - `admin`: Clinic Director with full financial, audit, staff rate configuration, and system access.
   - `receptionist`: Front desk managing patient registration, daily scheduling, attendance check-in, expenses, and cash drawer handoffs.
   - `doctor`: Treating physical therapist with scoped access to their assigned daily patient queue, clinical physiotherapy sheets, and personal earnings KPIs.
4. **The Doctor Shift & Seniority Engine:**  
   - Shift alternation: `sat_mon_wed`, `sun_tue_thu`, and `all`.
   - Friday closure exclusion.
   - Dynamic seniority tiers: `junior` vs. `senior` program pricing vs. `consultant` rates.
   - Shift coverage overrides (`shift_overrides`).
5. **The Recurring Weekly Schedule Matrix:**  
   The clinic operates on a fixed recurring weekly schedule template (Saturday through Thursday, Friday excluded) rather than an ad-hoc calendar.
6. **Approval Cycle Tracking & Rollback Safeguards:**  
   Tracking 12-session approval blocks (`approvalCycles`), renewal history, and the safeguards implemented in `sanitizePatientCycles()` that protect patient records from orphaned cycles when sessions are deleted.
7. **The Dedicated Wi-Fi Print Engine:**  
   Standardized A5 print templates (Cash Receipts, Insurance Renewal Letters, Medical Statements, and Attendance Stamp Cards) with thermal and mobile Wi-Fi printing support.

---

## 3. What Must Be Discarded

The following implementation patterns represent technical debt and structural fragility, and **MUST be completely discarded** in ASCPT 2.0:

1. **Hardcoded DOM ID Coupling (The 728 IDs):**  
   Completely discard direct DOM access (`document.getElementById()`, `document.querySelector()`). In React, all UI state must be managed declaratively via component state, hooks, and props.
2. **Global `window.*` Namespace Pollution:**  
   Discard attaching manager singletons (`window.app`, `window.patientsManager`, etc.) to the browser `window` object. Use standard ES module imports, React Context, or lightweight state stores (e.g., Zustand).
3. **Monolithic 6,111-Line `index.html`:**  
   Discard the single-file markup containing all 11 screens, 25 modals, and 4 print frames. Decompose screens and modals into modular, self-contained React component trees.
4. **Imperative `innerHTML` String Concatenation:**  
   Discard string template generation and full `.innerHTML` table replacements. Replace with declarative JSX rendering and React reconciliation.
5. **Base64 Clinical Images in Firestore Documents:**  
   Discard storing base64 image strings directly inside Firestore documents (`patients/{id}/images`). Migrate clinical photographs, X-rays, and MRI scans to **Firebase Cloud Storage**, saving only lightweight HTTPS download URLs in Firestore.
6. **Unbundled Script Delivery:**  
   Discard raw ES module loading via `<script type="module">` without build tooling. Transition to a modern build pipeline (Vite) with strict TypeScript compilation, minification, tree-shaking, and code-splitting.

---

## 4. What Must Be Re-Engineered / Rewritten

1. **Data Access & State Synchronization Layer:**  
   Re-engineer the 6,212-line monolithic `db.js`. Break it into domain-driven repositories (`PatientRepository`, `SessionRepository`, `AppointmentRepository`, `FinanceRepository`) coupled with a proven cache management library (such as **TanStack Query**).
2. **Form Management & Input Normalization:**  
   Replace custom manual form extraction (`document.getElementById('input-id').value`) with a modern, strongly-typed form library (such as React Hook Form + Zod validation).
3. **Modal & Dialog Framework:**  
   Replace static modal divs in `index.html` and the imperative `_openModalStack` array with accessible, portal-rendered React dialog primitives.
4. **List Virtualization:**  
   Implement virtual scrolling (`@tanstack/react-virtual`) for patient lists and session queues to eliminate mobile layout thrashing.
5. **Doctor Name Normalization Pipeline:**  
   Standardize doctor title prefix handling ("د.") into a centralized data transform at the API / repository boundary.

---

## 5. Critical Business Rules That Must Remain Exactly Equivalent

The following mathematical and clinical rules must produce 100% identical outputs in ASCPT 2.0:

1. **Doctor Dues Formula:**
   ```text
   For examination: Doc.examinationRate
   For session: Rate(programCode, seniorityLevel) * (bodyPartsCount || 1)
   If isSpecial: Doc.specialSessionRate * (bodyPartsCount || 1)
   ```
2. **Shift Day Mapping:**
   - Saturday, Monday, Wednesday → `sat_mon_wed`
   - Sunday, Tuesday, Thursday → `sun_tue_thu`
   - Friday → Closed (`friday`), permanently excluded from bookings.
3. **Patient Last Session Auto-Restore:**  
   Restores therapy settings from the latest session where `entryType == 'session'`, strictly ignoring any intermediate `examination` records.
4. **Approval Cycle Rollback:**  
   When historical sessions are deleted, `sanitizePatientCycles()` must recalculate remaining sessions and automatically roll back or prune unearned renewal cycles.
5. **Net Cash in Drawer Calculation:**  
   `NetCash = (CashPayments + CashSettlements) - CashExpenses`.

---

## 6. Regression Testing Checklist for ASCPT 2.0

Before the rewrite can replace the existing production system, the following behaviors must be regression-tested and verified against the existing 24 test suites:

- [ ] **Doctor Dues Calculation Parity:** Junior, Senior, and Consultant rates match across all clinical programs (`tests/calculations.test.js`).
- [ ] **Shift Engine & Friday Exclusion:** Friday bookings are prevented; shift matching accurately maps doctors to on-duty days (`tests/calculations.test.js`).
- [ ] **Approval Cycle Renewal & Rollback:** Safe renewal confirmations and automatic cycle sanitation on session deletion (`tests/cycle-renewal-rollback-safeguards.test.js`).
- [ ] **Doctor Prefix System-wide Normalization:** All doctor names automatically conform to the standardized `"د. "` format on every write (`tests/doctor-prefix-systemwide.test.js`).
- [ ] **A5 Print Frame Geometry:** Cash receipts, insurance renewal letters, and medical statements fit perfectly within A5 printable boundaries (194mm height) without page overflow (`tests/ui-components.test.js`).
- [ ] **Offline Operation & PWA Caching:** Application boots and operates offline with cached data when network connection is severed (`tests/pwa-cache-lifecycle.test.js`).
- [ ] **Fail-Closed RBAC Security:** Inactive accounts are blocked; doctors cannot edit patient billing; receptionists cannot edit medical sheets (`tests/phase3-role-scoping.test.js`).
- [ ] **Eastern Arabic Numerals Display:** Dates and numbers render with standard Arabic digits (٠-٩) in Arabic locale mode (`tests/calculations.test.js`).

---

## 7. High-Risk Migration Areas Requiring Special Attention

1. **Existing Firestore Data Schema Compatibility:**  
   Because real clinical patients and active sessions exist in the production database, ASCPT 2.0 must read existing documents without requiring immediate data migration or breaking backwards compatibility. Any new schema fields must be optional or backwards-compatible with legacy documents.
2. **Transitioning Clinical Photos from Base64 to Storage:**  
   Legacy patients will have base64 images in Firestore subcollection `patients/{id}/images`. The new React app must support rendering legacy base64 images while writing new uploads to Firebase Cloud Storage.
3. **Simultaneous Multi-Device Coexistence:**  
   During the migration period, staff may test ASCPT 2.0 on one workstation while running ASCPT 1.0 on another. Synchronization mechanisms between the two versions must remain mutually compatible without corrupting Firestore data.
