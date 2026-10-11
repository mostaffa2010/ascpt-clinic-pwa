# ASCPT 2.0 — Data Architecture & State Synchronization Specification
**Version:** 2.0.0 | **Phase:** Phase 1.5 — Data Layer Specification  
**Target Codebase:** ASCPT 2.0 (React 18+ | TypeScript Strict | TanStack Query v5 | Firestore SDK v12+)  
**Document Status:** Implementation-Ready Engineering Specification  

---

## 1. Executive Data Architecture Overview

In ASCPT 2.0, data architecture is governed by a strict hierarchy designed to provide offline resilience, predictable state synchronization, instant user feedback, and strict read-budget protection:

```text
[Persistence / Backend]          -> Google Cloud Firestore + Cloud Storage (Multi-Tab IndexedDB Cache)
         ▲
         │ (Typed CRUD via /shared/lib/firebase)
[Server-State Orchestrator]      -> TanStack Query v5 (Hierarchical Query Keys, Stale-Time Caching)
         ▲
         │ (Custom Feature Hooks via /features/*/hooks)
[Presentation Layer]             -> React Components & Pages (Virtual DOM, React Hook Form)
```

- **Persistence Layer:** Cloud Firestore is the authoritative source of truth.
- **Server-State Cache:** TanStack Query v5 orchestrates all network fetches, cache deduplication, background revalidations, and optimistic mutations.
- **Client UI State:** Zustand handles transient UI state (e.g., active modal, sidebar toggle, theme). Zustand **never** holds server records.
- **Boundary Validation:** Zod validates 100% of incoming and outgoing data at untrusted network boundaries.

---

## 2. Section A: Firebase Architecture & Infrastructure

### 2.1 Initialization & Environment Configuration
Firebase initialization is completely isolated inside `/src/shared/lib/firebase/client.ts`. It reads from environment variables injected by Vercel per tenant deployment:

```typescript
// /src/shared/lib/firebase/config.ts
import { z } from 'zod';

export const FirebaseEnvSchema = z.object({
  VITE_FIREBASE_API_KEY: z.string().min(1, 'Missing Firebase API Key'),
  VITE_FIREBASE_AUTH_DOMAIN: z.string().min(1, 'Missing Auth Domain'),
  VITE_FIREBASE_PROJECT_ID: z.string().min(1, 'Missing Project ID'),
  VITE_FIREBASE_STORAGE_BUCKET: z.string().min(1, 'Missing Storage Bucket'),
  VITE_FIREBASE_MESSAGING_SENDER_ID: z.string().min(1, 'Missing Sender ID'),
  VITE_FIREBASE_APP_ID: z.string().min(1, 'Missing App ID'),
  VITE_FIREBASE_VAPID_KEY: z.string().optional()
});

export type FirebaseConfig = z.infer<typeof FirebaseEnvSchema>;

export function loadFirebaseConfig(): FirebaseConfig {
  const parsed = FirebaseEnvSchema.safeParse(import.meta.env);
  if (!parsed.success) {
    console.error('Invalid Firebase Environment Configuration:', parsed.error.format());
    throw new Error('FATAL: Misconfigured Firebase Environment.');
  }
  return parsed.data;
}
```

### 2.2 Client Instances & Offline Multi-Tab Persistence
```typescript
// /src/shared/lib/firebase/client.ts
import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  getFirestore
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import { loadFirebaseConfig } from './config';

const config = loadFirebaseConfig();

export const firebaseApp = getApps().length > 0 ? getApp() : initializeApp(config);
export const firebaseAuth = getAuth(firebaseApp);

export const firestore = (() => {
  try {
    return initializeFirestore(firebaseApp, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager()
      })
    });
  } catch (_) {
    // Fallback if already initialized (e.g. during HMR)
    return getFirestore(firebaseApp);
  }
})();

export const firebaseStorage = getStorage(firebaseApp);
```

### 2.3 Provider Abstraction
Components never access `firebaseAuth` or `firestore` directly. Infrastructure services are accessed exclusively through:
1. `AuthProvider` (`/src/app/providers/AuthProvider.tsx`): Exposes `user`, `role`, `isAuthenticated`, `isLoading`, and `logout()`.
2. `firestoreAdapter` (`/src/shared/lib/firebase/firestoreAdapter.ts`): Exposes generic typed document and query helpers.

---

## 3. Section B: Firestore Access Strategy

### 3.1 Document vs. Collection Read Rules
1. **Single Document Reads (`getDoc`):**  
   Used when viewing an individual patient sheet (`patients/{id}`), clinic branding settings (`clinic_settings/branding`), or an audit log entry.
