import { useState } from 'react';
import { Modal } from '@/shared/components/ui/Modal';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Alert } from '@/shared/components/ui/Alert';
import { Plus, Trash2 } from 'lucide-react';
import { useCreateInsuranceClaim } from '../hooks/useInsuranceClaims';
import { useInsuranceCompanies } from '../hooks/useInsuranceCompanies';
import { calculatePatientItemTotals } from '../services/claimBatchingService';
import type { ClaimPatientItem } from '../types/insuranceClaimTypes';

interface CreateClaimModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

interface DraftPatientItem {
  patientName: string;
  insuranceMembershipNo: string;
  insuranceApprovalNo: string;
  sessionCount: number;
  sessionRate: number;
  evalFee: number;
}

export function CreateClaimModal({ isOpen, onClose, onSuccess }: CreateClaimModalProps) {
  const today = new Date().toISOString().slice(0, 10);
  const firstOfMonth = `${today.slice(0, 7)}-01`;

  const { data: companies = [] } = useInsuranceCompanies();
  const createMutation = useCreateInsuranceClaim();

  const [companyName, setCompanyName] = useState('');
  const [customCompany, setCustomCompany] = useState('');
  const [startDate, setStartDate] = useState(firstOfMonth);
  const [endDate, setEndDate] = useState(today);
  const [claimDate, setClaimDate] = useState(today);
  const [taxNumber, setTaxNumber] = useState('');
  const [defaultSessionRate, setDefaultSessionRate] = useState<number>(150);
  const [defaultEvalFee, setDefaultEvalFee] = useState<number>(0);
  const [notes, setNotes] = useState('');

  const [patients, setPatients] = useState<DraftPatientItem[]>([
    {
      patientName: '',
      insuranceMembershipNo: '',
      insuranceApprovalNo: '',
      sessionCount: 1,
      sessionRate: 150,
      evalFee: 0,
    },
  ]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectedCompany = companyName === 'OTHER' ? customCompany.trim() : companyName.trim();

  const handleAddPatientRow = () => {
    setPatients((prev) => [
      ...prev,
      {
        patientName: '',
        insuranceMembershipNo: '',
        insuranceApprovalNo: '',
        sessionCount: 1,
        sessionRate: defaultSessionRate,
        evalFee: defaultEvalFee,
      },
    ]);
  };

  const handleRemovePatientRow = (index: number) => {
    if (patients.length <= 1) return;
    setPatients((prev) => prev.filter((_, i) => i !== index));
  };

  const handleUpdatePatient = (index: number, field: keyof DraftPatientItem, val: unknown) => {
    setPatients((prev) => {
      const copy = [...prev];
      const target = { ...copy[index]!, [field]: val };
      copy[index] = target;
      return copy;
    });
  };

  // Live totals calculation
  const totalAmount = patients.reduce((acc, p) => {
    const { total } = calculatePatientItemTotals(p.sessionCount, p.sessionRate, p.evalFee);
    return acc + total;
  }, 0);

  const totalSessions = patients.reduce((acc, p) => acc + (Number(p.sessionCount) || 0), 0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!selectedCompany) {
      setErrorMsg('يرجى اختيار أو كتابة اسم شركة التأمين.');
      return;
    }

    const validPatients: ClaimPatientItem[] = [];
    for (let i = 0; i < patients.length; i++) {
      const p = patients[i]!;
      if (!p.patientName.trim()) {
        setErrorMsg(`يرجى كتابة اسم المريض في السطر ${i + 1}.`);
        return;
      }
      if (p.sessionCount <= 0) {
        setErrorMsg(`عدد الجلسات للمريض "${p.patientName}" يجب أن يكون 1 على الأقل.`);
        return;
      }
      const { sessionsCost, total } = calculatePatientItemTotals(
        p.sessionCount,
        p.sessionRate,
        p.evalFee
      );
      validPatients.push({
        claimItemId: `item_${i + 1}_${Date.now()}`,
        patientId: `pat_${Date.now()}_${i + 1}`,
        patientName: p.patientName.trim(),
        insuranceMembershipNo: p.insuranceMembershipNo.trim() || undefined,
        insuranceApprovalNo: p.insuranceApprovalNo.trim() || undefined,
        attendedSessions: [],
        sessionCount: p.sessionCount,
        sessionRate: p.sessionRate,
        evalFee: p.evalFee,
        sessionsCost,
        total,
      });
    }

    if (validPatients.length === 0 || totalAmount <= 0) {
      setErrorMsg('يجب إدخال مريض واحد على الأقل مع بيانات مالية صالحة.');
      return;
    }

    try {
      await createMutation.mutateAsync({
        companyName: selectedCompany,
        startDate,
        endDate,
        claimDate,
        taxNumber: taxNumber.trim() || undefined,
        defaultSessionRate,
        defaultEvalFee,
        patientsData: validPatients,
        notes: notes.trim() || undefined,
      });

      onSuccess?.();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'حدث خطأ أثناء إنشاء المطالبة.');
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="إنشاء مطالبة تأمين جديدة"
      description="تجميع جلسات ومرضى التأمين وإصدار كود مطالبة رسمي"
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-right">
        {errorMsg && <Alert variant="error">{errorMsg}</Alert>}

        {/* Company and Dates */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              جهة / شركة التأمين <span className="text-danger-600">*</span>
            </label>
            <select
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              className="w-full text-sm rounded-md border border-slate-300 p-2 bg-white text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-primary-500"
            >
              <option value="">-- اختر شركة التأمين --</option>
              {companies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
              <option value="OTHER">جهة أخرى / كتابة يدوية...</option>
            </select>
            {companyName === 'OTHER' && (
              <Input
                type="text"
                placeholder="اكتب اسم جهة التأمين هنا"
                value={customCompany}
                onChange={(e) => setCustomCompany(e.target.value)}
                className="mt-2 text-sm"
              />
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              تاريخ إصدار المطالبة <span className="text-danger-600">*</span>
            </label>
            <Input
              type="date"
              value={claimDate}
              onChange={(e) => setClaimDate(e.target.value)}
              required
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              بداية الفترة <span className="text-danger-600">*</span>
            </label>
            <Input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              نهاية الفترة <span className="text-danger-600">*</span>
            </label>
            <Input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">الرقم الضريبي (اختياري)</label>
            <Input
              type="text"
              placeholder="مثال: 123-456-789"
              value={taxNumber}
              onChange={(e) => setTaxNumber(e.target.value)}
            />
          </div>
        </div>

        {/* Default Rates */}
        <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3 rounded border border-slate-200">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              سعر الجلسة الافتراضي (ج.م)
            </label>
            <Input
              type="number"
              min="0"
              step="1"
              value={defaultSessionRate}
              onChange={(e) => {
                const val = Number(e.target.value) || 0;
                setDefaultSessionRate(val);
                setPatients((prev) => prev.map((p) => ({ ...p, sessionRate: val })));
              }}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              رسوم كشف / تقييم افتراضية (ج.م)
            </label>
            <Input
              type="number"
              min="0"
              step="1"
              value={defaultEvalFee}
              onChange={(e) => {
                const val = Number(e.target.value) || 0;
                setDefaultEvalFee(val);
              }}
            />
          </div>
        </div>

        {/* Patients Roster Editor */}
        <div className="space-y-3 pt-2">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-bold text-slate-900">
              قائمة المرضى ({patients.length}) — الإجمالي:{' '}
              <span className="font-mono text-primary-700 font-bold">
                {totalAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} ج.م
              </span>{' '}
              ({totalSessions} جلسة)
            </h4>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleAddPatientRow}
              className="flex items-center gap-1 text-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              إضافة مريض
            </Button>
          </div>

          <div className="max-h-60 overflow-y-auto space-y-2 border border-slate-200 rounded p-2 bg-slate-50/50">
            {patients.map((p, idx) => {
              const { total } = calculatePatientItemTotals(p.sessionCount, p.sessionRate, p.evalFee);
              return (
                <div
                  key={idx}
                  className="bg-white p-2.5 rounded border border-slate-200 shadow-2xs space-y-2"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <Input
                      type="text"
                      placeholder="اسم المريض *"
                      value={p.patientName}
                      onChange={(e) => handleUpdatePatient(idx, 'patientName', e.target.value)}
                      className="text-xs"
                      required
                    />
                    <Input
                      type="text"
                      placeholder="رقم العضوية (كارنيه)"
                      value={p.insuranceMembershipNo}
                      onChange={(e) =>
                        handleUpdatePatient(idx, 'insuranceMembershipNo', e.target.value)
                      }
                      className="text-xs font-mono"
                    />
                    <Input
                      type="text"
                      placeholder="رقم خطاب التحويل / الموافقة"
                      value={p.insuranceApprovalNo}
                      onChange={(e) =>
                        handleUpdatePatient(idx, 'insuranceApprovalNo', e.target.value)
                      }
                      className="text-xs font-mono"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="text-slate-600">الجلسات:</span>
                      <input
                        type="number"
                        min="1"
                        value={p.sessionCount}
                        onChange={(e) =>
                          handleUpdatePatient(idx, 'sessionCount', parseInt(e.target.value, 10) || 1)
                        }
                        className="w-16 p-1 border border-slate-300 rounded text-center font-mono"
                      />
                      <span className="text-slate-600">سعر الجلسة:</span>
                      <input
                        type="number"
                        min="0"
                        value={p.sessionRate}
                        onChange={(e) =>
                          handleUpdatePatient(idx, 'sessionRate', parseFloat(e.target.value) || 0)
                        }
                        className="w-20 p-1 border border-slate-300 rounded text-center font-mono"
                      />
                      <span className="text-slate-600">كشف:</span>
                      <input
                        type="number"
                        min="0"
                        value={p.evalFee}
                        onChange={(e) =>
                          handleUpdatePatient(idx, 'evalFee', parseFloat(e.target.value) || 0)
                        }
                        className="w-16 p-1 border border-slate-300 rounded text-center font-mono"
                      />
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="font-bold font-mono text-slate-800">
                        {total.toFixed(2)} ج.م
                      </span>
                      {patients.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => handleRemovePatientRow(idx)}
                          className="p-1 text-danger-600 hover:bg-danger-50 h-7"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">ملاحظات إضافية</label>
          <Input
            type="text"
            placeholder="ملاحظات حول المطالبة..."
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        {/* Modal Actions */}
        <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-200">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            إلغاء
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={createMutation.isPending}
            className="min-w-28"
          >
            {createMutation.isPending ? 'جاري الحفظ...' : 'حفظ وإصدار المطالبة'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
