# ASCPT Clinic PWA — Current Architecture Analysis
**Version:** 1.0.4 | **Audit Phase:** Greenfield Rewrite Pre-Migration Analysis  
**Repository Working Directory:** `/workspaces/ascpt-clinic-pwa`  
**Target Architecture:** Modern React + TypeScript Architecture (ASCPT 2.0)

---

## 1. Executive Summary of Current Runtime Operation

The current ASCPT system is a **Single-Page Application (SPA) built entirely with Vanilla JavaScript (ES2022 modules), CSS, and semantic HTML**. It runs without any frontend build step, bundler (no Vite, Webpack, or Rollup), or framework (no React, Vue, or Angular).

All markup for all 11 application screens and more than 25 modal dialogs exists permanently inside a single 6,111-line [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html) file. Screens are displayed or hidden by toggling CSS classes (`.active`, `.d-none`) and setting `display: none` or `display: block` via DOM manipulation.

The frontend communicates directly with **Google Cloud Firestore v12.18.0** loaded from Google's CDN (`https://www.gstatic.com/firebasejs/12.18.0/`). To stay within Firebase Spark's free tier budget (50,000 reads/day) while operating an active medical clinic, the application implements a custom **Centralized Sync Bus** on top of a single Firestore metadata document (`meta/syncVersion`), backed by an asynchronous IndexedDB cache (`AsyncIdbCache`).

---

## 2. End-to-End Architectural Data Flow

### 2.1 The Standard Read / Render Flow

```mermaid
flowchart TD
    UserAction["User navigates to view (e.g. Patients)"] --> AppCoord["App Coordinator (app.js)"]
    AppCoord --> SwitchView["switchView('patients')"]
    SwitchView --> DOMToggle["DOM: Hide previous view, show #view-patients"]
    SwitchView --> FeatureMgr["PatientsManager.loadPatients()"]
    FeatureMgr --> DBLayer["db.getPatients()"]
    DBLayer --> MemCheck{"In-memory cache valid?"}
    MemCheck -- Yes --> ReturnMem["Return this._patientsCache"]
    MemCheck -- No --> IDBCheck{"IndexedDB cache available?"}
    IDBCheck -- Yes --> LoadIDB["idbCache.get('ascpt_cached_patients')"]
    LoadIDB --> PopulateMem["Populate in-memory cache"]
    IDBCheck -- No --> FirestoreQuery["Firestore: getDocs(query(collection('patients'), limit(300)))"]
    FirestoreQuery --> WriteIDB["idbCache.set('ascpt_cached_patients')"]
    ReturnMem --> RenderUI["PatientsManager.renderPatients()"]
    PopulateMem --> RenderUI
    WriteIDB --> RenderUI
    RenderUI --> InnerHTML["DOM: Build massive HTML string -> table.innerHTML = html"]
```

### 2.2 The Standard Write / Mutation Flow

When a user performs a write action (e.g., registering a patient or recording a session):

```mermaid
sequenceDiagram
    autonumber
    actor User as Clinic Staff
    participant UI as index.html Form
    participant Mgr as Feature Manager (e.g. sessions.js)
    participant DB as Database Layer (db.js)
    participant IDB as AsyncIdbCache (IndexedDB)
    participant FS as Cloud Firestore
    participant Bus as meta/syncVersion Doc
    participant Peer as Other Connected Devices

    User->>UI: Submits Form (click save button)
    UI->>Mgr: handleSaveSession(event)
    Note over Mgr: Validates input, formats numbers, extracts DOM values
    Mgr->>DB: saveSession(sessionData, currentUser)
    Note over DB: Auto-normalizes doctor name prefix ("د.")
    DB->>FS: setDoc(doc(firestoreDb, 'sessions', id), payload)
    DB->>IDB: Write to local IndexedDB store
    Note over DB: Set _suppressNextOwnSessionsVersionEvent = true
    DB->>Bus: setDoc('meta/syncVersion', { sessionsVersion: increment(1), ... })
    DB-->>Mgr: Returns saved session object
    Mgr->>UI: Closes modal, calls app.showToast('تم حفظ الجلسة بنجاح')
    Mgr->>UI: Re-renders local DOM list immediately
    Bus-->>Peer: onSnapshot trigger on meta/syncVersion
    Note over Peer: Peer receives delta pulse, fetches 1 modified document
    Peer->>UI: Re-renders peer screen
```