2. **Collection Queries (`getDocs`):**  
   MUST ALWAYS be bounded by query constraints:
   - **Date-scoped collections (Sessions, Expenses):** MUST query with `where('date', '==', targetDate)` or a bounded date range (`where('date', '>=', startDate)`, `where('date', '<=', endDate)`).
   - **Entity collections (Patients, Audit Logs):** MUST query with `limit(N)` and cursor-based pagination (`startAfter(lastDoc)`).
   - **Unbounded queries (`getDocs(collection(db, 'sessions'))`) are strictly forbidden.**

### 3.2 Index Strategy
To support bounded queries without client-side sorting overhead, the following composite indexes must be defined in `firestore.indexes.json`:
- `sessions`: `(doctorUid ASC, date DESC)` — for doctor-specific daily and monthly queues.
- `sessions`: `(date ASC, time ASC)` — for daily clinic reception queue.
- `expenses`: `(date DESC, createdAt DESC)` — for daily cash balancing and monthly ledgers.
- `appointments`: `(doctorUid ASC, daysOfWeek ARRAY_CONTAINS)` — for doctor recurring schedule matrix.
- `audit_logs`: `(timestampRaw DESC)` — for paginated admin audit timeline.

---

## 4. Section C: Query Architecture & Key Factory

To eliminate query key collisions, enforce type safety, and enable granular cache invalidation, all TanStack Query keys are managed via a centralized **Query Key Factory**:

```typescript
// /src/shared/lib/queryKeys.ts
export const queryKeys = {
  // Clinic Configuration & Entitlements
  clinicConfig: ['clinicConfig'] as const,
  clinicalPrograms: ['clinicalPrograms'] as const,
  clinicalOptions: (category?: string) => 
    category ? (['clinicalOptions', category] as const) : (['clinicalOptions'] as const),
  insuranceCompanies: ['insuranceCompanies'] as const,

  // Users & Staff
  users: {
    all: ['users'] as const,
    list: () => ['users', 'list'] as const,
    detail: (uid: string) => ['users', 'detail', uid] as const,
    doctors: () => ['users', 'doctors'] as const,
  },

  // Patients Master Directory
  patients: {
    all: ['patients'] as const,
    list: (filters?: { search?: string; contractType?: string; page?: number }) => 
      ['patients', 'list', filters ?? {}] as const,
    detail: (id: string) => ['patients', 'detail', id] as const,
    images: (patientId: string) => ['patients', 'detail', patientId, 'images'] as const,
    cycles: (patientId: string) => ['patients', 'detail', patientId, 'cycles'] as const,
  },

  // Appointments (Weekly Schedule Matrix)
  appointments: {
    all: ['appointments'] as const,
    matrix: () => ['appointments', 'matrix'] as const,
    waitingList: (dateStr: string) => ['appointments', 'waitingList', dateStr] as const,
    doctorSchedule: (doctorUid: string) => ['appointments', 'doctorSchedule', doctorUid] as const,
    overrides: (dateStr: string) => ['appointments', 'overrides', dateStr] as const,
  },

  // Daily Sessions & Attendance
  sessions: {
    all: ['sessions'] as const,
    today: (dateStr: string) => ['sessions', 'today', dateStr] as const,
    byDoctor: (doctorUid: string, monthStr: string) => 
      ['sessions', 'byDoctor', doctorUid, monthStr] as const,
    byPatient: (patientId: string) => ['sessions', 'byPatient', patientId] as const,
    homeVisits: () => ['sessions', 'homeVisits'] as const,
  },

  // Financial Ledgers
  finance: {
    dailyReport: (dateStr: string) => ['finance', 'dailyReport', dateStr] as const,
    monthlyReport: (monthStr: string) => ['finance', 'monthlyReport', monthStr] as const,
    expenses: (dateStr: string) => ['finance', 'expenses', dateStr] as const,
    cashHandoff: (dateStr: string) => ['finance', 'cashHandoff', dateStr] as const,
  },

  // Insurance Claims
  claims: {
    all: ['claims'] as const,
    list: (companyName?: string) => ['claims', 'list', { companyName }] as const,
    detail: (id: string) => ['claims', 'detail', id] as const,
  },

  // Notifications
  notifications: {
    unreadCount: (uid: string) => ['notifications', 'unreadCount', uid] as const,
    list: (uid: string) => ['notifications', 'list', uid] as const,
  },

  // Audit Logs
  audit: {
    timeline: (filters?: { date?: string; actionType?: string }) => 
      ['audit', 'timeline', filters ?? {}] as const,
  }
} as const;
```

