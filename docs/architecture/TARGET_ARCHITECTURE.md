# ASCPT 2.0 — Target Architecture Blueprint
**Version:** 2.0.0 | **Phase:** Phase 1.6 — Final Architecture Consistency Specification  
**Target Stack:** React 18+ | TypeScript (Strict) | Vite | TanStack Query v5 | Zustand | Tailwind CSS | Firebase Modular SDK  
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
        FirebaseAdapter["Firebase Infrastructure Adapters (/shared/lib/firebase)"]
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

| Technology | Selection | Concrete Architectural Responsibility | Explicitly Forbidden Usage |
| :--- | :--- | :--- | :--- |
| **React** | React 18+ | Declarative UI rendering, component lifecycle, virtual DOM reconciliation. | Direct DOM mutations (`innerHTML`, `document.getElementById`). |
| **TypeScript** | Strict Mode | Compile-time type verification, exhaustiveness checking, interface contracts. | `any`, `@ts-ignore`, `@ts-nocheck`, unvalidated `unknown`. |
| **Vite** | Build Tool | Fast ES module HMR, optimized production tree-shaking, bundle splitting. | Legacy script inclusion or unbundled production delivery. |
| **React Router** | v6 | Declarative routing, nested layouts, programmatic navigation, role route guards. | Window `hashchange` or imperative history state hijacking. |
| **TanStack Query** | v5 | Server-state caching, request deduplication, background revalidation, cache updates. | Storing transient client UI state (e.g. sidebar open/close). |
| **Zustand** | UI Store | Ephemeral client UI state (sidebar open/collapsed, active theme, modal stacks). | Storing server collections, patient lists, or user auth credentials. |
| **React Hook Form** | Form Engine | Form state management, input registration, performant field validation without re-renders. | Controlled form state with excessive parent re-renders. |
| **Zod** | Validation | Runtime schema validation at all external boundaries (Firestore docs, API responses, forms). | Type assertions without runtime parsing (`as Patient`). |
| **Tailwind CSS** | Styling | Design system implementation via utility classes, mobile responsiveness, RTL styling. | Raw inline styles (`style="..."`) or breaking specificity with `!important`. |
| **Firebase SDK** | Modular SDK | Low-level driver for Auth, Firestore persistent cache, and Cloud Storage uploads. | Direct imports inside React UI components or hooks. |
| **Lucide React** | Icons | Consistent, accessible, tree-shakable iconography. | Heavy font icon stylesheets (e.g. FontAwesome CDN). |
| **TanStack Table** | Headless Table | Headless sorting, filtering, and column management for complex data tables. | Hardcoded HTML table string concatenation. |
| **@tanstack/react-virtual** | Virtualizer | Virtualized windowing for large patient registries and session queues (>100 items). | Rendering thousands of raw DOM nodes simultaneously. |
| **Vitest & RTL** | Testing | Unit testing of domain calculations and component interaction verification. | Testing implementation details rather than user behavior. |
| **Playwright** | E2E Testing | Critical end-to-end regression workflows (booking, clinical sheet, print frame geometry). | Running against live production databases. |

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

## 4. Dual Caching Architecture: Firestore SDK vs. TanStack Query

ASCPT 2.0 employs two complementary caching layers operating at distinct tiers of the application:

```mermaid
flowchart TD
    subgraph BrowserInfrastructure ["Infrastructure Tier (Local Storage / Browser)"]
        IDBCache["Firestore SDK Persistent Cache (IndexedDB)"]
    end

    subgraph NetworkTier ["Cloud / Network Tier"]
        CloudFirestore["Google Cloud Firestore"]
    end

    subgraph DAL ["Data Access Tier"]
        Adapter["Firestore Infrastructure Adapter"]
        FeatureAPI["Feature API Service"]
    end

    subgraph ReactStateTier ["Application State Tier"]
        TQCache["TanStack Query Cache (In-Memory Server State)"]
    end

    subgraph UITier ["Presentation Tier"]
        ReactUI["React Components"]
    end

    CloudFirestore <-->|Network Sync / Offline Queue| IDBCache
    IDBCache -->|SDK Cache Reads| Adapter
    CloudFirestore -->|Live Reads| Adapter
    Adapter --> FeatureAPI
    FeatureAPI -->|Parsed Domain Data| TQCache
    TQCache -->|Reactive Subscriptions| ReactUI
```

### 4.1 Firestore Persistent Cache (Infrastructure Persistence)
- **Role:** Low-level offline persistence and network synchronization managed natively by the Firebase Modular SDK.
- **Responsibilities:**
  - Caches raw Firestore documents in IndexedDB.
  - Serves offline document reads when network connectivity is absent.
  - Queues supported client writes locally while offline and flushes them upon reconnection.
- **Access Rule:** React components MUST NOT access this cache directly. It is transparently managed by the Firebase SDK underneath the infrastructure adapter.

### 4.2 TanStack Query Cache (React Server-State Layer)
- **Role:** In-memory server-state orchestration for the React component tree.
- **Responsibilities:**
  - Manages query lifecycle, fresh vs. stale state, and cache lifetimes (`staleTime`, `gcTime`).
  - Deduplicates in-flight requests from multiple mounting components.
  - Orchestrates mutation lifecycles, optimistic updates, rollbacks, and targeted cache invalidations.
  - Provides declarative loading, error, and data states to React components.

