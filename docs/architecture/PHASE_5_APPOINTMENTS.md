# ASCPT 2.0 — Phase 5: Appointment & Scheduling Foundation

## 1. Executive Summary

Phase 5 establishes the first production-grade **Appointment & Scheduling Foundation** for the ASCPT 2.0 React rewrite on branch `audit/rewrite-architecture-analysis`.

Built strictly upon the hardened Phase 4.2 architecture, this implementation provides:
- Bounded, date-scoped appointment queries and mutations.
- Strict multi-tenant isolation where the Firebase project serves as the tenant boundary (zero `where('clinicId', ...)` filters).
- Physical Therapy recurring timetable templates and daily operational bookings.
- Strict enforcement of Alexandria clinic Friday closure (Friday / Day 5 is rejected in schemas, utilities, and date pickers).
- Replacement of native `<input type="date">` with a custom accessible Arabic `DatePicker` adhering to touch targets $\ge 44\text{px}$.
- Full legacy data schema normalization, guaranteeing doctor honorific prefix standardization (`د.`) and Firestore security rule compatibility (`doctorUid`, `timeSlot`, `patientId`).
- Complete isolation from out-of-scope clinical and financial domains (Sessions, Doctor Dues, Patient Payments, Insurance Claims).

---

## 2. Multi-Tenant Model Compliance

As established in Phase 4.2:
$$\text{One clinic} = \text{One Vercel deployment} + \text{One Firebase project}$$

- The Firebase project is the primary security, authentication, and database isolation boundary.
- All appointment Firestore queries (`fetchAppointments`) operate on collection `appointments` without injecting `clinicId` equality filters.
- `clinicId` is preserved strictly as optional business/deployment metadata on appointment documents.
- Zero hardcoded fallback tenants (e.g. `default-clinic`) exist anywhere in the codebase.
- Verified by automated architectural test suite in `src/__tests__/appointmentArchitecture.test.ts`.

---

## 3. Domain Model & Entities

The appointment domain model is decoupled from Firestore storage representations:

```typescript
export type AppointmentStatus =
  | 'scheduled' // مجدول
  | 'attended'  // حضر
  | 'waiting'   // في الانتظار / حضور مباشر
  | 'completed' // مكتمل
  | 'cancelled' // ملغي
  | 'no-show';  // لم يحضر

export interface Appointment {
  id: string;
  clinicId?: string; // Optional business metadata (not a security boundary)
  patientId: string;
  patientName: string;
  patientPhone?: string;
  doctorId: string; // Canonical identifier (maps to/from doctorUid)
  doctorName: string; // Normalized with "د." prefix
  timeSlot: string; // e.g. "15:30"
  timeSlotLabel?: string; // e.g. "٣:٣٠ م"
  date?: string; // ISO YYYY-MM-DD
  startDate?: string;
  daysOfWeek?: number[]; // [6, 1, 3] where 6=Sat, 0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu
  daysPattern?: 'sat_mon_wed' | 'sun_tue_thu' | 'daily' | 'custom';
  bodyPart?: string;
  status: AppointmentStatus;
  cancelledDates?: string[];
  cancellationReason?: string;
  isWalkIn?: boolean;
  notes?: string;
  attendedAt?: string;
  statusUpdatedAt?: string;
  createdAt: string; // ISO-8601
  createdBy?: string;
  updatedAt: string; // ISO-8601
  updatedBy?: string;
}
```

---

## 4. Alexandria Clinic Friday Closure Rule

In Alexandria, Egypt, the physical therapy clinic is strictly closed on Fridays.

1. **Validation Boundary**:
   - `appointmentFormSchema` evaluates the candidate `date` string via `isFriday(date)`. If true, validation immediately fails with the localized Arabic message:
     `"يوم الجمعة عطلة رسمية بالمركز، لا يمكن حجز مواعيد في هذا اليوم"`
   - `daysOfWeek` array for recurring schedules rejects index `5` (Friday).
2. **Service API Guard**:
   - `createAppointment` and `updateAppointment` re-validate candidate dates against `isFriday()`, raising a domain `AppError({ category: 'validation', ... })`.
3. **Date Navigation**:
   - Day steppers in `AppointmentDirectoryPage` automatically skip Friday when navigating forward or backward.

---

## 5. Custom Accessible DatePicker

