import { useQuery } from '@tanstack/react-query';
import { fetchAuditLogs } from '../api/auditLogApi';
import type { AuditLogFilter } from '../types/auditLogTypes';

export const auditLogQueryKeys = {
  all: ['administration', 'auditLogs'] as const,
  list: (filter?: AuditLogFilter) => ['administration', 'auditLogs', 'list', filter] as const,
};

export function useAuditLogs(filter?: AuditLogFilter) {
  return useQuery({
    queryKey: auditLogQueryKeys.list(filter),
    queryFn: () => fetchAuditLogs(filter),
    staleTime: 1000 * 30, // 30 seconds
  });
}
