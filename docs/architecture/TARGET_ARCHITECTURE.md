# ASCPT 2.0 — Target Architecture Blueprint
**Version:** 2.0.0-draft | **Phase:** Phase 1 — Target Architecture Definition  
**Target Stack:** React 18+ | TypeScript (Strict) | Vite | TanStack Query v5 | Zustand | Tailwind CSS | Firebase v12+  
**Architecture Pattern:** Feature-Sliced Design (FSD) + Multi-Tenant SaaS Configuration Adapter  

---

## 1. Executive Vision & Architecture Principles

ASCPT 2.0 is a complete, greenfield re-architecture of the Alexandria Specialized Center for Physical Therapy clinic management system. The new architecture transitions the application from a tightly coupled Vanilla JavaScript Single-Page Application (with 728 coupled DOM IDs and monolithic God objects) into a **strictly typed, modular, multi-tenant capable SaaS web application**.

### 1.1 Core Architectural Principles
1. **Zero Direct Firestore Coupling in UI:** React components never import or invoke Firebase SDK methods directly. All cloud data interactions flow through an abstracted Data Access Layer (DAL).
2. **Read-Budget Enforcement via TanStack Query:** Every query is cached with explicit `staleTime`, `gcTime`, and optimistic cache updates to guarantee the clinic remains well within the Firebase Spark 50,000 reads/day ceiling (~10,000 reads/day operational target).
3. **Zod as Single Source of Truth (SSOT):** Every data structure received from Firestore or submitted via forms is validated at runtime using Zod schemas. TypeScript interfaces are derived strictly from Zod schemas using `z.infer<typeof Schema>`.
4. **Feature-Sliced Encapsulation (FSD):** Features are self-contained vertical slices. Cross-feature imports are prohibited unless exposed through public shared interfaces.
5. **Multi-Tenant Deployment Ready:** One unified codebase deployed across distinct Vercel project environments, driven entirely by environment variables connecting to tenant-isolated Firebase projects.

---

## 2. Technology Stack & Technical Decisions

```mermaid
flowchart TD
    subgraph UI ["Presentation & UI Layer"]
        React["React 18+ (Strict Mode)"]
        Router["React Router v6"]
        Tailwind["Tailwind CSS + Design Tokens"]
        RHF["React Hook Form + Zod Validation"]
        ZustandUI["Zustand (Client UI State Only)"]
    end

    subgraph Data ["Server State & Caching Layer"]
        TQ["TanStack Query v5 (Server State)"]
        Cache["IndexedDB + Memory Persistence"]
    end

    subgraph DAL ["Data Access Layer (DAL)"]
        FeatureServices["Feature API Services (/features/*/api)"]
        FBAdapter["Firebase Adapter Layer (/shared/lib/firebase)"]
    end

    subgraph Cloud ["Multi-Tenant Cloud Services"]
        FirebaseAuth["Firebase Auth"]
        Firestore["Cloud Firestore (IndexedDB Cache)"]
        Storage["Firebase Cloud Storage (Binary Media)"]
        VercelAPI["Vercel Serverless Functions (/api/*)"]
    end

    UI --> TQ
    TQ --> FeatureServices
    FeatureServices --> FBAdapter
    FBAdapter --> Cloud
    ZustandUI -.-> UI
```

### 2.1 Technology Matrix & Rationale

| Layer | Selected Technology | Version | Rationale & Architectural Purpose |
| :--- | :--- | :--- | :--- |
| **Runtime & Build** | **React + Vite** | React 18.3+ / Vite 5.x | Instant HMR, zero-bundle overhead during dev, optimized tree-shaken ESM production bundles. |
| **Language** | **TypeScript** | 5.5+ (Strict Mode) | Eliminates runtime property errors, enforces exhaustiveness checking, guarantees type contracts across all domain layers. `any` is strictly banned. |
| **Client Routing** | **React Router** | v6.x | Declarative nested routing, data-driven route guards, layout wrapping, and code-split dynamic imports (`React.lazy`). |
| **Server State Cache** | **TanStack Query** | v5.x | Crucial for Firestore read control. Provides declarative query caching, deduplication, background revalidation, and optimistic mutations. |
| **Client UI State** | **Zustand** | 4.x / 5.x | Minimalist, unopinionated client state strictly for transient UI state (sidebar open/closed, active theme, modal stacks). **Never stores server cache.** |
| **Forms & Validation**| **React Hook Form + Zod** | RHF 7.x / Zod 3.x | Zero unnecessary re-renders, uncontrolled inputs with ref registration, schema-first validation. |
| **Styling & Design** | **Tailwind CSS** | 3.4+ / 4.x | Token-driven styling based on existing `css/design-tokens.css`, zero runtime CSS-in-JS overhead, complete encapsulation, zero `!important`. |
| **Backend Driver** | **Firebase Modular SDK**| v12+ (or v10+) | Tree-shakable modular functions, offline persistent cache via `persistentLocalCache({ tabManager: persistentMultipleTabManager() })`. |
| **Virtualization** | **@tanstack/react-virtual**| v3.x | Virtualizes large patient tables and daily session lists to maintain 60 FPS mobile scrolling. |

