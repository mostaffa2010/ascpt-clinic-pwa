# ASCPT 2.0 — Target Architecture Blueprint
**Version:** 2.0.0 | **Phase:** Phase 1.5 — Architecture Review & Implementation-Ready Blueprint  
**Target Stack:** React 18+ | TypeScript (Strict) | Vite | TanStack Query v5 | Zustand | Tailwind CSS | Firebase Modular SDK v12+  
**Architecture Pattern:** Feature-Sliced Design (FSD) + Multi-Tenant SaaS Configuration Adapter  

---

## 1. Executive Vision & Architectural Mission

ASCPT 2.0 is a clean-slate greenfield re-architecture of the Alexandria Specialized Center for Physical Therapy clinic management system. It replaces a fragile Vanilla JavaScript Single-Page Application (burdened with 728 coupled DOM IDs, global `window` state, and monolithic files) with a **strictly typed, modular, implementation-ready React + TypeScript architecture**.

### 1.1 Non-Negotiable Architectural Principles
1. **Zero Direct Firebase Calls in UI:** React components never import or invoke Firebase SDK methods directly. All cloud interactions flow through a unidirectional Data Access Layer (DAL).
2. **Strict Server-State vs. Client-State Separation:**
   - **Persistence / Backend:** Google Cloud Firestore + Cloud Storage.
   - **Server-State Orchestration & Cache:** TanStack Query v5.
   - **Client/UI State:** Zustand (strictly for transient UI state: modals, sidebar, theme).
   - **Authentication State:** Firebase Auth exposed through a dedicated `AuthProvider`.
   - **Presentation & Interaction:** React components and custom hooks.
3. **Zod as Single Source of Truth (SSOT):** Every data structure received from external boundaries (Firestore, serverless APIs, local storage, forms) is validated at runtime using Zod schemas. TypeScript interfaces are derived strictly via `z.infer<typeof Schema>`.
4. **Intentional Read-Budget Control:** Query reads are controlled through bounded queries, indexed filters, strict pagination, client-side caching with explicit stale times, and selective realtime subscriptions.
5. **Feature-Sliced Encapsulation (FSD):** Features are self-contained vertical slices. Cross-feature imports are prohibited unless exposed through public shared interfaces.
6. **Multi-Tenant Deployment Ready:** A single shared codebase deployed across distinct Vercel project environments, each configured by environment variables to connect to an isolated clinic Firebase project.

---

## 2. Technology Stack & Component Responsibilities

The technology stack is purposefully selected to ensure high developer velocity, zero runtime type errors, resilient offline caching, and responsive mobile-first performance.

```mermaid
flowchart TD
    subgraph Presentation ["Presentation & UI Layer"]
        React["React 18+ (Strict Mode)"]
        Router["React Router v6 (Nested Routes & Guards)"]
        Tailwind["Tailwind CSS (Design Tokens & Utility Classes)"]
        Lucide["Lucide React (Accessible System Icons)"]
        RHF["React Hook Form (Uncontrolled Inputs & Performant Forms)"]
        ZodUI["Zod (Client & Boundary Schema Validation)"]
        ZustandUI["Zustand (Transient UI State ONLY)"]
        Virtual["@tanstack/react-virtual (List Windowing)"]
        Table["TanStack Table (Headless Table Logic)"]
    end

    subgraph StateAndCache ["Server-State & Data Orchestration"]
        TQ["TanStack Query v5 (Cache, Invalidation, Dedup, Stale Times)"]
        AuthContext["AuthContext / Provider (Firebase Auth State)"]
    end

    subgraph DAL ["Data Access Layer (DAL)"]
        FeatureAPI["Feature API Services (/features/*/api)"]
        FirebaseAdapter["Firebase Infrastructure Adapter (/shared/lib/firebase)"]
    end

    subgraph Infrastructure ["Multi-Tenant Cloud Infrastructure"]
        FirebaseAuth["Firebase Auth"]
        Firestore["Cloud Firestore (Multi-Tab IndexedDB Cache)"]
        Storage["Firebase Cloud Storage (Binary Media)"]
        VercelFunctions["Vercel Serverless Functions (/api/*)"]
    end

    subgraph Tooling ["Testing & Build Tooling"]
        Vite["Vite (Build, HMR, Tree-Shaking)"]
        Vitest["Vitest (Unit & Domain Logic Tests)"]
        RTL["React Testing Library (Component Integration Tests)"]
        Playwright["Playwright (End-to-End Workflow Testing)"]
    end

    Presentation --> TQ
    Presentation --> AuthContext
    TQ --> FeatureAPI
    FeatureAPI --> FirebaseAdapter
    FirebaseAdapter --> Infrastructure
```

