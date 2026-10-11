# ASCPT 2.0 — Phase 3: Design System, Authentication & RBAC Foundation

**Document Version:** 1.0.0 | **Phase:** Phase 3 (UI Foundation, Auth, Tenant & RBAC)  
**Target Codebase:** ASCPT 2.0 (React 18+ | TypeScript Strict | Vite)  
**Status:** Implemented & Validated  
**Branch:** `audit/rewrite-architecture-analysis`  

---

## 1. Design System Structure & Canonical Tokens

Phase 3 establishes the reusable primitive UI layer under `src/shared/components/` and canonical design tokens aligned with `css/design-tokens.css`:

### 1.1 Canonical Tokens & Tailwind Integration
- **Primary Brand Color:** `#0284c7` (Tailwind `primary-600`), hover `#0369a1` (`primary-700`), subtle `#f0f9ff` (`primary-50`), dark `#072032` (`primary-900`).
- **Semantic Feedback Colors:**
  - Success: `#10b981` (background `#d1fae5`, text `#065f46`).
  - Warning: `#f59e0b` (background `#fef3c7`, text `#92400e`).
  - Danger: `#ef4444` (background `#fee2e2`, text `#991b1b`).
- **Surfaces & Borders:** Surface `#ffffff`, background `#f8fafc`, border `#e2e8f0`.
- **Typography:** Arabic-first `Cairo` font stack with fallback system fonts.
- **Accessibility:** Visible focus rings (`focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-2`), minimum touch targets ($\ge 44\text{px}$ on mobile), high-contrast badges ($\ge 4.5:1$ contrast ratio).

### 1.2 Reusable Primitive Components (`src/shared/components/`)
- **`Button`:** Variants (`primary`, `secondary`, `outline`, `danger`, `ghost`), sizes (`sm`, `md`, `lg`), `isLoading` with spinner, `disabled` state, minimum touch target standards.
- **`Card`:** Structural surface with `CardHeader`, `CardTitle`, `CardDescription`, `CardContent`, and `CardFooter`.
- **`Badge`:** Semantic status chips (`success`, `warning`, `danger`, `info`, `neutral`, `purple`).
- **`Input`:** Accessible text/email/password inputs with associated `<label>`, error states with `aria-invalid="true"`, helper text with `aria-describedby`, and icon slots.
- **`Select`:** Accessible select element with label, error, helper text, and option rendering.
- **`Modal`:** Accessible dialog with backdrop, escape key listener, body scroll lock, `role="dialog"`, and `aria-modal="true"`.
- **`Spinner`:** Accessible SVG spinner with `role="status"` and visually hidden loading text.
- **`Alert`:** Accessible feedback container with `role="alert"`, semantic icons, and dismiss handling.
- **`PageContainer`:** Responsive container with fluid max-width breakpoints.
- **`Stack`:** Flexible layout component with direction, alignment, and gap controls.

---

## 2. Authentication Flow

The application implements a strict two-tier authentication architecture that separates authentication identity from application authorization:

```mermaid
sequenceDiagram
    autonumber
    actor User as Clinic Staff
    participant UI as LoginForm
    participant AuthHook as useAuth()
    participant AuthAPI as authApi.ts
    participant AuthAdapter as authAdapter.ts
    participant FBAuth as Firebase Auth
    participant ProfileAPI as userProfileApi.ts
    participant FSAdapter as firestoreAdapter.ts
    participant Firestore as Cloud Firestore
    participant AuthState as AuthProvider State

    User->>UI: Enter Email & Password
    UI->>AuthHook: loginWithEmail(email, password)
    AuthHook->>AuthAPI: loginWithCredentials(email, password)
    AuthAPI->>AuthAdapter: signInWithEmailCredentials(email, password)
    AuthAdapter->>FBAuth: signInWithEmailAndPassword()
    FBAuth-->>AuthAdapter: FirebaseUser { uid, email }
    AuthAdapter-->>AuthAPI: FirebaseUser
    AuthAPI-->>AuthHook: FirebaseUser

    Note over AuthHook,ProfileAPI: Resolve Application Profile
    AuthHook->>ProfileAPI: fetchUserProfile(uid)
    ProfileAPI->>FSAdapter: getDocument('users', uid)
    FSAdapter->>Firestore: getDoc(doc(db, 'users', uid))
    Firestore-->>FSAdapter: Raw Document
    FSAdapter-->>ProfileAPI: Raw Document
    ProfileAPI->>ProfileAPI: Validate via Zod (userProfileSchema)
    ProfileAPI-->>AuthHook: Validated UserProfile { role, clinicId, permissions }

    AuthHook->>AuthState: Set AuthUser { uid, email, role, clinicId, permissions }
    AuthState-->>UI: Authenticated Session Established
```

