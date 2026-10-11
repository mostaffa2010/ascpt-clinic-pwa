import {
  getDocument,
  createDocument,
  updateDocument,
} from '@/shared/lib/firebase/firestoreAdapter';
import { AppError, normalizeError } from '@/shared/lib/errors';
import { recordAuditLog } from '@/features/administration/api/auditLogApi';
import {
  createProgramInputSchema,
  updateProgramInputSchema,
  programCatalogDocSchema,
} from '../schemas/programSchemas';
import type {
  TherapeuticProgram,
  CreateProgramInput,
  UpdateProgramInput,
} from '../types/programTypes';
import { BUILT_IN_REGULAR_PROGRAM } from '../services/fallbackRates';

const PROGRAMS_COLLECTION = 'clinical_options';
const PROGRAMS_DOC_ID = 'programs';

/**
 * Validates that an authenticated actor UID is present.
 * Fails closed without inventing fallback identities.
 */
function assertAuthenticatedActor(actorUid?: string): void {
  if (!actorUid || !actorUid.trim()) {
    throw new AppError({
      category: 'permission',
      code: 'unauthenticated',
      message: 'يجب توفر هوية مستخدم معتمد لإجراء هذه العملية.',
    });
  }
}

/**
 * Fetches the master therapeutic programs catalog.
 * Guarantees the built-in protected "regular" program is always present and active.
 * Fails closed if the catalog document exists but contains malformed data.
 */
