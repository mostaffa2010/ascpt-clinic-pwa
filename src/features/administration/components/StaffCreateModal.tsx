import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Modal } from '@/shared/components/ui/Modal';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Alert } from '@/shared/components/ui/Alert';
import { createStaffInputSchema } from '../schemas/staffSchemas';
import type { CreateStaffInput } from '../types/staffTypes';
import { useCreateStaffUser } from '../hooks/useStaff';

export interface StaffCreateModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function StaffCreateModal({ isOpen, onClose }: StaffCreateModalProps) {
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const createMutation = useCreateStaffUser();

  const {
    register,
    handleSubmit,
    watch,
    reset,
    formState: { errors },
  } = useForm<CreateStaffInput>({
    resolver: zodResolver(createStaffInputSchema),
    defaultValues: {
      name: '',
      email: '',
      password: '',
      role: 'doctor',
      shift: 'sat_mon_wed',
      seniorityLevel: 'junior',
      canExamine: false,
      examinationRate: 0,
      regularSessionRate: 40,
      scoliosisRate: 80,
      hemiplegiaRate: 60,
      quadriplegiaRate: 60,
    },
  });

  const selectedRole = watch('role');
  const canExamine = watch('canExamine');

  const onSubmit = async (data: CreateStaffInput) => {
    setErrorMsg(null);
    try {
      await createMutation.mutateAsync(data);
      reset();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'حدث خطأ أثناء إنشاء حساب الموظف.');
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="إضافة موظف جديد للمركز"
      size="lg"
    >
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4 text-right">
        {errorMsg && (
          <Alert variant="error" title="خطأ في الإضافة">
            {errorMsg}
          </Alert>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Input
            label="اسم الموظف بالكامل *"
            placeholder="مثال: د. أحمد محمود"
            error={errors.name?.message}
            {...register('name')}
          />

          <Select
            label="الدور الوظيفي *"
            options={[
              { value: 'doctor', label: 'طبيب معالج (أخصائي علاج طبيعي)' },
              { value: 'receptionist', label: 'موظف استقبال وسكرتارية' },
            ]}
            error={errors.role?.message}
            {...register('role')}
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Input
            label="البريد الإلكتروني *"
            type="email"
            placeholder="name@clinic.com"
            error={errors.email?.message}
            {...register('email')}
          />

          <Input
            label="كلمة المرور المؤقتة *"
            type="password"
            placeholder="٦ أحرف أو أرقام على الأقل"
            error={errors.password?.message}
            {...register('password')}
          />
        </div>

        {selectedRole === 'doctor' && (
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-4 mt-2">
            <h4 className="font-bold text-slate-800 text-sm border-b border-slate-200 pb-2">
              إعدادات الطبيب والشفت والأسعار
            </h4>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Select
                label="شفت العمل المعتاد *"
                options={[
                  { value: 'sat_mon_wed', label: 'السبت / الاثنين / الأربعاء' },
                  { value: 'sun_tue_thu', label: 'الأحد / الثلاثاء / الخميس' },
                  { value: 'all', label: 'طوال أيام الأسبوع (ما عدا الجمعة)' },
                ]}
                {...register('shift')}
              />

              <Select
                label="المستوى المهني (Seniority) *"
                options={[
                  { value: 'junior', label: 'طبيب ممارس / مساعد (Junior)' },
                  { value: 'senior', label: 'طبيب أول / استشاري (Senior)' },
                ]}
                {...register('seniorityLevel')}
              />
            </div>

            <div className="flex items-center gap-3 pt-2">
              <label className="flex items-center gap-2 cursor-pointer text-sm font-medium text-slate-700">
                <input
                  type="checkbox"
                  className="rounded border-slate-300 text-primary-600 focus:ring-primary-500 h-4 w-4"
                  {...register('canExamine')}
                />
                <span>مصرح للطبيب بإجراء الكشف الأولي (Examination)</span>
              </label>
            </div>

            {canExamine && (
              <div className="max-w-xs">
                <Input
                  label="نسبة الكشف الأولي (ج.م)"
                  type="number"
                  min={0}
                  {...register('examinationRate', { valueAsNumber: true })}
                />
              </div>
            )}

            <div className="pt-2">
              <p className="text-xs text-slate-500 mb-2">
                الأسعار الافتراضية للجلسات (قطعة/نسبة):
              </p>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <Input
                  label="جلسة عادية"
                  type="number"
                  min={0}
                  {...register('regularSessionRate', { valueAsNumber: true })}
                />
                <Input
                  label="جنف / اعوجاج"
                  type="number"
                  min={0}
                  {...register('scoliosisRate', { valueAsNumber: true })}
                />
                <Input
                  label="شلل نصفي"
                  type="number"
                  min={0}
                  {...register('hemiplegiaRate', { valueAsNumber: true })}
                />
                <Input
                  label="شلل رباعي/أطفال"
                  type="number"
                  min={0}
                  {...register('quadriplegiaRate', { valueAsNumber: true })}
                />
              </div>
            </div>
          </div>
        )}

        <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            disabled={createMutation.isPending}
          >
            إلغاء
          </Button>
          <Button
            type="submit"
            variant="primary"
            isLoading={createMutation.isPending}
          >
            إنشاء حساب الموظف
          </Button>
        </div>
      </form>
    </Modal>
  );
}
