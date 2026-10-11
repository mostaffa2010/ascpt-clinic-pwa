import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { CashDrawerCard } from '@/features/finance/components/CashDrawerCard';
import { ExpensesTable } from '@/features/finance/components/ExpensesTable';
import { FinanceOverviewPage } from '@/pages/finance/FinanceOverviewPage';
import type { CashDrawerSummary, ClinicExpense } from '@/features/finance/types/financeTypes';

let mockCurrentUser = {
  uid: 'u-admin',
  displayName: 'مدير العيادة',
  email: 'admin@ascpt.com',
  role: 'admin',
};

vi.mock('@/features/auth/hooks/useAuth', () => ({
  useAuth: () => ({
    user: mockCurrentUser,
    isAuthenticated: true,
  }),
}));

vi.mock('@/features/administration/hooks/useStaff', () => ({
  useStaffList: () => ({
    data: [
      { uid: 'doc-1', name: 'د. مصطفى حسام', role: 'doctor' },
      { uid: 'doc-2', name: 'د. سارة عادل', role: 'doctor' },
    ],
    isLoading: false,
  }),
}));

vi.mock('@/features/finance/hooks/useFinance', () => ({
  useDailyCashDrawer: () => ({
    data: {
      date: '2026-05-20',
      cashPayments: 1200,
      cashExpenses: 200,
      expectedCash: 1000,
      contractPayments: 500,
      insurancePayments: 300,
      totalTransactionsCount: 8,
      handoffStatus: 'open',
    },
    isLoading: false,
  }),
  useExpenses: () => ({
    data: [],
    isLoading: false,
  }),
  useDoctorDuesReport: () => ({
    data: {
      startDate: '2026-05-01',
      endDate: '2026-05-31',
      totalSessions: 10,
      totalExaminations: 2,
      totalDues: 850,
      doctors: [],
    },
    isLoading: false,
  }),
  useMonthlyFinancialReport: () => ({
    data: {
      year: 2026,
      month: 5,
      monthString: '2026-05',
      grossIncome: 10000,
      cashIncome: 6000,
      contractIncome: 2500,
      insuranceIncome: 1500,
      totalPaidSessions: 50,
      operationalExpensesTotal: 3000,
      expensesByCategory: {},
      totalDoctorDues: 4000,
      doctorDuesBreakdown: [],
      totalCombinedExpenses: 7000,
      netOperationalResult: 3000,
    },
    isLoading: false,
  }),
  useVoidExpense: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
  useCreateExpense: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
  useRecordCashHandoff: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
}));