Native `<input type="date">` was strictly rejected and eliminated across the appointments feature:
- Replaced by `src/features/appointments/components/DatePicker.tsx`.
- Disables Friday cells completely with `line-through`, `cursor-not-allowed`, and badge label `عطلة`.
- All clickable day elements and month steppers provide a minimum bounding target of $44\text{px} \times 44\text{px}$ for touch screens and reception tablets.
- Displays Arabic month and weekday headers (السبت، الأحد، الإثنين، الثلاثاء، الأربعاء، الخميس).
- Verified by automated regex architectural assertion in `src/__tests__/appointmentArchitecture.test.ts`.

---

## 6. Capacity & Occupancy Model

In physical therapy, clinic throughput is constrained by treatment bed capacity per operating shift:
- `MAX_BEDS_PER_SLOT = 6`.
- `calculateSlotOccupancy(appointments, slotKey, date)` tracks:
  - `totalAppointments`: active count (excluding `cancelled` status).
  - `isFull`: `totalAppointments >= 6`.
  - `isOverCapacity`: `totalAppointments > 6`.
- The UI renders color-coded capacity indicators:
  - Green subtle badge: `X من ٦ أسرة`
  - Amber badge: `مكتمل (٦/٦ أسرة)`
  - Red alert badge: `تجاوز السعة (X/٦ أسرة)`

---

## 7. Conflict Detection Rules

Double-booking validation prevents scheduling collisions:
- Before writing any new appointment in `createAppointment()`, the system queries existing appointments for the candidate date.
- `checkAppointmentConflict()` inspects whether the candidate `patientId` already has an active, non-cancelled appointment at the same date and `timeSlot`.
- If detected, creation is aborted with a user-friendly alert: `"المريض لديه حجز آخر مؤكد في نفس الموعد"`.

---

## 8. Normalization Boundary & Legacy Compatibility

Legacy Firestore appointment documents may originate from legacy ASCPT 1.0 JavaScript or hybrid mobile clients. `normalizeAppointmentDocument(raw)` normalizes all variants:
- Maps legacy `doctorUid` or `doctorId` to canonical `doctorId`.
- Normalizes doctor names to guarantee the Egyptian medical honorific `"د."` prefix (e.g. `"حسني الجويلي"` $\to$ `"د. حسني الجويلي"`).
- Maps legacy `slot` to `timeSlot` and generates localized Arabic time labels (e.g. `"15:30"` $\to$ `"٣:٣٠ م"`).
- Normalizes Firestore `Timestamp` objects (`.toDate()`) or legacy string dates into canonical ISO-8601 strings.
- Sets fallback status to `'scheduled'` if unrecognized.

---

## 9. Firestore Security Rules Alignment

The production `firestore.rules` file enforces:
```
match /appointments/{apptId} {
  allow read: if isUserActive();
  allow create: if isUserActive() && (
    isAdmin() || isReceptionist() ||
    (isDoctor() && request.resource.data.doctorUid == request.auth.uid)
  ) && request.resource.data.timeSlot is string
    && request.resource.data.doctorUid is string
    && request.resource.data.patientId is string;
  ...
}
```

The service layer in `createAppointment()` guarantees that `payload.doctorUid`, `payload.timeSlot`, and `payload.patientId` are strings, satisfying Firestore security rules without client-side permission failures.

---

## 10. Query Keys Factory Extension

`src/shared/lib/queryKeys.ts` was extended with the `appointments` key factory:

```typescript
export const queryKeys = {
  // ...
  appointments: {
    all: ['appointments'] as const,
    list: (filters?: { date?: string; doctorId?: string; status?: string }) =>
      [...queryKeys.appointments.all, 'list', filters ?? {}] as const,
    byDate: (date: string) =>
      [...queryKeys.appointments.all, 'byDate', date] as const,
    detail: (id: string) =>
      [...queryKeys.appointments.all, 'detail', id] as const,
  },
} as const;
```

Zero `clinicId` keys or filters are introduced.

---

## 11. Service API Layer (`appointmentApi.ts`)

- `fetchAppointments(options)`: Bounded date-scoped queries with deterministic ordering (`orderBy('timeSlot', 'asc')`).
- `fetchAppointmentById(id)`: Single document retrieval with validation and normalization.
- `createAppointment(values, authorName)`: Conflict detection, Friday validation, honorific formatting, audit trail creation.
- `updateAppointment(id, updates, authorName)`: Bounded document updates with timestamping.
- `updateAppointmentStatus(id, status, meta, authorName)`: Status transitions (`attended`, `cancelled`, `no-show`, etc.).
- `cancelAppointment(id, reason, authorName)`: Cancellation helper with reason audit.

---

## 12. Custom Hooks Layer

