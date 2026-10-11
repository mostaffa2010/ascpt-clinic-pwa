import { useParams, Link } from 'react-router-dom';
import { usePatient } from '@/features/patients/hooks/usePatient';
import { usePermissions } from '@/features/auth/hooks/usePermissions';
import { formatDisplayPhone } from '@/features/patients/utils/patientUtils';
import { Card, CardHeader, CardTitle, CardContent } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Alert } from '@/shared/components/ui/Alert';
import { Spinner } from '@/shared/components/ui/Spinner';
import { ArrowRight, Edit, User, Calendar, FileText } from 'lucide-react';

export function PatientDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { patient, isLoading, error, refetch } = usePatient(id);
  const { hasPermission } = usePermissions();
  const canEdit = hasPermission('patients:write');

  if (isLoading) {
    return (
      <div className="py-20 flex flex-col items-center justify-center space-y-3" role="status">
        <Spinner size="lg" className="text-primary-600" />
        <p className="text-sm text-slate-500">جاري تحميل ملف المريض...</p>
      </div>
    );
  }

  if (error || !patient) {
    return (
      <div className="py-8 max-w-2xl mx-auto space-y-4">
        <Link to="/patients">
          <Button variant="ghost" size="sm">
            <ArrowRight className="w-4 h-4 ml-2" />
            الرجوع لسجل المرضى
          </Button>
        </Link>
        <Alert variant="error" title="تعذر عرض ملف المريض">
          <p className="text-sm mb-3">
            {error?.message || 'ملف المريض المطلوب غير موجود أو تم حذفه.'}
          </p>
          <Button variant="outline" size="sm" onClick={() => refetch()}>
            إعادة المحاولة
          </Button>
        </Alert>
      </div>
    );
  }

  const isInsurance = patient.billing === 'insurance';

  return (
    <div className="py-4 space-y-6 max-w-5xl mx-auto">
      {/* Top Bar Navigation & Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link to="/patients">
            <Button variant="ghost" size="sm" aria-label="الرجوع لسجل المرضى">
              <ArrowRight className="w-5 h-5" />
            </Button>
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-bold text-slate-900">{patient.name}</h1>
              <Badge variant={isInsurance ? 'info' : 'success'}>
                {isInsurance ? 'تأمين / تعاقد' : 'نقدي / كشف خاص'}
              </Badge>
            </div>
            <p className="text-sm text-slate-500 font-mono mt-0.5" dir="ltr">
              {formatDisplayPhone(patient.phone)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasPermission('clinical:read') && (
            <Link to={`/patients/${patient.id}/clinical`}>
              <Button variant="outline" className="w-full sm:w-auto">
                <FileText className="w-4 h-4 ml-2" />
                الملف السريري والجلسات
              </Button>
            </Link>
          )}
          {canEdit && (
            <Link to={`/patients/${patient.id}/edit`}>
              <Button variant="outline" className="w-full sm:w-auto">
                <Edit className="w-4 h-4 ml-2" />
                تعديل بيانات الملف
              </Button>
            </Link>
          )}
        </div>
      </div>

      {/* Extension Navigation Tabs */}
      <div className="border-b border-slate-200">
        <nav className="flex space-x-reverse space-x-4" aria-label="أقسام ملف المريض">
          <button
            type="button"
            className="py-2.5 px-3 text-sm font-semibold border-b-2 border-primary-600 text-primary-700"
            aria-current="page"
          >
            البيانات الأساسية والملف
          </button>
          {hasPermission('clinical:read') ? (
            <Link
              to={`/patients/${patient.id}/clinical`}
              className="py-2.5 px-3 text-sm font-medium text-slate-600 hover:text-primary-700 hover:border-b-2 hover:border-primary-500 transition-colors"
            >
              سجل الجلسات والشيت الطبي
            </Link>
          ) : (
            <button
              type="button"
              disabled
              className="py-2.5 px-3 text-sm font-medium text-slate-400 cursor-not-allowed"
              title="غير مصرح"
            >
              سجل الجلسات (غير مصرح)
            </button>
          )}
          <Link
            to={`/appointments`}
            className="py-2.5 px-3 text-sm font-medium text-slate-600 hover:text-primary-700 transition-colors"
          >
            المواعيد
          </Link>
          <button
            type="button"
            disabled
            className="py-2.5 px-3 text-sm font-medium text-slate-400 cursor-not-allowed"
            title="سيتوفر في المرحلة 7"
          >
            الملف المالي (قريباً)
          </button>
        </nav>
      </div>

      {/* Grid of Profile Information */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Demographics Card */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <User className="w-5 h-5 text-primary-600" />
              <CardTitle>البيانات الشخصية والاتصال</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex justify-between border-b border-slate-100 pb-2">
              <span className="text-slate-500">الاسم:</span>
              <span className="font-semibold text-slate-900">{patient.name}</span>
            </div>
            <div className="flex justify-between border-b border-slate-100 pb-2">
              <span className="text-slate-500">رقم الهاتف:</span>
              <span className="font-mono text-slate-900" dir="ltr">
                {formatDisplayPhone(patient.phone)}
              </span>
            </div>
            <div className="flex justify-between border-b border-slate-100 pb-2">
              <span className="text-slate-500">العمر:</span>
              <span className="font-medium text-slate-900">
                {patient.age ? `${patient.age} سنة` : 'غير محدد'}
              </span>
            </div>
            <div className="flex justify-between border-b border-slate-100 pb-2">
              <span className="text-slate-500">النوع:</span>
              <span className="font-medium text-slate-900">
                {patient.gender === 'male' ? 'ذكر' : patient.gender === 'female' ? 'أنثى' : 'غير محدد'}
              </span>
            </div>
            <div className="flex justify-between border-b border-slate-100 pb-2">
              <span className="text-slate-500">العنوان:</span>
              <span className="font-medium text-slate-900">{patient.address || 'غير محدد'}</span>
            </div>
            <div className="flex justify-between pt-1 text-xs text-slate-500">
              <span>تاريخ التسجيل:</span>
              <span>{patient.createdAt ? new Date(patient.createdAt).toLocaleDateString('ar-EG') : 'غير متوفر'}</span>
            </div>
          </CardContent>
        </Card>

        {/* Billing & Insurance Card */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <FileText className="w-5 h-5 text-primary-600" />
              <CardTitle>نظام التعامل والتعاقد</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex justify-between border-b border-slate-100 pb-2">
              <span className="text-slate-500">نظام الحساب:</span>
              <span className="font-semibold text-slate-900">
                {isInsurance ? 'تأمين صحي / تعاقد جهة' : 'نقدي / كشف خاص'}
              </span>
            </div>

            {isInsurance && (
              <>
                <div className="flex justify-between border-b border-slate-100 pb-2">
                  <span className="text-slate-500">جهة التعاقد:</span>
                  <span className="font-semibold text-info-700">{patient.insuranceCompany || 'غير محدد'}</span>
                </div>
                <div className="flex justify-between border-b border-slate-100 pb-2">
                  <span className="text-slate-500">نوع التعاقد:</span>
                  <span className="font-medium text-slate-900">
                    {patient.contractType === 'indirect' ? 'غير مباشر (TPA)' : 'مباشر (نقابة/شركة)'}
                  </span>
                </div>
                <div className="flex justify-between border-b border-slate-100 pb-2">
                  <span className="text-slate-500">الجلسات المعتمدة:</span>
                  <span className="font-medium text-slate-900">
                    {patient.approvedSessions ?? '12'} جلسة
                  </span>
                </div>
                <div className="flex justify-between border-b border-slate-100 pb-2">
                  <span className="text-slate-500">الأطراف المعتمدة:</span>
                  <span className="font-medium text-slate-900">
                    {patient.approvedBodyParts ?? '1'} طرف
                  </span>
                </div>
              </>
            )}

            <div className="flex justify-between border-b border-slate-100 pb-2">
              <span className="text-slate-500">نوع البرنامج:</span>
              <span className="font-medium text-slate-900">{patient.programType || 'regular'}</span>
            </div>
            <div className="flex justify-between pt-1 text-xs text-slate-500">
              <span>آخر تحديث بواسطة:</span>
              <span>{patient.updatedBy || patient.lastUpdatedBy || 'استقبال المركز'}</span>
            </div>
          </CardContent>
        </Card>

        {/* Clinical Summary Card */}
        <Card className="md:col-span-2">
          <CardHeader>
            <div className="flex items-center gap-2">
              <Calendar className="w-5 h-5 text-primary-600" />
              <CardTitle>التشخيص الأولي والطبيب المعالج</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="bg-slate-50 p-3 rounded-lg">
                <span className="text-xs text-slate-500 block mb-1">الطبيب المعالج:</span>
                <span className="font-bold text-slate-900">{patient.doctor || 'غير محدد'}</span>
              </div>
              <div className="bg-slate-50 p-3 rounded-lg sm:col-span-2">
                <span className="text-xs text-slate-500 block mb-1">المنطقة المصابة:</span>
                <span className="font-semibold text-slate-900">{patient.affectedArea || 'غير محدد'}</span>
              </div>
            </div>

            <div>
              <span className="text-xs text-slate-500 block mb-1">التشخيص الطبي:</span>
              <p className="text-slate-800 bg-slate-50 p-3 rounded-lg leading-relaxed">
                {patient.diagnosis || 'لم يتم تسجيل تشخيص طبي أولي بعد.'}
              </p>
            </div>

            {patient.notes && (
              <div>
                <span className="text-xs text-slate-500 block mb-1">ملاحظات إدارية:</span>
                <p className="text-slate-700 bg-amber-50/60 border border-amber-100 p-3 rounded-lg text-xs leading-relaxed">
                  {patient.notes}
                </p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
