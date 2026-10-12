import { Badge, type BadgeVariant } from '@/shared/components/ui/Badge';
import { Card } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { ArrowRight, Building, Calendar, PlusCircle, Ban } from 'lucide-react';
import type { InsuranceClaim, ClaimStatus } from '../types/insuranceClaimTypes';
import type { InsuranceSettlement } from '../types/insuranceSettlementTypes';

interface ClaimDetailsCardProps {
  claim: InsuranceClaim;
  settlements?: InsuranceSettlement[];
  onBack: () => void;
  onRecordSettlement?: () => void;
  onVoidClaim?: () => void;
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

export function ClaimDetailsCard({
  claim,
  settlements = [],
  onBack,
  onRecordSettlement,
  onVoidClaim,
}: ClaimDetailsCardProps) {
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
    <div className="space-y-6">
      {/* Top Header Actions */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onBack}
          className="flex items-center gap-1.5 text-slate-700"
        >
          <ArrowRight className="w-4 h-4" />
          العودة لقائمة المطالبات
        </Button>

        <div className="flex items-center gap-2">
          {canSettle && onRecordSettlement && (
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={onRecordSettlement}
              className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              <PlusCircle className="w-4 h-4" />
              تسجيل تحصيل لهذه المطالبة
            </Button>
          )}
          {canVoid && onVoidClaim && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onVoidClaim}
              className="flex items-center gap-1.5 text-danger-600 hover:bg-danger-50 border-danger-200"
            >
              <Ban className="w-4 h-4" />
              إلغاء المطالبة
            </Button>
          )}
        </div>
      </div>

      {/* Claim Summary Card */}
      <Card className="p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-5">
          <div>
            <div className="flex items-center gap-3">
              <h2 className="text-2xl font-mono font-bold text-slate-900">{claim.claimCode}</h2>
              <Badge variant={statusInfo.variant} size="md">
                {statusInfo.label}
              </Badge>
            </div>
            <div className="flex flex-wrap items-center gap-4 mt-2 text-sm text-slate-600">
              <span className="flex items-center gap-1 font-semibold text-slate-800">
                <Building className="w-4 h-4 text-slate-400" />
                {claim.companyName}
              </span>
              <span className="flex items-center gap-1">
                <Calendar className="w-4 h-4 text-slate-400" />
                تاريخ المطالبة: <span className="font-mono">{claim.claimDate}</span>
              </span>
              <span className="text-slate-400">|</span>
              <span>
                الفترة: <span className="font-mono">{claim.startDate}</span> إلى{' '}
                <span className="font-mono">{claim.endDate}</span>
              </span>
              {claim.taxNumber && (
                <>
                  <span className="text-slate-400">|</span>
                  <span>
                    الرقم الضريبي: <span className="font-mono">{claim.taxNumber}</span>
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* 4 Financial KPI Blocks */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-6">
          <div className="bg-slate-50 p-4 rounded-lg border border-slate-200">
            <span className="text-xs font-medium text-slate-500 block mb-1">إجمالي المطالبة</span>
            <span className="text-xl font-bold font-mono text-slate-900">
              {claim.totalAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} ج.م
            </span>
            <span className="text-xs text-slate-500 block mt-1">
              {claim.totalPatients} مريض / {claim.totalSessions} جلسة
            </span>
          </div>

          <div className="bg-emerald-50/60 p-4 rounded-lg border border-emerald-200">
            <span className="text-xs font-medium text-emerald-800 block mb-1">المبلغ المحصل فعلياً</span>
            <span className="text-xl font-bold font-mono text-emerald-700">
              {(claim.settledAmount || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })} ج.م
            </span>
            <span className="text-xs text-emerald-600 block mt-1">
              {claim.settlementIds?.length || 0} سند تحصيل
            </span>
          </div>

          <div className="bg-amber-50/60 p-4 rounded-lg border border-amber-200">
            <span className="text-xs font-medium text-amber-800 block mb-1">الرصيد المتبقي</span>
            <span className="text-xl font-bold font-mono text-amber-700">
              {(claim.remainingAmount || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })} ج.م
            </span>
            <span className="text-xs text-amber-600 block mt-1">قيد انتظار السداد</span>
          </div>

          <div className="bg-rose-50/60 p-4 rounded-lg border border-rose-200">
            <span className="text-xs font-medium text-rose-800 block mb-1">إجمالي الخصومات / الاقتطاعات</span>
            <span className="text-xl font-bold font-mono text-rose-700">
              {(claim.deductions || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })} ج.م
            </span>
            <span className="text-xs text-rose-600 block mt-1">خصومات تأمينية</span>
          </div>
        </div>

        {claim.notes && (
          <div className="mt-4 p-3 bg-slate-50 rounded border border-slate-200 text-xs text-slate-600">
            <span className="font-semibold text-slate-800">ملاحظات: </span>
            {claim.notes}
          </div>
        )}
      </Card>

      {/* Patients & Sessions Table */}
      <Card className="p-6">
        <h3 className="text-base font-bold text-slate-900 mb-4">
          قائمة المرضى والجلسات المدرجة بالمطالبة ({claim.patientsData.length} مريض)
        </h3>
        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-right text-sm">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-600 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3">#</th>
                <th className="py-2.5 px-3">اسم المريض</th>
                <th className="py-2.5 px-3">رقم العضوية</th>
                <th className="py-2.5 px-3">رقم الموافقة</th>
                <th className="py-2.5 px-3 text-center">الجلسات</th>
                <th className="py-2.5 px-3 text-left">سعر الجلسة</th>
                <th className="py-2.5 px-3 text-left">رسوم كشف</th>
                <th className="py-2.5 px-3 text-left">الإجمالي</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {claim.patientsData.map((item, idx) => (
                <tr key={item.claimItemId || idx} className="hover:bg-slate-50/50">
                  <td className="py-2.5 px-3 text-xs text-slate-500 font-mono">{idx + 1}</td>
                  <td className="py-2.5 px-3 font-medium text-slate-900">{item.patientName}</td>
                  <td className="py-2.5 px-3 text-xs font-mono text-slate-600">
                    {item.insuranceMembershipNo || '—'}
                  </td>
                  <td className="py-2.5 px-3 text-xs font-mono text-slate-600">
                    {item.insuranceApprovalNo || '—'}
                  </td>
                  <td className="py-2.5 px-3 text-center text-xs font-bold font-mono">
                    {item.sessionCount}
                  </td>
                  <td className="py-2.5 px-3 text-left font-mono text-xs">
                    {item.sessionRate.toFixed(2)} ج.م
                  </td>
                  <td className="py-2.5 px-3 text-left font-mono text-xs">
                    {(item.evalFee || 0).toFixed(2)} ج.م
                  </td>
                  <td className="py-2.5 px-3 text-left font-mono font-bold text-slate-900">
                    {item.total.toFixed(2)} ج.م
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Linked Settlements List */}
      {settlements.length > 0 && (
        <Card className="p-6">
          <h3 className="text-base font-bold text-slate-900 mb-4">
            سندات التحصيل المسجلة على هذه المطالبة ({settlements.length})
          </h3>
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-right text-sm">
              <thead className="bg-slate-50 text-xs font-semibold text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3">تاريخ التحصيل</th>
                  <th className="py-2.5 px-3">طريقة الدفع</th>
                  <th className="py-2.5 px-3 text-left">مبلغ المطالبة المغطى</th>
                  <th className="py-2.5 px-3 text-left">الخصومات</th>
                  <th className="py-2.5 px-3 text-left">الصافي المحصل</th>
                  <th className="py-2.5 px-3">رقم المرجع / الشيك</th>
                  <th className="py-2.5 px-3 text-center">الحالة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {settlements.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/50">
                    <td className="py-2.5 px-3 font-mono text-xs text-slate-700">
                      {s.settlementDate}
                    </td>
                    <td className="py-2.5 px-3 text-xs">
                      {s.paymentMethod === 'bank'
                        ? 'تحويل بنكي'
                        : s.paymentMethod === 'cash'
                        ? 'نقدي (خزينة)'
                        : 'أخرى'}
                    </td>
                    <td className="py-2.5 px-3 text-left font-mono text-xs text-slate-800">
                      {s.grossAmount.toFixed(2)} ج.م
                    </td>
                    <td className="py-2.5 px-3 text-left font-mono text-xs text-rose-600">
                      {s.deductions.toFixed(2)} ج.م
                    </td>
                    <td className="py-2.5 px-3 text-left font-mono text-xs font-bold text-emerald-700">
                      {s.netAmount.toFixed(2)} ج.م
                    </td>
                    <td className="py-2.5 px-3 text-xs font-mono text-slate-600">
                      {s.referenceNumber || '—'}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <Badge variant={s.status === 'posted' ? 'success' : 'neutral'} size="sm">
                        {s.status === 'posted' ? 'معتمد' : 'ملغي'}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