### 4.1 Granular Invalidation Examples
```typescript
// 1. When a patient demographic is saved:
queryClient.invalidateQueries({ queryKey: queryKeys.patients.detail(patientId) });
queryClient.invalidateQueries({ queryKey: queryKeys.patients.list() });

// 2. When a daily session is completed:
queryClient.invalidateQueries({ queryKey: queryKeys.sessions.today(todayStr) });
queryClient.invalidateQueries({ queryKey: queryKeys.finance.dailyReport(todayStr) });
// Notice: We DO NOT invalidate queryKeys.patients.all! Patient directory remains cached!
```

---

## 5. Section D: Caching Strategy & Stale Times

Every query is assigned an intentional caching policy based on its real-world update velocity:

| Data Domain | TanStack Query `staleTime` | TanStack Query `gcTime` | Rationale & Cache Invalidation Trigger |
| :--- | :--- | :--- | :--- |
| **Clinic Config & Branding** | `24 Hours` | `48 Hours` | Static clinic information. Invalidated only when Admin saves clinic profile. |
| **Clinical Programs & Rates**| `12 Hours` | `24 Hours` | Fee structures change infrequently. Invalidated on Admin rate updates. |
| **Clinical Taxonomy Options** | `12 Hours` | `24 Hours` | Complaints, precautions, and treatments. Cached in memory. |
| **Doctors / Staff Roster** | `6 Hours` | `12 Hours` | Staff list is stable throughout the working day. |
| **Weekly Schedule Matrix** | `6 Hours` | `12 Hours` | Recurring schedule template. Invalidated on booking or slot updates. |
| **Patient Directory (List)** | `30 Minutes` | `60 Minutes` | Revalidated when a patient is created or edited; cached during browsing. |
| **Patient Clinical Sheet** | `15 Minutes` | `30 Minutes` | Active during clinical evaluation; invalidated on sheet save. |
| **Daily Sessions Queue** | `5 Minutes` | `15 Minutes` | High-frequency daily desk operations; updated optimistically on mutations. |
| **Reception Waiting List** | `Selective Realtime` | `N/A` | Synced via selective `onSnapshot` (see Section 6). |
| **Daily Financial Report** | `5 Minutes` | `15 Minutes` | Recalculated upon new payments or expenses; cached during viewing. |
| **Monthly Financial Report** | `30 Minutes` | `60 Minutes` | Historical aggregation; heavy calculation cached in memory. |
| **In-App Notifications** | `Selective Realtime` | `N/A` | Realtime listener on `users/{uid}/notifications` (`limit(25)`). |

---

## 6. Section E: Selective Realtime Strategy

> [!IMPORTANT]
> **The Entire Database MUST NOT Be Realtime:**  
> The legacy system's mistake of routing every document mutation through `meta/syncVersion` caused race conditions and unpredictable state drifts. In ASCPT 2.0, realtime listeners are strictly selective and purpose-driven.

### 6.1 Realtime Listeners Rationale & Scoping

| Realtime Feature | Why Realtime is Required | Target Query / Document | Lifecycle & Scope |
| :--- | :--- | :--- | :--- |
| **Reception Waiting Room Queue** | Immediate visual indicator when a patient arrives and checks in at the reception desk. | `collection('appointments')` with `where('date', '==', todayStr)` and `where('status', 'in', ['scheduled', 'attended', 'apology'])` | Active only while `#view-reception` is mounted. Unsubscribes on unmount. |
| **Doctor Daily Session Queue** | Treating doctor's phone needs instant notice when reception checks in their next patient. | `collection('sessions')` with `where('date', '==', todayStr)` and `where('doctorUid', '==', currentDocUid)` | Active only while Doctor Dashboard is mounted. |
| **In-App Notification Bell** | Instant delivery of system alerts and urgent clinical notices. | `collection('users/${uid}/notifications')` with `orderBy('createdAt', 'desc')`, `limit(25)` | Active globally while authenticated. |

### 6.2 Listener Lifecycle & TanStack Query Integration Pattern
Realtime listeners pipe directly into the TanStack Query cache using `queryClient.setQueryData()`:

