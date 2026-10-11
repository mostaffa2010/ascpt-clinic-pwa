/**
 * Audit Log Domain Types
 * Corresponds to append-only Firestore collection audit_logs
 */
export interface AuditLogEntry {
  id: string;
  actionType: string;
  description: string;
  userId: string;
  userName: string;
  userRole: string;
  targetUid?: string;
  targetEmail?: string;
  timestamp: string;
  timestampRaw: number;
  details?: Record<string, unknown>;
}

export interface AuditLogFilter {
  limitCount?: number;
  targetDate?: string; // YYYY-MM-DD
  actionType?: string;
}
