# ASCPT 2.0 — Data Architecture & State Synchronization Specification
**Version:** 2.0.0 | **Phase:** Phase 1.6 — Final Architecture Consistency Specification  
**Target Codebase:** ASCPT 2.0 (React 18+ | TypeScript Strict | TanStack Query v5 | Firebase Modular SDK)  
**Document Status:** Implementation-Ready Engineering Specification  

---

## 1. Executive Data Architecture Overview

In ASCPT 2.0, data architecture is governed by a strict hierarchy designed to provide offline resilience, predictable state synchronization, instant user feedback, and intentional read-budget protection:

```text
[Persistence / Backend]          -> Google Cloud Firestore + Cloud Storage (Multi-Tab IndexedDB Cache)
         ▲
         │ (Typed Infrastructure Adapters via /shared/lib/firebase)
[Feature Service / API Layer]    -> Feature API & Realtime Services (/features/*/api) + Zod Schemas
         ▲
         │ (TanStack Query v5 Server-State Orchestrator)
[Feature Hooks]                  -> Custom Hooks (/features/*/hooks)
         ▲
         │ (Reactive UI Consumption)
[Presentation Layer]             -> React Components & Pages (Virtual DOM, React Hook Form)
```

- **Persistence Layer:** Cloud Firestore is the authoritative backend and source of truth.
- **Server-State Orchestrator:** TanStack Query v5 manages all React-facing query lifecycles, caching, request deduplication, background revalidations, and risk-graded mutations.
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
3. `realtimeAdapter` (`/src/shared/lib/firebase/realtimeAdapter.ts`): Exposes generic query and document subscription wrappers.

---

## 3. Section B: Firestore Access Strategy & Index Planning

### 3.1 Document vs. Collection Read Rules
1. **Single Document Reads (`getDoc`):**  
   Used when viewing an individual patient sheet (`patients/{id}`), clinic branding settings (`clinic_settings/branding`), or an audit log entry.
2. **Collection Queries (`getDocs`):**  
   MUST ALWAYS be bounded by query constraints:
   - **Date-scoped collections (Sessions, Expenses):** MUST query with `where('date', '==', targetDate)` or a bounded date range (`where('date', '>=', startDate)`, `where('date', '<=', endDate)`).
   - **Entity collections (Patients, Audit Logs):** MUST query with `limit(N)` and cursor-based pagination (`startAfter(lastDoc)`).
   - **Unbounded queries (`getDocs(collection(db, 'sessions'))`) are strictly forbidden.**

### 3.2 Index Architecture & Candidate Verification
Firestore requires composite indexes for queries that filter on multiple fields or sort on a field different from the equality filter. We distinguish between **Architectural Index Requirements** and **Implementation-Time Candidates**:

#### Architectural Index Requirements (Fundamental to Domain Patterns):
- `sessions`: `(doctorUid ASC, date DESC)` — required for doctor-specific daily queue and monthly dues aggregation.
- `sessions`: `(date ASC, time ASC)` — required for daily reception queue ordered chronologically.
- `expenses`: `(date DESC, createdAt DESC)` — required for daily cash ledger balancing and monthly expense breakdowns.

#### Implementation-Time Index Candidates (To Be Confirmed in Phase 2+):
- `appointments`: `(doctorUid ASC, daysOfWeek ARRAY_CONTAINS)` — candidate for doctor schedule matrix filtering; will be confirmed against the actual recurring template query.
- `audit_logs`: `(actionType ASC, timestampRaw DESC)` — candidate for filtered admin audit logs; will be verified against pagination constraints.

*Rule:* Every index requirement will be verified against actual queries during Phase 2 implementation and formally recorded in `firestore.indexes.json`.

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
| **Daily Sessions Queue** | `5 Minutes` | `15 Minutes` | High-frequency daily desk operations; updated via mutation invalidation. |
| **Reception Waiting List** | `Selective Realtime` | `N/A` | Synced via selective realtime subscription (see Section 6). |
| **Daily Financial Report** | `5 Minutes` | `15 Minutes` | Recalculated upon new payments or expenses; cached during viewing. |
| **Monthly Financial Report** | `30 Minutes` | `60 Minutes` | Historical aggregation; heavy calculation cached in memory. |
| **In-App Notifications** | `Selective Realtime` | `N/A` | Realtime listener on `users/{uid}/notifications` (`limit(25)`). |

