import { normalizeError } from '@/shared/lib/errors';
import { fetchTransactionsByDateRange } from './transactionsApi';
import { fetchExpensesByDateRange } from './expensesApi';
import { fetchCashHandoffForDate } from './cashHandoffApi';
import { calculateDailyCashDrawer } from '../services/cashDrawerCalculator';
import {
  aggregateDoctorDuesReport,
  aggregateMonthlyFinancialReport,
} from '../services/financialAggregator';
import type {
  CashDrawerSummary,
  DoctorDuesReport,
  MonthlyFinancialReport,
} from '../types/financeTypes';

/**
 * Fetches the daily cash drawer calculation, combining payments, expenses, and custody handoff.
 */
export async function fetchDailyCashDrawer(date: string): Promise<CashDrawerSummary> {
  try {
    const [transactions, expenses, handoff] = await Promise.all([
      fetchTransactionsByDateRange(date, date),
      fetchExpensesByDateRange(date, date),
      fetchCashHandoffForDate(date),
    ]);

    return calculateDailyCashDrawer(
      date,
      transactions,
      expenses,
      handoff
    );
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Fetches and calculates doctor dues report for a specified date range and optional doctorId filter.
 * Relies exclusively on immutable doctorDueSnapshots captured in transactions.
 */
export async function fetchDoctorDuesReport(options: {
  startDate: string;
  endDate: string;
  doctorId?: string;
}): Promise<DoctorDuesReport> {
  try {
    const transactions = await fetchTransactionsByDateRange(
      options.startDate,
      options.endDate
    );

    return aggregateDoctorDuesReport(transactions, options);
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Fetches and calculates the comprehensive monthly financial report.
 * Combines gross revenue (cash, contract, insurance), expenses by category,
 * doctor dues from immutable snapshots, and net operational profit/loss.
 */
export async function fetchMonthlyFinancialReport(
  year: number,
  month: number
): Promise<MonthlyFinancialReport> {
  try {
    const monthPad = String(month).padStart(2, '0');
    const startDate = `${year}-${monthPad}-01`;
    const lastDay = new Date(year, month, 0).getDate();
    const endDate = `${year}-${monthPad}-${String(lastDay).padStart(2, '0')}`;

    const [transactions, expenses] = await Promise.all([
      fetchTransactionsByDateRange(startDate, endDate),
      fetchExpensesByDateRange(startDate, endDate),
    ]);

    return aggregateMonthlyFinancialReport(year, month, transactions, expenses);
  } catch (err) {
    throw normalizeError(err);
  }
}
