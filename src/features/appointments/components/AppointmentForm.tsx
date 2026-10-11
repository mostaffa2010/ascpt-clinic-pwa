import { useState } from 'react';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  appointmentFormSchema,
  type AppointmentFormValues,
} from '../schemas/appointmentSchemas';
import { DatePicker } from './DatePicker';
import {
  DEFAULT_APPT_SLOTS,
  DAYS_CONFIG,
  getLocalDateStr,
  isFriday,
} from '../utils/appointmentUtils';
import { useDoctors } from '@/features/auth/hooks/useDoctors';
import type { DoctorSummary } from '@/features/auth/api/userProfileApi';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Button } from '@/shared/components/ui/Button';
import { Alert } from '@/shared/components/ui/Alert';
import { Card, CardContent } from '@/shared/components/ui/Card';

interface AppointmentFormProps {
  initialValues?: Partial<AppointmentFormValues>;
  availablePatients?: Array<{ id: string; name: string; phone?: string }>;
  availableDoctors?: DoctorSummary[];
  onSubmit: (values: AppointmentFormValues) => Promise<void>;
  onCancel?: () => void;
  isSubmitting?: boolean;
  serverError?: string | null;
}

export function AppointmentForm({
  initialValues,
  availablePatients = [],
  availableDoctors,
  onSubmit,
  onCancel,
  isSubmitting = false,
  serverError = null,
}: AppointmentFormProps) {
  // Retrieve real active doctors from staff directory
  const { doctors: fetchedDoctors, isLoading: isDoctorsLoading } = useDoctors();
  const doctors = availableDoctors && availableDoctors.length > 0 ? availableDoctors : fetchedDoctors;

  // Compute safe initial date: if today is Friday, pick tomorrow
  const today = new Date();
  const defaultDate = isFriday(getLocalDateStr(today))
    ? getLocalDateStr(new Date(today.getTime() + 24 * 60 * 60 * 1000))
    : getLocalDateStr(today);

  const [selectedPreset, setSelectedPreset] = useState<'sat_mon_wed' | 'sun_tue_thu' | 'daily' | 'custom'>('sat_mon_wed');

  const {
    register,
    handleSubmit,
    control,
    setValue,
    watch,
    formState: { errors },
  } = useForm<AppointmentFormValues>({
    resolver: zodResolver(appointmentFormSchema),
    defaultValues: {
      patientId: initialValues?.patientId || '',
      patientName: initialValues?.patientName || '',
      patientPhone: initialValues?.patientPhone || '',
      doctorId: initialValues?.doctorId || '',
      doctorName: initialValues?.doctorName || '',
      timeSlot: initialValues?.timeSlot || DEFAULT_APPT_SLOTS[0]?.key || '15:30',
      date: initialValues?.date || defaultDate,
      isRecurring: initialValues?.isRecurring ?? false,
      daysOfWeek: initialValues?.daysOfWeek || [6, 1, 3],
      daysPattern: initialValues?.daysPattern || 'sat_mon_wed',
      bodyPart: initialValues?.bodyPart || '',
      notes: initialValues?.notes || '',
      isWalkIn: initialValues?.isWalkIn ?? false,
    },
  });

  const isRecurring = watch('isRecurring');
  const selectedDays = watch('daysOfWeek') || [];
  const selectedDoctorId = watch('doctorId');

  const handleDoctorChange = (docId: string) => {
    const doc = doctors.find((d) => d.id === docId);
    setValue('doctorId', docId, { shouldValidate: true });
    setValue('doctorName', doc ? doc.name : 'طبيب المركز', { shouldValidate: true });

    if (doc?.shift === 'sun_tue_thu') {
      setValue('daysOfWeek', [0, 2, 4], { shouldValidate: true });
      setValue('daysPattern', 'sun_tue_thu');
      setSelectedPreset('sun_tue_thu');
    } else {
      setValue('daysOfWeek', [6, 1, 3], { shouldValidate: true });
      setValue('daysPattern', 'sat_mon_wed');
      setSelectedPreset('sat_mon_wed');
    }
  };

  const handlePresetSelect = (preset: 'sat_mon_wed' | 'sun_tue_thu' | 'daily') => {
    setSelectedPreset(preset);
    setValue('daysPattern', preset);
    if (preset === 'sat_mon_wed') {
      setValue('daysOfWeek', [6, 1, 3], { shouldValidate: true });
    } else if (preset === 'sun_tue_thu') {
      setValue('daysOfWeek', [0, 2, 4], { shouldValidate: true });
    } else if (preset === 'daily') {
      setValue('daysOfWeek', [6, 0, 1, 2, 3, 4], { shouldValidate: true });
    }
  };

  const toggleDay = (dayIdx: number) => {
    if (dayIdx === 5) return; // Strict rejection of Friday
    let updated: number[];
    if (selectedDays.includes(dayIdx)) {
      updated = selectedDays.filter((d) => d !== dayIdx);
    } else {
      updated = [...selectedDays, dayIdx];
    }
    setValue('daysOfWeek', updated, { shouldValidate: true });
    setValue('daysPattern', 'custom');
    setSelectedPreset('custom');
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-6" noValidate>
      {serverError && (
        <Alert variant="error" title="تعذر حفظ الموعد">
          {serverError}
        </Alert>
      )}

      {/* Patient Section */}
      <Card>
        <CardContent className="p-4 sm:p-6 space-y-4">
          <h3 className="font-bold text-base text-slate-900 border-b border-slate-100 pb-2">
            بيانات المريض
          </h3>

          {availablePatients.length > 0 ? (
            <div className="space-y-3">
              <label htmlFor="patient-select" className="block text-sm font-medium text-slate-700">
                اختيار المريض من السجل
              </label>
              <select
                id="patient-select"
                className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-primary-200"
                onChange={(e) => {
                  const p = availablePatients.find((x) => x.id === e.target.value);
                  if (p) {
                    setValue('patientId', p.id, { shouldValidate: true });
                    setValue('patientName', p.name, { shouldValidate: true });
                    setValue('patientPhone', p.phone || '', { shouldValidate: true });
                  }
                }}
              >
                <option value="">-- اضغط لاختيار المريض --</option>
                {availablePatients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} {p.phone ? `(${p.phone})` : ''}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              id="patient-id"
              label="رقم ملف المريض / الكود"
              {...register('patientId')}
              error={errors.patientId?.message}
              placeholder="مثال: p-1024"
            />

            <Input
              id="patient-name"
              label="اسم المريض بالكامل"
              {...register('patientName')}
              error={errors.patientName?.message}
              placeholder="مثال: محمد أحمد علي"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              id="patient-phone"
              label="رقم الهاتف (اختياري)"
              {...register('patientPhone')}
              error={errors.patientPhone?.message}
              placeholder="مثال: 01012345678"
            />

            <Input
              id="appt-body-part"
              label="العضو / المنطقة المعالجة (اختياري)"
              {...register('bodyPart')}
              error={errors.bodyPart?.message}
              placeholder="مثال: الفقرات العنقية، الركبة اليمنى"
            />
          </div>
        </CardContent>
      </Card>

      {/* Doctor & Timing Section */}
      <Card>
        <CardContent className="p-4 sm:p-6 space-y-4">
          <h3 className="font-bold text-base text-slate-900 border-b border-slate-100 pb-2">
            جدول الموعد والطبيب المعالج
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="doctor-select" className="block text-sm font-medium text-slate-700 mb-1">
                الطبيب المعالج
              </label>
              <select
                id="doctor-select"
                value={selectedDoctorId}
                onChange={(e) => handleDoctorChange(e.target.value)}
                disabled={isDoctorsLoading && doctors.length === 0}
                className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-primary-200"
              >
                <option value="">-- اضغط لاختيار الطبيب المعالج --</option>
                {doctors.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} {d.shift ? `(شفت: ${d.shift === 'sun_tue_thu' ? 'أحد - ثلاثاء - خميس' : 'سبت - إثنين - أربع'})` : ''}
                  </option>
                ))}
              </select>
              {errors.doctorId && (
                <p className="mt-1 text-xs text-danger-600 font-medium">{errors.doctorId.message}</p>
              )}
            </div>

            <Select
              id="appt-slot"
              label="توقيت الحجز (الوردية)"
              {...register('timeSlot')}
              error={errors.timeSlot?.message}
              options={DEFAULT_APPT_SLOTS.map((s) => ({
                value: s.key,
                label: `${s.label} (${s.key})`,
              }))}
            />
          </div>

          {/* Accessible Date Picker */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
            <Controller
              name="date"
              control={control}
              render={({ field }) => (
                <DatePicker
                  value={field.value}
                  onChange={field.onChange}
                  error={errors.date?.message}
                  label="تاريخ الحجز (عدا الجمعة)"
                />
              )}
            />

            <div className="flex flex-col justify-end space-y-2">
              <label className="flex items-center gap-2 cursor-pointer min-h-[44px] px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50">
                <input
                  type="checkbox"
                  {...register('isWalkIn')}
                  className="rounded border-slate-300 text-primary-600 focus:ring-primary-500 h-4 w-4"
                />
                <span className="text-sm font-medium text-slate-700">
                  حضور مباشر بدون موعد مسبق (Walk-in)
                </span>
              </label>
            </div>
          </div>

          {/* Recurring Schedule Switcher */}
          <div className="pt-3 border-t border-slate-100 space-y-3">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                {...register('isRecurring')}
                className="rounded border-slate-300 text-primary-600 focus:ring-primary-500 h-4 w-4"
              />
              <span className="text-sm font-bold text-slate-800">
                تثبيت كموعد أسبوعي دوري متكرر
              </span>
            </label>

            {isRecurring && (
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-slate-600">الأيام المقترحة:</span>
                  <Button
                    type="button"
                    size="sm"
                    variant={selectedPreset === 'sat_mon_wed' ? 'primary' : 'outline'}
                    onClick={() => handlePresetSelect('sat_mon_wed')}
                    className="text-xs py-1"
                  >
                    سبت - إثنين - أربع
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={selectedPreset === 'sun_tue_thu' ? 'primary' : 'outline'}
                    onClick={() => handlePresetSelect('sun_tue_thu')}
                    className="text-xs py-1"
                  >
                    أحد - ثلاثاء - خميس
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={selectedPreset === 'daily' ? 'primary' : 'outline'}
                    onClick={() => handlePresetSelect('daily')}
                    className="text-xs py-1"
                  >
                    يومياً (عدا الجمعة)
                  </Button>
                </div>

                {/* Day badges toggle */}
                <div className="flex flex-wrap gap-2 pt-1">
                  {DAYS_CONFIG.map((d) => {
                    const isSelected = selectedDays.includes(d.dayIndex);
                    return (
                      <button
                        key={d.dayIndex}
                        type="button"
                        onClick={() => toggleDay(d.dayIndex)}
                        className={`min-h-[44px] px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                          isSelected
                            ? 'bg-primary-600 text-white shadow-xs'
                            : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {d.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <Input
            id="appt-notes"
            label="ملاحظات الحجز"
            {...register('notes')}
            error={errors.notes?.message}
            placeholder="أي تفاصيل خاصة بالجلسة أو احتياجات المريض..."
          />
        </CardContent>
      </Card>

      {/* Form Submission Actions */}
      <div className="flex flex-col-reverse sm:flex-row items-center justify-end gap-3 pt-2">
        {onCancel && (
          <Button
            type="button"
            variant="ghost"
            onClick={onCancel}
            disabled={isSubmitting}
            className="w-full sm:w-auto min-h-[44px]"
          >
            إلغاء
          </Button>
        )}
        <Button
          type="submit"
          variant="primary"
          isLoading={isSubmitting}
          className="w-full sm:w-auto min-h-[44px] px-6"
        >
          تأكيد وحفظ الموعد
        </Button>
      </div>
    </form>
  );
}
