/**
 * ASCPT 2.0 Clinical Profile Modal Component
 *
 * Provides a form modal to edit or initialize the patient's clinicalSheet.
 */

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  clinicalProfileSchema,
  type ClinicalProfileFormValues,
} from '../schemas/clinicalProfileSchemas';
import type { ClinicalProfile } from '../types/clinicalProfileTypes';
import { Modal } from '@/shared/components/ui/Modal';
import { Input } from '@/shared/components/ui/Input';
import { Button } from '@/shared/components/ui/Button';

interface ClinicalProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialProfile: ClinicalProfile | null;
  onSubmit: (values: ClinicalProfileFormValues) => Promise<void>;
  isSubmitting?: boolean;
}

const COMMON_MODALITIES = [
  'TENS',
  'Ultrasound',
  'Infrared',
  'Laser',
  'Hot Packs',
  'Cold Packs',
  'Interferential',
  'Traction',
];

const COMMON_PROCEDURES = [
  'علاج يدوي (Manual Therapy)',
  'إبر جافة (Dry Needling)',
  'حجامة علاجية (Cupping)',
  'إطالات عضلية (Stretching)',
  'تقوية عضلية (Strengthening)',
  'تأهيل التوازن (Balance Training)',
  'تأهيل المشي (Gait Training)',
];

export function ClinicalProfileModal({
  isOpen,
  onClose,
  initialProfile,
  onSubmit,
  isSubmitting = false,
}: ClinicalProfileModalProps) {
  const [selectedModalities, setSelectedModalities] = useState<string[]>(
    initialProfile?.modalities || []
  );
  const [selectedProcedures, setSelectedProcedures] = useState<string[]>(
    initialProfile?.procedures || []
  );

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ClinicalProfileFormValues>({
    resolver: zodResolver(clinicalProfileSchema),
    defaultValues: {
      diagnosis: initialProfile?.diagnosis || '',
      affectedArea: initialProfile?.affectedArea || '',
      programType: initialProfile?.programType || 'regular',
      modalities: initialProfile?.modalities || [],
      procedures: initialProfile?.procedures || [],
      exercises: initialProfile?.exercises || [],
      exerciseDetails: initialProfile?.exerciseDetails || '',
      plannedSessions: initialProfile?.plannedSessions || 12,
      doctorNotes: initialProfile?.doctorNotes || '',
    },
  });

  const toggleModality = (mod: string) => {
    setSelectedModalities((prev) =>
      prev.includes(mod) ? prev.filter((m) => m !== mod) : [...prev, mod]
    );
  };

  const toggleProcedure = (proc: string) => {
    setSelectedProcedures((prev) =>
      prev.includes(proc) ? prev.filter((p) => p !== proc) : [...prev, proc]
    );
  };

  const onFormSubmit = async (values: ClinicalProfileFormValues) => {
    await onSubmit({
      ...values,
      modalities: selectedModalities,
      procedures: selectedProcedures,
    });
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={initialProfile ? 'تعديل الشيت الطبي وخطة العلاج' : 'تسجيل الشيت الطبي الجديد'}
      description="توثيق التشخيص السريري، البرنامج المعتمد، والأجهزة والإجراءات التأهيلية للمريض."
      size="lg"
    >
      <form onSubmit={handleSubmit(onFormSubmit)} className="space-y-4 pt-2">
        {/* Diagnosis */}
        <div>
          <Input
            id="diagnosis"
            label="التشخيص الطبي العام *"
            {...register('diagnosis')}
            error={errors.diagnosis?.message}
            placeholder="مثال: انزلاق غضروفي قطني L4-L5 / عرق النسا"
          />
        </div>

        {/* Affected Area & Program Type */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <Input
              id="affectedArea"
              label="المنطقة أو العضو المصاب"
              {...register('affectedArea')}
              error={errors.affectedArea?.message}
              placeholder="مثال: الفقرات القطنية، الطرف السفلي الأيمن"
            />
          </div>

          <div>
            <label
              htmlFor="programType"
              className="block text-xs font-semibold text-slate-700 mb-1"
            >
              البرنامج العلاجي المعتمد *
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
        </div>

        {/* Modalities Multi-select */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
            الأجهزة الفيزيائية المعتمدة للخطة
          </label>
          <div className="flex flex-wrap gap-2 bg-slate-50 p-2.5 rounded-xl border border-slate-200">
            {COMMON_MODALITIES.map((mod) => {
              const active = selectedModalities.includes(mod);
              return (
                <button
                  key={mod}
                  type="button"
                  onClick={() => toggleModality(mod)}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    active
                      ? 'bg-primary-600 text-white border-primary-600 shadow-xs'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  {mod}
                </button>
              );
            })}
          </div>
        </div>

        {/* Procedures Multi-select */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
            الإجراءات التأهيلية والعلاج اليدوي
          </label>
          <div className="flex flex-wrap gap-2 bg-slate-50 p-2.5 rounded-xl border border-slate-200">
            {COMMON_PROCEDURES.map((proc) => {
              const active = selectedProcedures.includes(proc);
              return (
                <button
                  key={proc}
                  type="button"
                  onClick={() => toggleProcedure(proc)}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    active
                      ? 'bg-primary-600 text-white border-primary-600 shadow-xs'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  {proc}
                </button>
              );
            })}
          </div>
        </div>

        {/* Exercise Details */}
        <div>
          <label
            htmlFor="exerciseDetails"
            className="block text-xs font-semibold text-slate-700 mb-1"
          >
            خطة التمارين التأهيلية والواجب المنزلي
          </label>
          <textarea
            id="exerciseDetails"
            {...register('exerciseDetails')}
            rows={3}
            className="w-full p-2.5 border border-slate-300 rounded-lg text-xs focus:ring-2 focus:ring-primary-200"
            placeholder="اكتب التمارين المطلوبة وتكرارها..."
          />
        </div>

        {/* Doctor Notes */}
        <div>
          <label
            htmlFor="doctorNotes"
            className="block text-xs font-semibold text-slate-700 mb-1"
          >
            ملاحظات الطبيب الاستشاري
          </label>
          <textarea
            id="doctorNotes"
            {...register('doctorNotes')}
            rows={2}
            className="w-full p-2.5 border border-slate-300 rounded-lg text-xs focus:ring-2 focus:ring-primary-200"
            placeholder="ملاحظات سريرية أو موانع علاجية..."
          />
        </div>

        {/* Action Buttons */}
        <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
          <Button type="button" variant="outline" onClick={onClose} disabled={isSubmitting}>
            إلغاء
          </Button>
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            {isSubmitting ? 'جاري الحفظ...' : 'حفظ الشيت الطبي'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
