import { useState } from 'react';
import type { TherapeuticProgram } from '../types/programTypes';
import { Modal } from '@/shared/components/ui/Modal';
import { Button } from '@/shared/components/ui/Button';
import { Alert } from '@/shared/components/ui/Alert';
import { useDeleteProgram } from '../hooks/usePrograms';

export interface ProgramDeleteModalProps {
  isOpen: boolean;
  onClose: () => void;
  program: TherapeuticProgram;
}

export function ProgramDeleteModal({ isOpen, onClose, program }: ProgramDeleteModalProps) {
  const isRegular = program.id.toLowerCase() === 'regular';
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const deleteMutation = useDeleteProgram();

  const handleDelete = async () => {
    setErrorMsg(null);
    try {
      await deleteMutation.mutateAsync(program.id);
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'حدث خطأ أثناء محاولة حذف البرنامج.');
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="تأكيد حذف البرنامج العلاجي"
      size="md"
    >
      <div className="space-y-4 text-right">
        {errorMsg && (
          <Alert variant="error" title="خطأ في الحذف">
            {errorMsg}
          </Alert>
        )}

        {isRegular ? (
          <Alert variant="error" title="إجراء محظور">
            لا يمكن حذف البرنامج الأساسي للمركز (regular) لأنه يمثل المرجع الأساسي المعتمد لكافة الجلسات والأسعار.
          </Alert>
        ) : (
          <Alert variant="warning" title="تنبيه هـام">
            أنت على وشك حذف البرنامج العلاجي <strong>{program.name}</strong> ({program.id}).
            هذا الإجراء سيقوم بإزالة البرنامج من دليل البرامج العلاجية المتاحة.
          </Alert>
        )}

        <div className="flex items-center justify-end gap-3 pt-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={deleteMutation.isPending}>
            إلغاء
          </Button>
          <Button
            type="button"
            variant="danger"
            onClick={handleDelete}
            disabled={isRegular}
            isLoading={deleteMutation.isPending}
          >
            تأكيد الحذف
          </Button>
        </div>
      </div>
    </Modal>
  );
}
