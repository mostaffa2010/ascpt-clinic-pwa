import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { StaffProfile } from '../types/staffTypes';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { StaffDeleteModal } from './StaffDeleteModal';

export interface StaffTableProps {
  staffList: StaffProfile[];
  currentUserId?: string;
  onToggleStatus: (targetUid: string, active: boolean) => void;
  isUpdatingStatus?: boolean;
  emptyMessage?: string;
}

export function StaffTable({
  staffList,
  currentUserId,
  onToggleStatus,
  isUpdatingStatus = false,
  emptyMessage,
}: StaffTableProps) {
  const [deleteTarget, setDeleteTarget] = useState<StaffProfile | null>(null);

  const getRoleBadgeVariant = (role: string) => {
    switch (role) {
      case 'admin':
        return 'info';
      case 'doctor':
        return 'success';
      case 'receptionist':
        return 'neutral';
      default:
        return 'neutral';
    }
  };

  const getRoleLabel = (role: string) => {
    switch (role) {
      case 'admin':
        return 'مدير المركز';
      case 'doctor':
        return 'طبيب معالج';
      case 'receptionist':
        return 'استقبال وسكرتارية';
      default:
        return role;
    }
  };

  if (staffList.length === 0) {
    return (
      <Card className="p-8 text-center text-slate-500">
        {emptyMessage || 'لا يوجد موظفون في هذه الصفحة.'}
      </Card>
    );
  }

  return (
    <>
      {/* Desktop Table View */}
      <div className="hidden md:block overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-xs">
        <table className="w-full text-right text-sm">
          <thead className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200">
            <tr>
              <th className="py-3 px-4">اسم الموظف</th>
              <th className="py-3 px-4">البريد الإلكتروني</th>
              <th className="py-3 px-4">الدور الوظيفي</th>
              <th className="py-3 px-4">الحالة</th>
              <th className="py-3 px-4 text-center">الإجراءات</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {staffList.map((staff) => {
              const isSelf = staff.uid === currentUserId;
              const isAdmin = staff.role === 'admin';

              return (
                <tr key={staff.uid} className="hover:bg-slate-50/80 transition-colors">
                  <td className="py-3.5 px-4 font-medium text-slate-900">
                    <div className="flex items-center gap-2">
                      <span>{staff.name}</span>
                      {isSelf && (
                        <span className="text-[10px] bg-primary-100 text-primary-800 px-1.5 py-0.5 rounded font-normal">
                          (أنت)
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-3.5 px-4 text-slate-600 font-mono text-xs" dir="ltr">
                    {staff.email}
                  </td>
                  <td className="py-3.5 px-4">
                    <Badge variant={getRoleBadgeVariant(staff.role)}>
                      {getRoleLabel(staff.role)}
                    </Badge>
                  </td>
                  <td className="py-3.5 px-4">
                    {staff.active ? (
                      <Badge variant="success">نشط</Badge>
                    ) : (
                      <Badge variant="danger">معطل</Badge>
                    )}
                  </td>
                  <td className="py-3.5 px-4">
                    <div className="flex items-center justify-center gap-2">
                      {staff.role === 'doctor' && (
                        <Link to={`/administration/doctors/${staff.uid}`}>
                          <Button variant="outline" size="sm" type="button">
                            إعدادات الطبيب
                          </Button>
                        </Link>
                      )}

                      {!isSelf && !isAdmin && (
                        <>
                          <Button
                            variant={staff.active ? 'outline' : 'primary'}
                            size="sm"
                            type="button"
                            disabled={isUpdatingStatus}
                            onClick={() => onToggleStatus(staff.uid, !staff.active)}
                            className={staff.active ? 'text-amber-700 hover:bg-amber-50' : ''}
                          >
                            {staff.active ? 'تعطيل' : 'تفعيل'}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            type="button"
                            onClick={() => setDeleteTarget(staff)}
                            className="text-danger-600 hover:bg-danger-50 hover:text-danger-700"
                          >
                            حذف
                          </Button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Mobile Card View */}
      <div className="md:hidden flex flex-col gap-3">
        {staffList.map((staff) => {
          const isSelf = staff.uid === currentUserId;
          const isAdmin = staff.role === 'admin';

          return (
            <Card key={staff.uid} className="p-4 space-y-3">
              <div className="flex items-start justify-between">
                <div>
                  <h4 className="font-bold text-slate-900 flex items-center gap-1.5">
                    {staff.name}
                    {isSelf && (
                      <span className="text-[10px] bg-primary-100 text-primary-800 px-1.5 py-0.5 rounded font-normal">
                        (أنت)
                      </span>
                    )}
                  </h4>
                  <p className="text-xs text-slate-500 font-mono mt-0.5" dir="ltr">
                    {staff.email}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <Badge variant={getRoleBadgeVariant(staff.role)}>
                    {getRoleLabel(staff.role)}
                  </Badge>
                  {staff.active ? (
                    <Badge variant="success">نشط</Badge>
                  ) : (
                    <Badge variant="danger">معطل</Badge>
                  )}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 flex flex-wrap gap-2">
                {staff.role === 'doctor' && (
                  <Link to={`/administration/doctors/${staff.uid}`} className="flex-1">
                    <Button variant="outline" size="sm" className="w-full">
                      إعدادات الطبيب
                    </Button>
                  </Link>
                )}

                {!isSelf && !isAdmin && (
                  <>
                    <Button
                      variant={staff.active ? 'outline' : 'primary'}
                      size="sm"
                      disabled={isUpdatingStatus}
                      onClick={() => onToggleStatus(staff.uid, !staff.active)}
                      className={staff.active ? 'text-amber-700 hover:bg-amber-50 flex-1' : 'flex-1'}
                    >
                      {staff.active ? 'تعطيل الحساب' : 'تفعيل الحساب'}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setDeleteTarget(staff)}
                      className="text-danger-600 hover:bg-danger-50"
                    >
                      حذف
                    </Button>
                  </>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      {deleteTarget && (
        <StaffDeleteModal
          staff={deleteTarget}
          isOpen={Boolean(deleteTarget)}
          onClose={() => setDeleteTarget(null)}
        />
      )}
    </>
  );
}
