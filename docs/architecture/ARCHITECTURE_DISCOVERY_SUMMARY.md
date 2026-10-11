# ASCPT Clinic Management System — Architecture Discovery Executive Summary
**Document:** `docs/architecture/ARCHITECTURE_DISCOVERY_SUMMARY.md`  
**Current System:** ASCPT 1.0 (Vanilla JavaScript PWA, Firestore v12.18.0)  
**Target Architecture:** ASCPT 2.0 (Modern React + TypeScript Architecture)  
**Author:** Senior Software Architect  
**Audit Status:** Complete Architecture Discovery (Analysis Only Phase)

---

## 1. Top 20 Architectural Problems in Current System

1. **728 Hardcoded DOM IDs:** Modifying or moving any HTML element in `index.html` breaks JavaScript queries and crashes the app.
2. **Monolithic God File (`js/db.js`):** 6,212 lines consolidating data persistence, low-level IndexedDB wrappers, custom sync bus logic, and all domain CRUD.
3. **Monolithic Single HTML File (`index.html`):** 6,111 lines containing all 11 screens, 25 modals, and 4 print templates loaded at startup.
4. **Global `window` Namespace Pollution:** 14 manager singletons attached directly to `window`, creating circular runtime dependencies.
5. **Absence of Static Type Checking:** 31,707 lines of untyped Vanilla JavaScript; property typos fail silently at runtime.
6. **Fragile Custom Central Sync Bus:** `meta/syncVersion` single-doc pulse engine subject to race conditions and overwritten delta metadata.
7. **Full-Table DOM Ingestion (`.innerHTML`):** Entire table HTML strings reconstructed and re-injected on every state change, causing layout thrashing.
8. **Base64 Medical Images in Firestore:** Clinical X-rays and photographs stored as base64 strings in documents instead of Firebase Cloud Storage.
9. **Monolithic Patient Documents:** Root patient documents embed entire clinical physiotherapy sheets alongside simple demographics.
10. **Absence of List Virtualization:** All patient rows and session cards rendered in the DOM, causing mobile scroll jank.
11. **Duplicated Business Logic:** Doctor dues, shift matching, and digit normalization implemented independently across multiple files.
12. **Unbundled Script Delivery:** 18 unbundled ES modules and 3 CDN scripts delivered without bundling, tree-shaking, or minification (~1.22 MB).
13. **Main-Thread Calculations:** Monthly financial calculations executed synchronously on the UI thread, causing mobile UI freezes.
14. **Lack of Cross-Tab Cache Synchronization:** Custom `AsyncIdbCache` does not synchronize across multiple browser tabs via BroadcastChannel.
15. **Overlapping Realtime Listeners:** Dual realtime subscriptions watching overlapping slices of session and notification data.
16. **No Declarative Form Validation:** Form data manually extracted via DOM queries without schema validation libraries.
17. **Implicit Data Contracts:** Relying on unwritten conventions (e.g., doctor prefix `"د."`, single-tenant boundary) without compiler enforcement.
18. **Unrestricted Client Writes to `meta/*`:** Any active staff user can write arbitrary payloads to the central sync bus trigger document.
19. **Unrestricted Deletion of Medical Images:** Any active user can delete patient X-rays and clinical photos in `patients/{id}/images`.
20. **Sensitive Rates in Plaintext LocalStorage:** Doctor fee rates and personal information stored unencrypted in `localStorage.ascpt_cached_user`.

---

## 2. Top 20 Things That Must NOT Break During Rewrite