### 2.1 Technology Responsibilities Matrix

| Technology | Selected Version | Concrete Architectural Responsibility | Explicitly Forbidden Usage |
| :--- | :--- | :--- | :--- |
| **React** | `18.3+` | Declarative UI rendering, component lifecycle, virtual DOM reconciliation. | Direct DOM mutations (`innerHTML`, `document.getElementById`). |
| **TypeScript** | `5.5+` (Strict) | Compile-time type verification, exhaustiveness checking, interface contracts. | `any`, `@ts-ignore`, `@ts-nocheck`, unvalidated `unknown`. |
| **Vite** | `5.x+` | Fast ES module HMR, optimized production tree-shaking, bundle splitting. | Legacy script inclusion or unbundled production delivery. |
| **React Router** | `v6.x` | Declarative routing, nested layouts, programmatic navigation, role route guards. | Window `hashchange` or imperative history state hijacking. |
| **TanStack Query** | `v5.x` | Server-state caching, request deduplication, background revalidation, optimistic mutations. | Storing transient client UI state (e.g. sidebar open/close). |
| **Zustand** | `4.x / 5.x` | Ephemeral client UI state (sidebar open/collapsed, active theme, modal stacks). | Storing server collections, patient lists, or user auth credentials. |
| **React Hook Form** | `7.x` | Form state management, input registration, performant field validation without re-renders. | Controlled form state with excessive parent re-renders. |
| **Zod** | `3.x` | Runtime schema validation at all external boundaries (Firestore docs, API responses, forms). | Type assertions without runtime parsing (`as Patient`). |
| **Tailwind CSS** | `3.4+` | Design system implementation via utility classes, mobile responsiveness, RTL styling. | Raw inline styles (`style="..."`) or breaking specificity with `!important`. |
| **Firebase SDK** | `v12.x` (Modular) | Low-level driver for Auth, Firestore persistent cache, and Cloud Storage uploads. | Direct imports inside React UI components or hooks. |
| **Lucide React** | `Latest` | Consistent, accessible, tree-shakable iconography. | Heavy font icon stylesheets (e.g. FontAwesome CDN). |
| **TanStack Table** | `v8.x` | Headless sorting, filtering, and column management for complex data tables. | Hardcoded HTML table string concatenation. |
| **@tanstack/react-virtual** | `v3.x` | Virtualized windowing for large patient registries and session queues (>100 items). | Rendering thousands of raw DOM nodes simultaneously. |
| **Vitest & RTL** | `Latest` | Unit testing of domain calculations and component interaction verification. | Testing implementation details rather than user behavior. |
| **Playwright** | `Latest` | Critical end-to-end regression workflows (booking, clinical sheet, print frame geometry). | Running against live production databases. |

---

## 3. State Management & Responsibility Boundaries

A major architectural failure in legacy systems is the blurring of state ownership. ASCPT 2.0 strictly defines four distinct state tiers:

```mermaid
flowchart LR
    subgraph ServerState ["1. Server State (TanStack Query)"]
        Patients["Patients List & Details"]
        Sessions["Sessions Queue"]
        Appts["Appointments Matrix"]
        Finances["Financial Reports"]
        Config["Clinic Settings"]
    end

    subgraph AuthState ["2. Auth State (Firebase Auth / AuthProvider)"]
        FirebaseUser["Firebase Auth User (Tokens)"]
        UserProfile["User Profile Doc (Role, Rates, Shift)"]
        AuthStatus["Auth Status (Loading, Authenticated, Disabled)"]
    end

    subgraph UIState ["3. Client UI State (Zustand)"]
        Sidebar["Sidebar Open / Collapsed"]
        Theme["Theme (Light / Dark)"]
        ModalStack["Active Modal Stack Array"]
        TempUI["Active Workflow Stepper Index"]
    end

    subgraph FormState ["4. Local Form State (React Hook Form)"]
        Dirty["Form Dirty / Touched Flags"]
        FieldValues["Live Field Values"]
        Errors["Field Validation Errors"]
    end
```

