/**
 * ASCPT 2.0 Clinical Session Recording Form Component
 *
 * Implements clinical session and examination creation with:
 * - Dynamic doctor sourcing from Firestore /users via useDoctors()
 * - Entry mode switching (جلسة علاج طبيعي vs كشف سريري vs زيارة منزلية)
 * - Custom DatePicker preventing Friday booking
 * - Body parts tag selector (bypassed for examinations)
 * - Accessible touch targets >= 44px
 */

import { useState } from 'react';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  createClinicalSessionSchema,
  type CreateClinicalSessionFormValues,
} from '../schemas/clinicalSessionSchemas';
import type { ClinicalEntryType } from '../types/clinicalSessionTypes';
import type { ClinicalProgramType } from '../types/clinicalProfileTypes';
import { DatePicker } from '@/features/appointments/components/DatePicker';
import { useDoctors } from '@/features/auth';
import { isFriday, getLocalDateStr } from '@/features/appointments/utils/appointmentUtils';
import { Button } from '@/shared/components/ui/Button';
import { Alert } from '@/shared/components/ui/Alert';
import { Card, CardContent } from '@/shared/components/ui/Card';

interface SessionFormProps {
  patientId: string;
  patientName: string;
  defaultProgramType?: ClinicalProgramType;
  onSubmit: (values: CreateClinicalSessionFormValues) => Promise<void>;
  onCancel?: () => void;
  isSubmitting?: boolean;
  serverError?: string | null;
}

const COMMON_BODY_PARTS = [
  'الرقبة (عنقية)',
  'الكتف الأيمن',
  'الكتف الأيسر',
  'الفقرات الصدرية',
  'الفقرات القطنية (أسفل الظهر)',
  'مفصل الفخذ الأيمن',
  'مفصل الفخذ الأيسر',
  'الركبة اليمنى',
  'الركبة اليسرى',
  'الكاحل والقدم اليمنى',
  'الكاحل والقدم اليسرى',
  'الرسغ واليد',
  'شلل وجهي (العصب السابع)',
];