---

## 3. User Profile Resolution

- **Collection:** `/users/{uid}` in Firestore.
- **Validation:** Every document retrieved from Firestore is passed through `userProfileSchema.safeParse()`. Unchecked typecasts (`as UserProfile`) are strictly prohibited.
- **Field Schema:**
  - `uid`: String matching Firebase Auth UID.
  - `name`: Staff member display name.
  - `email`: Staff email.
  - `role`: Strict enum (`admin`, `doctor`, `receptionist`, `accountant`).
  - `active`: Boolean flag; inactive users are immediately logged out.
  - `clinicId`: Mandatory tenant identifier ensuring multi-tenant isolation.
  - `customPermissions`: Optional capability overrides merged into role defaults.

---

## 4. Tenant / Clinic Context

- **Source of Truth:** Tenant identity originates **exclusively** from the authenticated user's resolved profile (`user.clinicId`). It is **never** accepted from URLs, query parameters, or `localStorage`.
- **Query Scoping:** The client uses `useTenant()` to access `clinicId`, `clinicName`, and `status`. Feature queries must scope their queries using this verified identifier.
- **Security Perimeter:** Client-side tenant filtering does **not** equal security. Firestore Security Rules enforce document access boundaries based on `request.auth.uid` and user document claims.
- **Caching:** Tenant metadata is cached via TanStack Query (`queryKeys.tenant.detail(clinicId)`) with a 24-hour `staleTime`, ensuring zero repeated Firestore reads.

---

## 5. RBAC & Capability Permissions Model

Roles are mapped to granular, capability-oriented permissions in `src/features/auth/types/permissions.ts`:

| Role | Permitted Capabilities | Description |
| :--- | :--- | :--- |
| **`admin`** | `patients:read`, `patients:write`, `appointments:read`, `appointments:write`, `clinical:read`, `clinical:write`, `finance:read`, `finance:write`, `users:manage`, `settings:manage` | Clinic Owner / Director. Full access to all clinical, financial, and administrative operations. |
| **`doctor`** | `patients:read`, `appointments:read`, `appointments:write`, `clinical:read`, `clinical:write` | Physical Therapist / Treating Doctor. Manages patient evaluations, clinical sheets, and daily treatment queues. |
| **`receptionist`** | `patients:read`, `patients:write`, `appointments:read`, `appointments:write`, `finance:write` | Front Desk. Registers patients, manages appointment schedules, checks in arrivals, and records cash desk payments. |
| **`accountant`** | `finance:read`, `finance:write`, `patients:read`, `appointments:read` | Financial Auditor / Accountant. Manages ledgers, reconciles shift cash handoffs, and audits clinic revenue. |

### Capability Helpers & `usePermissions` Hook
Components must **never** check raw role strings. All UI gates use capability checks:
- `hasPermission('clinical:write')`
- `hasAnyPermission(['finance:read', 'finance:write'])`
- `hasAllPermissions(['patients:write', 'appointments:write'])`

---

## 6. Protected Routes (`src/features/auth/components/ProtectedRoute.tsx`)