### 2.3 Privileged Serverless Admin Flow

For privileged actions that client-side Firestore Security Rules strictly prohibit (e.g., creating a staff account with a specific role, setting password, or creating user auth records):

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Clinic Director (Admin)
    participant UI as Staff Modal (#modal-add-user)
    participant Audit as AuditAndAdminManager (audit.js)
    participant Auth as auth.js (getIdToken)
    participant API as Vercel Function (/api/admin/users.js)
    participant FBAdmin as Firebase Admin SDK (Auth & Firestore)

    Admin->>UI: Enters staff name, email, password, role, rates
    UI->>Audit: handleAddUser(event)
    Audit->>Auth: firebaseAuth.currentUser.getIdToken()
    Audit->>API: fetch('/api/admin/users', { method: 'POST', headers: { Authorization: 'Bearer ...' }, body })
    Note over API: Verifies Bearer ID token with verifyIdToken()<br/>Verifies caller is active admin in users/{uid}<br/>Validates passwords, roles, and shift data
    API->>FBAdmin: adminAuth.createUser({ email, password, displayName })
    API->>FBAdmin: firestore.collection('users').doc(newUid).set(userDoc)
    API->>FBAdmin: firestore.collection('audit_logs').add(auditEntry)
    API-->>Audit: HTTP 201 { success: true, user: { uid, ... } }
    Audit->>UI: Closes modal, refreshes users list
```

---

## 3. Detailed Component & Manager Architecture

The frontend runtime is organized into 14 distinct singleton managers, all instantiated in [`js/app.js`](file:///workspaces/ascpt-clinic-pwa/js/app.js) and bound both to the `App` instance and to the global `window` object:

```javascript
// From js/app.js constructor (Lines 97–121)
window.app = this;
window.auth = auth;
window.db = db;
this.themeManager = new ThemeManager(this);
window.themeManager = this.themeManager;
this.patientsManager = new PatientsManager(this);
this.sessionsManager = new SessionsManager(this);
this.financeManager = new FinanceManager(this);
this.exportManager = new ExportManager(this, this.financeManager);
this.auditManager = new AuditAndAdminManager(this);
this.claimsManager = new ClaimsManager(this);
this.doctorDashboardManager = new DoctorDashboardManager(this);
this.appointmentsManager = new AppointmentsManager(this);
this.notificationsManager = new NotificationsManager(this);
window.notificationsManager = this.notificationsManager;
window.patientsManager = this.patientsManager;
window.sessionsManager = this.sessionsManager;
window.appointmentsManager = this.appointmentsManager;
window.financeManager = this.financeManager;
window.exportManager = this.exportManager;
window.auditManager = this.auditManager;
window.claimsManager = this.claimsManager;
window.doctorDashboardManager = this.doctorDashboardManager;
```

### 3.1 Responsibilities of Key Managers

| Manager Class | Source File | Instantiation | Primary Domain & Responsibilities |
| :--- | :--- | :--- | :--- |
| `App` | `js/app.js` | Singleton (`new App()`) | View routing (`switchView`), modal stacking (`_openModalStack`), back button trap, theme coordinator, greeting banner, date picker delegation. |
| `FirestoreDatabaseService` | `js/db.js` | Exported singleton (`export const db`) | Authoritative Firestore CRUD, `AsyncIdbCache` interface, `meta/syncVersion` Centralized Sync Bus pulse engine, multi-tab sync, query caching. |
| `AuthService` | `js/auth.js` | Exported singleton (`export const auth`) | Firebase Auth listener, `users/{uid}` profile resolution, 0ms session restoration from `localStorage`, session lock / unlock UI. |
| `RolesManager` | `js/roles.js` | Static class | RBAC rules, body class toggling (`role-admin`, `role-doctor`, `role-receptionist`), navigation item visibility, delete permissions checker. |
| `PatientsManager` | `js/patients.js` | Instantiated in `App` | Patient registration, search, clinical physiotherapy sheet, approval cycle tracking, rollback safeguards, clinical image editor & canvas polish. |
| `SessionsManager` | `js/sessions.js` | Instantiated in `App` | Daily clinic session queue, quick attendance forms, patient picker, doctor dues calculation on save, home visits queue & batch forms. |
| `AppointmentsManager` | `js/appointments.js` | Instantiated in `App` | Weekly recurring schedule matrix (Sat–Thu, Friday excluded), doctor time slots, walk-in registration, doctor card deck, check-in to session. |
| `FinanceManager` | `js/finance.js` | Instantiated in `App` | Daily cash drawer sheet, expenses register, monthly financial report, doctor dues breakdown, insurance settlements, Admin Analytics Cockpit. |
| `DoctorDashboardManager`| `js/doctor-dashboard.js` | Instantiated in `App` | Doctor-specific home view, queue of patients assigned to logged-in doctor for today, doctor's real-time earnings & session KPI stats. |
| `ClaimsManager` | `js/claims.js` | Instantiated in `App` | Insurance companies directory, insured patient lists, attendance cards management, claims batch ledger, claims statement printing. |
| `AuditAndAdminManager` | `js/audit.js` | Instantiated in `App` | Staff roster (create, edit, delete staff via `/api/admin/users`), clinical programs catalog, clinic profile/branding, paginated audit logs. |
| `NotificationsManager` | `js/notifications.js` | Instantiated in `App` | In-app notification bell & dropdown (listens to `users/{uid}/notifications`), FCM token registration via `/api/notifications/token`. |
| `ExportManager` | `js/export.js` | Instantiated in `App` | Excel export via SheetJS (`XLSX`), Wi-Fi printing classes coordinator, beforeprint/afterprint synchronization. |
| `PWAManager` | `js/pwa.js` | Static class | PWA installation prompts, online/offline status indicators, pull-to-refresh gesture handler. |
| `ThemeManager` | `js/theme.js` | Instantiated in `App` | Dark/light theme toggle, OS color-scheme preference synchronization, `localStorage` theme persistence. |

---

## 4. State Management Architecture

The application contains **no central reactive state store** (such as Redux, Zustand, Pinia, or Vuex). Instead, state is fragmented across three distinct tiers:

### 4.1 Global State (Window & In-Memory Singletons)
- **`window.app.currentView`**: Currently active screen identifier (`dashboard`, `patients`, `sessions`, etc.).
- **`window.app._openModalStack`**: Array tracking currently open modal IDs for nested back-button resolution.
- **`auth.currentUser`**: The hydrated user profile object in memory (`{ uid, role, name, shift, seniorityLevel, regularSessionRate, ... }`).
- **`db._patientsCache`**: In-memory array of loaded patient documents.
- **`db.clinicalProgramsCache`**: In-memory array of clinical programs.
- **`db.insuranceCompaniesCache`**: In-memory array of insurance companies.
- **`db._syncBusSubscribers`**: Set of callbacks subscribed to the central sync bus.

### 4.2 Shared Persistent State (Browser Storage)
- **`localStorage.ascpt_cached_user`**: Serialized user profile used at 0ms startup to bypass Firebase Auth network latency.
- **`localStorage.ascpt_theme`**: Selected theme (`dark` or `light`).
- **`sessionStorage.ascpt_active_view`**: Active screen key preserved across page refreshes and service worker updates.
- **`sessionStorage.ascpt_active_patient_id`**: Active patient ID if user was viewing `#view-patient-sheet` before reload.
- **`IndexedDB` (`ascpt_local_store` -> `cache_entries`)**:
  - `ascpt_cached_patients`: Serialized array of all clinic patients.
  - `ascpt_patients_cached_version`: Number representing the last synchronized patient version.
  - `ascpt_cached_appointments`: Serialized weekly appointments schedule.
  - `ascpt_programs_cached_version`: Clinical programs version number.

### 4.3 Local Component / DOM State
- Form inputs and textareas hold their own live values until submitted.
- Hidden input fields (`<input type="hidden">`) are used extensively across `index.html` to store active IDs (e.g., `#patient-modal-id`, `#session-modal-id`, `#appointment-modal-id`, `#claim-edit-id`).
- Element datasets (`dataset.id`, `dataset.view`, `dataset.role`) are used to link rendered DOM elements to data entities.

---

## 5. Event-Driven Communication & DOM Manipulation

### 5.1 Event Delegation vs Direct Listeners
- **Event Delegation on Document:**  
  Navigation links (`.nav-link`, `.b-nav-item`), modal close triggers (`[data-close-modal]`), and calendar buttons (`[data-open-calendar]`) are captured using event delegation on `document.body` or parent view containers in `js/app.js`.
- **Direct Listeners on 728 Elements:**  
  More than 700 buttons and forms have dedicated `addEventListener('click', ...)` or `addEventListener('submit', ...)` listeners attached during initialization in their respective managers.
- **Inline HTML Handlers:**  
  Strictly prohibited by engineering rule (Rule 5 in `ARCHITECTURE_AND_RULES.md`). Zero inline `onclick` or `onsubmit` attributes exist in `index.html`.

### 5.2 DOM Rendering Mechanics: String Concatenation & innerHTML
The entire UI is rendered through **imperative string concatenation** injected directly into the DOM via `.innerHTML`:
```javascript
// Representative pattern found in patients.js, sessions.js, appointments.js, finance.js:
const tbody = document.getElementById('patients-table-body');
if (!tbody) return;
let html = '';
patientsList.forEach(p => {
  html += `
    <tr data-patient-id="${p.id}">
      <td>${escapeHTML(p.name)}</td>
      <td>${escapeHTML(p.phone)}</td>
      ...
    </tr>
  `;
});
tbody.innerHTML = html;
```
**Implications:**
1. Every state change causes a full DOM replacement of entire tables, destroying element references and scroll positions.
2. Form fields inside re-rendered areas lose focus immediately.
3. Every dynamic string MUST pass through `escapeHTML()` to prevent XSS vulnerabilities.

---

## 6. Initialization Order & Boot Lifecycle

The system boot sequence in [`js/app.js`](file:///workspaces/ascpt-clinic-pwa/js/app.js#L123-L250) has strict sequential dependencies:

```mermaid
flowchart TD
    Start["Page Load (index.html parses DOM)"] --> Step0["0ms Pre-paint: Inline Head Script reads localStorage.ascpt_cached_user -> Adds role class to html/body"]
    Step0 --> Step1["App Constructor: Instantiates all 14 Managers and binds window.* globals"]
    Step1 --> Step2["app.init(): 0. Checks initial user from auth.getCurrentUser() -> Early UI unlock"]
    Step2 --> Step3["1. PWAManager.init() & ThemeManager.init() & applyClinicBranding()"]
    Step3 --> Step4["2. Displays formatted Arabic date & intelligent hero greeting"]
    Step4 --> Step5["3. Binds navigation, hardware back button, modals, custom dialogs, digit normalizer"]
    Step5 --> Step6["4. Initializes claimsManager, doctorDashboardManager"]
    Step6 --> Step7["4b. Calls auth.init(callback)"]
    Step7 --> Step8{"Firebase Auth resolves user"}
    Step8 -- Authenticated --> AuthFlow["syncAndSeedCloudOptions() -> loadClinicSettings() -> subscribeToSyncBus() -> notificationsManager.onUserAuthenticated() -> refreshAll()"]
    Step8 -- Unauthenticated --> ShowLogin["showLoginModal()"]
    AuthFlow --> Step9["5. Sequential Manager Initialization:<br/>patientsManager.init()<br/>sessionsManager.init()<br/>financeManager.init()<br/>exportManager.init()<br/>auditManager.init() (if admin)<br/>appointmentsManager.init()<br/>notificationsManager.init()"]
```

**Critical Initialization Hazards:**
1. If `auth.init()` hangs due to network issues or Firebase SDK timeout, the user is kept on an uninitialized screen unless the cached user fallback succeeds.
2. `db.syncAndSeedCloudOptions()` and `db.loadClinicSettings()` must complete before dropdowns (insurance companies, programs, doctors) can be populated; otherwise dropdowns render empty.
3. If `appointmentsManager.init()` runs before doctors are loaded from `db.getDoctorsList()`, the appointments matrix fails to render doctor columns.

---

## 7. Cross-Feature Coupling & Hidden Dependencies

```mermaid
flowchart LR
    App["app.js (Coordinator)"] --> Patients["patients.js"]
    App --> Sessions["sessions.js"]
    App --> Finance["finance.js"]
    App --> Appts["appointments.js"]
    App --> Claims["claims.js"]
    App --> DoctorDash["doctor-dashboard.js"]
    
    Patients <--> Sessions
    Sessions <--> Finance
    Appts --> Sessions
    Claims --> Finance
    Claims <--> Patients
    DoctorDash --> Sessions
    DoctorDash --> Patients
    
    Patients --> DB["db.js"]
    Sessions --> DB
    Finance --> DB
    Appts --> DB
    Claims --> DB
    DoctorDash --> DB
```

### 7.1 Key Cross-Feature Coupling Points:
1. **`sessions.js` ↔ `patients.js`:**  
   - When a session is registered or deleted, it directly updates the patient's remaining sessions count in the current cycle (`approvalCycles`), checks expiration dates, and may trigger approval cycle renewal or rollback.
   - When deleting a patient in `patients.js`, all associated sessions in `sessions.js` must be identified and handled.
2. **`appointments.js` ↔ `sessions.js`:**  
   - Clicking "Check In" (`handleCheckinFromAppt`) on an appointment in `appointments.js` calls `window.sessionsManager.openPatientPicker()` and pre-fills the session registration modal with the appointment's doctor, patient ID, and program.
3. **`finance.js` ↔ `sessions.js` & `expenses.js`:**  
   - Daily and monthly financial reports in `finance.js` read directly from the sessions collection.
   - Doctor dues calculation in `finance.js` inspects session entry types (`session` vs `examination`), body part counts, and doctor seniority levels.
4. **`claims.js` ↔ `patients.js` & `finance.js`:**  
   - Insurance claims batch together sessions belonging to insured patients.
   - Settlement of an insurance claim writes to `insurance_settlements` and updates financial ledgers in `finance.js`.
5. **`doctor-dashboard.js` ↔ `sessions.js`:**  
   - Doctor dashboard displays today's sessions filtered by `doctorUid`. It shares session data structures with `sessions.js`.

---

## 8. Circular Dependencies & Global Coupling

While ES module imports are structured to avoid circular file imports (achieving 100% pass on ES module imports integrity in `tests/ui-components.test.js`), **runtime circular references are pervasive through the global `window` object**:

1. `app.js` imports `PatientsManager` from `./patients.js`.
2. Inside `patients.js`, methods call `window.app.switchView()`, `window.app.showToast()`, and `window.sessionsManager.renderTodaySessionsList()`.
3. `sessions.js` calls `window.patientsManager.loadPatients()` and `window.financeManager.updateTodaySessionsStats()`.
4. `finance.js` calls `window.doctorDashboardManager.render()`.

This runtime circularity means no manager can be unit-tested or instantiated in isolation without mocking the entire `window.app` tree.

---

## 9. Implicit Contracts

The current codebase relies heavily on implicit, unwritten contracts that are not enforced by TypeScript types or compiler checks:

1. **Doctor Name Prefix Contract ("د."):**  
   Every doctor name stored in Firestore or displayed in the UI MUST begin with the standardized Arabic prefix `"د."`. Methods in `utils.js` (`cleanDoctorName`, `formatDoctorName`) strip arbitrary doctor honorifics ("دكتور", "دكتورة", "د/") and re-attach `"د. "`. DB write methods (`saveSession`, `savePatient`, `addAppointment`) enforce this automatically.
2. **Single-Tenant Project Boundary:**  
   Collections are completely flat at the Firestore root (`/patients`, `/sessions`, `/expenses`, `/users`). There is no `clinicId` field anywhere. The Firebase project itself is the tenant boundary.
3. **Arabic Date & Digit Normalization:**  
   The UI displays Eastern Arabic numerals (٠-٩) via `toArabicDigits()`, but database queries and Firestore timestamps require standard ISO strings (`YYYY-MM-DD`) and Western numerals (0-9). The code relies on implicit conversion at boundary layers (`toEnglishDigits()` on form inputs).
4. **DOM ID Existence Contract:**  
   The codebase assumes that all 728 IDs documented in `docs/DOM_COUPLING_MAP.md` exist unconditionally in the DOM at all times. A missing ID causes an uncaught `TypeError: Cannot read properties of null (reading 'value')`.
5. **Sequential Approval Cycles Data Structure:**  
   Patient documents contain an optional array `approvalCycles: [{ cycleNumber, maxSessions, approvedSessions, startDate, endDate, ... }]`. The system assumes the last element in the array is the current active cycle.
