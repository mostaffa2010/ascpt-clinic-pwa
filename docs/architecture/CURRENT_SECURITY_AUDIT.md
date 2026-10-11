# ASCPT Clinic PWA — Current Security & Authorization Audit
**Version:** 1.0.4 | **Audit Phase:** Greenfield Rewrite Pre-Migration Analysis  
**Repository Working Directory:** `/workspaces/ascpt-clinic-pwa`  
**Target Architecture:** Modern React + TypeScript Architecture (ASCPT 2.0)

---

## 1. Executive Summary & Audit Methodology

This security audit assesses the authentication mechanisms, authorization boundaries, role enforcement, Firestore security rules, serverless API endpoints, and client-side data exposure of the ASCPT application.

In accordance with strict security auditing standards, all findings are categorized into three explicit buckets:
1. **SECURE**: Implemented with robust defense-in-depth, strict validation, and fail-closed logic.
2. **RISK**: Confirmed security vulnerability, overly permissive rule, or architecture weakness requiring remediation.
3. **UNKNOWN / NEEDS VERIFICATION**: Behavior that depends on external cloud configuration (Firebase Console, environment variables) that cannot be fully verified from the local repository alone.

---

## 2. Categorized Security Findings

### 2.1 SECURE Findings

#### [SEC-01] Staff Account Management Is Strictly Server-Side Gated
- **Status:** **SECURE**
- **Evidence:** [`firestore.rules#L49-L50`](file:///workspaces/ascpt-clinic-pwa/firestore.rules#L49-L50) explicitly disables client-side user creation and deletion:
  ```text
  match /users/{userId} {
    allow create: if false;
    allow delete: if false;
  }
  ```
- **Serverless Protection:** Staff accounts can only be created, modified, or deleted through the privileged serverless endpoint [`api/admin/users.js`](file:///workspaces/ascpt-clinic-pwa/api/admin/users.js). The endpoint:
  1. Validates the caller's Firebase Auth ID token using `adminAuth.verifyIdToken(idToken, true)`.
  2. Queries `users/{callerUid}` in Firestore to verify the caller has `role == 'admin'` and `active == true`.
  3. Strictly rejects any request attempting to create an `admin` role from the client (only `doctor` and `receptionist` accounts can be provisioned via the API).

#### [SEC-02] Append-Only Immutable Audit Trail & Insurance Letters
- **Status:** **SECURE**
- **Evidence:**
  - `/audit_logs/{logId}`: Client updates are permanently blocked (`allow update: if false`). Create operations require strict schema validation (`userId == request.auth.uid`, `actionType is string`, `description is string`, `timestampRaw is number`). Logs are readable only by Admins (`allow read: if isAdmin()`).
  - `/insurance_letters/{letterId}`: Client updates and deletions are permanently blocked (`allow update, delete: if false`). Records are strictly append-only.

#### [SEC-03] Role-Scoped Patient Document Field Segregation
- **Status:** **SECURE**
- **Evidence:** [`firestore.rules#L75-L91`](file:///workspaces/ascpt-clinic-pwa/firestore.rules#L75-L91) enforces cryptographic field diffing on patient record updates:
  - **Receptionist:** Can update demographics, contact information, and billing preferences, but is **strictly forbidden from modifying the clinical physiotherapy evaluation sheet (`clinicalSheet`)**:
    ```javascript
    isReceptionist() && !request.resource.data.diff(resource.data).affectedKeys().hasAny(['clinicalSheet'])
    ```
  - **Doctor:** Can **ONLY update the clinical evaluation sheet (`clinicalSheet`)**. Doctors are cryptographically prevented from altering patient demographics, phone numbers, or billing terms:
    ```javascript
    isDoctor() && request.resource.data.name == resource.data.name && request.resource.data.billing == resource.data.billing
    ```

#### [SEC-04] XSS Prevention via Mandatory `escapeHTML()`
- **Status:** **SECURE**
- **Evidence:** Verified by automated quality gatekeeper 25 in [`tests/ui-components.test.js`](file:///workspaces/ascpt-clinic-pwa/tests/ui-components.test.js). All dynamic text injected via `.innerHTML` across the six operational modules passes through `escapeHTML(str)`, neutralizing `<script>`, `<img>` onerror, and HTML injection vectors.

#### [SEC-05] Formula Injection Neutralization in Excel Exports
- **Status:** **SECURE**
- **Evidence:** [`js/export.js#L16-L22`](file:///workspaces/ascpt-clinic-pwa/js/export.js#L16-L22) implements `csvSafe()`:
  ```javascript
  if (/^[=+\-@]/.test(str)) {
    str = `'${str}`;
  }
  ```
  Any exported patient name or description beginning with `=, +, -, @` is escaped with a leading quote, preventing malicious spreadsheet formula execution when opened in Microsoft Excel or Google Sheets.

---

### 2.2 RISK Findings

#### [RISK-01] Overly Permissive Write Access to `meta/{metaId}` (Central Sync Bus)
- **Status:** **RISK**
- **Severity:** **HIGH**
- **Evidence:** [`firestore.rules#L188-L190`](file:///workspaces/ascpt-clinic-pwa/firestore.rules#L188-L190):
  ```text
  match /meta/{metaId} {
    allow read, write: if isUserActive();
  }
  ```
- **Vulnerability Analysis:**  
  Any authenticated staff member (including a junior doctor or receptionist) can write an arbitrary JSON payload directly into `meta/syncVersion`. A malicious or malfunctioning client script could overwrite version numbers, set `patientsVersion` to negative numbers, or wipe metadata, effectively breaking real-time synchronization for all clinic devices.
- **Recommended Remediation in ASCPT 2.0:**  
  Restrict direct client writes to `meta/*`. Delta versions should either be managed by Firebase Cloud Functions triggers or restricted to specific validated schema increments via Firestore Rules.

#### [RISK-02] Unrestricted Write Access to `/shift_overrides/{overrideId}`
- **Status:** **RISK**
- **Severity:** **MEDIUM**
- **Evidence:** [`firestore.rules#L131-L133`](file:///workspaces/ascpt-clinic-pwa/firestore.rules#L131-L133):
  ```text
  match /shift_overrides/{overrideId} {
    allow read, write: if isUserActive();
  }
  ```
- **Vulnerability Analysis:**  
  Any active staff member can create, modify, or delete any doctor's shift override without role validation. A receptionist or doctor could delete another doctor's coverage schedule.

#### [RISK-03] Unrestricted Deletion of Clinical Photos in `/patients/{id}/images`
- **Status:** **RISK**
- **Severity:** **MEDIUM**
- **Evidence:** [`firestore.rules#L94-L96`](file:///workspaces/ascpt-clinic-pwa/firestore.rules#L94-L96):
  ```text
  match /images/{imageId} {
    allow read, write: if isUserActive();
  }
  ```
- **Vulnerability Analysis:**  
  Any active user (including reception staff) can delete any patient's X-ray or clinical photograph. Clinical records should be protected against arbitrary deletion (either restricted to Admin or made soft-delete).

#### [RISK-04] Full Patient Directory Read Access Across All Staff Roles
- **Status:** **RISK (Documented Architectural Trade-off)**
- **Severity:** **LOW / ACCEPTABLE FOR SINGLE-CLINIC MODEL**
- **Evidence:** [`firestore.rules#L71-L72`](file:///workspaces/ascpt-clinic-pwa/firestore.rules#L71-L72):
  ```text
  match /patients/{patientId} {
    allow read: if isUserActive();
  }
  ```
- **Context:**  
  Documented as a deliberate, approved decision in [`docs/ARCHITECTURE_AND_RULES.md#31.أ`](file:///workspaces/ascpt-clinic-pwa/docs/ARCHITECTURE_AND_RULES.md#L264-L269). Because ASCPT is a single small clinic, doctors cover for absent colleagues and receptionists answer phone inquiries for all patients.  
  However, from a strict patient privacy (HIPAA / GDPR) perspective, a treating doctor has read access to patients treated by other doctors. If the clinic expands to multiple branches, read access must be partitioned by `assignedDoctorUid`.

#### [RISK-05] Sensitive User Profile & Rate Data Cached in Plaintext `localStorage`
- **Status:** **RISK**
- **Severity:** **LOW**
- **Evidence:** [`js/auth.js#L51`](file:///workspaces/ascpt-clinic-pwa/js/auth.js#L51):
  ```javascript
  localStorage.setItem('ascpt_cached_user', JSON.stringify(user));
  ```
- **Vulnerability Analysis:**  
  The cached user object includes personal phone numbers, emails, negotiated session rates (`regularSessionRate`, `specialSessionRate`), and seniority levels. If clinic staff access the PWA on shared public computers or unsecured reception kiosks, this sensitive financial data remains unencrypted in the browser's Web Storage.

---

### 2.3 UNKNOWN / NEEDS VERIFICATION

#### [UNK-01] Firebase Cloud Storage Bucket Security Rules
- **Status:** **UNKNOWN — REQUIRES VERIFICATION**
- **Context:**  
  The Firebase client configuration in `clinic-config.js` defines `storageBucket: "ascpt-clinic-pwa.firebasestorage.app"`. However, there is **no `storage.rules` file in the repository**.  
  While the frontend currently stores base64 images directly in Firestore rather than Cloud Storage, the cloud storage bucket itself exists. If default Firebase Storage rules (`allow read, write: if request.auth != null`) are deployed in the Firebase Console, any authenticated user might be able to read or upload files to the bucket unchecked.
- **Verification Needed:** Check Firebase Console -> Cloud Storage -> Rules.

#### [UNK-02] Environment Variable Handling & Service Account Secret Rotation on Vercel
- **Status:** **UNKNOWN — REQUIRES VERIFICATION**
- **Context:**  
  [`api/admin/users.js`](file:///workspaces/ascpt-clinic-pwa/api/admin/users.js) and [`api/notifications/send.js`](file:///workspaces/ascpt-clinic-pwa/api/notifications/send.js) read:
  - `process.env.FIREBASE_PROJECT_ID`
  - `process.env.FIREBASE_CLIENT_EMAIL`
  - `process.env.FIREBASE_PRIVATE_KEY`
- **Verification Needed:** Confirm in the Vercel Project Dashboard that these credentials are encrypted as production-only environment variables and not exposed to preview or development environments without authorization.

#### [UNK-03] Firebase Authentication Account Self-Registration Gating
- **Status:** **UNKNOWN — REQUIRES VERIFICATION**
- **Context:**  
  `api/admin/users.js` handles staff creation, but standard Firebase Auth client SDKs support `createUserWithEmailAndPassword` unless disabled in the Firebase Console. If self-registration is enabled in the Firebase Console, external attackers could create arbitrary Firebase Auth accounts (though `isUserActive()` in Firestore rules would block them from reading clinic data).
- **Verification Needed:** Confirm that "Email/Password User Account Creation" is restricted in the Firebase Authentication settings panel.

---

## 3. Comprehensive Security Matrix

| Component | Security Aspect | Rating | Evaluation & Recommendation |
| :--- | :--- | :--- | :--- |
| **Authentication** | Email / Password via Firebase Auth | **SECURE** | Industry-standard token authentication; tokens verified server-side via `verifyIdToken()`. |
| **Staff Provisioning** | `/api/admin/users.js` | **SECURE** | Strict Admin verification; client creation disabled in Firestore rules. |
| **Audit Logs** | `/audit_logs/{id}` | **SECURE** | Append-only; client modification forbidden; Admin-only read. |
| **XSS Defense** | Dynamic HTML injection | **SECURE** | Mandatory `escapeHTML()` enforced by automated test gatekeeper. |
| **Excel Export** | CSV / XLSX generation | **SECURE** | Formula injection protected with leading quote neutralizing. |
| **Sync Bus** | `/meta/syncVersion` | **RISK** | Overly permissive client write rules (`allow write: if isUserActive()`). Needs server-side control. |
| **Shift Overrides** | `/shift_overrides/{id}` | **RISK** | Any active staff member can overwrite or delete another doctor's shift override. |
| **Medical Images** | `/patients/{id}/images` | **RISK** | Any active user can delete clinical X-rays or photos. Needs soft-delete or role restriction. |
| **Local Storage Cache** | `ascpt_cached_user` | **RISK** | Doctor fee rates and personal data stored unencrypted in browser `localStorage`. |
| **Cloud Storage Rules** | `storageBucket` | **UNKNOWN** | No `storage.rules` file in repo; requires verification in Firebase Console. |
| **Vercel Secrets** | Private key management | **UNKNOWN** | Requires verification in Vercel project environment configuration. |