describe('Finance UI Components & RBAC Scoping', () => {
  beforeEach(() => {
    mockCurrentUser = {
      uid: 'u-admin',
      displayName: 'مدير العيادة',
      email: 'admin@ascpt.com',
      role: 'admin',
    };
  });

  describe('CashDrawerCard Component', () => {
    it('renders open cash drawer metrics with expected cash', () => {
      const summary: CashDrawerSummary = {
        date: '2026-05-20',
        cashPayments: 1500,
        cashExpenses: 300,
        expectedCash: 1200,
        contractPayments: 400,
        insurancePayments: 200,
        totalTransactionsCount: 6,
        handoffStatus: 'open',
      };

      render(
        <CashDrawerCard
          drawer={summary}
          isLoading={false}
          onOpenHandoffModal={vi.fn()}
        />
      );

      expect(screen.getByText('حركة درج النقدية والعهدة اليومية')).toBeInTheDocument();
      expect(screen.getByText('الدرج مفتوح (قيد التشغيل)')).toBeInTheDocument();
      expect(screen.getByText(/١٬٢٠٠/)).toBeInTheDocument(); // 1,200 in ar-EG
      expect(screen.getByText('تسليم عهدة الوردية')).toBeInTheDocument();
    });

    it('renders handed over status and discrepancy badge', () => {
      const summary: CashDrawerSummary = {
        date: '2026-05-20',
        cashPayments: 1000,
        cashExpenses: 200,
        expectedCash: 800,
        contractPayments: 0,
        insurancePayments: 0,
        totalTransactionsCount: 4,
        handoffStatus: 'handed_over',
        handoff: {
          id: '2026-05-20',
          date: '2026-05-20',
          expectedCash: 800,
          actualCash: 800,
          difference: 0,
          handedBy: 'أحمد',
          handedByUid: 'u-1',
          time: '21:30',
          handedAt: '2026-05-20T21:30:00Z',
          status: 'confirmed',
        },
      };

      render(
        <CashDrawerCard
          drawer={summary}
          isLoading={false}
          onOpenHandoffModal={vi.fn()}
        />
      );

      expect(screen.getByText('تم تسليم الوردية')).toBeInTheDocument();
      expect(screen.getByText('مطابق')).toBeInTheDocument();
      expect(screen.getByText('أحمد')).toBeInTheDocument();
    });
  });

  describe('ExpensesTable Component', () => {
    it('renders empty placeholder when no expenses exist', () => {
      render(
        <ExpensesTable
          expenses={[]}
          isLoading={false}
          onVoidExpense={vi.fn()}
        />
      );

      expect(
        screen.getByText('لا توجد مصروفات مسجلة في هذه الفترة المحددة.')
      ).toBeInTheDocument();
    });

    it('renders expense list with void button and voided badge', () => {
      const sampleExpenses: ClinicExpense[] = [
        {
          id: 'exp-1',
          amount: 150,
          category: 'مستلزمات طبية',
          description: 'شراء كحول طبي',
          paymentMethod: 'cash',
          date: '2026-05-20',
          status: 'posted',
          occurredAt: '2026-05-20T10:00:00Z',
          createdAt: '2026-05-20T10:00:00Z',
          createdBy: 'u-admin',
          createdByName: 'مدير العيادة',
        },
        {
          id: 'exp-2',
          amount: 300,
          category: 'صيانة',
          description: 'صيانة سير كهربائي',
          paymentMethod: 'bank',
          date: '2026-05-20',
          status: 'voided',
          voidReason: 'سداد ملغي',
          occurredAt: '2026-05-20T11:00:00Z',
          createdAt: '2026-05-20T11:00:00Z',
          createdBy: 'u-admin',
        },
      ];

      render(
        <ExpensesTable
          expenses={sampleExpenses}
          isLoading={false}
          onVoidExpense={vi.fn()}
        />
      );

      expect(screen.getByText('شراء كحول طبي')).toBeInTheDocument();
      expect(screen.getByText('معتمد')).toBeInTheDocument();
      expect(screen.getByText('إلغاء')).toBeInTheDocument();

      expect(screen.getByText('صيانة سير كهربائي')).toBeInTheDocument();
      expect(screen.getByText('ملغي')).toBeInTheDocument();
      expect(screen.getByText('سبب الإلغاء: سداد ملغي')).toBeInTheDocument();
    });
  });

  describe('FinanceOverviewPage RBAC Scoping', () => {
    it('renders all four tabs for Admin user', () => {
      mockCurrentUser = {
        uid: 'u-admin',
        displayName: 'مدير العيادة',
        email: 'admin@ascpt.com',
        role: 'admin',
      };

      render(
        <MemoryRouter>
          <FinanceOverviewPage />
        </MemoryRouter>
      );

      expect(screen.getByText('درج النقدية واليومية')).toBeInTheDocument();
      expect(screen.getByText('المصروفات التشغيلية')).toBeInTheDocument();
      expect(screen.getByText('مستحقات الأطباء')).toBeInTheDocument();
      expect(screen.getByText('التقرير المالي الشهري')).toBeInTheDocument();
    });

    it('renders only drawer and expenses tabs for Receptionist user', () => {
      mockCurrentUser = {
        uid: 'u-reception',
        displayName: 'موظف الاستقبال',
        email: 'reception@ascpt.com',
        role: 'receptionist',
      };

      render(
        <MemoryRouter>
          <FinanceOverviewPage />
        </MemoryRouter>
      );

      expect(screen.getByText('درج النقدية واليومية')).toBeInTheDocument();
      expect(screen.getByText('المصروفات التشغيلية')).toBeInTheDocument();
      expect(screen.queryByText('التقرير المالي الشهري')).not.toBeInTheDocument();
      expect(screen.queryByText('مستحقات الأطباء')).not.toBeInTheDocument();
    });

    it('renders only Doctor Dues tab for Doctor user', () => {
      mockCurrentUser = {
        uid: 'u-doc',
        displayName: 'د. مصطفى',
        email: 'doctor@ascpt.com',
        role: 'doctor',
      };

      render(
        <MemoryRouter>
          <FinanceOverviewPage />
        </MemoryRouter>
      );

      expect(screen.getByText('مستحقات الأطباء')).toBeInTheDocument();
      expect(screen.queryByText('درج النقدية واليومية')).not.toBeInTheDocument();
      expect(screen.queryByText('المصروفات التشغيلية')).not.toBeInTheDocument();
      expect(screen.queryByText('التقرير المالي الشهري')).not.toBeInTheDocument();
    });
  });
});
