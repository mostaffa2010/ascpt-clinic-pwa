import React from 'react';
import { Card, CardHeader, CardTitle, CardContent } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Spinner } from '@/shared/components/ui/Spinner';
import type { DoctorDuesReport } from '../types/financeTypes';
import { Stethoscope, Award, FileText, CheckCircle2 } from 'lucide-react';

export interface DoctorDuesReportViewProps {
  report?: DoctorDuesReport;
  isLoading: boolean;
  startDate: string;
  endDate: string;
  doctorId?: string;
  onDateRangeChange: (start: string, end: string) => void;
  onDoctorFilterChange: (doctorId?: string) => void;
  doctorOptions: { value: string; label: string }[];
}

export const DoctorDuesReportView: React.FC<DoctorDuesReportViewProps> = ({
  report,
  isLoading,
  startDate,
  endDate,
  doctorId,
  onDateRangeChange,
  onDoctorFilterChange,
  doctorOptions,
}) => {
  return (
    <div className="space-y-4">
      {/* Filter Toolbar */}
      <Card className="p-4 shadow-sm bg-slate-50/50">
        <div className="flex flex-wrap items-end gap-4">
          <div className="w-full sm:w-auto">
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              من تاريخ
            </label>
            <Input
              type="date"
              value={startDate}
              onChange={(e) => onDateRangeChange(e.target.value, endDate)}
              className="bg-white"
            />
          </div>

          <div className="w-full sm:w-auto">
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              إلى تاريخ
            </label>
            <Input
              type="date"
              value={endDate}
              onChange={(e) => onDateRangeChange(startDate, e.target.value)}
              className="bg-white"
            />
          </div>

          <div className="w-full sm:w-64">
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              تصفية حسب الطبيب
            </label>
            <Select
              value={doctorId || 'all'}
              onChange={(e) =>
                onDoctorFilterChange(e.target.value === 'all' ? undefined : e.target.value)
              }
              options={[{ value: 'all', label: 'جميع الأطباء' }, ...doctorOptions]}
            />
          </div>
        </div>
      </Card>

      {/* KPI Cards */}
      {report && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Card className="p-4 bg-emerald-50/60 border-emerald-200 shadow-sm">
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-semibold text-emerald-900">
                إجمالي مستحقات الأطباء المعتمدة
              </span>
              <Award className="w-5 h-5 text-emerald-600" />
            </div>
            <div className="text-2xl font-black text-emerald-700 font-mono">
              {report.totalDues.toLocaleString('ar-EG')} <span className="text-xs">ج.م</span>
            </div>
            <span className="text-[11px] text-emerald-700/80 mt-1 block">
              محسوبة بناءً على اللقطات اللاتغييرية (Snapshots)
            </span>
          </Card>

          <Card className="p-4 bg-blue-50/60 border-blue-200 shadow-sm">
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-semibold text-blue-900">
                إجمالي جلسات العلاج الطبيعي
              </span>
              <Stethoscope className="w-5 h-5 text-blue-600" />
            </div>
            <div className="text-2xl font-black text-blue-800 font-mono">
              {report.totalSessions} <span className="text-xs font-sans">جلسة</span>
            </div>
            <span className="text-[11px] text-blue-700/80 mt-1 block">
              جلسات مدفوعة ومؤكدة خلال الفترة
            </span>
          </Card>

          <Card className="p-4 bg-purple-50/60 border-purple-200 shadow-sm">
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-semibold text-purple-900">
                إجمالي الكشوفات الأولية
              </span>
              <FileText className="w-5 h-5 text-purple-600" />
            </div>
            <div className="text-2xl font-black text-purple-800 font-mono">
              {report.totalExaminations} <span className="text-xs font-sans">كشف</span>
            </div>
            <span className="text-[11px] text-purple-700/80 mt-1 block">
              فحص طبيعي وكشف أولي
            </span>
          </Card>
        </div>
      )}

      {/* Main Report Table */}
      <Card className="shadow-sm">
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <CardTitle className="text-base font-bold text-slate-800 flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-emerald-600" />
            تفاصيل مستحقات الأطباء
          </CardTitle>
          <span className="text-xs text-slate-500 font-mono">
            {startDate} إلى {endDate}
          </span>
        </CardHeader>

        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-8 flex items-center justify-center">
              <Spinner size="lg" />
            </div>
          ) : !report || report.doctors.length === 0 ? (
            <div className="p-8 text-center text-slate-500 text-sm">
              لا توجد جلسات أو مستحقات مسجلة للأطباء في هذه الفترة المحددة.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-right text-sm">
                <thead className="bg-slate-50 text-slate-600 text-xs border-y border-slate-200">
                  <tr>
                    <th className="py-3 px-4 font-semibold">الطبيب</th>
                    <th className="py-3 px-4 font-semibold">المستوى المهني</th>
                    <th className="py-3 px-4 font-semibold text-center">عدد الجلسات</th>
                    <th className="py-3 px-4 font-semibold text-center">عدد الكشوفات</th>
                    <th className="py-3 px-4 font-semibold">تفصيل البرامج</th>
                    <th className="py-3 px-4 font-semibold font-mono">إجمالي المستحق</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {report.doctors.map((item) => (
                    <tr key={item.doctorId} className="hover:bg-slate-50/50">
                      <td className="py-3 px-4 font-bold text-slate-900">
                        {item.doctorName}
                      </td>
                      <td className="py-3 px-4">
                        <Badge
                          variant={item.seniorityLevel === 'senior' ? 'purple' : 'info'}
                          size="sm"
                        >
                          {item.seniorityLevel === 'senior' ? 'أخصائي أول (Senior)' : 'ممارس (Junior)'}
                        </Badge>
                      </td>
                      <td className="py-3 px-4 text-center font-bold font-mono">
                        {item.sessionCount}
                      </td>
                      <td className="py-3 px-4 text-center font-bold font-mono">
                        {item.examinationCount}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex flex-wrap gap-1">
                          {Object.entries(item.programBreakdown).map(([pName, pData]) => (
                            <span
                              key={pName}
                              className="inline-flex items-center gap-1 bg-slate-100 text-slate-700 text-xs px-2 py-0.5 rounded"
                            >
                              <span>{pName}:</span>
                              <strong className="font-mono">{pData.count}</strong>
                              <span className="text-[10px] text-slate-400">
                                ({pData.totalDues}ج)
                              </span>
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-bold font-mono text-emerald-700 text-base">
                        {item.totalDues.toLocaleString('ar-EG')} ج.م
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};
