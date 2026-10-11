/**
 * ASCPT 2.0 Patient Clinical Profile (Medical Documentation) Types
 *
 * Represents the persistent medical documentation associated with a patient (clinicalSheet).
 */

export type ClinicalProgramType =
  | 'regular' // علاج طبيعي عام
  | 'scoliosis' // تأهيل اعوجاج العمود الفقري (سكوليوزس)
  | 'hemiplegia' // تأهيل الشلل النصفي
  | 'quadriplegia'; // تأهيل الشلل الرباعي / أطفال

export interface ClinicalProfile {
  diagnosis: string; // التشخيص الطبي
  affectedArea?: string; // المنطقة المصابة
  programType: ClinicalProgramType; // البرنامج العلاجي
  modalities: string[]; // الأجهزة المستخدمة (e.g. TENS, Ultrasound)
  procedures: string[]; // الإجراءات العلاجية (e.g. Manual therapy, Dry needling)
  exercises: string[]; // التمارين التأهيلية
  exerciseDetails?: string; // تفاصيل خطة التمارين
  plannedSessions?: number | string; // عدد الجلسات المخطط لها
  doctorNotes?: string; // ملاحظات الطبيب الاستشاري
  lastUpdated?: string; // تاريخ آخر تحديث
  updatedBy?: string; // اسم الطبيب أو المستخدم المحدّث
}

export interface UpdateClinicalProfileInput {
  diagnosis: string;
  affectedArea?: string;
  programType?: ClinicalProgramType;
  modalities?: string[];
  procedures?: string[];
  exercises?: string[];
  exerciseDetails?: string;
  plannedSessions?: number | string;
  doctorNotes?: string;
}