- `useAppointments(filters)`: TanStack Query hook managing cache fresh window (2 minutes) and automatic query invalidation.
- `useAppointment(id)`: Single appointment detail query.
- `useCreateAppointment()`, `useUpdateAppointment()`, `useUpdateAppointmentStatus()`, `useCancelAppointment()`: TanStack Query mutation hooks with centralized query invalidation.

---

## 13. UI Architecture & Components

- `DatePicker.tsx`: Accessible custom calendar replacing native date input, excluding Fridays with touch targets $\ge 44\text{px}$.
- `AppointmentCard.tsx`: Responsive RTL card with status badge, doctor name, time slot, and quick actions ("تسجيل الحضور", "إلغاء").
- `AppointmentForm.tsx`: React Hook Form + Zod form handling patient selection, doctor selection, time slot picking with capacity indicators, and recurring presets.
- `AppointmentList.tsx`: Slot grouping with bed capacity badges ($X/6$ أسرة), loading skeletons, and empty state.
- `AppointmentDetailsModal.tsx`: Dialog showing appointment details, timestamps, notes, and cancellation reason input.

---

## 14. Routing & RBAC Integration

- Route `/appointments`: Protected by `ProtectedRoute requiredPermission="appointments:read"`.
- Route `/appointments/new`: Protected by `ProtectedRoute requiredPermission="appointments:write"`.
- AppLayout header navigation includes `"جدول المواعيد"` pointing to `/appointments`.
- RBAC permissions matrix:
  - Admin: Read + Write.
  - Doctor: Read + Write.
  - Receptionist: Read + Write.
  - Accountant: Read Only (Write restricted).

---

## 15. Out-of-Scope Boundary Verification

In strict compliance with architectural boundaries, the following were **NOT** implemented in Phase 5:
- Clinical Sessions creation or tracking (deferred to Phase 7).
- Doctor Dues or remuneration calculations (deferred to Phase 9).
- Patient Billing, Invoices, or Cash Drawer operations (deferred to Phase 8).
- Insurance Claim batch generation (deferred to Phase 10).
- Google Calendar integration or drag-and-drop timetable reordering.

---

## 16. Test Suite & Verification Results

| Suite / Verification | Command | Result | Status |
| :--- | :--- | :--- | :--- |
| **TypeScript Strict** | `npm run typecheck` | 0 errors | **PASS** |
| **ESLint Validation** | `npm run lint` | 0 errors, 0 warnings | **PASS** |
| **Vitest Unit Suite** | `npm test -- --run` | 19 test files passed, 113 tests passed | **PASS** |
| **Legacy Prefix Suite**| `npm run test:legacy`| 4 scenarios passed (100%) | **PASS** |
| **Production Build** | `npm run build` | Built in 5.86s, service worker generated | **PASS** |
| **E2E Smoke Tests** | `npx playwright test`| Missing headless browser in devcontainer | **Documented** |

---

## 17. File Manifest

### Created
- `src/features/appointments/types/appointmentTypes.ts`
- `src/features/appointments/schemas/appointmentSchemas.ts`
- `src/features/appointments/utils/appointmentUtils.ts`
- `src/features/appointments/api/appointmentApi.ts`
- `src/features/appointments/hooks/useAppointments.ts`
- `src/features/appointments/hooks/useAppointment.ts`
- `src/features/appointments/hooks/useAppointmentMutations.ts`
- `src/features/appointments/components/DatePicker.tsx`
- `src/features/appointments/components/AppointmentCard.tsx`
- `src/features/appointments/components/AppointmentForm.tsx`
- `src/features/appointments/components/AppointmentList.tsx`
- `src/features/appointments/components/AppointmentDetailsModal.tsx`
- `src/features/appointments/index.ts`
- `src/pages/appointments/AppointmentDirectoryPage.tsx`
- `src/pages/appointments/AppointmentCreatePage.tsx`
- `src/__tests__/appointmentSchemas.test.ts`
- `src/__tests__/appointmentUtils.test.ts`
- `src/__tests__/appointmentApi.test.ts`
- `src/__tests__/appointmentRbac.test.ts`
- `src/__tests__/appointmentArchitecture.test.ts`
- `docs/architecture/PHASE_5_APPOINTMENTS.md`

### Modified
- `src/shared/lib/queryKeys.ts`
- `src/app/router.tsx`
- `src/app/layouts/AppLayout.tsx`

---

## 18. Sign-off

The Appointment & Scheduling Foundation is complete, verified, and hardened.

**PHASE 6 READY**
