import React from 'react';
import { Card, CardHeader, CardTitle, CardContent } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { Select } from '@/shared/components/ui/Select';
import { Spinner } from '@/shared/components/ui/Spinner';
import type { MonthlyFinancialReport } from '../types/financeTypes';
import { TrendingUp, TrendingDown, DollarSign, PieChart, Users } from 'lucide-react';

export interface MonthlyReportViewProps {
  report?: MonthlyFinancialReport;
  isLoading: boolean;
  year: number;
  month: number;
  onMonthChange: (year: number, month: number) => void;
}

const MONTH_OPTIONS = [
  { value: '1', label: 'يناير' },
  { value: '2', label: 'فبراير' },
  { value: '3', label: 'مارس' },
  { value: '4', label: 'أبريل' },
  { value: '5', label: 'مايو' },
  { value: '6', label: 'يونيو' },
  { value: '7', label: 'يوليو' },
  { value: '8', label: 'أغسطس' },
  { value: '9', label: 'سبتمبر' },
  { value: '10', label: 'أكتوبر' },
  { value: '11', label: 'نوفمبر' },
  { value: '12', label: 'ديسمبر' },
];

export const MonthlyReportView: React.FC<MonthlyReportViewProps> = ({
  report,
  isLoading,
  year,
  month,
  onMonthChange,
}) => {
  const currentYear = new Date().getFullYear();
  const yearOptions = [
    { value: String(currentYear - 1), label: String(currentYear - 1) },
    { value: String(currentYear), label: String(currentYear) },
    { value: String(currentYear + 1), label: String(currentYear + 1) },
  ];

  return (
    <div className="space-y-4">
      {/* Date Selector Header */}
      <Card className="p-4 bg-slate-50/50 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-32">
              <label className="block text-xs font-semibold text-slate-600 mb-1">الشهر</label>
              <Select
                value={String(month)}
                onChange={(e) => onMonthChange(year, Number(e.target.value))}
                options={MONTH_OPTIONS}
              />
            </div>
            <div className="w-28">
              <label className="block text-xs font-semibold text-slate-600 mb-1">السنة</label>
              <Select
                value={String(year)}
                onChange={(e) => onMonthChange(Number(e.target.value), month)}
                options={yearOptions}
              />
            </div>
          </div>

          {report && (
            <div className="text-left">
              <span className="text-xs text-slate-500 block">الفترة المحاسبية</span>
              <span className="text-base font-bold text-slate-800 font-mono">
                {report.monthString}
              </span>
            </div>
          )}
        </div>
      </Card>

      {isLoading ? (
        <Card className="p-12 flex items-center justify-center">
          <Spinner size="lg" />
        </Card>
      ) : !report ? (
        <Card className="p-8 text-center text-slate-500">لا توجد بيانات لهذا الشهر.</Card>
      ) : (
        <>
          {/* Executive Overview Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card className="p-4 bg-emerald-50/60 border-emerald-200 shadow-sm">
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-semibold text-emerald-900">إجمالي الإيرادات</span>
                <DollarSign className="w-5 h-5 text-emerald-600" />
              </div>
              <div className="text-2xl font-black text-emerald-700 font-mono">
                {report.grossIncome.toLocaleString('ar-EG')} <span className="text-xs">ج.م</span>
              </div>
              <span className="text-[11px] text-emerald-700/80 mt-1 block">
                {report.totalPaidSessions} جلسة مؤكدة
              </span>
            </Card>

            <Card className="p-4 bg-rose-50/60 border-rose-200 shadow-sm">
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-semibold text-rose-900">المصروفات التشغيلية</span>
                <PieChart className="w-5 h-5 text-rose-600" />
              </div>
              <div className="text-2xl font-black text-rose-800 font-mono">
                {report.operationalExpensesTotal.toLocaleString('ar-EG')} <span className="text-xs">ج.م</span>
              </div>
              <span className="text-[11px] text-rose-700/80 mt-1 block">
                مصاريف المركز والمرافق
              </span>
            </Card>

            <Card className="p-4 bg-purple-50/60 border-purple-200 shadow-sm">
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-semibold text-purple-900">مستحقات الأطباء</span>
                <Users className="w-5 h-5 text-purple-600" />
              </div>
              <div className="text-2xl font-black text-purple-800 font-mono">
                {report.totalDoctorDues.toLocaleString('ar-EG')} <span className="text-xs">ج.م</span>
              </div>
              <span className="text-[11px] text-purple-700/80 mt-1 block">
                مكافآت ونسب الأطباء
              </span>
            </Card>

            <Card
              className={`p-4 shadow-sm border ${
                report.netOperationalResult >= 0
                  ? 'bg-blue-50/60 border-blue-200'
                  : 'bg-amber-50/60 border-amber-200'
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <span
                  className={`text-xs font-semibold ${
                    report.netOperationalResult >= 0 ? 'text-blue-900' : 'text-amber-900'
                  }`}
                >
                  النتيجة التشغيلية الصافية
                </span>
                {report.netOperationalResult >= 0 ? (
                  <TrendingUp className="w-5 h-5 text-blue-600" />
                ) : (
                  <TrendingDown className="w-5 h-5 text-amber-600" />
                )}
              </div>
              <div
                className={`text-2xl font-black font-mono ${
                  report.netOperationalResult >= 0 ? 'text-blue-800' : 'text-amber-800'
                }`}
              >
                {report.netOperationalResult.toLocaleString('ar-EG')} <span className="text-xs">ج.م</span>
              </div>
              <span className="text-[11px] text-slate-600 mt-1 block">
                الإيرادات - (المصروفات + مستحقات الأطباء)
              </span>
            </Card>
          </div>

          {/* Revenue Breakdown */}
          <Card className="shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-bold text-slate-800">
                تفصيل قنوات الإيرادات
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="border border-slate-200 p-3 rounded-lg bg-slate-50/50">
                  <span className="text-xs text-slate-500 block">مقبوضات كاش (نقدية)</span>
                  <span className="text-lg font-bold text-slate-800 font-mono">
                    {report.cashIncome.toLocaleString('ar-EG')} ج.م
                  </span>
                </div>
                <div className="border border-slate-200 p-3 rounded-lg bg-slate-50/50">
                  <span className="text-xs text-slate-500 block">متحصلات تعاقدات</span>
                  <span className="text-lg font-bold text-slate-800 font-mono">
                    {report.contractIncome.toLocaleString('ar-EG')} ج.م
                  </span>
                </div>
                <div className="border border-slate-200 p-3 rounded-lg bg-slate-50/50">
                  <span className="text-xs text-slate-500 block">مطالبات تأمين طبي</span>
                  <span className="text-lg font-bold text-slate-800 font-mono">
                    {report.insuranceIncome.toLocaleString('ar-EG')} ج.م
                  </span>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Expenses and Doctor Dues breakdown side by side */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Expenses by Category */}
            <Card className="shadow-sm">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-bold text-slate-800">
                  المصروفات التشغيلية حسب البند
                </CardTitle>
              </CardHeader>
              <CardContent>
                {Object.keys(report.expensesByCategory).length === 0 ? (
                  <p className="text-xs text-slate-400 py-4 text-center">
                    لا توجد مصروفات مسجلة لهذا الشهر.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {Object.entries(report.expensesByCategory).map(([cat, amount]) => (
                      <div
                        key={cat}
                        className="flex items-center justify-between p-2 rounded-md bg-slate-50 border border-slate-100 text-sm"
                      >
                        <span className="font-medium text-slate-700">{cat}</span>
                        <span className="font-bold font-mono text-slate-900">
                          {amount.toLocaleString('ar-EG')} ج.م
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Doctor Remuneration Breakdown */}
            <Card className="shadow-sm">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-bold text-slate-800">
                  مستحقات الأطباء لشهر {report.monthString}
                </CardTitle>
              </CardHeader>
              <CardContent>
                {report.doctorDuesBreakdown.length === 0 ? (
                  <p className="text-xs text-slate-400 py-4 text-center">
                    لا توجد مستحقات مسجلة للأطباء لهذا الشهر.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {report.doctorDuesBreakdown.map((doc) => (
                      <div
                        key={doc.doctorId}
                        className="flex items-center justify-between p-2 rounded-md bg-slate-50 border border-slate-100 text-sm"
                      >
                        <div>
                          <span className="font-medium text-slate-800 ml-2">{doc.doctorName}</span>
                          <Badge variant="neutral" size="sm">
                            {doc.sessionCount} جلسة | {doc.examinationCount} كشف
                          </Badge>
                        </div>
                        <span className="font-bold font-mono text-emerald-700">
                          {doc.totalDues.toLocaleString('ar-EG')} ج.م
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
};