---

## 3. Directory Structure (Feature-Sliced Design — FSD)

The project structure enforces strict unidirectional dependencies from top to bottom:  
`app` → `pages` → `features` → `shared`.

```text
/src
├── app/                              # Application Initialization & Global Shell
│   ├── providers/                    # Combined Context Providers (QueryClient, Auth, Theme)
│   │   ├── QueryProvider.tsx
│   │   ├── AuthProvider.tsx
│   │   ├── ThemeProvider.tsx
│   │   └── index.tsx
│   ├── router/                       # Router definitions, Route Guards, Layouts
│   │   ├── AppRouter.tsx
│   │   ├── ProtectedRoute.tsx
│   │   └── RoleGuard.tsx
│   └── styles/                       # Global CSS, Tailwind entry points
│       └── globals.css
│
├── pages/                            # Route Pages (Composition of Features)
│   ├── dashboard/
│   │   └── DashboardPage.tsx
│   ├── reception/
│   │   └── ReceptionPage.tsx
│   ├── patients/
│   │   ├── PatientsPage.tsx
│   │   └── PatientSheetPage.tsx
│   ├── sessions/
│   │   └── SessionsPage.tsx
│   ├── appointments/
│   │   └── AppointmentsPage.tsx
│   ├── finance/
│   │   └── FinancePage.tsx
│   ├── claims/
│   │   └── ClaimsPage.tsx
│   ├── admin/
│   │   └── AdminPage.tsx
│   ├── notifications/
│   │   └── NotificationsPage.tsx
│   └── profile/
│       └── ProfilePage.tsx
│
├── features/                         # Encapsulated Domain Slices (Feature Modules)
│   ├── auth/                         # Authentication & RBAC
│   │   ├── api/                      # authService.ts (login, logout, session restoration)
│   │   ├── components/               # LoginForm, PasswordResetModal
│   │   ├── hooks/                    # useAuth, useUserRole
│   │   ├── schemas/                  # auth.schema.ts
│   │   └── types/                    # auth.types.ts
│   ├── clinic-config/                # Tenant White-label & Entitlements
│   │   ├── api/                      # configService.ts
│   │   ├── hooks/                    # useClinicConfig, useFeatureFlag
│   │   └── schemas/                  # clinicConfig.schema.ts
│   ├── patients/                     # Patient Master Directory & Clinical Sheet
│   │   ├── api/                      # patientsApi.ts
│   │   ├── components/               # PatientList, PatientFormModal, ClinicalSheetView
│   │   ├── hooks/                    # usePatients, usePatient, useSavePatient
│   │   ├── schemas/                  # patient.schema.ts, clinicalSheet.schema.ts
│   │   └── types/
│   ├── appointments/                 # Weekly Recurring Matrix & Waitlist
│   │   ├── api/                      # appointmentsApi.ts
│   │   ├── components/               # ScheduleGrid, DoctorStackDeck, AppointmentModal
│   │   ├── hooks/                    # useAppointments, useDoctorSchedule
│   │   ├── schemas/                  # appointment.schema.ts
│   │   └── types/
│   ├── sessions/                     # Daily Attendance, Batches & Home Visits
│   │   ├── api/                      # sessionsApi.ts
│   │   ├── components/               # SessionsQueue, SessionFormModal, HomeVisitsList
│   │   ├── hooks/                    # useTodaySessions, useSaveSession
│   │   ├── schemas/                  # session.schema.ts
│   │   └── types/
│   ├── finance/                      # Ledgers, Doctor Dues & Admin Analytics
│   │   ├── api/                      # financeApi.ts
│   │   ├── components/               # CashRegister, DoctorDuesTable, AnalyticsCockpit
│   │   ├── hooks/                    # useDailyReport, useMonthlyReport
│   │   ├── schemas/                  # finance.schema.ts, expense.schema.ts
│   │   └── types/
│   ├── claims/                       # Insurance Companies, Dossiers & Settlements
│   │   ├── api/                      # claimsApi.ts
│   │   ├── components/               # ClaimsLedger, AttendanceCardModal
│   │   ├── hooks/                    # useClaims, useInsuranceCompanies
│   │   ├── schemas/                  # claim.schema.ts
│   │   └── types/
│   ├── notifications/                # In-App Center & Web Push
│   │   ├── api/                      # notificationsApi.ts
│   │   ├── components/               # NotificationBell, NotificationDropdown
│   │   ├── hooks/                    # useNotifications
│   │   └── schemas/                  # notification.schema.ts
│   └── audit/                        # Audit Trail & Staff Administration
│       ├── api/                      # auditApi.ts, staffApi.ts
│       ├── components/               # AuditTimeline, StaffRosterTable
│       ├── hooks/                    # useAuditLogs, useStaffMembers
│       └── schemas/                  # audit.schema.ts, staff.schema.ts
│
└── shared/                           # Reusable Shared Primitives & Infrastructure
    ├── api/                          # Base HTTP client, error handlers
    │   └── apiError.ts
    ├── components/                   # Primitive UI Design System Components
    │   ├── ui/
    │   │   ├── Button.tsx
    │   │   ├── Input.tsx
    │   │   ├── Modal.tsx
    │   │   ├── DataTable.tsx
    │   │   ├── DatePicker.tsx       # Custom Arabic Calendar (Friday excluded)
    │   │   ├── SelectPicker.tsx     # Custom bottom-sheet/select
    │   │   ├── StatusBadge.tsx
    │   │   ├── Skeleton.tsx
    │   │   └── Toast.tsx
    │   ├── layout/                   # AppShell, Sidebar, BottomNav, TopHeader
    │   └── print/                    # PrintFrame, ReceiptTemplate, StatementTemplate
    ├── hooks/                        # Generic reusable hooks (useMediaQuery, useDebounce)
    ├── lib/                          # Third-party configurations & abstraction adapters
    │   ├── firebase/                 # Authoritative Firebase Adapter
    │   │   ├── config.ts             # Vercel env-driven configuration
    │   │   ├── client.ts             # Firebase app & Firestore initialization
    │   │   └── firestoreAdapter.ts   # Generic typed CRUD adapters
    │   └── storage/                  # Cloud Storage upload adapter
    ├── stores/                       # Zustand UI Stores (UI State ONLY)
    │   ├── useUIStore.ts             # Sidebar open, active modal stack
    │   └── useThemeStore.ts          # Light / dark theme
    ├── types/                        # Global ambient types & utility types
    └── utils/                        # Pure utility functions
        ├── cn.ts                     # clsx + tailwind-merge
        ├── dateUtils.ts              # Shift mapping, Friday exclusion, Arabic dates
        ├── formatters.ts             # Eastern Arabic digits, Doctor prefix ("د.")
        └── sanitization.ts           # XSS neutralization
```

