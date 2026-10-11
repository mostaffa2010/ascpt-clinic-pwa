# ASCPT 2.0 — Phase 7: Administration, Doctors & Center Configuration Foundation

**Document Version:** 1.0.0  
**Status:** Completed & Validated  
**Branch:** `audit/rewrite-architecture-analysis`  
**Review Target:** Staff Management, Doctor Scheduling & Rates, Center Settings, and Audit Trail Foundation  

---

## 1. Executive Summary

Phase 7 establishes the production-grade administrative and operational foundation for ASCPT 2.0:
1. **Canonical Role Model & RBAC Reconciliation:** Formalized the verified production role model (`admin`, `doctor`, `receptionist`), safely eliminating unused `accountant` scaffolding.
2. **Staff / User Administration:** Clean domain contracts, bounded Firestore queries, and separation between operational deactivation and privileged deletion.
3. **Doctor Domain Foundation:** Explicit separation between operational scheduling (`DoctorScheduleConfig`) and piece-rate remuneration (`DoctorRateConfig`).
4. **Legacy Rate Compatibility Isolation:** An isolated compatibility layer (`rateCompatibility.ts`) that preserves legacy flat fields (`regularSessionRate`, `scoliosisRate`, etc.) without propagating legacy technical debt into the canonical domain model.
5. **Center / Clinic Configuration:** Firestore-backed single source of truth (`clinic_settings/general`) managed via TanStack Query (no dual-cache Zustand or independent `localStorage` drift).
6. **Append-Only Audit Trail:** Secure, bounded inspection of administrative mutations (`audit_logs`) with zero client-side deletion or modification controls.

---

## 2. Canonical Role Model & Tenant Architecture

### 2.1 Role Model Reconciliation
The production audit established that the legacy system recognizes exactly three active roles:
- `admin`: Clinic Owner / Medical Director / System Administrator
- `doctor`: Treating Physiotherapist
- `receptionist`: Receptionist / Cashier / Front-desk Officer

The `accountant` role that existed as scaffolding in earlier rewrite phases has been removed from `ALL_ROLES` and `ROLE_PERMISSIONS`. The permission system is centralized in `src/features/auth/types/permissions.ts`.

### 2.2 Tenant Model Invariant
As formalized in Phase 4.2 and re-affirmed in Phase 7:
- Dedicated Firebase projects serve as the primary tenant and security boundary (`One clinic = one Firebase project`).
- `clinicId` is optional metadata only.
- Ordinary queries do NOT filter by `clinicId`.
- Documents missing `clinicId` are valid and fully supported.

---

## 3. Architecture & Domain Boundaries

The administration feature resides under `src/features/administration/` with clear separation of responsibilities:

```text
src/features/administration/
├── api/
│   ├── staffApi.ts               # Bounded queries, status toggles, doctor updates, serverless provisioning
│   ├── clinicSettingsApi.ts      # Fetch & update clinic_settings/general
│   └── auditLogApi.ts            # Bounded queries & append-only logging for audit_logs
├── components/
│   ├── StaffTable.tsx            # Responsive staff table/cards with status toggles & action links
│   ├── StaffCreateModal.tsx      # Provisioning modal calling server endpoint
│   ├── StaffDeleteModal.tsx      # Explicit confirmation modal for privileged staff deletion
│   ├── DoctorTable.tsx           # Doctors directory with seniority & shift indicators
│   ├── DoctorConfigForm.tsx      # Comprehensive editor for schedule, seniority, examination & rates
│   ├── ClinicSettingsForm.tsx    # Branding, contact, director, receipt header/footer editor
│   └── AuditLogViewer.tsx        # Read-only audit log timeline
├── hooks/
│   ├── useStaff.ts               # TanStack Query hooks for staff listing, creation, status, deletion
│   ├── useDoctorConfig.ts        # Doctor profile queries & configuration mutations
│   ├── useClinicSettings.ts      # Center settings query & mutation
│   └── useAuditLogs.ts           # Bounded audit log querying
├── schemas/
│   ├── staffSchemas.ts           # Zod schemas for StaffProfile, CreateStaffInput, UpdateStaffStatusInput
│   ├── doctorSchemas.ts          # Zod schemas for DoctorScheduleConfig, DoctorRateConfig
│   ├── clinicSettingsSchemas.ts  # Zod schemas for ClinicSettings
│   └── auditLogSchemas.ts        # Zod schemas for AuditLogEntry
├── services/
│   └── rateCompatibility.ts      # Pure service isolating legacy flat rate & shift mappings
├── types/
│   ├── staffTypes.ts             # Domain contracts for Staff
│   ├── doctorTypes.ts            # Domain contracts for Doctor Profile, Schedule, Rates
│   ├── clinicSettingsTypes.ts    # Domain contracts for Center Settings
│   └── auditLogTypes.ts          # Domain contracts for Audit Logs
└── index.ts
```

