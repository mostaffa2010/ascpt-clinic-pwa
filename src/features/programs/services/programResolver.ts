import type {
  TherapeuticProgram,
  ResolvedSessionProgram,
} from '../types/programTypes';

export interface ResolveSessionProgramInput {
  session?: {
    sessionPricingType?: string;
    programType?: string;
    programId?: string;
    program?: string;
    isSpecial?: boolean;
    notes?: string;
  } | null;
  patient?: {
    clinicalProgram?: string;
    programType?: string;
    clinicalSheet?: {
      programType?: string;
      diagnosis?: string;
    };
    affectedArea?: string;
  } | null;
  catalog?: TherapeuticProgram[];
}

/**
 * Normalizes legacy Arabic program aliases and aliases like pediatric.
 */
function normalizeProgramAlias(raw: string): string {
  const clean = raw.trim().toLowerCase();
  if (clean === 'pediatric' || clean === 'أطفال') return 'quadriplegia';
  if (clean === 'general' || clean === 'عادي' || clean === 'عظام') return 'regular';
  if (clean === 'اعوجاج' || clean === 'جنف') return 'scoliosis';
  if (clean === 'شلل نصفي' || clean === 'تأهيل عصبي') return 'hemiplegia';
  return clean;
}

/**
 * Finds a program definition in catalog by ID, shortName, or name.
 */
function findInCatalog(slugOrName: string, catalog?: TherapeuticProgram[]): TherapeuticProgram | undefined {
  if (!catalog || catalog.length === 0) return undefined;
  const q = slugOrName.toLowerCase();
  return catalog.find(
    (p) =>
      p.id.toLowerCase() === q ||
      (p.shortName && p.shortName.toLowerCase() === q) ||
      p.name.toLowerCase() === q
  );
}

/**
 * Pure Program Resolution Service for Clinical Sessions.
 * Evaluates session and patient medical documentation to determine the applicable therapeutic program:
 * 1. Explicit session pricing type / program type
 * 2. Patient profile clinical program assignment
 * 3. Diagnostic keyword scan on clinical sheet diagnosis, affected area, and session notes
 * 4. Special session flag
 * 5. Final fallback to protected built-in "regular"
 */
export function resolveSessionProgram(input: ResolveSessionProgramInput): ResolvedSessionProgram {
  const session = input.session;
  const patient = input.patient;
  const catalog = input.catalog;

  // 1. Session explicit program or pricing type
  if (session) {
    if (session.sessionPricingType && session.sessionPricingType.trim().length > 0) {
      const normalized = normalizeProgramAlias(session.sessionPricingType);
      if (normalized !== 'regular') {
        const match = findInCatalog(normalized, catalog);
        return {
          programId: match ? match.id : normalized,
          source: 'session_pricing_type',
        };
      }
    }

    const rawProg = session.programId || session.programType || session.program;
    if (rawProg && rawProg.trim().length > 0) {
      const normalized = normalizeProgramAlias(rawProg);
      if (normalized !== 'regular') {
        const match = findInCatalog(normalized, catalog);
        return {
          programId: match ? match.id : normalized,
          source: 'session_program_type',
        };
      }
    }
  }

  // 2. Patient assigned program
  if (patient) {
    const rawPatientProg =
      patient.clinicalProgram || patient.programType || patient.clinicalSheet?.programType;
    if (rawPatientProg && rawPatientProg.trim().length > 0) {
      const normalized = normalizeProgramAlias(rawPatientProg);
      if (normalized !== 'regular') {
        const match = findInCatalog(normalized, catalog);
        return {
          programId: match ? match.id : normalized,
          source: 'patient_program_type',
        };
      }
    }

    // 3. Diagnostic keyword scan
    const diagText = (
      (patient.clinicalSheet?.diagnosis || '') +
      ' ' +
      (patient.affectedArea || '') +
      ' ' +
      (session?.notes || '')
    ).toLowerCase();

    if (diagText.includes('scoliosis') || diagText.includes('اعوجاج') || diagText.includes('جنف')) {
      return { programId: 'scoliosis', source: 'diagnosis_keyword' };
    }

    if (
      diagText.includes('hemiplegia') ||
      diagText.includes('شلل نصفي') ||
      diagText.includes('جلطة')
    ) {
      return { programId: 'hemiplegia', source: 'diagnosis_keyword' };
    }

    if (
      diagText.includes('quadriplegia') ||
      diagText.includes('pediatric') ||
      diagText.includes('شلل رباعي') ||
      diagText.includes('أطفال') ||
      diagText.includes('ضمور')
    ) {
      return { programId: 'quadriplegia', source: 'diagnosis_keyword' };
    }
  }

  // 4. Special session
  if (session?.isSpecial) {
    return { programId: 'special', source: 'special_session' };
  }

  // 5. Ultimate Fallback to protected built-in "regular"
  return { programId: 'regular', source: 'regular_fallback' };
}