---

## 4. Data Access Layer (DAL) & Firebase Abstraction

### 4.1 Strict Firebase Encapsulation Law
```text
[UI Component / Page]
         │ (Calls Hook)
         ▼
[/features/*/hooks (e.g. usePatients)]
         │ (Uses Query)
         ▼
[TanStack Query (Cache / Deduplication / Stale Management)]
         │ (Invokes API Service)
         ▼
[/features/*/api (e.g. patientsApi.ts)]
         │ (Uses Typed Adapter)
         ▼
[/shared/lib/firebase/firestoreAdapter.ts]
         │ (Performs Firestore Network / Cache Call)
         ▼
[Google Cloud Firestore SDK]
```

- **Rule 1:** Direct imports of `firebase/firestore` or `firebase/auth` inside any file under `/src/features/*/components`, `/src/pages`, or `/src/shared/components` are **STRICTLY PROHIBITED**.
- **Rule 2:** All queries must pass through TanStack Query query hooks (`useQuery`, `useMutation`).
- **Rule 3:** Firestore document IDs must be mapped to an `id: string` property on every domain entity.
- **Rule 4:** All read data must be parsed through its respective Zod schema before returning to the UI. If Firestore returns a malformed record, Zod catches it with a descriptive schema error rather than crashing the React render tree.

