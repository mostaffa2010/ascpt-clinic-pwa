import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { ClinicSettings, UpdateClinicSettingsInput } from '../types/clinicSettingsTypes';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Alert } from '@/shared/components/ui/Alert';
import { Card } from '@/shared/components/ui/Card';
import { useUpdateClinicSettings } from '../hooks/useClinicSettings';

export interface ClinicSettingsFormProps {
  settings: ClinicSettings;
}

export function ClinicSettingsForm({ settings }: ClinicSettingsFormProps) {
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const updateMutation = useUpdateClinicSettings();

  const { register, handleSubmit } = useForm<ClinicSettings>({
    defaultValues: settings,
  });

  const onSubmit = async (values: ClinicSettings) => {
    setErrorMsg(null);
    setSuccessMsg(null);

    const payload: UpdateClinicSettingsInput = {
      ...values,
      brandName: values.brandName.trim(),
      shortName: values.shortName.trim(),
    };

    try {
      await updateMutation.mutateAsync(payload);
      setSuccessMsg('تم حفظ وتحديث إعدادات وهوية المركز بنجاح.');
    } catch (err: any) {
      setErrorMsg(err.message || 'فشل تحديث إعدادات المركز.');
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-6 text-right">
      {successMsg && (
        <Alert variant="success" title="تم التحديث">
          {successMsg}
        </Alert>
      )}

      {errorMsg && (
        <Alert variant="error" title="خطأ في الحفظ">
          {errorMsg}
        </Alert>
      )}

      {/* Identity & Branding */}
      <Card className="p-5 space-y-4">
        <h3 className="font-bold text-slate-800 text-base border-b border-slate-100 pb-2">
          هوية واسم المركز (Branding)
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Input
            label="اسم المركز بالكامل (عربي) *"
            placeholder="مركز الإسكندرية التخصصي للعلاج الطبيعي"
            {...register('brandName', { required: true })}
          />

          <Input
            label="الاسم المختصر *"
            placeholder="مركز الإسكندرية التخصصي"
            {...register('shortName', { required: true })}
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Input
            label="الاسم بالإنجليزية (English Name)"
            placeholder="Alexandria Specialized Center for Physical Therapy"
            {...register('englishName')}
          />

          <Input
            label="الوصف / الشعار (Tagline)"
            placeholder="نظام إدارة مراكز وعيادات العلاج الطبيعي"
            {...register('tagline')}
          />
        </div>

        <div className="max-w-md">
          <Input
            label="رابط الشعار (Logo URL)"
            placeholder="https://..."
            {...register('logoUrl')}
          />
        </div>
      </Card>

      {/* Director & Leadership */}
      <Card className="p-5 space-y-4">
        <h3 className="font-bold text-slate-800 text-base border-b border-slate-100 pb-2">
          إدارة المركز والمسؤول الطبي
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Input
            label="اسم المدير الطبي / صاحب المركز"
            placeholder="د. حسني أحمد الجويلي"
            {...register('director.name')}
          />

          <Input
            label="الصفة واللقب المهني"
            placeholder="إستشاري العلاج الطبيعي والتقويم الحركي للعمود الفقري"
            {...register('director.title')}
          />
        </div>
      </Card>

      {/* Contact Information */}
      <Card className="p-5 space-y-4">
        <h3 className="font-bold text-slate-800 text-base border-b border-slate-100 pb-2">
          بيانات التواصل والعنوان
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Input
            label="رقم الهاتف / الواتساب *"
            placeholder="03-5702356"
            {...register('contact.phone')}
          />

          <Input
            label="البريد الإلكتروني"
            placeholder="info@clinic.com"
            {...register('contact.email')}
          />

          <Input
            label="المدينة"
            placeholder="الإسكندرية"
            {...register('contact.city')}
          />
        </div>

        <div>
          <Input
            label="العنوان التفصيلي"
            placeholder="١٧ شارع حسين شيرين - لوران - الإسكندرية"
            {...register('contact.address')}
          />
        </div>
      </Card>

      {/* Legal & Receipts */}
      <Card className="p-5 space-y-4">
        <h3 className="font-bold text-slate-800 text-base border-b border-slate-100 pb-2">
          البيانات الضريبية وإيصالات الدفع
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Input
            label="العملة الافتراضية"
            placeholder="ج.م"
            {...register('settings.defaultCurrency')}
          />

          <Input
            label="الرقم الضريبي (Tax Number)"
            placeholder="اختياري"
            {...register('taxNumber')}
          />

          <Input
            label="السجل التجاري (Commercial Reg)"
            placeholder="اختياري"
            {...register('commercialReg')}
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Input
            label="ترويسة الإيصال المطبوع (Header Note)"
            placeholder="ملاحظات تظهر أعلى إيصال السداد"
            {...register('receiptHeader')}
          />

          <Input
            label="تذييل الإيصال المطبوع (Footer Note)"
            placeholder="شروط الاسترجاع أو تعليمات المركز"
            {...register('receiptFooter')}
          />
        </div>
      </Card>

      {/* Operational Policies */}
      <Card className="p-5 space-y-4">
        <h3 className="font-bold text-slate-800 text-base border-b border-slate-100 pb-2">
          السياسات التشغيلية
        </h3>

        <div className="space-y-3">
          <label className="flex items-center gap-2 cursor-pointer text-sm font-medium text-slate-700">
            <input
              type="checkbox"
              className="rounded border-slate-300 text-primary-600 focus:ring-primary-500 h-4 w-4"
              {...register('settings.enableInsuranceClaims')}
            />
            <span>تفعيل نظام مطالبات شركات التأمين والتعاقدات</span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer text-sm font-medium text-slate-700">
            <input
              type="checkbox"
              className="rounded border-slate-300 text-primary-600 focus:ring-primary-500 h-4 w-4"
              {...register('settings.enableAttendanceCards')}
            />
            <span>تفعيل كروت حضور ومتابعة جلسات المرضى</span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer text-sm font-medium text-slate-700">
            <input
              type="checkbox"
              className="rounded border-slate-300 text-primary-600 focus:ring-primary-500 h-4 w-4"
              {...register('settings.allowDoctorDeletePatient')}
            />
            <span>السماح للأطباء بحذف ملفات المرضى (افتراضياً: غير مصرح)</span>
          </label>
        </div>
      </Card>

      <div className="flex items-center justify-end gap-3">
        <Button
          type="submit"
          variant="primary"
          isLoading={updateMutation.isPending}
          className="min-w-[140px]"
        >
          حفظ إعدادات المركز
        </Button>
      </div>
    </form>
  );
}
