# ASCPT 2.0 — Phase 7.1: Administration Hardening & Architecture Correction

**Document Version:** 1.0.0  
**Status:** Completed & Validated  
**Branch:** `audit/rewrite-architecture-analysis`  
**Review Target:** Privileged Operations Security, Tenant Neutrality, Strict Typing, Staff Pagination, and Audit Log Integrity  

---

## 1. Overview & Objectives

Phase 7.1 is a targeted hardening pass following the Phase 7 Administration and Center Configuration implementation.
Guided by the core project principle:
> *«Preserve production business meaning, not technical debt.»*

This phase corrects architectural and security vulnerabilities identified during review without altering verified clinical and administrative business semantics:
1. **Enforce Serverless Security Boundary for Privileged Operations:** Strictly eliminate all direct client-side Firestore fallback paths for user provisioning, deactivation, and deletion.
2. **Tenant-Neutral Defaults & Sanitized Placeholders:** Remove hardcoded production clinic branding (Alexandria ASCPT) from default constants and form placeholders to preserve SaaS tenant neutrality.
3. **Strict Typing & Elimination of `any`:** Eliminate all occurrences of `any` (`: any`, `as any`) across administration components, API adapters, and pages.
4. **Bounded Cursor-Based Staff Pagination:** Replace unbounded / single-limit queries with a robust cursor-based pagination contract (`fetchStaffPage`, `StaffPage`), complete with UI navigation.
5. **Fail-Closed Audit Log Semantics:** Ensure audit logging failures explicitly propagate errors rather than silently swallowing write failures.

---

## 2. Scope & Implementation Details

### 2.1 Privileged Operation Security Boundary Hardening
- **Problem:** `updateStaffStatus` and `deleteStaffUser` in Phase 7 contained direct client-side Firestore fallback writes (`updateDocument('users', ...)`, `deleteDocument('users')`). Direct Firestore security rules correctly forbid arbitrary client-side user modifications and deletions, and direct client writes fail to disable or delete the corresponding Firebase Auth accounts.
- **Solution:** 
  - `createStaffUser`: Calls serverless `POST /api/admin/users`. Throws typed `AppError` on server failure.
  - `updateStaffStatus`: Calls serverless `PATCH /api/admin/users` with `{ targetUid, active }`. Requires Bearer auth token and throws typed `AppError` on server failure. Zero client-side Firestore fallback.
  - `deleteStaffUser`: Calls serverless `DELETE /api/admin/users` with `{ targetUid }`. Requires Bearer auth token and throws typed `AppError` on server failure. Zero client-side Firestore fallback.
  - Both `updateStaffStatus` and `deleteStaffUser` append audit logs upon successful serverless completion.

### 2.2 Tenant-Neutral Configuration Defaults
- **Problem:** `DEFAULT_CLINIC_SETTINGS` in `clinicSettingsApi.ts` previously had hardcoded Alexandria ASCPT branding (names, addresses, phone numbers, and director details), violating tenant isolation principles for newly deployed clinic instances.
- **Solution:**
  - `DEFAULT_CLINIC_SETTINGS` now initializes with safe empty strings and null defaults:
    - `brandName: ''`, `shortName: ''`, `englishName: ''`, `tagline: ''`
    - `director: { name: '', title: '' }`
    - `contact: { address: '', city: '', phone: '', email: '' }`
    - `settings: { defaultCurrency: 'ج.م', allowDoctorDeletePatient: false, enableInsuranceClaims: true, enableAttendanceCards: true }`
  - `clinicSettingsSchema` in `clinicSettingsSchemas.ts` updated to allow default empty strings so uninitialized tenants parse safely.
  - Form placeholders in `ClinicSettingsForm.tsx` and `DoctorConfigForm.tsx` sanitized to generic placeholders (e.g. `اسم المركز الطبي / العيادة`, `د. الاسم الكامل`).

### 2.3 Strict Typing Across Administration Domain
- **Problem:** Multiple administration files and UI pages utilized `any` for error handling (`(error as any)?.message`) or loose cast expressions (`(u.customPermissions as any)`).
- **Solution:**
  - `src/features/administration/api/staffApi.ts`: Replaced `(u.customPermissions as any)` with a strict type predicate `p is Permission`.
  - All try/catch blocks updated to `catch (err: unknown)` with standard `err instanceof Error ? err.message : ...` narrowing.
  - All TanStack Query error renderings in `AuditLogPage.tsx`, `ClinicSettingsPage.tsx`, `DoctorConfigPage.tsx`, `DoctorsManagementPage.tsx`, and `StaffManagementPage.tsx` updated to `error instanceof Error ? error.message : ...`.
  - Zero occurrences of `: any` or `as any` remain in `src/`.

### 2.4 Bounded Cursor-Based Staff Pagination
- **Problem:** The previous `fetchStaffList` returned at most 100 staff records via `limit(100)`, causing staff members beyond the 100th record to be invisible in larger clinics.
- **Solution:**
  - Defined `StaffPage` and `StaffPageOptions` contracts in `src/features/administration/types/staffTypes.ts`:
    ```typescript
    export interface StaffPage {
      items: StaffProfile[];
      nextCursor: string | null;
      hasNextPage: boolean;
      totalFetched?: number;
    }

    export interface StaffPageOptions {
      pageSize?: number;
      cursor?: string | null;
      filter?: StaffFilter;
      role?: UserRole;
      activeOnly?: boolean;
    }
    ```
  - Implemented `fetchStaffPage` in `staffApi.ts` querying `users` ordered by `email`, applying `startAfter(cursor)` when a cursor is provided, and requesting `pageSize + 1` records to efficiently detect `hasNextPage` and compute `nextCursor`.
  - Added `useStaffPage` hook in `useStaff.ts`.
  - Upgraded `StaffManagementPage.tsx` with cursor history tracking, Next / Previous page controls, and active page count indicator.
  - **Explicit Search Semantics:** Staff directory pagination is cursor-based and bounded. The current search field filters only the currently loaded page; it is not a global staff-directory search. Distinct empty states clearly differentiate between an empty page ("لا يوجد موظفون في هذه الصفحة.") and no search matches on the current page ("لا يوجد موظفون مطابقون لبحثك في الصفحة الحالية.").

### 2.5 Fail-Closed Audit Log Semantics
- **Problem:** `recordAuditLog` previously swallowed Firestore write failures using `console.warn` and returned `''`.
- **Solution:**
  - Removed silent error-swallowing in `recordAuditLog`.
  - Under write failure, `recordAuditLog` normalizes and rethrows `normalizeError(err)`, guaranteeing that callers are informed of failed audit records.

---

## 3. Verification & Test Suite Results

1. **TypeScript Static Typecheck:**
   - Command: `npx tsc --noEmit`
   - Result: 0 errors across entire workspace.
2. **Code Hygiene & Forbidden Pattern Grep Audit:**
   - Zero occurrences of `as any` or `: any` in `src/`.
   - Zero occurrences of `@ts-ignore` or `@ts-nocheck` in `src/features/` or `src/pages/`.
   - Zero imports of `firebase-admin` in `src/**`.
3. **Vitest Test Suite:**
   - Command: `npm test`
   - Result: 28 test files passed (100%), 209 tests passed (100%).
   - Dedicated unit tests verify:
     - Strict serverless API calls for staff creation, status updates, and deletions.
     - Fail-closed behavior (zero client Firestore fallback) on server error.
     - Accurate `fetchStaffPage` cursor progression, `hasNextPage`, and bounded batching.
     - Immediate error propagation on `recordAuditLog` write failures.
     - Tenant-neutral default configuration schema validation.
