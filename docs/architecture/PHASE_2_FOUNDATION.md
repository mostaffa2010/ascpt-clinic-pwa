# ASCPT 2.0 — Phase 2: React Foundation & Project Skeleton

**Document Version:** 1.0.0 | **Phase:** Phase 2 (Foundation & Skeleton)  
**Target Codebase:** ASCPT 2.0 (React 18+ | TypeScript Strict | Vite)  
**Status:** Implemented & Validated  
**Branch:** `audit/rewrite-architecture-analysis`  

---

## 1. Project Structure

The ASCPT 2.0 technical foundation has been established under `/src` using a clean Feature-Sliced Design (FSD) architecture while keeping the legacy Vanilla JS production application 100% untouched:

```text
/workspaces/ascpt-clinic-pwa/
├── app.html                          # Vite entry HTML for ASCPT 2.0 (legacy index.html untouched)
├── vite.config.ts                    # Vite config (React, PWA, path aliases, static preview hooks)
├── vitest.config.ts                  # Vitest configuration for unit & integration smoke testing
├── playwright.config.ts              # Playwright configuration for E2E testing
├── tailwind.config.js                # Tailwind CSS configuration with Arabic typography stack
├── postcss.config.js                 # PostCSS setup (Tailwind + Autoprefixer)
├── tsconfig.json                     # Strict TypeScript compiler options (@/* path alias)
├── tsconfig.node.json                # Build tooling TypeScript configuration
├── .env.example                      # Environment template (variable names only)
├── .github/workflows/ci.yml          # GitHub Actions CI workflow (lint, typecheck, test, build)
│
├── src/
│   ├── app/
│   │   ├── App.tsx                   # Root application component
│   │   ├── router.tsx                # React Router v6 route tree definitions
│   │   ├── layouts/
│   │   │   └── AppLayout.tsx         # Minimal structural application shell (header, nav, outlet)
│   │   └── providers/
│   │       ├── AppProviders.tsx      # Provider hierarchy composition
│   │       ├── AuthProvider.tsx      # Normalized application authentication context
│   │       └── QueryProvider.tsx     # TanStack Query v5 configured client
│   │
│   ├── pages/
│   │   ├── LoginPage.tsx             # Minimal structural login page (RHF + Zod)
│   │   └── NotFoundPage.tsx          # Minimal structural 404 page
│   │
│   ├── features/
│   │   └── .gitkeep                  # Feature slices container (patients, appointments, finance, etc.)
│   │
│   ├── shared/
│   │   ├── components/ (.gitkeep)    # Reusable primitive UI components
│   │   ├── hooks/ (.gitkeep)         # Shared custom utility hooks
│   │   ├── schemas/ (.gitkeep)       # Cross-cutting Zod validation schemas
│   │   ├── types/
│   │   │   ├── auth.ts               # User and AuthContext types
│   │   │   └── index.ts              # Type re-exports
│   │   ├── utils/ (.gitkeep)         # Shared pure helper functions
│   │   ├── stores/
│   │   │   └── uiStore.ts            # Zustand client-only transient UI store (sidebar, modal toggles)
│   │   └── lib/
│   │       ├── queryKeys.ts          # Centralized TanStack Query key factory
│   │       ├── errors/
│   │       │   ├── AppError.ts       # Normalized AppError class & error category classifier
│   │       │   └── index.ts
│   │       └── firebase/
│   │           ├── config.ts         # Zod-validated Firebase client environment variables
│   │           ├── client.ts         # Firebase Modular SDK initialization & multi-tab cache
│   │           ├── firestoreAdapter.ts # Generic CRUD primitives (zero business logic)
│   │           ├── realtimeAdapter.ts  # Generic onSnapshot stream adapter (zero business logic)
│   │           └── authAdapter.ts      # Generic Auth primitives (isolating React providers from SDK)
│   │
│   ├── styles/
│   │   └── index.css                 # Base Tailwind stylesheet with accessible focus rings
│   │
│   ├── test/
│   │   └── setup.ts                  # Vitest setup with jest-dom matchers
│   │
│   ├── __tests__/
│   │   ├── App.test.tsx              # Root component mount smoke test
│   │   └── router.test.tsx           # Router navigation smoke test (/, /login, 404)
│   │
│   ├── vite-env.d.ts                 # Vite client & PWA typings
│   └── main.tsx                      # Strict mode React entry point mounting to #root
│
└── e2e/
    └── smoke.spec.ts                 # Minimal Playwright E2E smoke tests
```

