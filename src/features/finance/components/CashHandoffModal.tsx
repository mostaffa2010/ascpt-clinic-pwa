import React, { useState, useEffect } from 'react';
import { Modal } from '@/shared/components/ui/Modal';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Alert } from '@/shared/components/ui/Alert';
import { useRecordCashHandoff } from '../hooks/useFinance';
import { ShieldCheck, AlertTriangle } from 'lucide-react';

export interface CashHandoffModalProps {
  isOpen: boolean;
  onClose: () => void;
  date: string;
  expectedCash: number;
  initialActualCash?: number;
  initialNotes?: string;
}

export const CashHandoffModal: React.FC<CashHandoffModalProps> = ({
  isOpen,
  onClose,
  date,
  expectedCash,
  initialActualCash,
  initialNotes = '',
}) => {
  const [actualCashStr, setActualCashStr] = useState<string>(
    initialActualCash !== undefined ? String(initialActualCash) : String(expectedCash)
  );
  const [notes, setNotes] = useState<string>(initialNotes);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setActualCashStr(initialActualCash !== undefined ? String(initialActualCash) : String(expectedCash));
      setNotes(initialNotes);
      setErrorMsg(null);
    }
  }, [isOpen, expectedCash, initialActualCash, initialNotes]);

  const recordHandoffMutation = useRecordCashHandoff();

  const actualCashNum = Number(actualCashStr) || 0;
  const difference = actualCashNum - expectedCash;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (actualCashNum < 0) {
      setErrorMsg('لا يمكن أن تكون النقدية الفعلية سالبة.');
      return;
    }

    try {
      await recordHandoffMutation.mutateAsync({
        input: {
          date,
          actualCash: actualCashNum,
          notes: notes.trim() || undefined,
        },
        expectedCash,
      });
      onClose();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'فشل تسجيل تسليم الوردية.';
      setErrorMsg(message);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="تسليم عهدة درج النقدية (الوردية)"
      description={`تأكيد ومطابقة النقدية الفعلية مع المتوقعة ليوم ${date}`}
      size="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {errorMsg && (
          <Alert variant="error" title="خطأ في العملية">
            {errorMsg}
          </Alert>
        )}

        <div className="grid grid-cols-2 gap-4 bg-slate-50 p-3 rounded-lg border border-slate-200">
          <div>
            <span className="text-xs text-slate-500 block mb-0.5">تاريخ الوردية</span>
            <span className="font-bold text-sm text-slate-800 font-mono">{date}</span>
          </div>
          <div>
            <span className="text-xs text-slate-500 block mb-0.5">النقدية المتوقعة دفترياً</span>
            <span className="font-bold text-base text-emerald-700 font-mono">
              {expectedCash.toLocaleString('ar-EG')} ج.م
            </span>
          </div>
        </div>

        <div>
          <label className="block text-sm font-semibold text-slate-700 mb-1">
            النقدية الفعلية المحصية بالدرج (ج.م) *
          </label>
          <Input
            type="number"
            min="0"
            step="any"
            value={actualCashStr}
            onChange={(e) => setActualCashStr(e.target.value)}
            required
            className="text-lg font-bold font-mono"
            placeholder="أدخل المبلغ الفعلي..."
          />
        </div>

        {/* Live Discrepancy Indicator */}
        <div
          className={`p-3 rounded-lg border text-sm flex items-center justify-between ${
            difference === 0
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : difference > 0
              ? 'bg-blue-50 border-blue-200 text-blue-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <div className="flex items-center gap-2">
            {difference === 0 ? (
              <ShieldCheck className="w-5 h-5 text-emerald-600" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-rose-600" />
            )}
            <span className="font-semibold">
              {difference === 0
                ? 'النقدية الفعلية مطابقة تماماً للحسابات الدفترية'
                : difference > 0
                ? 'يوجد زيادة في الدرج عن المتوقع'
                : 'يوجد عجز في الدرج عن المتوقع'}
            </span>
          </div>
          <span className="font-bold font-mono text-base">
            {difference > 0 ? `+${difference}` : difference} ج.م
          </span>
        </div>

        <div>
          <label className="block text-sm font-semibold text-slate-700 mb-1">
            ملاحظات التسليم أو تبرير الفارق (اختياري)
          </label>
          <textarea
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full rounded-md border border-slate-300 p-2 text-sm focus:border-primary-500 focus:outline-none"
            placeholder="أي تفاصيل أو ملاحظات تخص وردية اليوم..."
          />
        </div>

        <div className="flex items-center justify-end gap-2 pt-3 border-t">
          <Button variant="outline" type="button" onClick={onClose} disabled={recordHandoffMutation.isPending}>
            إلغاء
          </Button>
          <Button variant="primary" type="submit" isLoading={recordHandoffMutation.isPending}>
            اعتماد وتسليم الوردية
          </Button>
        </div>
      </form>
    </Modal>
  );
};
