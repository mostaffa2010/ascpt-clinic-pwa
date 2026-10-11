import type { AuditLogEntry } from '../types/auditLogTypes';
import { Badge } from '@/shared/components/ui/Badge';
import { Card } from '@/shared/components/ui/Card';

export interface AuditLogViewerProps {
  logs: AuditLogEntry[];
}

export function AuditLogViewer({ logs }: AuditLogViewerProps) {
  const getActionBadgeVariant = (actionType: string) => {
    if (actionType.includes('حذف')) return 'danger';
    if (actionType.includes('إنشاء') || actionType.includes('تفعيل')) return 'success';
    if (actionType.includes('تعديل') || actionType.includes('تغيير')) return 'warning';
    return 'neutral';
  };

  if (logs.length === 0) {
    return (
      <Card className="p-8 text-center text-slate-500">
        لا توجد حركات رقابة مسجلة حالياً.
      </Card>
    );
  }

  return (
    <div className="space-y-3">
      {logs.map((log) => (
        <Card key={log.id} className="p-4 transition-colors hover:bg-slate-50/50">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <div className="flex items-center gap-2">
              <Badge variant={getActionBadgeVariant(log.actionType)}>
                {log.actionType}
              </Badge>
              <span className="font-semibold text-sm text-slate-800">
                بواسطة: {log.userName}
              </span>
            </div>
            <span className="text-xs text-slate-500 font-mono" dir="ltr">
              {log.timestamp}
            </span>
          </div>

          <p className="text-sm text-slate-700 mt-2 font-medium">
            {log.description}
          </p>

          {log.targetEmail && (
            <div className="text-xs text-slate-500 font-mono mt-1" dir="ltr">
              البريد المستهدف: {log.targetEmail}
            </div>
          )}
        </Card>
      ))}
    </div>
  );
}
