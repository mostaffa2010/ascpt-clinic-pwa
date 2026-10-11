import React, { useState, useEffect } from 'react';
import { Modal } from '@/shared/components/ui/Modal';
import { Button } from '@/shared/components/ui/Button';
import { Alert } from '@/shared/components/ui/Alert';

export interface VoidConfirmModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  targetName: string;
  onConfirm: (reason: string) => Promise<void>;
  isLoading?: boolean;
}

export const VoidConfirmModal: React.FC<VoidConfirmModalProps> = ({
  isOpen,
  onClose,
  title,
  targetName,
  onConfirm,
  isLoading = false,
}) => {
  const [reason, setReason] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setReason('');
      setErrorMsg(null);
    }
  }, [isOpen]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!reason.trim()) {
      setErrorMsg('سبب الإلغاء إلزامي لتوثيق السجل المالي.');
      return;
    }

    try {
      await onConfirm(reason.trim());
      onClose();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'فشل تنفيذ الإلغاء.';
      setErrorMsg(message);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      description={`تأكيد إلغاء: ${targetName}`}
      size="sm"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {errorMsg && (
          <Alert variant="error" title="خطأ">
            {errorMsg}
          </Alert>
        )}

        <p className="text-sm text-slate-600">
          تنبيه: لن يتم حذف السجل نهائياً، بل سيتم وسمه كـ (ملغي) في النظام مع توثيق اسمك ووقت الإلغاء وسبب الإلغاء في سجل الرقابة.
        </p>

        <div>
          <label className="block text-sm font-semibold text-slate-700 mb-1">
            سبب الإلغاء والتصحيح *
          </label>
          <textarea
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
            className="w-full rounded-md border border-slate-300 p-2 text-sm focus:border-primary-500 focus:outline-none"
            placeholder="يرجى توضيح سبب إلغاء هذا البند المالي..."
          />
        </div>

        <div className="flex items-center justify-end gap-2 pt-3 border-t">
          <Button variant="outline" type="button" onClick={onClose} disabled={isLoading}>
            تراجع
          </Button>
          <Button variant="danger" type="submit" isLoading={isLoading}>
            تأكيد الإلغاء
          </Button>
        </div>
      </form>
    </Modal>
  );
};