export function SessionForm({
  patientId,
  patientName,
  defaultProgramType = 'regular',
  onSubmit,
  onCancel,
  isSubmitting = false,
  serverError = null,
}: SessionFormProps) {
  const { doctors, isLoading: isDoctorsLoading } = useDoctors();

  // Compute safe non-Friday initial date
  const today = new Date();
  const initialDate = isFriday(getLocalDateStr(today))
    ? getLocalDateStr(new Date(today.getTime() + 24 * 60 * 60 * 1000))
    : getLocalDateStr(today);

  const [selectedParts, setSelectedParts] = useState<string[]>([]);

  const {
    register,
    handleSubmit,
    control,
    watch,
    setValue,
    formState: { errors },
  } = useForm<CreateClinicalSessionFormValues>({
    resolver: zodResolver(createClinicalSessionSchema),
    defaultValues: {
      patientId,
      doctorId: '',
      date: initialDate,
      entryType: 'session',
      programType: defaultProgramType || 'regular',
      bodyParts: [],
      notes: '',
      visitType: 'clinic',
      payType: 'cash',
      amountPaid: 0,
    },
  });

  const entryType = watch('entryType');
  const isExam = entryType === 'examination';
  const isHome = entryType === 'home_visit';

  const handleEntryTypeChange = (type: ClinicalEntryType) => {
    setValue('entryType', type);
    setValue('visitType', type === 'home_visit' ? 'home' : 'clinic');
    if (type === 'examination') {
      setSelectedParts([]);
      setValue('bodyParts', []);
    }
  };

  const toggleBodyPart = (part: string) => {
    const updated = selectedParts.includes(part)
      ? selectedParts.filter((p) => p !== part)
      : [...selectedParts, part];
    setSelectedParts(updated);
    setValue('bodyParts', updated);
  };

  const handleFormSubmit = async (values: CreateClinicalSessionFormValues) => {
    await onSubmit({
      ...values,
      bodyParts: isExam ? [] : selectedParts,
      visitType: isHome ? 'home' : 'clinic',
    });
  };

  return (
    <form onSubmit={handleSubmit(handleFormSubmit)} className="space-y-6 max-w-2xl mx-auto">
      {serverError && (
        <Alert variant="error" title="خطأ أثناء تسجيل الحركة">
          {serverError}
        </Alert>
      )}

      {/* Entry Type Selector Tabs */}
      <div>
        <label className="block text-xs font-bold text-slate-700 mb-2">
          نوع الحركة السريرية *
        </label>
        <div className="grid grid-cols-3 gap-2 bg-slate-100 p-1.5 rounded-xl border border-slate-200">
          <button
            type="button"
            onClick={() => handleEntryTypeChange('session')}
            className={`min-h-[44px] rounded-lg text-xs font-bold transition-all ${
              entryType === 'session'
                ? 'bg-white text-primary-700 shadow-2xs border border-slate-200'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            جلسة علاج طبيعي
          </button>

          <button
            type="button"
            onClick={() => handleEntryTypeChange('examination')}
            className={`min-h-[44px] rounded-lg text-xs font-bold transition-all ${
              entryType === 'examination'
                ? 'bg-white text-warning-700 shadow-2xs border border-slate-200'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            كشف طبي / استشارة
          </button>

          <button
            type="button"
            onClick={() => handleEntryTypeChange('home_visit')}
            className={`min-h-[44px] rounded-lg text-xs font-bold transition-all ${
              entryType === 'home_visit'
                ? 'bg-white text-info-700 shadow-2xs border border-slate-200'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            زيارة منزلية
          </button>
        </div>
      </div>

      <Card className="border-slate-200 shadow-2xs">
        <CardContent className="p-4 sm:p-5 space-y-4">
          {/* Patient Display Banner */}
          <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 flex items-center justify-between">
            <span className="text-xs text-slate-500">اسم المريض:</span>
            <span className="text-sm font-bold text-slate-900">{patientName}</span>
          </div>

          {/* Doctor Selection */}
          <div>
            <label htmlFor="doctorId" className="block text-xs font-semibold text-slate-700 mb-1">
              الطبيب القائم بالحركة *
            </label>
            <select
              id="doctorId"
              {...register('doctorId')}
              disabled={isDoctorsLoading}
              className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white focus:ring-2 focus:ring-primary-200"
            >
              <option value="">
                {isDoctorsLoading ? 'جاري تحميل الأطباء...' : 'اختر الطبيب المعالج...'}
              </option>
              {doctors.map((doc) => (
                <option key={doc.id} value={doc.id}>
                  {doc.name}
                </option>
              ))}
            </select>
            {errors.doctorId && (
              <p className="text-xs text-danger-600 mt-1">{errors.doctorId.message}</p>
            )}
          </div>

          {/* Date Picker */}
          <div>
            <Controller
              control={control}
              name="date"
              render={({ field }) => (
                <DatePicker
                  value={field.value}
                  onChange={field.onChange}
                  label="تاريخ الجلسة / الكشف *"
                  error={errors.date?.message}
                />
              )}
            />
          </div>

          {/* Clinical Program (For therapy sessions and home visits) */}
          {!isExam && (
            <div>
              <label
                htmlFor="programType"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                البرنامج العلاجي *
              </label>
              <select
                id="programType"
                {...register('programType')}
                className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white focus:ring-2 focus:ring-primary-200"
              >
                <option value="regular">علاج طبيعي عام (Regular)</option>
                <option value="scoliosis">تأهيل اعوجاج العمود الفقري (Scoliosis)</option>
                <option value="hemiplegia">تأهيل الشلل النصفي (Hemiplegia)</option>
                <option value="quadriplegia">تأهيل الشلل الرباعي والأطفال (Quadriplegia)</option>
              </select>
            </div>
          )}

          {/* Treated Body Parts (For therapy sessions and home visits) */}
          {!isExam && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                المناطق والأعضاء المعالجة في هذه الجلسة
              </label>
              <div className="flex flex-wrap gap-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
                {COMMON_BODY_PARTS.map((part) => {
                  const isSelected = selectedParts.includes(part);
                  return (
                    <button
                      key={part}
                      type="button"
                      onClick={() => toggleBodyPart(part)}
                      className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                        isSelected
                          ? 'bg-primary-600 text-white border-primary-600 shadow-xs'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      {part}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-400 mt-1">
                تم اختيار {selectedParts.length} مناطق علاجية.
              </p>
            </div>
          )}

          {/* Clinical Notes */}
          <div>
            <label htmlFor="notes" className="block text-xs font-semibold text-slate-700 mb-1">
              {isExam ? 'ملاحظات الكشف والتقييم السريري' : 'ملاحظات الجلسة وتطور الحالة'}
            </label>
            <textarea
              id="notes"
              {...register('notes')}
              rows={3}
              className="w-full p-2.5 border border-slate-300 rounded-lg text-xs focus:ring-2 focus:ring-primary-200"
              placeholder={
                isExam
                  ? 'اكتب نتائج الفحص والتقييم السريري وتوصية الاستشاري...'
                  : 'اكتب استجابة المريض للجلسة وملاحظات العلاج...'
              }
            />
            {errors.notes && (
              <p className="text-xs text-danger-600 mt-1">{errors.notes.message}</p>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Form Action Buttons */}
      <div className="flex items-center justify-end gap-3 pt-2">
        {onCancel && (
          <Button
            type="button"
            variant="outline"
            onClick={onCancel}
            disabled={isSubmitting}
            className="min-h-[44px] px-4 text-xs"
          >
            إلغاء
          </Button>
        )}
        <Button
          type="submit"
          variant="primary"
          disabled={isSubmitting || isDoctorsLoading}
          className="min-h-[44px] px-6 text-xs font-bold"
        >
          {isSubmitting
            ? 'جاري التسجيل...'
            : isExam
            ? 'حفظ وتسجيل الكشف'
            : isHome
            ? 'حفظ وتسجيل الزيارة المنزلية'
            : 'حفظ وتسجيل الجلسة'}
        </Button>
      </div>
    </form>
  );
}
