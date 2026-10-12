import { useState } from 'react';
import { Modal } from '@/shared/components/ui/Modal';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Alert } from '@/shared/components/ui/Alert';

interface VoidConfirmModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  description: string;
  itemName: string;
  onConfirm: (reason: string) => Promise<void>;
}

export function VoidConfirmModal({
  isOpen,
  onClose,
  title,
  description,
  itemName,
  onConfirm,
}: VoidConfirmModalProps) {
  const [reason, setReason] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!reason || reason.trim().length < 3) {
      setErrorMsg('يرجى كتابة سبب الإلغاء (3 أحرف على الأقل).');
      return;
    }

    try {
      setIsLoading(true);
      await onConfirm(reason.trim());
      setReason('');
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'حدث خطأ أثناء تنفيذ الإلغاء.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={title} description={description} size="sm">
      <form onSubmit={handleSubmit} className="space-y-4 text-right">
        {errorMsg && <Alert variant="error">{errorMsg}</Alert>}

        <div className="bg-rose-50 p-3 rounded border border-rose-200 text-xs text-rose-800">
          هل أنت متأكد من إلغاء <span className="font-bold">{itemName}</span>؟ هذا الإجراء سيتم تسجيله في سجل التدقيق.
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            سبب الإلغاء <span className="text-danger-600">*</span>
          </label>
          <Input
            type="text"
            placeholder="اكتب سبب الإلغاء..."
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
            autoFocus
          />
        </div>

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
          <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={isLoading}>
            تراجع
          </Button>
          <Button
            type="submit"
            variant="outline"
            size="sm"
            disabled={isLoading}
            className="text-danger-600 hover:bg-danger-50 border-danger-200 min-w-20"
          >
            {isLoading ? 'جاري الإلغاء...' : 'تأكيد الإلغاء'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