---

## 6. Section E: Selective Realtime Strategy & Architectural Boundary

> [!IMPORTANT]
> **Realtime Must Respect the Data Access Boundary:**  
> In ASCPT 2.0, realtime listeners are strictly selective and follow the exact same layered architecture as normal queries. UI hooks NEVER import `firebase/firestore` primitives directly.

### 6.1 Realtime Listeners Scoping

| Realtime Feature | Why Realtime is Required | Target Query / Document | Lifecycle & Scope |
| :--- | :--- | :--- | :--- |
| **Reception Waiting Room Queue** | Immediate visual notification when a patient arrives at the desk. | `appointments` collection scoped to `where('date', '==', todayStr)` and active waiting statuses. | Active only while `#view-reception` is mounted. |
| **Doctor Daily Session Queue** | Treating doctor's phone receives instant notice when reception checks in their next patient. | `sessions` collection scoped to `where('date', '==', todayStr)` and `where('doctorUid', '==', currentDocUid)`. | Active only while Doctor Dashboard is mounted. |
| **In-App Notification Bell** | Instant delivery of system alerts and urgent clinical notices. | `users/{uid}/notifications` ordered by `createdAt` desc, `limit(25)`. | Active globally while authenticated. |

### 6.2 Implementation: Generic Infrastructure Adapter vs. Feature Realtime Service

#### Step 1: Generic Infrastructure Realtime Adapter (`/shared/lib/firebase/realtimeAdapter.ts`)
The infrastructure layer is strictly generic and contains zero business queries:
```typescript
// /src/shared/lib/firebase/realtimeAdapter.ts
import { onSnapshot, Query, DocumentReference } from 'firebase/firestore';

export const realtimeAdapter = {
  subscribeToQuery(
    queryRef: Query,
    onNext: (rawDocs: unknown[]) => void,
    onError: (err: unknown) => void
  ): () => void {
    return onSnapshot(
      queryRef,
      (snapshot) => {
        const rawDocs = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        onNext(rawDocs);
      },
      onError
    );
  },

  subscribeToDocument(
    docRef: DocumentReference,
    onNext: (rawData: unknown) => void,
    onError: (err: unknown) => void
  ): () => void {
    return onSnapshot(
      docRef,
      (snapshot) => {
        const rawData = snapshot.exists() ? { id: snapshot.id, ...snapshot.data() } : null;
        onNext(rawData);
      },
      onError
    );
  }
};
```

#### Step 2: Feature Realtime Service (`/features/appointments/api/appointmentsRealtime.ts`)
The feature layer owns query construction, filters, and Zod validation:
```typescript
// /src/features/appointments/api/appointmentsRealtime.ts
import { query, collection, where } from 'firebase/firestore';
import { firestore } from '@/shared/lib/firebase/client';
import { realtimeAdapter } from '@/shared/lib/firebase/realtimeAdapter';
import { AppointmentSchema } from '../schemas/appointment.schema';
import type { Appointment } from '../types/appointment.types';
import { z } from 'zod';

export const appointmentsRealtime = {
  subscribeToWaitingList(
    dateStr: string,
    callbacks: {
      onData: (appointments: Appointment[]) => void;
      onError: (err: unknown) => void;
    }
  ): () => void {
    // 1. Feature service builds domain query
    const q = query(
      collection(firestore, 'appointments'),
      where('date', '==', dateStr),
      where('status', 'in', ['scheduled', 'attended', 'apology'])
    );

    // 2. Passes query to generic infrastructure adapter
    return realtimeAdapter.subscribeToQuery(
      q,
      (rawDocs) => {
        // 3. Validates incoming untrusted data via Zod
        const validated = z.array(AppointmentSchema).parse(rawDocs);
        callbacks.onData(validated);
      },
      callbacks.onError
    );
  }
};
```

