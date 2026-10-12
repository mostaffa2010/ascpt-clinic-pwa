import { useState, useEffect } from 'react';
import { Modal } from '@/shared/components/ui/Modal';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Alert } from '@/shared/components/ui/Alert';
import { useRecordInsuranceSettlement } from '../hooks/useInsuranceSettlements';
import { useInsuranceCompanies } from '../hooks/useInsuranceCompanies';
import type { InsuranceClaim } from '../types/insuranceClaimTypes';
import type { SettlementPaymentMethod } from '../types/insuranceSettlementTypes';

interface RecordSettlementModalProps {
  isOpen: boolean;
  onClose: () => void;
  preselectedClaim?: InsuranceClaim | null;
  onSuccess?: () => void;
}

export function RecordSettlementModal({
  isOpen,
  onClose,
  preselectedClaim,
  onSuccess,
}: RecordSettlementModalProps) {
  const today = new Date().toISOString().slice(0, 10);
  const { data: companies = [] } = useInsuranceCompanies();
  const recordMutation = useRecordInsuranceSettlement();

  const [companyName, setCompanyName] = useState('');
  const [customCompany, setCustomCompany] = useState('');
  const [claimPeriod, setClaimPeriod] = useState('');
  const [settlementDate, setSettlementDate] = useState(today);
  const [paymentMethod, setPaymentMethod] = useState<SettlementPaymentMethod>('bank');
  const [grossAmount, setGrossAmount] = useState<number>(0);
  const [deductions, setDeductions] = useState<number>(0);
  const [deductionReason, setDeductionReason] = useState('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Sync state if preselectedClaim changes
  useEffect(() => {
    if (preselectedClaim) {
      setCompanyName(preselectedClaim.companyName);
      setClaimPeriod(`مطالبة ${preselectedClaim.claimCode} (${preselectedClaim.startDate} - ${preselectedClaim.endDate})`);
      setGrossAmount(preselectedClaim.remainingAmount || preselectedClaim.totalAmount);
      setDeductions(0);
      setDeductionReason('');
    } else {
      setCompanyName('');
      setClaimPeriod(`شهر ${today.slice(0, 7)}`);
      setGrossAmount(0);
      setDeductions(0);
    }
  }, [preselectedClaim, isOpen, today]);

  const selectedCompany =
    preselectedClaim?.companyName ||
    (companyName === 'OTHER' ? customCompany.trim() : companyName.trim());

  const safeGross = Math.max(0, Number(grossAmount) || 0);
  const safeDeductions = Math.max(0, Number(deductions) || 0);
  const netAmount = Math.max(0, Math.round((safeGross - safeDeductions) * 100) / 100);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!selectedCompany) {
      setErrorMsg('يرجى تحديد جهة أو شركة التأمين.');
      return;
    }

    if (safeGross <= 0) {
      setErrorMsg('مبلغ المطالبة المغطى يجب أن يكون أكبر من صفر.');
      return;
    }

    if (safeDeductions > safeGross) {
      setErrorMsg('قيمة الخصومات لا يمكن أن تتجاوز مبلغ المطالبة.');
      return;
    }

    if (safeDeductions > 0 && (!deductionReason || deductionReason.trim().length < 3)) {
      setErrorMsg('يرجى توضيح سبب الخصم أو الاستقطاع (3 أحرف على الأقل).');
      return;
    }

    try {
      await recordMutation.mutateAsync({
        claimId: preselectedClaim?.id,
        companyName: selectedCompany,
        claimPeriod: claimPeriod.trim() || `شهر ${settlementDate.slice(0, 7)}`,
        settlementDate,
        paymentMethod,
        grossAmount: safeGross,
        deductions: safeDeductions,
        deductionReason: safeDeductions > 0 ? deductionReason.trim() : undefined,
        referenceNumber: referenceNumber.trim() || undefined,
        notes: notes.trim() || undefined,
      });

      onSuccess?.();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'حدث خطأ أثناء تسجيل سند التحصيل.');
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="تسجيل سند تحصيل تأمين (Settlement)"
      description="تسجيل مبالغ واردة من شركة التأمين مع تسوية الخصومات وترحيل المعاملة المالية"
      size="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-right">
        {errorMsg && <Alert variant="error">{errorMsg}</Alert>}

        {preselectedClaim && (
          <div className="bg-primary-50/70 p-3 rounded border border-primary-200 text-xs">
            <span className="font-semibold text-primary-900">المطالبة المرتبطة: </span>
            <span className="font-mono font-bold text-primary-700">{preselectedClaim.claimCode}</span>
            <span className="text-slate-500 mr-2">
              (الرصيد المتبقي:{' '}
              {(preselectedClaim.remainingAmount || 0).toLocaleString('en-US', {
                minimumFractionDigits: 2,
              })}{' '}
              ج.م)
            </span>
          </div>
        )}

        {/* Company & Period */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              جهة / شركة التأمين <span className="text-danger-600">*</span>
            </label>
            {preselectedClaim ? (
              <Input type="text" value={preselectedClaim.companyName} disabled className="bg-slate-50 font-bold" />
            ) : (
              <>
                <select
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  className="w-full text-sm rounded-md border border-slate-300 p-2 bg-white text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-primary-500"
                >
                  <option value="">-- اختر شركة التأمين --</option>
                  {companies.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                  <option value="OTHER">جهة أخرى / كتابة يدوية...</option>
                </select>
                {companyName === 'OTHER' && (
                  <Input
                    type="text"
                    placeholder="اكتب اسم جهة التأمين هنا"
                    value={customCompany}
                    onChange={(e) => setCustomCompany(e.target.value)}
                    className="mt-2 text-sm"
                  />
                )}
              </>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              فترة أو شهر المطالبة <span className="text-danger-600">*</span>
            </label>
            <Input
              type="text"
              placeholder="مثال: شهر 2026-05 أو فترة كذا"
              value={claimPeriod}
              onChange={(e) => setClaimPeriod(e.target.value)}
              required
            />
          </div>
        </div>

        {/* Settlement Date & Payment Method */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              تاريخ التحصيل <span className="text-danger-600">*</span>
            </label>
            <Input
              type="date"
              value={settlementDate}
              onChange={(e) => setSettlementDate(e.target.value)}
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              طريقة الاستلام والدفع <span className="text-danger-600">*</span>
            </label>
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as SettlementPaymentMethod)}
              className="w-full text-sm rounded-md border border-slate-300 p-2 bg-white text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-primary-500"
            >
              <option value="bank">تحويل بنكي / إيداع بنكي</option>
              <option value="cash">نقداً (يدخل في عهدة الدرج اليومي)</option>
              <option value="other">شيك / أخرى</option>
            </select>
          </div>
        </div>

        {/* Financial Amounts Breakdown */}
        <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                مبلغ المطالبة المغطى (Gross) <span className="text-danger-600">*</span>
              </label>
              <Input
                type="number"
                min="0.01"
                step="0.01"
                value={grossAmount || ''}
                onChange={(e) => setGrossAmount(parseFloat(e.target.value) || 0)}
                placeholder="0.00"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                الخصومات / الاستقطاعات التأمينية
              </label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={deductions || ''}
                onChange={(e) => setDeductions(parseFloat(e.target.value) || 0)}
                placeholder="0.00"
              />
            </div>
          </div>

          {safeDeductions > 0 && (
            <div>
              <label className="block text-xs font-semibold text-rose-700 mb-1">
                سبب الخصم / الاستقطاع <span className="text-danger-600">*</span>
              </label>
              <Input
                type="text"
                placeholder="مثال: خصم ضريبة أرباح تجارية / رفض جلستين لعدم اكتمال التوقيع"
                value={deductionReason}
                onChange={(e) => setDeductionReason(e.target.value)}
                required
              />
            </div>
          )}

          {/* Net Live Preview */}
          <div className="pt-2 border-t border-slate-200 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-700">صافي المبلغ المقبوض فعلياً:</span>
            <span className="text-lg font-bold font-mono text-emerald-700">
              {netAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} ج.م
            </span>
          </div>
        </div>

        {/* Reference & Notes */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              رقم المرجع / رقم الشيك أو الإيصال
            </label>
            <Input
              type="text"
              placeholder="مثال: CHQ-98124 أو Ref-2026"
              value={referenceNumber}
              onChange={(e) => setReferenceNumber(e.target.value)}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">ملاحظات</label>
            <Input
              type="text"
              placeholder="ملاحظات حول التحصيل..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </div>

        {/* Modal Actions */}
        <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-200">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            إلغاء
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={recordMutation.isPending}
            className="min-w-28 bg-emerald-600 hover:bg-emerald-700 text-white"
          >
            {recordMutation.isPending ? 'جاري التسجيل...' : 'تأكيد وقيد التحصيل'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
