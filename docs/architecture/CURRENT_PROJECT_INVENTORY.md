# ASCPT Clinic PWA — Current Project Inventory & Source Catalog
**Version:** 1.0.4 | **Audit Phase:** Greenfield Rewrite Pre-Migration Analysis  
**Repository Working Directory:** `/workspaces/ascpt-clinic-pwa`  
**Target Architecture:** Vanilla JavaScript → Modern React + TypeScript Architecture (ASCPT 2.0)

---

## 1. Executive Directory Structure

```text
/workspaces/ascpt-clinic-pwa
├── .eslintrc.json               # Legacy ESLint configuration
├── AGENTS.md                    # Operational rules & workflow boundaries for AI agents
├── FETCH_HEAD                   # Git internal fetch tracking
├── README.md                    # Project overview & architectural golden rules
├── api/                         # Vercel Serverless Functions (Firebase Admin SDK)
│   ├── admin/
│   │   └── users.js             # Privileged user management API (create/edit/delete staff)
│   └── notifications/
│       ├── send.js              # Serverless FCM push notification dispatcher
│       └── token.js             # FCM device token registration / revocation
├── assets/                      # Static vendor assets and local dependencies
│   └── vendor/
│       └── xlsx/
│           └── xlsx.full.min.js # SheetJS library for in-browser Excel data export
├── css/                         # CSS Architecture (Design Tokens, Base, Components, Views)
│   ├── base.css                 # Normalize, resets, scrollbar styling, core typography
│   ├── design-tokens.css        # Source of truth: colors, typography, elevations, radiuses
│   ├── media-queries.css        # Global responsive breakpoints & orientation helpers
│   ├── print.css                # Critical print engine (A5 frames, thermal receipts, reports)
│   ├── components/              # 12 Reusable UI component stylesheets (Zero !important)
│   │   ├── buttons.css          # Standard buttons, icon buttons, toggle states
│   │   ├── cards.css            # Surface cards, metric containers, dashboard cards
│   │   ├── chips-badges.css     # Chips, status badges, contract type indicators
│   │   ├── forms.css            # Inputs, custom select pickers, control groups
│   │   ├── header.css           # Header specific styles
│   │   ├── image-editor.css     # Clinical photo markup & canvas polish styles
│   │   ├── lightbox.css         # Fullscreen medical image lightbox overlay & filmstrip
│   │   ├── modals.css           # Modal dialogs, bottom sheets, multi-step sub-modals
│   │   ├── nav.css              # Desktop sidebar and mobile bottom navigation styles
│   │   ├── notifications.css    # Notification bell dropdown, unread counter badge
│   │   ├── skeletons.css        # Shimmer loading placeholders for tables and cards
│   │   └── tables.css           # Responsive tables, sticky headers, striped rows
│   ├── theme/
│   │   └── dark.css             # Dark theme overrides (color-scheme tokens)
│   └── views/                   # 11 Scoped screen-level stylesheets
│       ├── admin.css            # Admin cockpit, staff list, shift editor, audit logs
│       ├── appointments.css     # Recurring appointment matrix, schedule slots, waitlist
│       ├── claims.css           # Insurance ledger, claim statements, batches
│       ├── doctor.css           # Doctor portal, daily patient queue, earnings KPI cards
│       ├── finance.css          # Daily cash sheet, monthly revenue, doctor dues
│       ├── notifications.css    # Notifications view and history
│       ├── patients.css         # Patient registry, clinical sheet, medical tabs
│       ├── profile.css          # Current user profile & password change view
│       ├── reception.css        # Front-desk reception waiting list, quick check-in
│       ├── sessions.css         # Daily clinic session attendance & home visits queue
│       └── shell.css            # App layout shell, main grid, header and sidebar
├── docs/                        # Architecture guides, safety maps, and rules
│   ├── ARCHITECTURE_AND_RULES.md# 39 Permanent engineering rules and quality gates
│   ├── DOM_COUPLING_MAP.md      # 728 Protected DOM IDs tightly coupled to JS
│   ├── NOTIFICATIONS_GUIDE.md   # Push & In-App notifications architecture guide
│   └── architecture/            # ASCPT 2.0 Greenfield Rewrite Architecture Audit (Current)
├── firestore.rules              # Cloud Firestore security rules & RBAC enforcement
├── icons/                       # PWA application icons, apple-touch-icons, and splash screens
│   ├── apple-touch-icon.png     # iOS home screen icon (180x180)
│   ├── badge-72x72.png          # Push notification Android status bar badge (72x72)
│   ├── badge-96x96.png          # Push notification badge (96x96)
│   ├── badge-framed-96x96.png   # Framed notification badge
│   ├── favicon-32x32.png        # Web browser tab icon (32x32)
│   ├── icon-192.png             # Standard PWA launcher icon (192x192)
│   ├── icon-512.png             # Splash screen high-res icon (512x512)
│   └── splash/                  # iOS splash launch images across device resolutions (14 files)
├── index.html                   # Monolithic Single-Page Application HTML (6,111 lines)
├── js/                          # Frontend Vanilla JavaScript Application Modules
│   ├── app.js                   # Main application coordinator (2,643 lines)
│   ├── appointments.js          # Weekly recurring appointments & schedule matrix (2,989 lines)
│   ├── audit.js                 # Audit logs, staff management, clinical programs (1,605 lines)
│   ├── auth.js                  # Authentication lifecycle, profile hydration (531 lines)
│   ├── claims.js                # Insurance contracts, claims ledger, card printing (1,554 lines)
│   ├── clinic-config.js         # White-label clinic config, default programs, Firebase web config (113 lines)
│   ├── db.js                    # Cloud Firestore DAL & Sync Bus engine (6,212 lines)
│   ├── doctor-dashboard.js      # Doctor-scoped daily queue & monthly KPIs (1,308 lines)
│   ├── export.js                # Excel (SheetJS) and Wi-Fi print export engine (518 lines)
│   ├── finance.js               # Cash register, expenses, monthly reports, analytics (3,405 lines)
│   ├── firebase-init.js         # Firebase SDK v12.18.0 CDN loader & multi-tab cache (48 lines)
│   ├── firestore-audit.js       # Runtime Firestore instrumentation & telemetry engine (804 lines)
│   ├── notifications.js         # In-App notification center & FCM web client (874 lines)
│   ├── patients.js              # Patient records, clinical sheet, cycles, photo editor (5,485 lines)
│   ├── pwa.js                   # PWA lifecycle, pull-to-refresh, offline indicators (251 lines)
│   ├── roles.js                 # Role-based access control (RBAC) helpers (166 lines)
│   ├── sessions.js              # Daily session recording, batch forms, home visits (2,876 lines)
│   ├── theme.js                 # Dark / Light theme coordinator & storage sync (182 lines)
│   └── utils.js                 # Pure helper functions, formatting, Arabization (1,207 lines)
├── manifest.json                # Web App Manifest for PWA installation
├── package.json                 # Node dependencies and test runner script definitions
├── package-lock.json            # Lockfile for root npm dependencies
├── scripts/                     # Shell and Python utility scripts
│   ├── sync-logo.sh             # Script to sync clinic branding logo
│   ├── sync-roadmap-to-drive.sh # Backup roadmap document to Google Drive
│   └── update-icons.py          # Python script to regenerate PWA icons and splash screens
├── sw.js                        # Service Worker caching engine & FCM background handler (379 lines)
├── tests/                       # Automated Node.js integration & assertion tests (24 test suites)
│   ├── admin-analytics-cockpit.test.js
│   ├── audit-pagination.test.js
│   ├── calculations.test.js
│   ├── centralized-sync-bus.test.js
│   ├── clinic-settings.test.js
│   ├── clinical-programs.test.js
│   ├── cycle-renewal-rollback-safeguards.test.js
│   ├── desktop-display-crispness.test.js
│   ├── doctor-prefix-systemwide.test.js
│   ├── dynamic-doctor-resolution.test.js
│   ├── expenses-delta-sync.test.js
│   ├── firestore-audit.test.js
│   ├── mobile-native-feel.test.js
│   ├── notifications.test.js
│   ├── patient-sheet-sessions-sync.test.js
│   ├── phase2-deduplication.test.js
│   ├── phase3-role-scoping.test.js
│   ├── phase4-patients-delta-cache.test.js
│   ├── phase5-appointments-cache.test.js
│   ├── programs-settings-sync.test.js
│   ├── pwa-cache-lifecycle.test.js
│   ├── sessions-delta-sync.test.js
│   ├── sync-version-doc.test.js
│   └── ui-components.test.js
├── tools/
│   └── firestore-audit/         # Python offline analyzer for Firestore runtime audit traces
│       ├── README.md
│       ├── analyze.py
│       └── tests/
│           └── test_analyze.py
└── vercel.json                  # Vercel deployment routes, headers, and security rules
```

