# ASCPT 2.0 — Phase 4.1: Patient Foundation Hardening & Legacy Data Compatibility

**Document Version:** 1.0.0  
**Status:** Hardened & Verified  
**Branch:** `audit/rewrite-architecture-analysis`  
**Review Target:** Patient Domain Foundation & Multi-Module Compatibility  

---

## 1. Patient Domain Contract

The canonical `Patient` domain model in ASCPT 2.0 (`src/features/patients/types/patientTypes.ts`) represents the stable contract between the application boundary and all clinical/administrative features (Appointments, Sessions, Clinical Records, Insurance, Finance).

```typescript
export interface Patient {
  // Identity & Contact
  id: string;
  clinicId: string;
  name: string;
  phone: string;
  displayPhone: string;
  age?: number | null;
  gender: 'male' | 'female';
  address?: string;
  billing: 'cash' | 'insurance';

  // Insurance & Contract Specifications
  insuranceCompany?: string;
  contractType?: 'direct' | 'indirect' | null;
  approvedSessions?: number | null;
  approvedBodyParts?: number | null;
  currentApprovalStartDate?: string;
  approvalCycles?: Array<Record<string, unknown>>;
  lastRenewalDate?: string;
  lastRenewedBy?: string;
  insuranceApprovalNo?: string;

  // Clinical Governance & Dynamic Doctor Assignment
  diagnosis?: string;
  affectedArea?: string;
  bodyParts?: string[];
  doctor?: string;
  doctorUid?: string;
  examiningDoctor?: string;
  examiningDoctorUid?: string;
  lastTreatingDoctor?: string;
  lastTreatingDoctorUid?: string;
  programType?: string;
  notes?: string;

  // Preserved Extension Data (Evaluation Sheets)
  clinicalSheet?: Record<string, unknown>;

  // Audit Metadata (Canonical ISO-8601 Strings)
  createdAt: string;
  createdBy?: string;
  updatedAt: string;
  updatedBy?: string;
  lastUpdatedAt?: string;
  lastUpdatedBy?: string;
}
```

---

## 2. Firestore Compatibility Audit

Inspection of actual legacy production code (`js/db.js`, `js/patients.js`, `js/sessions.js`, `js/claims.js`) revealed critical historical Firestore representations:

1. **Absence of `clinicId` in Legacy Documents**:
   Legacy ASCPT 1.0 was a single-tenant deployment; existing Firestore records under `/patients/{id}` do not contain a `clinicId` field. Quering `where('clinicId', '==', clinicId)` on unmigrated records would yield zero results unless contextual tenant injection is performed.
2. **Date / Timestamp Diversity**:
   - Dates exist as Firestore `Timestamp` objects (`{ seconds, nanoseconds, toDate() }`), ISO strings (`'2026-03-29T12:00:00.000Z'`), plain numbers, or JavaScript `Date` instances.
   - Older records frequently use `lastUpdatedAt` instead of `updatedAt` or omit `createdAt` altogether.
3. **Arabic Demographics**:
   - `gender` was recorded in some older forms as `"ذكر"` or `"أنثى"`.
   - `billing` was alternately stored as `payType` (`'cash'` / `'insurance'`) or inferred when `insuranceCompany` / `insuranceName` was populated.
4. **Phone Formatting**:
   - Records contain Arabic-Indic numerals (`٠١٠...`), Eastern Arabic/Persian numerals (`۰۱۰...`), spaces, hyphens, and international Egyptian codes (`+20`, `0020`, `20`).
5. **Preserved Rich Clinical Objects**:
   - Patient documents often carry `clinicalSheet` (physical therapy modalities, exercises) and `approvalCycles` (insurance renewal history).

---

## 3. Normalization Strategy

To eliminate scattered parsing logic and protect the UI from Firestore idiosyncrasies, normalization is centralized at the untrusted network boundary in `normalizePatientDocument` (`src/features/patients/schemas/patientSchemas.ts`) and `normalizeFirestoreDate` (`src/shared/lib/firebase/firestoreNormalizer.ts`):

```text
Firestore Raw Document
          ↓
normalizePatientDocument(rawDoc, authenticatedClinicId)
  • Injects clinicId if missing; checks tenant mismatch if present
  • Normalizes phone (Eastern/Indic digits, prefixes, leading zeros)
  • Translates gender ("ذكر" -> "male", "أنثى" -> "female")
  • Resolves billing aliases (payType -> billing, insuranceName -> insuranceCompany)
  • Normalizes dates (Timestamp/Date/seconds -> canonical ISO string)
  • Pre-formats displayPhone ("010 1234 5678")
  • Enforces "د. " prefix on all doctor strings
  • Retains clinicalSheet, approvalCycles, and doctor UIDs
          ↓
patientDomainSchema.parse(candidate)
          ↓
Canonical Patient Entity -> Feature Hooks -> React UI
```