---

## 4. Doctor Scheduling vs Remuneration Architecture

A core finding from the production audit is that **doctor shifts do NOT determine salaries**. Doctor remuneration in ASCPT is strictly piece-rate (per session / per body part).

### 4.1 Operational Scheduling (`DoctorScheduleConfig`)
- `workingDays`: Integer array (`0-6`), strictly excluding Friday (`5`).
- `shiftLegacy`: `'sat_mon_wed' | 'sun_tue_thu' | 'all'`.
- `shiftStart`: Time string (`HH:mm`, default `'14:00'`).
- `shiftEnd`: Time string (`HH:mm`, default `'21:00'`).
- `maxPatientsPerShift`: Optional booking capacity limit.
- **Purpose:** Used exclusively by the front desk for appointment booking and calendar coordination.

### 4.2 Doctor Rate Contract (`DoctorRateConfig`)
- `seniorityLevel`: Strictly `'junior' | 'senior'`.
- `canExamine`: Boolean flag indicating examination authorization.
- `examinationRate`: Flat piece-rate for initial diagnostic examinations.
- `customProgramRates`: Map of program overrides (`Record<string, number>`).
- `legacyRates`: Isolated flat rate fields (`regularSessionRate`, `scoliosisRate`, `hemiplegiaRate`, `quadriplegiaRate`, `pediatricRate`, `specialSessionRate`).

### 4.3 Future Phase Linkage
Phase 7 establishes this configuration contract so that future phases can implement:
- **Phase 8:** Therapeutic Programs Catalog & Rate Resolution Engine
- **Phase 9:** Immutable Session Doctor Due Snapshots & Financial Ledger

---

## 5. Security & User Provisioning

1. **Client Firestore Rules Protection:** Direct user creation and deletion from client-side Firestore are strictly forbidden by `firestore.rules`.
2. **Serverless API Boundary:** User creation and deletion are mediated by `/api/admin/users.js` via the Firebase Admin SDK.
3. **Architectural Purity:** React hooks and UI components never import the Firebase SDK or Firebase Admin SDK directly; all interaction is mediated by `staffApi.ts`.
4. **Deactivation vs Deletion:** Normal operations use deactivation (`active: false`). Destructive deletion requires explicit administrative confirmation via `StaffDeleteModal`.

---

## 6. Route Structure

All administrative routes are protected under `/administration` and require `requiredRole="admin"`:
- `/administration` — Admin landing page with navigation cards
- `/administration/users` — Staff directory, search, role filtering, creation modal
- `/administration/doctors` — Doctors overview and status
- `/administration/doctors/:doctorId` — Doctor scheduling and rate configuration editor
- `/administration/settings` — Center branding and operational settings editor
- `/administration/audit-log` — Bounded, read-only audit log viewer

---

## 7. Verification & Test Coverage

All tests pass 100% across 28 test suites (204 unit and integration tests):
- `administrationSchemas.test.ts` — Zod schemas and `rateCompatibility` service validation.
- `administrationRbac.test.ts` — Canonical 3-role model verification and permission assertions.
- `administrationApi.test.ts` — API bounded queries, updates, and audit logging.
- `administrationComponents.test.tsx` — UI rendering, responsive tables, badge variants, and callbacks.
- `architecture.test.ts` — Architectural boundaries, zero Firebase imports in UI/hooks, zero legacy leakage.
- `router.test.tsx` — Administrative route guards and unauthorized redirects.
