# Antigravity Engineering Laws — ASCPT 2.0 Rewrite Rules
**Document Status:** Permanent Non-Negotiable Engineering Law  
**Target Codebase:** ASCPT 2.0 (React 18+ | TypeScript Strict | Vite)  
**Applicability:** All AI Agents (Antigravity, Spark, Claude, etc.) and Human Engineers  

---

## 1. Fundamental Philosophy & Non-Negotiable Mandates

The Alexandria Specialized Center for Physical Therapy (ASCPT) is a live, operating medical facility. Clinical workflows, patient records, and financial ledgers depend on the integrity of this application every single day.

These 11 Engineering Laws are **absolute and non-negotiable**. Any pull request, commit, or code generation that violates any of these laws will be automatically rejected.

---

## Law 1: Absolute Zero Mutation of Legacy Code (Legacy Isolation)

> **Rule:** The existing legacy production files (`index.html`, `/js/*`, `/css/*`, `/api/*`, `/assets/*`, `/tests/*`, `sw.js`, `manifest.json`) MUST NEVER be modified, refactored, renamed, or deleted during the ASCPT 2.0 implementation.

1. **Physical Isolation:** All ASCPT 2.0 code lives strictly inside a clean, isolated directory structure (e.g., `/src`).
2. **Zero "Clean-Up" of Legacy Files:** Even if a legacy file contains redundant code, unused CSS, typos, or dead functions, **DO NOT TOUCH IT**.
3. **No Interleaving:** Do not import legacy Vanilla JS modules (`js/db.js`, `js/app.js`, etc.) into the new React application. ASCPT 2.0 is a clean-slate greenfield architecture.
4. **Cleanup Phase Deferral:** Legacy files will only be removed in a dedicated, explicit deprecation/cutover phase after ASCPT 2.0 has been proven in staging and received explicit written sign-off from clinic ownership.

---

## Law 2: Strict TypeScript & Type Boundaries (Strict Typing)

> **Rule:** The use of `any`, `@ts-ignore`, `@ts-nocheck`, or unvalidated `unknown` is **STRICTLY FORBIDDEN**.

1. **`any` is Permanently Banned:** The keyword `any` is forbidden in all application code, tests, and utility functions.
2. **Validated `unknown` is Permitted at Untrusted Boundaries:** External data (Firestore document snapshots, serverless JSON responses, Web Storage, form inputs) enters the system as `unknown` and MUST be immediately parsed by a Zod schema before use:
   ```typescript
   // ALLOWED & MANDATED PATTERN:
   const raw: unknown = await firestoreAdapter.getDocument('patients', id);
   const patient = PatientSchema.parse(raw); // Typed as Patient

   // FORBIDDEN PATTERN:
   const patient = (await firestoreAdapter.getDocument('patients', id)) as Patient; // BANNED
   const data: any = ...; // BANNED
   ```
3. **Zod as Single Source of Truth:** All domain types are derived from Zod schemas via `z.infer<typeof Schema>`.
4. **Strict Compiler Flags:** `tsconfig.json` must enforce `"strict": true`, `"noImplicitAny": true`, `"strictNullChecks": true`, and `"noUncheckedIndexedAccess": true`.

---

## Law 3: Unidirectional Data Flow & Layer Boundaries

> **Rule:** Direct imports of `firebase/firestore`, `firebase/auth`, or `firebase/storage` inside React UI components or custom hooks outside the Data Access Layer are **STRICTLY PROHIBITED**. Realtime subscriptions must follow this exact same boundary.

Data flow MUST follow this exact unidirectional hierarchy:

### Standard Queries & Mutations:
```text
[UI Component / Screen]
         │ (Calls Hook)
         ▼
[/src/features/[feature]/hooks] (e.g. usePatients)
         │ (Uses TanStack Query)
         ▼
[/src/features/[feature]/api] (e.g. patientsApi.getPatients)
         │ (Calls Typed Infrastructure Adapter)
         ▼
[/src/shared/lib/firebase/firestoreAdapter.ts]
         │ (Executes Modular Firebase SDK Call)
         ▼
[Google Cloud Firestore]
```

