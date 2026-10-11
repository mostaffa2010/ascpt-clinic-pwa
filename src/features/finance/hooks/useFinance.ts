import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  postPatientPayment,
  voidTransaction,
  fetchTransactionForSession,
} from '../api/transactionsApi';
import {
  createExpense,
  voidExpense,
  fetchExpensesByDateRange,
} from '../api/expensesApi';
import {
  recordCashHandoff,
} from '../api/cashHandoffApi';
import {
  fetchDailyCashDrawer,
  fetchDoctorDuesReport,
  fetchMonthlyFinancialReport,
} from '../api/financialReportsApi';
import type {
  PostPatientPaymentInput,
  VoidTransactionInput,
  CreateExpenseInput,
  VoidExpenseInput,
  RecordCashHandoffInput,
} from '../types/financeTypes';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { AppError } from '@/shared/lib/errors';

export const financeQueryKeys = {
  all: ['finance'] as const,
  drawer: (date: string) => ['finance', 'drawer', date] as const,
  transactions: (start?: string, end?: string) => ['finance', 'transactions', start, end] as const,
  sessionTransaction: (sessionId: string) => ['finance', 'sessionTx', sessionId] as const,
  expenses: (start?: string, end?: string) => ['finance', 'expenses', start, end] as const,
  handoff: (date: string) => ['finance', 'handoff', date] as const,
  doctorDues: (start: string, end: string, doctorId?: string) =>
    ['finance', 'reports', 'doctorDues', start, end, doctorId || 'all'] as const,
  monthly: (year: number, month: number) =>
    ['finance', 'reports', 'monthly', year, month] as const,
};

function getAuthenticatedActor(user: ReturnType<typeof useAuth>['user']) {
  if (!user || !user.uid) {
    throw new AppError({
      category: 'permission',
      code: 'unauthenticated',
      message: 'يجب تسجيل الدخول لإجراء هذه العملية المالية.',
    });
  }
  const name = user.displayName?.trim() || user.email?.trim() || user.uid;
  return {
    uid: user.uid,
    name,
    role: user.role,
  };
}

/**
 * Hook to retrieve the daily cash drawer calculation for a given date.
 */
export function useDailyCashDrawer(date: string) {
  return useQuery({
    queryKey: financeQueryKeys.drawer(date),
    queryFn: () => fetchDailyCashDrawer(date),
    enabled: Boolean(date),
  });
}

/**
 * Hook to record cash handoff custody.
 */
export function useRecordCashHandoff() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async ({
      input,
      expectedCash,
    }: {
      input: RecordCashHandoffInput;
      expectedCash: number;
    }) => {
      const actor = getAuthenticatedActor(user);
      return await recordCashHandoff(input, expectedCash, actor);
    },
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: financeQueryKeys.drawer(vars.input.date) });
      queryClient.invalidateQueries({ queryKey: financeQueryKeys.handoff(vars.input.date) });
    },
  });
}

/**
 * Hook to post a patient payment for a session.
 */
export function usePostPatientPayment() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async (input: PostPatientPaymentInput) => {
      const actor = getAuthenticatedActor(user);
      return await postPatientPayment(input, actor);
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: financeQueryKeys.all });
      queryClient.invalidateQueries({ queryKey: ['clinical', 'sessions'] });
      queryClient.invalidateQueries({
        queryKey: financeQueryKeys.sessionTransaction(data.sessionId || ''),
      });
    },
  });
}

/**
 * Hook to void a financial transaction.
 */
export function useVoidTransaction() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async (input: VoidTransactionInput) => {
      const actor = getAuthenticatedActor(user);
      return await voidTransaction(input, actor);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: financeQueryKeys.all });
      queryClient.invalidateQueries({ queryKey: ['clinical', 'sessions'] });
    },
  });
}

/**
 * Hook to query financial transaction tied to a specific clinical session.
 */
export function useTransactionForSession(sessionId: string) {
  return useQuery({
    queryKey: financeQueryKeys.sessionTransaction(sessionId),
    queryFn: () => fetchTransactionForSession(sessionId),
    enabled: Boolean(sessionId),
  });
}

/**
 * Hook to fetch expenses within a date range.
 */
export function useExpenses(startDate: string, endDate: string) {
  return useQuery({
    queryKey: financeQueryKeys.expenses(startDate, endDate),
    queryFn: () => fetchExpensesByDateRange(startDate, endDate),
    enabled: Boolean(startDate && endDate),
  });
}

/**
 * Hook to record a new clinic operational expense.
 */
export function useCreateExpense() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async (input: CreateExpenseInput) => {
      const actor = getAuthenticatedActor(user);
      return await createExpense(input, actor);
    },
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: financeQueryKeys.all });
      queryClient.invalidateQueries({ queryKey: financeQueryKeys.drawer(vars.date) });
    },
  });
}

/**
 * Hook to void an operational expense.
 */
export function useVoidExpense() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async (input: VoidExpenseInput) => {
      const actor = getAuthenticatedActor(user);
      return await voidExpense(input, actor);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: financeQueryKeys.all });
    },
  });
}

/**
 * Hook to retrieve doctor dues report.
 */
export function useDoctorDuesReport(options: {
  startDate: string;
  endDate: string;
  doctorId?: string;
}) {
  return useQuery({
    queryKey: financeQueryKeys.doctorDues(options.startDate, options.endDate, options.doctorId),
    queryFn: () => fetchDoctorDuesReport(options),
    enabled: Boolean(options.startDate && options.endDate),
  });
}

/**
 * Hook to retrieve monthly financial report.
 */
export function useMonthlyFinancialReport(year: number, month: number) {
  return useQuery({
    queryKey: financeQueryKeys.monthly(year, month),
    queryFn: () => fetchMonthlyFinancialReport(year, month),
    enabled: Boolean(year && month),
  });
}