### 3.1 Strict State Ownership Rules
1. **Server State Belongs Exclusively to TanStack Query:**  
   Patient lists, session records, appointment matrices, and financial summaries are server state. They MUST NOT be copied into or stored in Zustand stores.
2. **Zustand Is Strictly for Transient Client UI State:**  
   Zustand stores handle only local UI concerns (e.g., `isSidebarOpen`, `activeTheme`, `openModals`). Zustand MUST NOT duplicate server records or hold authentication session tokens.
3. **Authentication State Belongs to Firebase Auth + AuthProvider:**  
   The authenticated user identity, active session status, and role metadata are managed through a dedicated `AuthProvider` listening to `onAuthStateChanged`. When auth changes, TanStack Query caches are invalidated or cleared.
4. **Form State Belongs to React Hook Form:**  
   Input field values, validation errors, and dirty state during form entry belong exclusively to React Hook Form and are discarded or submitted to TanStack Query mutations upon completion.

---

## 4. Directory Structure: Feature-Sliced Design (FSD)

The codebase is organized into four strictly segregated architectural tiers:

```text
/src
├── app/                              # Tier 1: Application Root Shell & Providers
│   ├── providers/                    # QueryClientProvider, AuthProvider, ThemeProvider
│   ├── router/                       # React Router configuration & RouteGuards
│   └── styles/                       # Global Tailwind and font declarations
│
├── pages/                            # Tier 2: Route Page Compositions
│   ├── dashboard/                    # DashboardPage (Composes doctor vs admin features)
│   ├── reception/                    # ReceptionPage (Waiting list & fast check-in)
│   ├── patients/                     # PatientsPage & PatientSheetPage
│   ├── sessions/                     # SessionsPage
│   ├── appointments/                 # AppointmentsPage
│   ├── finance/                      # FinancePage
│   ├── claims/                       # ClaimsPage
│   ├── admin/                        # AdminPage
│   ├── notifications/                # NotificationsPage
│   └── profile/                      # ProfilePage
│
├── features/                         # Tier 3: Domain Feature Slices (Encapsulated)
│   ├── auth/                         # Authentication, User Profile, Role checking
│   ├── clinic-config/                # Tenant branding & feature flag entitlements
│   ├── patients/                     # Patient records, clinical sheet, cycles, photo editor
│   ├── appointments/                 # Schedule matrix, doctor shifts, walk-ins
│   ├── sessions/                     # Daily attendance queue, batch visits, home visits
│   ├── finance/                      # Cash register, expenses, monthly doctor dues report
│   ├── claims/                       # Insurance companies, claim batches, attendance cards
│   ├── notifications/                # Notification bell, Web Push token handling
│   └── audit/                        # Audit logs, staff management
│
└── shared/                           # Tier 4: Reusable Primitives & Infrastructure
    ├── api/                          # Normalized AppError and network utilities
    ├── components/                   # Primitive UI components (Button, Modal, DataTable, etc.)
    ├── hooks/                        # Generic utility hooks (useDebounce, useMediaQuery)
    ├── lib/                          # Infrastructure wrappers (Firebase adapter, Storage adapter)
    ├── stores/                       # Zustand UI stores (useUIStore, useThemeStore)
    ├── types/                        # Global ambient types
    └── utils/                        # Pure domain functions (dateUtils, formatters, sanitization)
```

### 4.1 Internal Anatomy of a Feature Slice
Each directory in `/src/features/[feature]/` contains strictly partitioned sub-modules:
- `api/`: Domain-specific API service functions (e.g., `patientsApi.ts`). Calls `/shared/lib/firebase`.
- `components/`: UI components exclusive to this feature (e.g., `PatientFormModal.tsx`).
- `hooks/`: TanStack Query hooks wrapping the API functions (e.g., `usePatients.ts`, `useSavePatient.ts`).
- `schemas/`: Zod schemas validating this feature's domain models (e.g., `patient.schema.ts`).
- `types/`: TypeScript types derived from the schemas (e.g., `patient.types.ts`).

---

## 5. Data Access Layer (DAL) & Adapter Boundary

A common architectural trap is allowing generic database adapters to accumulate business logic (e.g., calculating doctor dues or filtering shifts inside the database adapter). ASCPT 2.0 establishes an impenetrable boundary:

