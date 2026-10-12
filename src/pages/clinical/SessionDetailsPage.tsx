/**
 * ASCPT 2.0 Single Session Details Page (/sessions/:sessionId)
 */

import { useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  useClinicalSession,
  useClinicalMutations,
} from '@/features/clinical';
import { usePermissions } from '@/features/auth/hooks/usePermissions';
import { RecordPaymentModal } from '@/features/finance/components/RecordPaymentModal';
import { useTransactionForSession } from '@/features/finance/hooks/useFinance';
import { Card, CardContent } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Spinner } from '@/shared/components/ui/Spinner';
import { Alert } from '@/shared/components/ui/Alert';
import {
  ArrowRight,
  Calendar,
  CreditCard,
  Trash2,
} from 'lucide-react';

export function SessionDetailsPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const { session, isLoading, error } = useClinicalSession(sessionId);
  const { useDeleteClinicalSession } = useClinicalMutations();
  const deleteMutation = useDeleteClinicalSession();
  const { hasPermission } = usePermissions();
  const canDeleteSession = hasPermission('clinical:write');
  const canPostPayment = hasPermission('finance:write');

  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const { data: sessionTx } = useTransactionForSession(sessionId || '');

  if (isLoading) {
    return (
      <div className="py-20 flex flex-col items-center justify-center space-y-3" role="status">
        <Spinner size="lg" className="text-primary-600" />
        <p className="text-sm text-slate-500">جاري تحميل بيانات الحركة السريرية...</p>
      </div>
    );
  }

  if (error || !session) {
    return (
      <div className="py-8 max-w-2xl mx-auto space-y-4">
        <Link to="/sessions">
          <Button variant="ghost" size="sm">
            <ArrowRight className="w-4 h-4 ml-2" />
            الرجوع لسجل الجلسات
          </Button>
        </Link>
        <Alert variant="error" title="تعذر عرض الحركة">
          <p className="text-sm mb-3">
            {error?.message || 'الحركة السريرية المطلوبة غير موجودة أو تم حذفها.'}
          </p>
        </Alert>
      </div>
    );
  }

  const isExam = session.entryType === 'examination';
  const isHome = session.visitType === 'home' || session.isHomeVisit;

  const handleDelete = async () => {
    if (!window.confirm('هل أنت متأكد من حذف هذه الحركة؟')) return;
    await deleteMutation.mutateAsync({ sessionId: session.id });
    navigate('/sessions');
  };

  return (
    <div className="py-4 space-y-6 max-w-2xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-200 pb-4">
        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => navigate(-1)}
            aria-label="الرجوع"
          >
            <ArrowRight className="w-5 h-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-black text-slate-900 tracking-tight">
              تفاصيل الحركة السريرية
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">معرف المستند: {session.id}</p>
          </div>
        </div>

        {canDeleteSession && (
          <Button
            type="button"
            variant="danger"
            size="sm"
            onClick={handleDelete}
            disabled={deleteMutation.isPending}
            className="text-xs min-h-[38px]"
          >
            <Trash2 className="w-3.5 h-3.5 ml-1" />
            {deleteMutation.isPending ? 'جاري الحذف...' : 'حذف الحركة'}
          </Button>
        )}
      </div>

      <Card className="border-slate-200 shadow-2xs">
        <CardContent className="p-5 space-y-4">
          <div className="flex items-center justify-between p-3 bg-slate-50 rounded-xl border border-slate-200">
            <Badge variant="info" className="text-xs font-bold px-3 py-1">
              {isExam ? 'كشف طبي وتقييم' : isHome ? 'زيارة منزلية' : 'جلسة علاج طبيعي'}
            </Badge>
            <div className="flex items-center gap-1.5 text-xs text-slate-600 font-medium" dir="ltr">
              <Calendar className="w-4 h-4 text-slate-400" />
              {session.date}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs bg-white p-3 rounded-xl border border-slate-200">
            <div>
              <span className="text-slate-400 block mb-0.5">اسم المريض:</span>
              <span className="font-bold text-slate-900 text-sm">{session.patientName}</span>
            </div>
            <div>
              <span className="text-slate-400 block mb-0.5">الطبيب المسؤول:</span>
              <span className="font-bold text-slate-900 text-sm">{session.doctorName}</span>
            </div>
          </div>

          {!isExam && (
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                <span className="text-slate-400 block mb-0.5">رقم الجلسة بالدورة:</span>
                <span className="font-bold text-slate-800">
                  {session.sessionNumber ? `الجلسة ${session.sessionNumber}` : 'غير محدد'}
                </span>
              </div>
              <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                <span className="text-slate-400 block mb-0.5">الدورة العلاجية:</span>
                <span className="font-bold text-slate-800">
                  {session.cycleNumber ? `الدورة ${session.cycleNumber}` : 'الدورة 1'}
                </span>
              </div>
            </div>
          )}

          {!isExam && session.bodyParts && session.bodyParts.length > 0 && (
            <div>
              <span className="text-xs font-bold text-slate-700 block mb-1.5">
                المناطق والأعضاء المعالجة:
              </span>
              <div className="flex flex-wrap gap-1.5">
                {session.bodyParts.map((part, i) => (
                  <Badge key={i} variant="neutral" className="text-xs">
                    {part}
                  </Badge>
                ))}
              </div>
            </div>
          )}

          {/* Financial Payment Status & Action */}
          <div className="flex items-center justify-between p-3.5 bg-slate-50 rounded-xl border border-slate-200">
            <div className="flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-slate-500" />
              <div>
                <span className="text-xs text-slate-500 block">حالة السداد المالي:</span>
                <div className="flex items-center gap-2 mt-0.5">
                  {session.amountPaid && session.amountPaid > 0 && sessionTx?.status !== 'voided' ? (
                    <>
                      <Badge variant="success" className="text-xs font-bold">
                        مسدد ({session.amountPaid} ج.م - {session.payType === 'cash' ? 'نقدي' : session.payType === 'contract' ? 'تعاقد' : 'تأمين'})
                      </Badge>
                      {sessionTx?.status === 'posted' && (
                        <span className="text-[11px] text-slate-400 font-mono">
                          (إيصال: {sessionTx.id})
                        </span>
                      )}
                    </>
                  ) : (
                    <Badge variant="warning" className="text-xs font-bold">
                      غير مسدد
                    </Badge>
                  )}
                </div>
              </div>
            </div>

            {canPostPayment && (!session.amountPaid || session.amountPaid === 0) && (
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => setIsPaymentModalOpen(true)}
                className="text-xs min-h-[38px] gap-1.5"
              >
                <CreditCard className="w-3.5 h-3.5" />
                تحصيل وسداد الرسوم
              </Button>
            )}
          </div>

          {session.notes && (
            <div>
              <span className="text-xs font-bold text-slate-700 block mb-1">الملاحظات:</span>
              <p className="text-xs text-slate-700 whitespace-pre-line bg-slate-50 p-3 rounded-xl border border-slate-200 leading-relaxed">
                {session.notes}
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Record Payment Modal */}
      <RecordPaymentModal
        isOpen={isPaymentModalOpen}
        onClose={() => setIsPaymentModalOpen(false)}
        session={{
          id: session.id,
          patientId: session.patientId,
          patientName: session.patientName,
          doctorId: session.doctorUid || session.doctorId || '',
          doctorName: session.doctorName,
          date: session.date,
          programId: session.programType,
          bodyPartsCount: session.bodyParts?.length || 1,
          entryType: session.entryType,
          isSpecial: session.programType !== 'regular',
        }}
      />
    </div>
  );
}
