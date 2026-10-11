# Phase 3.1: Foundation Hardening & Verification Report

## 1. Objective
Perform a strict hardening, verification, and regression guard pass on the ASCPT 2.0 Phase 3 foundation prior to beginning Phase 4 clinical feature slices. Ensure zero architectural leaks, complete type-safety across external data boundaries, strict FSD layer dependency directions, and robust isolation between client bundles and serverless environments.

---

## 2. Issues Found
During the Phase 3.1 audit, four concrete vulnerabilities and architectural weaknesses were discovered and cataloged:

1. **`firebase-admin` Absence in Serverless Runtime**: While removed to protect the client bundle in Phase 3, legacy serverless functions under `api/**` (`api/notifications/send.js`, `api/notifications/token.js`, `api/admin/users.js`) depend on `firebase-admin` during execution on Vercel.
2. **Permission Type Assertion at Untrusted Boundary**: `userProfileSchema` permitted arbitrary strings for `customPermissions: z.array(z.string()).optional()`. Application code subsequently performed an unchecked compile-time cast `(dto.customPermissions ?? []) as Permission[]`, allowing unvalidated permission strings from Firestore to enter application state.
3. **Silent Fallback Tenant Identity**: `tenantApi.ts` and `useTenant.ts` fell back to a default clinic (`'المركز التخصصي'`, `'active'`) when tenant settings documents were missing from Firestore, masking misconfigurations or corrupted clinic IDs.
4. **Reverse FSD Dependency in Auth**: `src/features/auth/hooks/useAuth.ts` imported `useAuthContext` from `@/app/providers/AuthProvider.tsx`, violating the Feature-Sliced Design rule where lower feature slices must not depend on the higher `app` layer.

---

## 3. Changes Made
- **Restored Server-Side Dependency**: Re-added `"firebase-admin": "^12.0.0"` in `package.json` for serverless API endpoints while strictly verifying it is never bundled into Vite client builds.
- **Canonical Zod Permission Schema**: Created `permissionSchema` and `userRoleSchema` as the single sources of truth. Validated `customPermissions` strictly as `z.array(permissionSchema).default([])`. Removed all `as Permission[]` casts across the entire codebase.
- **Eliminated Fallback Clinic Identity**: Rewrote `fetchTenantConfig` to throw an explicit `AppError` (`code: 'tenant-config-not-found'`, `category: 'not-found'`) when tenant settings are missing. Updated `useTenant` to report `status: 'invalid'`, `clinicName: ''`, and expose the underlying error.
- **Corrected FSD Dependency Flow**: Created `src/features/auth/context/AuthContext.tsx` within the auth feature slice. `useAuth` now imports locally. `src/app/providers/AuthProvider.tsx` acts purely as an app-level re-exporter.
- **PWA & SPA Route Hardening**: Added `/api/` prefix exclusion to the dev SPA rewrite middleware in `vite.config.ts`. Synchronized PWA web manifest and `app.html` meta theme color to canonical `#0284c7`.
- **Automated Architecture Boundary Tests**: Added `src/__tests__/architecture.test.ts` to enforce zero `firebase-admin` imports in `src/**`, zero raw Firebase imports in UI/hooks, zero legacy imports escaping `src/`, and zero `@ts-ignore` / `@ts-nocheck` suppressions.

---

## 4. Firebase Admin Client/Server Separation
The project maintains a strict boundary between the React client and serverless execution environments:

| Concern | React Client (`src/**`) | Serverless API (`api/**`) |
| :--- | :--- | :--- |
| **SDK** | Firebase Web Modular SDK (`firebase/app`, `firebase/auth`, `firebase/firestore`) | Firebase Admin SDK (`firebase-admin/app`, `auth`, `firestore`) |
| **Execution** | Browser / Web Worker | Node.js Serverless Functions (Vercel) |
| **Credentials** | Public client keys prefixed with `VITE_*` | Privileged environment variables (`FIREBASE_PRIVATE_KEY`, `FIREBASE_CLIENT_EMAIL`) |
| **Bundling** | Bundled by Vite into `dist/` (strictly excludes `firebase-admin`) | Executed in Node runtime; resolved from `node_modules` |

