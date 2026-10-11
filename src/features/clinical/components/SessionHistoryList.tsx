/**
 * ASCPT 2.0 Patient Session History List Component
 *
 * Displays a patient's clinical session history with filtering by entry type.
 */

import { useState } from 'react';
import type { ClinicalSession, ClinicalEntryType } from '../types/clinicalSessionTypes';
import { SessionCard } from './SessionCard';
import { Button } from '@/shared/components/ui/Button';
import { Spinner } from '@/shared/components/ui/Spinner';
import { Plus, Filter } from 'lucide-react';

interface SessionHistoryListProps {
  sessions: ClinicalSession[];
  isLoading?: boolean;
  canCreate?: boolean;
  onNewSessionClick?: () => void;
  onSelectSession?: (session: ClinicalSession) => void;
}

export function SessionHistoryList({
  sessions,
  isLoading = false,
  canCreate = false,
  onNewSessionClick,
  onSelectSession,
}: SessionHistoryListProps) {
  const [filterType, setFilterType] = useState<ClinicalEntryType | 'all'>('all');

  const filteredSessions = sessions.filter((s) => {
    if (filterType === 'all') return true;
    return s.entryType === filterType;
  });

  const therapyCount = sessions.filter(
    (s) => s.entryType === 'session' || s.entryType === 'home_visit'
  ).length;
  const examCount = sessions.filter((s) => s.entryType === 'examination').length;

  if (isLoading) {
    return (
      <div className="py-12 flex flex-col items-center justify-center space-y-2" role="status">
        <Spinner size="md" className="text-primary-600" />
        <p className="text-xs text-slate-500">جاري تحميل سجل الجلسات...</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Top Filter & Action Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-slate-200">
        <div className="flex items-center gap-1.5 flex-wrap">
          <Button
            type="button"
            variant={filterType === 'all' ? 'primary' : 'outline'}
            size="sm"
            onClick={() => setFilterType('all')}
            className="text-xs min-h-[38px] px-3"
          >
            جميع الحركات ({sessions.length})
          </Button>

          <Button
            type="button"
            variant={filterType === 'session' ? 'primary' : 'outline'}
            size="sm"
            onClick={() => setFilterType('session')}
            className="text-xs min-h-[38px] px-3"
          >
            جلسات العلاج الطبيعي ({therapyCount})
          </Button>

          <Button
            type="button"
            variant={filterType === 'examination' ? 'primary' : 'outline'}
            size="sm"
            onClick={() => setFilterType('examination')}
            className="text-xs min-h-[38px] px-3"
          >
            الكشوفات والتقييمات ({examCount})
          </Button>
        </div>

        {canCreate && onNewSessionClick && (
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={onNewSessionClick}
            className="text-xs min-h-[40px] px-3.5 shrink-0"
          >
            <Plus className="w-4 h-4 ml-1.5" />
            تسجيل جلسة / كشف جديد
          </Button>
        )}
      </div>

      {/* Session Cards Grid or Empty State */}
      {filteredSessions.length === 0 ? (
        <div className="text-center py-12 bg-white rounded-2xl border border-dashed border-slate-200 p-6 space-y-3">
          <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center mx-auto text-slate-400">
            <Filter className="w-6 h-6" />
          </div>
          <p className="text-sm font-bold text-slate-700">لا توجد حركات مسجلة</p>
          <p className="text-xs text-slate-500 max-w-sm mx-auto">
            {filterType === 'all'
              ? 'لم يتم تسجيل أي جلسات أو كشوفات لهذا المريض حتى الآن.'
              : 'لا توجد حركات مسجلة تطابق التصفية الحالية.'}
          </p>
          {canCreate && onNewSessionClick && filterType === 'all' && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onNewSessionClick}
              className="mt-2 text-xs"
            >
              + تسجيل الحركة الأولى
            </Button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filteredSessions.map((session) => (
            <SessionCard
              key={session.id}
              session={session}
              onSelect={onSelectSession}
            />
          ))}
        </div>
      )}
    </div>
  );
}
