import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { patientFormSchema, type PatientFormValues } from '../schemas/patientSchemas';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Button } from '@/shared/components/ui/Button';
import { Alert } from '@/shared/components/ui/Alert';
import { Card, CardContent } from '@/shared/components/ui/Card';

export interface PatientFormProps {
  initialValues?: Partial<PatientFormValues>;
  onSubmit: (values: PatientFormValues) => Promise<void>;
  isLoading?: boolean;
  serverError?: string | null;
  onCancel?: () => void;
  submitLabel?: string;
}

export function PatientForm({
  initialValues,
  onSubmit,
  isLoading = false,
  serverError = null,
  onCancel,
  submitLabel = 'حفظ بيانات المريض',
}: PatientFormProps) {
  const {
    register,
    handleSubmit,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<PatientFormValues>({
    resolver: zodResolver(patientFormSchema),
    defaultValues: {
      name: initialValues?.name ?? '',
      phone: initialValues?.phone ?? '',
      age: initialValues?.age,
      gender: initialValues?.gender ?? 'male',
      address: initialValues?.address ?? '',
      billing: initialValues?.billing ?? 'cash',
      insuranceCompany: initialValues?.insuranceCompany ?? '',
      contractType: initialValues?.contractType ?? 'direct',
      approvedSessions: initialValues?.approvedSessions ?? 12,
      approvedBodyParts: initialValues?.approvedBodyParts ?? 1,
      diagnosis: initialValues?.diagnosis ?? '',
      affectedArea: initialValues?.affectedArea ?? '',
      doctor: initialValues?.doctor ?? '',
      programType: initialValues?.programType ?? 'regular',
      notes: initialValues?.notes ?? '',
    },
  });

  const selectedBilling = watch('billing');
  const isInsurance = selectedBilling === 'insurance';

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-6" noValidate>
      {serverError && (
        <Alert variant="error" title="خطأ أثناء الحفظ">
          {serverError}
        </Alert>
      )}

      {/* Section 1: Demographics */}
      <Card>
        <CardContent className="p-4 sm:p-6 space-y-4">
          <h3 className="font-bold text-base text-slate-900 border-b border-slate-100 pb-2">
            البيانات الشخصية والاتصال
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              id="patient-name"
              label="اسم المريض (ثلاثياً)"
              required
              {...register('name')}
              error={errors.name?.message}
              placeholder="مثال: أحمد محمد علي"
            />

            <Input
              id="patient-phone"
              label="رقم الموبايل (11 رقم)"
              required
              {...register('phone')}
              error={errors.phone?.message}
              placeholder="010XXXXXXXX"
              dir="ltr"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Input
              id="patient-age"
              label="العمر (بالسنوات)"
              type="number"
              {...register('age', {
                setValueAs: (v) => (v === '' || v === null || v === undefined ? undefined : Number(v)),
              })}
              error={errors.age?.message}
              placeholder="مثال: 35"
            />

            <Select
              id="patient-gender"
              label="النوع"
              {...register('gender')}
              error={errors.gender?.message}
              options={[
                { value: 'male', label: 'ذكر' },
                { value: 'female', label: 'أنثى' },
              ]}
            />

            <Input
              id="patient-address"
              label="العنوان / المنطقة"
              {...register('address')}
              error={errors.address?.message}
              placeholder="مثال: سموحة، الإسكندرية"
            />
          </div>
        </CardContent>
      </Card>

      {/* Section 2: Billing & Insurance */}
      <Card>
        <CardContent className="p-4 sm:p-6 space-y-4">
          <h3 className="font-bold text-base text-slate-900 border-b border-slate-100 pb-2">
            نظام التعامل والتعاقدات
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Select
              id="patient-billing"
              label="نظام الحساب"
              {...register('billing')}
              error={errors.billing?.message}
              options={[
                { value: 'cash', label: 'نقدي / كشف خاص' },
                { value: 'insurance', label: 'تأمين صحي / تعاقد جهة' },
              ]}
            />

            {isInsurance && (
              <Input
                id="patient-insurance-company"
                label="جهة التعاقد / شركة التأمين"
                required
                {...register('insuranceCompany')}
                error={errors.insuranceCompany?.message}
                placeholder="مثال: نقابة المهندسين، شركة أكسس"
              />
            )}
          </div>

          {isInsurance && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-100">
              <Select
                id="patient-contract-type"
                label="نوع التعاقد"
                {...register('contractType')}
                error={errors.contractType?.message}
                options={[
                  { value: 'direct', label: 'تعاقد مباشر (نقابة/شركة)' },
                  { value: 'indirect', label: 'تعاقد غير مباشر (TPA)' },
                ]}
              />

              <Input
                id="patient-approved-sessions"
                label="الجلسات المعتمدة في الخطاب"
                type="number"
                {...register('approvedSessions', {
                  setValueAs: (v) => (v === '' || v === null || v === undefined ? undefined : Number(v)),
                })}
                error={errors.approvedSessions?.message}
                placeholder="12"
              />

              <Input
                id="patient-approved-body-parts"
                label="عدد الأطراف المعتمدة"
                type="number"
                {...register('approvedBodyParts', {
                  setValueAs: (v) => (v === '' || v === null || v === undefined ? undefined : Number(v)),
                })}
                error={errors.approvedBodyParts?.message}
                placeholder="1"
              />
            </div>
          )}
        </CardContent>
      </Card>

      {/* Section 3: Clinical Summary */}
      <Card>
        <CardContent className="p-4 sm:p-6 space-y-4">
          <h3 className="font-bold text-base text-slate-900 border-b border-slate-100 pb-2">
            التشخيص والمتابعة الطبية الأولية
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              id="patient-diagnosis"
              label="التشخيص الطبي الأولي"
              {...register('diagnosis')}
              error={errors.diagnosis?.message}
              placeholder="مثال: انزلاق غضروفي قطني L4-L5"
            />

            <Input
              id="patient-affected-area"
              label="المنطقة المصابة / الأطراف"
              {...register('affectedArea')}
              error={errors.affectedArea?.message}
              placeholder="مثال: الفقرات القطنية، الطرف السفلي الأيمن"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              id="patient-doctor"
              label="الطبيب المعالج / المحول"
              {...register('doctor')}
              error={errors.doctor?.message}
              placeholder="مثال: د. حسني الجويلي"
            />

            <Input
              id="patient-notes"
              label="ملاحظات إدارية عامة"
              {...register('notes')}
              error={errors.notes?.message}
              placeholder="أي ملاحظات خاصة بالمريض..."
            />
          </div>
        </CardContent>
      </Card>

      {/* Submit / Cancel Actions */}
      <div className="flex flex-col-reverse sm:flex-row items-center justify-end gap-3 pt-2">
        {onCancel && (
          <Button
            type="button"
            variant="outline"
            onClick={onCancel}
            disabled={isLoading || isSubmitting}
            className="w-full sm:w-auto"
          >
            إلغاء
          </Button>
        )}
        <Button
          type="submit"
          variant="primary"
          isLoading={isLoading || isSubmitting}
          className="w-full sm:w-auto min-w-[140px]"
        >
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
