import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Ban } from 'lucide-react';
import type { InsuranceSettlement } from '../types/insuranceSettlementTypes';

interface SettlementsListTableProps {
  settlements: InsuranceSettlement[];
  onVoidSettlement?: (settlement: InsuranceSettlement) => void;
}

export function SettlementsListTable({
  settlements,
  onVoidSettlement,
}: SettlementsListTableProps) {
  if (settlements.length === 0) {
    return (
      <div className="text-center py-12 bg-white rounded-lg border border-slate-200">
        <p className="text-slate-500 font-medium">لا توجد سندات تحصيل مسجلة تطابق البحث.</p>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto bg-white rounded-lg border border-slate-200 shadow-xs">
      <table className="w-full text-right text-sm">
        <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
          <tr>
            <th className="py-3 px-4">تاريخ التحصيل</th>
            <th className="py-3 px-4">شركة التأمين</th>
            <th className="py-3 px-4">فترة المطالبة</th>
            <th className="py-3 px-4">كود المطالبة</th>
            <th className="py-3 px-4 text-center">طريقة الدفع</th>
            <th className="py-3 px-4 text-left">مبلغ المطالبة</th>
            <th className="py-3 px-4 text-left">الخصومات</th>
            <th className="py-3 px-4 text-left">صافي التحصيل</th>
            <th className="py-3 px-4">رقم المرجع / الشيك</th>
            <th className="py-3 px-4 text-center">الحالة</th>
            <th className="py-3 px-4 text-center">إجراءات</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {settlements.map((s) => {
            const isPosted = s.status === 'posted';

            return (
              <tr key={s.id} className="hover:bg-slate-50/70 transition-colors">
                <td className="py-3 px-4 font-mono text-xs text-slate-700">{s.settlementDate}</td>
                <td className="py-3 px-4 font-medium text-slate-900">{s.companyName}</td>
                <td className="py-3 px-4 text-xs text-slate-600">{s.claimPeriod}</td>
                <td className="py-3 px-4 font-mono text-xs font-bold text-primary-700">
                  {s.claimCode || '—'}
                </td>
                <td className="py-3 px-4 text-center text-xs">
                  <span
                    className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${
                      s.paymentMethod === 'cash'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-blue-100 text-blue-800'
                    }`}
                  >
                    {s.paymentMethod === 'cash'
                      ? 'نقدي (خزينة)'
                      : s.paymentMethod === 'bank'
                      ? 'تحويل بنكي'
                      : 'أخرى'}
                  </span>
                </td>
                <td className="py-3 px-4 font-semibold text-slate-800 text-left font-mono">
                  {s.grossAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} ج.م
                </td>
                <td className="py-3 px-4 font-semibold text-rose-600 text-left font-mono">
                  {s.deductions > 0 ? (
                    <span title={s.deductionReason}>
                      {s.deductions.toLocaleString('en-US', { minimumFractionDigits: 2 })} ج.م
                    </span>
                  ) : (
                    '0.00 ج.م'
                  )}
                </td>
                <td className="py-3 px-4 font-bold text-emerald-700 text-left font-mono">
                  {s.netAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} ج.م
                </td>
                <td className="py-3 px-4 text-xs font-mono text-slate-600">
                  {s.referenceNumber || '—'}
                </td>
                <td className="py-3 px-4 text-center">
                  <Badge variant={isPosted ? 'success' : 'neutral'} size="sm">
                    {isPosted ? 'معتمد' : 'ملغي'}
                  </Badge>
                </td>
                <td className="py-3 px-4 text-center">
                  {isPosted && onVoidSettlement && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => onVoidSettlement(s)}
                      title="إلغاء سند التحصيل"
                      className="p-1 text-danger-600 hover:bg-danger-50 h-8"
                    >
                      <Ban className="w-4 h-4" />
                    </Button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