### Realtime Subscriptions:
```text
[UI Component / Screen]
         │ (Calls Hook)
         ▼
[/src/features/[feature]/hooks] (e.g. useRealtimeWaitingList)
         │ (Calls Feature Realtime Service)
         ▼
[/src/features/[feature]/api/realtime.ts] (Assembles queries & parses through Zod)
         │ (Calls Generic Infrastructure Realtime Adapter)
         ▼
[/src/shared/lib/firebase/realtimeAdapter.ts] (subscribeToQuery / subscribeToDoc)
         │ (Executes onSnapshot on Firestore SDK)
         ▼
[Google Cloud Firestore onSnapshot]
```

- **Infrastructure vs. Feature Separation:** The Firebase adapters in `/shared/lib/firebase` are restricted strictly to infrastructure concerns (init, client instances, low-level error normalization, generic document helpers, generic `onSnapshot` subscription wrappers). They MUST NOT contain business queries, calculation logic, or feature-specific rules. Business queries belong strictly in `/src/features/[feature]/api/`.

---

## Law 4: Server State vs. Client State Separation & Dual Cache Clarity

> **Rule:** Server data belongs strictly to TanStack Query. Zustand is strictly for transient client UI state. Authentication state belongs to Firebase Auth via `AuthProvider`.

1. **No Server State in Zustand:** Zustand stores MUST NOT hold collections of patients, sessions, appointments, or financial ledgers. Duplicating server state in Zustand creates competing sources of truth and is strictly banned.
2. **Dual Caching Roles:**
   - **Firestore Persistent Cache (IndexedDB):** Infrastructure-level offline persistence managed by the Firebase SDK. React components MUST NOT access it directly.
   - **TanStack Query Cache:** The React-facing server-state layer managing freshness, stale times, request deduplication, optimistic updates, and background refetching.
3. **Zustand Scope:** Permitted uses of Zustand are limited to transient client UI preferences:
   - Sidebar open/collapsed state (`isSidebarOpen`)
   - Active UI theme (`theme: 'light' | 'dark'`)
   - Modal stack management (`activeModalId`)
   - Multi-step workflow wizard indices
4. **Auth State Scope:** Current user authentication status and profile data are managed through Firebase Auth and exposed via a dedicated `AuthContext` / `AuthProvider`, NOT through Zustand.

---

## Law 5: Intentional Read-Budget & Risk-Graded Mutation Principles

> **Rule:** Queries must be intentionally designed to prevent unnecessary Firestore reads, and mutations must be risk-graded rather than blindly optimistic.

1. **No Unbounded Queries:** Every collection query MUST define an explicit `limit()` or be scoped to a single date (`where('date', '==', today)`).
2. **Intentional Caching Policies:** Queries must define explicit, intentional `staleTime` and `gcTime` values matching the data's update velocity:
   - Reference data / catalogs: `staleTime >= 12h`.
   - Master directories (patients): `staleTime >= 30m`.
   - Daily queues: `staleTime >= 5m`.
3. **Selective Realtime Subscriptions:** Realtime `onSnapshot` subscriptions are reserved strictly for high-urgency shared operational queues (reception waiting room, unread notifications). Historical ledgers, patient directories, and monthly financial reports must use standard `getDocs()` queries.
4. **Risk-Graded Mutation Policy (Optimistic vs. Server-Confirmed):**
   - **Safe Optimistic Updates:** Permitted and preferred for safe, reversible, low-risk UI operations (queue status toggles, UI preference updates) where rollback is clean.
   - **Server-Confirmed Mutations Required:** Sensitive clinical and financial operations (financial transactions, cash handoffs, historical clinical record deletion, clinical evaluation sheet saves, approval cycle renewals) **MUST await server confirmation before UI commitment**. Business safety takes priority over perceived latency.
5. **Binary Media in Cloud Storage:** Medical photos, X-rays, and posture scans MUST be uploaded to Firebase Cloud Storage. Storing base64 image strings in Firestore documents is strictly forbidden.

---

## Law 6: Mandatory XSS Defense & Sanitization

> **Rule:** Unsanitized rendering of user or database strings is strictly forbidden.

1. **Avoid `dangerouslySetInnerHTML`:** React's native JSX escaping handles content safely. `dangerouslySetInnerHTML` is prohibited unless rendering sanitized print templates.
2. **Mandatory DOMPurify Sanitization:** If `dangerouslySetInnerHTML` is unavoidable (e.g., user-entered free-text medical findings in print templates), the payload MUST pass through DOMPurify:
   ```typescript
   import DOMPurify from 'dompurify';
   <div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(userContent) }} />
   ```
