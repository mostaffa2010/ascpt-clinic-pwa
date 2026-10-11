# ASCPT Clinic PWA — Current Performance Audit & Read-Cost Analysis
**Version:** 1.0.4 | **Audit Phase:** Greenfield Rewrite Pre-Migration Analysis  
**Repository Working Directory:** `/workspaces/ascpt-clinic-pwa`  
**Target Architecture:** Modern React + TypeScript Architecture (ASCPT 2.0)

---

## 1. Executive Summary & Cost Constraints

The ASCPT clinic management system operates under strict environmental performance and cost constraints:

1. **Firebase Spark Plan Quota:** A hard limit of **50,000 document reads/day**. Exceeding this limit immediately locks the application until midnight PST, rendering the clinic unable to check in patients, look up medical sheets, or record payments.
2. **Clinic Operational Safety Budget:** The target is to stay within **~10,000 reads/day** to absorb traffic spikes without risking clinic downtime.
3. **Hardware Environment:** Used simultaneously on desktop reception PCs, tablets, and doctors' personal mobile phones (often over cellular data or clinic Wi-Fi).

This audit identifies the primary performance bottlenecks, read-cost amplifiers, memory bloat, and DOM rendering overheads present in the current production architecture.

---

## 2. Firestore Read Amplification & Query Inefficiencies

