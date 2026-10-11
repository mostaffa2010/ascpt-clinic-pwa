# ASCPT 2.0 — Phase 8: Therapeutic Programs & Pricing Foundation

**Branch:** `audit/rewrite-architecture-analysis`  
**Status:** PASS  
**Domain:** Therapeutic Programs, Clinical Pricing, Doctor Remuneration Engine  

---

## 1. Executive Summary

Phase 8 establishes the production-grade **Therapeutic Programs & Pricing Foundation** for ASCPT 2.0. In physical therapy and neuro-rehabilitation clinics, sessions are structured around specialized programs (such as scoliosis, hemiplegia, quadriplegia, pediatric rehab, sports injuries, and general regular therapy). Remuneration for doctors varies based on their professional seniority level (`junior` / `senior`), special agreements, and session types, while patient session charges reflect catalog pricing or individual arrangements.

In accordance with the primary project rule:
> *«Preserve production business meaning, not production technical debt.»*

Phase 8 eliminates legacy technical debt (hardcoded inline values scattered across UI handlers, unobservable retroactive calculations, and implicit data assumptions) while faithfully preserving verified production business semantics.

---

## 2. Architectural Boundaries & Domain Decoupling

Phase 8 strictly maintains clean domain decoupling:

```
┌────────────────────────────────────────────────────────┐
│                   Clinical Queue / Session             │
│                                                        │
│  resolveSessionProgram()                               │
│  Determines WHICH program applies to a session        │
│  (Pure diagnostic & classification logic)              │
└──────────────────────────┬─────────────────────────────┘
                           │
                           ▼
┌────────────────────────────────────────────────────────┐
│                   Program Catalog                      │
│                                                        │
│  clinical_options/programs                             │
│  • defaultPatientPrice                                 │
│  • juniorDoctorRate                                    │
│  • seniorDoctorRate                                    │
│  • isBuiltIn: true (regular)                           │
└────────────┬─────────────────────────────┬─────────────┘
             │                             │
             ▼                             ▼
┌───────────────────────────┐ ┌──────────────────────────┐
│     Patient Pricing       │ │   Doctor Remuneration    │
│                           │ │                          │
│ resolvePatientProgramPrice│ │ resolveDoctorRate()      │
│ (Cash auto-fill vs.       │ │ 4-Tier Precedence        │
│  insurance copay protect) │ │ Engine                   │
└────────────┬──────────────┘ └────────────┬─────────────┘
             │                             │
             └──────────────┬──────────────┘
                            │
                            ▼
              Phase 9: Finance & Ledger
              (Strictly untouched in Phase 8)
```

1. **Program Resolution (`programResolver.ts`)**: Classifies sessions based on clinical documentation. It has zero knowledge of monetary values or doctor salaries.
2. **Rate Resolution (`rateEngine.ts`)**: Pure deterministic calculation determining what a doctor earns for a given program, returning an observable resolution origin source.
3. **Patient Pricing (`rateEngine.ts`)**: Resolves what the patient is charged, respecting cash auto-fill and preserving insurance copays.
4. **Finance Isolation**: No financial transactions, receipts, cash drawer updates, or ledger entries are modified or created in Phase 8.

---

## 3. The 4-Tier Doctor Rate Precedence Engine

Production doctor remuneration follows a deterministic 4-tier hierarchy:

| Tier | Precedence Level | Condition | Origin Source Tag |
|---|---|---|---|
| **Tier 1** | **Doctor Custom Program Rate** | `doctor.rateConfig.customProgramRates[programId] > 0` | `custom_program_rate` |
| **Tier 2** | **Legacy Flat Doctor Rates** | Legacy rate fields (`regularSessionRate`, `scoliosisRate`, `hemiplegiaRate`, `quadriplegiaRate`, `specialSessionRate`) `> 0` | `legacy_flat_rate` |
| **Tier 3** | **Program Catalog Seniority Rate** | Catalog rate matching doctor's `seniorityLevel` (`juniorDoctorRate` or `seniorDoctorRate`) | `catalog_seniority_rate` |
| **Tier 4** | **Legacy Fallback Constants** | System safety fallback constants (`fallbackRates.ts`) | `legacy_fallback` |

### Key Invariants:
- A custom rate of `0` does **not** override lower tiers; it is treated as "no override" and falls through.
- When a doctor is designated as `senior`, `seniorDoctorRate` applies unless an explicit override exists. When `junior`, `juniorDoctorRate` applies.
- If a program in the catalog does not specify a separate senior rate, `defaultDoctorRate` or the opposite seniority tier acts as an internal catalog fallback before hitting Tier 4.

---

## 4. Clinical Session Program Resolution Cascade

When evaluating an incoming session or medical record, `resolveSessionProgram()` applies the following 6-step cascade:

1. **`session.sessionPricingType`**: Highest precedence explicit override.
2. **`session.programType` / `session.programId`**: Explicit program assigned to the session record.
3. **`patient.clinicalProgram` / `patient.programType`**: Program assigned at patient intake.
4. **Diagnostic Keyword Scan**:
   - `scoliosis` / `اعوجاج` / `جنف` $\to$ `scoliosis`
   - `hemiplegia` / `شلل نصفي` / `جلطة` $\to$ `hemiplegia`
   - `quadriplegia` / `pediatric` / `شلل رباعي` / `أطفال` / `ضمور` $\to$ `quadriplegia`
