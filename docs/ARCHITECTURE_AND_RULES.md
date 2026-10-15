# ASCPT — Permanent Code & Project Organization Rules

This document contains the permanent engineering rules for the Alexandria Specialized Center for Physical Therapy (ASCPT).
The development team must follow these rules for every change, feature, bug fix, or refactoring task.

---

## 1. Golden Rule

**Do not break working code.**

Before changing anything:
1. Understand the existing code precisely.
2. Identify the code's actual responsibility and ownership.
3. Inspect dependencies between files.
4. Inspect related event listeners and functions.
5. Do not rewrite working code merely because of personal preference.

*Minimal change is preferred over unnecessary refactoring.*

---

## 2. Project Structure

Maintain a clear and strict separation between file types:

```
ascpt-clinic-pwa/
│
├── index.html
├── manifest.json
├── package.json
├── sw.js
├── README.md
│
├── css/
│   ├── design-tokens.css   # Tier 1: Design tokens, CSS variables, typography, light/dark themes
│   ├── base.css            # Tier 2: CSS reset, normalized defaults, scrollbar & typography base
│   ├── components/         # Tier 3: Reusable UI Component Library (Zero !important)
│   │   ├── buttons.css     # Standardized primary, secondary, outline, danger & icon buttons
│   │   ├── cards.css       # Surface cards, interactive stats, metric grids & containers
│   │   ├── chips-badges.css# Role, status, specialty, and contract chips & badges
│   │   ├── forms.css       # Unified input fields, custom select pickers & control groups
│   │   ├── modals.css      # Modal dialogs, stacked sub-modals, bottom-sheets & backdrops
│   │   ├── skeletons.css   # Shimmer loading animations & placeholder skeletons
│   │   └── tables.css      # Responsive data tables, sticky headers & striped data rows
│   ├── views/              # Tier 4: Scoped Modular Screen Stylesheets (Zero !important)
│   │   ├── shell.css       # App header, sidebar navigation, bottom nav & notification bells
│   │   ├── reception.css   # Waiting list, daily appointments grid & patient check-in
│   │   ├── patients.css    # Patient records, medical sheets, diagnoses & search grid
│   │   ├── doctor.css      # Doctor dashboard, monthly stats, patient history & clinical tabs
│   │   ├── sessions.css    # Daily sessions queue, home visits tabs, cycle tracking & batch forms
│   │   ├── admin.css       # User access controls, clinic settings, audit logs & system tools
│   │   ├── finance.css     # Income/expense ledgers, doctor dues, financial summary & monthly reports
│   │   └── claims.css      # Insurance companies management, claims batching & letter printing
│   ├── style.css           # Legacy transition sheet (shrunken by 77%, legacy fallbacks only)
│   └── print.css           # Print Engine: WiFi-printing, receipts, reports & A5 frames
│
├── js/
│   ├── app.js          # Application coordinator
│   ├── auth.js         # Authentication & current user state
│   ├── roles.js        # RBAC & permissions
│   ├── db.js           # Data persistence layer
│   ├── patients.js     # Patients & clinical sheets
│   ├── sessions.js     # Attendance & session tracking
│   ├── finance.js      # Reports, expenses & revenue
│   ├── claims.js       # Insurance claims management
│   ├── export.js       # Excel & PDF/Print exports
│   ├── audit.js        # Audit trail & logs
│   ├── pwa.js          # PWA installation & network status
│   ├── utils.js        # Pure helper functions
│   ├── notifications.js# Unified Push & In-App Notification Center
│
├── api/
│   ├── admin/users.js  # Privileged staff admin endpoint
│   └── notifications/  # Serverless push notification dispatch
│
├── assets/
│   ├── icons/
│   └── vendor/
│
└── docs/               # Architecture & documentation
```

- Do not place JavaScript randomly in the project root.
- Do not place CSS inside JavaScript.
- Do not place business logic inside HTML.

---

## 3. Single Responsibility Principle

Every file and module must have one clearly defined responsibility:

- `patients.js`: patient and clinical-sheet management only.
- `sessions.js`: session attendance and tracking only.
- `finance.js`: accounting, expenses, and financial reports.
- `auth.js`: login state and current-user identity.
- `roles.js`: role and authorization checks.
- `db.js`: data access and persistence layer only.
- `export.js`: exports and printing only.

---

## 4. `app.js` Is Not a God Object

- `app.js` is the Application Coordinator only.
- Its responsibilities are application initialization, module wiring, screen navigation, and global event management.
- It must not contain business logic, database queries, or export functions.

---

## 5. HTML Rules

- `index.html` contains semantic HTML structure plus IDs and classes only.
- **Inline event handlers are strictly forbidden:**
  `onclick`, `onchange`, `oninput`, `onsubmit`, `onload`, `onkeydown`, `onkeyup`.
- All events must be bound from JavaScript files through `addEventListener` or Event Delegation.

---

## 6. JavaScript Event Management

