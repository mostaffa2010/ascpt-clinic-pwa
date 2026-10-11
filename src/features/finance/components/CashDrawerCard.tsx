import React from 'react';
import { Card, CardHeader, CardTitle, CardContent } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Spinner } from '@/shared/components/ui/Spinner';
import type { CashDrawerSummary } from '../types/financeTypes';
import { Wallet, ArrowDownRight, ArrowUpLeft, ShieldCheck, AlertCircle } from 'lucide-react';

export interface CashDrawerCardProps {
  drawer?: CashDrawerSummary;
  isLoading: boolean;
  onOpenHandoffModal: () => void;
  canManageCash?: boolean;
}

export const CashDrawerCard: React.FC<CashDrawerCardProps> = ({
  drawer,
  isLoading,
  onOpenHandoffModal,
  canManageCash = true,
}) => {
  if (isLoading) {
    return (
      <Card className="p-6 flex items-center justify-center min-h-[220px]">
        <Spinner size="lg" />
      </Card>
    );
  }

  if (!drawer) {
    return null;
  }

  const isHandedOver = drawer.handoffStatus === 'handed_over';
  const diff = drawer.handoff?.difference ?? 0;

  return (
    <Card className="border-t-4 border-t-emerald-600 shadow-sm">
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <div className="flex items-center gap-2">
          <div className="p-2 bg-emerald-100 text-emerald-800 rounded-lg">
            <Wallet className="w-5 h-5" />
          </div>
          <div>
            <CardTitle className="text-base font-bold text-slate-800">
              حركة درج النقدية والعهدة اليومية
            </CardTitle>
            <p className="text-xs text-slate-500 font-mono mt-0.5">{drawer.date}</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {isHandedOver ? (
            <Badge variant="success" size="md" className="gap-1.5">
              <ShieldCheck className="w-4 h-4" />
              تم تسليم الوردية
            </Badge>
          ) : (
            <Badge variant="warning" size="md" className="gap-1.5">
              <AlertCircle className="w-4 h-4" />
              الدرج مفتوح (قيد التشغيل)
            </Badge>
          )}

          {canManageCash && (
            <Button
              variant={isHandedOver ? 'outline' : 'primary'}
              size="sm"
              onClick={onOpenHandoffModal}
            >
              {isHandedOver ? 'تعديل / إعادة التسليم' : 'تسليم عهدة الوردية'}
            </Button>
          )}
        </div>
      </CardHeader>

      <CardContent className="pt-2">
        {/* Core Cash Metrics */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-4">
          <div className="bg-emerald-50/70 border border-emerald-200/60 rounded-xl p-3.5">
            <span className="text-xs font-semibold text-emerald-900 block mb-1">
              صافي النقدية المتوقعة بالدرج
            </span>
            <div className="text-2xl font-black text-emerald-700 font-mono">
              {drawer.expectedCash.toLocaleString('ar-EG')} <span className="text-xs">ج.م</span>
            </div>
            <span className="text-[11px] text-emerald-700/80 mt-1 block">
              (المتحصلات النقدية - المصروفات النقدية)
            </span>
          </div>

          <div className="bg-blue-50/70 border border-blue-200/60 rounded-xl p-3.5">
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-semibold text-blue-900">المقبوضات النقدية</span>
              <ArrowDownRight className="w-4 h-4 text-blue-600" />
            </div>
            <div className="text-xl font-bold text-blue-800 font-mono">
              +{drawer.cashPayments.toLocaleString('ar-EG')} <span className="text-xs">ج.م</span>
            </div>
            <span className="text-[11px] text-blue-700/80 mt-1 block">
              إجمالي مدفوعات المرضى كاش
            </span>
          </div>

          <div className="bg-rose-50/70 border border-rose-200/60 rounded-xl p-3.5">
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-semibold text-rose-900">المصروفات النقدية</span>
              <ArrowUpLeft className="w-4 h-4 text-rose-600" />
            </div>
            <div className="text-xl font-bold text-rose-800 font-mono">
              -{drawer.cashExpenses.toLocaleString('ar-EG')} <span className="text-xs">ج.م</span>
            </div>
            <span className="text-[11px] text-rose-700/80 mt-1 block">
              المصروفات التشغيلية من الدرج
            </span>
          </div>
        </div>

        {/* Secondary Intake (Non-cash) & Custody Details */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100 text-xs text-slate-600">
          <div className="flex items-center gap-4">
            <div>
              <span className="text-slate-500">سداد تعاقدات: </span>
              <span className="font-semibold text-slate-800 font-mono">
                {drawer.contractPayments.toLocaleString('ar-EG')} ج.م
              </span>
            </div>
            <div>
              <span className="text-slate-500">سداد تأمين: </span>
              <span className="font-semibold text-slate-800 font-mono">
                {drawer.insurancePayments.toLocaleString('ar-EG')} ج.م
              </span>
            </div>
            <div>
              <span className="text-slate-500">إجمالي الحركات: </span>
              <span className="font-semibold text-slate-800 font-mono">
                {drawer.totalTransactionsCount}
              </span>
            </div>
          </div>

          {drawer.handoff && (
            <div className="flex items-center gap-3 bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-lg">
              <span>المسلم: <strong className="text-slate-800">{drawer.handoff.handedBy}</strong></span>
              <span>الوقت: <strong className="text-slate-800 font-mono">{drawer.handoff.time}</strong></span>
              <span>الفعلي: <strong className="text-slate-800 font-mono">{drawer.handoff.actualCash} ج.م</strong></span>
              <span>
                الفارق:{' '}
                <Badge
                  variant={diff === 0 ? 'success' : diff > 0 ? 'info' : 'danger'}
                  size="sm"
                >
                  {diff === 0 ? 'مطابق' : `${diff > 0 ? '+' : ''}${diff} ج.م`}
                </Badge>
              </span>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
};
