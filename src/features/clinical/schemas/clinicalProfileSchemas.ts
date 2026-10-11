/**
 * ASCPT 2.0 Patient Clinical Profile (clinicalSheet) Zod Schemas & Normalization
 */

import { z } from 'zod';
import type {
  ClinicalProfile,
  ClinicalProgramType,
} from '../types/clinicalProfileTypes';
import { clinicalProgramTypes } from './clinicalSessionSchemas';

export const clinicalProfileSchema = z.object({
  diagnosis: z.string().min(1, 'التشخيص الطبي مطلوب').max(500, 'التشخيص لا يتجاوز 500 حرف'),
  affectedArea: z.string().max(200).optional(),
  programType: z.enum(clinicalProgramTypes),
  modalities: z.array(z.string()),
  procedures: z.array(z.string()),
  exercises: z.array(z.string()),
  exerciseDetails: z.string().max(2000).optional(),
  plannedSessions: z.union([z.number(), z.string()]).optional(),
  doctorNotes: z.string().max(2000).optional(),
});

export type ClinicalProfileFormValues = z.infer<typeof clinicalProfileSchema>;

export function normalizeClinicalProfile(raw: unknown): ClinicalProfile | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }

  const data = raw as Record<string, unknown>;

  let programType: ClinicalProgramType = 'regular';
  const rawProg = String(data.programType || '').toLowerCase();
  if (clinicalProgramTypes.includes(rawProg as ClinicalProgramType)) {
    programType = rawProg as ClinicalProgramType;
  }

  return {
    diagnosis: String(data.diagnosis || '').trim(),
    affectedArea: typeof data.affectedArea === 'string' ? data.affectedArea.trim() : undefined,
    programType,
    modalities: Array.isArray(data.modalities) ? data.modalities.map(String) : [],
    procedures: Array.isArray(data.procedures) ? data.procedures.map(String) : [],
    exercises: Array.isArray(data.exercises) ? data.exercises.map(String) : [],
    exerciseDetails: typeof data.exerciseDetails === 'string' ? data.exerciseDetails : undefined,
    plannedSessions: typeof data.plannedSessions === 'number' || typeof data.plannedSessions === 'string' ? data.plannedSessions : undefined,
    doctorNotes: typeof data.doctorNotes === 'string' ? data.doctorNotes : undefined,
    lastUpdated: typeof data.lastUpdated === 'string' ? data.lastUpdated : undefined,
    updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : undefined,
  };
}
