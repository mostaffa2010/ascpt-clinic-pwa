# ASCPT Clinic PWA — Dependency & Coupling Map
**Version:** 1.0.4 | **Audit Phase:** Greenfield Rewrite Pre-Migration Analysis  
**Repository Working Directory:** `/workspaces/ascpt-clinic-pwa`  
**Target Architecture:** Modern React + TypeScript Architecture (ASCPT 2.0)

---

## 1. Module-to-Module Dependency Graph

The following Mermaid diagram maps the static ES module import relationships across all JavaScript files in `/js`:

```mermaid
flowchart TD
    IndexHTML["index.html"] --> App["js/app.js"]
    IndexHTML --> VendorXLSX["assets/vendor/xlsx/xlsx.full.min.js"]
    IndexHTML --> SW["sw.js"]

    App --> Utils["js/utils.js"]
    App --> Claims["js/claims.js"]
    App --> PWA["js/pwa.js"]
    App --> Auth["js/auth.js"]
    App --> DB["js/db.js"]
    App --> Patients["js/patients.js"]
    App --> Sessions["js/sessions.js"]
    App --> Finance["js/finance.js"]
    App --> DoctorDash["js/doctor-dashboard.js"]
    App --> Appts["js/appointments.js"]
    App --> Export["js/export.js"]
    App --> Audit["js/audit.js"]
    App --> Roles["js/roles.js"]
    App --> Notifications["js/notifications.js"]
    App --> Config["js/clinic-config.js"]
    App --> Theme["js/theme.js"]

    Auth --> FirebaseInit["js/firebase-init.js"]
    Auth --> Roles
    Auth --> Utils

    DB --> FirebaseInit
    DB --> Config
    DB --> Utils

    Patients --> DB
    Patients --> Utils
    Patients --> Roles
    Patients --> Config

    Sessions --> DB
    Sessions --> Utils
    Sessions --> Roles
    Sessions --> Config

    Finance --> DB
    Finance --> Utils
    Finance --> Roles
    Finance --> Config

    DoctorDash --> DB
    DoctorDash --> Utils
    DoctorDash --> Config
    DoctorDash --> Auth

    Appts --> DB
    Appts --> Utils
    Appts --> Roles
    Appts --> Config
    Appts --> Auth

    Claims --> DB
    Claims --> Utils
    Claims --> Config

    Audit --> DB
    Audit --> Utils
    Audit --> Roles
    Audit --> Config
    Audit --> Auth

    Notifications --> DB
    Notifications --> Utils
    Notifications --> Auth

    Export --> Config
    Export --> DB
    Export --> Utils
    Export --> Finance

    FirebaseInit --> Config
```

---

## 2. Central Architectural Bottlenecks

Our audit identifies three critical bottleneck modules in the current codebase:

### 2.1 Bottleneck 1: `js/db.js` (6,212 Lines)
- **Degree of In-Degree Centrality:** **13 incoming connections**.  
  Every single operational manager in the system imports `db.js`.
- **Architectural Liability:**  
  `db.js` acts as a monolithic clearinghouse. It contains the low-level IndexedDB engine (`AsyncIdbCache`), cloud network listeners, the Centralized Sync Bus (`meta/syncVersion`), and domain CRUD methods for every collection. Any regression in `db.js` immediately halts all 11 screens.

### 2.2 Bottleneck 2: `js/app.js` (2,643 Lines)
- **Degree of Centrality:** **Anchor of the entire runtime**.  
  Imports and instantiates all 14 managers, maintains the view routing state machine, manages modal stacking, binds global hardware back button events, and binds all managers to `window.*`.
- **Architectural Liability:**  
  Because `app.js` serves as the runtime mediator, managers frequently bypass clean imports and call methods on sibling managers via `window.app.patientsManager...` or `window.sessionsManager...`.

### 2.3 Bottleneck 3: `js/utils.js` (1,207 Lines)
- **Degree of In-Degree Centrality:** **14 incoming connections**.  
  Imported by virtually every JavaScript file in the system.
- **Architectural Liability:**  
  Contains a mix of pure text utilities (`escapeHTML`, `toArabicDigits`), financial rounding helpers, doctor name regex normalizers (`cleanDoctorName`), shift calendar helpers (`isDoctorOnDuty`), and complex domain algorithms (`sanitizePatientCycles`, `sequencePatientSessionsChronologically`).

---

## 3. Global State & Window Coupling Matrix

The table below documents which modules read from or write to global `window` objects:

