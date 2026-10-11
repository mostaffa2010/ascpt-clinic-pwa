# Phase 5.1: Appointment Scheduling Hardening Documentation

## 1. Executive Summary

Phase 5.1 hardens the ASCPT 2.0 Appointment & Scheduling architecture prior to Phase 6. In accordance with architectural review findings, this phase addresses recurring timetable semantics, eliminates dangerous arbitrary collection limit patterns (`limit(100)`), enforces physical treatment room bed capacity limits (`MAX_BEDS_PER_SLOT = 6`) with post-write race compensation, dynamically sources clinic doctors from Firestore `/users`, enforces conflict revalidation on appointment reschedules, implements single-day apology toggling without cancelling recurring master timetables, and strictly preserves tenant isolation where the Firebase Project is the isolation boundary.

All 131 automated unit, integration, and architecture tests pass (100%), legacy regression tests pass (100%), TypeScript typecheck passes with zero errors, ESLint passes with zero warnings, and the production Vite PWA build succeeds.

---

## 2. Recurring Appointments Architecture: Master vs Occurrence Separation

The scheduling domain strictly differentiates between persistent recurring master timetables and daily operational occurrences:

### Stored Document (`AppointmentMaster`)
- Stored permanently in Firestore collection `/appointments/{id}`.
- Represents either:
  1. A recurring weekly booking (`daysOfWeek: number[]`, `startDate: string`, optional `endDate: string`).
  2. A single-date one-off clinical appointment (`date: string`).
- Maintains an array of single-day apologies/cancellations: `cancelledDates: string[]`.
- Maintains per-date status overrides: `dailyStatuses: Record<string, AppointmentStatus>`.

### Operational Slot (`AppointmentOccurrence`)
- Dynamically resolved in pure domain logic for clinical date $D$.
- Composite identifier: `${masterId}_${targetDate}`.
- Attributes:
  - `date`: canonical date $D$.
  - `status`: effective status for date $D$ (resolves apologies, attendance, completions).
  - `isRecurring`: boolean indicating if derived from recurring master.
  - `isCancelledForDate`: true if $D \in \text{cancelledDates}$ or master is cancelled.
  - `sourceMaster`: complete reference to the persistent document.