5. **`session.isSpecial` Flag**: Classifies session as `special`.
6. **Ultimate Fallback**: Protected built-in `regular` program.

Legacy Arabic aliases (`عظام`, `عادي`, `تأهيل عصبي`, `أطفال`, `اعوجاج`) are normalized cleanly.

---

## 5. Protected Built-In Regular Program Invariants

The `regular` program serves as the clinic's core reference:
- Always present in the catalog (`fetchProgramCatalog` injects it if missing).
- Has `isBuiltIn: true`.
- **Cannot be deleted** (`deleteProgram` throws `built-in-program-protected`).
- **Cannot be deactivated** (`updateProgram` and `toggleProgramActive` reject deactivation).
- **Cannot be duplicated** (`createProgram` rejects slug `'regular'`).
- Rates for `regular` can be updated by administrators to reflect changing baseline clinic fees.

---

## 6. Firestore Storage & Schema

- **Path:** `clinical_options/programs`
- **Document Structure:**
```typescript
{
  items: [
    {
      id: "regular",
      name: "جلسة علاج طبيعي عادية",
      defaultPatientPrice: 0,
      juniorDoctorRate: 40,
      seniorDoctorRate: 50,
      isActive: true,
      isBuiltIn: true
    },
    {
      id: "scoliosis",
      name: "برنامج الجنف والاعوجاج",
      shortName: "scoliosis",
      defaultPatientPrice: 200,
      juniorDoctorRate: 60,
      seniorDoctorRate: 80,
      isActive: true,
      isBuiltIn: false
    }
  ],
  updatedAt: "2026-10-11T20:00:00.000Z",
  updatedBy: "admin"
}
```

---

## 7. Administration UI Integration

1. **`ProgramsManagementPage` (`/administration/programs`)**:
   - Full catalog table with badges, prices, junior/senior rates, and active/inactive status.
   - Built-in `regular` displays `أساسي محمي` and `دائم` with delete action suppressed.
   - Responsive modal for adding and editing custom programs with instant Zod validation.
   - Protected confirmation modal for program deletion.
2. **`DoctorConfigForm` Integration**:
   - Custom Program Rates card renders all active catalog programs.
   - Provides individual rate overrides per doctor with catalog reference hints.
   - Sanitizes and stores `customProgramRates` cleanly in the doctor profile.
3. **Navigation**:
   - Integrated into `AdministrationDashboardPage` with direct module card.
   - Quick navigation link added to `DoctorsManagementPage`.

---

## 8. Verification & Test Summary

All unit, API, invariant, and UI component tests pass with 100% coverage across all 30 specified requirements:
- `src/__tests__/programsValidationAndEngine.test.ts` (19 tests)
- `src/__tests__/programsApi.test.ts` (27 tests)
- `src/__tests__/programsValidationAndEngine.test.ts` (27 tests)
- `src/__tests__/programsComponents.test.tsx` (6 tests)
- `src/__tests__/programsHooks.test.tsx` (5 tests)
- Zero TypeScript diagnostics (`tsc --noEmit` = 0 errors).
- Zero ESLint violations (`npm run lint` = 0 errors).
- Zero `any`, `as any`, `@ts-ignore`, `@ts-nocheck` in `src/features/programs/**`.
- Zero modifications to legacy files (`js/*`, `css/*`, `api/*`, `firestore.rules`).

---

## 9. Phase 8.1 — Integrity Hardening

Phase 8.1 implements two critical architectural hardening measures:

### 1. Fail-Closed Malformed Catalog Loader
- **Invariant:** If the Firestore program catalog document exists but is corrupted, missing the `items` array, or contains invalid program entries, `fetchProgramCatalog()` **fails closed** and throws an `AppError` (`category: 'validation'`, `code: 'malformed-program-catalog'`).
- **Write-Safety Guarantee:** Mutations (`createProgram`, `updateProgram`, `toggleProgramActive`, `deleteProgram`) read the catalog before modifying it. A malformed document halts execution immediately, completely preventing destructive read-modify-write operations against an empty array.
- Missing documents continue to safely return the baseline protected `[BUILT_IN_REGULAR_PROGRAM]`.

### 2. Strict Authenticated Actor Enforcement
- **Invariant:** Program mutations require a verified authenticated Firebase user.
- **Zero Fabricated Identities:** Fallbacks like `user?.uid || 'admin'` or `user?.displayName || 'مدير المركز'` are strictly eliminated from both `programsApi.ts` and `usePrograms.ts`.
- If an unauthenticated caller attempts a program mutation, an `AppError` (`category: 'permission'`, `code: 'unauthenticated'`) is thrown before any write or audit log call.
- Verified authenticated user details (`uid`, `displayName` / `email`, `role`) are directly propagated to Firestore document metadata and the tamper-evident audit log.

