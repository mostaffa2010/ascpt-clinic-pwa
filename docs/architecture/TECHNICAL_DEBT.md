# ASCPT Clinic PWA — Technical Debt Catalog & Risk Assessment
**Version:** 1.0.4 | **Audit Phase:** Greenfield Rewrite Pre-Migration Analysis  
**Repository Working Directory:** `/workspaces/ascpt-clinic-pwa`  
**Target Architecture:** Modern React + TypeScript Architecture (ASCPT 2.0)

---

## 1. Technical Debt Hierarchy Overview

This document catalogs every architectural vulnerability, maintainability liability, testing gap, and code quality defect identified in the current ASCPT codebase. Findings are ranked by operational risk to the clinic:

- **CRITICAL**: Threatens application availability, data integrity, or core clinic operations.
- **HIGH**: Significantly impairs developer velocity, causes hard-to-reproduce synchronization bugs, or degrades mobile performance.
- **MEDIUM**: Code maintainability problems, logic duplication, and design system friction.
- **LOW**: Minor inconsistencies, styling debris, and aesthetic polish opportunities.

---

## 2. Technical Debt Findings by Severity

### 2.1 CRITICAL SEVERITY

#### [DEBT-CRIT-01] 728 Hardcoded DOM IDs Coupled to JavaScript
- **Location:** [`docs/DOM_COUPLING_MAP.md`](file:///workspaces/ascpt-clinic-pwa/docs/DOM_COUPLING_MAP.md) and [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html).
- **The Problem:**  
  728 unique HTML element IDs are hardcoded across `index.html` and directly accessed by JavaScript via `document.getElementById()`.
- **Consequence:**  
  Any modification, renaming, or refactoring of an HTML element immediately triggers a runtime crash in JavaScript (`Cannot read properties of null (reading 'value')`). The UI markup is locked down and cannot be redesigned or rearranged without risking broken production workflows.

#### [DEBT-CRIT-02] Monolithic God Objects (`js/db.js` & `index.html`)
- **Location:** [`js/db.js`](file:///workspaces/ascpt-clinic-pwa/js/db.js) (6,212 lines) & [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html) (6,111 lines).
- **The Problem:**  
  `js/db.js` combines low-level IndexedDB transaction wrappers, custom sync bus pulse engines, optimistic locking, query caching, and domain CRUD methods for all 15 collections into a single monolithic class. `index.html` houses all 11 application views and 25 modals in a single file.
- **Consequence:**  
  Single-file edits frequently create merge conflicts, and code comprehension requires navigating thousands of lines of intertwined logic.

#### [DEBT-CRIT-03] Fragile Custom Concurrency in Centralized Sync Bus (`meta/syncVersion`)
- **Location:** [`js/db.js#L601-L705`](file:///workspaces/ascpt-clinic-pwa/js/db.js#L601-L705).
- **The Problem:**  
  Because Firebase Spark limits read operations, the application uses a single metadata document (`meta/syncVersion`) to coordinate real-time updates across all devices. The mechanism relies on scalar metadata fields (`lastChangedPatientId`) and a fragile write-echo suppression flag (`_suppressNextOwn...`).
- **Consequence:**  
  Concurrent writes from multiple reception desks cause delta pulses to overwrite one another, leaving connected devices desynchronized until a hard reload occurs.

---

### 2.2 HIGH SEVERITY

#### [DEBT-HIGH-01] Complete Absence of Static Type Safety (Vanilla JavaScript)
- **Location:** Entire `/js` directory (31,707 lines of Vanilla JS).
- **The Problem:**  
  There is zero static type verification (no TypeScript, no JSDoc type checking). Domain models (Patient, Session, Appointment, User, Claim) exist solely as raw, untyped JavaScript objects.
- **Consequence:**  
  A typo in a property name (e.g., `doctorUid` vs `doctor_uid` vs `docUid`, which appears inconsistently across `sessions.js` and `appointments.js`) fails silently at runtime, resulting in corrupt records or blank table cells.

#### [DEBT-HIGH-02] Global `window` Namespace Pollution & Circular Runtime Coupling
- **Location:** [`js/app.js#L97-L121`](file:///workspaces/ascpt-clinic-pwa/js/app.js#L97-L121).
- **The Problem:**  
  All 14 manager instances are attached directly to `window`: `window.app`, `window.patientsManager`, `window.sessionsManager`, `window.financeManager`, etc. Managers freely cross-reference each other through `window`.
- **Consequence:**  
  Creates tight circular runtime coupling. No module can be unit-tested or instantiated independently without instantiating the entire application.

#### [DEBT-HIGH-03] Full-Table `innerHTML` Ingestion on Every State Change
- **Location:** `patients.js`, `sessions.js`, `finance.js`, `appointments.js`.
- **The Problem:**  
  Every search input keystroke or background delta sync rebuilds the entire table markup as a large template string and re-injects it via `.innerHTML`.
- **Consequence:**  
  Layout thrashing, high garbage collection pressure, input focus loss, and mobile scrolling jank on devices displaying large patient lists.

#### [DEBT-HIGH-04] Base64 Medical Photos Stored in Firestore Documents
- **Location:** `patients/{patientId}/images/{imageId}`.
- **The Problem:**  
  Clinical X-rays, MRI scans, and posture assessment photos are stored as base64 JPEG strings directly in Firestore rather than in Firebase Cloud Storage.
- **Consequence:**  
  Consumes hundreds of kilobytes per document, wastes Firestore bandwidth, and inflates IndexedDB cache sizes.

---

### 2.3 MEDIUM SEVERITY

#### [DEBT-MED-01] Business Logic Duplication Across Multiple Files
- **Location:** Multiple modules (documented in `CURRENT_BUSINESS_LOGIC.md#7`).
- **The Problem:**  
  Doctor dues calculations, doctor on-duty checks, and Arabic digit normalization are implemented independently in 2 to 3 separate files.
- **Consequence:**  
  Updating a business rule requires remembering to modify multiple files simultaneously. Discrepancies exist between doctor dashboard earnings previews and the authoritative monthly financial report.

#### [DEBT-MED-02] Multi-Tab Inconsistency in Custom Cache (`AsyncIdbCache`)
- **Location:** [`js/db.js#L59-L180`](file:///workspaces/ascpt-clinic-pwa/js/db.js#L59-L180).
- **The Problem:**  
  The custom IndexedDB cache does not use `BroadcastChannel` or `storage` events to notify other open tabs in the same browser when data changes.
- **Consequence:**  
  If staff members open multiple tabs, changes made in Tab 1 do not reflect in Tab 2 until Tab 2 is manually reloaded.

#### [DEBT-MED-03] Inconsistent Naming Conventions Across Data Fields
- **The Problem:**  
  - Doctor ID: `doctorUid` in appointments, `docUid` in doctor dashboard, `doctor` (name string) in sessions.
  - Session Rates: `regularSessionRate` in user profile, `regular` in clinical programs, `amountDue` in sessions.
  - Timestamps: Mix of ISO strings (`YYYY-MM-DD`), Egyptian formatted strings (`YYYY/MM/DD`), and Unix millisecond timestamps (`timestampRaw`).
- **Consequence:**  
  High cognitive overhead and frequent conversion errors.

#### [DEBT-MED-04] Lack of Virtual Scrolling for Long Lists
- **Location:** Patient list (`patients.js`) and sessions queue (`sessions.js`).
- **The Problem:**  
  Renders every document in the DOM without list virtualization.
- **Consequence:**  
  Degraded mobile scrolling performance when patient count exceeds 200 items.

---

### 2.4 LOW SEVERITY

#### [DEBT-LOW-01] Unbundled Script Delivery Overhead
- **Location:** `index.html`.
- **The Problem:**  
  Loads 18 unbundled ES modules and 3 CDN scripts without modern minification, bundling, or tree-shaking.
- **Consequence:**  
  Total script footprint is ~1.22 MB unminified.

#### [DEBT-LOW-02] Deprecated / Zombie Styling Debris
- **Location:** `css/views/*.css`.
- **The Problem:**  
  Residual CSS classes from previous refactorings that are no longer referenced in `index.html` or generated in JS templates.

---

## 3. Technical Debt Summary Matrix

| ID | Title | Severity | Category | Remediation Strategy for ASCPT 2.0 |
| :--- | :--- | :--- | :--- | :--- |
| **DEBT-CRIT-01** | 728 Coupled DOM IDs | **CRITICAL** | Architecture | Eliminate IDs; replace with declarative React component state and JSX props. |
| **DEBT-CRIT-02** | Monolithic God Objects | **CRITICAL** | Architecture | Break `db.js` into modular repository services; decompose `index.html` into React screen components. |
| **DEBT-CRIT-03** | Fragile Concurrency in Sync Bus | **CRITICAL** | Data Sync | Replace custom bus with standard Firestore listeners or query cache invalidation (TanStack Query). |
| **DEBT-HIGH-01** | Complete Absence of Types | **HIGH** | Maintainability | Strict TypeScript interfaces for all domain entities, props, and API payloads. |
| **DEBT-HIGH-02** | Global `window` Coupling | **HIGH** | Architecture | Use React Context / Zustand for state; strictly forbid `window.*` globals. |
| **DEBT-HIGH-03** | Full-Table `innerHTML` Ingestion | **HIGH** | Performance | Declarative Virtual DOM rendering with React reconciliation and virtualized rows. |
| **DEBT-HIGH-04** | Base64 Images in Firestore | **HIGH** | Performance | Migrate to Firebase Cloud Storage, storing only HTTPS download URLs in Firestore. |
| **DEBT-MED-01** | Business Logic Duplication | **MEDIUM** | Code Quality | Consolidate calculations into pure, tested domain utility functions (`@domain/calculations`). |
| **DEBT-MED-02** | Multi-Tab Cache Desync | **MEDIUM** | Data Sync | Implement cross-tab broadcast synchronization via Web BroadcastChannel API. |
| **DEBT-MED-03** | Inconsistent Data Naming | **MEDIUM** | Schema | Enforce unified camelCase schema contracts defined by TypeScript and Zod schemas. |
| **DEBT-MED-04** | Lack of Virtualization | **MEDIUM** | Performance | Integrate `@tanstack/react-virtual` for all patient, session, and audit lists. |
| **DEBT-LOW-01** | Unbundled Delivery | **LOW** | Build / Deploy | Modern Vite build pipeline with gzip/brotli compression, code splitting, and tree-shaking. |