### Single-Day Apology Semantics
When a patient apologizes for a specific date (e.g. today's session):
- `toggleApologyForDate(masterId, targetDate)` appends or removes `targetDate` from `master.cancelledDates`.
- **The master document remains fully active for all subsequent weeks.**
- Daily occurrence resolver dynamically derives `isCancelledForDate = true` and `status = 'cancelled'` for date $D$ without mutating future occurrences.

---

## 3. Elimination of In-Memory Filtering & Unbounded Dumps

### The Flaw in Legacy / Initial Phase 5
Initial implementation queried Firestore with an arbitrary `limit(100)` and attempted to filter recurring appointments locally in memory, which posed severe silent truncation risks once total clinic appointments exceed 100 documents.

### The Hardened Bounded Query Strategy
Phase 5.1 completely eliminates arbitrary collection limits. Daily occurrences are resolved via exactly two targeted, indexed Firestore queries executed in parallel:
```typescript
// 1. Single-date appointments on targetDate
const oneOffPromise = queryDocuments('appointments', [
  where('date', '==', normDate),
]);

// 2. Recurring masters active on this specific weekday (0..6)
const recurringPromise = queryDocuments('appointments', [
  where('daysOfWeek', 'array-contains', dayOfWeek),
]);

const [oneOffDocs, recurringDocs] = await Promise.all([oneOffPromise, recurringPromise]);
```
- Query 1 uses the single-field equality index on `date`.
- Query 2 uses Firestore's native `array-contains` index on `daysOfWeek`.
- Total documents retrieved are strictly bounded to active appointments matching date $D$, with zero local collection truncation.
- On Fridays (Day 5), the clinic is closed; `resolveAppointmentsForDate` short-circuits and returns an empty array with zero Firestore reads.

---

## 4. Dynamic Staff & Doctor Sourcing

### Removal of Static Doctor Catalog
The hardcoded fallback catalog (`CLINIC_DEFAULT_DOCTORS`) was completely eradicated from the codebase.

### Dynamic Directory Query
Doctors and clinical staff are sourced dynamically from Firestore `/users`:
- API: `fetchDoctors()` in `src/features/auth/api/userProfileApi.ts`.
- Query: `queryDocuments('users', [where('role', 'in', ['doctor', 'admin']), where('active', '==', true)])`.
- React Hook: `useDoctors()` cached via TanStack Query (`queryKeys.auth.doctors()`) with a 15-minute stale window.
- Normalization: Auto-formats doctor names with canonical honorific prefix `د.` (`formatDoctorHonorific`).

---

## 5. Concurrency & Bed Capacity Enforcement

### Physical Clinic Reality
In the physical Alexandria clinic, treatment rooms accommodate exactly **6 physical beds** simultaneously:
$$\text{MAX\_BEDS\_PER\_SLOT} = 6$$
Multiple doctors operate simultaneously in the treatment room, but the aggregate number of active patients in any given 60-minute time slot cannot exceed 6 beds.

### Pre-Write Authoritative Evaluation
Before issuing any document creation or rescheduling:
1. `resolveAppointmentsForDate(normDate)` fetches all active occurrences for the target slot.
2. `evaluateAppointmentConflict` evaluates duplicate booking for the patient and total slot occupancy.
3. If occupancy reaches 6 beds, write is aborted immediately with `AppError({ category: 'conflict' })`.

### Post-Write Concurrency Race Detection & Rollback Compensation
To guard against concurrent writes from multiple reception desks:
1. `createAppointment` creates the document in Firestore.
2. An immediate post-write verification query re-checks occupancy for the slot on date $D$.
3. If total active appointments exceed 6 (a race occurred), the newly created appointment is automatically compensated by marking `status: 'cancelled'` with reason `"إلغاء تلقائي بسبب تعارض متزامن في سعة الأسرة"`, and an `AppError` is thrown to alert the user.

---

## 6. Conflict Evaluation Domain Model

Structured evaluation returned by `evaluateAppointmentConflict`:
```typescript
export type ConflictStatus =
  | 'available'          // Slot is open and compliant
  | 'capacity-exceeded'  // Bed capacity (6) reached
  | 'duplicate'          // Patient already booked in this slot on date
  | 'invalid-date'       // Friday or malformed date
  | 'invalid-doctor'     // Doctor missing or unassigned
  | 'invalid-time';      // Time slot outside operational shifts
```

---

## 7. Rescheduling & Updates Revalidation

In `updateAppointment(id, updates)`:
1. The existing document is fetched via `fetchAppointmentById(id)`.
2. Schedule changes (`date`, `timeSlot`, or `doctorId`) are detected.
3. If date is changed to a Friday, update is rejected immediately.
4. Authoritative conflict evaluation is executed for the new target date, slot, and doctor, excluding current `masterId`.
5. If any conflict or capacity violation occurs, update is aborted without mutating Firestore.

---

## 8. Clinical Course Completion vs Occurrence Apology vs Master Cancellation

Three distinct status actions are clearly delineated:
1. **Single-Day Apology (`toggleApologyForDate`)**:
   - Updates `cancelledDates` array on master.
   - Master schedule remains active for all past and future dates.
2. **Permanent Cancellation (`cancelAppointment`)**:
   - Sets `master.status = 'cancelled'`.
   - Records `cancellationReason`, `statusUpdatedAt`, `updatedBy`.
   - Master ceases to produce any operational occurrences.
3. **Course Completion / Discharge (`finishAppointmentCourse`)**:
   - Sets `master.status = 'completed'` (or `'discharged'`).
   - Sets `master.endDate` to target date so no subsequent occurrences are generated.

---

## 9. Move & Copy Workflows

- **`moveAppointment(input)`**: Reschedules an existing master to a new doctor, new time slot, new days of week, or new single date, revalidating capacity and duplicate constraints before updating.
- **`copyAppointment(input)`**: Clones a master appointment template to multiple target dates, evaluating conflict constraints for each target date individually.

---

## 10. Tenant Isolation Compliance

Following Phase 4.2 SaaS architecture:
- **One clinic = one Vercel deployment + one Firebase project.**
- The Firebase Project is the absolute tenant isolation and security boundary.
- Zero queries in `appointmentApi.ts` use `where('clinicId', ...)` filters.
- Zero reliance on hardcoded `'default-clinic'`.
- Optional `clinicId` field is treated strictly as business metadata, not a database security boundary.

---

## 11. Firestore Security Rules Compatibility

All appointment documents created or updated satisfy production Firestore rules:
- `request.resource.data.doctorUid is string` (mirrored from `doctorId`).
- `request.resource.data.patientId is string`.
- `request.resource.data.timeSlot is string` (normalized HH:mm).
- `request.resource.data.doctorName is string` (standardized with `د.` prefix).

---

## 12. Historical Malformed Records Quarantine

Malformed historical documents missing mandatory relationships (`id`, `patientId`, `doctorId`/`doctorUid`, `timeSlot`):
- `normalizeAppointmentDocument` validates required relationships and throws controlled `AppError({ category: 'validation' })`.
- `resolveAppointmentsForDate` and `fetchAppointments` catch validation errors on individual corrupted records and quarantine them with warnings without crashing the entire clinical directory or page.

---

## 13. Public API Surface & Feature Boundaries

Exports from `@/features/appointments`:
- **Types**: `AppointmentMaster`, `AppointmentOccurrence`, `AppointmentStatus`, `TimeSlot`, `ConflictStatus`, `ConflictEvaluation`, `MoveAppointmentInput`, `CopyAppointmentInput`, `AppointmentFilterState`, `SlotOccupancy`.
- **Schemas**: `appointmentFormSchema`, `normalizeAppointmentDocument`.
- **Utils**: `resolveDailyOccurrences`, `evaluateAppointmentConflict`, `checkAppointmentConflict`, `calculateSlotOccupancy`, `normalizeDateStringToIso`, `normalizeTimeSlotKey`, `isFriday`, `getLocalDateStr`, `formatArabicSlotLabel`, `formatRecurringDays`, `formatAppointmentStatus`, `getArabicDayName`, `MAX_BEDS_PER_SLOT`.
- **API**: `resolveAppointmentsForDate`, `fetchAppointments`, `fetchAppointmentById`, `createAppointment`, `updateAppointment`, `updateAppointmentStatus`, `toggleApologyForDate`, `cancelAppointment`, `finishAppointmentCourse`, `moveAppointment`, `copyAppointment`.
- **Hooks**: `useAppointments`, `useAppointment`, `useCreateAppointment`, `useUpdateAppointment`, `useUpdateAppointmentStatus`, `useCancelAppointment`, `useToggleApology`, `useMoveAppointment`, `useCopyAppointment`, `useFinishAppointmentCourse`.
- **Components**: `AppointmentList`, `AppointmentCard`, `AppointmentForm`, `AppointmentDetailsModal`, `DatePicker`.

---

## 14. React UI & Component Updates

- **`AppointmentDirectoryPage.tsx`**: Consumes `useDoctors()` for dynamic filter dropdown; resolves occurrences when filtering by date; wires `onToggleApology` to `useToggleApology`.
- **`AppointmentForm.tsx`**: Sourced doctors dynamically via `useDoctors()`; displays loading skeletons while staff loads; selects safe non-Friday initial dates.
- **`AppointmentCard.tsx`**: Renders occurrences or masters; displays apology badges; renders single-click apology toggle.
- **`AppointmentList.tsx`**: Displays bed occupancy counter per slot (`x / 6 أسرة`); renders slot full/over-capacity indicators.
- **`AppointmentDetailsModal.tsx`**: Exposes single-day apology toggle and permanent master cancellation.

---

## 15. Verification Suite & Test Coverage

| Check | Result | Details |
|---|---|---|
| TypeScript Typecheck | **PASS** | `tsc --noEmit` exited 0 with 0 errors |
| ESLint | **PASS** | `npm run lint` exited 0 with 0 warnings/errors |
| Vitest Unit & Arch Tests | **PASS** | 19 test files, 131 tests passing (100%) |
| Legacy Regression Tests | **PASS** | `npm run test:legacy` passed 100% |
| Production Vite Build | **PASS** | `npm run build` generated production PWA bundle in `dist/` |
| Devcontainer Playwright | **REPORTED** | Chromium binary absent in devcontainer cache (consistent with previous phases) |

---

## 16. Unresolved / Out-of-Scope Items

- **Clinical Sessions & Medical Documentation**: Reserved for Phase 6.
- **Financial Billing & Invoices**: Reserved for Phase 7.
- **Insurance Claims & Claims Engine**: Reserved for Phase 8.

---

## 17. Readiness Verdict

**PHASE 6 READY**