---

## 5. Directory Structure: Feature-Sliced Design (FSD)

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
    │   └── firebase/                 # Authoritative Firebase Infrastructure Adapter
    │       ├── config.ts             # Vercel env-driven configuration
    │       ├── client.ts             # Firebase app & Firestore initialization
    │       ├── firestoreAdapter.ts   # Generic typed CRUD adapters
    │       └── realtimeAdapter.ts    # Generic query/document subscription adapter
    ├── stores/                       # Zustand UI stores (useUIStore, useThemeStore)
    ├── types/                        # Global ambient types
    └── utils/                        # Pure domain functions (dateUtils, formatters, sanitization)
```

---

## 6. Data Access Layer (DAL) & Adapter Boundary

A common architectural trap is allowing generic database adapters to accumulate business logic (e.g., calculating doctor dues or filtering shifts inside the database adapter). ASCPT 2.0 establishes an impenetrable boundary:

### 6.1 Standard Query Flow
```text
[UI Component / Screen]
         │ (Calls Hook)
         ▼
[/src/features/[feature]/hooks] (e.g. usePatients)
         │ (Uses TanStack Query)
         ▼
[/src/features/[feature]/api] (e.g. patientsApi.getPatients)
         │ (Calls Generic Typed Adapter)
         ▼
[/src/shared/lib/firebase/firestoreAdapter.ts]
         │ (Executes Modular Firebase SDK Call)
         ▼
[Google Cloud Firestore]
```

### 6.2 Realtime Subscription Flow
Realtime synchronization follows the **exact same architectural boundary** as normal queries. Components and feature hooks NEVER import `firebase/firestore` primitives directly:

```text
[UI Component / Screen]
         │ (Calls Hook)
         ▼
[/src/features/[feature]/hooks] (e.g. useRealtimeWaitingList)
         │ (Uses Feature Realtime Service)
         ▼
[/src/features/[feature]/api/realtime.ts] (Builds query constraints & parses via Zod)
         │ (Calls Generic Infrastructure Realtime Adapter)
         ▼
[/src/shared/lib/firebase/realtimeAdapter.ts] (subscribeToQuery / subscribeToDoc)
         │ (Executes onSnapshot on Firestore SDK)
         ▼
[Google Cloud Firestore onSnapshot]
         │ (Emits raw doc snapshots)
         ▼
[/src/features/[feature]/api/realtime.ts] (Validates via Feature Zod Schema)
         │ (Pipes validated domain models)
         ▼
[TanStack Query Cache (queryClient.setQueryData)]
         │ (Re-renders subscribers)
         ▼
