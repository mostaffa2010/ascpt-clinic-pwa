import { useState, useEffect } from 'react';
import { useForm } from 'react-hook-form';
import type { TherapeuticProgram, CreateProgramInput, UpdateProgramInput } from '../types/programTypes';
import { Modal } from '@/shared/components/ui/Modal';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Alert } from '@/shared/components/ui/Alert';
import { useCreateProgram, useUpdateProgram } from '../hooks/usePrograms';

export interface ProgramModalProps {
  isOpen: boolean;
  onClose: () => void;
  program?: TherapeuticProgram | null;
}

interface FormValues {
  id: string;
  name: string;
  shortName: string;
  defaultPatientPrice: number;
  juniorDoctorRate: number;
  seniorDoctorRate: number;
  description: string;
}

export function ProgramModal({ isOpen, onClose, program }: ProgramModalProps) {
  const isEdit = Boolean(program);
  const isRegular = program?.id.toLowerCase() === 'regular';
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const createMutation = useCreateProgram();
  const updateMutation = useUpdateProgram();

  const { register, handleSubmit, reset } = useForm<FormValues>({
    defaultValues: {
      id: program?.id || '',
      name: program?.name || '',
      shortName: program?.shortName || '',
      defaultPatientPrice: program?.defaultPatientPrice ?? 0,
      juniorDoctorRate: program?.juniorDoctorRate ?? 40,
      seniorDoctorRate: program?.seniorDoctorRate ?? 50,
      description: program?.description || '',
    },
  });

  useEffect(() => {
    if (program) {
      reset({
        id: program.id,
        name: program.name,
        shortName: program.shortName || '',
        defaultPatientPrice: program.defaultPatientPrice,
        juniorDoctorRate: program.juniorDoctorRate,
        seniorDoctorRate: program.seniorDoctorRate,
        description: program.description || '',
      });
    } else {
      reset({
        id: '',
        name: '',
        shortName: '',
        defaultPatientPrice: 0,
        juniorDoctorRate: 40,
        seniorDoctorRate: 50,
        description: '',
      });
    }
    setErrorMsg(null);
  }, [program, reset, isOpen]);

  const onSubmit = async (values: FormValues) => {
    setErrorMsg(null);
    try {
      if (isEdit && program) {
        const updatePayload: UpdateProgramInput = {
          name: values.name.trim(),
          shortName: values.shortName.trim() || undefined,
          defaultPatientPrice: Number(values.defaultPatientPrice) || 0,
          juniorDoctorRate: Number(values.juniorDoctorRate) || 0,
          seniorDoctorRate: Number(values.seniorDoctorRate) || 0,
          description: values.description.trim() || undefined,
        };
        await updateMutation.mutateAsync({ programId: program.id, input: updatePayload });
      } else {
        const createPayload: CreateProgramInput = {
          id: values.id.trim().toLowerCase(),
          name: values.name.trim(),
          shortName: values.shortName.trim() || undefined,
          defaultPatientPrice: Number(values.defaultPatientPrice) || 0,
          juniorDoctorRate: Number(values.juniorDoctorRate) || 0,
          seniorDoctorRate: Number(values.seniorDoctorRate) || 0,
          description: values.description.trim() || undefined,
          isActive: true,
        };
        await createMutation.mutateAsync(createPayload);
      }
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'حدث خطأ أثناء حفظ البرنامج العلاجي.');
    }
  };

  const isPending = createMutation.isPending || updateMutation.isPending;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={isEdit ? `تعديل البرنامج: ${program?.name}` : 'إضافة برنامج علاجي جديد'}
      size="lg"
    >
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4 text-right">
        {errorMsg && (
          <Alert variant="error" title="خطأ في الحفظ">
            {errorMsg}
          </Alert>
        )}

        {isRegular && (
          <Alert variant="info" title="برنامج أساسي محمي">
            هذا هو البرنامج الأساسي للمركز. معرفه ثابت دائماً (regular) ومحمي من الحذف أو التعطيل لضمان استقرار العمليات التاريخية.
          </Alert>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Input
            label="معرف البرنامج بالإنجليزية (Slug) *"
            placeholder="e.g. scoliosis, sports_acl"
            disabled={isEdit}
            {...register('id', { required: !isEdit })}
            helperText={isEdit ? 'المعرف غير قابل للتعديل بعد الإنشاء.' : 'أحرف إنجليزية وأرقام وشرطات فقط.'}
          />

          <Input
            label="اسم البرنامج بالعربية *"
            placeholder="e.g. تأهيل اعوجاج العمود الفقري"
            {...register('name', { required: true })}
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Input
            label="سعر الجلسة للمريض (ج.م) *"
            type="number"
            min={0}
            placeholder="0 للأسعار اليدوية أو غير المحددة"
            {...register('defaultPatientPrice', { required: true, valueAsNumber: true })}
          />

          <Input
            label="أتعاب طبيب ممارس (Junior) *"
            type="number"
            min={0}
            placeholder="40"
            {...register('juniorDoctorRate', { required: true, valueAsNumber: true })}
          />

          <Input
            label="أتعاب استشاري (Senior) *"
            type="number"
            min={0}
            placeholder="50"
            {...register('seniorDoctorRate', { required: true, valueAsNumber: true })}
          />
        </div>

        <div>
          <Input
            label="الاسم المختصر (اختياري)"
            placeholder="e.g. جنف"
            {...register('shortName')}
          />
        </div>

        <div>
          <Input
            label="الوصف والملاحظات السريرية (اختياري)"
            placeholder="وصف البرنامج ودواعي استخدامه"
            {...register('description')}
          />
        </div>

        <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
          <Button type="button" variant="outline" onClick={onClose} disabled={isPending}>
            إلغاء
          </Button>
          <Button type="submit" variant="primary" isLoading={isPending}>
            {isEdit ? 'حفظ التعديلات' : 'إضافة البرنامج'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
