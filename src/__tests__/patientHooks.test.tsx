import { describe, it, expect, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from '@/features/auth/context/AuthContext';
import { usePatients } from '@/features/patients/hooks/usePatients';
import { usePatient } from '@/features/patients/hooks/usePatient';
import * as patientApi from '@/features/patients/api/patientApi';
import type { AuthUser } from '@/features/auth/types/authTypes';
import type { Patient } from '@/features/patients/types/patientTypes';

const mockUser: AuthUser = {
  uid: 'u-doc',
  email: 'doctor@clinic.com',
  displayName: 'د. خالد سليم',
  role: 'doctor',
  clinicId: 'clinic-ascpt-test',
  permissions: ['patients:read'],
  profile: {
    uid: 'u-doc',
    name: 'د. خالد سليم',
    email: 'doctor@clinic.com',
    role: 'doctor',
    active: true,
    clinicId: 'clinic-ascpt-test',
    customPermissions: [],
    permissions: ['patients:read'],
  },
};

const mockPatient: Patient = {
  id: 'p-hook-1',
  clinicId: 'clinic-ascpt-test',
  name: 'ياسمين أحمد',
  phone: '01099887766',
  displayPhone: '010 9988 7766',
  gender: 'female',
  billing: 'cash',
  address: '',
  insuranceCompany: '',
  diagnosis: '',
  affectedArea: '',
  doctor: '',
  programType: 'regular',
  notes: '',
  createdAt: '2026-10-11T00:00:00Z',
  updatedAt: '2026-10-11T00:00:00Z',
};

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <AuthProvider initialUser={mockUser}>{children}</AuthProvider>
      </QueryClientProvider>
    );
  };
}

describe('Patient React Hooks', () => {
  describe('usePatients', () => {
    it('fetches and returns patient directory list', async () => {
      vi.spyOn(patientApi, 'fetchPatients').mockResolvedValueOnce([mockPatient]);

      const { result } = renderHook(() => usePatients(), {
        wrapper: createWrapper(),
      });

      expect(result.current.isLoading).toBe(true);

      await waitFor(() => {
        expect(result.current.isLoading).toBe(false);
      });

      expect(result.current.patients).toHaveLength(1);
      expect(result.current.patients[0]?.name).toBe('ياسمين أحمد');
    });

    it('routes to searchPatients when search text is provided', async () => {
      const searchSpy = vi
        .spyOn(patientApi, 'searchPatients')
        .mockResolvedValueOnce([mockPatient]);

      const { result } = renderHook(
        () => usePatients({ search: 'ياسمين' }),
        { wrapper: createWrapper() }
      );

      await waitFor(() => {
        expect(result.current.isLoading).toBe(false);
      });

      expect(searchSpy).toHaveBeenCalledWith('clinic-ascpt-test', 'ياسمين');
      expect(result.current.patients).toHaveLength(1);
    });
  });

  describe('usePatient', () => {
    it('fetches single patient detail by ID', async () => {
      vi.spyOn(patientApi, 'fetchPatientById').mockResolvedValueOnce(mockPatient);

      const { result } = renderHook(() => usePatient('p-hook-1'), {
        wrapper: createWrapper(),
      });

      await waitFor(() => {
        expect(result.current.isLoading).toBe(false);
      });

      expect(result.current.patient).toEqual(mockPatient);
    });
  });
});
