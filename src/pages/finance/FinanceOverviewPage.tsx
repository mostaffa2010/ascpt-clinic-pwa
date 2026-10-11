import React, { useState, useMemo } from 'react';
import { PageContainer } from '@/shared/components/layout/PageContainer';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { useStaffList } from '@/features/administration/hooks/useStaff';
import {
  useDailyCashDrawer,
  useExpenses,
  useDoctorDuesReport,
  useMonthlyFinancialReport,
  useVoidExpense,
} from '@/features/finance/hooks/useFinance';
import { CashDrawerCard } from '@/features/finance/components/CashDrawerCard';
import { CashHandoffModal } from '@/features/finance/components/CashHandoffModal';
import { ExpensesTable } from '@/features/finance/components/ExpensesTable';
import { ExpenseModal } from '@/features/finance/components/ExpenseModal';
import { DoctorDuesReportView } from '@/features/finance/components/DoctorDuesReportView';
import { MonthlyReportView } from '@/features/finance/components/MonthlyReportView';
import { VoidConfirmModal } from '@/features/finance/components/VoidConfirmModal';
import type { ClinicExpense } from '@/features/finance/types/financeTypes';
import {
  Wallet,
  Receipt,
  Award,
  BarChart3,
  PlusCircle,
} from 'lucide-react';

