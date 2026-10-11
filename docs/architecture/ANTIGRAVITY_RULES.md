# Antigravity Engineering Laws — ASCPT 2.0 Rewrite Rules
**Document Status:** Permanent Non-Negotiable Engineering Law  
**Target Codebase:** ASCPT 2.0 (React 18+ | TypeScript Strict | Vite)  
**Applicability:** All AI Agents (Antigravity, Spark, Claude, etc.) and Human Engineers  

---

## 1. Fundamental Philosophy & Non-Negotiable Mandates

The Alexandria Specialized Center for Physical Therapy (ASCPT) is a live, operating medical facility. Clinical workflows, patient histories, and financial ledgers depend on the integrity of this application every day.

These 10 Engineering Laws are **absolute and non-negotiable**. Any pull request, commit, or code generation that violates any of these laws will be automatically rejected.

---

## Law 1: Absolute Zero Mutation of Legacy Code (No Legacy Mutation)

> **Rule:** The existing legacy production files (`index.html`, `/js/*`, `/css/*`, `/api/*`, `/assets/*`, `/tests/*`, `sw.js`, `manifest.json`) MUST NEVER be modified, refactored, renamed, or deleted during the ASCPT 2.0 implementation.

1. **Physical Isolation:** All ASCPT 2.0 code lives strictly inside a new, isolated directory structure (e.g., `/src`).
2. **Zero "Clean-Up" of Legacy Files:** Even if a legacy file contains redundant code, unused classes, typos, or dead functions, **DO NOT TOUCH IT**.
3. **No Interleaving:** Do not import legacy Vanilla JS modules (`js/db.js`, `js/app.js`, etc.) into the new React application. ASCPT 2.0 is a clean-slate greenfield architecture.
4. **Cleanup Phase Deferral:** Legacy files will only be removed in a dedicated, explicit deprecation/cutover phase after ASCPT 2.0 has completed shadow verification in production and received explicit written sign-off from clinic ownership.

---

## Law 2: Strict TypeScript & Zero Runtime `any` (Strict Typing)

> **Rule:** The use of `any`, `unknown` as an unvalidated escape hatch, `@ts-ignore`, `@ts-nocheck`, or non-null assertions (`!`) without an immediate invariant check is **STRICTLY FORBIDDEN**.

1. **Zod as Single Source of Truth:**  
   Every single Firestore collection document, subcollection, serverless request payload, and form input MUST have a formal Zod schema defined in `/features/[feature]/schemas/` or `/shared/schemas/`.
2. **Derived Types:**  
   TypeScript types must be derived directly from Zod schemas:
   ```typescript
   // Correct Pattern:
   export const PatientSchema = z.object({ ... });
   export type Patient = z.infer<typeof PatientSchema>;

   // FORBIDDEN Pattern:
   export type Patient = any; // STRICTLY BANNED
   ```
3. **Exhaustiveness Checking:**  
   All switch statements on role, contract type, or appointment status must implement TypeScript exhaustiveness checking (using `never`).
4. **Strict Compiler Flags:**  
   `tsconfig.json` must enforce:
   - `"strict": true`
   - `"noImplicitAny": true`
   - `"strictNullChecks": true`
   - `"noUncheckedIndexedAccess": true`
   - `"exactOptionalPropertyTypes": true`

---

## Law 3: Unidirectional Data Flow & Layer Boundary Law

> **Rule:** Direct imports of `firebase/firestore`, `firebase/auth`, or `firebase/storage` inside React UI components or custom hooks outside the Data Access Layer are **STRICTLY PROHIBITED**.

Data flow MUST follow this exact unidirectional hierarchy:

```text
[UI Component / Screen]
         │ (Calls Hook)
         ▼
[/features/[feature]/hooks] (e.g., usePatients)
         │ (Wraps TanStack Query)
         ▼
[TanStack Query (Cache / Dedup / Retry / Stale Policy)]
         │ (Executes API Function)
         ▼
[/features/[feature]/api] (e.g., patientsApi.getPatients)
         │ (Calls Generic Typed Adapter)
         ▼
[/shared/lib/firebase/firestoreAdapter.ts]
         │ (Executes Modular Firebase SDK Call)
         ▼
[Google Cloud Firestore]
```

- **Violation Check:** If `import { collection, doc, getDoc } from 'firebase/firestore'` is detected in any file under `/src/features/*/components`, `/src/pages`, or `/src/shared/components`, the code must be rejected.
- **Zod Validation at the Boundary:** The API service layer must validate incoming Firestore data via `Schema.parse(rawDoc)` before passing it to TanStack Query.

---

## Law 4: Read-Budget Protection & Mandatory Caching

> **Rule:** Every query must declare an explicit caching policy designed to protect the Firebase Spark 50,000 reads/day ceiling. Unbounded Firestore queries are forbidden.

