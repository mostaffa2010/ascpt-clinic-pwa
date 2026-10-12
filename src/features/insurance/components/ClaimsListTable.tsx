import { Badge, type BadgeVariant } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Eye, PlusCircle, Ban } from 'lucide-react';
import type { InsuranceClaim, ClaimStatus } from '../types/insuranceClaimTypes';

interface ClaimsListTableProps {
  claims: InsuranceClaim[];
  onViewDetail: (claimId: string) => void;
  onRecordSettlement?: (claim: InsuranceClaim) => void;
  onVoidClaim?: (claim: InsuranceClaim) => void;
}

const statusConfig: Record<ClaimStatus, { label: string; variant: BadgeVariant }> = {
  draft: { label: 'مسودة', variant: 'neutral' },
  submitted: { label: 'مرفوعة للشركة', variant: 'info' },
  approved: { label: 'معتمدة', variant: 'purple' },
  partially_settled: { label: 'محصلة جزئياً', variant: 'warning' },
  settled: { label: 'مسددة بالكامل', variant: 'success' },
  rejected: { label: 'مرفوضة', variant: 'danger' },
  voided: { label: 'ملغاة', variant: 'neutral' },
};

export function ClaimsListTable({
  claims,
  onViewDetail,
  onRecordSettlement,
  onVoidClaim,
}: ClaimsListTableProps) {
  if (claims.length === 0) {
    return (
      <div className="text-center py-12 bg-white rounded-lg border border-slate-200">
        <p className="text-slate-500 font-medium">لا توجد مطالبات تأمين مسجلة تطابق البحث.</p>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto bg-white rounded-lg border border-slate-200 shadow-xs">
      <table className="w-full text-right text-sm">
        <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
          <tr>
            <th className="py-3 px-4">كود المطالبة</th>
            <th className="py-3 px-4">شركة التأمين</th>
            <th className="py-3 px-4">الفترة</th>
            <th className="py-3 px-4">تاريخ المطالبة</th>
            <th className="py-3 px-4 text-center">المرضى / الجلسات</th>
            <th className="py-3 px-4 text-left">إجمالي المطالبة</th>
            <th className="py-3 px-4 text-left">المحصل</th>
            <th className="py-3 px-4 text-left">المتبقي</th>
            <th className="py-3 px-4 text-center">الحالة</th>
            <th className="py-3 px-4 text-center">إجراءات</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {claims.map((claim) => {
            const statusInfo = statusConfig[claim.status] || {
              label: claim.status,
              variant: 'neutral' as BadgeVariant,
            };
            const canSettle =
              claim.status !== 'settled' &&
              claim.status !== 'voided' &&
              claim.status !== 'rejected' &&
              claim.status !== 'draft' &&
              claim.remainingAmount > 0.001;
            const canVoid = claim.status !== 'voided' && (claim.settledAmount || 0) === 0;

            return (
              <tr key={claim.id} className="hover:bg-slate-50/70 transition-colors">
                <td className="py-3 px-4 font-mono font-bold text-primary-700">
                  {claim.claimCode}
                </td>
                <td className="py-3 px-4 font-medium text-slate-900">{claim.companyName}</td>
                <td className="py-3 px-4 text-xs text-slate-600 font-mono">
                  {claim.startDate} → {claim.endDate}
                </td>
                <td className="py-3 px-4 text-xs text-slate-600 font-mono">{claim.claimDate}</td>
                <td className="py-3 px-4 text-center text-xs">
                  <span className="font-semibold text-slate-800">{claim.totalPatients}</span> مريض /{' '}
                  <span className="font-semibold text-slate-800">{claim.totalSessions}</span> جلسة
                </td>
                <td className="py-3 px-4 font-bold text-slate-900 text-left font-mono">
                  {claim.totalAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} ج.م
                </td>
                <td className="py-3 px-4 font-semibold text-emerald-700 text-left font-mono">
                  {(claim.settledAmount || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}{' '}
                  ج.م
                </td>
                <td className="py-3 px-4 font-semibold text-amber-700 text-left font-mono">
                  {(claim.remainingAmount || 0).toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                  })}{' '}
                  ج.م
                </td>
                <td className="py-3 px-4 text-center">
                  <Badge variant={statusInfo.variant} size="sm">
                    {statusInfo.label}
                  </Badge>
                </td>
                <td className="py-3 px-4 text-center">
                  <div className="flex items-center justify-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => onViewDetail(claim.id)}
                      title="عرض التفاصيل"
                      className="p-1.5 h-8 text-primary-600 hover:bg-primary-50"
                    >
                      <Eye className="w-4 h-4" />
                    </Button>
                    {canSettle && onRecordSettlement && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => onRecordSettlement(claim)}
                        title="تسجيل تحصيل"
                        className="p-1.5 h-8 text-emerald-600 hover:bg-emerald-50"
                      >
                        <PlusCircle className="w-4 h-4" />
                      </Button>
                    )}
                    {canVoid && onVoidClaim && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => onVoidClaim(claim)}
                        title="إلغاء المطالبة"
                        className="p-1.5 h-8 text-danger-600 hover:bg-danger-50"
                      >
                        <Ban className="w-4 h-4" />
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