- Inspect existing listeners before adding a new listener to prevent duplication.
- Use Event Delegation for lists and dynamic elements instead of creating hundreds of individual listeners.

---

## 7. Naming Conventions

- Functions and variables: `camelCase`
- Constants: `UPPER_SNAKE_CASE`
- Classes: `PascalCase`
- Files: `kebab-case.js`

---

## 8. No Magic Numbers / Strings

- Use centralized constants for roles, states, and settings instead of repeated literal strings.

---

## 9. Centralize Configuration

- Centralize the App Version, Service Worker cache version, and initialization constants in one consistent location.

---

## 10. Data Layer Architecture

- Controlled data flow:
  `UI -> Feature Module -> DB Layer -> Storage`
- Direct, arbitrary access to `localStorage` or `Firestore` from the UI is prohibited.

---

## 11. Production Architecture

- Maintain strict separation between Presentation, Business Logic, Data Access, Auth, and Utilities.
- UI permissions exist to improve UX; actual security must be enforced by the Backend and Firestore Security Rules.

---

## 12. Authentication vs Authorization (AuthN vs AuthZ)

- Authentication: "Who is the user?"
- Authorization: "What is this user's permission?"
- Authorization must be enforced on the server side and in database security rules.

---

## 13. Single-Tenant Architecture

- The application operates as one clinic = one independent Firebase project (One Clinic = One Firebase Project).
- Collections are flat and directly rooted in Firestore (`patients`, `sessions`, `expenses`, `users`, `audit_logs`) with no use of `clinicId`.
- The Firebase project boundary itself is the tenant boundary.

---

## 14. No Client-Specific Forks

- Maintain one single codebase.
- Any clinic-specific customization must be implemented through configuration only, never by creating a separate code copy.

---

## 15. CSS Architecture & Zero `!important` Policy

- **No `!important` in new code:** It is strictly forbidden to add `!important` in any new feature or future modification. Rely exclusively on natural specificity, cascade order, and inherited CSS variables (`var(--token)`).
- **Approved modern alternatives:**
  1. Use CSS Variables to control colors, spacing, and themes without breaking specificity.
  2. Organize priorities using modern cascade layers (`@layer`).
  3. Preserve natural Media Query ordering by placing mobile rules after the base styles so they override them naturally without forcing priority.
- **Phased Removal Roadmap for Remaining Instances:**
  - Do not remove remaining `!important` declarations from legacy sections all at once, to avoid sudden breakage in stable screens. Schedule their removal in controlled phases by functional module.
  - The only future exception permitted is purely atomic utility classes (such as `.d-none` or print-only element hiding in `@media print`).
- Use standardized variables such as `--radius-md` and `--primary`; avoid arbitrary additions and duplicated rules.

---

## 16. Avoid Giant Files

- Split files logically by responsibility when a file accumulates multiple responsibilities.

---

## 17. Meaningful Comments

- Comments should explain **why** a solution or logic choice was made, not **what** obvious code is doing.

---

## 18. Strict Error Handling

- Silent `catch (e) {}` blocks are forbidden.
- Show understandable user-facing messages and log technical details in application logs.

---

## 19. Security & Sanitization

- Treat all user input as untrusted.
- Use `textContent` for text and sanitize any dynamic HTML to prevent XSS attacks.

---

## 20. No Secrets in Frontend

- Never store private API keys or passwords in frontend code or in the GitHub repository.

---

## 21. Dependency Discipline

- Do not add an external library unless absolutely necessary, and verify that it is secure and fully compatible with offline operation.

---

## 22. PWA & Offline-First

- Ensure all core application files and functionality work locally at 100% effectiveness without an internet connection.

---

## 23. Service Worker Compatibility

- Update the cache version whenever application files are modified so updates reach phones immediately.

---

## 24. Versioning

- Keep the version number aligned across `package.json`, `manifest.json`, and `sw.js`.

---

## 25. Git Discipline

- Use clear, standardized commit messages that describe the actual change (`feat:`, `fix:`, `refactor:`, `docs:`).

---

## 26. Inspection First

- Inspect project structure, dependencies, and data flow before starting to write a change.

---

## 27. Validation & Tests

- Perform strict validation with `node --check` and ensure the project has no syntax errors or duplicate IDs.

---

## 28. Scope Control

- Stay within the requested problem scope without imposing unrelated design or architectural changes.

---

## 29. Refactoring Policy

- Refactor ≠ Rewrite. Prefer a safe, localized change over rewriting an entire module.

---

## 30. Production Readiness

- Verify data flow, permissions, offline behavior, and the audit trail.

---

## 31. Healthcare Data Protection

- Treat patient data with the highest level of care and confidentiality, applying the principle of least privilege.

---

## 31.A. Intentional Decision: All Active Staff Can Read All Patient Records