```mermaid
flowchart TD
    subgraph UI ["UI Component Layer"]
        Comp["PatientList.tsx"]
    end

    subgraph FeatureHook ["Feature Hook Layer"]
        Hook["usePatients(filters)"]
    end

    subgraph TQ ["Server-State Layer"]
        Query["TanStack Query (Cache Key: ['patients', 'list', filters])"]
    end

    subgraph FeatureAPI ["Feature Service Layer (Business Queries & Logic)"]
        Service["patientsApi.getPatients(filters)"]
        Parser["PatientSchema.parse(raw)"]
    end

    subgraph InfraAdapter ["Infrastructure Adapter Layer (/shared/lib/firebase)"]
        Adapter["firestoreAdapter.queryDocuments(collection, constraints)"]
    end

    subgraph Cloud ["Cloud Firestore"]
        Firestore["Google Cloud Firestore SDK"]
    end

    Comp --> Hook
    Hook --> Query
    Query --> Service
    Service --> Adapter
    Adapter --> Firestore
    Firestore --> Adapter
    Adapter --> Service
    Service --> Parser
    Parser --> Query
    Query --> Hook
    Hook --> Comp
```

### 5.1 Infrastructure Responsibilities (`/shared/lib/firebase/`)
- Initializing Firebase App and Firestore with IndexedDB multi-tab persistence.
- Exporting typed low-level reference factories (`getCollectionRef`, `getDocRef`).
- Generic CRUD wrappers (`getDocument`, `queryDocuments`, `setDocument`, `updateDocument`, `deleteDocument`).
- Low-level Firestore error normalization (`FirebaseError` → `AppError`).
- Reading and validating environment variables (`import.meta.env`).
- **MUST NOT contain:** Any patient logic, appointment shift logic, financial formulas, or collection-specific transformations.

### 5.2 Feature API Responsibilities (`/src/features/[feature]/api/`)
- Assembling specific Firestore query constraints (`where('active', '==', true)`, `orderBy('createdAt')`).
- Parsing raw Firestore data through feature Zod schemas.
- Applying feature-specific calculations (e.g., calculating doctor dues based on seniority level).
- Executing multi-collection operations (e.g., checking in an appointment and creating a session).

---

## 6. Type Boundary & The Zod Validation Law

The rule regarding TypeScript typing must be precise:

1. **`any` is Permanently Banned:** The keyword `any` is forbidden across the entire codebase.
2. **`@ts-ignore` and `@ts-nocheck` are Permanently Banned:** No compiler suppression directives are allowed.
3. **Validated `unknown` is Explicitly Permitted at External Boundaries:**  
   External data (raw Firestore document snapshots, JSON responses from serverless functions, form submissions, and `localStorage` strings) is untrusted and enters the system typed as `unknown`. It MUST be immediately parsed by a Zod schema to become a typed domain model:
   ```typescript
   // Correct Architectural Pattern:
   export async function getPatientById(id: string): Promise<Patient> {
     const rawData: unknown = await firestoreAdapter.getDocument('patients', id);
     if (!rawData) throw new AppError('NOT_FOUND', `Patient ${id} does not exist`);
     return PatientSchema.parse(rawData); // Safely converts unknown -> Patient
   }
   ```
4. **Unvalidated `unknown` is Forbidden:** Storing or passing `unknown` into UI components or domain services without schema parsing is prohibited.

---

## 7. Read-Budget Control Principles

Rather than treating a quota number (such as 50,000 reads/day) as an arbitrary per-query law, ASCPT 2.0 enforces **intentional read behavior** through architectural design:

1. **Bounded Queries by Default:** Every collection query MUST define an explicit `limit()` or be scoped to a single day (`where('date', '==', today)`). Unbounded `getDocs(collection(db, 'patients'))` is forbidden.
2. **Stale-While-Revalidate Caching:** TanStack Query caches records in memory. Revisiting a screen within the `staleTime` window serves data instantly from cache with **zero Firestore reads**.
3. **Selective Realtime Subscriptions:** Only high-urgency, shared operational queues (reception waiting list, unread notifications) use realtime `onSnapshot` listeners. Master directories and historical ledgers use standard on-demand queries.
4. **Targeted Cache Invalidation:** When a mutation occurs, update the TanStack Query cache directly or invalidate only the specific query key affected (e.g., `['patients', 'detail', id]`), never the entire cache.
5. **Separation of Binary Media:** Clinical X-rays, MRI scans, and posture assessment photos are stored in **Firebase Cloud Storage**, not as base64 strings in Firestore. Firestore stores only lightweight metadata and HTTPS download URLs.