1. **Doctor Dues Calculations:** Mathematical accuracy of junior, senior, and consultant rates across all clinical programs.
2. **Weekly Recurring Schedule Matrix:** Saturday through Thursday schedule template with strict Friday exclusion.
3. **Friday Closure Rule:** Friday is permanently excluded from all booking, slots, and schedules.
4. **Doctor Shift Matching:** Automatic resolution of doctor availability (`sat_mon_wed`, `sun_tue_thu`, `all`).
5. **Doctor Shift Coverage Overrides:** Dynamic overrides where Doctor A covers Doctor B on a specific date.
6. **Patient Last Session Auto-Restore:** Pre-filling therapy session settings from the latest session while skipping examinations.
7. **Approval Cycle 12-Session Tracking:** Tracking active cycle numbers, approved session counts, and renewal history.
8. **Cycle Renewal Rollback Safeguards:** Automatic sanitation and manual rollback of approval cycles when historical sessions are deleted.
9. **Role-Based Access Control (RBAC):** Strict boundaries separating Admin, Receptionist, and Doctor capabilities.
10. **Doctor Clinical Sheet Scoping:** Doctors can only edit clinical sheets; receptionists can only edit demographics and billing.
11. **Doctor Name Standardization ("د."):** Automatic normalization of all doctor names with the standard prefix `"د. "`.
12. **A5 Printable Frame Dimensions:** Fixed frame height of 194mm for receipts and renewal letters fitting standard A5 paper without overflow.
13. **Cash Receipt Document Generation:** Printable payment receipt with clinic header, amount, and dual signature lines.
14. **Insurance Renewal Letter Generator:** Formal clinical report document with diagnosis, sessions completed, and doctor signature.
15. **Medical Statement Generator:** A5 medical fitness / statement letter with clinical director endorsement.
16. **Patient Attendance Stamp Cards:** A5 multi-card attendance grid with treatment checkboxes.
17. **Net Cash in Drawer Balancing:** `(CashPayments + CashSettlements) - CashExpenses = NetCash`.
18. **End-of-Day Cash Drawer Custody Handoff:** Formal handover recording physical cash vs. expected cash and variance.
19. **Offline PWA Capability:** Instant app launch and cached data access when offline.
20. **Eastern Arabic Numerals Display:** Standard Arabized numerals (٠-٩) and date formatting in Arabic locale.

---

## 3. Top 20 Business Rules in ASCPT

1. **Operating Days:** Saturday through Thursday are working days; Friday is strictly non-working.
2. **Shift 1 (`sat_mon_wed`):** Saturday, Monday, Wednesday.
3. **Shift 2 (`sun_tue_thu`):** Sunday, Tuesday, Thursday.
4. **Shift 3 (`all`):** Full-time duty across all 6 clinic operating days.
5. **Session Entry Types:** `session` qualifies for dues and therapy counters; `examination` uses flat fee and skips therapy counters.
6. **Examination Authorization:** A doctor can only conduct examinations if `canExamine == true`.
7. **Body Parts Multiplier:** Dues and session pricing multiply by the number of anatomical areas treated (`bodyPartsCount`).
8. **Special Session Rate:** When `isSpecial == true`, doctor dues use `specialSessionRate` instead of regular program rate.
9. **Doctor Seniority Pricing:** Junior doctors earn `juniorDoctorRate`; senior doctors earn `seniorDoctorRate`.
10. **Appointment Statuses:** Allowed statuses are `scheduled`, `attended`, `apology`, and `finished`.
11. **Apology Handling:** An apology marks absence for today only; recurring weekly booking remains active for next week.
12. **Course Completion:** Finishing a patient course archives their recurring weekly slot.
13. **Check-In Flow:** Checking in on an appointment creates a daily session and marks appointment `attended` for today.
14. **Contract Types:** `direct` (cash/card) vs. `insurance` (syndicates and TPA healthcare funds).
15. **Approval Cycle Limit:** Insurance approvals authorize a fixed block of sessions (standard: 12 sessions).
16. **Cycle Renewal Confirmation:** Staff must confirm a safety checkbox before incrementing an approval cycle.
17. **Cycle Rollback on Deletion:** If sessions are deleted, `sanitizePatientCycles()` prunes unearned renewal cycles.
18. **Doctor Prefix Normalization:** All doctor names must be stripped of arbitrary honorifics and prepended with `"د. "`.
19. **Home Visit Decoupling:** Home visits are categorized separately and isolated from the clinic's daily in-person queue.
20. **Staff Provisioning Security:** Staff accounts (`doctor`, `receptionist`) can only be provisioned by an Admin via the backend API.

---

## 4. Top Synchronization Problems

