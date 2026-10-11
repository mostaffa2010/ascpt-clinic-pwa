/**
 * ASCPT 2.0 Clinical Profile Card Component
 *
 * Displays patient's long-lived medical documentation (clinicalSheet).
 */

import type { ClinicalProfile } from '../types/clinicalProfileTypes';
import { Card, CardHeader, CardTitle, CardContent } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Stethoscope, Edit, Activity, Dumbbell, ClipboardList } from 'lucide-react';

interface ClinicalProfileCardProps {
  profile: ClinicalProfile | null;
  canEdit: boolean;
  onEditClick: () => void;
}

const PROGRAM_LABELS: Record<string, string> = {
  regular: 'علاج طبيعي عام',
  scoliosis: 'تأهيل اعوجاج العمود الفقري (سكوليوزس)',
  hemiplegia: 'تأهيل الشلل النصفي (جلطات)',
  quadriplegia: 'تأهيل الشلل الرباعي والأطفال',
};

export function ClinicalProfileCard({
  profile,
  canEdit,
  onEditClick,
}: ClinicalProfileCardProps) {
  if (!profile || !profile.diagnosis) {
    return (
      <Card className="border-slate-200 shadow-2xs">
        <CardHeader className="flex flex-row items-center justify-between pb-2">
          <div className="flex items-center gap-2">
            <Stethoscope className="w-5 h-5 text-primary-600" />
            <CardTitle className="text-base font-bold text-slate-900">
              الشيت الطبي وخطة العلاج
            </CardTitle>
          </div>
          {canEdit && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onEditClick}
              className="text-xs"
            >
              + إنشاء الشيت الطبي
            </Button>
          )}
        </CardHeader>
        <CardContent>
          <div className="text-center py-6 text-slate-500 bg-slate-50 rounded-xl border border-dashed border-slate-200">
            <p className="text-sm">لم يتم تسجيل شيت طبي أو تشخيص سريري لهذا المريض حتى الآن.</p>
            {canEdit && (
              <p className="text-xs text-slate-400 mt-1">
                يمكن للطبيب المعالج أو استشاري المركز تسجيل التشخيص وخطة العلاج.
              </p>
            )}
          </div>
        </CardContent>
      </Card>
    );
  }

  const progLabel = PROGRAM_LABELS[profile.programType] || profile.programType;

  return (
    <Card className="border-slate-200 shadow-2xs">
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <div className="flex items-center gap-2">
          <Stethoscope className="w-5 h-5 text-primary-600" />
          <CardTitle className="text-base font-bold text-slate-900">
            الشيت الطبي وخطة العلاج
          </CardTitle>
        </div>
        {canEdit && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onEditClick}
            className="text-primary-700 hover:text-primary-800 hover:bg-primary-50"
          >
            <Edit className="w-4 h-4 ml-1.5" />
            تعديل الشيت
          </Button>
        )}
      </CardHeader>

      <CardContent className="space-y-4 pt-2">
        {/* Diagnosis & Program Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
          <div>
            <span className="text-xs text-slate-500 block mb-1">التشخيص الطبي العام:</span>
            <span className="text-sm font-bold text-slate-900">{profile.diagnosis}</span>
          </div>

          <div>
            <span className="text-xs text-slate-500 block mb-1">البرنامج العلاجي المعتمد:</span>
            <Badge variant="info" className="text-xs font-semibold">
              {progLabel}
            </Badge>
          </div>
        </div>

        {/* Affected Area if present */}
        {profile.affectedArea && (
          <div>
            <span className="text-xs text-slate-500 block mb-1">المنطقة المصابة:</span>
            <span className="text-sm text-slate-800 font-medium">{profile.affectedArea}</span>
          </div>
        )}

        {/* Modalities & Procedures Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {profile.modalities && profile.modalities.length > 0 && (
            <div className="border border-slate-200 rounded-xl p-3 bg-white">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 mb-2">
                <Activity className="w-4 h-4 text-primary-600" />
                الأجهزة الفيزيائية المعتمدة
              </div>
              <div className="flex flex-wrap gap-1.5">
                {profile.modalities.map((mod, i) => (
                  <Badge key={i} variant="neutral" className="text-xs">
                    {mod}
                  </Badge>
                ))}
              </div>
            </div>
          )}

          {profile.procedures && profile.procedures.length > 0 && (
            <div className="border border-slate-200 rounded-xl p-3 bg-white">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 mb-2">
                <ClipboardList className="w-4 h-4 text-primary-600" />
                الإجراءات اليدوية والتأهيلية
              </div>
              <div className="flex flex-wrap gap-1.5">
                {profile.procedures.map((proc, i) => (
                  <Badge key={i} variant="neutral" className="text-xs">
                    {proc}
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Exercise Details if present */}
        {profile.exerciseDetails && (
          <div className="border border-slate-200 rounded-xl p-3 bg-white">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 mb-1.5">
              <Dumbbell className="w-4 h-4 text-primary-600" />
              التمارين العلاجية والواجب المنزلي
            </div>
            <p className="text-xs text-slate-700 whitespace-pre-line leading-relaxed">
              {profile.exerciseDetails}
            </p>
          </div>
        )}

        {/* Doctor Notes if present */}
        {profile.doctorNotes && (
          <div className="bg-amber-50/60 border border-amber-200/80 rounded-xl p-3">
            <span className="text-xs font-bold text-amber-900 block mb-1">
              ملاحظات الاستشاري وخطة الجلسات:
            </span>
            <p className="text-xs text-amber-800 whitespace-pre-line leading-relaxed">
              {profile.doctorNotes}
            </p>
          </div>
        )}

        {/* Footer update metadata */}
        {profile.lastUpdated && (
          <div className="text-[11px] text-slate-400 pt-2 border-t border-slate-100 flex justify-between items-center">
            <span>آخر تحديث: {profile.lastUpdated.substring(0, 10)}</span>
            {profile.updatedBy && <span>بواسطة: {profile.updatedBy}</span>}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