| Window Global Variable | Attached By | Read By (Coupled Modules) | Consequence of Missing Global |
| :--- | :--- | :--- | :--- |
| `window.app` | `js/app.js` | `patients.js`, `sessions.js`, `finance.js`, `appointments.js`, `claims.js`, `doctor-dashboard.js`, `audit.js`, `index.html` | Crash: `Cannot read properties of undefined (reading 'switchView' / 'showToast')` |
| `window.db` | `js/app.js` | `index.html`, debug scripts, test suites | Direct database access bypassed |
| `window.auth` | `js/app.js` | `index.html`, `roles.js`, `doctor-dashboard.js` | User authentication state inaccessible |
| `window.patientsManager` | `js/app.js` | `sessions.js`, `claims.js`, `appointments.js`, `roles.js` | Patient pickers and clinical sheets fail to open |
| `window.sessionsManager` | `js/app.js` | `appointments.js` (Check-In flow), `doctor-dashboard.js`, `patients.js` | Session registration from appointment fails |
| `window.appointmentsManager`| `js/app.js` | `doctor-dashboard.js`, `sessions.js` | Schedule views fail to update |
| `window.financeManager` | `js/app.js` | `sessions.js`, `claims.js`, `export.js` | Daily stats fail to recalculate |
| `window.exportManager` | `js/app.js` | `finance.js`, `patients.js`, `claims.js` | Printing and Excel export fail |
| `window.auditManager` | `js/app.js` | `app.js` | Staff management modal fails |
| `window.claimsManager` | `js/app.js` | `app.js`, `finance.js` | Insurance dropdowns fail to populate |
| `window.doctorDashboardManager`| `js/app.js` | `roles.js`, `sessions.js` | Doctor portal fails to re-render |
| `window.notificationsManager` | `js/app.js` | `app.js`, `sw.js` (via client messages) | Notification dropdown fails |
| `window.themeManager` | `js/app.js` | `app.js` | Theme toggles fail |

---

## 4. Cross-Feature Runtime Dependency Analysis

```mermaid
flowchart TD
    subgraph FeatureCoupling ["Cross-Feature Runtime Dependencies"]
        ApptsFeature["Appointments Feature"] -->|1. Triggers Check-In| SessionsFeature["Sessions Feature"]
        SessionsFeature -->|2. Deducts from cycle| PatientsFeature["Patients Feature"]
        PatientsFeature -->|3. Auto-sanitizes cycles| SessionsFeature
        SessionsFeature -->|4. Feeds daily cash| FinanceFeature["Finance Feature"]
        ClaimsFeature["Claims Feature"] -->|5. Gathers insured sessions| SessionsFeature
        ClaimsFeature -->|6. Writes settlement to| FinanceFeature
        DoctorPortal["Doctor Portal"] -->|7. Filters doctor sessions| SessionsFeature
        DoctorPortal -->|8. Computes dues via| FinanceFeature
    end
```

### 4.1 Appointments → Sessions (The Check-In Bridge)
- When a patient arrives at the clinic, the receptionist clicks "Check In" on their recurring appointment in `appointments.js`.
- `appointments.js` directly invokes `window.sessionsManager.openPatientPicker()` and passes `{ patientId, doctorUid, programCode }`.
- `sessions.js` pre-fills `#modal-session`, records the visit, and updates `appointments.js` status to `attended`.

### 4.2 Sessions ↔ Patients (The Cycle Sanitation Loop)
- Every session created in `sessions.js` queries `patients.js` to inspect the patient's current active `approvalCycles` entry.
- If a session is deleted in `sessions.js`, `utils.sanitizePatientCycles()` is triggered, which mutates the patient document in `patients.js` to rollback approval counts or cycles.

### 4.3 Sessions → Finance (The Revenue Pipeline)
- Every session recorded in `sessions.js` triggers `financeManager.updateTodaySessionsStats()` in `finance.js`.
- `finance.js` recalculates cash totals and updates the KPI summary cards in `#view-finance` and `#view-dashboard`.

---

## 5. Summary of High-Risk Coupling Areas

1. **The God Class `db.js`:** Consolidates all 15 Firestore collections, caching, sync logic, and mutation into one file.  
   *Target for ASCPT 2.0:* Decompose into individual repository services (`PatientRepository`, `SessionRepository`, `AppointmentRepository`, etc.).
2. **Global `window.*` Anchors:** 13 managers attached to `window`.  
   *Target for ASCPT 2.0:* Replace with React Context, Zustand stores, and standard dependency injection.
3. **HTML DOM ID Coupling:** 728 element IDs hardcoded into JavaScript queries.  
   *Target for ASCPT 2.0:* Completely eliminate DOM ID querying; manage components via declarative React props, state, and hooks.