### 4.2 Multi-Tenant Environment Configuration Adapter
Firebase initialization is completely decoupled from hardcoded configuration files. It is driven strictly by environment variables injected by Vercel per tenant deployment:

```typescript
// /src/shared/lib/firebase/config.ts
import { z } from 'zod';

const FirebaseEnvSchema = z.object({
  VITE_FIREBASE_API_KEY: z.string().min(1, 'Missing Firebase API Key'),
  VITE_FIREBASE_AUTH_DOMAIN: z.string().min(1, 'Missing Auth Domain'),
  VITE_FIREBASE_PROJECT_ID: z.string().min(1, 'Missing Project ID'),
  VITE_FIREBASE_STORAGE_BUCKET: z.string().min(1, 'Missing Storage Bucket'),
  VITE_FIREBASE_MESSAGING_SENDER_ID: z.string().min(1, 'Missing Sender ID'),
  VITE_FIREBASE_APP_ID: z.string().min(1, 'Missing App ID'),
  VITE_FIREBASE_VAPID_KEY: z.string().optional()
});

export function getFirebaseConfig() {
  const env = FirebaseEnvSchema.parse(import.meta.env);
  return {
    apiKey: env.VITE_FIREBASE_API_KEY,
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: env.VITE_FIREBASE_PROJECT_ID,
    storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: env.VITE_FIREBASE_APP_ID,
    vapidKey: env.VITE_FIREBASE_VAPID_KEY
  };
}
```

This ensures that the exact same Docker container / build artifact can be deployed to:
- Tenant A: `ascpt-clinic-pwa` (Alexandria Clinic)
- Tenant B: `cairo-clinic-pwa` (Cairo Branch)
- Tenant C: `preview-branch-pwa` (Vercel Preview PR environments)
simply by switching environment variables.

---

## 5. Caching Strategy & Spark Plan Read-Budget Protection

To prevent exceeding the 50,000 reads/day Firebase limit and maintain our ~10,000 reads/day target:

### 5.1 TanStack Query Cache Configuration
1. **Static Catalogs (Insurance Companies, Clinical Options, Clinical Programs):**
   - `staleTime: 1000 * 60 * 60 * 24` (24 Hours)
   - `gcTime: 1000 * 60 * 60 * 48` (48 Hours)
   - Revalidated only when an explicit mutation occurs (`queryClient.invalidateQueries({ queryKey: ['clinicalOptions'] })`).
2. **Weekly Recurring Schedule (`appointments`):**
   - `staleTime: 1000 * 60 * 60 * 12` (12 Hours)
   - Read once on schedule view mount; mutations update query cache optimistically.
3. **Patient Directory (`patients`):**
   - Paginated queries with `@tanstack/react-virtual`.
   - `staleTime: 1000 * 60 * 30` (30 Minutes).
   - In-memory search filtering on loaded patients before triggering cloud queries.
4. **Daily Sessions Queue (`sessions`):**
   - Scoped strictly to `where('date', '==', todayStr)`.
   - `staleTime: 1000 * 60 * 5` (5 Minutes).

### 5.2 Elimination of Base64 Firestore Images
- All patient photos, X-rays, and posture assessments upload to **Firebase Cloud Storage** (`/patients/{patientId}/{imageId}.jpg`).
- The Firestore document in `patients/{patientId}/images` stores only:
  ```typescript
  {
    id: string;
    category: 'xray' | 'mri' | 'posture' | 'general';
    downloadUrl: string; // Cloud Storage HTTPS URL
    thumbnailUrl: string; // Compressed thumbnail URL
    uploadedAt: string;
    uploadedBy: string;
  }
  ```
- This reduces image document payloads in Firestore from **800KB down to ~400 bytes** (a 99.95% reduction in Firestore bandwidth).

---

## 6. Authentication, Authorization & RBAC

### 6.1 Authentication vs. Authorization Boundary
- **Authentication (AuthN):** Handled by Firebase Authentication (`onAuthStateChanged`). Confirms "Who is the user?".
- **Authorization (AuthZ):** Managed via the Firestore user profile (`users/{uid}`). Confirms "What can this user do?".

