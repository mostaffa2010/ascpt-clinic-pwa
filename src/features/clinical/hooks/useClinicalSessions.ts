/**
 * ASCPT 2.0 Clinical Sessions Query Hooks
 */

import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/features/auth/hooks/useAuth';
import {
  fetchSessionsForPatient,
  fetchDailySessions,
  fetchDoctorDailySessions,
  fetchSessionById,
} from '../api/clinicalSessionApi';
import { queryKeys } from '@/shared/lib/queryKeys';
import type { ClinicalSession } from '../types/clinicalSessionTypes';

/**
 * Hook to retrieve clinical session history for a specific patient
 */
export function usePatientSessions(patientId: string | undefined, limitCount = 50) {
  const { isAuthenticated } = useAuth();

  const query = useQuery<ClinicalSession[], Error>({
    queryKey: patientId ? queryKeys.clinical.patientHistory(patientId) : ['clinical', 'empty'],
    queryFn: () => (patientId ? fetchSessionsForPatient(patientId, limitCount) : Promise.resolve([])),
    enabled: Boolean(isAuthenticated && patientId),
    staleTime: 1000 * 60 * 2, // 2 minutes fresh window
  });

  return {
    sessions: query.data ?? [],
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    error: query.error,
    refetch: query.refetch,
  };
}

/**
 * Hook to retrieve all sessions conducted on a specific date (Daily Queue)
 */
export function useDailySessions(dateStr: string | undefined) {
  const { isAuthenticated } = useAuth();

  const query = useQuery<ClinicalSession[], Error>({
    queryKey: dateStr ? queryKeys.clinical.dailyQueue(dateStr) : ['clinical', 'empty'],
    queryFn: () => (dateStr ? fetchDailySessions(dateStr) : Promise.resolve([])),
    enabled: Boolean(isAuthenticated && dateStr),
    staleTime: 1000 * 60 * 1, // 1 minute fresh window
  });

  return {
    sessions: query.data ?? [],
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    error: query.error,
    refetch: query.refetch,
  };
}

/**
 * Hook to retrieve doctor's daily sessions queue
 */
export function useDoctorDailySessions(doctorId: string | undefined, dateStr: string | undefined) {
  const { isAuthenticated } = useAuth();

  const query = useQuery<ClinicalSession[], Error>({
    queryKey:
      doctorId && dateStr
        ? queryKeys.clinical.doctorDailyQueue(doctorId, dateStr)
        : ['clinical', 'empty'],
    queryFn: () =>
      doctorId && dateStr
        ? fetchDoctorDailySessions(doctorId, dateStr)
        : Promise.resolve([]),
    enabled: Boolean(isAuthenticated && doctorId && dateStr),
    staleTime: 1000 * 60 * 1,
  });

  return {
    sessions: query.data ?? [],
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    error: query.error,
    refetch: query.refetch,
  };
}

/**
 * Hook to retrieve a single clinical session by ID
 */
export function useClinicalSession(sessionId: string | undefined) {
  const { isAuthenticated } = useAuth();

  const query = useQuery<ClinicalSession | null, Error>({
    queryKey: sessionId ? queryKeys.clinical.sessionDetail(sessionId) : ['clinical', 'empty'],
    queryFn: () => (sessionId ? fetchSessionById(sessionId) : Promise.resolve(null)),
    enabled: Boolean(isAuthenticated && sessionId),
  });

  return {
    session: query.data ?? null,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    error: query.error,
    refetch: query.refetch,
  };
}