---

## 2. Source Code Metrics by Category

| Category | File Count | Total Lines of Code | Estimated Size (KB) | Primary Technology / Standard |
| :--- | :--- | :--- | :--- | :--- |
| **HTML Shell** | 1 | 6,112 lines | 356.6 KB | Semantic HTML5, RTL, Embedded SVG, Inline Modals |
| **JavaScript Modules (`js/`)** | 18 | 31,707 lines | 1,220.0 KB | ES2022 Modules (`<script type="module">`), Vanilla JS |
| **Vercel Functions (`api/`)** | 3 | 1,014 lines | 40.5 KB | Node.js ES Modules, Firebase Admin SDK v12.0.0 |
| **Service Worker (`sw.js`)** | 1 | 379 lines | 13.7 KB | Service Worker Cache API, Web Push FCM |
| **CSS Stylesheets (`css/`)** | 28 | 22,661 lines | 810.0 KB | Modern CSS (Design Tokens, Zero `!important`) |
| **Test Suites (`tests/`)** | 24 | 9,960 lines | 390.0 KB | Node.js `node:assert/strict`, Acorn AST parsing |
| **Python Tools (`tools/`)** | 2 | 1,150 lines | 47.0 KB | Python 3 Standard Library |
| **Total Production Core** | **77** | **73,983 lines** | **~2.88 MB** | Pure Web Standards (Vanilla Web Stack) |

