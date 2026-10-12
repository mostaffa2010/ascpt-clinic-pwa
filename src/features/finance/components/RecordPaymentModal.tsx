import React, { useState, useEffect } from 'react';
import { Modal } from '@/shared/components/ui/Modal';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Alert } from '@/shared/components/ui/Alert';
import { DatePicker } from '@/features/appointments/components/DatePicker';
import { useProgramCatalog } from '@/features/programs/hooks/usePrograms';
import { usePostPatientPayment } from '../hooks/useFinance';
import type { ClinicalEntryType } from '@/features/clinical/types/clinicalSessionTypes';

export interface RecordPaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  session: {
    id: string;
    patientId: string;
    patientName: string;
    doctorId: string;
    doctorName: string;
    date: string;
    programId?: string;
    bodyPartsCount?: number;
    entryType?: ClinicalEntryType;
    isSpecial?: boolean;
    defaultPrice?: number;
  };
}

export const RecordPaymentModal: React.FC<RecordPaymentModalProps> = ({
  isOpen,
  onClose,
  session,
}) => {
  const { data: catalog } = useProgramCatalog();
  const [amountStr, setAmountStr] = useState<string>(
    session.defaultPrice !== undefined ? String(session.defaultPrice) : '0'
  );
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'contract' | 'insurance'>('cash');
  const [date, setDate] = useState<string>(session.date || new Date().toISOString().split('T')[0]!);
  const [notes, setNotes] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      let resolvedPrice = session.defaultPrice;
      if (resolvedPrice === undefined && catalog) {
        const progId = (session.programId || 'regular').trim().toLowerCase();
        const matched = catalog.find(
          (p) =>
            p.id.toLowerCase() === progId ||
            (p.shortName && p.shortName.toLowerCase() === progId)
        );
        if (matched && matched.defaultPatientPrice > 0) {
          resolvedPrice = matched.defaultPatientPrice;
        }
      }

      setAmountStr(resolvedPrice !== undefined ? String(resolvedPrice) : '0');
      setDate(session.date || new Date().toISOString().split('T')[0]!);
      setPaymentMethod('cash');
      setNotes('');
      setErrorMsg(null);
    }
  }, [isOpen, session, catalog]);

  const postPaymentMutation = usePostPatientPayment();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const amount = Number(amountStr);
    if (isNaN(amount) || amount < 0) {
      setErrorMsg('المبلغ المدفوع يجب أن يكون رقماً صحيحاً أو موجباً.');
      return;
    }

    try {
      await postPaymentMutation.mutateAsync({
        patientId: session.patientId,
        patientName: session.patientName,
        sessionId: session.id,
        doctorId: session.doctorId,
        doctorName: session.doctorName,
        amount,
        paymentMethod,
        date,
        programId: session.programId,
        bodyPartsCount: session.bodyPartsCount,
        entryType: session.entryType,
        isSpecial: session.isSpecial,
        notes: notes.trim() || undefined,
      });
      onClose();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'فشل تسجيل الدفعة المالية.';
      setErrorMsg(message);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="تحصيل وسداد دفعة مالية للجلسة"
      description={`تسجيل السداد للمريض ${session.patientName} مع تثبيت تسعيرة البرنامج ومستحقات الطبيب`}
      size="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {errorMsg && (
          <Alert variant="error" title="تعذر تسجيل الدفعة">
            {errorMsg}
          </Alert>
        )}

        <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3 rounded-lg border border-slate-200 text-sm">
          <div>
            <span className="text-xs text-slate-500 block">المريض</span>
            <span className="font-bold text-slate-800">{session.patientName}</span>
          </div>
          <div>
            <span className="text-xs text-slate-500 block">الطبيب المعالج</span>
            <span className="font-bold text-slate-800">{session.doctorName}</span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1">
              المبلغ المدفوع (ج.م) *
            </label>
            <Input
              type="number"
              min="0"
              step="any"
              value={amountStr}
              onChange={(e) => setAmountStr(e.target.value)}
              required
              className="text-lg font-bold font-mono"
            />
          </div>

          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1">
              طريقة الدفع *
            </label>
            <Select
              value={paymentMethod}
              onChange={(e) =>
                setPaymentMethod(e.target.value as 'cash' | 'contract' | 'insurance')
              }
              options={[
                { value: 'cash', label: 'نقدي (كاش بالدرج)' },
                { value: 'contract', label: 'تعاقدات / شركات' },
                { value: 'insurance', label: 'تأمين طبي' },
              ]}
            />
          </div>
        </div>

        <div>
          <DatePicker
            label="تاريخ المعاملة المالية *"
            value={date}
            onChange={(newDate) => setDate(newDate)}
            allowFridays={true}
          />
        </div>

        <div>
          <label className="block text-sm font-semibold text-slate-700 mb-1">
            ملاحظات السداد (اختياري)
          </label>
          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full rounded-md border border-slate-300 p-2 text-sm focus:border-primary-500 focus:outline-none"
            placeholder="إيصال رقم، سند قبض، إلخ..."
          />
        </div>

        <div className="flex items-center justify-end gap-2 pt-3 border-t">
          <Button variant="outline" type="button" onClick={onClose} disabled={postPaymentMutation.isPending}>
            إلغاء
          </Button>
          <Button variant="primary" type="submit" isLoading={postPaymentMutation.isPending}>
            تأكيد التحصيل والتسجيل
          </Button>
        </div>
      </form>
    </Modal>
  );
};