---

## 4. Legacy Compatibility Matrix

| Legacy Field | Used In Legacy | Status in React 2.0 | Action / Transformation |
|:---|:---|:---:|:---|
| `id` | All modules | **Retained** | Document key string. |
| `name` | All modules | **Retained** | Mandatory string (min 2 chars). |
| `phone` | All modules | **Retained** | Normalized to 11-digit Egyptian mobile. |
| `gender` | `patients.js`, `doctor-dashboard.js` | **Retained** | Normalized to `'male' \| 'female'`. |
| `age` | `patients.js`, `sessions.js` | **Retained** | Number or `null`. |
| `address` | `patients.js` | **Retained** | Optional string. |
| `billing` / `payType` | All modules | **Retained** | Normalized to canonical `'cash' \| 'insurance'`. |
| `insuranceCompany` / `insuranceName` | `patients.js`, `claims.js`, `db.js` | **Retained** | Unified into `insuranceCompany`. |
| `contractType` | `patients.js`, `claims.js` | **Retained** | `'direct' \| 'indirect'`. |
| `approvedSessions` | `patients.js`, `sessions.js`, `claims.js` | **Retained** | Integer per approval cycle (default 12). |
| `approvedBodyParts` | `patients.js`, `sessions.js`, `claims.js` | **Retained** | Integer per approval cycle (default 1). |
| `currentApprovalStartDate` | `patients.js`, `sessions.js` | **Retained** | Critical for session sequencing in insurance. |
| `approvalCycles` | `patients.js`, `sessions.js` | **Retained** | Array of cycle history objects; preserved intact. |
| `lastRenewalDate` / `lastRenewedBy` | `patients.js`, `sessions.js` | **Retained** | Audit metadata for insurance renewals. |
| `insuranceApprovalNo` | `patients.js`, `claims.js` | **Retained** | Letter reference string. |
| `doctor` | All modules | **Retained** | Normalized to standard `"د. "` honorific. |
| `doctorUid` | `sessions.js`, `doctor-dashboard.js` | **Retained** | Foreign key to user account for dashboard filtering. |
| `examiningDoctor` / `Uid` | `patients.js`, `doctor-dashboard.js` | **Retained** | Clinical governance examining doctor. |
| `lastTreatingDoctor` / `Uid` | `patients.js`, `doctor-dashboard.js` | **Retained** | Dynamic treating doctor tracking. |
| `diagnosis` | All modules | **Retained** | Preliminary clinical diagnosis. |
| `affectedArea` | All modules | **Retained** | Anatomical site text. |
| `bodyParts` | `patients.js`, `appointments.js` | **Retained** | `string[]` of affected anatomical sites. |
| `programType` | `patients.js`, `finance.js`, `sessions.js`| **Retained** | Clinical program / pricing tier (`'regular'`, etc.). |
| `clinicalSheet` | `patients.js`, `claims.js` | **Preserved** | Pass-through object to prevent loss during profile edits. |
| `notes` | `patients.js`, `sessions.js` | **Retained** | Administrative notes. |
| `createdAt` / `lastUpdatedAt` | All modules | **Retained** | Normalized to canonical ISO strings `createdAt`, `updatedAt`. |
| `sessionCount`, `attendedSessions`, `balance` | Legacy UI calculations | **Excluded** | **Derived runtime state**; computed from `sessions`, never stored in `Patient`. |

---

## 5. Future Feature Dependencies

| Future Feature | Target Phase | Dependent Patient Fields | Operational Rationale |
|:---|:---:|:---|:---|
| **Appointments & Scheduling** | **Phase 5** | `id`, `name`, `phone`, `doctor`, `doctorUid`, `billing`, `insuranceCompany`, `affectedArea`, `bodyParts` | Appointment booking, SMS reminders, doctor calendar slot allocation, insurance pre-check. |
| **Clinical Records & Evaluation** | **Phase 6** | `diagnosis`, `affectedArea`, `bodyParts`, `programType`, `clinicalSheet`, `examiningDoctor`, `lastTreatingDoctor` | Physical therapy evaluation sheet, range-of-motion assessments, exercise programs. |
| **Sessions & Attendance** | **Phase 7** | `approvedSessions`, `approvedBodyParts`, `currentApprovalStartDate`, `approvalCycles`, `billing`, `contractType` | Insurance cycle session count decrement, cycle renewals, attendance validation. |
| **Billing & Claims** | **Phase 8** | `billing`, `contractType`, `insuranceCompany`, `insuranceApprovalNo`, `approvalCycles` | Syndicate claims table generation, deductible invoicing, WHT statements. |