---

## 3. Comprehensive File Inventory & Purpose

### 3.1 JavaScript Frontend Modules (`/js`)

| File Name | Lines | Purpose & Architectural Role | Classification |
| :--- | :--- | :--- | :--- |
| [`js/app.js`](file:///workspaces/ascpt-clinic-pwa/js/app.js) | 2,643 | Central application orchestrator; initializes all managers; binds navigation, modal stacks, hardware back button, theme, greeting, date formatting, and window globals. | **Core / Highly Coupled / Bottleneck** |
| [`js/appointments.js`](file:///workspaces/ascpt-clinic-pwa/js/appointments.js) | 2,989 | Weekly recurring schedule matrix (Saturday–Thursday, Friday excluded); doctor shifts; fast patient check-in; walk-in queue; doctor card deck. | **Feature-Specific / Large** |
| [`js/audit.js`](file:///workspaces/ascpt-clinic-pwa/js/audit.js) | 1,605 | Staff management (user list, shift & rates assignment, password reset); clinical programs catalog; clinic profile/branding; paginated audit logs. | **Feature-Specific / Admin Core** |
| [`js/auth.js`](file:///workspaces/ascpt-clinic-pwa/js/auth.js) | 531 | Firebase Auth state listener, profile hydration from `users/{uid}`, 0ms cached user session hydration, fail-closed authorization gate. | **Core / Shared** |
| [`js/claims.js`](file:///workspaces/ascpt-clinic-pwa/js/claims.js) | 1,554 | Insurance company catalog, insured patient lists, attendance card tracking, insurance claims ledger, batching, claim printing. | **Feature-Specific** |
| [`js/clinic-config.js`](file:///workspaces/ascpt-clinic-pwa/js/clinic-config.js) | 113 | Central clinic configuration singleton (`CLINIC_CONFIG`), white-label branding, default clinical programs, Firebase web client credentials. | **Core / Shared** |
| [`js/db.js`](file:///workspaces/ascpt-clinic-pwa/js/db.js) | 6,212 | Authoritative Cloud Firestore Data Access Layer; contains `AsyncIdbCache` (IndexedDB wrapper) and the Centralized Sync Bus (`meta/syncVersion`). | **Core / Extremely Large / Bottleneck** |
| [`js/doctor-dashboard.js`](file:///workspaces/ascpt-clinic-pwa/js/doctor-dashboard.js) | 1,308 | Doctor-scoped home screen; daily attendance queue for logged-in doctor; real-time session updates; monthly workload & earnings breakdown. | **Feature-Specific / Doctor Core** |
| [`js/export.js`](file:///workspaces/ascpt-clinic-pwa/js/export.js) | 518 | Data export module; generates Excel files (`.xlsx`) via SheetJS; Wi-Fi printing engine; dynamic body print classes management. | **Shared / Print Engine** |
| [`js/finance.js`](file:///workspaces/ascpt-clinic-pwa/js/finance.js) | 3,405 | Daily cash register; expenses ledger; monthly financial settlement; doctor dues calculation; insurance settlements; Admin Analytics Cockpit. | **Feature-Specific / Extremely Large** |
| [`js/firebase-init.js`](file:///workspaces/ascpt-clinic-pwa/js/firebase-init.js) | 48 | Initializes Firebase SDK v12.18.0 loaded directly via CDN; configures `persistentLocalCache` with `persistentMultipleTabManager`. | **Core / Shared** |
| [`js/firestore-audit.js`](file:///workspaces/ascpt-clinic-pwa/js/firestore-audit.js) | 804 | Telemetry & instrumentation interceptor for Firestore operations; tracks read counts, listeners, and query patterns in real-time. | **Diagnostic / Tooling** |
| [`js/notifications.js`](file:///workspaces/ascpt-clinic-pwa/js/notifications.js) | 874 | In-app notification center (bell dropdown, unread count badge, real-time listener on `users/{uid}/notifications`) and FCM Web Push registration. | **Shared / Feature** |
| [`js/patients.js`](file:///workspaces/ascpt-clinic-pwa/js/patients.js) | 5,485 | Patient directory; patient profile; physiotherapy clinical sheet; approval cycles & rollback safeguards; clinical photo editor & canvas polish. | **Feature-Specific / Extremely Large** |
| [`js/pwa.js`](file:///workspaces/ascpt-clinic-pwa/js/pwa.js) | 251 | PWA installation prompts; offline network status badges; custom pull-to-refresh reload widget. | **Shared / PWA** |
| [`js/roles.js`](file:///workspaces/ascpt-clinic-pwa/js/roles.js) | 166 | Role-Based Access Control (RBAC) definitions (`admin`, `doctor`, `receptionist`), dynamic UI visibility rules, permissions checker. | **Core / Shared** |
| [`js/sessions.js`](file:///workspaces/ascpt-clinic-pwa/js/sessions.js) | 2,876 | Daily clinic attendance registration; patient search & quick pickers; session pricing & doctor assignment; home visits queue & batch forms. | **Feature-Specific / Extremely Large** |
| [`js/theme.js`](file:///workspaces/ascpt-clinic-pwa/js/theme.js) | 182 | Light/dark theme toggle, system OS preference sync, theme persistence in `localStorage`. | **Shared** |
| [`js/utils.js`](file:///workspaces/ascpt-clinic-pwa/js/utils.js) | 1,207 | Pure utility functions: XSS `escapeHTML()`, date calculations, doctor name normalization (`formatDoctorName`), Eastern Arabic digit conversion (`toArabicDigits`). | **Core / Shared / Heavily Used** |

---

### 3.2 Serverless Backend Functions (`/api`)

| File Name | Lines | Purpose & Architectural Role | Classification |
| :--- | :--- | :--- | :--- |
| [`api/admin/users.js`](file:///workspaces/ascpt-clinic-pwa/api/admin/users.js) | 546 | Privileged user management via `firebase-admin/auth` and `firebase-admin/firestore`. Allows active admin to create staff (`POST`), edit rates/shifts (`PATCH`), and delete users (`DELETE`). | **Core / Serverless / Security Gate** |
| [`api/notifications/send.js`](file:///workspaces/ascpt-clinic-pwa/api/notifications/send.js) | 296 | Serverless push notification dispatcher. Validates caller ID token, writes notification to `users/{uid}/notifications`, sends push payload via FCM. | **Core / Serverless / Push** |
| [`api/notifications/token.js`](file:///workspaces/ascpt-clinic-pwa/api/notifications/token.js) | 172 | Registers or revokes user FCM Web Push device registration tokens in `users/{uid}/fcm_tokens`. | **Core / Serverless / Push** |

---

### 3.3 CSS Stylesheet Architecture (`/css`)

The CSS codebase follows a strict 4-Tier design hierarchy with a 100% zero `!important` policy across component and view styles:

```text
Tier 1: Design Tokens & CSS Variables     -> css/design-tokens.css, css/theme/dark.css
Tier 2: Base Reset & Normalized Styles    -> css/base.css, css/media-queries.css
Tier 3: Modular Reusable Components       -> css/components/*.css (12 files)
Tier 4: Scoped Screen Views               -> css/views/*.css (11 files)
Universal Print Engine Engine             -> css/print.css (Strictly isolated)
```

| File Name | Lines | Scope / Role |
| :--- | :--- | :--- |
| `css/design-tokens.css` | 316 | CSS custom properties: colors, spacing, borders, typography, shadow depths. |
| `css/base.css` | 868 | Normalized base resets, scrollbar styling, layout containers, typography baseline. |
| `css/media-queries.css` | 18 | Global responsive breakpoint rules. |
| `css/print.css` | 1,498 | Thermal printing, A5 frames (194mm height), Wi-Fi reports, clinical statements. |
| `css/theme/dark.css` | 23 | Dark theme token overrides. |
| `css/components/buttons.css` | 411 | Buttons, icon actions, primary/secondary/danger styles. |
| `css/components/cards.css` | 1,105 | Interactive metric cards, KPI surfaces, elevation containers. |
| `css/components/chips-badges.css` | 671 | Status tags, contract badges, program pills, doctor shift chips. |
| `css/components/forms.css` | 1,183 | Inputs, floating labels, radio toggles, custom dropdowns. |
| `css/components/header.css` | 53 | App top header bar, logo, clinic branding banner. |
| `css/components/image-editor.css` | 209 | Medical photo markup, canvas editor toolbar, drawing controls. |
| `css/components/lightbox.css` | 357 | Fullscreen photo viewer, zoom/pan overlays, thumbnail filmstrip. |
| `css/components/modals.css` | 2,587 | Modal dialogs, bottom sheets, multi-step renewal confirmation modals. |
| `css/components/nav.css` | 235 | Desktop sidebar navigation and mobile bottom tab bar. |
| `css/components/notifications.css`| 323 | Notification bell dropdown, badge indicator, notification cards. |
| `css/components/skeletons.css` | 418 | Shimmer loading placeholders for tables and summary cards. |
| `css/components/tables.css` | 119 | Responsive data tables, sticky table headers, striped rows. |
| `css/views/admin.css` | 1,640 | Admin cockpit, staff roster, doctor shift editor, audit logs list. |
| `css/views/appointments.css` | 1,130 | Appointments grid, time slot matrix, doctor appointment cards. |
| `css/views/claims.css` | 986 | Insurance company cards, claims ledger, claim batch cards. |
| `css/views/doctor.css` | 1,374 | Doctor dashboard, patient queue cards, monthly earnings KPI cards. |
| `css/views/finance.css` | 1,933 | Cash drawer, expenses register, monthly income reports, charts. |
| `css/views/notifications.css` | 172 | Full notifications view layout. |
| `css/views/patients.css` | 2,194 | Patient search, medical sheet layout, clinical evaluation sections. |
| `css/views/profile.css` | 520 | User account profile, security credentials form. |
| `css/views/reception.css` | 521 | Front desk waiting room queue, check-in quick actions. |
| `css/views/sessions.css` | 1,198 | Session attendance list, batch session forms, home visit tabs. |
| `css/views/shell.css` | 599 | App shell container, main viewport grid, responsive shell. |

---

### 3.4 Single-Page Application HTML (`index.html`)

The application lives entirely inside a single HTML file: [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html) (6,112 lines, 356.6 KB).  
It is partitioned into 8 standardized architectural zones:

- **Zone 1: Document Head & Core Assets (Lines 1–202):** Metadata, viewport configuration, pre-paint inline scripts (`__ASCPT_INITIAL_USER` zero-flicker role hydration, dark mode detection, mobile zoom prevention), CDN preconnects, stylesheet imports.
- **Zone 2: Pre-paint Security Guards & Print Universal Header (Lines 203–280):** Hidden pre-paint banners, printable letterhead, pull-to-refresh visual indicator.
- **Zone 3: Application Shell & Navigations (Lines 281–460):** Top navigation bar, clinic title, desktop sidebar (`.sidebar`), mobile bottom navigation (`.bottom-nav`).
- **Zone 4: Feature View Sections (Lines 461–2,700):**
  - `#view-dashboard` (Dashboard admin cockpit & doctor dashboard)
  - `#view-reception` (Waiting list and daily check-ins)
  - `#view-patients` (Patient list and search)
  - `#view-patient-sheet` (Full clinical sheet with medical evaluation tabs)
  - `#view-sessions` (Daily sessions attendance and home visits tabs)
  - `#view-appointments` (Weekly recurring schedule grid)
  - `#view-finance` (Daily financial ledger, expenses, monthly report)
  - `#view-claims` (Insurance claims and companies)
  - `#view-admin` (Staff management, clinical programs, audit trail, clinic settings)
  - `#view-notifications` (System notifications history)
  - `#view-profile` (User profile and password reset)
- **Zone 5: Feature Modals & Forms (Lines 2,701–5,100):** Over 25 distinct modals (Patient add/edit, Session registration, Batch sessions, Move appointment, Shift overrides, Cash handoff, Settle claims, Add expense, etc.).
- **Zone 6: Universal System Pickers & Feedback (Lines 5,101–5,500):** Custom calendar picker (`#custom-calendar-modal`), custom select picker (`#custom-picker-modal`), custom confirmation dialog (`#custom-dialog-modal`), toast container (`#toast-container`).
- **Zone 7: Printable Document Templates (Lines 5,501–6,000):** Direct children of `<body>` styled for `@media print` (Attendance cards `#printable-attendance-cards`, Cash receipt `#printable-cash-receipt`, Insurance letter `#printable-insurance-letter`, Medical statement `#printable-medical-statement`).
- **Zone 8: Application Scripts & Service Worker Lifecycle (Lines 6,001–6,112):** Main ES module script (`<script type="module" src="js/app.js">`), Service Worker registration, auto-update notification and reload handler.

---

### 3.5 Service Worker & PWA Assets

- [`sw.js`](file:///workspaces/ascpt-clinic-pwa/sw.js): Implements `ascpt-prod-v1.0.4` offline cache. Pre-caches 72 core assets (all HTML, CSS, JS, icons, and CDN bundles). Provides a 2,500ms network timeout fallback to cache for offline resilience. Handles incoming Web Push notifications and notification click actions.
- [`manifest.json`](file:///workspaces/ascpt-clinic-pwa/manifest.json): Declares standalone PWA configuration, theme color (`#0284c7`), background color (`#ffffff`), Arabic text direction (`rtl`), and high-resolution maskable icons.
- `icons/`: Contains 14 iOS splash screen images covering common iPhone and iPad viewports, standard PWA launcher icons, and notification badges.

---

### 3.6 Automated Tests Catalog (`/tests`)

The project contains 24 Node.js test suites totaling 9,960 lines. All tests run cleanly with `npm test`:

1. `calculations.test.js` (2,107 lines): Exhaustive unit tests for shift mapping, doctor dues, last-session auto-restore, recurring appointments, Eastern Arabic digit conversion, and approval cycles.
2. `sync-version-doc.test.js` (1,472 lines): Verifies `meta/syncVersion` single-doc update contracts across all database mutations.
3. `clinical-programs.test.js` (819 lines): Program definitions, Junior/Senior pricing logic, and active/inactive status toggles.
4. `sessions-delta-sync.test.js` (725 lines): Session delta pulse processing, write suppression, and local cache updates.
5. `ui-components.test.js` (542 lines): **The 25 Architectural Quality Gates** (Zero native date pickers, DOM coupling integrity, zero `!important`, escapeHTML audit).
6. `expenses-delta-sync.test.js` (456 lines): Financial expense delta synchronization.
7. `patient-sheet-sessions-sync.test.js` (360 lines): Clinical sheet sessions synchronization and cycle calculations.
8. `dynamic-doctor-resolution.test.js` (356 lines): Doctor name resolution, ranking hierarchy, and title prefixes.
9. `cycle-renewal-rollback-safeguards.test.js` (354 lines): Approval cycle renewal validation, confirmation safeguards, and rollback operations.
10. `centralized-sync-bus.test.js` (342 lines): Multi-client sync bus subscription management and lifecycle.
11. `firestore-audit.test.js` (335 lines): Verification of telemetry instrumentation and read tracking.
12. `programs-settings-sync.test.js` (292 lines): Settings and programs cloud synchronization.
13. `admin-analytics-cockpit.test.js` (239 lines): Admin dashboard analytics, charts markup, and period selectors.
14. `doctor-prefix-systemwide.test.js` (236 lines): Enforces standard "د." prefix across all database write methods.
15. `pwa-cache-lifecycle.test.js` (213 lines): Verifies cache versions and service worker cache manifest consistency.
16. `notifications.test.js` (194 lines): FCM payload formats and notification center state transitions.
17. `mobile-native-feel.test.js` (169 lines): Touch ergonomics, viewport settings, and mobile gesture controls.
18. `clinic-settings.test.js` (162 lines): Clinic branding overrides, logo handling, and contact details persistence.
19. `phase5-appointments-cache.test.js` (161 lines): 24-hour appointments cache and delta updates.
20. `phase4-patients-delta-cache.test.js` (155 lines): Patient directory cache invalidation and delta fetches.
21. `desktop-display-crispness.test.js` (134 lines): Desktop UI contrast, typography crispness, and sidebar layout.
22. `phase2-deduplication.test.js` (57 lines): Deduplication tests for doctor names and categories.
23. `audit-pagination.test.js` (52 lines): Pagination contracts for system audit logs.
24. `phase3-role-scoping.test.js` (28 lines): RBAC view filtering and permission checks.

---

## 4. Architectural File Classification

### 4.1 Core Files (Foundation of the application)
- `index.html`: The entire view tree and modal framework.
- `js/app.js`: Master application coordinator and state anchor.
- `js/auth.js`: Authentication and user profile hydration.
- `js/roles.js`: Permission boundaries and UI gating.
- `js/db.js`: Data persistence layer and synchronization bus.
- `js/firebase-init.js`: Cloud Firebase client initialization.
- `js/clinic-config.js`: Configuration and branding singleton.
- `js/utils.js`: Core string, date, currency, and DOM formatting utilities.
- `firestore.rules`: Cloud database security rules.
- `sw.js`: Service worker caching and offline fallback.

### 4.2 Feature-Specific Files
- `js/patients.js`: Patient records, clinical physiotherapy sheet, photo editor.
- `js/sessions.js`: Daily attendance, batch recording, home visits.
- `js/appointments.js`: Weekly recurring scheduling matrix, waitlist.
- `js/finance.js`: Cash accounting, expenses, doctor dues, monthly report.
- `js/claims.js`: Insurance claims, company contracts, attendance cards.
- `js/doctor-dashboard.js`: Doctor daily queue and workload KPI views.
- `js/audit.js`: Staff administration, clinical programs, system audit logs.
- `js/notifications.js`: Push and in-app notifications.
- `api/admin/users.js`: Staff creation and user management endpoint.
- `api/notifications/send.js` & `token.js`: Push notification dispatch endpoints.

### 4.3 Shared Files
- `js/export.js`: Report generation and printing classes.
- `js/pwa.js`: Mobile PWA and pull-to-refresh handling.
- `js/theme.js`: Dark/light mode switching.
- `css/design-tokens.css`: Shared design tokens.
- `css/components/*.css`: Reusable UI component stylesheets.

### 4.4 Suspicious & Highly Coupled Areas
- **`docs/DOM_COUPLING_MAP.md` (728 Protected DOM IDs):**  
  728 unique element IDs in `index.html` are directly accessed by JavaScript via `document.getElementById()`. Modifying an ID in HTML immediately breaks JavaScript logic.
- **Monolithic God Objects (`js/db.js` & `index.html`):**  
  `js/db.js` (6,212 lines) contains both low-level cache implementations (`AsyncIdbCache`), cloud network operations, sync bus pulse logic, and domain-specific query methods for every business entity in the system.
- **Global `window` Namespace Pollution:**  
  `window.app`, `window.auth`, `window.db`, `window.patientsManager`, `window.sessionsManager`, `window.appointmentsManager`, `window.financeManager`, `window.exportManager`, `window.auditManager`, `window.claimsManager`, `window.doctorDashboardManager`, `window.notificationsManager`, and `window.themeManager` are all attached to the global `window` object in `js/app.js`.
- **Custom Delta Sync Engine (`meta/syncVersion`):**  
  Because Firebase Spark limits read operations to 50,000/day, the application does not use standard Firestore collection listeners. Instead, all clients listen to a single document (`meta/syncVersion`) and manage their own local diffs in IndexedDB. This introduces concurrency and race conditions when multiple clients write simultaneously.
- **Base64 Clinical Images in Firestore:**  
  Patient medical photos are compressed to base64 JPEG data URLs and written directly into Firestore subcollections (`patients/{id}/images`) rather than using Firebase Storage, bloating document sizes and consuming Firestore quotas.