3. **Spreadsheet Formula Neutralization:** All Excel export functions must sanitize values beginning with `=, +, -, @` using `csvSafe()` to prevent formula injection attacks.

---

## Law 7: Change Isolation & Zero Drive-By Refactoring

> **Rule:** Every feature implementation or bugfix must be strictly contained within its own feature boundary (`/src/features/[feature]/`).

1. **No Drive-By Refactoring:** When working on `appointments`, do NOT touch `finance`, `patients`, or `claims` under the guise of "cleaning up" code.
2. **Explicit Shared Component Promotion:** A component lives inside its feature folder until it is proven to be required by at least two distinct features. Only then may it be promoted to `/src/shared/components/` in an isolated pull request.
3. **Cross-Feature Imports Banned:** `/src/features/finance` must NEVER import directly from `/src/features/appointments/components`. Cross-feature composition occurs solely at the `/src/pages/` level.

---

## Law 8: Multi-Tenant SaaS & Provider-Agnostic Decoupling

> **Rule:** Hardcoding clinic credentials, tenant IDs, or clinic-specific branding inside application code is strictly forbidden.

1. **Environment Variable Injection:** All Firebase configuration parameters must be read from environment variables (`import.meta.env`) and validated using Zod at startup (`/shared/lib/firebase/config.ts`).
2. **Shared Codebase Across Tenants:** One codebase must support multiple clinics by deploying independent Vercel projects pointing to distinct Firebase projects.
3. **Feature Entitlements Verification:** Modular clinic features (e.g., Insurance Claims, Attendance Cards) must be guarded via the `useFeatureFlag` hook.
4. **Tenant Isolation Model:** ASCPT uses isolated Firebase projects per clinic. One clinic maps to one Firebase project and one application deployment. The Firebase project is the primary tenant isolation and security boundary. `clinicId`, when present, is business/platform metadata only and is not required for Firestore tenant isolation or Patient queries. Historical documents without `clinicId` are valid and must remain supported.

---

## Law 9: Mobile-First Ergonomics & Accessible Design System

> **Rule:** ASCPT 2.0 must deliver a native app feel on mobile devices while maintaining crisp information density on desktop reception workstations.

1. **Zero Native Date Pickers:** Native `<input type="date">` is strictly banned. All date interactions must use the custom Arabic DatePicker primitive with Friday closure exclusion.
2. **Zero `!important` Policy:** CSS must rely strictly on natural Cascade specificity and Tailwind utility layers. Zero `!important` declarations are permitted in component styles.
3. **Touch Targets & Ergonomics:** Interactive buttons on mobile must provide a minimum touch target of 44x44px.
4. **List Virtualization:** Large data tables and session lists (>100 items) must implement `@tanstack/react-virtual` to ensure 60 FPS mobile scrolling.

---

## Law 10: Non-Negotiable Medical Business Rules Parity

> **Rule:** The following 5 clinical business rules have legal, medical, and financial ramifications for the clinic and MUST remain mathematically identical to the verified legacy behavior:

1. **Doctor Dues Formula:**
   - Examination: `examinationRate` flat fee.
   - Session: `programRate(seniorityLevel) * (bodyPartsCount || 1)`.
   - Special Session: `specialSessionRate * (bodyPartsCount || 1)`.
2. **Friday Closure Rule:** Friday is permanently excluded from all appointment booking, matrix slots, and waiting lists.
3. **Shift Key Mapping:** Saturday/Monday/Wednesday (`sat_mon_wed`), Sunday/Tuesday/Thursday (`sun_tue_thu`), Full-time (`all`).
4. **Patient Last Session Auto-Restore:** Automatically pre-fills therapy settings from the latest session, strictly skipping examinations.
5. **Approval Cycle Sanitation & Rollback:** Deleting historical sessions must automatically trigger `sanitizePatientCycles()` to roll back or prune unearned insurance renewal cycles.

---

## Law 11: Production Safety & Staged Cutover Guardrail

> **Rule:** The rewrite application MUST NEVER dual-write to, shadow-write to, or mutate live production database collections during development.

1. **Isolated Development:** All development and automated testing must run against local mocks, the Firebase Local Emulator Suite, or a dedicated staging Firebase project cloned from an anonymized backup.
2. **Read-Only Verification:** Compatibility testing against production data must be strictly read-only.
3. **Controlled Cutover Window:** Live clinic operations will transition to ASCPT 2.0 only during a planned cutover window on a non-working day (Friday) after full verification.