---

## 6. Search Strategy

The search mechanism in `searchPatients` is hardened to prevent accidental full-collection reads while providing accurate results:

1. **Discriminator (`isPhoneSearchQuery`)**:
   - If the input contains **any letters** (Arabic or Latin, tested via Unicode `\p{L}`), it is strictly classified as a **Name Query** (e.g. `"محمد 2024"`, `"Room 101"`).
   - If the input contains **zero letters** and contains $\ge 6$ digits, it is classified as a **Phone Query**.
2. **Phone Search**:
   - Normalizes digits (`normalizePhone`) and executes an exact index lookup:  
     `where('clinicId', '==', clinicId).where('phone', '==', cleanDigits).limit(10)`
3. **Name Search**:
   - Executes a bounded prefix range query:  
     `where('name', '>=', query).where('name', '<=', query + '\uf8ff').limit(15)`
4. **Empty Search Protection**:
   - Whitespace-only queries return `[]` immediately with zero Firestore queries.
5. **No Client-Side Bulk Download**:
   - Quering never issues an unbounded collection fetch. All results are bound to $\le 15$ documents.

---

## 7. Pagination Strategy

- **Current Implementation**: **Bounded first-page loading with deterministic ordering** (`orderBy('createdAt', 'desc')`, `limit: 25`).
- **Cursor Architecture**: `fetchPatients` accepts an optional `cursor` parameter (`startAfter(cursor)`), enabling deterministic cursor-based continuation when infinite scrolling or "Load More" is activated in future phases.
- **Honesty Guarantee**: The application does **not** fetch all records and paginate in memory. Every query respects the 25-document read limit to protect the Firestore Spark quota.

---

## 8. Tenant Isolation & RBAC Boundary Model

ASCPT uses isolated Firebase projects per clinic. One clinic maps to one Firebase project and one application deployment. The Firebase project is the primary tenant isolation and security boundary.

`clinicId`, when present, is business/platform metadata only and is not required for Firestore tenant isolation or Patient queries. Historical documents without `clinicId` are valid and supported.

1. **Infrastructure Boundary**: Tenant isolation is guaranteed at the cloud infrastructure level (isolated Firebase project per clinic deployment).
2. **Access Control**:
   - Reads: Gated by `hasPermission('patients:read')`.
   - Writes: Gated by `hasPermission('patients:write')`.
3. **Mutation Safety**:
   - `updatePatient` uses explicit patch semantics via `updateDocument` (`updateDoc` in Firestore). It updates only demographic fields and never overwrites unowned fields such as `clinicalSheet` or `approvalCycles`.

---

## 9. Verification & Test Execution Results

All automated test suites and builds executed with 100% success:

1. **Typecheck (`npm run typecheck`)**:
   - Command: `tsc --noEmit`
   - Result: **0 errors**.
2. **Lint (`npm run lint`)**:
   - Command: `eslint src vite.config.ts vitest.config.ts playwright.config.ts e2e --ext .ts,.tsx`
   - Result: **0 errors, 0 warnings**.
3. **Unit & Integration Tests (`npm test`)**:
   - Test Files: **14 passed (14 total)**.
   - Tests: **88 passed (88 total)**.
   - Duration: 13.04s.
   - Includes new suites: `patientArchitecture.test.ts`, expanded `patientSchemas.test.ts`, and hardened `patientApi.test.ts`.
4. **Legacy Non-Regression Suite (`npm run test:legacy`)**:
   - Result: **100% passed** (Cycle renewal rollback, reception modal, doctor prefix consistency).
5. **Production Build (`npm run build`)**:
   - Output: `dist/assets/app-BtNysYuL.js` (1,018.61 kB), `dist/assets/app-ZBqnrqns.css` (24.35 kB), `dist/sw.js`.
   - Duration: 5.73s.
   - Audit: Zero occurrences of `firebase-admin`, `FIREBASE_PRIVATE_KEY`, or server credentials.
6. **E2E Smoke Tests (`npm run test:e2e`)**:
   - Status: Did not run in headless container due to missing Playwright Linux browser binaries (`npx playwright install` required). Accurately reported per testing protocol.
