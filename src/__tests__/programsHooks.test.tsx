import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from '@/features/auth/context/AuthContext';
import {
  useCreateProgram,
  useUpdateProgram,
  useToggleProgramStatus,
  useDeleteProgram,
} from '@/features/programs/hooks/usePrograms';
import * as programsApi from '@/features/programs/api/programsApi';
import type { AuthUser } from '@/features/auth/types/authTypes';
import { AppError } from '@/shared/lib/errors';

const mockAuthenticatedAdmin: AuthUser = {
  uid: 'u-auth-admin-77',
  email: 'admin@clinic.com',
  displayName: 'د. منى الشريف',
  role: 'admin',
  clinicId: 'clinic-ascpt-test',
  permissions: ['settings:manage'],
  profile: {
    uid: 'u-auth-admin-77',
    name: 'د. منى الشريف',
    email: 'admin@clinic.com',
    role: 'admin',
    active: true,
    clinicId: 'clinic-ascpt-test',
    customPermissions: [],
    permissions: ['settings:manage'],
  },
};

function createWrapper(initialUser: AuthUser | null) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <AuthProvider initialUser={initialUser}>{children}</AuthProvider>
      </QueryClientProvider>
    );
  };
}

describe('usePrograms Mutation Hooks Authentication Hardening', () => {
  describe('Unauthenticated Execution Rejection', () => {
    it('useCreateProgram rejects with AppError when user is null', async () => {
      const createApiSpy = vi.spyOn(programsApi, 'createProgram');
      const { result } = renderHook(() => useCreateProgram(), {
        wrapper: createWrapper(null),
      });

      await expect(
        result.current.mutateAsync({
          id: 'test-prog',
          name: 'برنامج تجريبي',
          defaultPatientPrice: 100,
          juniorDoctorRate: 40,
          seniorDoctorRate: 50,
        })
      ).rejects.toThrow(AppError);

      expect(createApiSpy).not.toHaveBeenCalled();
    });

    it('useUpdateProgram rejects with AppError when user is null', async () => {
      const updateApiSpy = vi.spyOn(programsApi, 'updateProgram');
      const { result } = renderHook(() => useUpdateProgram(), {
        wrapper: createWrapper(null),
      });

      await expect(
        result.current.mutateAsync({
          programId: 'test-prog',
          input: { defaultPatientPrice: 120 },
        })
      ).rejects.toThrow(AppError);

      expect(updateApiSpy).not.toHaveBeenCalled();
    });

    it('useToggleProgramStatus rejects with AppError when user is null', async () => {
      const toggleApiSpy = vi.spyOn(programsApi, 'toggleProgramActive');
      const { result } = renderHook(() => useToggleProgramStatus(), {
        wrapper: createWrapper(null),
      });

      await expect(
        result.current.mutateAsync({
          programId: 'test-prog',
          active: false,
        })
      ).rejects.toThrow(AppError);

      expect(toggleApiSpy).not.toHaveBeenCalled();
    });

    it('useDeleteProgram rejects with AppError when user is null', async () => {
      const deleteApiSpy = vi.spyOn(programsApi, 'deleteProgram');
      const { result } = renderHook(() => useDeleteProgram(), {
        wrapper: createWrapper(null),
      });

      await expect(
        result.current.mutateAsync('test-prog')
      ).rejects.toThrow(AppError);

      expect(deleteApiSpy).not.toHaveBeenCalled();
    });
  });

  describe('Authenticated Execution Identity Transmission', () => {
    it('transmits real authenticated user details without fake fallback', async () => {
      const createApiSpy = vi
        .spyOn(programsApi, 'createProgram')
        .mockResolvedValueOnce({
          id: 'test-real',
          name: 'برنامج حقيقي',
          defaultPatientPrice: 150,
          juniorDoctorRate: 40,
          seniorDoctorRate: 60,
          isActive: true,
        });

      const { result } = renderHook(() => useCreateProgram(), {
        wrapper: createWrapper(mockAuthenticatedAdmin),
      });

      await result.current.mutateAsync({
        id: 'test-real',
        name: 'برنامج حقيقي',
        defaultPatientPrice: 150,
        juniorDoctorRate: 40,
        seniorDoctorRate: 60,
      });

      expect(createApiSpy).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'test-real' }),
        'u-auth-admin-77',
        'د. منى الشريف',
        'admin'
      );
    });
  });
});
