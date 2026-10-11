import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { DoctorProfile, UpdateDoctorConfigInput } from '../types/doctorTypes';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Alert } from '@/shared/components/ui/Alert';
import { Card } from '@/shared/components/ui/Card';
import { useUpdateDoctorConfig } from '../hooks/useDoctorConfig';
import { useProgramCatalog } from '@/features/programs/hooks/usePrograms';

export interface DoctorConfigFormProps {
  doctor: DoctorProfile;
  onSuccess?: () => void;
}

interface FormValues {
  name: string;
  shiftLegacy: 'sat_mon_wed' | 'sun_tue_thu' | 'all';
  shiftStart: string;
  shiftEnd: string;
  maxPatientsPerShift?: number;
  seniorityLevel: 'junior' | 'senior';
  canExamine: boolean;
  examinationRate: number;
  regularSessionRate: number;
  scoliosisRate: number;
  hemiplegiaRate: number;
  quadriplegiaRate: number;
  specialSessionRate: number;
}

export function DoctorConfigForm({ doctor, onSuccess }: DoctorConfigFormProps) {
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [customRates, setCustomRates] = useState<Record<string, number>>(() => ({
    ...(doctor.rateConfig.customProgramRates || {}),
  }));

  const { data: programCatalog } = useProgramCatalog();
  const updateMutation = useUpdateDoctorConfig();

  const { register, handleSubmit, watch } = useForm<FormValues>({
    defaultValues: {
      name: doctor.name,
      shiftLegacy: doctor.schedule.shiftLegacy || 'sat_mon_wed',
      shiftStart: doctor.schedule.shiftStart || '14:00',
      shiftEnd: doctor.schedule.shiftEnd || '21:00',
      maxPatientsPerShift: doctor.schedule.maxPatientsPerShift,
      seniorityLevel: doctor.rateConfig.seniorityLevel || 'junior',
      canExamine: doctor.rateConfig.canExamine || false,
      examinationRate: doctor.rateConfig.examinationRate || 0,
      regularSessionRate: doctor.rateConfig.legacyRates.regularSessionRate || 40,
      scoliosisRate: doctor.rateConfig.legacyRates.scoliosisRate || 80,
      hemiplegiaRate: doctor.rateConfig.legacyRates.hemiplegiaRate || 60,
      quadriplegiaRate: doctor.rateConfig.legacyRates.quadriplegiaRate || 60,
      specialSessionRate: doctor.rateConfig.legacyRates.specialSessionRate || 0,
    },
  });

  const canExamine = watch('canExamine');

  const onSubmit = async (values: FormValues) => {
    setErrorMsg(null);
    setSuccessMsg(null);

    const sanitizedCustomRates: Record<string, number> = {};
    for (const [key, val] of Object.entries(customRates)) {
      if (typeof val === 'number' && val > 0) {
        sanitizedCustomRates[key] = val;
      }
    }

    const payload: UpdateDoctorConfigInput = {
      targetUid: doctor.uid,
      name: values.name,
      schedule: {
        shiftLegacy: values.shiftLegacy,
        shiftStart: values.shiftStart,
        shiftEnd: values.shiftEnd,
        maxPatientsPerShift: values.maxPatientsPerShift || undefined,
      },
      rateConfig: {
        seniorityLevel: values.seniorityLevel,
        canExamine: values.canExamine,
        examinationRate: values.examinationRate,
        customProgramRates: sanitizedCustomRates,
        legacyRates: {
          regularSessionRate: values.regularSessionRate,
          scoliosisRate: values.scoliosisRate,
          hemiplegiaRate: values.hemiplegiaRate,
          quadriplegiaRate: values.quadriplegiaRate,
          pediatricRate: values.quadriplegiaRate,
          specialSessionRate: values.specialSessionRate,
        },
      },
    };

    try {
      await updateMutation.mutateAsync(payload);
      setSuccessMsg('تم حفظ وتحديث إعدادات الطبيب والأسعار والشفت بنجاح.');
      if (onSuccess) onSuccess();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل تحديث بيانات الطبيب.');
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-6 text-right">
      {successMsg && (
        <Alert variant="success" title="تم الحفظ">
          {successMsg}
        </Alert>
      )}

      {errorMsg && (
        <Alert variant="error" title="خطأ في الحفظ">
          {errorMsg}
        </Alert>
      )}

      {/* Basic Profile */}
      <Card className="p-5 space-y-4">
        <h3 className="font-bold text-slate-800 text-base border-b border-slate-100 pb-2">
          البيانات الأساسية والمستوى المهني
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Input
            label="اسم الطبيب *"
            placeholder="د. الاسم الكامل"
            {...register('name', { required: true })}
          />

          <Select
            label="المستوى المهني (Seniority Level) *"
            options={[
              { value: 'junior', label: 'طبيب ممارس / مساعد (Junior)' },
              { value: 'senior', label: 'طبيب أول / استشاري (Senior)' },
            ]}
            {...register('seniorityLevel')}
          />
        </div>
      </Card>

      {/* Operational Scheduling */}
      <Card className="p-5 space-y-4">
        <div>
          <h3 className="font-bold text-slate-800 text-base">
            إعدادات الشفت ومواعيد الحضور
          </h3>
          <p className="text-xs text-slate-500 mt-1">
            مواعيد العمل والشفتات تنظيمية فقط لتنسيق جدول المواعيد بالاستقبال، ولا تؤثر على حساب أتعاب الطبيب (الأتعاب بالقطعة والنسبة). يوم الجمعة مستبعد كعطلة أسبوعية للمركز.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
          <Select
            label="شفت العمل المعتاد *"
            options={[
              { value: 'sat_mon_wed', label: 'السبت / الاثنين / الأربعاء' },
              { value: 'sun_tue_thu', label: 'الأحد / الثلاثاء / الخميس' },
              { value: 'all', label: 'طوال أيام الأسبوع (ما عدا الجمعة)' },
            ]}
            {...register('shiftLegacy')}
          />

          <Input
            label="بداية الشفت *"
            type="text"
            placeholder="14:00"
            {...register('shiftStart')}
          />

          <Input
            label="نهاية الشفت *"
            type="text"
            placeholder="21:00"
            {...register('shiftEnd')}
          />
        </div>

        <div className="max-w-xs">
          <Input
            label="الحد الأقصى للمرضى بالشفت (اختياري)"
            type="number"
            min={1}
            {...register('maxPatientsPerShift', { valueAsNumber: true })}
          />
        </div>
      </Card>

      {/* Rates and Examination */}
      <Card className="p-5 space-y-4">
        <h3 className="font-bold text-slate-800 text-base border-b border-slate-100 pb-2">
          أتعاب الكشف والجلسات العلاجية (قطعة/نسبة)
        </h3>

        <div className="space-y-3">
          <label className="flex items-center gap-2 cursor-pointer text-sm font-medium text-slate-700">
            <input
              type="checkbox"
              className="rounded border-slate-300 text-primary-600 focus:ring-primary-500 h-4 w-4"
              {...register('canExamine')}
            />
            <span>مصرح للطبيب بإجراء الكشف الأولي (Examination)</span>
          </label>

          {canExamine && (
            <div className="max-w-xs pt-1">
              <Input
                label="أتعاب الكشف الأولي (ج.م) *"
                type="number"
                min={0}
                {...register('examinationRate', { valueAsNumber: true })}
              />
            </div>
          )}
        </div>

        <div className="pt-3 border-t border-slate-100">
          <h4 className="text-sm font-semibold text-slate-700 mb-3">
            أسعار الجلسات الافتراضية المخصصة للطبيب (ج.م):
          </h4>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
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
              label="شلل رباعي / أطفال"
              type="number"
              min={0}
              {...register('quadriplegiaRate', { valueAsNumber: true })}
            />
          </div>
          <div className="max-w-xs mt-3">
            <Input
              label="جلسة خاصة / منزلية"
              type="number"
              min={0}
              {...register('specialSessionRate', { valueAsNumber: true })}
            />
          </div>
        </div>
      </Card>

      {/* Custom Program Rates */}
      {programCatalog && programCatalog.length > 0 && (
        <Card className="p-5 space-y-4">
          <div>
            <h3 className="font-bold text-slate-800 text-base">
              أتعاب البرامج السريرية الخاصة (Custom Program Rates)
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              تحديد أتعاب مخصصة لهذا الطبيب يلغي تسعيرة الدليل العامة. إذا تُرِك الحقل فارغاً أو 0، يتم تطبيق أتعاب الدليل تلقائياً وفقاً للمستوى المهني للطبيب ({watch('seniorityLevel') === 'senior' ? 'استشاري Senior' : 'ممارس Junior'}).
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
            {programCatalog
              .filter((prog) => prog.id.toLowerCase() !== 'regular')
              .map((prog) => {
                const currentVal = customRates[prog.id] ?? 0;
                const isSenior = watch('seniorityLevel') === 'senior';
                const defaultRate = isSenior ? prog.seniorDoctorRate : prog.juniorDoctorRate;

                return (
                  <div key={prog.id} className="space-y-1">
                    <Input
                      label={`${prog.name} (ج.م)`}
                      type="number"
                      min={0}
                      placeholder={`الدليل: ${defaultRate} ج.م`}
                      value={currentVal > 0 ? currentVal : ''}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value) || 0;
                        setCustomRates((prev) => ({
                          ...prev,
                          [prog.id]: val,
                        }));
                      }}
                      helperText={currentVal > 0 ? 'مخصصة لهذا الطبيب' : `تطبيق الدليل (${defaultRate} ج.م)`}
                    />
                  </div>
                );
              })}
          </div>
        </Card>
      )}

      <div className="flex items-center justify-end gap-3">
        <Button
          type="submit"
          variant="primary"
          isLoading={updateMutation.isPending}
          className="min-w-[140px]"
        >
          حفظ التعديلات
        </Button>
      </div>
    </form>
  );
}
