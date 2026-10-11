import { Link } from 'react-router-dom';
import type { StaffProfile } from '../types/staffTypes';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';

export interface DoctorTableProps {
  doctors: StaffProfile[];
}

export function DoctorTable({ doctors }: DoctorTableProps) {
  const getShiftLabel = (shift?: string) => {
    switch (shift) {
      case 'sat_mon_wed':
        return 'السبت / الاثنين / الأربعاء';
      case 'sun_tue_thu':
        return 'الأحد / الثلاثاء / الخميس';
      case 'all':
        return 'طوال أيام الأسبوع';
      default:
        return 'غير محدد';
    }
  };

  if (doctors.length === 0) {
    return (
      <Card className="p-8 text-center text-slate-500">
        لا يوجد أطباء مسجلون بالنظام حالياً.
      </Card>
    );
  }

  return (
    <>
      {/* Desktop Table View */}
      <div className="hidden md:block overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-xs">
        <table className="w-full text-right text-sm">
          <thead className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200">
            <tr>
              <th className="py-3 px-4">اسم الطبيب</th>
              <th className="py-3 px-4">المستوى (Seniority)</th>
              <th className="py-3 px-4">الشفت المعتاد</th>
              <th className="py-3 px-4">ساعات العمل</th>
              <th className="py-3 px-4">الكشف الأولي</th>
              <th className="py-3 px-4">الحالة</th>
              <th className="py-3 px-4 text-center">الإجراءات</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {doctors.map((doc) => {
              const rateConfig = doc.doctorRateConfig;
              const schedule = doc.doctorSchedule;
              const isSenior = rateConfig?.seniorityLevel === 'senior';
              const canExamine = rateConfig?.canExamine;

              return (
                <tr key={doc.uid} className="hover:bg-slate-50/80 transition-colors">
                  <td className="py-3.5 px-4 font-medium text-slate-900">
                    {doc.name}
                  </td>
                  <td className="py-3.5 px-4">
                    <Badge variant={isSenior ? 'info' : 'neutral'}>
                      {isSenior ? 'طبيب أول (Senior)' : 'طبيب ممارس (Junior)'}
                    </Badge>
                  </td>
                  <td className="py-3.5 px-4 text-slate-700 text-xs">
                    {getShiftLabel(schedule?.shiftLegacy)}
                  </td>
                  <td className="py-3.5 px-4 text-slate-600 text-xs font-mono" dir="ltr">
                    {schedule?.shiftStart || '14:00'} - {schedule?.shiftEnd || '21:00'}
                  </td>
                  <td className="py-3.5 px-4">
                    {canExamine ? (
                      <Badge variant="success">مصرح ({rateConfig?.examinationRate || 0} ج.م)</Badge>
                    ) : (
                      <Badge variant="neutral">جلسات فقط</Badge>
                    )}
                  </td>
                  <td className="py-3.5 px-4">
                    {doc.active ? (
                      <Badge variant="success">نشط</Badge>
                    ) : (
                      <Badge variant="danger">معطل</Badge>
                    )}
                  </td>
                  <td className="py-3.5 px-4 text-center">
                    <Link to={`/administration/doctors/${doc.uid}`}>
                      <Button variant="outline" size="sm" type="button">
                        تعديل الشفت والأسعار
                      </Button>
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Mobile Card View */}
      <div className="md:hidden flex flex-col gap-3">
        {doctors.map((doc) => {
          const rateConfig = doc.doctorRateConfig;
          const schedule = doc.doctorSchedule;
          const isSenior = rateConfig?.seniorityLevel === 'senior';

          return (
            <Card key={doc.uid} className="p-4 space-y-3">
              <div className="flex items-start justify-between">
                <div>
                  <h4 className="font-bold text-slate-900">{doc.name}</h4>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {getShiftLabel(schedule?.shiftLegacy)}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <Badge variant={isSenior ? 'info' : 'neutral'}>
                    {isSenior ? 'Senior' : 'Junior'}
                  </Badge>
                  {doc.active ? (
                    <Badge variant="success">نشط</Badge>
                  ) : (
                    <Badge variant="danger">معطل</Badge>
                  )}
                </div>
              </div>

              <div className="text-xs text-slate-600 flex justify-between py-1 border-t border-slate-100">
                <span>ساعات العمل: {schedule?.shiftStart || '14:00'} - {schedule?.shiftEnd || '21:00'}</span>
                <span>{rateConfig?.canExamine ? 'مصرح بالكشف' : 'جلسات فقط'}</span>
              </div>

              <div className="pt-2 border-t border-slate-100">
                <Link to={`/administration/doctors/${doc.uid}`} className="block">
                  <Button variant="outline" size="sm" className="w-full">
                    تعديل الشفت والأسعار
                  </Button>
                </Link>
              </div>
            </Card>
          );
        })}
      </div>
    </>
  );
}
