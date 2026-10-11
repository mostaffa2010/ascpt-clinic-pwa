/**
 * ASCPT 2.0 Session Card Component
 *
 * Displays a single clinical session or examination encounter.
 */

import type { ClinicalSession } from '../types/clinicalSessionTypes';
import { Card, CardContent } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import {
  Calendar,
  User,
  Stethoscope,
  Activity,
  Home,
} from 'lucide-react';

interface SessionCardProps {
  session: ClinicalSession;
  onSelect?: (session: ClinicalSession) => void;
}

export function SessionCard({ session, onSelect }: SessionCardProps) {
  const isExam = session.entryType === 'examination';
  const isHome = session.visitType === 'home' || session.isHomeVisit;
  const isCancelled = session.status === 'cancelled';

  // Badge label and variant
  let badgeLabel = 'جلسة علاجية';
  let badgeVariant: 'primary' | 'info' | 'warning' | 'danger' | 'success' | 'neutral' = 'primary';

  if (isCancelled) {
    badgeLabel = 'ملغاة';
    badgeVariant = 'danger';
  } else if (isExam) {
    badgeLabel = 'كشف طبي وتقييم';
    badgeVariant = 'warning';
  } else if (isHome) {
    const sessionNum = session.sessionNumber ? `${session.sessionNumber}` : '';
    const cycleSuffix = session.cycleNumber && session.cycleNumber > 1 ? ` (دورة ${session.cycleNumber})` : '';
    badgeLabel = sessionNum ? `زيارة ${sessionNum}${cycleSuffix}` : 'زيارة منزلية';
    badgeVariant = 'info';
  } else {
    const sessionNum = session.sessionNumber ? `${session.sessionNumber}` : '';
    const total = session.approvedSessionsTotal || 12;
    const cycleSuffix = session.cycleNumber && session.cycleNumber > 1 ? ` (دورة ${session.cycleNumber})` : '';
    badgeLabel = sessionNum ? `جلسة ${sessionNum} من ${total}${cycleSuffix}` : 'جلسة علاج طبيعي';
    badgeVariant = 'success';
  }

  return (
    <Card className="border-slate-200 hover:border-primary-200 transition-all shadow-2xs hover:shadow-xs">
      <CardContent className="p-4 space-y-3">
        {/* Header Row: Entry Type Badge & Date */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
          <div className="flex items-center gap-2">
            <Badge variant={badgeVariant} className="text-xs font-bold px-2.5 py-0.5">
              {badgeLabel}
            </Badge>
            {isHome && (
              <Badge variant="neutral" className="text-[11px] gap-1">
                <Home className="w-3 h-3 text-slate-500" />
                منزلية
              </Badge>
            )}
          </div>

          <div className="flex items-center gap-1.5 text-xs text-slate-500 font-medium" dir="ltr">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            {session.date}
          </div>
        </div>

        {/* Doctor & Patient Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
          <div className="flex items-center gap-1.5 text-slate-800">
            <Stethoscope className="w-4 h-4 text-primary-600 shrink-0" />
            <span className="font-semibold">{session.doctorName}</span>
          </div>

          <div className="flex items-center gap-1.5 text-slate-600">
            <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span className="truncate">{session.patientName}</span>
          </div>
        </div>

        {/* Treated Body Parts Chips (for therapy sessions) */}
        {!isExam && session.bodyParts && session.bodyParts.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
            <Activity className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            {session.bodyParts.map((part, idx) => (
              <span
                key={idx}
                className="bg-slate-100 text-slate-700 text-[11px] font-medium px-2 py-0.5 rounded-md border border-slate-200"
              >
                {part}
              </span>
            ))}
          </div>
        )}

        {/* Clinical Notes snippet if present */}
        {session.notes && (
          <p className="text-xs text-slate-600 line-clamp-2 bg-slate-50 p-2 rounded-lg border border-slate-100 italic">
            "{session.notes}"
          </p>
        )}

        {/* Action Button */}
        {onSelect && (
          <div className="pt-1 flex justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onSelect(session)}
              className="min-h-[36px] text-xs px-3"
            >
              عرض التفاصيل
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