---

## 2. Provider Hierarchy

The application enforces a single, unidirectional provider tree:

```text
main.tsx
    ↓
<AppProviders>
    ├── <QueryProvider>         # TanStack Query v5 cache & query client
    │       ↓
    └── <AuthProvider>          # Normalized authentication & session state
            ↓
          <Router>              # React Router v6 (BrowserRouter / MemoryRouter)
              ↓
            <AppLayout>         # Structural shell
                ↓
              <Outlet />        # Rendered route page
```

- **QueryProvider:** Sets conservative defaults (`staleTime: 5m`, `gcTime: 30m`, `refetchOnWindowFocus: false`, selective retry policy) to safeguard the Firebase Spark quota (~10,000 reads/day operational budget).
- **AuthProvider:** Implements the application contract (`user`, `role`, `isAuthenticated`, `isLoading`, `logout`, `loginWithEmail`). Uses `authAdapter.ts` to communicate with Firebase Auth. Supports local/development mode when Firebase credentials are not yet configured.

---

## 3. Routing Foundation

Configured using React Router v6+ in `src/app/router.tsx`:
- `/`: Protected/shell placeholder route demonstrating that `AppLayout` and index content render properly.
- `/login`: Minimal structural login view demonstrating React Hook Form + Zod form validation.
- `/*`: Wildcard route rendering `NotFoundPage` with return navigation.
- The route tree is exported as both `routes` (for isolated `createMemoryRouter` unit tests) and `router` (`createBrowserRouter` for production runtime).

---

## 4. Firebase Infrastructure (Data Access Layer)

Adheres strictly to the architectural boundaries defined in `TARGET_ARCHITECTURE.md` and `DATA_ARCHITECTURE.md`:

1. **`config.ts`:** Validates `VITE_FIREBASE_*` environment variables using Zod schemas (`firebaseEnvSchema`). If credentials are not supplied (e.g., in CI or unit tests), it safely flags `isConfigured: false` without throwing unhandled exceptions.
2. **`client.ts`:** Initializes the Firebase Modular SDK (v9+). In browser environments, configures Firestore with `persistentLocalCache` and `persistentMultipleTabManager`.
3. **`firestoreAdapter.ts`:** Provides generic infrastructure CRUD primitives (`getDocument`, `queryDocuments`, `createDocument`, `updateDocument`, `deleteDocument`). Contains **zero** domain logic, zero patient/appointment references, and zero hardcoded collection names.
4. **`realtimeAdapter.ts`:** Provides generic infrastructure subscriptions (`subscribeToQuery`, `subscribeToDocument`) wrapping Firestore `onSnapshot`. Automatically normalizes callback errors to `AppError`.
5. **`authAdapter.ts`:** Encapsulates raw `firebase/auth` calls (`subscribeToAuthState`, `signOutUser`, `signInWithEmailCredentials`), preventing React components or providers from importing Firebase primitives directly.

---

## 5. Error Architecture

Implemented in `src/shared/lib/errors/AppError.ts`:
- **`AppError` Class:** Extends `Error` and attaches standardized fields:
  - `category`: `'network' | 'permission' | 'validation' | 'not-found' | 'conflict' | 'unknown'`
  - `code`: Machine-readable error code.
  - `originalError`: Captured underlying error for debugging.
- **`normalizeError()` Helper:** Automatically intercepts Firebase SDK error codes (e.g. `'permission-denied'`, `'not-found'`, `'unavailable'`, `'auth/wrong-password'`) and translates them into Arabic user-friendly messages and normalized categories. Raw SDK errors are never leaked directly to UI components.

---

## 6. Testing Architecture

