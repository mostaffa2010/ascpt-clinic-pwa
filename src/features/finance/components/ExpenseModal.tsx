import React, { useState } from 'react';
import { Modal } from '@/shared/components/ui/Modal';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Alert } from '@/shared/components/ui/Alert';
import { useCreateExpense } from '../hooks/useFinance';
import type { ExpenseCategory } from '../types/financeTypes';

export interface ExpenseModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultDate?: string;
}

const EXPENSE_CATEGORIES: { value: ExpenseCategory; label: string }[] = [
  { value: 'مستلزمات طبية', label: 'مستلزمات طبية وعلاج طبيعي' },
  { value: 'صيانة', label: 'صيانة أجهزة ومرافق' },
  { value: 'فواتير ومرافق', label: 'فواتير ومرافق (كهرباء، ماء، إنترنت)' },
  { value: 'بوفيه ونظافة', label: 'بوفيه ونظافة ومستهلكات' },
  { value: 'إيجار', label: 'إيجار مقر المركز' },
  { value: 'أخرى', label: 'مصروفات تشغيلية أخرى' },
];

export const ExpenseModal: React.FC<ExpenseModalProps> = ({
  isOpen,
  onClose,
  defaultDate,
}) => {
  const [amountStr, setAmountStr] = useState<string>('');
  const [category, setCategory] = useState<ExpenseCategory>('مستلزمات طبية');
  const [description, setDescription] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'bank' | 'other'>('cash');
  const [date, setDate] = useState<string>(
    defaultDate || new Date().toISOString().split('T')[0]!
  );
  const [notes, setNotes] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const createExpenseMutation = useCreateExpense();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const amount = Number(amountStr);
    if (isNaN(amount) || amount <= 0) {
      setErrorMsg('قيمة المصروف يجب أن تكون أكبر من صفر.');
      return;
    }

    if (!description.trim()) {
      setErrorMsg('يرجى كتابة وصف أو بيان المصروف.');
      return;
    }

    try {
      await createExpenseMutation.mutateAsync({
        amount,
        category,
        description: description.trim(),
        paymentMethod,
        date,
        notes: notes.trim() || undefined,
      });

      // Reset and close
      setAmountStr('');
      setDescription('');
      setNotes('');
      onClose();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'فشل تسجيل المصروف.';
      setErrorMsg(message);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="تسجيل مصروف تشغيلي"
      description="إضافة مصروف إلى سجل المركز مع خصم المصروفات النقدية تلقائياً من درج النقدية اليومي"
      size="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {errorMsg && (
          <Alert variant="error" title="خطأ في البيانات">
            {errorMsg}
          </Alert>
        )}

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1">
              قيمة المصروف (ج.م) *
            </label>
            <Input
              type="number"
              min="0.5"
              step="any"
              value={amountStr}
              onChange={(e) => setAmountStr(e.target.value)}
              required
              className="text-lg font-bold font-mono"
              placeholder="0.00"
            />
          </div>

          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1">
              طريقة الصرف *
            </label>
            <Select
              value={paymentMethod}
              onChange={(e) =>
                setPaymentMethod(e.target.value as 'cash' | 'bank' | 'other')
              }
              options={[
                { value: 'cash', label: 'نقدي (يخصم من درج الوردية)' },
                { value: 'bank', label: 'تحويل بنكي / محفظة' },
                { value: 'other', label: 'أخرى (شيك / مؤجل)' },
              ]}
            />
          </div>
        </div>

        <div>
          <label className="block text-sm font-semibold text-slate-700 mb-1">
            تصنيف المصروف *
          </label>
          <Select
            value={category}
            onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
            options={EXPENSE_CATEGORIES}
          />
        </div>

        <div>
          <label className="block text-sm font-semibold text-slate-700 mb-1">
            بيان / وصف المصروف *
          </label>
          <Input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            required
            placeholder="مثال: شراء كحول وجل التراساوند..."
          />
        </div>

        <div>
          <label className="block text-sm font-semibold text-slate-700 mb-1">
            تاريخ الصرف *
          </label>
          <Input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            required
          />
        </div>

        <div>
          <label className="block text-sm font-semibold text-slate-700 mb-1">
            ملاحظات إضافية (اختياري)
          </label>
          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full rounded-md border border-slate-300 p-2 text-sm focus:border-primary-500 focus:outline-none"
            placeholder="رقم الفاتورة أو المستند..."
          />
        </div>

        <div className="flex items-center justify-end gap-2 pt-3 border-t">
          <Button variant="outline" type="button" onClick={onClose} disabled={createExpenseMutation.isPending}>
            إلغاء
          </Button>
          <Button variant="primary" type="submit" isLoading={createExpenseMutation.isPending}>
            حفظ المصروف
          </Button>
        </div>
      </form>
    </Modal>
  );
};
