import { Link } from 'react-router-dom';
import { Card, CardContent } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { formatDisplayPhone } from '../utils/patientUtils';
import type { Patient } from '../types/patientTypes';

export interface PatientCardProps {
  patient: Patient;
}

export function PatientCard({ patient }: PatientCardProps) {
  const isInsurance = patient.billing === 'insurance';

  return (
    <Link
      to={`/patients/${patient.id}`}
      className="block focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 rounded-lg group"
      aria-label={`عرض ملف المريض ${patient.name}`}
    >
      <Card className="transition-shadow hover:shadow-md border-slate-200">
        <CardContent className="p-4 sm:p-5 space-y-3">
          {/* Header: Name and Billing Badge */}
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-bold text-base sm:text-lg text-slate-900 group-hover:text-primary-600 transition-colors">
                {patient.name}
              </h3>
              <p className="text-xs sm:text-sm text-slate-500 font-mono mt-0.5" dir="ltr">
                {formatDisplayPhone(patient.phone)}
              </p>
            </div>
            <Badge variant={isInsurance ? 'info' : 'success'}>
              {isInsurance ? 'تأمين / تعاقد' : 'نقدي / كشف خاص'}
            </Badge>
          </div>

          {/* Demographics & Clinical Summary */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 border-t border-slate-100 pt-2.5">
            {patient.age && <span>العمر: {patient.age} سنة</span>}
            {patient.gender && (
              <span>النوع: {patient.gender === 'male' ? 'ذكر' : 'أنثى'}</span>
            )}
            {patient.doctor && (
              <span className="text-primary-800 font-medium">الطبيب: {patient.doctor}</span>
            )}
          </div>

          {/* Diagnosis / Affected Area */}
          {(patient.diagnosis || patient.affectedArea) && (
            <p className="text-xs text-slate-500 line-clamp-1 bg-slate-50 rounded px-2 py-1">
              {patient.diagnosis || patient.affectedArea}
            </p>
          )}

          {/* Insurance Details if applicable */}
          {isInsurance && patient.insuranceCompany && (
            <div className="text-xs text-info-700 bg-info-50 rounded px-2 py-1 flex items-center justify-between">
              <span>الجهة: {patient.insuranceCompany}</span>
              {patient.approvedSessions && (
                <span>الجلسات: {patient.approvedSessions}</span>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </Link>
  );
}
