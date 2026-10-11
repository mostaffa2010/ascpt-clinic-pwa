# ASCPT Clinic PWA — Current UI & UX Architecture Audit
**Version:** 1.0.4 | **Audit Phase:** Greenfield Rewrite Pre-Migration Analysis  
**Repository Working Directory:** `/workspaces/ascpt-clinic-pwa`  
**Target Architecture:** Modern React + TypeScript Architecture (ASCPT 2.0)

---

## 1. Screen & Navigation Architecture

The application is structured as a **Single-Page Application (SPA)** rendered into a single DOM tree. All screens are direct children of the application shell container (`#main-content`) in [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html).

### 1.1 Complete Screen Catalog (11 Views)

| View ID | Title in Arabic | Key Functionality | Primary Stylesheet | Coupled Manager |
| :--- | :--- | :--- | :--- | :--- |
| `#view-dashboard` | الرئيسية (لوحة التحكم) | Admin Analytics Cockpit (Admin) OR Daily Assigned Queue (Doctor) | `css/views/admin.css` / `css/views/doctor.css` | `finance.js` / `doctor-dashboard.js` |
| `#view-reception` | الاستقبال والانتظار | Front-desk daily waiting list, walk-in registration, arrival check-in | `css/views/reception.css` | `appointments.js` |
| `#view-patients` | سجل المرضى العام | Patient directory, search, filter chips, add/edit patient triggers | `css/views/patients.css` | `patients.js` |
| `#view-patient-sheet`| الشيت الطبي السريري | Full physiotherapy evaluation sheet, clinical tabs, clinical photos | `css/views/patients.css` | `patients.js` |
| `#view-sessions` | الحضور والجلسات | Daily clinic attendance queue, session registration, home visits | `css/views/sessions.css` | `sessions.js` |
| `#view-appointments`| جدول المواعيد الأسبوعي| Master recurring weekly schedule matrix (Sat–Thu), slot manager | `css/views/appointments.css`| `appointments.js` |
| `#view-finance` | الحسابات والمالية | Daily cash register, expenses ledger, monthly reports, doctor dues | `css/views/finance.css` | `finance.js` |
| `#view-claims` | مطالبات التأمين | Insurance companies, insured patients, claims batches, cards | `css/views/claims.css` | `claims.js` |
| `#view-admin` | إعدادات النظام | Staff roster, clinical programs, clinic profile/branding, audit trail | `css/views/admin.css` | `audit.js` |
| `#view-notifications`| مركز التنبيهات | System notification history, push permission status | `css/views/notifications.css`| `notifications.js` |
| `#view-profile` | حسابي | Current user profile, shift info, password change | `css/views/profile.css` | `auth.js` |

---

### 1.2 Navigation Systems

The application provides dual navigation tailored to device viewports:

1. **Desktop Navigation (`.sidebar`):**
   - Fixed vertical sidebar on the right side of the screen (RTL layout).
   - Contains clinic branding, user avatar, and 11 navigation links (`.nav-link[data-view="..."]`).
   - Role-scoped items are dynamically shown or hidden via CSS classes on `<body>` (e.g. `role-doctor` hides Finance, Sessions, and Appointments).
2. **Mobile Bottom Navigation (`.bottom-nav`):**
   - Fixed bottom tab bar (`.bottom-nav`) displayed on screens with `max-width: 900px`.
   - Displays 4 to 5 core navigation icons (`.b-nav-item[data-view="..."]`) based on active user role.
   - Includes haptic vibration feedback (`triggerHaptic(10)`) on tab tap.