export const FinanceOverviewPage: React.FC = () => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const isDoctor = user?.role === 'doctor';
  const isReceptionist = user?.role === 'receptionist';

  // Available tabs depending on role
  type TabKey = 'drawer' | 'expenses' | 'doctor_dues' | 'monthly';
  const defaultTab: TabKey = isDoctor && !isAdmin ? 'doctor_dues' : 'drawer';
  const [activeTab, setActiveTab] = useState<TabKey>(defaultTab);

  const todayStr = useMemo(() => new Date().toISOString().split('T')[0]!, []);
  const currentYear = useMemo(() => new Date().getFullYear(), []);
  const currentMonth = useMemo(() => new Date().getMonth() + 1, []);
  const firstDayOfMonthStr = useMemo(
    () => `${currentYear}-${String(currentMonth).padStart(2, '0')}-01`,
    [currentYear, currentMonth]
  );

  // Cash Drawer tab state
  const [drawerDate, setDrawerDate] = useState<string>(todayStr);
  const [isHandoffModalOpen, setIsHandoffModalOpen] = useState(false);

  // Expenses tab state
  const [expensesStartDate, setExpensesStartDate] = useState<string>(firstDayOfMonthStr);
  const [expensesEndDate, setExpensesEndDate] = useState<string>(todayStr);
  const [isExpenseModalOpen, setIsExpenseModalOpen] = useState(false);
  const [voidExpenseTarget, setVoidExpenseTarget] = useState<ClinicExpense | null>(null);

  // Doctor Dues tab state
  const [duesStartDate, setDuesStartDate] = useState<string>(firstDayOfMonthStr);
  const [duesEndDate, setDuesEndDate] = useState<string>(todayStr);
  const [selectedDoctorId, setSelectedDoctorId] = useState<string | undefined>(
    isDoctor && !isAdmin ? user?.uid : undefined
  );

  // Monthly Report tab state
  const [reportYear, setReportYear] = useState<number>(currentYear);
  const [reportMonth, setReportMonth] = useState<number>(currentMonth);

  // Queries
  const { data: drawerData, isLoading: isDrawerLoading } = useDailyCashDrawer(drawerDate);
  const { data: expensesData, isLoading: isExpensesLoading } = useExpenses(
    expensesStartDate,
    expensesEndDate
  );
  const { data: doctorDuesData, isLoading: isDoctorDuesLoading } = useDoctorDuesReport({
    startDate: duesStartDate,
    endDate: duesEndDate,
    doctorId: selectedDoctorId,
  });
  const { data: monthlyData, isLoading: isMonthlyLoading } = useMonthlyFinancialReport(
    reportYear,
    reportMonth
  );

  // Doctors list for filtering
  const { data: staffList } = useStaffList({ role: 'doctor', activeOnly: true });
  const doctorOptions = useMemo(() => {
    if (!staffList) return [];
    return staffList.map((d) => ({ value: d.uid, label: d.name }));
  }, [staffList]);

  // Mutations
  const voidExpenseMutation = useVoidExpense();

  const handleConfirmVoidExpense = async (reason: string) => {
    if (!voidExpenseTarget) return;
    await voidExpenseMutation.mutateAsync({
      expenseId: voidExpenseTarget.id,
      reason,
    });
    setVoidExpenseTarget(null);
  };

  return (
    <PageContainer>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
              الإدارة المالية والحسابات
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              إدارة درج النقدية اليومي، المصروفات التشغيلية، ومستحقات الأطباء بلقطات غير قابلة للتغيير
            </p>
          </div>

          <div className="flex items-center gap-2">
            {(isAdmin || isReceptionist) && (
              <Button
                variant="primary"
                size="md"
                className="gap-2"
                onClick={() => setIsExpenseModalOpen(true)}
              >
                <PlusCircle className="w-4 h-4" />
                تسجيل مصروف جديد
              </Button>
            )}
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="flex border-b border-slate-200 gap-2 overflow-x-auto">
          {(isAdmin || isReceptionist) && (
            <button
              type="button"
              onClick={() => setActiveTab('drawer')}
              className={`flex items-center gap-2 py-3 px-4 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap ${
                activeTab === 'drawer'
                  ? 'border-emerald-600 text-emerald-700 bg-emerald-50/40 rounded-t-lg'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <Wallet className="w-4 h-4" />
              درج النقدية واليومية
            </button>
          )}

          {(isAdmin || isReceptionist) && (
            <button
              type="button"
              onClick={() => setActiveTab('expenses')}
              className={`flex items-center gap-2 py-3 px-4 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap ${
                activeTab === 'expenses'
                  ? 'border-emerald-600 text-emerald-700 bg-emerald-50/40 rounded-t-lg'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <Receipt className="w-4 h-4" />
              المصروفات التشغيلية
            </button>
          )}

          {(isAdmin || isDoctor) && (
            <button
              type="button"
              onClick={() => setActiveTab('doctor_dues')}
              className={`flex items-center gap-2 py-3 px-4 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap ${
                activeTab === 'doctor_dues'
                  ? 'border-emerald-600 text-emerald-700 bg-emerald-50/40 rounded-t-lg'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <Award className="w-4 h-4" />
              مستحقات الأطباء
            </button>
          )}

          {isAdmin && (
            <button
              type="button"
              onClick={() => setActiveTab('monthly')}
              className={`flex items-center gap-2 py-3 px-4 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap ${
                activeTab === 'monthly'
                  ? 'border-emerald-600 text-emerald-700 bg-emerald-50/40 rounded-t-lg'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <BarChart3 className="w-4 h-4" />
              التقرير المالي الشهري
            </button>
          )}
        </div>

        {/* Tab 1: Cash Drawer */}
        {activeTab === 'drawer' && (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <span className="text-xs font-semibold text-slate-600">اختر تاريخ الوردية:</span>
              <Input
                type="date"
                value={drawerDate}
                onChange={(e) => setDrawerDate(e.target.value)}
                className="w-auto bg-white"
              />
            </div>

            <CashDrawerCard
              drawer={drawerData}
              isLoading={isDrawerLoading}
              onOpenHandoffModal={() => setIsHandoffModalOpen(true)}
              canManageCash={isAdmin || isReceptionist}
            />
          </div>
        )}

        {/* Tab 2: Expenses */}
        {activeTab === 'expenses' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-4 bg-slate-50 p-3 rounded-lg border border-slate-200">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-600">من تاريخ:</span>
                <Input
                  type="date"
                  value={expensesStartDate}
                  onChange={(e) => setExpensesStartDate(e.target.value)}
                  className="bg-white"
                />
              </div>

              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-600">إلى تاريخ:</span>
                <Input
                  type="date"
                  value={expensesEndDate}
                  onChange={(e) => setExpensesEndDate(e.target.value)}
                  className="bg-white"
                />
              </div>
            </div>

            <ExpensesTable
              expenses={expensesData}
              isLoading={isExpensesLoading}
              canManageExpenses={isAdmin || isReceptionist}
              onVoidExpense={(expense) => setVoidExpenseTarget(expense)}
            />
          </div>
        )}

        {/* Tab 3: Doctor Dues */}
        {activeTab === 'doctor_dues' && (
          <DoctorDuesReportView
            report={doctorDuesData}
            isLoading={isDoctorDuesLoading}
            startDate={duesStartDate}
            endDate={duesEndDate}
            doctorId={selectedDoctorId}
            onDateRangeChange={(start, end) => {
              setDuesStartDate(start);
              setDuesEndDate(end);
            }}
            onDoctorFilterChange={(docId) => setSelectedDoctorId(docId)}
            doctorOptions={doctorOptions}
          />
        )}

        {/* Tab 4: Monthly Report */}
        {activeTab === 'monthly' && (
          <MonthlyReportView
            report={monthlyData}
            isLoading={isMonthlyLoading}
            year={reportYear}
            month={reportMonth}
            onMonthChange={(y, m) => {
              setReportYear(y);
              setReportMonth(m);
            }}
          />
        )}

        {/* Modals */}
        {drawerData && (
          <CashHandoffModal
            isOpen={isHandoffModalOpen}
            onClose={() => setIsHandoffModalOpen(false)}
            date={drawerData.date}
            expectedCash={drawerData.expectedCash}
            initialActualCash={drawerData.handoff?.actualCash}
            initialNotes={drawerData.handoff?.notes}
          />
        )}

        <ExpenseModal
          isOpen={isExpenseModalOpen}
          onClose={() => setIsExpenseModalOpen(false)}
          defaultDate={drawerDate}
        />

        {voidExpenseTarget && (
          <VoidConfirmModal
            isOpen={Boolean(voidExpenseTarget)}
            onClose={() => setVoidExpenseTarget(null)}
            title="إلغاء مصروف تشغيلي"
            targetName={`${voidExpenseTarget.description} (${voidExpenseTarget.amount} ج.م)`}
            onConfirm={handleConfirmVoidExpense}
            isLoading={voidExpenseMutation.isPending}
          />
        )}
      </div>
    </PageContainer>
  );
};
