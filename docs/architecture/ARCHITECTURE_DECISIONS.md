# ASCPT 2.0 — Architectural Decision Records (ADRs)
**Document Version:** 1.0.0 | **Phase:** Phase 1.5 — Architecture Review & Formal Decisions  
**Target Codebase:** ASCPT 2.0 (React 18+ | TypeScript Strict | Vite)  
**Status:** Approved Architectural Baseline  

---

## Index of Architectural Decision Records

- [ADR-001: React 18+ & Vite over Next.js / SSR](#adr-001-react-18-vite-over-nextjs--ssr)
- [ADR-002: TanStack Query v5 as Server-State Orchestration & Caching Layer](#adr-002-tanstack-query-v5-as-server-state-orchestration--caching-layer)
- [ADR-003: Zustand Restricted Strictly to Client UI State](#adr-003-zustand-restricted-strictly-to-client-ui-state)
- [ADR-004: Data Access Layer Boundary: Infrastructure Adapter vs. Feature API Services](#adr-004-data-access-layer-boundary-infrastructure-adapter-vs-feature-api-services)
- [ADR-005: Selective Realtime Listeners over Global Sync Bus](#adr-005-selective-realtime-listeners-over-global-sync-bus)
- [ADR-006: Offline Resilience via Firestore Persistent Cache & TanStack Query](#adr-006-offline-resilience-via-firestore-persistent-cache--tanstack-query)
- [ADR-007: Multi-Tenant Architecture: Shared Codebase across Dedicated Firebase Projects](#adr-007-multi-tenant-architecture-shared-codebase-across-dedicated-firebase-projects)
- [ADR-008: Strict Separation of Clinic Application from Future SaaS Control Plane](#adr-008-strict-separation-of-clinic-application-from-future-saas-control-plane)
- [ADR-009: Clean-Slate Greenfield Rewrite over Incremental Legacy Hybrid](#adr-009-clean-slate-greenfield-rewrite-over-incremental-legacy-hybrid)
- [ADR-010: Staged Cloned Environment Cutover over Shadow Dual-Writing](#adr-010-staged-cloned-environment-cutover-over-shadow-dual-writing)
- [ADR-011: Risk-Graded Mutation Strategy: Safe Optimistic Updates vs. Server Confirmation](#adr-011-risk-graded-mutation-strategy-safe-optimistic-updates-vs-server-confirmation)

---

## ADR-001: React 18+ & Vite over Next.js / SSR

### Context
The existing ASCPT application is a Single-Page Application (SPA) delivered as a Progressive Web App (PWA). It runs in physical therapy clinic environments on desktop workstations, tablets, and doctors' mobile phones. Clinic operations require offline resilience, fast client-side navigation, and local Wi-Fi printer connectivity. We need to decide on the core application framework for ASCPT 2.0.

### Alternatives Considered
1. **Next.js (App Router / SSR):** Server-side rendering with React Server Components.
2. **Remix:** Server-focused routing with full-stack loaders.
3. **React 18+ with Vite (SPA / PWA):** Client-side rendered React application with modular build tooling.

### Chosen Approach
We choose **React 18+ with TypeScript (Strict Mode) bundled via Vite as an offline-first PWA**.

### Why the Chosen Approach Was Selected
1. **Offline & PWA Imperative:** Server-Side Rendering (SSR) in Next.js requires active server roundtrips to render pages. In physical therapy clinics where Wi-Fi can drop, an SSR application fails to navigate between screens. A client-side SPA cached by a Service Worker operates continuously offline.
2. **Direct Firebase Web SDK Compatibility:** Firebase's client SDK natively maintains an offline persistent IndexedDB cache. Next.js server components cannot easily leverage client-side IndexedDB.
3. **Simpler Deployment & Low Operational Cost:** A static Vite SPA can be hosted on any static edge CDN (Vercel, Cloudflare Pages) with zero server runtime costs, perfectly aligning with low clinic operational overhead.

### Consequences
- **Positive:** Sub-second HMR development builds, true offline PWA operation, simple static hosting, zero Node.js server dependencies.
- **Negative:** Initial bundle must be downloaded on first load (mitigated by route code-splitting via `React.lazy` and Service Worker pre-caching).

---

## ADR-002: TanStack Query v5 as Server-State Orchestration & Caching Layer

### Context
Firestore charges per document read, and the clinic operates on Firebase Spark's 50,000 reads/day quota (~10,000 reads/day target). The legacy system created custom caching engines (`AsyncIdbCache` + in-memory caches) that suffered from race conditions and split references. We need an authoritative server-state orchestrator that harmoniously coexists with Firebase's persistent storage.

### Alternatives Considered
1. **Raw `useEffect` + Local State:** Fetch data manually in components and store in `useState`.
2. **Redux Toolkit (RTK Query):** Centralized global store with query management.
3. **TanStack Query v5 (React Query):** Dedicated server-state management library.

### Chosen Approach
We choose **TanStack Query v5** as the sole in-memory server-state cache and query orchestrator, operating cleanly above Firestore's low-level offline cache.

### Why the Chosen Approach Was Selected
1. **Clear Dual-Cache Separation:** Clarifies the architectural responsibility between memory and persistent storage:
   - **Firestore SDK (`persistentLocalCache` in IndexedDB):** Low-level infrastructure offline storage and write synchronization queue. React components never interact directly with IndexedDB.
   - **TanStack Query v5 (In-Memory QueryClient):** The React application server-state orchestration layer. It manages component subscriptions, declarative `staleTime`/`gcTime`, in-flight request deduplication, optimistic rollbacks, and explicit query invalidation.
2. **Automatic Request Deduplication:** Prevents multiple simultaneous components from firing duplicate Firestore queries for the same patient or session.
3. **Configurable Stale-Time Caching:** Allows setting declarative `staleTime` (e.g. 24 hours for clinical options, 30 minutes for patient directory), serving repeated screen visits with **zero Firestore reads**.
4. **Risk-Graded Mutation Handling:** Provides first-class support for both safe optimistic updates (`onMutate` rollback context) for non-critical reversible UI workflows, and server-confirmed mutations for sensitive financial and clinical operations (see ADR-011).

### Consequences
- **Positive:** Drastically reduced Firestore read costs, zero manual cache synchronization bugs, standardized loading and error states, transparent coexistence with Firestore offline persistence.
- **Negative:** Requires team discipline to manage query keys consistently via a centralized key factory (`queryKeys`).

---

## ADR-003: Zustand Restricted Strictly to Client UI State

### Context
In many React applications, global state managers (like Zustand or Redux) end up mirroring server data (storing patients, sessions, and user records), leading to competing sources of truth, cache desynchronization, and complex cache invalidation code.

### Alternatives Considered
1. **Zustand for Everything:** Store server data, auth state, and UI state in Zustand.
2. **React Context for UI State:** Use native React Context for sidebar and modals.
3. **Zustand for Client UI State Only:** Strictly limit Zustand to transient UI state, delegating server state to TanStack Query and auth to Firebase Auth.

### Chosen Approach
We choose **Zustand strictly for transient Client UI State**.

### Why the Chosen Approach Was Selected
1. **Single Source of Truth:** Server state belongs to TanStack Query. Duplicating server entities in Zustand causes state drift.
2. **High-Performance UI Toggles:** React Context triggers re-renders across all consumers on any state update. Zustand allows granular selectors (`state => state.isSidebarOpen`), preventing unnecessary re-renders when toggling menus or modals.
3. **Clear Boundary:** Developers have a simple rule: *"If it comes from the cloud database, it's TanStack Query. If it's a UI toggle, it's Zustand."*

### Consequences
- **Positive:** Zero cache desynchronization; ultra-fast UI interactions.
- **Negative:** Developers must not place Firestore models in Zustand stores.

---

## ADR-004: Data Access Layer Boundary: Infrastructure Adapters vs. Feature API Services

### Context
Directly calling Firebase in UI components or React hooks creates tight vendor lock-in, bypasses schema validation, and makes unit testing impossible. Conversely, creating a single "Firebase Adapter" that houses all application queries causes that adapter to become a bloated God object (just like the legacy 6,212-line `db.js`).

### Alternatives Considered
1. **Direct Firestore Calls in Components/Hooks:** Components and hooks import `getDoc`, `collection`, `query`, and `onSnapshot` directly from `firebase/firestore`.
2. **Monolithic DB Adapter:** All queries (patients, dues, appointments, waiting lists) placed in one adapter file.
3. **Segregated DAL (Infrastructure Adapters vs. Feature API Services):** Infrastructure layer handles generic Firebase mechanics (both one-time queries and realtime subscriptions); feature API services handle domain queries and business rules.

### Chosen Approach
We choose a **Two-Tier Data Access Layer** covering both one-time and realtime operations:
1. **Generic Infrastructure Adapters (`/shared/lib/firebase/`):**
   - `firestoreAdapter.ts`: Pure infrastructure for generic CRUD (`getDocById`, `queryCollection`, `createDoc`, `updateDoc`, `deleteDoc`). Zero business logic.
   - `realtimeAdapter.ts`: Pure infrastructure for generic realtime streams (`subscribeToQuery`, `subscribeToDoc`). Accepts Firestore constraints, returns unsubscribe handles, and wraps errors. Zero business logic.
2. **Feature-Specific API Services (`/features/[feature]/api/`):**
   - Domain-specific API services (e.g. `appointmentsApi.ts`, `appointmentsRealtime.ts`, `financeApi.ts`) that construct specific query constraints, call the infrastructure adapters, parse data with Zod schemas, and execute domain calculations.
3. **Boundary Enforcement:** Direct imports of `firebase/firestore` are strictly forbidden inside React components and React hooks (`/src/pages/**`, `/src/features/**/components/**`, `/src/features/**/hooks/**`). All data access must pass through Feature API services.

### Why the Chosen Approach Was Selected
1. **Prevents God Objects:** `firestoreAdapter.ts` and `realtimeAdapter.ts` remain small (<250 lines) and strictly focused on low-level Firebase SDK calls.
2. **Preserves Realtime Architecture Boundary:** Ensures realtime listeners obey the exact same architectural boundary as standard queries:
   `UI Component → Feature Hook → Feature Realtime Service → realtimeAdapter.ts → Firestore onSnapshot`.
3. **Encapsulates Business Logic:** Complex queries (e.g. `getSessionsForDoctorWithSeniority`) live in their respective feature slice (`/features/finance/api/financeApi.ts`).
4. **Testability:** Feature API services can be unit-tested cleanly by mocking the generic infrastructure adapters.

### Consequences
- **Positive:** Clean architecture, high maintainability, zero God objects, 100% testable services.
- **Negative:** Requires an extra function hop between the feature hook and the raw SDK.

---

## ADR-005: Selective Realtime Listeners over Global Sync Bus

### Context
The legacy ASCPT 1.0 architecture attempted to coordinate all clinic devices using a single Firestore document (`meta/syncVersion`) as a global Centralized Sync Bus. This resulted in severe race conditions (echo suppression race conditions, overwritten delta metadata, and multi-client update drops).

### Alternatives Considered
1. **Keep the Global Sync Bus (`meta/syncVersion`):** Re-implement the custom version incrementing engine.
2. **Make Every Collection Realtime:** Attach `onSnapshot` listeners to `patients`, `sessions`, `appointments`, and `finance`.
3. **Selective Realtime Subscriptions via Generic Infrastructure Adapter:** Reserve `onSnapshot` strictly for high-urgency shared queues (reception waiting list, doctor queue, notifications) routed through `realtimeAdapter.ts` and feeding TanStack Query; use standard cached `getDocs` queries for everything else.

### Chosen Approach
We choose **Selective Realtime Subscriptions via Generic Infrastructure Adapter**.

### Why the Chosen Approach Was Selected
1. **Eliminates Race Conditions:** Removing `meta/syncVersion` eliminates custom delta-synchronization race conditions entirely.
2. **Protects Read Budget:** Listening to the entire database would burn through the 50,000 reads/day quota in hours.
3. **Matches Clinical Needs:** Receptionists need instant updates for patients walking through the clinic door; they do NOT need realtime updates for 2-year-old financial reports or archived clinical sheets.
4. **Clean DAL Integration:** Realtime subscriptions follow the strict DAL boundary:
   `UI Component → Feature Hook (useRealtimeWaitingList) → Feature Realtime Service (appointmentsRealtime.ts) → Generic Infrastructure Adapter (realtimeAdapter.ts) → Firestore onSnapshot`.
   Incoming snapshot deltas are validated via Zod schemas and populated directly into the TanStack Query cache (`queryClient.setQueryData`), ensuring consistent state across the entire application without component-level SDK leaks.

### Consequences
- **Positive:** Zero sync bus concurrency bugs, minimal Firestore read consumption, reliable realtime where it actually matters, strict boundary adherence.
- **Negative:** Master patient list requires manual refresh or mutation invalidation to reflect changes made on other devices.

---

## ADR-006: Offline Resilience via Firestore Persistent Cache & TanStack Query

### Context
Physical therapy clinics cannot halt treatments or patient check-ins if the local internet connection drops momentarily. However, healthcare applications cannot make unrealistic "100% offline" claims, especially regarding financial drawer handoffs, user provisioning, or complex concurrency conflicts.

### Alternatives Considered
1. **Online-Only Operation:** Fail immediately if the network disconnects.
2. **Custom IndexedDB Queue Engine:** Build an in-house offline synchronization engine with manual conflict resolution (fraught with race conditions).
3. **Tiered Offline Strategy via Firestore Native Multi-Tab Persistent Cache + TanStack Query:** Leverage Google Cloud Firestore's native `persistentLocalCache` with multi-tab coordination and Service Worker caching, while enforcing explicit online requirements for sensitive operations.

### Chosen Approach
We choose a **Tiered Offline Strategy via Firestore Native Multi-Tab Persistent Cache + TanStack Query**.

### Realistic Offline Tiers
1. **Tier 1 — App Shell & Static Assets (100% Offline):** Service Worker caches application bundles, routes, and styling. The app boots instantly regardless of internet connectivity.
2. **Tier 2 — Cached Data Read-Browsing (High Resilience):** All previously queried patients, appointments, session history, and clinical options are served from Firestore's IndexedDB persistent cache with zero network latency.
3. **Tier 3 — Low-Risk Queued Writes (Eventual Consistency):** Reversible operations (e.g. marking patient arrived in waiting queue, doctor attendance toggle, clinical evaluation draft) are queued locally by Firestore SDK and automatically flushed upon reconnection.
4. **Tier 4 — Network-Confirmed Operations (Online Only):** High-risk financial operations (end-of-day cash drawer custody handoffs, expense approvals) and administrative functions (staff user creation, password updates) explicitly require active network connectivity and are blocked offline with informative UI notifications.

### Why the Chosen Approach Was Selected
1. **Proven Robustness:** Firestore's offline engine handles indexed local storage, transaction queues, and reconnection sync automatically.
2. **Zero Maintenance:** Eliminates the hundreds of lines of fragile custom IndexedDB transaction code found in legacy `db.js`.
3. **Realistic Clinical Safety:** Prevents financial discrepancies, double-spending, and custody disputes by acknowledging that financial handoffs cannot occur in disconnected isolation.

### Consequences
- **Positive:** Seamless offline browsing of cached patient records, automatic background flush upon reconnection, zero data corruption on financial records.
- **Negative:** Requires informative UI badges notifying clinic staff when the application is offline and disabling online-only actions.

---

## ADR-007: Multi-Tenant Architecture: Shared Codebase across Dedicated Firebase Projects

### Context
ASCPT operates as a clinic management system with the potential to serve additional clinic branches or independent clinics. We need an architecture that supports multiple tenants without leaking medical data across clinics.

### Alternatives Considered
1. **Multi-Tenant with Shared Database (`clinicId` field):** All clinics share one Firestore database; security rules filter by `clinicId`.
2. **Separate Codebase Forks:** Forking the repository for each new clinic customer.
3. **Shared Codebase Across Dedicated Firebase Projects:** One shared git repository; each clinic is deployed as an independent Vercel project connected to a dedicated Google Firebase project via environment variables.

### Chosen Approach
We choose **Shared Codebase Across Dedicated Firebase Projects**.

### Why the Chosen Approach Was Selected
1. **Zero Data Leakage Risk:** In healthcare, multi-tenancy in a single database carries high liability. If a developer misses a `where('clinicId', '==', ...)` filter, sensitive medical data leaks. Dedicated Firebase projects provide absolute cloud infrastructure boundaries.
2. **Independent Quota Pools:** Clinic A experiencing high traffic will never consume Clinic B's 50,000 reads/day Firebase quota.
3. **Clean Codebase:** The application code remains completely free of complex multi-tenant query wrappers.

### Consequences
- **Positive:** 100% data isolation, independent scaling, zero risk of cross-tenant data leaks.
- **Negative:** Deploying a new clinic requires provisioning a new Firebase project and configuring Vercel environment variables.

---

## ADR-008: Strict Separation of Clinic Application from Future SaaS Control Plane

### Context
While the long-term vision may include a centralized SaaS subscription platform, the immediate mission is replacing the physical therapy clinic's current production application. We must avoid over-engineering a platform while ensuring the door remains open for future centralized management.

### Alternatives Considered
1. **Build Full SaaS Platform Now:** Implement subscription billing, central clinic directory, and tenant onboarding before building clinic features.
2. **Ignore SaaS Completely:** Hardcode ASCPT-specific assumptions throughout the code.
3. **Architectural Boundary Separation:** Build the Clinic Application cleanly, reading feature flags and clinic branding from a clean configuration schema (`ClinicConfig`), keeping the future SaaS Control Plane out of current scope.

### Chosen Approach
We choose **Architectural Boundary Separation**.

### Why the Chosen Approach Was Selected
1. **Protects Project Scope:** Prevents scope creep. The clinic needs a functioning physical therapy management tool today, not a complex billing microservice.
2. **Future-Proof:** The `useFeatureFlag` and `useClinicConfig` hooks provide the exact contract that a future centralized control plane will inject.

### Consequences
- **Positive:** Zero distraction from clinical core requirements; clean architecture ready for future platform expansion.
- **Negative:** Multi-tenant clinic provisioning remains manual in this phase.

---

## ADR-009: Clean-Slate Greenfield Rewrite over Incremental Legacy Hybrid

### Context
The legacy application has 728 coupled DOM IDs, monolithic God files, and global `window` state. We considered whether to incrementally inject React components into the existing HTML or perform a clean-slate greenfield rewrite.

### Alternatives Considered
1. **Incremental Hybrid Migration:** Embed React roots (`createRoot`) inside legacy `index.html` views one by one.
2. **Micro-Frontends:** Run legacy and new systems in separate iframes.
3. **Clean-Slate Greenfield Rewrite:** Build ASCPT 2.0 on an isolated branch with modern tooling, leaving legacy files completely untouched until cutover.

### Chosen Approach
We choose a **Clean-Slate Greenfield Rewrite on an Isolated Branch**.

### Why the Chosen Approach Was Selected
1. **Eliminates Legacy Contamination:** An incremental hybrid would force React components to deal with the 728 legacy DOM IDs, global `window.app` mutations, and unbundled scripts.
2. **Zero Production Risk:** The existing production system continues operating untouched.
3. **Faster Engineering Velocity:** Greenfield development with Vite, TypeScript, and Tailwind is significantly faster than untangling legacy Vanilla JS dependencies.

### Consequences
- **Positive:** Pure modern codebase, strict type safety, zero legacy technical debt carried forward.
- **Negative:** Requires thorough feature parity verification before cutover.

---

## ADR-010: Staged Cloned Environment Cutover over Shadow Dual-Writing

### Context
We must decide how to verify the new React application against real production clinic data before decommissioning the legacy Vanilla JS application.

### Alternatives Considered
1. **Shadow Production Dual-Writing:** Both applications run in production simultaneously, with the new app secretly writing to live Firestore collections to verify output.
2. **Direct Big-Bang Cutover without Staging:** Switch users to the new app with no pre-validation on real data shapes.
3. **Staged Cloned Environment Cutover:** Clone a production backup into a staging Firebase project, validate ASCPT 2.0 against realistic data workloads, perform read-only production schema checks, and execute a planned cutover on a non-working day (Friday).

### Chosen Approach
We choose a **Staged Cloned Environment Cutover**.

### Why the Chosen Approach Was Selected
1. **Absolute Patient Data Safety:** Dual-writing to live production collections risks data corruption, overwriting active medical evaluation notes, or doubling financial entries.
2. **Safe Schema Verification:** Staging against a cloned backup allows verifying that Zod schemas parse every legacy historical record without crashing on deprecated fields.
3. **Zero Clinic Disruption:** Live clinic operations continue unaffected until the cutover window.

### Consequences
- **Positive:** 100% patient data safety, zero risk of live clinic operational disruption.
- **Negative:** Requires setting up a staging Firebase project and taking a production backup.

---

## ADR-011: Risk-Graded Mutation Strategy: Safe Optimistic Updates vs. Server Confirmation

### Context
In single-page applications, optimistic UI updates give the illusion of zero-latency user interaction. However, applying optimistic updates indiscriminately across financial ledgers and clinical evaluations risks creating phantom balances, missed error handling, and silent divergence between client state and database state. Conversely, requiring blocking server confirmation for every minor UI toggle degrades responsiveness for receptionists and doctors.

### Alternatives Considered
1. **Universal Optimistic Updates (All Actions):** Optimistically mutate TanStack Query cache for all operations (payments, waiting queue, clinical evaluations, drawer handoffs) with rollback on error.
2. **Universal Server-Confirmed Mutations (All Actions):** Block all UI interactions with loaders until Firestore confirms write completion over the network.
3. **Risk-Graded Mutation Strategy:** Partition mutations into two distinct architectural classes based on financial/clinical irreversibility and business criticality:
   - **Flow A (Safe Optimistic Updates):** For low-risk, easily reversible, or local UI state mutations.
   - **Flow B (Server-Confirmed Mutations):** For sensitive clinical evaluations, financial transactions, cycle lifecycle alterations, and destructive actions.

### Chosen Approach
We choose a **Risk-Graded Mutation Strategy**.

### Mutation Categorization Rules
1. **Flow A — Safe Optimistic Mutations (`onMutate` -> Snapshot Context -> Rollback on Error):**
   - Marking a patient as arrived or departed in reception waiting list.
   - Doctor attendance toggling.
   - UI preferences, column visibility, active filter state.
   - *Behavior:* UI updates instantaneously; query cache updated via `queryClient.setQueryData`; rollback executed if write rejects.
2. **Flow B — Server-Confirmed Mutations (Await Network Confirmation):**
   - Financial ledger writes (recording patient payments, discounts, expense vouchers).
   - Cash drawer custody handoffs and shift reconciliation.
   - Treatment cycle status alterations (renewing cycle, cancelling cycle, completing cycle).
   - Clinical evaluation sheets and diagnostic treatment plans.
   - Doctor pricing/commission override rules.
   - Irreversible entity deletions (archiving patient record, voiding transaction).
   - *Behavior:* Mutation function awaits Firestore network resolution; button displays loading/pending state; UI cache is invalidated or updated only after server confirmation; error toast alerts user on failure with zero phantom state.

### Why the Chosen Approach Was Selected
1. **Financial Integrity:** Prevents receptionists from handing over cash or issuing paper receipts based on uncommitted local optimistic state.
2. **Clinical Safety:** Protects physical therapists from believing critical evaluation notes were saved when a network drop or rule rejection prevented persistence.
3. **Optimized User Experience:** Receptionists still get instant snappiness on high-frequency queue interactions without sacrificing audit-grade consistency for money and medical records.

### Consequences
- **Positive:** Guaranteed consistency for high-value clinic records, zero phantom accounting records, snappy reception queues.
- **Negative:** Financial and clinical save buttons display short network spinners while awaiting Firestore resolution.

