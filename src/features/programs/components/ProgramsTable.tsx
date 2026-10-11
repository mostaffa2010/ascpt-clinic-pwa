import { useState } from 'react';
import type { TherapeuticProgram } from '../types/programTypes';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { ProgramModal } from './ProgramModal';
import { ProgramDeleteModal } from './ProgramDeleteModal';

export interface ProgramsTableProps {
  programs: TherapeuticProgram[];
  onToggleStatus: (programId: string, active: boolean) => void;
  isUpdatingStatus?: boolean;
}

export function ProgramsTable({
  programs,
  onToggleStatus,
  isUpdatingStatus = false,
}: ProgramsTableProps) {
  const [editingProgram, setEditingProgram] = useState<TherapeuticProgram | null>(null);
  const [deletingProgram, setDeletingProgram] = useState<TherapeuticProgram | null>(null);

  if (programs.length === 0) {
    return (
      <Card className="p-8 text-center text-slate-500">
        لا توجد برامج علاجية مسجلة حالياً.
      </Card>
    );
  }

  return (
    <>
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-xs">
        <table className="w-full text-right text-sm">
          <thead className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200">
            <tr>
              <th className="py-3 px-4">اسم البرنامج</th>
              <th className="py-3 px-4">المعرف (Slug)</th>
              <th className="py-3 px-4">سعر الجلسة للمريض</th>
              <th className="py-3 px-4">أتعاب ممارس (Junior)</th>
              <th className="py-3 px-4">أتعاب استشاري (Senior)</th>
              <th className="py-3 px-4">الحالة</th>
              <th className="py-3 px-4 text-center">الإجراءات</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {programs.map((program) => {
              const isRegular = program.id.toLowerCase() === 'regular';

              return (
                <tr key={program.id} className="hover:bg-slate-50/80 transition-colors">
                  <td className="py-3.5 px-4 font-medium text-slate-900">
                    <div className="flex items-center gap-2">
                      <span>{program.name}</span>
                      {isRegular && (
                        <Badge variant="info">أساسي محمي</Badge>
                      )}
                    </div>
                    {program.description && (
                      <p className="text-xs text-slate-500 mt-0.5 line-clamp-1">{program.description}</p>
                    )}
                  </td>
                  <td className="py-3.5 px-4 text-slate-600 font-mono text-xs" dir="ltr">
                    {program.id}
                  </td>
                  <td className="py-3.5 px-4 text-slate-800 font-medium">
                    {program.defaultPatientPrice > 0 ? `${program.defaultPatientPrice} ج.م` : 'تحديد يدوي'}
                  </td>
                  <td className="py-3.5 px-4 text-slate-700">
                    {program.juniorDoctorRate} ج.م
                  </td>
                  <td className="py-3.5 px-4 text-slate-700">
                    {program.seniorDoctorRate} ج.م
                  </td>
                  <td className="py-3.5 px-4">
                    {program.isActive ? (
                      <Badge variant="success">نشط</Badge>
                    ) : (
                      <Badge variant="neutral">معطل</Badge>
                    )}
                  </td>
                  <td className="py-3.5 px-4">
                    <div className="flex items-center justify-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setEditingProgram(program)}
                      >
                        تعديل
                      </Button>

                      {/* Regular program cannot be deactivated */}
                      {!isRegular ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={isUpdatingStatus}
                          onClick={() => onToggleStatus(program.id, !program.isActive)}
                          className={program.isActive ? 'text-amber-600 hover:text-amber-700' : 'text-emerald-600 hover:text-emerald-700'}
                        >
                          {program.isActive ? 'تعطيل' : 'تفعيل'}
                        </Button>
                      ) : (
                        <span className="text-xs text-slate-400 px-2 select-none" title="البرنامج الأساسي محمي دائماً">
                          دائم
                        </span>
                      )}

                      {/* Regular program cannot be deleted */}
                      {!isRegular && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setDeletingProgram(program)}
                          className="text-rose-600 hover:text-rose-700"
                        >
                          حذف
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {editingProgram && (
        <ProgramModal
          isOpen={Boolean(editingProgram)}
          onClose={() => setEditingProgram(null)}
          program={editingProgram}
        />
      )}

      {deletingProgram && (
        <ProgramDeleteModal
          isOpen={Boolean(deletingProgram)}
          onClose={() => setDeletingProgram(null)}
          program={deletingProgram}
        />
      )}
    </>
  );
}
