# ASCPT Clinic PWA — Current Data Flow & Synchronization Audit
**Version:** 1.0.4 | **Audit Phase:** Greenfield Rewrite Pre-Migration Analysis  
**Repository Working Directory:** `/workspaces/ascpt-clinic-pwa`  
**Target Architecture:** Modern React + TypeScript Architecture (ASCPT 2.0)

---

## 1. Domain Entity Data Movement Lifecycles

This section details how data enters, moves through, is cached by, and exits the current application for each critical medical and administrative domain entity.

### 1.1 Patients Lifecycle
1. **Creation / Registration:**
   - Staff opens `#modal-add-patient` in `patients.js`.
   - On submit, `PatientsManager.handleSavePatient()` validates required fields (name, phone, contract type).
   - Calls `db.savePatient(data, currentUser)`.
   - `db.js` generates a Firestore ID, writes to `/patients/{id}`, and prepends the new patient into local in-memory array `db._patientsCache`.
   - Updates IndexedDB key `ascpt_cached_patients`.
   - Sets internal suppression flag `_suppressNextOwnPatientsVersionEvent = true`.
   - Atomically updates `meta/syncVersion` with `patientsVersion: increment(1)`, `lastChangedPatientId: id`, `lastChangedPatientAction: 'created'`.
   - Closes modal, dispatches `_dispatchPatientsChange()`, and calls `renderPatients()`.
2. **Consumption:**
   - Consumed by `patients.js` (patient directory and medical sheets).
   - Consumed by `sessions.js` (patient picker during attendance registration).
   - Consumed by `appointments.js` (patient picker during appointment booking).
   - Consumed by `claims.js` (listing insured patients under each insurance company).
3. **Clinical Evaluation (Sheet) Updates:**
   - Doctor opens `#view-patient-sheet`.
   - On save, `PatientsManager.handleSaveSheet()` writes updated evaluation fields into `patients/{id}.clinicalSheet`.
   - Does NOT update billing or demographics (enforced by both UI and `firestore.rules`).

---

### 1.2 Sessions Lifecycle
1. **Creation / Daily Attendance:**
   - Receptionist opens `#modal-session` in `sessions.js` or clicks "Check In" on an appointment.
   - Selects patient, assigns treating doctor (`doctorUid`), chooses clinical program (`programCode`), selects body parts treated (`bodyParts`), and records payment (`amountDue`, `amountPaid`, `paymentMethod`).
   - Calls `db.saveSession(data, currentUser)`.
   - `db.js` normalizes doctor title with `"د."`, computes doctor dues (`doctorDues`) based on program rates and doctor seniority.
   - Writes document to `/sessions/{id}`.
   - Appends session to `db._todaySessionsCache` and local IndexedDB.
   - Increments `sessionsVersion` in `meta/syncVersion`.
   - Updates remaining sessions in patient's active cycle in `patients/{id}`.
2. **Consumption:**
   - `sessions.js`: Daily sessions queue.
   - `doctor-dashboard.js`: Filtered queue of sessions for the logged-in doctor.
   - `finance.js`: Aggregated for daily cash reports and monthly doctor earnings reports.
   - `export.js`: Formatted for Wi-Fi receipt printing and Excel export.

---

### 1.3 Appointments Lifecycle
1. **Creation:**
   - Receptionist clicks an open cell in the schedule grid or clicks `#btn-add-appointment`.
   - Submits patient, doctor, time slot, and recurring days of week (Saturday–Thursday, Friday excluded).
   - Calls `db.addAppointment(data)`.
   - Writes to `/appointments/{id}` and updates local cache.
   - Increments `appointmentsVersion` in `meta/syncVersion`.
2. **Consumption:**
   - `appointments.js`: Master weekly schedule matrix.
   - `doctor-dashboard.js`: Doctor's daily appointment card deck.
   - `reception.css / reception.js`: Daily waiting list of patients expected today.

---

### 1.4 Financial Transactions & Expenses Lifecycle
1. **Payments & Cash Receipts:**
   - Recorded during session submission or insurance settlement.
   - Aggregated in `finance.js` by filtering today's sessions: `cashTotal = sum(amountPaid where paymentMethod == 'cash')`.