Automated tests in `src/__tests__/architecture.test.ts` scan all production source files in `src/**` to guarantee `firebase-admin` is never imported in client code. Production build bundle inspection confirmed zero traces of `firebase-admin` or server secret keys in `dist/`.

---

## 5. Permission Zod Validation Model
Permissions now follow a strict pipeline from raw external storage to typed domain models:

```
Firestore /users/{uid} raw document
            │
            ▼
Zod userProfileSchema validation:
  • role: z.enum(['admin', 'doctor', 'receptionist', 'accountant'])
  • customPermissions: z.array(permissionSchema).default([])
            │
            ▼
Parsed UserProfileDto (strictly validated Permission[])
            │
            ▼
Feature API (userProfileApi.ts):
  • Merges base ROLE_PERMISSIONS[role] with customPermissions
  • De-duplicates using Set<Permission>
            │
            ▼
Application UserProfile Model (100% type-safe, 0 unchecked assertions)
```

- Any unrecognized permission string (e.g., `'superadmin:godmode'`) causes `userProfileSchema.safeParse` to fail immediately.
- Validation failures produce an `AppError` with category `'validation'` and code `'invalid-user-profile-schema'`, preventing invalid or corrupted permissions from reaching the UI or route guards.

---

## 6. Tenant Failure Behavior
Silent fallback creation has been eliminated. The tenant context resolution pipeline behaves as follows:

1. **Missing Document**: If Firestore document `clinic_settings/{clinicId}` does not exist, `fetchTenantConfig` throws `AppError` with `category: 'not-found'` and `code: 'tenant-config-not-found'`.
2. **Schema Invalidation**: If the document contains invalid fields, `fetchTenantConfig` throws `AppError` with `category: 'validation'` and `code: 'invalid-tenant-schema'`.
3. **Hook State**: When an error occurs or the tenant cannot be resolved, `useTenant()` returns:
   - `clinicId`: Bound to user's profile.
   - `clinicName`: `""` (empty string; UI renders `"غير متوفر"`).
   - `status`: `'invalid'` (with danger badge).
   - `config`: `null`.
   - `error`: Populated with the specific `AppError`.
4. **No Side Channels**: Tenant identity cannot be injected via URL query parameters, path segments, or `localStorage`. It remains immutably derived from the authenticated user's profile.

---

## 7. "useAuth" Dependency Decision
- **Previous Structure**: `src/features/auth/hooks/useAuth.ts` imported `useAuthContext` from `@/app/providers/AuthProvider.tsx`. This created an inverted dependency where a feature slice depended on application composition.
- **Refactored Architecture**: The authentication context, provider, and state management logic were moved into `src/features/auth/context/AuthContext.tsx`.
- **Top-Down Hierarchy**:
  ```
  src/app/providers/AppProviders.tsx (App composition)
              │
              ▼
  src/features/auth/ (Auth feature slice: context, hooks, components)
              │
              ▼
  src/features/auth/api/ (Feature DAL endpoints)
              │
              ▼
  src/shared/lib/firebase/ (Shared infrastructure adapters)
  ```
- **Result**: Zero imports from `@/app` exist anywhere in `src/features/` or `src/shared/`. The public `useAuth()` hook API and `AuthProvider` contracts remain 100% unchanged.

---

## 8. PWA Routing & Service Worker Decision
- **SPA Rewrite Middleware**: In development, Vite rewrites non-asset requests to `/app.html`. The middleware explicitly excludes `/api/`, `/@`, `/src/`, `/node_modules/`, and files with extensions, preventing dev interception of serverless endpoints or static resources.
- **Service Worker Scoping**: `dist/sw.js` generated by `vite-plugin-pwa` precaches only static client assets (`globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}']`). It configures zero runtime caching for Firestore, Firebase Auth, or API requests, ensuring clinical data and auth tokens are never stored in service worker caches.
- **Legacy Service Worker**: The legacy root `sw.js` remains untouched and decoupled from the React build pipeline.

---

## 9. Security Boundary Audit
1. **Authentication**: Identity provider is exclusively Firebase Auth. Inactive staff accounts (`active: false`) are immediately logged out upon profile resolution. Development mode contains zero automatic admin elevation.
2. **Tenant Boundary**: Multi-tenant data segregation derives strictly from `/users/{uid}.clinicId`. Client-side filtering is treated as an ergonomic convenience; Firestore Security Rules are documented and maintained as the definitive security perimeter.
3. **Secrets Isolation**: Only browser-safe variables are prefixed with `VITE_` (`VITE_FIREBASE_API_KEY`, etc.). Privileged credentials (`FIREBASE_PRIVATE_KEY`, `FIREBASE_CLIENT_EMAIL`) remain server-only in environment configuration and are verifiably absent from client source code and output bundles.

