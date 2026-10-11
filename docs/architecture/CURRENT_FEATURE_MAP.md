# ASCPT Clinic PWA — Current Feature Map & Code Footprint Audit
**Version:** 1.0.4 | **Audit Phase:** Greenfield Rewrite Pre-Migration Analysis  
**Repository Working Directory:** `/workspaces/ascpt-clinic-pwa`  
**Target Architecture:** Modern React + TypeScript Architecture (ASCPT 2.0)

---

## 1. Feature Map Derived from the Codebase

This feature map is derived strictly by auditing active code paths, event listeners, and data structures in the repository.

```mermaid
mindmap
  root((ASCPT System))
    Core Platform
      Firebase Authentication
      Role Based Access Control RBAC
      Centralized Sync Bus meta syncVersion
      PWA & Offline Service Worker
      Dark & Light Theme
      Audit Trail Logging
      In App & Push Notifications
    Staff Management
      Staff Roster CRUD
      Doctor Shifts & Rates
      Clinical Programs Catalog
    Patient Care
      Patient Master Directory
      Physiotherapy Clinical Sheet
      Clinical Taxonomy Chips
      Medical Photo Markup & Lightbox
      Approval Cycles & Rollback
      Insurance Renewal Letters A5
      Cash Receipts & Medical Statements
    Scheduling & Reception
      Weekly Recurring Schedule Matrix
      Reception Waiting Room Queue
      Walk In Fast Booking
      Doctor Shift Coverage Overrides
      Fast Check In to Session
    Sessions & Attendance
      Daily Clinic Session Registration
      Multi Body Part Pricing Engine
      Last Session Auto Restore
      Home Visits & Clinic Batches
      Patient Attendance Stamp Cards
    Doctor Portal
      Doctor Daily Assigned Queue
      Doctor Live Earnings & KPIs
      Doctor Schedule Card Deck
    Finance & Accounting
      Daily Cash Ledger
      Clinic Expenses Register
      Cash Drawer Custody Handoff
      Monthly Settlement & Doctor Dues
      Admin Analytics Cockpit
    Insurance Claims
      Insurance Companies Catalog
      Claims Dossier Batching Ledger
      Insurance Settlement Receipts
    Export & Printing
      Excel Export via SheetJS
      Universal Wi Fi Print Engine A5
```

---

## 2. Detailed Feature Matrix & File Footprint