1. **No Unbounded Queries:** Every `getDocs()` query must have an explicit `limit()` or be constrained by equality filters (`where('date', '==', today)`).
2. **Mandatory TanStack Query Stale Policy:**
   - Static / Reference Data (Clinical Programs, Options, Settings): `staleTime` >= 12 Hours.
   - Master Directories (Patients List): `staleTime` >= 30 Minutes.
   - Daily Queue Data (Today's Sessions): `staleTime` >= 5 Minutes.
3. **Optimistic UI Updates:** Mutations (e.g., adding an appointment, updating attendance) must update the local TanStack Query cache optimistically. Do not perform full collection refetches after a single document write.
4. **Binary Media in Cloud Storage:** Medical photos, X-rays, and posture scans must be stored in Firebase Cloud Storage. Storing base64 image strings in Firestore documents is permanently banned.

---

## Law 5: Mandatory XSS Defense & Sanitization

> **Rule:** Unsanitized rendering of user or database strings is strictly forbidden.

1. **Avoid `dangerouslySetInnerHTML`:** React's native JSX escaping handles 99.9% of content safely. `dangerouslySetInnerHTML` is prohibited unless rendering sanitized print templates.
2. **Mandatory DOMPurify Sanitization:** If `dangerouslySetInnerHTML` is unavoidable (e.g., custom clinical statement free-text body), the payload MUST pass through DOMPurify:
   ```typescript
   import DOMPurify from 'dompurify';
   <div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(userContent) }} />
   ```
3. **Safe Spreadsheet Formula Neutralization:** All Excel export functions must sanitize values beginning with `=, +, -, @` using `csvSafe()` to prevent spreadsheet formula injection.

---

## 6: Change Isolation & Zero Drive-By Refactoring

> **Rule:** Every feature implementation or bugfix must be strictly contained within its own feature boundary (`/src/features/[feature]/`).

1. **No Drive-By Refactoring:** When working on the `appointments` feature, do NOT touch `finance`, `patients`, or `claims` under the guise of "improving" or "tidying up" code.
2. **Explicit Shared Component Promotion:** A component or utility lives inside its feature folder until it is proven to be required by at least two distinct features. Only then may it be promoted to `/src/shared/` in a dedicated, isolated pull request.
3. **Cross-Feature Imports Banned:** `/src/features/finance` must NEVER import directly from `/src/features/appointments/components`. Cross-feature collaboration occurs solely through `/src/shared/` or by composing features together at the `/src/pages/` level.

---

## 7: Multi-Tenant & Environment Variable Decoupling

> **Rule:** Hardcoding Firebase credentials, API URLs, or tenant identifiers is strictly forbidden.

1. **Environment Variable Injection:** All Firebase configuration parameters must be read from `import.meta.env` and validated using Zod at application startup (`/shared/lib/firebase/config.ts`).
2. **Zero Codebase Forking:** One single codebase must support multiple clinics (Multi-tenant SaaS pattern) by deploying separate Vercel projects pointing to distinct Firebase projects.
3. **Feature Entitlements Verification:** Features that can be toggled per clinic (e.g., Insurance Claims, Attendance Cards) must be guarded via the `useFeatureFlag` hook.

---

## 8: Mobile-First Ergonomics & Accessible Design System

> **Rule:** ASCPT 2.0 must deliver a native app feel on mobile devices while maintaining crisp information density on desktop reception workstations.

1. **Zero Native Date Pickers:** Native `<input type="date">` is strictly banned. All date interactions must use the custom Arabic DatePicker primitive with Friday closure exclusion.
2. **Zero `!important` Policy:** CSS must rely strictly on natural Cascade specificity and Tailwind utility layers. Zero `!important` declarations are permitted in component styles.
3. **Touch Targets & Haptics:** Interactive buttons on mobile must provide a minimum touch target of 44x44px and subtle haptic feedback for primary check-in actions.
4. **List Virtualization:** Patient tables and daily session queues must implement `@tanstack/react-virtual` to ensure 60 FPS scrolling on mobile devices.

---

## 9: Non-Negotiable Medical Business Rules Parity

> **Rule:** The following 5 clinical business rules have legal and financial ramifications for the clinic and MUST remain mathematically identical to the verified legacy behavior:

1. **Doctor Dues Formula:**
   - Examination: `examinationRate` flat fee.
   - Session: `programRate(seniorityLevel) * (bodyPartsCount || 1)`.
   - Special Session: `specialSessionRate * (bodyPartsCount || 1)`.
2. **Friday Closure Rule:** Friday is permanently excluded from all appointment booking, matrix slots, and waiting lists.
3. **Shift Key Mapping:** Saturday/Monday/Wednesday (`sat_mon_wed`), Sunday/Tuesday/Thursday (`sun_tue_thu`), Full-time (`all`).
4. **Patient Last Session Auto-Restore:** Automatically pre-fills therapy settings from the latest session, strictly skipping examinations.
5. **Approval Cycle Sanitation & Rollback:** Deleting historical sessions must automatically trigger `sanitizePatientCycles()` to roll back or prune unearned insurance renewal cycles.

---

## 10: Git Workflow, Small Batches & Silent Testing

> **Rule:** In accordance with `AGENTS.md`, AI agents must adhere to strict operational constraints.

1. **No Direct Commits to `main`:** All work must proceed on a dedicated, descriptive branch (`git push -u origin <branch-name>`).
2. **Low-Bandwidth Inspection:** Use `git status -s` and `git diff --stat`. Never dump full diffs or entire repository trees.
3. **Silent & Summarized Tests:** Run test commands quietly (`npm test 2>&1 | tail -n 5`) to conserve context tokens.
4. **Subagents Forbidden:** All execution must be single-threaded. Subagents are strictly forbidden.
5. **No Guesswork:** If a requirement is ambiguous or unspecified, stop and ask the human owner (Mostafa).
