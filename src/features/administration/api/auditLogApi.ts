import {
  queryDocuments,
  createDocument,
  orderBy,
  limit,
  where,
  type QueryConstraint,
} from '@/shared/lib/firebase/firestoreAdapter';
import { auditLogSchema } from '../schemas/auditLogSchemas';
import type { AuditLogEntry, AuditLogFilter } from '../types/auditLogTypes';
import { normalizeError } from '@/shared/lib/errors';

/**
 * Audit Log API Layer
 * All queries are strictly bounded to prevent memory bloat and quota exhaustion.
 */

export async function fetchAuditLogs(filter?: AuditLogFilter): Promise<AuditLogEntry[]> {
  try {
    const limitCount = filter?.limitCount ?? 30;
    const constraints: QueryConstraint[] = [];

    if (filter?.targetDate) {
      const parts = filter.targetDate.split('-').map(Number);
      const year = parts[0];
      const month = parts[1];
      const day = parts[2];
      if (year !== undefined && month !== undefined && day !== undefined) {
        const startOfDay = new Date(year, month - 1, day, 0, 0, 0, 0).getTime();
        const endOfDay = new Date(year, month - 1, day, 23, 59, 59, 999).getTime();

        constraints.push(where('timestampRaw', '>=', startOfDay));
        constraints.push(where('timestampRaw', '<=', endOfDay));
      }
    }

    constraints.push(orderBy('timestampRaw', 'desc'));
    constraints.push(limit(limitCount));

    const rawDocs = await queryDocuments<Record<string, unknown>>('audit_logs', constraints);

    const validLogs: AuditLogEntry[] = [];
    for (const docData of rawDocs) {
      const id = String(docData.id || '');
      const candidate = {
        ...docData,
        id,
        timestampRaw: typeof docData.timestampRaw === 'number' ? docData.timestampRaw : Date.now(),
        timestamp: typeof docData.timestamp === 'string' ? docData.timestamp : new Date().toISOString(),
      };

      const parseResult = auditLogSchema.safeParse(candidate);
      if (parseResult.success) {
        validLogs.push(parseResult.data);
      }
    }

    return validLogs;
  } catch (err) {
    throw normalizeError(err);
  }
}

export async function recordAuditLog(
  entry: {
    actionType: string;
    description: string;
    userId: string;
    userName: string;
    userRole?: string;
    targetUid?: string;
    targetEmail?: string;
    details?: Record<string, unknown>;
  }
): Promise<string> {
  try {
    const now = Date.now();
    const logData = {
      actionType: entry.actionType,
      description: entry.description,
      userId: entry.userId,
      userName: entry.userName || 'مدير النظام',
      userRole: entry.userRole || 'admin',
      targetUid: entry.targetUid,
      targetEmail: entry.targetEmail,
      timestamp: new Date(now).toLocaleString('ar-EG-u-nu-latn'),
      timestampRaw: now,
      details: entry.details,
    };

    const docId = `log-${now}-${Math.random().toString(36).substring(2, 7)}`;
    return await createDocument('audit_logs', logData, docId);
  } catch (err) {
    // Audit log writes must never crash critical business mutations
    console.warn('Audit log write warning:', err);
    return '';
  }
}
