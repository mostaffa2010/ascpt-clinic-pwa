import type {
  PricingSnapshot,
  PricingSource,
} from '../types/financeTypes';
import type { TherapeuticProgram } from '@/features/programs/types/programTypes';
import { BUILT_IN_REGULAR_PROGRAM } from '@/features/programs/services/fallbackRates';
import { resolvePatientProgramPrice } from '@/features/programs/services/rateEngine';

export interface CapturePricingSnapshotInput {
  programId?: string;
  catalog?: TherapeuticProgram[];
  amount?: number;
  payType?: 'cash' | 'contract' | 'insurance';
  capturedAt?: string;
}

/**
 * Pure Pricing Snapshot Generator.
 * Freezes therapeutic program catalog pricing into an immutable PricingSnapshot.
 *
 * Guarantees that future modifications to program catalog prices will never
 * retroactively rewrite or distort past financial receipts or transactions.
 */
export function capturePricingSnapshot(input: CapturePricingSnapshotInput): PricingSnapshot {
  const effectiveCatalog = input.catalog || [BUILT_IN_REGULAR_PROGRAM];
  const rawId = (input.programId || 'regular').trim().toLowerCase();
  const now = input.capturedAt || new Date().toISOString();

  const matchedProgram =
    effectiveCatalog.find(
      (p) => p.id.toLowerCase() === rawId || (p.shortName && p.shortName.toLowerCase() === rawId)
    ) ||
    effectiveCatalog.find((p) => p.id.toLowerCase() === 'regular') ||
    BUILT_IN_REGULAR_PROGRAM;

  let patientPrice: number;
  let pricingSource: PricingSource;

  if (typeof input.amount === 'number' && input.amount > 0) {
    patientPrice = input.amount;
    pricingSource =
      matchedProgram.defaultPatientPrice > 0 && input.amount === matchedProgram.defaultPatientPrice
        ? 'program_catalog'
        : 'manual_override';
  } else {
    patientPrice = resolvePatientProgramPrice(matchedProgram, input.payType || 'cash', 0);
    pricingSource = 'program_catalog';
  }

  return {
    programId: matchedProgram.id,
    programName: matchedProgram.name,
    patientPrice,
    pricingSource,
    capturedAt: now,
  };
}
