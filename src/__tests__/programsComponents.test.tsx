import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ProgramsTable } from '@/features/programs/components/ProgramsTable';
import { ProgramDeleteModal } from '@/features/programs/components/ProgramDeleteModal';
import { DoctorConfigForm } from '@/features/administration/components/DoctorConfigForm';
import { BUILT_IN_REGULAR_PROGRAM } from '@/features/programs/services/fallbackRates';
import type { TherapeuticProgram } from '@/features/programs/types/programTypes';
import type { DoctorProfile } from '@/features/administration/types/doctorTypes';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false },
  },
});

function renderWithClient(ui: React.ReactElement) {
  return render(
    <QueryClientProvider client={queryClient}>
      {ui}
    </QueryClientProvider>
  );
}

vi.mock('@/features/auth/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { uid: 'u-admin', email: 'admin@clinic.com', displayName: 'مدير المركز' },
    isAuthenticated: true,
  }),
}));

const mockPrograms: TherapeuticProgram[] = [
  BUILT_IN_REGULAR_PROGRAM,
  {
    id: 'scoliosis',
    name: 'برنامج الجنف والاعوجاج',
    shortName: 'scoliosis',
    defaultPatientPrice: 200,
    juniorDoctorRate: 60,
    seniorDoctorRate: 80,
    isActive: true,
    isBuiltIn: false,
    description: 'تأهيل حالات الجنف وحزام العمود الفقري',
  },
  {
    id: 'neuro',
    name: 'تأهيل عصبي متقدم',
    defaultPatientPrice: 250,
    juniorDoctorRate: 70,
    seniorDoctorRate: 90,
    isActive: false,
    isBuiltIn: false,
  },
];

vi.mock('@/features/programs/hooks/usePrograms', () => ({
  useProgramCatalog: () => ({
    data: mockPrograms,
    isLoading: false,
  }),
  useCreateProgram: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
  useUpdateProgram: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
  useToggleProgramStatus: () => ({
    mutate: vi.fn(),
    isPending: false,
  }),
  useDeleteProgram: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
}));

const mockDoctor: DoctorProfile = {
  uid: 'doc-1',
  name: 'د. حسني الجويلي',
  email: 'hosny@clinic.com',
  active: true,
  schedule: {
    shiftLegacy: 'sat_mon_wed',
    workingDays: [6, 1, 3],
    shiftStart: '14:00',
    shiftEnd: '21:00',
  },
  rateConfig: {
    seniorityLevel: 'senior',
    canExamine: true,
    examinationRate: 100,
    customProgramRates: {
      scoliosis: 110,
    },
    legacyRates: {
      regularSessionRate: 50,
      scoliosisRate: 80,
      hemiplegiaRate: 60,
      quadriplegiaRate: 60,
      pediatricRate: 60,
      specialSessionRate: 0,
    },
  },
};

describe('Programs UI Components', () => {
  describe('ProgramsTable Component', () => {
    it('renders list of programs with names, slugs, and prices', () => {
      const toggleMock = vi.fn();
      renderWithClient(
        <ProgramsTable programs={mockPrograms} onToggleStatus={toggleMock} />
      );

      expect(screen.getByText('تأهيل عام / عظام')).toBeInTheDocument();
      expect(screen.getByText('برنامج الجنف والاعوجاج')).toBeInTheDocument();
      expect(screen.getByText('تأهيل عصبي متقدم')).toBeInTheDocument();
      expect(screen.getByText('scoliosis')).toBeInTheDocument();
      expect(screen.getByText('200 ج.م')).toBeInTheDocument();
      expect(screen.getByText('60 ج.م')).toBeInTheDocument();
      expect(screen.getByText('80 ج.م')).toBeInTheDocument();
    });

    it('displays protected badge for regular and hides delete button', () => {
      renderWithClient(
        <ProgramsTable programs={mockPrograms} onToggleStatus={vi.fn()} />
      );

      expect(screen.getByText('أساسي محمي')).toBeInTheDocument();
      expect(screen.getByText('دائم')).toBeInTheDocument();

      // Only custom programs have delete buttons
      const deleteButtons = screen.getAllByRole('button', { name: 'حذف' });
      expect(deleteButtons).toHaveLength(2); // for scoliosis and neuro, not regular
    });

    it('triggers onToggleStatus when toggle button is clicked for custom program', () => {
      const toggleMock = vi.fn();
      renderWithClient(
        <ProgramsTable programs={mockPrograms} onToggleStatus={toggleMock} />
      );

      const disableBtn = screen.getByRole('button', { name: 'تعطيل' });
      fireEvent.click(disableBtn);
      expect(toggleMock).toHaveBeenCalledWith('scoliosis', false);

      const enableBtn = screen.getByRole('button', { name: 'تفعيل' });
      fireEvent.click(enableBtn);
      expect(toggleMock).toHaveBeenCalledWith('neuro', true);
    });
  });

  describe('ProgramDeleteModal Component', () => {
    it('protects regular program with warning and disables delete button', () => {
      renderWithClient(
        <ProgramDeleteModal
          isOpen={true}
          onClose={vi.fn()}
          program={BUILT_IN_REGULAR_PROGRAM}
        />
      );

      expect(screen.getByText('إجراء محظور')).toBeInTheDocument();
      const deleteBtn = screen.getByRole('button', { name: 'تأكيد الحذف' });
      expect(deleteBtn).toBeDisabled();
    });

    it('enables deletion for custom program', () => {
      const customProg = mockPrograms[1]; // scoliosis
      if (!customProg) throw new Error('mockProgram not found');
      renderWithClient(
        <ProgramDeleteModal
          isOpen={true}
          onClose={vi.fn()}
          program={customProg}
        />
      );

      expect(screen.getByText(/أنت على وشك حذف البرنامج العلاجي/)).toBeInTheDocument();
      const deleteBtn = screen.getByRole('button', { name: 'تأكيد الحذف' });
      expect(deleteBtn).not.toBeDisabled();
    });
  });

  describe('DoctorConfigForm Custom Program Rates Integration', () => {
    it('renders custom program rates fields for catalog programs excluding regular', () => {
      renderWithClient(
        <DoctorConfigForm doctor={mockDoctor} />
      );

      expect(screen.getByText('أتعاب البرامج السريرية الخاصة (Custom Program Rates)')).toBeInTheDocument();
      // Regular is excluded from custom overrides card because it uses the base session rates
      expect(screen.getByText('برنامج الجنف والاعوجاج (ج.م)')).toBeInTheDocument();
      expect(screen.getByText('تأهيل عصبي متقدم (ج.م)')).toBeInTheDocument();
      expect(screen.getByText('مخصصة لهذا الطبيب')).toBeInTheDocument();
    });
  });
});