- **Unit & Component Testing:** Powered by **Vitest** + **React Testing Library** (`vitest.config.ts`):
  - Configured with `jsdom` and `@testing-library/jest-dom`.
  - Target pattern: `src/**/*.{test,spec}.{ts,tsx}`, strictly isolated from legacy `/tests/*.js`.
  - Smoke tests verify:
    - Root `App` mounts and renders header and index content (`src/__tests__/App.test.tsx`).
    - Route matching for `/`, `/login`, and `/*` (`src/__tests__/router.test.tsx`).
- **End-to-End Testing:** Configured via **Playwright** (`playwright.config.ts`, `e2e/smoke.spec.ts`).
- **Legacy Regression Safety:** Legacy tests remain intact and are executable via `npm run test:legacy`.

---

## 7. Environment Configuration

- `.env.example`: Provides a template with variable names only:
  - `VITE_FIREBASE_API_KEY`
  - `VITE_FIREBASE_AUTH_DOMAIN`
  - `VITE_FIREBASE_PROJECT_ID`
  - `VITE_FIREBASE_STORAGE_BUCKET`
  - `VITE_FIREBASE_MESSAGING_SENDER_ID`
  - `VITE_FIREBASE_APP_ID`
  - `VITE_FIREBASE_VAPID_KEY`
- Never contains production secrets or live credentials.

---

## 8. CI Validation

Created GitHub Actions workflow `.github/workflows/ci.yml`:
- Triggers on all pushes and pull requests.
- Validates the complete pipeline:
  1. `npm ci`
  2. `npm run lint` (ESLint on TypeScript sources)
  3. `npm run typecheck` (`tsc --noEmit`)
  4. `npm run test` (Vitest unit tests)
  5. `npm run build` (Vite production bundle)

---

## 9. PWA Foundation

- Integrated `vite-plugin-pwa` in `vite.config.ts`.
- Configured with Arabic RTL manifest (`display: standalone`, `theme_color: #2563eb`).
- Workbox precaching is strictly constrained to static application assets (`**/*.{js,css,html,ico,png,svg,woff2}`).
- **Zero manual caching of Firebase/Firestore requests:** Firestore's IndexedDB persistent cache is decoupled from the Service Worker asset cache.

---

## 10. What is Intentionally NOT Implemented Yet

1. **Clinic Features:** Patient directory, appointment calendar, doctor queue, clinical evaluation sheets, financial ledgers, and insurance claims are intentionally absent.
2. **Design Tokens & Complex UI:** Legacy CSS was not migrated; custom Tailwind design tokens will be introduced in feature phases.
3. **Production Firebase Connection:** The application runs with placeholder configuration and does not connect to the live production Firestore database.
4. **Zustand Business State:** Zustand contains only a transient `isSidebarOpen` toggle; no server entities exist in Zustand.
5. **Role Management & RBAC Screens:** Staff provisioning and role administration screens are deferred to Phase 3.

---

## 11. How Phase 3 Should Build Features on Top of This Foundation

When initiating feature development in Phase 3 (e.g. `features/patients`, `features/appointments`):

1. **Feature Directory Structure:**
   ```text
   src/features/[feature-name]/
   ├── api/
   │   ├── [feature]Api.ts          # Feature queries calling firestoreAdapter
   │   └── [feature]Realtime.ts     # Feature realtime streams calling realtimeAdapter
   ├── components/                  # Feature-specific UI components
   ├── hooks/                       # Feature query/mutation hooks using TanStack Query
   ├── schemas/                     # Feature Zod schemas (single source of truth)
   └── types/                       # Inferred TypeScript types from Zod schemas
   ```
2. **Data Access Rule:** UI components must call feature hooks (`usePatientDetails`, `useRecordPayment`). Hooks call feature API services. Feature API services call generic adapters (`firestoreAdapter.ts`, `realtimeAdapter.ts`). Direct Firebase imports in UI or hooks remain strictly forbidden.
3. **Mutation Policy:** Implement safe optimistic updates (`Flow A`) for low-risk queue toggles; enforce server confirmation (`Flow B`) for financial transactions and clinical sheets.