---

## 10. Type-Safety Audit
A project-wide scan confirmed:
- Zero instances of `any` in production source code (`src/**`).
- Zero instances of `@ts-ignore` or `@ts-nocheck` in production source code.
- Zero instances of `as Permission` or `as Permission[]` across `src/**`.
- Zero instances of `as UserProfile`.
- All external data boundaries validate unknown payloads via Zod before assigning domain types.

---

## 11. Firebase Boundary Audit
A strict Data Access Layer (DAL) scan confirmed:
- Zero direct imports of `firebase/app`, `firebase/auth`, `firebase/firestore`, or `firebase/storage` exist in:
  - `src/pages/**`
  - `src/shared/components/**`
  - `src/features/**/components/**`
  - `src/features/**/hooks/**`
- Firebase SDK imports are strictly confined to `src/shared/lib/firebase/` (`client.ts`, `authAdapter.ts`, `firestoreAdapter.ts`, `realtimeAdapter.ts`).

---

## 12. Tests Added & Updated
- **Architecture Guards (`src/__tests__/architecture.test.ts`)**:
  - `strictly forbids importing firebase-admin anywhere inside src/**` (Passed)
  - `strictly forbids direct firebase SDK imports in UI components and feature hooks` (Passed)
  - `strictly forbids legacy application imports escaping src/**` (Passed)
  - `strictly forbids unsafe "as Permission[]" casts in production code` (Passed)
  - `strictly forbids TypeScript suppressions in production code` (Passed)
- **Tenant Validation (`src/__tests__/tenant.test.ts`)**:
  - `rejects tenant data with an empty clinicName` (Passed)
  - `rejects tenant data with an invalid status enum` (Passed)
  - `throws an explicit not-found AppError when tenant config is missing (no silent fallback)` (Passed)
  - `throws a validation AppError when tenant config document is malformed` (Passed)
- **User Profile & RBAC (`src/__tests__/userProfile.test.ts`)**:
  - `accepts valid canonical custom permissions` (Passed)
  - `rejects unknown or invalid custom permission strings at the Zod boundary` (Passed)
  - `rejects malformed non-string custom permissions array` (Passed)
- **Total Test Results**: 39 passing tests across 8 test suites.

---

## 13. Actual Validation Results

| Check Suite | Command | Result |
| :--- | :--- | :--- |
| **Dependencies** | `npm install` | Clean, exit code 0 (`firebase-admin` restored) |
| **TypeScript Strict Checking** | `npm run typecheck` | 0 errors across entire workspace |
| **ESLint Static Code Analysis** | `npm run lint` | 0 errors, 0 warnings |
| **React Vitest Suite** | `npm test` | **39 / 39 tests passed (100%)** across 8 test files |
| **Legacy Production Regression** | `npm run test:legacy` | **4 / 4 test suites passed (100%)** |
| **Production Vite Build & PWA** | `npm run build` | Built in 5.90s; precached 6 assets (955 KiB); exit code 0 |
| **Client Bundle Security** | `grep -rn "firebase-admin" dist/` | 0 matches (confirmed not bundled) |
| **Client Bundle Secrets** | `grep -rn "FIREBASE_PRIVATE_KEY" dist/` | 0 matches (confirmed absent) |

---

## 14. Remaining Limitations
1. **Offline Tenant Cache Lifespan**: Tenant clinic settings are cached with a 24-hour stale time. In full offline mode, a tenant without prior local cache resolution will reflect an invalid tenant state until network connectivity is re-established.
2. **Single-Tenant User Session**: User accounts are strictly bound to one `clinicId` in `/users/{uid}`; multi-clinic account switching within a single authenticated session remains out of scope.

---

## 15. Explicit Phase 4 Readiness Decision
All required hardening criteria, boundary validations, type-safety checks, and serverless separation tests have passed with 100% compliance.

**Decision**: The foundation is hardened and fully verified for Phase 4 clinical feature implementation.
