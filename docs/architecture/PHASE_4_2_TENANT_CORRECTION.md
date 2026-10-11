# ASCPT 2.0 — Phase 4.2: Tenant Architecture Correction & Patient Compatibility

**Document Version:** 1.0.0  
**Status:** Completed & Validated  
**Branch:** `audit/rewrite-architecture-analysis`  
**Review Target:** Tenant Architecture Alignment with SaaS Deployment Model  

---

## 1. Previous Incorrect Assumption

During initial Phase 4 development, an incorrect assumption was introduced: treating `clinicId` as a mandatory database security partition inside a shared Firestore instance (e.g. `where('clinicId', '==', clinicId)` on every query, mandatory `clinicId` in schemas, and inventing `default-clinic` fallbacks).

This contradicted the core SaaS architecture established in `TARGET_ARCHITECTURE.md`:
> ASCPT operates as a dedicated-deployment SaaS: **One clinic = one Vercel deployment + one Google Firebase project**.

Under the actual architecture:
- Firestore collections are NOT shared across different clinics.
- Historical production records created by ASCPT 1.0 do NOT contain a `clinicId` field.
- Forcing `where('clinicId', '==', clinicId)` caused valid historical patient documents to be omitted or rejected.

---

## 2. Correct Tenant Model

```text
SaaS Platform
│
├── Clinic A
│   ├── Vercel Project A (Frontend Deployment)
│   └── Firebase Project A (Dedicated Cloud Backend)
│       ├── Firebase Authentication
│       ├── Cloud Firestore (patients, sessions, expenses, settings)
│       └── Cloud Storage
│
├── Clinic B
│   ├── Vercel Project B
│   └── Firebase Project B
│       ├── Firebase Authentication
│       ├── Cloud Firestore
│       └── Cloud Storage
│
└── Clinic C
    ├── Vercel Project C
    └── Firebase Project C
        ├── Firebase Authentication
        ├── Cloud Firestore
        └── Cloud Storage
```

### Canonical Tenant Isolation Model
ASCPT uses isolated Firebase projects per clinic.
- One clinic maps to one Firebase project and one application deployment.
- The Firebase project is the primary tenant isolation and security boundary.
- `clinicId`, when present, is business/platform metadata only and is not required for Firestore tenant isolation or Patient queries.
- Historical documents without `clinicId` are valid and fully supported.

---

## 3. Firebase Project Isolation Explanation

1. **Physical Boundary**: Clinic A's frontend deployment connects exclusively to `Firebase Project A` via environment variables (`VITE_FIREBASE_PROJECT_ID`, API keys, auth domains).
2. **Authentication Perimeter**: A user authenticated in Clinic A's Firebase project has no tokens or privileges in Clinic B's project.
3. **Security Rules**: `firestore.rules` within each project govern role-based access control (admin, doctor, receptionist, accountant).
4. **Zero Cross-Talk**: It is cryptographically and architecturally impossible for a query in Clinic A to reach Clinic B's Firestore database, regardless of query parameters.

---

## 4. `clinicId` Policy

- **Domain Model**: `clinicId?: string;` (Optional business/deployment metadata).
- **Not a Security Boundary**: `clinicId` is not used in `where()` clauses or security checks.
- **Not Required for Persistence**: Historical documents missing `clinicId` pass validation without error.
- **Future Platform Use**: When present, `clinicId` identifies the clinic for the future SaaS control plane, analytics, and operational registries.

---

## 5. Patient Query Changes

All Patient queries have been audited and corrected:

1. **`fetchPatients`**:
   - **Old**: `[where('clinicId', '==', clinicId), orderBy('createdAt', 'desc'), limit(25)]`
   - **Corrected**: `[orderBy('createdAt', 'desc'), limit(25)]` (plus optional `where('billing', '==', billing)`).
   - Removed `assertClinicId`.
2. **`fetchPatientById`**:
   - **Old**: Checked `rawDoc.clinicId === clinicId` and threw `tenant-mismatch`.
   - **Corrected**: Direct document read `getDocument('patients', patientId)`. The document is inside the clinic's isolated project.
3. **`searchPatients`**:
   - **Old**: `where('clinicId', '==', clinicId)` on phone and name queries.
   - **Corrected**: Phone search queries `where('phone', '==', digits)` with `limit(10)`; name search queries `where('name', '>=', text)` with `limit(15)`.
4. **Query Keys**:
   - Removed `clinicId` parameter from `queryKeys.patients` factories. The client-side cache is already per-deployment.

---

## 6. Legacy Compatibility

- Historical ASCPT 1.0 records in production Firestore look like:
  ```json
  {
    "id": "pat_legacy_01",
    "name": "أحمد محمود",
    "phone": "01012345678",
    "billing": "cash"
  }
  ```
- Under Phase 4.2:
  - `normalizePatientDocument(rawDoc)` parses these documents directly.
  - `clinicId` remains `undefined` on the domain model without causing validation failure.
  - Zero dual-write or database migrations required.

---

## 7. Default/Fallback Tenant Audit