#### Step 3: Feature Hook (`/features/appointments/hooks/useRealtimeWaitingList.ts`)
The hook connects the feature service to TanStack Query without touching Firebase primitives:
```typescript
// /src/features/appointments/hooks/useRealtimeWaitingList.ts
import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { appointmentsRealtime } from '../api/appointmentsRealtime';
import { appointmentsApi } from '../api/appointmentsApi';
import { queryKeys } from '@/shared/lib/queryKeys';

export function useRealtimeWaitingList(dateStr: string) {
  const queryClient = useQueryClient();
  const queryKey = queryKeys.appointments.waitingList(dateStr);

  useEffect(() => {
    const unsubscribe = appointmentsRealtime.subscribeToWaitingList(dateStr, {
      onData: (appointments) => {
        queryClient.setQueryData(queryKey, appointments);
      },
      onError: (err) => {
        console.warn('Realtime waiting list error:', err);
      }
    });

    return () => unsubscribe(); // Unsubscribes on unmount: 0 lingering background reads
  }, [dateStr, queryClient, queryKey]);

  return useQuery({
    queryKey,
    queryFn: () => appointmentsApi.getWaitingList(dateStr),
    staleTime: Infinity, // Handled purely by onSnapshot updates while mounted
  });
}
```

---

## 7. Section F: Realistic Offline & Network Resilience Strategy

Rather than making unrealistic promises of "100% offline functionality", ASCPT 2.0 establishes precise operational boundaries:

### 7.1 Tiered Offline Capabilities
1. **App Shell Offline Support:**  
   The PWA Service Worker is designed to support offline loading of previously cached static resources (HTML, JavaScript, CSS, fonts, and icons).
2. **Firestore Persistent Cache (SDK Level):**  
   The Firestore SDK persistent cache provides local read access to previously fetched documents in IndexedDB according to Firebase SDK behavior.
3. **Queued Offline Writes:**  
   Supported Firestore document writes (e.g., recording a clinic session) may be queued locally in IndexedDB while offline and synchronized when network connectivity returns.

### 7.2 Critical Workflow Policy: Offline vs. Online Confirmation Required
Physical therapy clinic operations have differing consistency requirements:

| Clinic Workflow | Offline Policy | UI Consistency State | Rationale |
| :--- | :--- | :--- | :--- |
| **Patient Registration** | Offline Supported | Pending Local Sync | Front desk must not be blocked from registering a patient walking into the clinic. |
| **Session Attendance Recording** | Offline Supported | Pending Local Sync | Physical treatments must proceed without interruption during temporary Wi-Fi drops. |
| **Medical Evaluation Sheet** | Offline Supported | Pending Local Sync | Doctor clinical notes must not be lost if doctor moves between clinic rooms. |
| **Cash Drawer Custody Handoff** | **Online Required** | Server Acknowledged | Custody handovers require verified cloud receipt to prevent cash discrepancies between shifts. |
| **Staff User Provisioning** | **Online Required** | Server Acknowledged | Creates Firebase Auth identities via serverless API; cannot function offline. |
| **Insurance Claim Submission** | **Online Required** | Server Acknowledged | Formal dossier batching requires verified server-side validation. |

---

## 8. Section G: Risk-Graded Mutation Strategy

In ASCPT 2.0, mutations are categorized into two explicit operational models based on business risk:

### 8.1 Flow A: Safe Optimistic Mutation (Low-Risk, Reversible Operations)
Used for queue status toggles, UI preference adjustments, and operations where rollback is clean:

```mermaid
sequenceDiagram
    autonumber
    actor Staff as Receptionist
    participant UI as Status Toggle Button
    participant Hook as useToggleArrival() Hook
    participant TQ as TanStack Query Cache
    participant DAL as appointmentsApi
    participant FS as Cloud Firestore

    Staff->>UI: Clicks "Mark Arrived"
    UI->>Hook: mutate({ apptId, status: 'attended' })
    Note over Hook: onMutate() fires:
    Hook->>TQ: Snapshot previousList = getQueryData()
    Hook->>TQ: setQueryData(optimisticallyUpdatedList)
    Hook-->>UI: Instantly updates badge (0ms perceived latency)
    Hook->>DAL: updateStatus(apptId, 'attended')
    DAL->>FS: updateDoc()
    alt Write Success
        FS-->>DAL: Acknowledged
        Hook->>TQ: invalidateQueries(waitingListKey)
    else Write Failure
        FS-->>DAL: Error (e.g. PERMISSION_DENIED)
        DAL-->>Hook: Throws AppError
        Note over Hook: onError() fires:
        Hook->>TQ: setQueryData(previousList) (Rollback!)
        Hook->>UI: showToast('تعذر تحديث الحالة: تم استعادة البيانات', 'error')
    end
```