- **Root Route (`/`):** Wrapped in `<ProtectedRoute />`. Unauthenticated visitors are redirected to `/login` via `<Navigate to="/login" replace state={{ from: location }} />`.
- **Login Route (`/login`):** If an already-authenticated user navigates to `/login`, `<LoginPage />` redirects them to `/`.
- **Role & Capability Gates:** `<ProtectedRoute requiredRole={...} requiredPermission={...} />` renders an accessible access denied alert if the authenticated user lacks the required capability.
- **Loading State:** Displays an accessible loading spinner while resolving Firebase Auth state and user profiles.

---

## 7. State Ownership Matrix

| State Type | Technology | Responsibility | Forbidden Usage |
| :--- | :--- | :--- | :--- |
| **Server State** | **TanStack Query v5** | Caching tenant settings, user profiles, request deduplication. | Storing local transient modal states or active sidebar open/close flags. |
| **Auth Session** | **AuthProvider** | Managing active `AuthUser`, `role`, and `status`. | Recreating session tokens in local storage manually. |
| **Client UI State** | **Zustand (`uiStore.ts`)** | Ephemeral UI toggles (`isSidebarOpen`). | Storing user models, tenant data, or database entities. |
| **Form State** | **React Hook Form** | Form fields, dirty state, and validation errors. | Storing submitted domain entities after form submission. |

---

## 8. Firebase Infrastructure Boundaries

The strict Data Access Layer (DAL) boundary is fully maintained:

```text
React Components / Pages
        ↓
Feature Hooks (useAuth, usePermissions, useTenant)
        ↓
Feature APIs (authApi, userProfileApi, tenantApi)
        ↓
Shared Infrastructure Adapters (/shared/lib/firebase/)
    ├── authAdapter.ts
    ├── firestoreAdapter.ts
    └── realtimeAdapter.ts
        ↓
Firebase Modular SDK (v9+)
```

- **Strict Isolation:** UI components and React hooks contain **zero** imports from `firebase/*`.
- **Generic Infrastructure:** `shared/lib/firebase/*` contains **zero** domain or feature logic.

---

## 9. Security: Production vs. Development / Test Behavior

1. **No Silent Admin Backdoor:** The Phase 2 development fallback that promoted unconfigured sessions to `admin` has been completely removed. If Firebase credentials are missing in production, authentication is blocked with an `AppError`.
2. **Explicit Test Injection:** Test suites inject mock sessions exclusively via the `initialUser` prop on `AuthProvider` / `AppProviders`. No backdoor exists in runtime application code.
3. **Inactive User Gate:** If a user account has `active: false` in Firestore, authentication is rejected and the Firebase Auth session is terminated immediately.
4. **Zero Secrets in Repository:** `.env.example` contains variable names only.

---

## 10. What Remains Intentionally Unimplemented

- Patient management, appointments calendar, doctor queue, clinical evaluation sheets, financial ledgers, and insurance claims.
- Staff provisioning and role administration screens.
- Multi-tenant SaaS self-service billing and automated onboarding.

---

## 11. How Phase 4 Should Build Features on Top of This Foundation

Future clinical feature slices (e.g., `src/features/patients/`, `src/features/appointments/`) should consume this foundation as follows:

1. **Accessing Current User & Role:**
   ```tsx
   import { useAuth, usePermissions } from '@/features/auth';
   const { user, clinicId } = useAuth();
   const { hasPermission } = usePermissions();
   ```
2. **Scoping Queries by Tenant:**
   ```tsx
   // Always scope feature queries by the authenticated user's clinicId
   const { clinicId } = useTenant();
   const { data: patients } = useQuery({
     queryKey: queryKeys.patients.list(clinicId),
     queryFn: () => fetchPatients(clinicId),
   });
   ```
3. **Protecting Feature Routes:**
   ```tsx
   <Route
     path="clinical"
     element={<ProtectedRoute requiredPermission="clinical:read" />}
   >
     <Route index element={<ClinicalView />} />
   </Route>
   ```
4. **Composing UI:**
   ```tsx
   import { Button, Card, Badge, Input, Modal, Alert } from '@/shared/components';
   ```