A complete search across `src/` confirmed:
- Zero occurrences of `default-clinic` in application source code.
- Zero occurrences of `fallbackClinicId` in application source code.
- The only occurrences exist in test assertions (`patientArchitecture.test.ts` and `tenant.test.ts`) guaranteeing that no silent default tenant fallback is ever introduced.
- If clinic configuration (`clinic_settings`) is missing, an explicit typed error (`AppError({ category: 'not-found', code: 'tenant-config-not-found' })`) is thrown.

---

## 8. RBAC Verification

Patient permissions remain strictly enforced:
- **`patients:read`**: Required to view directory, search patients, and open patient profile sheets (Admin, Doctor, Receptionist, Accountant).
- **`patients:write`**: Required to create and edit patient records (Admin, Receptionist).
- RBAC operates through verified user roles (`useAuth()`), independent of `clinicId`.

---

## 9. Tests Added / Updated

1. **Test 1 — Legacy Patient Without `clinicId`**:
   - `src/__tests__/patientSchemas.test.ts`: Proves `{ name: 'Legacy Patient', phone: '01000000000' }` parses successfully with `clinicId: undefined`.
2. **Test 2 — Patient Queries Without `clinicId`**:
   - `src/__tests__/patientApi.test.ts`: Proves `fetchPatients` and `searchPatients` execute bounded queries without any `clinicId` query constraint.
3. **Test 3 — No Default Tenant**:
   - `src/__tests__/tenant.test.ts`: Proves missing clinic identity throws an explicit error and never silently invents `default-clinic`.
4. **Test 4 — RBAC**:
   - `src/__tests__/patientRbac.test.ts`: Verifies permission matrix across all 4 roles.
5. **Test 5 — Architecture Boundary Test**:
   - `src/__tests__/patientArchitecture.test.ts`: Automatically prevents `where('clinicId', ...)` or `default-clinic` in `patientApi.ts`.
6. **Test 6 — Historical Compatibility**:
   - `src/__tests__/patientSchemas.test.ts`: Verifies Arabic gender translation, timestamp normalization, and alias mapping.

---

## 10. Validation Results

| Check | Command | Status | Notes |
|:---|:---|:---:|:---|
| TypeScript Typecheck | `npm run typecheck` | **PASS** | 0 errors. |
| ESLint | `npm run lint` | **PASS** | 0 errors, 0 warnings. |
| Vitest Unit & Integration | `npm test -- --run` | **PASS** | 14 test files, 88 tests passing (100%). |
| Legacy Non-Regression | `npm run test:legacy` | **PASS** | 100% scenarios passed. |
| Production Build | `npm run build` | **PASS** | Built in 5.75s; PWA service worker generated cleanly. |
| Playwright E2E | `npx playwright test` | **REPORTED** | Accurately reports container environment lacks Chromium binaries (`npx playwright install`). |
| Secret Leak Audit | `grep -E "firebase-admin\|FIREBASE_PRIVATE_KEY" dist/assets/*.js` | **PASS** | 0 matches. Clean client bundle. |

---

## 11. Files Changed

- `src/features/patients/types/patientTypes.ts`: Made `clinicId` optional business metadata.
- `src/features/patients/schemas/patientSchemas.ts`: Removed `fallbackClinicId` and `default-clinic`.
- `src/features/patients/api/patientApi.ts`: Removed `where('clinicId', ...)` and `assertClinicId`.
- `src/features/patients/hooks/usePatients.ts`: Removed `clinicId` parameter from query.
- `src/features/patients/hooks/usePatient.ts`: Removed `clinicId` parameter from query.
- `src/features/patients/hooks/usePatientMutations.ts`: Treated `clinicId` as optional metadata on create.
- `src/shared/lib/queryKeys.ts`: Removed `clinicId` from patients query key factory.
- `src/__tests__/patientSchemas.test.ts`: Added Test 1 and Test 6.
- `src/__tests__/patientApi.test.ts`: Added Test 2.
- `src/__tests__/tenant.test.ts`: Added Test 3.
- `src/__tests__/patientArchitecture.test.ts`: Added Test 5.
- `src/__tests__/patientHooks.test.tsx`: Updated `searchPatients` spy.
- `docs/architecture/TARGET_ARCHITECTURE.md`: Added canonical Tenant Isolation Model section.
- `docs/architecture/DATA_ARCHITECTURE.md`: Updated Tenant Boundary section.
- `docs/architecture/ANTIGRAVITY_RULES.md`: Added Tenant Isolation rule to Law 8.
- `docs/architecture/PHASE_4_PATIENTS.md`: Updated Section 8.
- `docs/architecture/PHASE_4_1_PATIENT_HARDENING.md`: Updated Section 6 & 8.

---

## 12. Risks & Remaining Concerns

- None for Phase 5. The Patient domain is now completely decoupled from artificial `clinicId` constraints and matches the real single-tenant Firebase project deployment model.
- When the SaaS control-plane is built in future phases, the central registry will map `clinicId` to `firebaseProjectId` externally, without requiring Firestore queries to filter on `clinicId`.

---

## 13. Production Safety Confirmation

> **Explicit Confirmation:**  
> Zero live Firestore production data was modified, migrated, dual-written, or deleted. Legacy Vanilla JS code in `/js`, `/css`, `/api`, and `index.html` remains 100% untouched and intact.