[UI Component]
```

- **Infrastructure Responsibilities (`/shared/lib/firebase/`):** Generic reference helpers, low-level error normalization, generic document CRUD, and generic subscription wrappers (`subscribeToQuery`, `subscribeToDoc`). Zero business logic.
- **Feature API Responsibilities (`/src/features/[feature]/api/`):** Building query constraints, parsing raw data through Zod schemas, calculations (e.g. doctor dues), and multi-collection coordination.

---

## 7. Mutation Architecture: Safe Optimism vs. Server Confirmation

In a clinical and financial system, mandating optimistic updates for every mutation is dangerous. ASCPT 2.0 establishes an explicit **Risk-Graded Mutation Policy**:

### 7.1 Policy Principle
> **Rule:** Optimistic updates are preferred for safe, reversible, low-risk UI operations when they provide meaningful UX improvement. For sensitive clinical, legal, or financial operations, **server confirmation is required before UI commitment**.

### 7.2 Mutation Categorization

| Mutation Category | Risk Level | Strategy | Examples |
| :--- | :--- | :--- | :--- |
| **Low-Risk UI Operations** | Low | **Optimistic Update** (`onMutate` rollback) | Toggling patient queue status (arrived/waiting), UI preference updates, dismissing alerts. |
| **Financial Transactions** | High | **Server-Confirmed** (Awaits backend write) | Cash receipts, recording payments, logging expenses, cash drawer handoffs. |
| **Clinical Records & Evaluation** | High | **Server-Confirmed** (Awaits backend write) | Physiotherapy clinical evaluation sheet saves, deleting historical clinical records. |
| **Insurance & Approval Cycles** | High | **Server-Confirmed** (Awaits backend write) | Incrementing approval cycles, cycle rollback, claim batch submission. |

### 7.3 Conceptual Flows
- **Safe Optimistic Mutation:** User Action → `onMutate` → Optimistic TanStack Query Cache Update → Server Mutation → Success (reconcile) / Failure (rollback + toast).
- **Sensitive Mutation:** User Action → Loading State → Server Mutation → Server Confirmation → Update TanStack Query Cache → Success Toast.

---

## 8. Type Boundary & The Zod Validation Law

The rule regarding TypeScript typing must be precise:

1. **`any` is Permanently Banned:** The keyword `any` is forbidden across the entire codebase.
2. **`@ts-ignore` and `@ts-nocheck` are Permanently Banned:** No compiler suppression directives are allowed.
3. **Validated `unknown` is Explicitly Permitted at External Boundaries:**  
   External data (raw Firestore document snapshots, JSON responses from serverless functions, form submissions, and `localStorage` strings) enters the system typed as `unknown`. It MUST be immediately parsed by a Zod schema before use:
   ```typescript
   export async function getPatientById(id: string): Promise<Patient> {
     const rawData: unknown = await firestoreAdapter.getDocument('patients', id);
     if (!rawData) throw new AppError('NOT_FOUND', `Patient ${id} does not exist`);
     return PatientSchema.parse(rawData); // Safely converts unknown -> Patient
   }
   ```
4. **Unvalidated `unknown` is Forbidden:** Storing or passing `unknown` into UI components or domain services without schema parsing is prohibited.

---

## 9. Realistic Offline & PWA Strategy

The application avoids unrealistic promises of "100% offline functionality" and instead defines clear operational guarantees:

1. **App Shell Offline Support:** PWA Service Worker is designed to support offline loading of previously cached static assets (HTML, JS, CSS, fonts).
2. **Firestore Offline Support:** The Firestore SDK persistent cache provides read access to previously cached documents in IndexedDB according to Firebase SDK behavior.
3. **Offline Writes:** The Firestore SDK may queue supported document writes locally while offline and synchronize when connectivity returns.
4. **Critical Workflow Policy:** Clinical and financial workflows define whether they require:
   - **Offline Support:** Queue check-in and basic session registration can be queued locally.
   - **Online Confirmation Required:** Cash drawer custody handoffs (`cash_handoffs`) and staff management (`/api/admin/users`) strictly require verified online connectivity.
   - **UI Status Indicators:** Where relevant, the UI communicates whether records are *Pending Local Sync* or *Confirmed on Server*.

---

## 10. Multi-Tenant SaaS Architecture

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

### 10.1 Dedicated Firebase Projects per Tenant
- Each clinic customer has its own dedicated Vercel deployment and its own independent Google Firebase project.
- Tenant isolation is absolute at the cloud infrastructure boundary: Clinic A cannot access Clinic B's database because they use completely different Firebase credentials and project IDs.
- Zero clinic-specific configuration (names, branding, credentials) is hardcoded in the repository. All tenant identifiers and keys are injected via environment variables at deployment.

### 10.2 Tenant Isolation Model
ASCPT uses isolated Firebase projects per clinic.
One clinic maps to one Firebase project and one application deployment.
The Firebase project is the primary tenant isolation and security boundary.
`clinicId`, when present, is business/platform metadata only and is not required for Firestore tenant isolation or Patient queries.
Historical documents without `clinicId` are valid and must remain supported.

---

## 10.3 Phase 10: Insurance, Claims & Settlements Architecture

ASCPT 2.0 structures health syndicate and insurance fund interactions into an audited, bounded lifecycle:

```text
Clinical Session → Insurance Claim (CLM-YYMM-XX) → Insurance Settlement → Financial Transaction → Cash Drawer / Reporting
```

- **Insurance Claims (`insurance_claims`)**: Bounded cohorts with deterministic codes `CLM-YYMM-XX`, itemized patient session calculations, and reconciliation balances (`settledAmount`, `deductions`, `remainingAmount`).
- **Insurance Settlements (`insurance_settlements`)**: Records clearing claims with deduction explanations, linked to financial transactions via deterministic ID `tx_settlement_${settlementId}`.
- **Physical Cash Integration**: Cash settlements directly update daily physical drawer expected cash (`cashPayments + cashInsuranceSettlements - cashExpenses`), while bank transfers credit operational revenue without affecting physical drawer counts.
- **Fail-Closed Compensation**: Reconciles claim balance atomically and guarantees compensation deletion of orphaned financial transactions if settlement persistence fails.
- **Firestore Immutability**: Hard deletion of settlements is permanently disabled; status transitions are restricted to `posted` → `voided`.

---

## 11. Production Cutover & Safety Strategy

Because ASCPT is a live medical center handling daily physical therapy patients:

> [!CAUTION]
> **Zero Dual-Writing / Zero Shadow Writing to Live Production:**  
> The new React application MUST NEVER write to, dual-write to, or shadow-test against the live production database during development.

### 11.1 Phased Migration Pipeline
1. **Local Development:** Developers use mock data or an offline Firebase Local Emulator Suite.
2. **Staging / Cloned Test Environment:** A dedicated Firebase staging project cloned from an anonymized production backup. ASCPT 2.0 is validated here against realistic clinic workloads.
3. **Production Compatibility Verification:** Verify that ASCPT 2.0 schemas seamlessly read real production Firestore documents without crashing on legacy fields.
4. **Controlled Cutover Window:** On a scheduled non-working day (Friday), perform a final database backup, switch the DNS / Vercel production domain to the React 2.0 deployment, and verify reception check-in.
5. **Legacy Retirement:** The legacy Vanilla JS files remain archived in git history and are removed from the production branch only after successful clinic operation.
