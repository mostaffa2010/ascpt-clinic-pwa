import type {
  FinancialTransaction,
  ClinicExpense,
  CashHandoff,
  CashDrawerSummary,
} from '../types/financeTypes';

/**
 * Pure Daily Cash Drawer Calculator.
 * Computes physical drawer cash and daily reconciliation totals.
 *
 * Rules:
 * - Cash payments increase physical drawer cash.
 * - Non-cash payments (contract/insurance) represent revenue but do NOT increase physical drawer cash.
 * - Cash expenses reduce physical drawer cash.
 * - Non-cash expenses (bank/other) represent operational expenses but do NOT reduce physical drawer cash.
 * - Voided transactions and voided expenses are strictly excluded from calculations.
 */
export function calculateDailyCashDrawer(
  date: string,
  transactions: FinancialTransaction[],
  expenses: ClinicExpense[],
  handoff?: CashHandoff | null
): CashDrawerSummary {
  const activeTx = transactions.filter(
    (t) => t.date === date && t.status === 'posted'
  );

  let cashPayments = 0;
  let contractPayments = 0;
  let insurancePayments = 0;
  let cashInsuranceSettlements = 0;
  let nonCashInsuranceSettlements = 0;

  for (const tx of activeTx) {
    if (tx.type === 'patient_payment') {
      if (tx.paymentMethod === 'cash') {
        cashPayments += tx.amount;
      } else if (tx.paymentMethod === 'contract') {
        contractPayments += tx.amount;
      } else if (tx.paymentMethod === 'insurance') {
        insurancePayments += tx.amount;
      }
    } else if (tx.type === 'insurance_settlement') {
      if (tx.paymentMethod === 'cash') {
        cashInsuranceSettlements += tx.amount;
      } else {
        nonCashInsuranceSettlements += tx.amount;
      }
    }
  }

  const activeExp = expenses.filter(
    (e) => e.date === date && e.status === 'posted'
  );

  let cashExpenses = 0;
  for (const exp of activeExp) {
    if (exp.paymentMethod === 'cash') {
      cashExpenses += exp.amount;
    }
  }

  const expectedCash = cashPayments + cashInsuranceSettlements - cashExpenses;

  return {
    date,
    cashPayments,
    cashExpenses,
    expectedCash,
    contractPayments,
    insurancePayments,
    cashInsuranceSettlements,
    nonCashInsuranceSettlements,
    totalTransactionsCount: activeTx.length,
    handoffStatus: handoff ? 'handed_over' : 'open',
    handoff: handoff || undefined,
  };
}