2. **Expenses:**
   - Added via `#modal-add-expense` in `finance.js`.
   - Saved to `/expenses/{id}`.
   - Increments `expensesVersion` in `meta/syncVersion`.
3. **Cash Drawer Custody Handoff:**
   - Receptionist submits `#modal-cash-handoff` at shift end.
   - Writes to `/cash_handoffs/{YYYY-MM-DD}` documenting physical cash vs system expected cash.

---

### 1.5 Insurance Claims & Settlements Lifecycle
1. **Claim Batch Generation:**
   - `claims.js` gathers unpaid insured sessions for a given company.
   - Saves dossier to `/insurance_claims/{claimId}`.
2. **Settlement Receipt:**
   - When the insurance company pays, receptionist opens `#modal-settle-claim`.
   - Writes to `/insurance_settlements/{id}`.
   - Marks batch sessions as settled (`isSettled = true`).

---

## 2. Synchronization Mechanisms Catalog

The application employs **six distinct synchronization mechanisms**:

| Mechanism | Scope / Target | Storage Location | Latency | Revalidation Strategy |
| :--- | :--- | :--- | :--- | :--- |
| **0ms Pre-Paint Cache** | User session & theme | `localStorage` | 0ms | Synced with Firebase Auth in background |
| **Active Screen Anchor** | Current view & patient ID | `sessionStorage` | 0ms | Restored on page refresh or SW update |
| **Asynchronous IDB Cache** | Patients, Appointments | IndexedDB (`ascpt_local_store`) | 5–15ms | Delta pulses from `meta/syncVersion` |
| **In-Memory Manager Caches** | Collections, UI lists | JavaScript heap variables | 0ms | Mutated on CRUD, refreshed on sync |
| **Centralized Sync Bus** | Global clinic pulse | Firestore `meta/syncVersion` | 200–800ms | Single persistent `onSnapshot` listener |
| **Direct Firestore Listeners**| User notifications, doctor queue | Subcollections | 150–500ms | Independent `onSnapshot` subscriptions |

---

## 3. Realtime Listeners & Subscriptions Audit

```mermaid
flowchart TD
    subgraph ClientA ["Client A (Device 1)"]
        WriteAction["saveSession()"]
        WriteAction --> FSWrite["Firestore Write: sessions/{id}"]
        WriteAction --> LocalMemA["Local In-Memory Cache Updated"]
        WriteAction --> SuppressA["Set _suppressNextOwnSessionsVersionEvent = true"]
        WriteAction --> BusBump["meta/syncVersion.sessionsVersion += 1"]
    end

    subgraph Cloud ["Google Cloud Firestore"]
        FSWrite --> CloudSessions["/sessions/{id}"]
        BusBump --> CloudSyncBus["/meta/syncVersion"]
    end

    subgraph ClientB ["Client B (Device 2)"]
        CloudSyncBus -- onSnapshot Pulse --> BusListener["Centralized Sync Bus Listener"]
        BusListener --> CheckVer{"remoteVer == localVer?"}
        CheckVer -- Yes --> ZeroRead["0 Cloud Reads (Already in sync)"]
        CheckVer -- No: +1 --> DeltaFetch["getDoc(sessions/{targetId}) (1 Cloud Read)"]
        CheckVer -- No: >1 --> BatchFetch["Fetch recent deltas"]
        DeltaFetch --> LocalMemB["Patch Local Memory Cache"]
        BatchFetch --> LocalMemB
        LocalMemB --> DispatchB["Dispatch to Subscribers"]
        DispatchB --> ReRenderB["Re-render Active Screens"]
    end
```

### Comprehensive Realtime Subscriptions Audit Table