- In `firestore.rules`, `allow read` on `/patients/{patientId}` is open to any active user (`isUserActive()`), regardless of role or the doctor associated with the patient.
- This is an **intentional product decision**, not a vulnerability: the current clinic model is a small single-clinic operation where doctors or reception staff may need to access any patient's record (covering an absent colleague, answering a phone inquiry, handling an emergency) without restrictive rules that disrupt daily workflow.
- **Decision boundary:** writes (`update`) to the medical sheet (`clinicalSheet`) remain restricted by role logic (doctors can edit the clinical sheet; reception staff can edit everything except the clinical sheet). Only reads are intentionally open.
- If the clinic grows into multiple branches or a large number of doctors and per-doctor record separation becomes necessary for privacy or operational reasons, **return to this decision and restrict reads by `doctorUid`**, using the same `doctorUid` logic already used for filtering in `js/doctor-dashboard.js`.

---

## 32. Demo vs Production

- Demo uses LocalStorage and safe simulation.
- Production requires a secure server and real encrypted authentication.

---

## 33. Do Not Carry Demo Shortcuts Into Production

- Any temporary experimental feature must remain in the demo environment and must not move to production until it has undergone full security preparation.

---

## 34. Continuous Documentation

- Document all architectural decisions and plans inside `docs/`.

---

## 35. Standard Post-Change Report

- Provide a standardized engineering report after every change describing the changes, risks, and test results.

---

## 36. Zero Guesswork

- When requirements are ambiguous, ask for clarification before implementation rather than guessing and risking an incorrect change.

---

## 37. Mandatory Full Project Delivery After Every Change

- Attach the complete project as one `.tar.gz` archive.
- Provide the project owner with a ready-to-paste Termux command containing extraction, automatic archive deletion, and GitHub upload.
- Follow the final-report template defined in this document.

## 38. Internal Note — Version Numbering History

- The version number was reset to v1.0.0 at the first actual delivery to a real client (after adding the patient-type field and linking it to the insurance letter).
- The last internal version before the reset was v2.9.8 (covering the complete security fix, audit trail, backup, doctor appointment schedule, and insurance renewal letter).
- When tracing older changes, use the internal v2.9.x reference rather than v1.0.0.

---

## 39. Automated Architectural Quality Gatekeepers

The project uses a strict automated test suite (`tests/ui-components.test.js`) containing **25 automated quality gatekeepers**. None may be broken:

1. **Zero Native Date Pickers:** Forbid `<input type="date">` and use the standardized calendar.
2. **Calendar Triggers Integrity:** Verify that `data-open-calendar` elements are correctly wired.
3. **Custom Picker Integrity:** Verify that `data-open-picker` elements are correctly wired.
4. **Batch Sessions Modal Compliance:** Verify toggle activation, selection, and the integrated button.
5. **App Coordinator Parity:** Register all doctor pickers and synchronization.
6. **Sub-Modals Navigation Parity:** Protect navigation between sub-modals and prevent date breakage (`skipHistory`).
7. **Contract Radio Name Parity:** Ensure contract-type field names match.
8. **Patient Modal Scroll Guardrail:** Guarantee safe scroll clearance (100px bottom clearance) and smooth scrolling.
9. **Insurance Claim Print Guardrail:** Isolate and format claim printing and wireless-print authorization.
10. **Bottom Footers & Safe Print Margins:** Maintain margins and footers for attendance cards and financial reports.
11. **Medical Statement Branding:** Preserve the clinic header and name on medical statements.
12. **Cash Receipt A5 Frame & Footer:** Maintain the A5 frame at 194mm height and fixed date placement.
13. **Insurance Renewal Letter A5 Frame & Footer:** Maintain the A5 frame and template for insurance renewal letters.
14. **Session Edit Scroll-to-Top:** Smoothly scroll to the top of the form when editing and completing.
15. **White-Label Centralization:** Keep the code free of hardcoded clinic names and rely on `clinic-config.js`.
16. **Sessions Screen Home Visits Tab:** Verify home-visit tabs, containers, and functions.
17. **ES Module Imports Integrity:** Verify 100% correctness of JavaScript module imports and named exports.
18. **Minimalist Pull-to-Force-Reload:** Verify the elegant circular pull widget, SVG ring, and PWA synchronization.
19. **Active View Persistence:** Restore the active screen immediately after page reload.
20. **Doctor Rates & Cache Invalidation:** Keep doctor rates aligned and clear local cache after changes.
21. **UX Polish & Unsaved Changes Protection:** Protect the patient form from accidental closing when unsaved changes exist and preserve the accounting shimmer behavior.
22. **Protected DOM Coupling Integrity:** Verify that all 700 static IDs protected by `docs/DOM_COUPLING_MAP.md` exist in `index.html`.
23. **Zero `!important` Architecture Gatekeeper:** Enforce 100% prohibition of `!important` in all screen stylesheets (`css/views/*.css`).
24. **HTML Inline Style Freeze Gatekeeper:** Freeze and prohibit arbitrary inline styles (`style="..."`) in `index.html`.
25. **Data Safety & XSS Gatekeeper:** Automatically verify application of the strict `escapeHTML()` sanitizer to all dynamic data in the six operational modules.