```typescript
// Example: Selective Realtime Hook for Reception Queue
export function useRealtimeReceptionQueue(dateStr: string) {
  const queryClient = useQueryClient();
  const queryKey = queryKeys.appointments.waitingList(dateStr);

  useEffect(() => {
    const q = query(
      collection(firestore, 'appointments'),
      where('date', '==', dateStr),
      where('status', 'in', ['scheduled', 'attended', 'apology'])
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const appointments = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      const validated = z.array(AppointmentSchema).parse(appointments);
      queryClient.setQueryData(queryKey, validated);
    }, (error) => {
      console.warn('Reception queue realtime listener error:', error);
    });

    return () => unsubscribe(); // Guarantees 0 lingering background reads
  }, [dateStr, queryClient]);

  return useQuery({
    queryKey,
    queryFn: () => appointmentsApi.getWaitingList(dateStr),
    staleTime: Infinity, // Handled purely by onSnapshot while mounted
  });
}
```

---

## 7. Section F: Offline Strategy & Network Resilience

### 7.1 Offline Capabilities & Guarantees
1. **App Shell Availability:** PWA Service Worker (`sw.js`) guarantees 100% offline loading of all HTML, JS, CSS, fonts, and static assets.
2. **Cached Record Readability:** Firestore Multi-Tab Persistent Cache stores previously read patients, clinical sheets, and appointments in IndexedDB. If the clinic loses Wi-Fi connection, staff can continue viewing opened patient records.
3. **Optimistic Mutations During Brief Outages:**  
   If a network hiccup occurs while registering an attendance session, Firestore queues the write locally in IndexedDB and updates TanStack Query optimistically. Once connection is restored, the write flushes to the cloud.

### 7.2 Offline Constraints & Safety Boundaries
- **Financial Cash Handoffs:** End-of-day custody handoffs (`cash_handoffs`) require verified online connectivity to ensure ledger consistency between shifts.
- **Staff User Provisioning:** Creating staff or resetting passwords (`/api/admin/users`) requires active internet connectivity (calls Vercel Serverless Function).
- **Stale Data Warning Banner:** If `navigator.onLine === false`, the application renders a persistent, non-intrusive offline indicator in the top header: *"أنت تعمل بدون اتصال بالإنترنت — التعديلات محفوظة محلياً وسيتم مزامنتها فور عودة الشبكة"*.

---

## 8. Section G: Mutation Strategy & Optimistic Updates

Every mutation in ASCPT 2.0 follows a rigorous three-step contract:
1. **Optimistic Cache Patch (`onMutate`):** Instantly updates the local UI.
2. **Rollback Context Preservation:** Captures a snapshot of previous state.
3. **Error Recovery (`onError`):** Automatically restores previous state if the network or Firestore rules reject the write.

```mermaid
sequenceDiagram
    autonumber
    actor Staff as Receptionist
    participant UI as Form / Button
    participant Hook as useSaveSession() Mutation Hook
    participant TQ as TanStack Query Cache
    participant DAL as sessionsApi.saveSession()
    participant FS as Cloud Firestore

    Staff->>UI: Clicks "Save Session"
    UI->>Hook: mutate(newSessionData)
    Note over Hook: onMutate() fires:
    Hook->>TQ: cancelQueries(['sessions', 'today'])
    Hook->>TQ: Snapshot previousSessions = getQueryData()
    Hook->>TQ: setQueryData(previousSessions + optimisticSession)
    Hook-->>UI: Instantly updates queue (0ms latency)
    
    Hook->>DAL: execute saveSession(newSessionData)
    DAL->>FS: setDoc(docRef, validatedPayload)
    
    alt Network / Server Success
        FS-->>DAL: Write acknowledged
        DAL-->>Hook: Returns saved document
        Hook->>TQ: invalidateQueries(['sessions', 'today'])
        Hook->>UI: showToast('تم حفظ الجلسة بنجاح', 'success')
    else Network / Validation Failure
        FS-->>DAL: Error (e.g. PERMISSION_DENIED)
        DAL-->>Hook: Rejects with AppError
        Note over Hook: onError() fires:
        Hook->>TQ: setQueryData(previousSessions) (Rollback!)
        Hook->>UI: showToast('تعذر الحفظ: تم استعادة الحالة السابقة', 'error')
    end
```

### 8.1 Special Rule: Historical Financial & Clinical Records
- **Medical Evaluation Sheet Updates:** Direct updates to `patients/{id}.clinicalSheet` use server confirmation before closing the sheet editor, preventing loss of detailed clinical notes.
- **Session Deletion & Cycle Rollback:** Deleting a session executes `sanitizePatientCycles()` in the domain layer to adjust the patient's active cycle before committing the deletion.

---

## 9. Section H: Large Dataset & Virtualization Strategy

### 9.1 Cursor-Based Pagination
The patient master directory and administrative audit logs implement cursor-based pagination using Firestore `startAfter()`:
```typescript
export interface PaginatedResult<T> {
  items: T[];
  lastVisibleDocId: string | null;
  hasMore: boolean;
}
```

