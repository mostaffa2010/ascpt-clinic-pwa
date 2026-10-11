# ASCPT Clinic PWA — Current Firebase & Firestore Architecture Audit
**Version:** 1.0.4 | **Audit Phase:** Greenfield Rewrite Pre-Migration Analysis  
**Repository Working Directory:** `/workspaces/ascpt-clinic-pwa`  
**Target Architecture:** Modern React + TypeScript Architecture (ASCPT 2.0)

---

## 1. Firebase Platform & Environment Overview

- **Firebase SDK Version:** `v12.18.0` (Modular SDK loaded via Google CDN in [`js/firebase-init.js`](file:///workspaces/ascpt-clinic-pwa/js/firebase-init.js)).
- **Firebase Admin SDK Version:** `v12.0.0` (Used in Node.js serverless functions under [`/api`](file:///workspaces/ascpt-clinic-pwa/api)).
- **Client Cache Strategy:** `initializeFirestore` configured with `persistentLocalCache({ tabManager: persistentMultipleTabManager() })`.
- **Firebase Plan:** Firebase Spark (Free Tier — 50,000 document reads/day, 20,000 document writes/day, 20,000 document deletes/day).
- **Target Clinic Budget:** Strict operational ceiling of **~10,000 reads/day** (5x safety buffer below the hard 50,000 cap).
- **Tenant Model:** Single-Tenant. One Firebase project = One independent physical therapy clinic. No `clinicId` field is used; the database is root-level.

---

## 2. Firestore Collections Audit & Schema Map

The application interacts with **15 distinct Firestore collections and subcollections**:

```text
Firestore Root
├── /users/{userId}
│   ├── /users/{userId}/notifications/{notificationId}    (Subcollection)
│   └── /users/{userId}/fcm_tokens/{tokenId}              (Subcollection)
├── /patients/{patientId}
│   └── /patients/{patientId}/images/{imageId}            (Subcollection)
├── /sessions/{sessionId}
├── /expenses/{expenseId}
├── /appointments/{apptId}
├── /shift_overrides/{overrideId}
├── /cash_handoffs/{dateStr}
├── /clinical_options/{category}
├── /insurance_companies/{type}
├── /audit_logs/{logId}
├── /insurance_letters/{letterId}
├── /insurance_settlements/{settlementId}
├── /insurance_claims/{claimId}
├── /meta/{metaId}                                        (specifically meta/syncVersion)
└── /clinic_settings/{settingId}
```

---

### Collection 1: `/users/{userId}`

- **Description:** Staff member directory and authorization profiles (Admins, Doctors, Receptionists). Document ID matches Firebase Auth UID (`request.auth.uid`).
- **Document Structure & Important Fields:**
  ```json
  {
    "uid": "string (matches Auth UID)",
    "name": "string (e.g. 'د. حسني أحمد الجويلي')",
    "email": "string",
    "role": "string ('admin' | 'doctor' | 'receptionist')",
    "active": "boolean",
    "shift": "string ('sat_mon_wed' | 'sun_tue_thu' | 'all')",
    "seniorityLevel": "string ('junior' | 'senior' | 'consultant')",
    "regularSessionRate": "number",
    "scoliosisRate": "number",
    "hemiplegiaRate": "number",
    "quadriplegiaRate": "number",
    "pediatricRate": "number",
    "specialSessionRate": "number",
    "canExamine": "boolean",
    "examinationRate": "number",
    "customProgramRates": "map<string, number>",
    "isDirector": "boolean",
    "createdAt": "timestamp / string",
    "createdBy": "string"
  }
  ```
- **Relationships:**
  - Referenced by `appointments.doctorUid`
  - Referenced by `sessions.doctorUid`
  - Referenced by `shift_overrides.doctorUid`
  - Referenced by `audit_logs.userId`
- **Access Patterns:**
  - **Read:** Any authenticated staff user with `active == true` can read all user profiles (needed to render doctor dropdowns, shift matrix, and doctor schedules). Rules allow reading own profile even if inactive.
  - **Write (Create / Delete):** Client write is **disabled (`allow create: false; allow delete: false`)**. User creation and deletion are strictly gated behind privileged serverless endpoint [`api/admin/users.js`](file:///workspaces/ascpt-clinic-pwa/api/admin/users.js).
  - **Update:** Self-update allowed for safe fields only (`role`, `active`, `createdAt`, `createdBy` are immutable by client rules).
- **Realtime / Caching:** Cached in `localStorage.ascpt_cached_user` (current user) and in-memory `users` cache. No permanent collection realtime listener; re-fetched when staff screen opens or during profile hydration.
- **Derived / Duplicated Data:** Doctor name is stored here, but also denormalized into sessions and appointments.

---

### Subcollection 1.a: `/users/{userId}/notifications/{notificationId}`

- **Description:** In-app notification mailbox for an individual staff member.
- **Document Structure:**
  ```json
  {
    "id": "string",
    "type": "string ('appointment' | 'session' | 'claim' | 'system')",
    "title": "string",
    "body": "string",
    "target": "string (view key to open on click)",
    "read": "boolean",
    "createdAt": "timestamp / number",
    "data": "map"
  }
  ```
- **Access Patterns:**
  - **Read / Update:** Only owner (`request.auth.uid == userId`).
  - **Create / Delete:** Owner or Admin. Typically written by serverless function [`api/notifications/send.js`](file:///workspaces/ascpt-clinic-pwa/api/notifications/send.js).
- **Realtime / Caching:** Realtime `onSnapshot` listener attached in [`js/notifications.js`](file:///workspaces/ascpt-clinic-pwa/js/notifications.js#L286) with `orderBy('createdAt', 'desc')` and `limit(25)`.

---

### Subcollection 1.b: `/users/{userId}/fcm_tokens/{tokenId}`

- **Description:** Web Push FCM registration tokens for devices associated with a user.
- **Access Patterns:**
  - Read/Write: Owner only (`request.auth.uid == userId`). Managed via [`api/notifications/token.js`](file:///workspaces/ascpt-clinic-pwa/api/notifications/token.js).

---

### Collection 2: `/patients/{patientId}`

- **Description:** Core patient master directory, demographic data, billing preferences, approval cycles, and clinical physiotherapy evaluation sheet.
- **Document Structure & Important Fields:**
  ```json
  {
    "id": "string (auto-generated ID)",
    "name": "string (patient full name)",
    "phone": "string",
    "gender": "string ('male' | 'female')",
    "age": "number / string",
    "diagnosis": "string",
    "contractType": "string ('direct' | 'insurance')",
    "insuranceCompany": "string",
    "insuranceNumber": "string",
    "billing": {
      "defaultPrice": "number",
      "programCode": "string",
      "discount": "number"
    },
    "approvalCycles": [
      {
        "cycleNumber": "number",
        "approvedSessions": "number",
        "startDate": "string (YYYY-MM-DD)",
        "endDate": "string (YYYY-MM-DD)",
        "renewalLetterRef": "string",
        "notes": "string"
      }
    ],
    "lastRenewalDate": "string",
    "lastRenewedBy": "string",
    "assignedDoctor": "string (e.g. 'د. مصطفى')",
    "assignedDoctorUid": "string",
    "clinicalSheet": {
      "chiefComplaint": "string",
      "medicalHistory": "string",
      "precautions": "array<string>",
      "investigations": "array<string>",
      "physicalAssessment": "map",
      "treatmentPlan": "map",
      "reEvaluationNotes": "string",
      "lastUpdatedBy": "string",
      "lastUpdatedAt": "string"
    },
    "createdAt": "string",
    "createdBy": "string",
    "lastUpdatedAt": "string"
  }
  ```
- **Relationships:**
  - Referenced by `sessions.patientId`
  - Referenced by `appointments.patientId`
  - Referenced by `insurance_claims.patientIds`
  - Referenced by `insurance_letters.patientId`
- **Access Patterns:**
  - **Read:** Any active staff user (`isUserActive()`). (Documented deliberate decision in `ARCHITECTURE_AND_RULES.md#31.أ`).
  - **Create / Delete:** Admin or Receptionist only. Doctors CANNOT create or delete patients.
  - **Update:** Role-scoped field validation:
    - Admin: Full update.
    - Receptionist: Can update demographics and billing, strictly forbidden from modifying `clinicalSheet`.
    - Doctor: Can ONLY update `clinicalSheet`; forbidden from modifying name, phone, or billing.
- **Realtime / Caching:** Synchronized via `meta/syncVersion` Centralized Sync Bus. Cached in memory (`db._patientsCache`) and IndexedDB (`ascpt_cached_patients`).
- **Derived / Duplicated Data:** Patient name, phone, and contract type are duplicated into `sessions` records.

---

### Subcollection 2.a: `/patients/{patientId}/images/{imageId}`

- **Description:** Clinical medical photos, X-rays, MRI scans, and posture assessment photos.
- **Document Structure:**
  ```json
  {
    "id": "string",
    "category": "string ('xray' | 'mri' | 'posture' | 'general')",
    "dataUrl": "string (base64 data URL: data:image/jpeg;base64,...)",
    "thumbnailUrl": "string (base64 compressed)",
    "notes": "string",
    "uploadedAt": "string",
    "uploadedBy": "string"
  }
  ```
- **Architectural Finding:** The application stores **base64-encoded images directly in Firestore documents** rather than in Firebase Cloud Storage. A large image can consume up to 800KB–1MB of Firestore document storage.

---

### Collection 3: `/sessions/{sessionId}`

- **Description:** Daily clinic attendance sessions, treatments performed, doctor dues, financial receipts, and home visits.
- **Document Structure & Important Fields:**
  ```json
  {
    "id": "string",
    "date": "string (YYYY-MM-DD)",
    "time": "string (HH:mm)",
    "monthStr": "string (YYYY-MM)",
    "patientId": "string",
    "patientName": "string",
    "contractType": "string ('direct' | 'insurance')",
    "insuranceCompany": "string",
    "doctor": "string (formatted with 'د.')",
    "doctorUid": "string",
    "entryType": "string ('session' | 'examination')",
    "programCode": "string ('regular' | 'scoliosis' | ...)",
    "programName": "string",
    "bodyParts": "array<string>",
    "bodyPartsCount": "number",
    "isSpecial": "boolean",
    "amountDue": "number",
    "amountPaid": "number",
    "paymentMethod": "string ('cash' | 'visa' | 'insurance' | 'later')",
    "isSettled": "boolean",
    "doctorRate": "number",
    "doctorDues": "number",
    "isHomeVisit": "boolean",
    "homeVisitsType": "string ('clinic_batch' | 'home_individual')",
    "groupId": "string",
    "notes": "string",
    "recordedBy": "string",
    "createdAt": "string"
  }
  ```
- **Relationships:**
  - Foreign key to `patients/{patientId}`
  - Foreign key to `users/{doctorUid}`
- **Access Patterns:**
  - **Read:** Any active staff user.
  - **Write (Create / Update / Delete):** Admin or Receptionist.
- **Realtime / Caching:** Synchronized via `meta/syncVersion`. Cached in IndexedDB and in-memory caches. Doctor dashboard uses a dedicated sync method `db.subscribeToDoctorSessionsSync`.
- **Derived / Duplicated Data:** Contains denormalized `patientName`, `contractType`, `insuranceCompany`, and `doctor`.

---

### Collection 4: `/expenses/{expenseId}`

- **Description:** Clinic operational and capital expenses (supplies, maintenance, utilities, clinic refreshments, doctor withdrawals).
- **Document Structure:**
  ```json
  {
    "id": "string",
    "date": "string (YYYY-MM-DD)",
    "monthStr": "string (YYYY-MM)",
    "category": "string (e.g. 'مستلزمات علاج طبيعي')",
    "amount": "number",
    "description": "string",
    "recordedBy": "string",
    "createdAt": "string"
  }
  ```
- **Access Patterns:**
  - Read / Create: Admin or Receptionist.
  - Update / Delete: **Admin only**.

---

### Collection 5: `/appointments/{apptId}`

- **Description:** The weekly recurring schedule matrix (fixed template recurring Saturday through Thursday).
- **Document Structure:**
  ```json
  {
    "id": "string",
    "patientId": "string",
    "patientName": "string",
    "patientPhone": "string",
    "doctorUid": "string",
    "doctorName": "string",
    "timeSlot": "string (e.g. '04:00 PM')",
    "daysOfWeek": "array<number> (0=Sun, 1=Mon, ..., 6=Sat, 5=Fri excluded)",
    "status": "string ('scheduled' | 'attended' | 'apology' | 'finished')",
    "startDate": "string (YYYY-MM-DD)",
    "endDate": "string (YYYY-MM-DD)",
    "notes": "string",
    "isWalkIn": "boolean"
  }
  ```
- **Access Patterns:**
  - Read: Active staff.
  - Create / Update / Delete: Admin, Receptionist, or the assigned Doctor (`doctorUid == request.auth.uid`).

---

### Collection 6: `/shift_overrides/{overrideId}`

- **Description:** Temporary doctor shift overrides and schedule coverages (e.g., Doctor A covering Doctor B on a specific date).
- **Document Structure:**
  ```json
  {
    "id": "string",
    "date": "string (YYYY-MM-DD)",
    "doctorUid": "string",
    "doctorName": "string",
    "type": "string ('coverage' | 'off')",
    "coveringForUid": "string",
    "coveringForName": "string",
    "notes": "string",
    "createdAt": "string"
  }
  ```
- **Access Patterns:** Read and write allowed for all active staff (`isUserActive()`).

---

### Collection 7: `/cash_handoffs/{dateStr}`

- **Description:** End-of-day cash drawer custody balance handoffs (from reception shift to clinic director). Document ID is the date string (`YYYY-MM-DD`).
- **Document Structure:**
  ```json
  {
    "date": "string (YYYY-MM-DD)",
    "actualCashInDrawer": "number",
    "systemExpectedCash": "number",
    "variance": "number",
    "handedOverBy": "string",
    "receivedBy": "string",
    "notes": "string",
    "timestamp": "string"
  }
  ```
- **Access Patterns:** Read/Create/Update: Admin or Receptionist. Delete: Admin only.

---

### Collection 8: `/clinical_options/{category}`

- **Description:** Dynamic clinical dropdown options categorized by document ID:
  - `complaints` (أسباب الشكوى)
  - `precautions` (الاحتياطات والمحاذير)
  - `investigations` (الفحوصات والأشعة)
  - `assessments` (التقييمات السريرية)
  - `treatments` (خيارات العلاج الطبيعي)
  - `body_parts` (مناطق العلاج)
- **Document Structure:**
  ```json
  {
    "category": "string",
    "items": "array<string>",
    "lastUpdated": "string"
  }
  ```
- **Access Patterns:** Read: Active staff. Write: Admin or Receptionist.

---

### Collection 9: `/insurance_companies/{type}`

- **Description:** Catalog of contracting insurance companies and healthcare syndicates. Document IDs are contract types: `direct` (تعاقد مباشر) and `tpa` (شركات إدارة الرعاية).
- **Document Structure:**
  ```json
  {
    "type": "string ('direct' | 'tpa')",
    "companies": "array<string>",
    "lastUpdated": "string"
  }
  ```
- **Access Patterns:** Read: Active staff. Write: Admin or Receptionist.

---

### Collection 10: `/audit_logs/{logId}`

- **Description:** System security and administrative audit trail.
- **Document Structure:**
  ```json
  {
    "id": "string",
    "userId": "string",
    "userName": "string",
    "userRole": "string",
    "actionType": "string ('CREATE_PATIENT' | 'DELETE_SESSION' | 'CHANGE_RATES' | ...)",
    "description": "string",
    "timestamp": "string",
    "timestampRaw": "number",
    "clientIp": "string"
  }
  ```
- **Access Patterns:**
  - Read: **Admin only (`isAdmin()`)**.
  - Create: Any active staff member. Strictly append-only (`allow update: false`).
  - Delete: Admin only.

---

### Collection 11: `/insurance_letters/{letterId}`

- **Description:** Append-only archive of printed insurance renewal letters.
- **Document Structure:**
  ```json
  {
    "id": "string",
    "patientId": "string",
    "patientName": "string",
    "insuranceCompany": "string",
    "diagnosis": "string",
    "sessionCount": "number",
    "doctorName": "string",
    "createdByUid": "string",
    "createdAt": "string"
  }
  ```
- **Access Patterns:** Read: Active staff. Create: Active staff. Update/Delete: **Strictly forbidden (`allow update, delete: false`)**.

---

### Collection 12: `/insurance_settlements/{settlementId}`

- **Description:** Record of financial payouts and settlements received from insurance companies.
- **Document Structure:**
  ```json
  {
    "id": "string",
    "companyName": "string",
    "settlementDate": "string (YYYY-MM-DD)",
    "monthStr": "string (YYYY-MM)",
    "amountReceived": "number",
    "paymentMethod": "string",
    "claimRef": "string",
    "notes": "string",
    "recordedBy": "string"
  }
  ```
- **Access Patterns:** Read/Create/Update/Delete: Admin or Receptionist.

---

### Collection 13: `/insurance_claims/{claimId}`

- **Description:** Batched insurance claim dossiers submitted to health insurance funds.
- **Document Structure:**
  ```json
  {
    "id": "string",
    "claimNumber": "string",
    "companyName": "string",
    "periodStart": "string",
    "periodEnd": "string",
    "totalSessions": "number",
    "totalAmount": "number",
    "status": "string ('draft' | 'submitted' | 'settled')",
    "patientIds": "array<string>",
    "sessionIds": "array<string>",
    "createdAt": "string"
  }
  ```
- **Access Patterns:** Read/Create/Update/Delete: Admin or Receptionist.

---

### Collection 14: `/meta/{metaId}` (Central Sync Bus: `meta/syncVersion`)

- **Description:** The heartbeat and synchronization backbone of the entire ASCPT clinic application.
- **Document Structure of `meta/syncVersion`:**
  ```json
  {
    "patientsVersion": "number (incremented via FieldValue.increment(1))",
    "patientsCount": "number",
    "lastChangedPatientId": "string",
    "lastChangedPatientAction": "string ('created' | 'updated' | 'deleted')",
    "recentChangedPatients": "array<{ id: string, action: string, timestamp: number }>",

    "sessionsVersion": "number",
    "lastChangedSessionId": "string",
    "lastChangedSessionAction": "string",
    "lastChangedSessionDate": "string",
    "lastChangedSessionMonth": "string",
    "lastChangedSessionDocUid": "string",

    "expensesVersion": "number",
    "lastChangedExpenseId": "string",
    "lastChangedExpenseAction": "string",
    "lastChangedExpenseDate": "string",
    "lastChangedExpenseMonth": "string",

    "appointmentsVersion": "number",
    "appointmentsChangeCount": "number",

    "programsVersion": "number",
    "settingsVersion": "number",
    "optionsVersion": "number"
  }
  ```
- **Access Patterns:** Read and write allowed for all active staff (`isUserActive()`).
- **Security & Concurrency Finding:** Any active user can write to `meta/syncVersion`. If two writes occur concurrently, race conditions can overwrite delta metadata.

---

### Collection 15: `/clinic_settings/{settingId}`

- **Description:** Clinic white-label profile, branding, official header, clinic director details, and custom clinical programs catalog (`settingId = 'branding'`).
- **Document Structure:**
  ```json
  {
    "brandName": "string",
    "shortName": "string",
    "englishName": "string",
    "director": {
      "name": "string",
      "title": "string"
    },
    "contact": {
      "address": "string",
      "phone": "string",
      "email": "string"
    },
    "clinicalPrograms": [
      {
        "id": "string",
        "code": "string",
        "name": "string",
        "juniorDoctorRate": "number",
        "seniorDoctorRate": "number",
        "active": "boolean"
      }
    ]
  }
  ```
- **Access Patterns:** Read: Public (`allow read: true`). Write: **Admin only (`isAdmin()`)**.

---

## 3. Firebase Authentication & Security Architecture

### 3.1 Authentication Model
- **Provider:** Firebase Authentication using Email & Password (`signInWithEmailAndPassword`).
- **User Record:** Managed through standard Firebase Auth user identities.
- **Client Session Persistence:** Firebase Auth SDK manages session tokens in IndexedDB. In addition, the application caches the hydrated user profile in `localStorage.getItem('ascpt_cached_user')` to allow immediate, zero-flicker UI rendering before Firebase Auth finishes its network handshake.

### 3.2 Authorization & Role-Based Access Control (RBAC)
User authorization does **NOT** rely on Firebase Custom Claims. Instead, it uses **Firestore-backed Role Resolution**:
1. When a user authenticates, `auth.js` queries `users/{uid}` in Firestore.
2. The user document contains the authoritative `role` (`admin`, `doctor`, or `receptionist`) and `active` flag.
3. If `active !== true`, the user is immediately signed out (`signOut(firebaseAuth)`).
4. `firestore.rules` performs the exact same verification server-side using helper functions:
   ```javascript
   function hasProfile() {
     return isAuthenticated() && exists(/databases/$(database)/documents/users/$(request.auth.uid));
   }
   function getUserData() {
     return get(/databases/$(database)/documents/users/$(request.auth.uid)).data;
   }
   function isUserActive() {
     return hasProfile() && getUserData().active == true;
   }
   function isAdmin() {
     return isUserActive() && getUserData().role == 'admin';
   }
   ```

### 3.3 Serverless Functions & Firebase Admin SDK
Privileged administrative actions execute inside Vercel Serverless Functions powered by `firebase-admin` v12.0.0:
- [`/api/admin/users.js`](file:///workspaces/ascpt-clinic-pwa/api/admin/users.js):
  - Validates `Authorization: Bearer <idToken>`.
  - Verifies token with `adminAuth.verifyIdToken(idToken, true)`.
  - Verifies caller UID is an active admin in `users/{callerUid}`.
  - Creates, modifies, or deletes staff credentials in Firebase Auth and Firestore.
- [`/api/notifications/send.js`](file:///workspaces/ascpt-clinic-pwa/api/notifications/send.js):
  - Verifies caller ID token.
  - Writes to `users/{recipientUid}/notifications`.
  - Sends multicast Web Push messages via `adminMessaging.sendEachForMulticast()`.
- [`/api/notifications/token.js`](file:///workspaces/ascpt-clinic-pwa/api/notifications/token.js):
  - Saves FCM device tokens into `users/{recipientUid}/fcm_tokens`.

---

## 4. Firebase Cloud Storage & Cloud Functions Status

- **Firebase Cloud Storage:**  
  Configured in [`clinic-config.js`](file:///workspaces/ascpt-clinic-pwa/js/clinic-config.js) (`storageBucket: "ascpt-clinic-pwa.firebasestorage.app"`), but **NOT used in the current client implementation**. As identified in Section 2 (Subcollection 2.a), all clinical images are base64-encoded and written directly into Firestore documents.
- **Firebase Cloud Functions:**  
  There are **no Cloud Functions deployed in the Firebase project**. All backend serverless logic runs on **Vercel Serverless Functions** (`/api/*`) using the Firebase Admin SDK.
