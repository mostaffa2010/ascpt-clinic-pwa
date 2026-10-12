/**
 * ASCPT 2.0 Session Details Modal Component
 *
 * Displays full details and audit metadata for a clinical session or examination.
 * Includes deletion with explicit confirmation dialog.
 */

import { useState } from 'react';
import type { ClinicalSession } from '../types/clinicalSessionTypes';
import { Modal } from '@/shared/components/ui/Modal';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import {
  Calendar,
  CreditCard,
  Trash2,
} from 'lucide-react';

export interface SessionDetailsModalProps {
  session: ClinicalSession | null;
  isOpen: boolean;
  onClose: () => void;
  canDelete?: boolean;
  onDeleteSession?: (sessionId: string) => Promise<void>;
  isActionLoading?: boolean;
  canPostPayment?: boolean;
  onOpenPaymentModal?: () => void;
}

export function SessionDetailsModal({
  session,
  isOpen,
  onClose,
  canDelete = false,
  onDeleteSession,
  isActionLoading = false,
  canPostPayment = false,
  onOpenPaymentModal,
}: SessionDetailsModalProps) {
  const [showConfirmDelete, setShowConfirmDelete] = useState(false);

  if (!session) return null;

  const isExam = session.entryType === 'examination';
  const isHome = session.visitType === 'home' || session.isHomeVisit;

  let badgeLabel = 'جلسة علاج طبيعي';
  let badgeVariant: 'primary' | 'warning' | 'info' | 'success' | 'danger' = 'success';

  if (session.status === 'cancelled') {
    badgeLabel = 'ملغاة';
    badgeVariant = 'danger';
  } else if (isExam) {
    badgeLabel = 'كشف طبي وتقييم سريري';
    badgeVariant = 'warning';
  } else if (isHome) {
    const sNum = session.sessionNumber ? `${session.sessionNumber}` : '';
    const cycleSuffix = session.cycleNumber && session.cycleNumber > 1 ? ` (دورة ${session.cycleNumber})` : '';
    badgeLabel = sNum ? `زيارة ${sNum}${cycleSuffix}` : 'زيارة منزلية';
    badgeVariant = 'info';
  } else {
    const sNum = session.sessionNumber ? `${session.sessionNumber}` : '';
    const total = session.approvedSessionsTotal || 12;
    const cycleSuffix = session.cycleNumber && session.cycleNumber > 1 ? ` (دورة ${session.cycleNumber})` : '';
    badgeLabel = sNum ? `جلسة ${sNum} من ${total}${cycleSuffix}` : 'جلسة علاج طبيعي';
    badgeVariant = 'success';
  }

  const handleDelete = async () => {
    if (!onDeleteSession) return;
    await onDeleteSession(session.id);
    setShowConfirmDelete(false);
    onClose();
  };

  return (
    <>
      <Modal
        isOpen={isOpen && !showConfirmDelete}
        onClose={onClose}
        title="تفاصيل الحركة السريرية"
        size="md"
      >
        <div className="space-y-4 pt-1">
          {/* Badge & Date Banner */}
          <div className="flex items-center justify-between p-3 bg-slate-50 rounded-xl border border-slate-200">
            <Badge variant={badgeVariant} className="text-xs font-bold px-2.5 py-1">
              {badgeLabel}
            </Badge>
            <div className="flex items-center gap-1.5 text-xs text-slate-600 font-medium" dir="ltr">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              {session.date}
            </div>
          </div>

          {/* Patient & Doctor Grid */}
          <div className="grid grid-cols-2 gap-3 text-xs bg-white p-3 rounded-xl border border-slate-200">
            <div>
              <span className="text-slate-400 block mb-0.5">المريض:</span>
              <span className="font-bold text-slate-900">{session.patientName}</span>
            </div>
            <div>
              <span className="text-slate-400 block mb-0.5">الطبيب المعالج / الفاحص:</span>
              <span className="font-bold text-slate-900">{session.doctorName}</span>
            </div>
          </div>

          {/* Program & Visit Type */}
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200">
              <span className="text-slate-400 block mb-0.5">البرنامج العلاجي:</span>
              <span className="font-semibold text-slate-800">{session.programType}</span>
            </div>
            <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200">
              <span className="text-slate-400 block mb-0.5">مكان تقديم الخدمة:</span>
              <span className="font-semibold text-slate-800">
                {isHome ? 'زيارة منزلية' : 'المركز الرئيسي'}
              </span>
            </div>
          </div>

          {/* Body Parts if not examination */}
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

          {/* Clinical Notes */}
          {session.notes && (
            <div>
              <span className="text-xs font-bold text-slate-700 block mb-1">
                الملاحظات السريرية:
              </span>
              <p className="text-xs text-slate-700 whitespace-pre-line bg-slate-50 p-3 rounded-xl border border-slate-200 leading-relaxed">
                {session.notes}
              </p>
            </div>
          )}

          {/* Financial Payment Status & Action */}
          <div className="flex items-center justify-between p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs">
            <div className="flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-slate-500" />
              <div>
                <span className="text-slate-400 block mb-0.5">حالة السداد:</span>
                {session.amountPaid && session.amountPaid > 0 ? (
                  <Badge variant="success" className="text-xs font-bold">
                    مسدد ({session.amountPaid} ج.م - {session.payType === 'cash' ? 'نقدي' : session.payType === 'contract' ? 'تعاقد' : 'تأمين'})
                  </Badge>
                ) : (
                  <Badge variant="warning" className="text-xs font-bold">
                    غير مسدد
                  </Badge>
                )}
              </div>
            </div>

            {canPostPayment && (!session.amountPaid || session.amountPaid === 0) && onOpenPaymentModal && (
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={onOpenPaymentModal}
                className="text-xs min-h-[36px] gap-1.5"
              >
                <CreditCard className="w-3.5 h-3.5" />
                تحصيل وسداد الرسوم
              </Button>
            )}
          </div>

          {/* Audit Metadata */}
          <div className="pt-2 border-t border-slate-200 text-[11px] text-slate-400 space-y-1">
            <div className="flex justify-between items-center">
              <span>سُجلت بواسطة: {session.createdBy || 'استقبال المركز'}</span>
              <span>تاريخ التسجيل: {session.createdAt?.substring(0, 10)}</span>
            </div>
            {session.updatedBy && session.updatedBy !== session.createdBy && (
              <div className="flex justify-between items-center text-slate-400">
                <span>عُدلت بواسطة: {session.updatedBy}</span>
                <span>آخر تعديل: {session.updatedAt?.substring(0, 10)}</span>
              </div>
            )}
          </div>

          {/* Action Buttons */}
          <div className="flex items-center justify-between pt-3 border-t border-slate-200">
            {canDelete && onDeleteSession ? (
              <Button
                type="button"
                variant="danger"
                size="sm"
                onClick={() => setShowConfirmDelete(true)}
                disabled={isActionLoading}
                className="text-xs text-danger-700 hover:bg-danger-50 min-h-[38px]"
              >
                <Trash2 className="w-3.5 h-3.5 ml-1" />
                حذف الحركة
              </Button>
            ) : (
              <div />
            )}

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onClose}
              className="text-xs min-h-[38px] px-4"
            >
              إغلاق
            </Button>
          </div>
        </div>
      </Modal>

      {/* Confirmation Modal for Session Deletion */}
      <Modal
        isOpen={showConfirmDelete}
        onClose={() => setShowConfirmDelete(false)}
        title="تأكيد حذف الحركة السريرية"
        size="sm"
      >
        <div className="space-y-4 pt-2">
          <p className="text-xs text-slate-700 leading-relaxed">
            هل أنت متأكد من حذف هذه الحركة؟ في حال كانت جلسة علاجية، سيتم إعادة ترقيم الجلسات
            المتبقية للمريض وتعقيم دورات التجديد تلقائياً.
          </p>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowConfirmDelete(false)}
              disabled={isActionLoading}
            >
              إلغاء
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={handleDelete}
              disabled={isActionLoading}
            >
              {isActionLoading ? 'جاري الحذف...' : 'نعم، حذف الحركة'}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