3. **Hardware Back Button Handling:**
   - In [`js/app.js#L170`](file:///workspaces/ascpt-clinic-pwa/js/app.js#L170), the coordinator intercepts the browser / Android hardware back button via the `popstate` event.
   - If a modal is open in `_openModalStack`, the back button closes the top modal rather than leaving the application.
   - If the user is on a secondary view, it navigates back to `#view-dashboard`.

---

## 2. Modals, Pickers, & Feedback Overlays

### 2.1 Modal Architecture (Over 25 Unique Modals)
All modals in `index.html` share a unified container pattern:
```html
<div id="modal-[name]" class="modal-backdrop" role="dialog" aria-modal="true">
  <div class="modal-dialog">
    <div class="modal-header">...</div>
    <div class="modal-body">...</div>
    <div class="modal-footer">...</div>
  </div>
</div>
```
- **Modal Stacking (`_openModalStack`):** The application supports nested sub-modals (e.g., clicking "Add Insurance Company" from inside the "Add Patient" modal). The coordinator manages active z-index stacking and tracks open modal IDs.
- **Backdrop Dismissal:** Clicking outside the modal dialog or clicking `[data-close-modal]` closes the modal.
- **Unsaved Changes Protection:** The patient clinical sheet modal tracks dirty state; if form fields have been modified, closing the modal requires user confirmation.

### 2.2 Universal Custom Pickers (Zero Native Controls Policy)
Per engineering quality gate 1 in `ARCHITECTURE_AND_RULES.md`, **native browser `<input type="date">` controls are strictly forbidden** because their behavior varies wildly across Android Chrome, iOS Safari, and desktop browsers.

1. **Custom Calendar Picker (`#custom-calendar-modal`):**
   - Centralized Arabic calendar dialog triggered via `[data-open-calendar]`.
   - Supports selecting individual dates, date ranges, and month pickers.
   - Highlights Fridays as non-working days.
2. **Custom Select Picker (`#custom-picker-modal`):**
   - Replaces native `<select>` dropdowns for critical mobile forms.
   - Rendered as a bottom-sheet picker on mobile devices for easy thumb reachability.
3. **Custom Confirmation Dialog (`#custom-dialog-modal`):**
   - Replaces native `window.confirm()` and `window.alert()`.
   - Controlled asynchronously via `app.showCustomDialog({ title, message, confirmText, cancelText, danger })`.

### 2.3 Notifications & Feedback
- **Toast Engine (`#toast-container`):**  
  Floating snackbar alerts managed by `app.showToast(message, type, duration)`. Supports `success`, `error`, `warning`, and `info` styles with entrance animations.
- **Skeletons & Shimmer Loaders:**  
  Tables and stat cards display shimmering placeholder rectangles (`css/components/skeletons.css`) while data fetches are in progress.

---

## 3. Data Presentation & Layout Primitives

### 3.1 Responsive Data Tables vs Card Decks
1. **Desktop Presentation:**
   - Wide multi-column data tables (`.data-table`) with sticky headers (`position: sticky; top: 0`).
   - Striped alternating row backgrounds.
2. **Mobile Presentation:**
   - On viewports `< 768px`, data tables collapse into stacked card layouts (`.mobile-card-row`).
   - Doctor schedule in `appointments.js` utilizes an interactive **Swipeable Doctor Card Deck** (`initDocStackDeck`) allowing doctors to swipe left/right between appointment days.

### 3.2 Admin Analytics Cockpit
- Implemented in `css/views/admin.css` and `js/finance.js`.
- Features 3 interactive analytics widgets:
  1. Income vs. Expense monthly comparison with interactive value badges (`.chart-bar-badge`).
  2. Day-of-week session density with horizontal momentum scrolling (`.days-chart-scroll-wrapper`).
  3. Doctor workload progress bars (`.doc-workload-progress-bar`).

---

## 4. Print Engine Architecture (`css/print.css`)

Printing in ASCPT is a **mission-critical clinical workflow** used daily for receipts, insurance renewal letters, and medical statements on thermal and Wi-Fi printers.

### 4.1 Global Print Guard & Theme Locking
- In [`js/app.js#L1-L68`](file:///workspaces/ascpt-clinic-pwa/js/app.js#L1-L68), `window.print` is wrapped with a global re-entrancy lock:
  - Disables duplicate calls while printing is in progress.
  - Blurs active element to prevent Android Chrome from replaying the click event on return.
  - Disables print trigger buttons for 1,000ms after window regains focus.

### 4.2 Standard Printable Document Templates
All printable documents are isolated children of `<body>`:

| Template ID | Target Paper Format | Intended Usage | Key Layout Constraints |
| :--- | :--- | :--- | :--- |
| `#printable-cash-receipt` | A5 Portrait | Patient cash payment receipt | Fixed frame height: 194mm; clinic header; dual signature blocks. |
| `#printable-insurance-letter` | A5 Portrait | Formal insurance renewal letter | Official clinical statement; session counts; medical diagnosis. |
| `#printable-medical-statement` | A5 Portrait | Medical fitness / treatment statement | Free-text medical findings; clinical director signature. |
| `#printable-attendance-cards` | A5 Multi-card | Patient attendance stamp card | Multi-box attendance grid with treatment checkboxes. |
| `#view-finance` Print Mode | A4 Landscape / Portrait | Daily & monthly financial ledger | Dynamic body print classes (`printing-daily`, `printing-monthly`). |

---

## 5. UI Inconsistencies & Duplication Audit

1. **Inconsistent Table Implementations:**  
   Every manager (`patients.js`, `sessions.js`, `finance.js`, `claims.js`, `audit.js`) constructs its own table HTML strings independently, resulting in slight variances in column paddings, status badge styling, and empty state messages.
2. **Duplicated Search & Filter Inputs:**  
   Patient search is implemented separately in:
   - `patients.js` (Main patient directory)
   - `sessions.js` (Session registration patient picker)
   - `appointments.js` (Appointment booking patient picker)
   - `claims.js` (Insured patient filter)
3. **Modal DOM Duplication:**  
   There are more than 25 distinct modals hardcoded into `index.html`. Many modals share identical form control groups (e.g., Doctor selection, Clinical Program selection, Insurance Company selection), but each modal duplicates the HTML markup.
4. **Number Formatting Discrepancies:**  
   Some views format prices using `toArabicDigits(val + ' ج.م')`, while others use raw numbers or append `'جنيه'`.

---

## 6. Target Reusable UI Primitives for React Rewrite (ASCPT 2.0)

During the React + TypeScript rewrite, the following components should be designed as standardized, strongly-typed primitives:

1. **`AppShell`**: Unifies desktop sidebar, mobile bottom tab bar, responsive top header, and user profile badge.
2. **`DataTable<T>`**: Generic, virtualized, responsive data table with built-in sorting, search filtering, pagination, and mobile card collapse.
3. **`Modal` & `BottomSheet`**: Composable dialog framework with focus trapping, portal rendering, and escape/backdrop handling.
4. **`DatePicker`**: Accessible Arabic calendar component supporting single date, range, and month picking, with Friday exclusion presets.
5. **`SelectPicker<T>`**: Dropdown and mobile bottom-sheet picker supporting search, async data loading, and custom item templates.
6. **`DoctorSelect`**: Domain-specific picker that formats doctor names ("د."), displays doctor rank, and filters by on-duty shift.
7. **`ClinicalProgramSelect`**: Program selector that automatically resolves junior vs senior pricing.
8. **`PrintFrame`**: Reusable A5 / thermal print wrapper that handles page margins, clinic letterheads, and Wi-Fi print styles cleanly.
9. **`StatusBadge`**: Unified badge primitive for appointment statuses, payment statuses, and contract types.
10. **`ToastProvider`**: Context-driven notification snackbar system.