1. **Echo Suppression Race Condition:** Concurrent writes between devices cause Device A's suppression flag to discard Device B's incoming pulse.
2. **Delta Metadata Overwrites:** Scalar fields (`lastChangedPatientId`) in `meta/syncVersion` are overwritten when two writes occur within 500ms.
3. **Split In-Memory Array References:** Background sync patches `db._patientsCache`, but active views hold stale local array copies.
4. **Multi-Tab IndexedDB Inconsistency:** Multiple browser tabs on the same machine do not synchronize in real-time.
5. **Doctor Name Filtering Mismatches:** Slight whitespace or formatting differences cause sessions to be missed during doctor queue filtering.

---

## 5. Top Firestore & Read-Cost Problems

1. **Cold Start Read Burst:** Up to 585 reads consumed on a single device boot with cleared cache.
2. **Unbounded Queries:** Legacy methods query collections without strict `.limit()` clauses.
3. **Base64 Images in Firestore:** Bloats document sizes (up to 800KB each), wasting Firestore bandwidth.
4. **Embedded Clinical Sheets:** Large evaluation sheets transferred during simple phone/name lookups.
5. **Overlapping Realtime Listeners:** Redundant subscriptions listening to overlapping data sets.

---

## 6. Top Security Concerns

1. **Unrestricted Write on `meta/{metaId}`:** Any active user can write arbitrary JSON to the central sync bus trigger document.
2. **Unrestricted Write on `shift_overrides`:** Any staff member can delete or overwrite doctor shift schedules.
3. **Unrestricted Deletion of Medical Images:** Any staff member can delete patient clinical X-rays and photographs.
4. **Plaintext Rates in `localStorage`:** Doctor financial rates and personal data stored unencrypted in browser storage.
5. **Unverified Cloud Storage Rules:** No `storage.rules` in repository; bucket access must be verified in Firebase Console.

---

## 7. Top Technical Debt Areas

1. **728 Coupled DOM IDs:** Brittle DOM architecture preventing safe HTML modifications.
2. **Monolithic God Files:** 6,212-line `db.js` and 6,111-line `index.html`.
3. **No Static Type Safety:** 31,707 lines of untyped Vanilla JavaScript.
4. **Global `window` Namespace Pollution:** All 14 managers attached directly to `window`.
5. **Full `innerHTML` Re-rendering:** Lack of virtual DOM reconciliation causing mobile UI jank.

---

## 8. Recommended Migration Priorities

```mermaid
flowchart TD
    Phase0["Phase 0: Architecture Discovery (Complete)"] --> Phase1["Phase 1: Foundation & Typing"]
    Phase1 --> Phase2["Phase 2: Data Access & Repositories"]
    Phase2 --> Phase3["Phase 3: Core Domain Components"]
    Phase3 --> Phase4["Phase 4: Screen Views & Workflows"]
    Phase4 --> Phase5["Phase 5: Print Engine & Polish"]
    Phase5 --> Phase6["Phase 6: Shadow Testing & Cutover"]
```

1. **Phase 1: Foundation & Domain Typing:**
   - Establish clean React + TypeScript + Vite project on the rewrite branch.
   - Formalize strict TypeScript interfaces for all Firestore documents (Patient, Session, Appointment, User, Claim).
   - Re-implement pure utility functions (`calculations`, `formatDoctorName`, `toArabicDigits`) with 100% test parity.
2. **Phase 2: Modular Repository Layer & Caching:**
   - Replace monolithic `db.js` with individual repository services (`PatientRepository`, `SessionRepository`, etc.).
   - Configure **TanStack Query** for caching, optimistic updates, and background revalidation.
   - Migrate medical images from base64 Firestore documents to **Firebase Cloud Storage**.
3. **Phase 3: Core UI Primitives & Design System:**
   - Build reusable primitives: `AppShell`, `DataTable`, `Modal`, `DatePicker` (with Friday exclusion), `SelectPicker`, `DoctorSelect`, `StatusBadge`, and `ToastProvider`.
4. **Phase 4: Screen Views & Medical Workflows:**
   - Reconstruct the 11 screens as modular React views, preserving all 20 non-negotiable business rules.
5. **Phase 5: Wi-Fi Print Engine:**
   - Re-implement the A5 print templates with exact pixel/millimeter fidelity.
6. **Phase 6: Shadow Verification & Cutover:**
   - Run side-by-side verification in the clinic to ensure zero data discrepancies before retiring the Vanilla JS codebase.
