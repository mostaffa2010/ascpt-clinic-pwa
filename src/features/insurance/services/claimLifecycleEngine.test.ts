import { describe, expect, it } from 'vitest';
import { generateClaimCode } from './claimBatchingService';
import { applySettlementDeltaToClaim } from './claimLifecycleEngine';
import type { InsuranceClaim } from '../types/insuranceClaimTypes';
import type { InsuranceSettlement } from '../types/insuranceSettlementTypes';

const baseClaim: InsuranceClaim = {
  id: 'claim_1',
  claimCode: 'CLM-2610-01',
  companyName: 'Test Insurance',
  startDate: '2026-10-01',
  endDate: '2026-10-31',
  claimDate: '2026-10-10',
  totalPatients: 1,
  totalSessions: 10,
  totalAmount: 1000,
  settledAmount: 0,
  deductions: 0,
  remainingAmount: 1000,
  status: 'approved',
  patientsData: [],
  createdAt: '2026-10-10T00:00:00.000Z',
  createdBy: 'user_1',
  settlementIds: [],
};

const settlement: InsuranceSettlement = {
  id: 'set_1',
  claimId: baseClaim.id,
  claimCode: baseClaim.claimCode,
  companyName: baseClaim.companyName,
  claimPeriod: '2026-10',
  settlementDate: '2026-10-11',
  paymentMethod: 'bank',
  grossAmount: 600,
  deductions: 50,
  netAmount: 550,
  status: 'posted',
  financialTransactionId: 'tx_1',
  createdAt: '2026-10-11T00:00:00.000Z',
  createdBy: 'user_2',
};

describe('insurance settlement concurrency primitives', () => {
  it('preserves extended claim-code sequences beyond 99', () => {
    expect(generateClaimCode('2026-10-10', 99)).toBe('CLM-2610-99');
    expect(generateClaimCode('2026-10-10', 100)).toBe('CLM-2610-100');
    expect(generateClaimCode('2026-10-10', 123)).toBe('CLM-2610-123');
  });

  it('adds a settlement delta without losing the claim balance invariant', () => {
    const next = applySettlementDeltaToClaim(baseClaim, settlement, 'add');

    expect(next.settledAmount).toBe(550);
    expect(next.deductions).toBe(50);
    expect(next.remainingAmount).toBe(400);
    expect(next.status).toBe('partially_settled');
    expect(next.settlementIds).toEqual(['set_1']);
  });

  it('removes a settlement delta without allowing negative balances', () => {
    const settledClaim: InsuranceClaim = {
      ...baseClaim,
      settledAmount: 550,
      deductions: 50,
      remainingAmount: 400,
      status: 'partially_settled',
      settlementIds: ['set_1'],
      settledDate: settlement.settlementDate,
    };

    const restored = applySettlementDeltaToClaim(settledClaim, settlement, 'remove');

    expect(restored.settledAmount).toBe(0);
    expect(restored.deductions).toBe(0);
    expect(restored.remainingAmount).toBe(1000);
    expect(restored.status).toBe('approved');
    expect(restored.settlementIds).toEqual([]);
  });
});