export async function fetchProgramCatalog(): Promise<TherapeuticProgram[]> {
  try {
    const rawDoc = await getDocument<Record<string, unknown>>(
      PROGRAMS_COLLECTION,
      PROGRAMS_DOC_ID
    );

    if (!rawDoc) {
      return [BUILT_IN_REGULAR_PROGRAM];
    }

    const parsed = programCatalogDocSchema.safeParse(rawDoc);
    if (!parsed.success) {
      throw new AppError({
        category: 'validation',
        code: 'malformed-program-catalog',
        message: 'دليل البرامج العلاجية يحتوي على بيانات غير صالحة ويجب تصحيحها.',
        originalError: parsed.error,
      });
    }

    const items: TherapeuticProgram[] = parsed.data.items;

    // Ensure built-in 'regular' program is always present
    const hasRegular = items.some((p) => p.id.toLowerCase() === 'regular');
    const catalogList = hasRegular ? items : [BUILT_IN_REGULAR_PROGRAM, ...items];

    // Ensure 'regular' is protected with isBuiltIn and active
    const normalized = catalogList.map((p) => {
      if (p.id.toLowerCase() === 'regular') {
        return {
          ...p,
          isBuiltIn: true,
          isActive: true,
        };
      }
      return p;
    });

    return normalized.sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Creates a new custom clinical program in the catalog.
 */
export async function createProgram(
  input: CreateProgramInput,
  actorUid: string,
  actorName?: string,
  actorRole?: string
): Promise<TherapeuticProgram> {
  try {
    assertAuthenticatedActor(actorUid);
    const resolvedActorName = actorName?.trim() || actorUid;

    const validated = createProgramInputSchema.parse(input);
    const cleanId = validated.id.trim().toLowerCase();

    if (cleanId === 'regular') {
      throw new AppError({
        category: 'conflict',
        code: 'built-in-program-protected',
        message: 'لا يمكن إنشاء برنامج علاجي جديد بالمعرف المحمي regular.',
      });
    }

    const existingList = await fetchProgramCatalog();
    if (existingList.some((p) => p.id.toLowerCase() === cleanId)) {
      throw new AppError({
        category: 'conflict',
        code: 'program-already-exists',
        message: `يوجد برنامج علاجي مسجل بالفعل بنفس المعرف (${cleanId}).`,
      });
    }

    const newProgram: TherapeuticProgram = {
      ...validated,
      id: cleanId,
      isActive: validated.isActive ?? true,
      order: validated.order ?? existingList.length + 1,
    };

    const updatedCatalog = [...existingList, newProgram];

    const payload = {
      items: updatedCatalog,
      updatedAt: new Date().toISOString(),
      updatedBy: resolvedActorName,
    };

    try {
      await updateDocument(PROGRAMS_COLLECTION, PROGRAMS_DOC_ID, payload);
    } catch {
      await createDocument(PROGRAMS_COLLECTION, payload, PROGRAMS_DOC_ID);
    }

    await recordAuditLog({
      actionType: 'إنشاء برنامج علاجي',
      description: `تم إنشاء البرنامج العلاجي (${newProgram.name}) بواسطة ${resolvedActorName}`,
      userId: actorUid,
      userName: resolvedActorName,
      userRole: actorRole,
      details: { programId: newProgram.id, name: newProgram.name, patientPrice: newProgram.defaultPatientPrice },
    });

    return newProgram;
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Updates an existing clinical program.
 * Protected invariants: "regular" program ID and active state cannot be mutated to disabled.
 */
export async function updateProgram(
  programId: string,
  input: UpdateProgramInput,
  actorUid: string,
  actorName?: string,
  actorRole?: string
): Promise<TherapeuticProgram> {
  try {
    assertAuthenticatedActor(actorUid);
    const resolvedActorName = actorName?.trim() || actorUid;

    const validated = updateProgramInputSchema.parse(input);
    const cleanId = programId.trim().toLowerCase();

    const existingList = await fetchProgramCatalog();
    const targetIndex = existingList.findIndex((p) => p.id.toLowerCase() === cleanId);

    const currentProgram = existingList[targetIndex];

    if (!currentProgram || targetIndex === -1) {
      throw new AppError({
        category: 'not-found',
        code: 'program-not-found',
        message: 'البرنامج العلاجي المطلوب تعديله غير موجود.',
      });
    }

    // Protected regular program cannot be deactivated
    if (cleanId === 'regular' && validated.isActive === false) {
      throw new AppError({
        category: 'conflict',
        code: 'built-in-program-protected',
        message: 'لا يمكن تعطيل البرنامج العلاجي الأساسي (regular) للمركز.',
      });
    }

    const updatedProgram: TherapeuticProgram = {
      ...currentProgram,
      ...validated,
      name: validated.name ?? currentProgram.name,
      defaultPatientPrice: validated.defaultPatientPrice ?? currentProgram.defaultPatientPrice,
      juniorDoctorRate: validated.juniorDoctorRate ?? currentProgram.juniorDoctorRate,
      seniorDoctorRate: validated.seniorDoctorRate ?? currentProgram.seniorDoctorRate,
      id: currentProgram.id, // ID is immutable
      isBuiltIn: cleanId === 'regular' ? true : currentProgram.isBuiltIn,
      isActive: cleanId === 'regular' ? true : (validated.isActive ?? currentProgram.isActive),
    };

    const newCatalog = [...existingList];
    newCatalog[targetIndex] = updatedProgram;

    const payload = {
      items: newCatalog,
      updatedAt: new Date().toISOString(),
      updatedBy: resolvedActorName,
    };

    try {
      await updateDocument(PROGRAMS_COLLECTION, PROGRAMS_DOC_ID, payload);
    } catch {
      await createDocument(PROGRAMS_COLLECTION, payload, PROGRAMS_DOC_ID);
    }

    await recordAuditLog({
      actionType: 'تعديل برنامج علاجي',
      description: `تم تحديث بيانات وأسعار البرنامج العلاجي (${updatedProgram.name}) بواسطة ${resolvedActorName}`,
      userId: actorUid,
      userName: resolvedActorName,
      userRole: actorRole,
      details: { programId: updatedProgram.id, updates: validated },
    });

    return updatedProgram;
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Toggles the active status of a custom program.
 * Invariant: Built-in 'regular' program can NEVER be deactivated.
 */
export async function toggleProgramActive(
  programId: string,
  active: boolean,
  actorUid: string,
  actorName?: string,
  actorRole?: string
): Promise<TherapeuticProgram> {
  try {
    assertAuthenticatedActor(actorUid);
    const cleanId = programId.trim().toLowerCase();

    if (cleanId === 'regular' && !active) {
      throw new AppError({
        category: 'conflict',
        code: 'built-in-program-protected',
        message: 'لا يمكن تعطيل البرنامج العلاجي الأساسي (regular) للمركز.',
      });
    }

    return await updateProgram(cleanId, { isActive: active }, actorUid, actorName, actorRole);
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Deletes a custom clinical program.
 * Invariant: Built-in 'regular' program can NEVER be deleted.
 */
export async function deleteProgram(
  programId: string,
  actorUid: string,
  actorName?: string,
  actorRole?: string
): Promise<void> {
  try {
    assertAuthenticatedActor(actorUid);
    const resolvedActorName = actorName?.trim() || actorUid;
    const cleanId = programId.trim().toLowerCase();

    if (cleanId === 'regular') {
      throw new AppError({
        category: 'conflict',
        code: 'built-in-program-protected',
        message: 'لا يمكن حذف البرنامج العلاجي الأساسي (regular) للمركز.',
      });
    }

    const existingList = await fetchProgramCatalog();
    const targetProgram = existingList.find((p) => p.id.toLowerCase() === cleanId);

    if (!targetProgram) {
      throw new AppError({
        category: 'not-found',
        code: 'program-not-found',
        message: 'البرنامج العلاجي المطلوب حذفه غير موجود.',
      });
    }

    const updatedCatalog = existingList.filter((p) => p.id.toLowerCase() !== cleanId);

    const payload = {
      items: updatedCatalog,
      updatedAt: new Date().toISOString(),
      updatedBy: resolvedActorName,
    };

    try {
      await updateDocument(PROGRAMS_COLLECTION, PROGRAMS_DOC_ID, payload);
    } catch {
      await createDocument(PROGRAMS_COLLECTION, payload, PROGRAMS_DOC_ID);
    }

    await recordAuditLog({
      actionType: 'حذف برنامج علاجي',
      description: `تم حذف البرنامج العلاجي (${targetProgram.name}) بواسطة ${resolvedActorName}`,
      userId: actorUid,
      userName: resolvedActorName,
      userRole: actorRole,
      details: { programId: cleanId, name: targetProgram.name },
    });
  } catch (err) {
    throw normalizeError(err);
  }
}