---

## 8. Multi-Tenant SaaS Architecture

ASCPT 2.0 separates the **Clinic Application** from the **Future SaaS Control Plane**:

```mermaid
flowchart TD
    subgraph FutureSaaS ["Future SaaS Control Plane (Platform Level - Out of Scope for Now)"]
        Registry["Clinic Registry & Subscriptions"]
        PlanCatalog["Plan Catalog (Basic, Pro, Enterprise)"]
        EntitlementsEngine["Entitlements Engine"]
    end

    subgraph Deployments ["Multi-Tenant Deployments (Current Scope)"]
        Codebase["Shared ASCPT 2.0 Codebase (Single Repo)"]
        
        Codebase -->|Deploy Vercel Project A| ClinicA["Clinic A Deployment (Alexandria)"]
        Codebase -->|Deploy Vercel Project B| ClinicB["Clinic B Deployment (Cairo)"]
        Codebase -->|Deploy Vercel Project C| ClinicC["Clinic C Deployment (Preview/Staging)"]
    end

    subgraph CloudTenants ["Isolated Tenant Infrastructure"]
        ClinicA -->|Env Vars A| FBA["Firebase Project A (DB, Auth, Storage)"]
        ClinicB -->|Env Vars B| FBB["Firebase Project B (DB, Auth, Storage)"]
        ClinicC -->|Env Vars C| FBC["Firebase Project C (DB, Auth, Storage)"]
    end

    FutureSaaS -.->|Future API Configuration| Deployments
```

### 8.1 Current Scope: Dedicated Firebase Projects per Tenant
- Each clinic customer has its own dedicated Vercel project deployment and its own independent Google Firebase project.
- Tenant isolation is absolute at the cloud infrastructure boundary: Clinic A cannot access Clinic B's database because they use completely different Firebase credentials and project IDs.
- Zero clinic-specific configuration (names, branding, credentials) is hardcoded in the repository. All tenant identifiers and keys are injected via environment variables at deployment.

### 8.2 Future Scope: SaaS Control Plane Boundary
- The current clinic application reads its feature entitlements from `clinic_settings/branding` or an injected configuration object.
- The architecture maintains clean boundaries so that a future central management plane can administer clinics, issue license tokens, and toggle feature flags without requiring changes to the clinic application's core architecture.

---

## 9. Feature Entitlements & Access Gating

The application separates authorization into four distinct levels:

```text
1. Feature Exists in Code    -> Code is compiled and shipped in the bundle.
        ↓
2. Feature Enabled for Clinic -> Tenant's ClinicConfig enables feature (e.g. features.insuranceClaims = true).
        ↓
3. Feature Visible in UI     -> User's active role is permitted to see navigation item (e.g. role !== 'doctor').
        ↓
4. Action Authorized         -> Firestore Security Rules & backend API permit mutation.
```

- **Feature Flags (`useFeatureFlag`):** Governs whether a clinic's subscription or operational mode enables a module (e.g., Insurance Claims, Attendance Cards).
- **Role Guards (`useUserRole`, `RoleGuard`):** Governs whether the logged-in staff member has the necessary privilege (`admin`, `receptionist`, `doctor`) to access a route or view.
- **Backend Rules (`firestore.rules`):** The true security boundary enforcing field-level permissions regardless of client-side logic.

---

## 10. Production Cutover & Safety Strategy

Because ASCPT is a live medical center handling daily physical therapy patients:

> [!CAUTION]
> **Zero Dual-Writing / Zero Shadow Writing to Live Production:**  
> The new React application MUST NEVER write to, dual-write to, or shadow-test against the live production database during development.

### 10.1 Phased Migration Pipeline
1. **Local Development:** Developers use mock data or an offline Firebase Local Emulator Suite.
2. **Staging / Cloned Test Environment:** A dedicated Firebase staging project cloned from an anonymized production backup. ASCPT 2.0 is validated here against realistic clinic workloads.
3. **Production Compatibility Verification:** Verify that ASCPT 2.0 schemas seamlessly read real production Firestore documents without crashing on legacy fields.
4. **Controlled Cutover Window:** On a scheduled non-working day (Friday), perform a final database backup, switch the DNS / Vercel production domain to the React 2.0 deployment, and verify reception check-in.
5. **Legacy Retirement:** The legacy Vanilla JS files remain archived in git history and are removed from the production branch only after successful clinic operation.