### 8.2 Flow B: Sensitive Server-Confirmed Mutation (Financial & Critical Clinical Operations)
Used for financial payments, expenses, cash drawer handoffs, clinical evaluation sheet saves, historical record deletion, and insurance cycle mutations:

```mermaid
sequenceDiagram
    autonumber
    actor Staff as Receptionist
    participant UI as Cash Payment Form
    participant Hook as useRecordPayment() Hook
    participant DAL as financeApi
    participant FS as Cloud Firestore
    participant TQ as TanStack Query Cache

    Staff->>UI: Submits 200 EGP Cash Payment
    UI->>Hook: mutate(paymentData)
    Note over UI: UI enters loading state (Spinner / Disabled button)
    Hook->>DAL: recordPayment(paymentData)
    DAL->>FS: setDoc() (Financial Ledger Write)
    alt Server Acknowledgment
        FS-->>DAL: Write confirmed by Firestore
        DAL-->>Hook: Returns confirmed transaction
        Hook->>TQ: invalidateQueries(dailyReportKey)
        Hook->>UI: Closes modal & showToast('تم تسجيل الدفعة النقدية بنجاح', 'success')
    else Server Failure
        FS-->>DAL: Write rejected
        DAL-->>Hook: Throws AppError
        Hook->>UI: Stops loading & showToast('فشلت العملية المالية: لم يتم تسجيل الدفعة', 'error')
    end
```

---

## 9. Section H: Large Dataset Strategy & Virtualization

1. **Cursor-Based Pagination (`startAfter`):**  
   The patient master directory implements cursor-based pagination. Queries request 50 records at a time, providing smooth infinite scrolling via TanStack Query's `useInfiniteQuery`.
2. **List Virtualization (`@tanstack/react-virtual`):**  
   When rendering patient lists or daily queues exceeding 100 rows, virtual windowing renders only the 15–20 rows currently visible in the DOM. This preserves constant 60 FPS scrolling on mobile devices regardless of total database size.

---

## 10. Section I: Multi-Tab & Multi-Device Concurrency

1. **Multi-Tab Architecture:** Handled natively by Firestore's `persistentMultipleTabManager()`. One browser tab acts as the primary coordinator; secondary tabs share the IndexedDB transaction queue without lock contention.
2. **Multi-Device Additive Concurrency:** Additive operations (different staff members checking in separate patients) operate independently without conflict.
3. **Record-Level Field Isolation:** Because `firestore.rules` enforces that receptionists can only update demographics and doctors can only update `clinicalSheet`, concurrent edits between a doctor and receptionist on the same patient document **do not collide**.
4. **Conflict Resolution:** For simultaneous edits to the same scalar field (e.g., two receptionists editing the same patient's phone number), the last write acknowledged by Firestore wins.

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

---

## 12. Section K: Security Boundary & Tenant Isolation

1. **Client-Side Validation is UX, NOT Security:**  
   Zod schema validation, UI role checks, and disabled buttons exist exclusively to provide clean UX and prevent accidental input errors.
2. **Firestore Security Rules are the True Perimeter:**  
   Security is enforced server-side by `firestore.rules`. Unauthorized operations are rejected by Google Cloud regardless of client-side code.
3. **Tenant Boundary & Isolation Model:**  
   ASCPT uses isolated Firebase projects per clinic. One clinic maps to one Firebase project and one application deployment. The Firebase project is the primary tenant isolation and security boundary. `clinicId`, when present, is business/platform metadata only and is not required for Firestore tenant isolation or Patient queries. Historical documents without `clinicId` are valid and must remain supported.