| Functional Group | Feature Name | Description & Capabilities | Source Files Touched |
| :--- | :--- | :--- | :--- |
| **Core Platform** | **Authentication & Session Lifecycle** | Email/password sign-in; 0ms cached user boot; session timeout revalidation; fail-closed profile resolution. | [`js/auth.js`](file:///workspaces/ascpt-clinic-pwa/js/auth.js), [`js/roles.js`](file:///workspaces/ascpt-clinic-pwa/js/roles.js), [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html), [`js/app.js`](file:///workspaces/ascpt-clinic-pwa/js/app.js), [`firestore.rules`](file:///workspaces/ascpt-clinic-pwa/firestore.rules) |
| **Core Platform** | **Role-Based Access Control (RBAC)** | Role enforcement (`admin`, `doctor`, `receptionist`); dynamic navigation filtering; pre-paint CSS role gating. | [`js/roles.js`](file:///workspaces/ascpt-clinic-pwa/js/roles.js), [`js/app.js`](file:///workspaces/ascpt-clinic-pwa/js/app.js), [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html), [`css/views/shell.css`](file:///workspaces/ascpt-clinic-pwa/css/views/shell.css), [`firestore.rules`](file:///workspaces/ascpt-clinic-pwa/firestore.rules) |
| **Core Platform** | **Centralized Sync Bus** | Real-time cross-device data coordination using single trigger doc `meta/syncVersion` with local IndexedDB diffing. | [`js/db.js`](file:///workspaces/ascpt-clinic-pwa/js/db.js), [`js/app.js`](file:///workspaces/ascpt-clinic-pwa/js/app.js), [`js/patients.js`](file:///workspaces/ascpt-clinic-pwa/js/patients.js), [`js/sessions.js`](file:///workspaces/ascpt-clinic-pwa/js/sessions.js), [`js/appointments.js`](file:///workspaces/ascpt-clinic-pwa/js/appointments.js), [`js/finance.js`](file:///workspaces/ascpt-clinic-pwa/js/finance.js) |
| **Core Platform** | **PWA & Offline Service Worker** | Standalone web app installation; cache pre-caching (`sw.js`); network status indicators; pull-to-refresh reload. | [`js/pwa.js`](file:///workspaces/ascpt-clinic-pwa/js/pwa.js), [`sw.js`](file:///workspaces/ascpt-clinic-pwa/sw.js), [`manifest.json`](file:///workspaces/ascpt-clinic-pwa/manifest.json), [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html), [`vercel.json`](file:///workspaces/ascpt-clinic-pwa/vercel.json) |
| **Core Platform** | **Theme Coordinator** | Dark and light theme switcher; OS preference sync (`prefers-color-scheme`); zero-flicker pre-paint head script. | [`js/theme.js`](file:///workspaces/ascpt-clinic-pwa/js/theme.js), [`css/design-tokens.css`](file:///workspaces/ascpt-clinic-pwa/css/design-tokens.css), [`css/theme/dark.css`](file:///workspaces/ascpt-clinic-pwa/css/theme/dark.css), [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html), [`js/app.js`](file:///workspaces/ascpt-clinic-pwa/js/app.js) |
| **Core Platform** | **Audit Trail Logging** | Immutable chronological administrative logging of record mutations; date and action filtering; admin timeline. | [`js/audit.js`](file:///workspaces/ascpt-clinic-pwa/js/audit.js), [`js/db.js`](file:///workspaces/ascpt-clinic-pwa/js/db.js), [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html), [`css/views/admin.css`](file:///workspaces/ascpt-clinic-pwa/css/views/admin.css), [`firestore.rules`](file:///workspaces/ascpt-clinic-pwa/firestore.rules) |
| **Core Platform** | **Push & In-App Notifications** | Notification bell dropdown with unread badge; background FCM Web Push dispatch; device token registration. | [`js/notifications.js`](file:///workspaces/ascpt-clinic-pwa/js/notifications.js), [`sw.js`](file:///workspaces/ascpt-clinic-pwa/sw.js), [`api/notifications/send.js`](file:///workspaces/ascpt-clinic-pwa/api/notifications/send.js), [`api/notifications/token.js`](file:///workspaces/ascpt-clinic-pwa/api/notifications/token.js), [`firestore.rules`](file:///workspaces/ascpt-clinic-pwa/firestore.rules) |
| **Staff Administration** | **Staff Roster Management** | Provisioning staff users via serverless API; password reset; active status toggling; doctor seniority ranking. | [`js/audit.js`](file:///workspaces/ascpt-clinic-pwa/js/audit.js), [`api/admin/users.js`](file:///workspaces/ascpt-clinic-pwa/api/admin/users.js), [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html), [`css/views/admin.css`](file:///workspaces/ascpt-clinic-pwa/css/views/admin.css), [`firestore.rules`](file:///workspaces/ascpt-clinic-pwa/firestore.rules) |
| **Staff Administration** | **Doctor Shift & Rate Configuration** | Configuring session rates (regular, scoliosis, hemiplegia, pediatric); examination fees; shift assignment (`sat_mon_wed`). | [`js/audit.js`](file:///workspaces/ascpt-clinic-pwa/js/audit.js), [`api/admin/users.js`](file:///workspaces/ascpt-clinic-pwa/api/admin/users.js), [`js/utils.js`](file:///workspaces/ascpt-clinic-pwa/js/utils.js), [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html) |
| **Staff Administration** | **Clinical Programs Catalog** | Defining clinical treatment programs; junior vs. senior doctor pricing; active/inactive toggles. | [`js/clinic-config.js`](file:///workspaces/ascpt-clinic-pwa/js/clinic-config.js), [`js/db.js`](file:///workspaces/ascpt-clinic-pwa/js/db.js), [`js/audit.js`](file:///workspaces/ascpt-clinic-pwa/js/audit.js), [`js/patients.js`](file:///workspaces/ascpt-clinic-pwa/js/patients.js), [`js/sessions.js`](file:///workspaces/ascpt-clinic-pwa/js/sessions.js), [`js/finance.js`](file:///workspaces/ascpt-clinic-pwa/js/finance.js) |
| **Patient Care** | **Patient Directory & Registration** | Patient master registry; full-text search; quick chips for contract types; WhatsApp template integration. | [`js/patients.js`](file:///workspaces/ascpt-clinic-pwa/js/patients.js), [`js/db.js`](file:///workspaces/ascpt-clinic-pwa/js/db.js), [`js/utils.js`](file:///workspaces/ascpt-clinic-pwa/js/utils.js), [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html), [`css/views/patients.css`](file:///workspaces/ascpt-clinic-pwa/css/views/patients.css) |
| **Patient Care** | **Physiotherapy Clinical Sheet** | Comprehensive evaluation sheet; chief complaint; medical history; precautions; assessments; treatment plans. | [`js/patients.js`](file:///workspaces/ascpt-clinic-pwa/js/patients.js), [`js/db.js`](file:///workspaces/ascpt-clinic-pwa/js/db.js), [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html), [`css/views/patients.css`](file:///workspaces/ascpt-clinic-pwa/css/views/patients.css), [`firestore.rules`](file:///workspaces/ascpt-clinic-pwa/firestore.rules) |
| **Patient Care** | **Medical Photo Markup & Lightbox** | Medical image upload; HTML5 canvas drawing editor; brightness/contrast polish; fullscreen lightbox viewer. | [`js/patients.js`](file:///workspaces/ascpt-clinic-pwa/js/patients.js), [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html), [`css/components/image-editor.css`](file:///workspaces/ascpt-clinic-pwa/css/components/image-editor.css), [`css/components/lightbox.css`](file:///workspaces/ascpt-clinic-pwa/css/components/lightbox.css) |
| **Patient Care** | **Approval Cycles & Rollbacks** | Insurance approval cycle tracking (12 sessions block); renewal history; rollback safeguards & automatic cycle sanitation. | [`js/patients.js`](file:///workspaces/ascpt-clinic-pwa/js/patients.js), [`js/utils.js`](file:///workspaces/ascpt-clinic-pwa/js/utils.js), [`js/db.js`](file:///workspaces/ascpt-clinic-pwa/js/db.js), [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html), [`css/components/modals.css`](file:///workspaces/ascpt-clinic-pwa/css/components/modals.css) |
| **Patient Care** | **Clinical Document Generators** | Printable official documents (Insurance Renewal Letter A5, Cash Receipt A5, Medical Statement A5). | [`js/patients.js`](file:///workspaces/ascpt-clinic-pwa/js/patients.js), [`js/export.js`](file:///workspaces/ascpt-clinic-pwa/js/export.js), [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html), [`css/print.css`](file:///workspaces/ascpt-clinic-pwa/css/print.css), [`firestore.rules`](file:///workspaces/ascpt-clinic-pwa/firestore.rules) |
| **Scheduling** | **Weekly Schedule Matrix** | Recurring schedule matrix (Sat–Thu, Friday excluded); doctor shift columns; time slot manager; drag/click booking. | [`js/appointments.js`](file:///workspaces/ascpt-clinic-pwa/js/appointments.js), [`js/db.js`](file:///workspaces/ascpt-clinic-pwa/js/db.js), [`js/utils.js`](file:///workspaces/ascpt-clinic-pwa/js/utils.js), [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html), [`css/views/appointments.css`](file:///workspaces/ascpt-clinic-pwa/css/views/appointments.css) |
| **Scheduling** | **Reception Waiting Room & Queue** | Front-desk queue of expected patients today; quick check-in to attendance; walk-in modal; apology toggle. | [`js/appointments.js`](file:///workspaces/ascpt-clinic-pwa/js/appointments.js), [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html), [`css/views/reception.css`](file:///workspaces/ascpt-clinic-pwa/css/views/reception.css) |
| **Scheduling** | **Doctor Shift Coverage Overrides** | Temporary doctor schedule coverage and off-duty overrides; automatically updates appointments visibility. | [`js/appointments.js`](file:///workspaces/ascpt-clinic-pwa/js/appointments.js), [`js/db.js`](file:///workspaces/ascpt-clinic-pwa/js/db.js), [`js/utils.js`](file:///workspaces/ascpt-clinic-pwa/js/utils.js), [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html), [`firestore.rules`](file:///workspaces/ascpt-clinic-pwa/firestore.rules) |
| **Sessions** | **Daily Attendance Registration** | Session registration; doctor assignment; fee collection; body parts multiplier; automatic doctor dues calculation. | [`js/sessions.js`](file:///workspaces/ascpt-clinic-pwa/js/sessions.js), [`js/db.js`](file:///workspaces/ascpt-clinic-pwa/js/db.js), [`js/finance.js`](file:///workspaces/ascpt-clinic-pwa/js/finance.js), [`js/utils.js`](file:///workspaces/ascpt-clinic-pwa/js/utils.js), [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html), [`css/views/sessions.css`](file:///workspaces/ascpt-clinic-pwa/css/views/sessions.css) |
| **Sessions** | **Last Session Auto-Restore** | Auto-restoring previous session settings (doctor, parts, fee) while strictly skipping non-therapy examinations. | [`js/utils.js`](file:///workspaces/ascpt-clinic-pwa/js/utils.js), [`js/sessions.js`](file:///workspaces/ascpt-clinic-pwa/js/sessions.js) |
| **Sessions** | **Home Visits & Batch Records** | Decoupled queue for home visit rehabilitation; batch creation of multiple clinic visits; group settlement/deletion. | [`js/sessions.js`](file:///workspaces/ascpt-clinic-pwa/js/sessions.js), [`js/db.js`](file:///workspaces/ascpt-clinic-pwa/js/db.js), [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html), [`css/views/sessions.css`](file:///workspaces/ascpt-clinic-pwa/css/views/sessions.css) |
| **Doctor Portal** | **Doctor Daily Queue & KPIs** | Doctor-scoped home view; live patient attendance queue for logged-in doctor; real-time session and earnings KPIs. | [`js/doctor-dashboard.js`](file:///workspaces/ascpt-clinic-pwa/js/doctor-dashboard.js), [`js/sessions.js`](file:///workspaces/ascpt-clinic-pwa/js/sessions.js), [`js/db.js`](file:///workspaces/ascpt-clinic-pwa/js/db.js), [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html), [`css/views/doctor.css`](file:///workspaces/ascpt-clinic-pwa/css/views/doctor.css) |
| **Finance** | **Daily Cash Ledger & Expenses** | Registering cash collected, electronic card payments, and clinic expenses; net clinic cash in drawer calculation. | [`js/finance.js`](file:///workspaces/ascpt-clinic-pwa/js/finance.js), [`js/sessions.js`](file:///workspaces/ascpt-clinic-pwa/js/sessions.js), [`js/db.js`](file:///workspaces/ascpt-clinic-pwa/js/db.js), [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html), [`css/views/finance.css`](file:///workspaces/ascpt-clinic-pwa/css/views/finance.css) |
| **Finance** | **Cash Drawer Custody Handoff** | End-of-shift cash drawer balance verification and sign-off handoff to the clinic director. | [`js/finance.js`](file:///workspaces/ascpt-clinic-pwa/js/finance.js), [`js/db.js`](file:///workspaces/ascpt-clinic-pwa/js/db.js), [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html), [`firestore.rules`](file:///workspaces/ascpt-clinic-pwa/firestore.rules) |
| **Finance** | **Monthly Settlement & Doctor Dues** | Comprehensive monthly ledger; doctor percentage breakdown; session counts by program; net clinic profit calculation. | [`js/finance.js`](file:///workspaces/ascpt-clinic-pwa/js/finance.js), [`js/export.js`](file:///workspaces/ascpt-clinic-pwa/js/export.js), [`js/utils.js`](file:///workspaces/ascpt-clinic-pwa/js/utils.js), [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html), [`css/views/finance.css`](file:///workspaces/ascpt-clinic-pwa/css/views/finance.css), [`css/print.css`](file:///workspaces/ascpt-clinic-pwa/css/print.css) |
| **Finance** | **Admin Analytics Cockpit** | Interactive income vs. expense comparison; day-of-week session volume charts; doctor workload progress bars. | [`js/finance.js`](file:///workspaces/ascpt-clinic-pwa/js/finance.js), [`js/db.js`](file:///workspaces/ascpt-clinic-pwa/js/db.js), [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html), [`css/views/admin.css`](file:///workspaces/ascpt-clinic-pwa/css/views/admin.css) |
| **Insurance Claims** | **Claims Dossier & Settlements** | Insurance companies management; batching insured sessions into claim dossiers; tracking insurance settlements. | [`js/claims.js`](file:///workspaces/ascpt-clinic-pwa/js/claims.js), [`js/finance.js`](file:///workspaces/ascpt-clinic-pwa/js/finance.js), [`js/db.js`](file:///workspaces/ascpt-clinic-pwa/js/db.js), [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html), [`css/views/claims.css`](file:///workspaces/ascpt-clinic-pwa/css/views/claims.css) |
| **Export & Print** | **Excel & Wi-Fi Printing Engine** | In-browser Excel export via SheetJS; Wi-Fi print layouts; dynamic print classes; global print lock. | [`js/export.js`](file:///workspaces/ascpt-clinic-pwa/js/export.js), [`assets/vendor/xlsx/xlsx.full.min.js`](file:///workspaces/ascpt-clinic-pwa/assets/vendor/xlsx/xlsx.full.min.js), [`js/app.js`](file:///workspaces/ascpt-clinic-pwa/js/app.js), [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html), [`css/print.css`](file:///workspaces/ascpt-clinic-pwa/css/print.css) |

---

## 3. Why Adding One Feature Currently Requires Modifying Many Files

A primary frustration in the current codebase is that **introducing a single new feature or modifying a business rule requires editing 6 to 10 unrelated files**. The architectural root causes are:

1. **Denormalized Domain Data:**  
   Because there is no backend relational engine or client GraphQL/ORM layer, entities duplicate each other's data (e.g., Doctor name and role are duplicated into User, Patient, Session, Appointment, and Shift Override). Modifying how doctors are identified requires updating all 5 entity handlers.
2. **Monolithic Central Sync Bus (`meta/syncVersion`):**  
   Whenever a new collection or field is added, `meta/syncVersion` handling in `db.js` must be updated, `_handle...SyncPulse()` must be added, suppression flags must be wired, and the boot sequence in `app.js` must be updated.
3. **Co-located Markup, Logic, and Styles:**  
   Because there are no reusable component templates (like React components), adding a field (e.g., "Clinical Program") requires:
   - Adding HTML form markup in 4 different modals in `index.html`.
   - Adding CSS styles in `css/views/patients.css`, `css/views/sessions.css`, and `css/views/admin.css`.
   - Adding parsing and validation logic in `js/patients.js`, `js/sessions.js`, and `js/audit.js`.
   - Adding dues calculation logic in `js/finance.js` and `js/doctor-dashboard.js`.
   - Adding print frame markup in `index.html` and rules in `css/print.css`.
4. **Manual DOM ID Registration:**  
   Any new interactive button or input requires creating an ID, registering it in `docs/DOM_COUPLING_MAP.md`, binding an event in a manager, and checking `tests/ui-components.test.js` to ensure none of the 25 quality gates were tripped.