```mermaid
sequenceDiagram
    autonumber
    actor Staff as Clinic Staff
    participant Auth as Firebase Auth
    participant DAL as authService
    participant Store as AuthContext
    participant Router as ProtectedRoute / RoleGuard
    participant View as Feature View

    Staff->>Auth: signInWithEmailAndPassword(email, password)
    Auth-->>DAL: Returns UserCredential { uid }
    DAL->>DAL: Query users/{uid} from Firestore Cache / Server
    Note over DAL: Parse through UserProfileSchema (Zod)<br/>Verify active == true
    DAL-->>Store: Set CurrentUser { uid, role, shift, rates, active }
    Store-->>Router: Re-evaluate Route Access
    alt User is Inactive
        Router->>Staff: Force Logout -> Show "Account Disabled"
    else Role Authorized for Route
        Router->>View: Render Page View
    else Role Unauthorized (e.g. Doctor visiting /finance)
        Router->>Staff: Redirect to /dashboard
    end
```

### 6.2 Declarative Role Guards
```tsx
// Example usage in /src/app/router/AppRouter.tsx
<Route element={<ProtectedRoute />}>
  {/* Accessible to all active staff */}
  <Route path="/dashboard" element={<DashboardPage />} />
  <Route path="/patients" element={<PatientsPage />} />
  <Route path="/patients/:id" element={<PatientSheetPage />} />

  {/* Scoped strictly to Admin and Receptionist */}
  <Route element={<RoleGuard allowedRoles={['admin', 'receptionist']} />}>
    <Route path="/sessions" element={<SessionsPage />} />
    <Route path="/appointments" element={<AppointmentsPage />} />
    <Route path="/reception" element={<ReceptionPage />} />
    <Route path="/claims" element={<ClaimsPage />} />
  </Route>

  {/* Scoped strictly to Admin */}
  <Route element={<RoleGuard allowedRoles={['admin']} />}>
    <Route path="/finance" element={<FinancePage />} />
    <Route path="/admin" element={<AdminPage />} />
  </Route>
</Route>
```

---

## 7. Feature Flags & SaaS Entitlements Engine

To support independent clinics with varying contract plans (e.g., a basic clinic needing only scheduling vs. an advanced clinic using insurance claims and finance):

### 7.1 Clinic Configuration Schema
```typescript
export const ClinicConfigSchema = z.object({
  id: z.string(),
  brandName: z.string(),
  shortName: z.string(),
  director: z.object({
    name: z.string(),
    title: z.string()
  }),
  contact: z.object({
    phone: z.string(),
    address: z.string(),
    email: z.string().email()
  }),
  features: z.object({
    insuranceClaims: z.boolean().default(true),
    attendanceCards: z.boolean().default(true),
    homeVisits: z.boolean().default(true),
    adminAnalytics: z.boolean().default(true),
    wifiPrinting: z.boolean().default(true)
  }),
  settings: z.object({
    defaultCurrency: z.string().default('ج.م'),
    allowDoctorDeletePatient: z.boolean().default(false)
  })
});

export type ClinicConfig = z.infer<typeof ClinicConfigSchema>;
```

### 7.2 Entitlement Hook & Component Gating
Components inspect tenant feature flags via `useFeatureFlag`:
```tsx
export function ClaimsNavButton() {
  const isClaimsEnabled = useFeatureFlag('insuranceClaims');
  if (!isClaimsEnabled) return null;
  return <NavLink to="/claims">مطالبات التأمين</NavLink>;
}
```

---

## 8. Summary of Target Architectural Advances

| Architectural Dimension | Current ASCPT 1.0 (Vanilla JS) | Target ASCPT 2.0 (React + TypeScript) |
| :--- | :--- | :--- |
| **DOM Coupling** | 728 coupled HTML IDs | **Zero IDs.** 100% declarative component props and state. |
| **Type Safety** | None (Untyped Vanilla JS) | **Strict TypeScript.** Runtime Zod validation for all schemas. |
| **State Management** | Global `window.*` objects & DOM scraping | **TanStack Query v5** (Server state) + **Zustand** (UI state). |
| **Modularity** | Monolithic `db.js` (6,212 lines) & `index.html` (6,111 lines) | **Feature-Sliced Design (FSD).** Modular self-contained slices. |
| **Rendering Performance** | Imperative `innerHTML` string replacement | **Virtual DOM Reconciliation** + Virtualized lists (`@tanstack/react-virtual`). |
| **Cloud Storage** | Base64 strings in Firestore docs | **Firebase Cloud Storage.** Fast, lightweight HTTPS URLs. |
| **Deployment Model** | Single hardcoded clinic instance | **Multi-Tenant SaaS.** Vercel env-driven configuration. |