### 2.1 Unbounded Queries on Large Collections
- **Observed Code:**
  In [`js/db.js`](file:///workspaces/ascpt-clinic-pwa/js/db.js), several query methods load broad sets of documents without strict server-side limits:
  - `db.getSessions(filterDate)`: If no date filter is passed, it loads up to 1,000 sessions.
  - `db.getPatients()`: Loads 300 patients in the initial burst.
  - `db.getAuditLogs()`: Fetches unpaginated batches unless options are configured.
- **Impact:** As the clinic's historical record count grows (e.g., after 2 years of daily clinic sessions), cold-start fetches will rapidly exceed the 10,000 daily read target.

### 2.2 Cold Start Read Burst
When a user launches the application with a cleared browser cache (e.g., private browsing, new device, or after clearing site data), the boot sequence in `app.js` executes multiple parallel queries:
1. `auth.resolveUserProfile`: 1 read
2. `db.syncAndSeedCloudOptions`: 6 reads (`clinical_options/*`)
3. `db.loadClinicSettings`: 1 read (`clinic_settings/branding`)
4. `db.getInsuranceCompanies`: 2 reads (`insurance_companies/*`)
5. `db.getPatients`: 100–300 reads (`patients`)
6. `db.getSessions` (Today): 20–80 reads (`sessions`)
7. `db.getAppointments`: 50–150 reads (`appointments`)
8. `notifications.init`: 25 reads (`users/{uid}/notifications`)
9. `auditManager.init` (if admin): 20 reads (`audit_logs`)
- **Total Cold Start Burst:** **225 to 585 reads on a single device launch**.  
  If 5 clinic staff members open the application simultaneously in the morning on cleared devices, 2,500+ reads (25% of the daily safety budget) are consumed within 5 minutes.

### 2.3 Overlapping & Redundant Realtime Listeners
- **The Issue:**
  - The Centralized Sync Bus (`meta/syncVersion`) is listening on all connected devices.
  - Concurrently, `doctor-dashboard.js` creates a dedicated `subscribeToDoctorSessionsSync` listener that independently watches sessions for that doctor.
  - Concurrently, `notifications.js` maintains an active `onSnapshot` listener on `users/{uid}/notifications`.
- **Impact:** Redundant document snapshots and dual network listeners observing overlapping slices of data.

---

## 3. Payload & Document Size Bloat

### 3.1 Base64 Clinical Images in Firestore Documents
- **Location:** [`js/patients.js#L4328`](file:///workspaces/ascpt-clinic-pwa/js/patients.js#L4328) and `patients/{id}/images/{imageId}`.
- **The Finding:**  
  Clinical X-rays, MRI scans, and posture photographs are compressed as base64 JPEG strings and stored directly in Firestore document fields (`dataUrl`, `thumbnailUrl`).
- **Impact:**  
  A single medical image can measure **300KB to 800KB**. Storing binary images in Firestore:
  1. Bloats document download payloads by 33% (inherent base64 encoding overhead).
  2. Greatly increases Firestore bandwidth usage.
  3. Slows down document serialization and IndexedDB cache writes.
  4. Firebase Cloud Storage should be used for all binary media, storing only HTTPS download URLs in Firestore.

### 3.2 Monolithic Patient Documents with Embedded Clinical Sheets
- **Location:** `patients/{patientId}`.
- **The Finding:**  
  The entire physiotherapy evaluation sheet (`clinicalSheet` map: medical history, precautions, investigations, physical assessments, re-evaluation notes) is embedded directly within the root patient document alongside simple demographics (name, phone).
- **Impact:**  
  When the reception desk searches for a patient by phone number or lists patients in a dropdown, the entire clinical evaluation sheet for each patient is transferred over the wire, even though reception only needs the patient's name and ID.

---

## 4. DOM Rendering Bottlenecks & Memory Overhead

### 4.1 Massive Full-Table Re-renders via `innerHTML`
- **Observed Pattern:**
  ```javascript
  // In patients.js, sessions.js, finance.js:
  tbody.innerHTML = generatedHtmlString;
  ```
- **The Performance Cost:**
  1. **Garbage Collection Pressure:** When a table containing 200 patient rows is filtered or updated, the browser discards hundreds of existing DOM nodes and parses a 50KB+ HTML string into new nodes.
  2. **Reflow & Layout Thrashing:** Ingesting massive HTML strings into the live DOM triggers full synchronous layout recalculations and style re-evaluations.
  3. **Event Listener Re-binding:** Because elements are constantly destroyed and recreated, event handlers must be re-bound or delegated.
  4. **Loss of Scroll & Input Focus:** Re-rendering replaces active inputs, causing mobile keyboards to dismiss and scroll positions to jump.

### 4.2 Monolithic 6,111-Line HTML Parsing at Boot
- **Location:** [`index.html`](file:///workspaces/ascpt-clinic-pwa/index.html) (356.6 KB).
- **The Finding:**  
  All 11 screens, 25 modals, and 4 print frames are present in the DOM simultaneously from initial page load.
- **Impact:**  
  The browser must parse 6,111 lines of HTML, construct an initial DOM tree of thousands of nodes, and calculate CSS specificity for all elements before the user even logs in.

### 4.3 Absence of List Virtualization
- **The Finding:**  
  Neither the patient list, sessions queue, nor appointments matrix implement virtual scrolling (windowing).
- **Impact:**  
  On mobile devices with modest CPU and memory, scrolling through 300+ patient rows causes noticeable frame drops and jank during touch gestures.

---

## 5. Script Evaluation & Network Delivery

### 5.1 Unbundled Source Code Delivery
- **The Finding:**  
  The application loads 18 unbundled JavaScript modules directly via ES module `<script type="module">` tags, plus 3 external CDN scripts from `https://www.gstatic.com/firebasejs/12.18.0/`.
- **Impact:**  
  The browser must perform sequential HTTP requests to resolve the entire ES module import graph. While HTTP/2 mitigates connection latency, modern tree-shaking and minification are completely absent.
- **Unminified Payload Size:**  
  The frontend JavaScript alone measures **~1.22 MB uncompressed and unminified**.

### 5.2 Expensive In-Memory Financial Calculations
- **Location:** [`js/finance.js#L2528-L2900`](file:///workspaces/ascpt-clinic-pwa/js/finance.js#L2528-L2900).
- **The Finding:**  
  Monthly financial reports aggregate all sessions for a calendar month (hundreds of documents), grouping by doctor, checking seniority rates, computing body part multipliers, and cross-referencing patient contract types synchronously on the main UI thread.
- **Impact:**  
  On low-end mobile devices, generating the monthly report freezes the UI thread for 300–600ms, triggering "Page Unresponsive" warnings on older Android devices.

---

## 6. Performance Audit Summary Matrix

| Problem Area | Severity | Root Cause | Practical Consequence |
| :--- | :--- | :--- | :--- |
| **Cold Start Burst** | **CRITICAL** | Multiple uncoordinated startup queries across collections | Consumes up to 585 reads per cold launch; risks hitting 50K daily quota |
| **Base64 Images in Firestore** | **HIGH** | Photos stored as base64 in document fields | Huge document sizes (up to 800KB), bandwidth waste, IDB storage exhaustion |
| **Full `innerHTML` Re-renders** | **HIGH** | Monolithic string concatenation without virtual DOM | Layout thrashing, mobile jank, loss of focus and scroll position |
| **Embedded Clinical Sheets** | **HIGH** | `clinicalSheet` stored in root `patients/{id}` doc | Heavy payloads for simple patient lookups |
| **Monolithic `index.html`** | **MEDIUM** | 6,111 lines parsed at startup | Initial DOM tree contains thousands of dormant nodes |
| **Unbundled JS Delivery** | **MEDIUM** | 18 unbundled ES modules, no minification | ~1.22 MB unminified script payload |
| **Main-Thread Calculations** | **MEDIUM** | Synchronous monthly aggregation over hundreds of sessions | Main thread freeze (300–600ms) on mobile devices |