| Subscription Name | Source File & Line | Firestore Target | Trigger Frequency | Subscribers / Dependent Views | Duplicate Read Risk | Stale State Risk |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Centralized Sync Bus** | `js/db.js#L601` | `doc(firestoreDb, 'meta', 'syncVersion')` | On every database write across the clinic | Patients, Sessions, Expenses, Appointments, Settings | **Low** (1 read per pulse) | **High** if version diff > 10 |
| **In-App Notifications** | `js/notifications.js#L286` | `users/{uid}/notifications` (`limit(25)`) | When notification is sent to user | Header bell, Notifications view | **Low** | **Low** |
| **Doctor Sessions Sync** | `js/doctor-dashboard.js#L286` | Listens via `db.subscribeToDoctorSessionsSync` | When sessions change for doctor | Doctor daily queue, Monthly earnings | **Medium** (overlapping with general session sync) | **Medium** if doctor name formatting differs |
| **Clinic Settings Sync** | `js/app.js#L197` | Subscribed via Sync Bus | On clinic branding edit | Header, Reports, Letterhead | **Zero** (In-memory payload) | **Low** |
| **Clinical Programs Sync**| `js/app.js#L203` | Subscribed via Sync Bus | On program rates edit | Session forms, Patient billing, Admin | **Zero** | **Low** |

---

## 4. Root Causes of Production Synchronization Problems

Production users have experienced intermittent synchronization anomalies (e.g., patient records appearing on one device but not immediately on another, or session counts drifting until hard refresh).  
Our architecture audit identifies **five specific root causes** in the existing code:

### 4.1 Root Cause 1: Echo Suppression Race Condition
- **Implementation in `js/db.js`:**  
  When Device A saves a patient, it sets `this._suppressNextOwnPatientsVersionEvent = true`. When Firestore fires the `onSnapshot` pulse for `meta/syncVersion`, Device A skips the pulse to avoid re-fetching its own write.
- **The Failure Mode:**  
  If Device B writes to the database at the exact same moment Device A writes, Device B's pulse may arrive at Device A *before* Device A's own echo arrives. Device A consumes its single `_suppressNextOwnPatientsVersionEvent` flag on Device B's update, completely ignoring Device B's change! Device A never loads Device B's new record until the app is restarted.

### 4.2 Root Cause 2: Delta Metadata Overwrite in `meta/syncVersion`
- **Implementation in `js/db.js`:**  
  `meta/syncVersion` contains scalar fields: `lastChangedPatientId` and `lastChangedPatientAction`.
- **The Failure Mode:**  
  If Receptionist 1 creates Patient A (version 100 → 101) and Receptionist 2 updates Patient B (version 101 → 102) within a 500ms window, the Firestore document `meta/syncVersion` will have `patientsVersion = 102`, but `lastChangedPatientId` will only hold Patient B's ID.  
  A third connected device (Doctor) receives version 102 (a jump of +2). Because the jump is greater than +1, the sequential delta optimization fails. If `recentChangedPatients` fails to catch both writes due to array merging lag, Patient A is missed on the Doctor's device.

### 4.3 Root Cause 3: In-Memory Array Reference Splitting
- **Implementation in `patients.js`, `sessions.js`, and `doctor-dashboard.js`:**  
  When managers load data, they frequently copy or slice the array: `this.patients = [...db._patientsCache]`.
- **The Failure Mode:**  
  When `db.js` patches its internal `_patientsCache` during a background sync pulse, it invokes registered listeners. However, if a view is in the middle of editing a modal or rendering a tab, it maintains its own stale local variable `this.patients`. Modifications made to the modal save against the stale local copy, overwriting background changes.

### 4.4 Root Cause 4: Multi-Tab IndexedDB Cache Lock & Stale Memory
- **Implementation in `AsyncIdbCache`:**  
  While Firebase SDK uses `persistentMultipleTabManager()`, the application's custom `AsyncIdbCache` does not implement cross-tab BroadcastChannel notifications.
- **The Failure Mode:**  
  If a clinic staff member has two browser tabs open (e.g., Reception waiting room in Tab 1, Patient medical sheet in Tab 2), writes performed in Tab 1 update Tab 1's memory and IndexedDB, but Tab 2's in-memory cache remains unchanged until Tab 2 is manually refreshed.

### 4.5 Root Cause 5: Doctor Name String Mismatch in Doctor Dashboard Filtering
- **Implementation in `doctor-dashboard.js`:**  
  The doctor dashboard filters sessions using:
  ```javascript
  s.doctorUid === docUid || cleanDoctorName(s.doctor) === cleanDoctorName(docName)
  ```
- **The Failure Mode:**  
  If a session was recorded with a slightly different doctor string (e.g., missing whitespace, or entered without doctor UID during offline check-in), the session is skipped during delta filtering, causing the doctor's live earnings counter to drift from the actual daily total in `finance.js`.
