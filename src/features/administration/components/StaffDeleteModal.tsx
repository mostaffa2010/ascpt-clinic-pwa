import { useState } from 'react';
import { Modal } from '@/shared/components/ui/Modal';
import { Button } from '@/shared/components/ui/Button';
import { Alert } from '@/shared/components/ui/Alert';
import type { StaffProfile } from '../types/staffTypes';
import { useDeleteStaffUser } from '../hooks/useStaff';

export interface StaffDeleteModalProps {
  staff: StaffProfile;
  isOpen: boolean;
  onClose: () => void;
}

export function StaffDeleteModal({ staff, isOpen, onClose }: StaffDeleteModalProps) {
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const deleteMutation = useDeleteStaffUser();

  const handleDelete = async () => {
    setErrorMsg(null);
    try {
      await deleteMutation.mutateAsync(staff.uid);
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'حدث خطأ أثناء محاولة حذف الموظف من النظام.');
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="تأكيد الحذف النهائي للموظف"
      size="md"
    >
      <div className="space-y-4 text-right">
        <Alert variant="warning" title="تنبيه أمني هام">
          أنت على وشك حذف حساب الموظف <strong>{staff.name}</strong> ({staff.email}) نهائياً من النظام.
          هذا الإجراء سيقوم بحذف بيانات الدخول نهائياً ولا يمكن التراجع عنه.
        </Alert>

        <p className="text-sm text-slate-600">
          إذا كنت ترغب فقط في منع الموظف من الدخول مؤقتاً، يُفضل استخدام خيار <strong>التعطيل</strong> بدلاً من الحذف النهائي.
        </p>

        {errorMsg && (
          <Alert variant="error" title="خطأ">
            {errorMsg}
          </Alert>
        )}

        <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            disabled={deleteMutation.isPending}
          >
            إلغاء
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={handleDelete}
            isLoading={deleteMutation.isPending}
            className="bg-danger-600 hover:bg-danger-700 text-white"
          >
            تأكيد الحذف النهائي
          </Button>
        </div>
      </div>
    </Modal>
  );
}