### 9.2 List Virtualization via `@tanstack/react-virtual`
When rendering tables with more than 100 rows (e.g., patient directory, full-month attendance records):
- Only the 15–20 rows currently visible in the user's viewport are rendered as DOM nodes.
- Virtualizer calculates total scroll height and dynamic row offsets.
- **Result:** Constant 60 FPS mobile scrolling performance with minimal RAM usage, regardless of whether the clinic has 500 or 5,000 patient records.

---

## 10. Section I: Multi-Tab & Multi-Device Concurrency

### 10.1 Multi-Tab Coordination
- Multi-tab synchronization is natively handled by Firestore's `persistentMultipleTabManager()`.
- One browser tab acts as the primary synchronization coordinator; other tabs share the IndexedDB transaction queue without lock conflicts.

### 10.2 Multi-Device Concurrency & Conflict Model
- **Independent Operations (Additive):** Two receptionists checking in different patients concurrently will never conflict. Each write creates a separate document in `/sessions/{id}`.
- **Simultaneous Edit of Same Record (Last-Write-Wins with Field Isolation):**
  - Receptionists modify demographics; doctors modify `clinicalSheet`.
  - Because `firestore.rules` enforces that doctors can only update `clinicalSheet` and receptionists cannot update `clinicalSheet`, concurrent edits between a doctor and a receptionist on the same patient document **do not collide**.
  - If two receptionists edit the same patient's phone number simultaneously, the last write acknowledged by Firestore wins.

---

## 11. Section J: Normalized Error Hierarchy

All low-level exceptions (Firestore error codes, network timeouts, Zod validation failures) are converted into a standardized domain `AppError`:

```typescript
// /src/shared/api/apiError.ts
export type ErrorCode =
  | 'UNAUTHENTICATED'
  | 'PERMISSION_DENIED'
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  | 'NETWORK_ERROR'
  | 'CONFLICT'
  | 'INTERNAL_ERROR';

export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    public readonly messageAr: string, // Human-readable Arabic message for toasts
    public readonly originalError?: unknown
  ) {
    super(messageAr);
    this.name = 'AppError';
  }
}
```

### 11.1 Error Code Mapping
```typescript
export function normalizeFirebaseError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  const firebaseCode = (err as { code?: string })?.code ?? '';

  switch (firebaseCode) {
    case 'permission-denied':
      return new AppError('PERMISSION_DENIED', 'ليس لديك الصلاحية لتنفيذ هذا الإجراء.', err);
    case 'unavailable':
      return new AppError('NETWORK_ERROR', 'تعذر الاتصال بقاعدة البيانات. يرجى التحقق من الشبكة.', err);
    case 'not-found':
      return new AppError('NOT_FOUND', 'السجل المطلوب غير موجود.', err);
    default:
      return new AppError('INTERNAL_ERROR', 'حدث خطأ غير متوقع. يرجى المحاولة لاحقاً.', err);
  }
}
```

---

## 12. Section K: Security Boundary & Tenant Isolation

```mermaid
flowchart TD
    subgraph Client ["Client Browser (Untrusted Zone)"]
        Form["React Form Input"] --> Zod["Zod Validation (Schema / Type Guard)"]
        Zod --> UIRole["UI Role Guard (UX Only)"]
    end

    subgraph Boundary ["The Actual Security Boundary (Enforced by Google Cloud)"]
        Token["Firebase Auth Token Verification (request.auth != null)"]
        Rules["Firestore Security Rules (firestore.rules)"]
        Functions["Serverless Admin SDK (/api/admin/users.js)"]
    end

    subgraph DataStore ["Database"]
        DB["Cloud Firestore Collections"]
    end

    UIRole --> Token
    Token --> Rules
    Rules -- Permitted --> DB
    Rules -- Rejected --> Deny["PERMISSION_DENIED (403)"]
```

### 12.1 The Security Realism Axiom
1. **Client-Side Validation is UX, NOT Security:**  
   Zod validation, UI role checks, and disabled buttons exist exclusively to provide clean UX and prevent accidental input errors.
2. **Firestore Security Rules are the True Perimeter:**  
   Security is enforced server-side by `firestore.rules`. Even if a user executes malicious scripts in the browser console, Firestore blocks unauthorized reads and writes.
3. **Tenant Boundary:**  
   Tenant isolation is established at the Google Cloud Project level. Each clinic operates within its own dedicated Firebase project, guaranteeing that data cannot leak across clinics.
