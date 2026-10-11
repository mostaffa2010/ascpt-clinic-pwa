import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  aggregateDoctorDuesReport,
  aggregateMonthlyFinancialReport,
} from '@/features/finance/services/financialAggregator';
import {
  fetchDoctorDuesReport,
  fetchMonthlyFinancialReport,
} from '@/features/finance/api/financialReportsApi';
import * as transactionsApi from '@/features/finance/api/transactionsApi';
import * as expensesApi from '@/features/finance/api/expensesApi';
import type {
  FinancialTransaction,
  ClinicExpense,
} from '@/features/finance/types/financeTypes';

describe('Financial Aggregator & Reports', () => {
  const sampleTransactions: FinancialTransaction[] = [
    {
      id: 'tx_1',
      type: 'patient_payment',
      amount: 150,
      paymentMethod: 'cash',
      doctorId: 'doc-1',
      doctorName: 'د. أحمد',
      status: 'posted',
      date: '2026-05-05',
      occurredAt: '2026-05-05T10:00:00Z',
      createdAt: '2026-05-05T10:00:00Z',
      createdBy: 'u1',
      doctorDueSnapshot: {
        doctorId: 'doc-1',
        doctorName: 'د. أحمد',
        seniorityLevel: 'junior',
        rateSource: 'catalog_seniority_rate',
        programId: 'regular',
        programName: 'جلسة عادية',
        baseRate: 40,
        bodyPartsCount: 1,
        calculatedDue: 40,
        entryType: 'session',
        capturedAt: '2026-05-05T10:00:00Z',
      },
    },
    {
      id: 'tx_2',
      type: 'patient_payment',
      amount: 300,
      paymentMethod: 'contract',
      doctorId: 'doc-1',
      doctorName: 'د. أحمد',
      status: 'posted',
      date: '2026-05-06',
      occurredAt: '2026-05-06T10:00:00Z',
      createdAt: '2026-05-06T10:00:00Z',
      createdBy: 'u1',
      doctorDueSnapshot: {
        doctorId: 'doc-1',
        doctorName: 'د. أحمد',
        seniorityLevel: 'junior',
        rateSource: 'catalog_seniority_rate',
        programId: 'scoliosis',
        programName: 'برنامج الجنف',
        baseRate: 70,
        bodyPartsCount: 1,
        calculatedDue: 70,
        entryType: 'session',
        capturedAt: '2026-05-06T10:00:00Z',
      },
    },
    {
      id: 'tx_3',
      type: 'patient_payment',
      amount: 200,
      paymentMethod: 'insurance',
      doctorId: 'doc-2',
      doctorName: 'د. منى',
      status: 'posted',
      date: '2026-05-10',
      occurredAt: '2026-05-10T10:00:00Z',
      createdAt: '2026-05-10T10:00:00Z',
      createdBy: 'u1',
      doctorDueSnapshot: {
        doctorId: 'doc-2',
        doctorName: 'د. منى',
        seniorityLevel: 'senior',
        rateSource: 'custom_program_rate',
        programId: 'examination',
        programName: 'كشف أولي',
        baseRate: 100,
        bodyPartsCount: 1,
        calculatedDue: 100,
        entryType: 'examination',
        capturedAt: '2026-05-10T10:00:00Z',
      },
    },
    {
      id: 'tx_voided',
      type: 'patient_payment',
      amount: 500,
      paymentMethod: 'cash',
      doctorId: 'doc-1',
      doctorName: 'د. أحمد',
      status: 'voided', // Voided! Must not be counted
      date: '2026-05-11',
      occurredAt: '2026-05-11T10:00:00Z',
      createdAt: '2026-05-11T10:00:00Z',
      createdBy: 'u1',
      doctorDueSnapshot: {
        doctorId: 'doc-1',
        doctorName: 'د. أحمد',
        seniorityLevel: 'junior',
        rateSource: 'catalog_seniority_rate',
        programId: 'regular',
        programName: 'جلسة عادية',
        baseRate: 40,
        bodyPartsCount: 1,
        calculatedDue: 40,
        entryType: 'session',
        capturedAt: '2026-05-11T10:00:00Z',
      },
    },
  ];

  const sampleExpenses: ClinicExpense[] = [
    {
      id: 'exp_1',
      amount: 120,
      category: 'مستلزمات طبية',
      description: 'شراء كحول وجل',
      paymentMethod: 'cash',
      date: '2026-05-02',
      status: 'posted',
      occurredAt: '2026-05-02T10:00:00Z',
      createdAt: '2026-05-02T10:00:00Z',
      createdBy: 'u1',
    },
    {
      id: 'exp_2',
      amount: 80,
      category: 'بوفيه ونظافة',
      description: 'مناديل ومطهرات',
      paymentMethod: 'cash',
      date: '2026-05-04',
      status: 'posted',
      occurredAt: '2026-05-04T10:00:00Z',
      createdAt: '2026-05-04T10:00:00Z',
      createdBy: 'u1',
    },
    {
      id: 'exp_voided',
      amount: 1000,
      category: 'إيجار',
      description: 'مصروف ملغي',
      paymentMethod: 'bank',
      date: '2026-05-05',
      status: 'voided', // Must not be counted
      occurredAt: '2026-05-05T10:00:00Z',
      createdAt: '2026-05-05T10:00:00Z',
      createdBy: 'u1',
    },
  ];

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('aggregateDoctorDuesReport', () => {
    it('aggregates doctor dues across all doctors from snapshots and excludes voided records', () => {
      const report = aggregateDoctorDuesReport(sampleTransactions, {
        startDate: '2026-05-01',
        endDate: '2026-05-31',
      });

      expect(report.totalSessions).toBe(2);
      expect(report.totalExaminations).toBe(1);
      expect(report.totalDues).toBe(210); // 40 + 70 + 100
      expect(report.doctors).toHaveLength(2);

      const doc1 = report.doctors.find((d) => d.doctorId === 'doc-1');
      expect(doc1).toBeDefined();
      expect(doc1?.sessionCount).toBe(2);
      expect(doc1?.examinationCount).toBe(0);
      expect(doc1?.totalDues).toBe(110); // 40 + 70
      expect(doc1?.programBreakdown['جلسة عادية']?.count).toBe(1);
      expect(doc1?.programBreakdown['برنامج الجنف']?.count).toBe(1);

      const doc2 = report.doctors.find((d) => d.doctorId === 'doc-2');
      expect(doc2).toBeDefined();
      expect(doc2?.examinationCount).toBe(1);
      expect(doc2?.sessionCount).toBe(0);
      expect(doc2?.totalDues).toBe(100);
    });

    it('filters dues report by specific doctorId', () => {
      const report = aggregateDoctorDuesReport(sampleTransactions, {
        startDate: '2026-05-01',
        endDate: '2026-05-31',
        doctorId: 'doc-2',
      });

      expect(report.totalSessions).toBe(0);
      expect(report.totalExaminations).toBe(1);
      expect(report.totalDues).toBe(100);
      expect(report.doctors).toHaveLength(1);
      expect(report.doctors[0]?.doctorId).toBe('doc-2');
    });
  });

  describe('aggregateMonthlyFinancialReport', () => {
    it('calculates gross income, operational expenses, doctor dues, and net operational result', () => {
      const report = aggregateMonthlyFinancialReport(
        2026,
        5,
        sampleTransactions,
        sampleExpenses
      );

      // Revenue: 150 (cash) + 300 (contract) + 200 (insurance) = 650
      expect(report.grossIncome).toBe(650);
      expect(report.cashIncome).toBe(150);
      expect(report.contractIncome).toBe(300);
      expect(report.insuranceIncome).toBe(200);
      expect(report.totalPaidSessions).toBe(3);

      // Operational Expenses: 120 + 80 = 200
      expect(report.operationalExpensesTotal).toBe(200);
      expect(report.expensesByCategory['مستلزمات طبية']).toBe(120);
      expect(report.expensesByCategory['بوفيه ونظافة']).toBe(80);

      // Doctor Dues: 40 + 70 + 100 = 210
      expect(report.totalDoctorDues).toBe(210);

      // Combined Expenses: 200 + 210 = 410
      expect(report.totalCombinedExpenses).toBe(410);

      // Net Operational Margin: 650 - 410 = 240
      expect(report.netOperationalResult).toBe(240);
    });
  });

  describe('API reports delegation', () => {
    it('fetchDoctorDuesReport delegates to transactions query and aggregator', async () => {
      vi.spyOn(transactionsApi, 'fetchTransactionsByDateRange').mockResolvedValueOnce(
        sampleTransactions
      );

      const report = await fetchDoctorDuesReport({
        startDate: '2026-05-01',
        endDate: '2026-05-31',
      });

      expect(report.totalDues).toBe(210);
    });

    it('fetchMonthlyFinancialReport delegates queries and aggregator', async () => {
      vi.spyOn(transactionsApi, 'fetchTransactionsByDateRange').mockResolvedValueOnce(
        sampleTransactions
      );
      vi.spyOn(expensesApi, 'fetchExpensesByDateRange').mockResolvedValueOnce(
        sampleExpenses
      );

      const report = await fetchMonthlyFinancialReport(2026, 5);
      expect(report.netOperationalResult).toBe(240);
    });
  });
});
