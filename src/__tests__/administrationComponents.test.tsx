import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { StaffTable } from '@/features/administration/components/StaffTable';
import { DoctorTable } from '@/features/administration/components/DoctorTable';
import { AuditLogViewer } from '@/features/administration/components/AuditLogViewer';
import { StaffManagementPage } from '@/pages/administration/StaffManagementPage';
import type { StaffProfile } from '@/features/administration/types/staffTypes';
import type { AuditLogEntry } from '@/features/administration/types/auditLogTypes';

const mockUseStaffPage = vi.fn();
const mockUseUpdateStaffStatus = vi.fn(() => ({
  mutate: vi.fn(),
  isPending: false,
}));

vi.mock('@/features/auth/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { uid: 'u-admin', email: 'admin@clinic.com', displayName: 'مدير المركز' },
    isAuthenticated: true,
  }),
}));

vi.mock('@/features/administration/hooks/useStaff', () => ({
  useStaffPage: (options: unknown) => mockUseStaffPage(options),
  useUpdateStaffStatus: () => mockUseUpdateStaffStatus(),
}));

describe('Administration UI Components', () => {
  describe('StaffTable Component', () => {
    const mockStaff: StaffProfile[] = [
      {
        uid: 'u-1',
        name: 'أحمد محمود',
        email: 'ahmed@clinic.com',
        role: 'receptionist',
        active: true,
        customPermissions: [],
      },
      {
        uid: 'u-2',
        name: 'د. حسني الجويلي',
        email: 'hosny@clinic.com',
        role: 'doctor',
        active: false,
        customPermissions: [],
        doctorSchedule: {
          shiftLegacy: 'sat_mon_wed',
          workingDays: [6, 1, 3],
          shiftStart: '14:00',
          shiftEnd: '21:00',
        },
        doctorRateConfig: {
          seniorityLevel: 'senior',
          canExamine: true,
          examinationRate: 100,
          customProgramRates: {},
          legacyRates: {
            regularSessionRate: 50,
            scoliosisRate: 90,
            hemiplegiaRate: 60,
            quadriplegiaRate: 60,
            pediatricRate: 60,
            specialSessionRate: 0,
          },
        },
      },
    ];

    it('renders staff list with names and badges', () => {
      render(
        <MemoryRouter>
          <StaffTable staffList={mockStaff} onToggleStatus={vi.fn()} />
        </MemoryRouter>
      );

      expect(screen.getAllByText('أحمد محمود')[0]).toBeInTheDocument();
      expect(screen.getAllByText('د. حسني الجويلي')[0]).toBeInTheDocument();
      expect(screen.getAllByText('استقبال وسكرتارية')[0]).toBeInTheDocument();
      expect(screen.getAllByText('طبيب معالج')[0]).toBeInTheDocument();
      expect(screen.getAllByText('نشط')[0]).toBeInTheDocument();
      expect(screen.getAllByText('معطل')[0]).toBeInTheDocument();
    });

    it('triggers status toggle callback when clicking action button', () => {
      const handleToggle = vi.fn();
      render(
        <MemoryRouter>
          <StaffTable
            staffList={mockStaff}
            currentUserId="u-admin"
            onToggleStatus={handleToggle}
          />
        </MemoryRouter>
      );

      // Find the toggle button for the first active staff member
      const deactivateBtn = screen.getAllByRole('button', { name: /تعطيل/i })[0];
      expect(deactivateBtn).toBeDefined();
      if (deactivateBtn) {
        fireEvent.click(deactivateBtn);
        expect(handleToggle).toHaveBeenCalledWith('u-1', false);
      }
    });

    it('renders default empty state when staffList is empty', () => {
      render(
        <MemoryRouter>
          <StaffTable staffList={[]} onToggleStatus={vi.fn()} />
        </MemoryRouter>
      );
      expect(screen.getByText('لا يوجد موظفون في هذه الصفحة.')).toBeInTheDocument();
    });

    it('renders custom empty message when provided', () => {
      render(
        <MemoryRouter>
          <StaffTable
            staffList={[]}
            onToggleStatus={vi.fn()}
            emptyMessage="لا يوجد موظفون مطابقون لبحثك في الصفحة الحالية."
          />
        </MemoryRouter>
      );
      expect(
        screen.getByText('لا يوجد موظفون مطابقون لبحثك في الصفحة الحالية.')
      ).toBeInTheDocument();
    });
  });

  describe('DoctorTable Component', () => {
    const mockDoctors: StaffProfile[] = [
      {
        uid: 'd-1',
        name: 'د. سامي يوسف',
        email: 'samy@clinic.com',
        role: 'doctor',
        active: true,
        customPermissions: [],
        doctorSchedule: {
          shiftLegacy: 'sat_mon_wed',
          workingDays: [6, 1, 3],
          shiftStart: '14:00',
          shiftEnd: '21:00',
        },
        doctorRateConfig: {
          seniorityLevel: 'junior',
          canExamine: false,
          examinationRate: 0,
          customProgramRates: {},
          legacyRates: {
            regularSessionRate: 40,
            scoliosisRate: 80,
            hemiplegiaRate: 60,
            quadriplegiaRate: 60,
            pediatricRate: 60,
            specialSessionRate: 0,
          },
        },
      },
    ];

    it('renders doctor information with seniority and schedule', () => {
      render(
        <MemoryRouter>
          <DoctorTable doctors={mockDoctors} />
        </MemoryRouter>
      );

      expect(screen.getAllByText('د. سامي يوسف')[0]).toBeInTheDocument();
      expect(screen.getAllByText(/السبت \/ الاثنين \/ الأربعاء/)[0]).toBeInTheDocument();
      expect(screen.getAllByText(/جلسات فقط/)[0]).toBeInTheDocument();
    });
  });

  describe('AuditLogViewer Component', () => {
    const mockLogs: AuditLogEntry[] = [
      {
        id: 'l-1',
        actionType: 'تعديل إعدادات وهوية المركز',
        description: 'تم تحديث اسم المركز بالكامل',
        userId: 'u-admin',
        userName: 'المدير العام',
        userRole: 'admin',
        timestamp: '11/10/2026, 03:00:00 م',
        timestampRaw: 1791730000000,
      },
    ];

    it('renders audit log entries with user, timestamp, and description', () => {
      render(<AuditLogViewer logs={mockLogs} />);

      expect(screen.getByText('تعديل إعدادات وهوية المركز')).toBeInTheDocument();
      expect(screen.getByText('تم تحديث اسم المركز بالكامل')).toBeInTheDocument();
      expect(screen.getByText(/المدير العام/)).toBeInTheDocument();
    });
  });

  describe('StaffManagementPage Component & Search Semantics', () => {
    const defaultPageData = {
      items: [
        {
          uid: 'u-1',
          name: 'أحمد محمود',
          email: 'ahmed@clinic.com',
          role: 'receptionist',
          active: true,
          customPermissions: [],
        },
        {
          uid: 'u-2',
          name: 'د. حسني الجويلي',
          email: 'hosny@clinic.com',
          role: 'doctor',
          active: true,
          customPermissions: [],
        },
      ],
      nextCursor: 'hosny@clinic.com',
      hasNextPage: true,
      totalFetched: 2,
    };

    it('renders search input with explicit page-local placeholder and helper hint', () => {
      mockUseStaffPage.mockReturnValue({
        data: defaultPageData,
        isLoading: false,
        isError: false,
        error: null,
      });

      render(
        <MemoryRouter>
          <StaffManagementPage />
        </MemoryRouter>
      );

      const searchInput = screen.getByPlaceholderText(
        'بحث داخل الصفحة الحالية بالاسم أو البريد الإلكتروني...'
      );
      expect(searchInput).toBeInTheDocument();
      expect(
        screen.getByText('البحث يفلتر الموظفين الظاهرين في الصفحة الحالية فقط.')
      ).toBeInTheDocument();
    });

    it('filters only the currently loaded page without modifying query parameters or cursor', () => {
      mockUseStaffPage.mockReturnValue({
        data: defaultPageData,
        isLoading: false,
        isError: false,
        error: null,
      });

      render(
        <MemoryRouter>
          <StaffManagementPage />
        </MemoryRouter>
      );

      expect(screen.getAllByText('أحمد محمود')[0]).toBeInTheDocument();
      expect(screen.getAllByText('د. حسني الجويلي')[0]).toBeInTheDocument();

      const searchInput = screen.getByPlaceholderText(
        'بحث داخل الصفحة الحالية بالاسم أو البريد الإلكتروني...'
      );
      fireEvent.change(searchInput, { target: { value: 'أحمد' } });

      // Ahmad remains visible
      expect(screen.getAllByText('أحمد محمود')[0]).toBeInTheDocument();
      // Hosny is filtered out
      expect(screen.queryByText('د. حسني الجويلي')).not.toBeInTheDocument();

      // Hook was NOT called with search query or altered cursor
      expect(mockUseStaffPage).toHaveBeenCalledWith(
        expect.objectContaining({
          pageSize: 20,
          cursor: undefined,
          role: undefined,
        })
      );
    });

    it('displays distinct empty message when search matches no items on current page', () => {
      mockUseStaffPage.mockReturnValue({
        data: defaultPageData,
        isLoading: false,
        isError: false,
        error: null,
      });

      render(
        <MemoryRouter>
          <StaffManagementPage />
        </MemoryRouter>
      );

      const searchInput = screen.getByPlaceholderText(
        'بحث داخل الصفحة الحالية بالاسم أو البريد الإلكتروني...'
      );
      fireEvent.change(searchInput, { target: { value: 'شخص غير موجود' } });

      expect(
        screen.getByText('لا يوجد موظفون مطابقون لبحثك في الصفحة الحالية.')
      ).toBeInTheDocument();
      // Does not claim global directory empty
      expect(screen.queryByText('لا يوجد موظفون في المركز')).not.toBeInTheDocument();
    });

    it('displays page empty message when page contains zero staff records', () => {
      mockUseStaffPage.mockReturnValue({
        data: {
          items: [],
          nextCursor: null,
          hasNextPage: false,
          totalFetched: 0,
        },
        isLoading: false,
        isError: false,
        error: null,
      });

      render(
        <MemoryRouter>
          <StaffManagementPage />
        </MemoryRouter>
      );

      expect(screen.getByText('لا يوجد موظفون في هذه الصفحة.')).toBeInTheDocument();
    });

    it('resets pagination cursor and page when role filter changes', () => {
      mockUseStaffPage.mockReturnValue({
        data: defaultPageData,
        isLoading: false,
        isError: false,
        error: null,
      });

      render(
        <MemoryRouter>
          <StaffManagementPage />
        </MemoryRouter>
      );

      const roleSelect = screen.getByDisplayValue('جميع الأدوار الوظيفية');
      fireEvent.change(roleSelect, { target: { value: 'doctor' } });

      expect(mockUseStaffPage).toHaveBeenCalledWith(
        expect.objectContaining({
          pageSize: 20,
          cursor: undefined,
          role: 'doctor',
        })
      );
    });

    it('allows pagination while search term is active and advances cursor', () => {
      mockUseStaffPage.mockReturnValue({
        data: defaultPageData,
        isLoading: false,
        isError: false,
        error: null,
      });

      render(
        <MemoryRouter>
          <StaffManagementPage />
        </MemoryRouter>
      );

      const searchInput = screen.getByPlaceholderText(
        'بحث داخل الصفحة الحالية بالاسم أو البريد الإلكتروني...'
      );
      fireEvent.change(searchInput, { target: { value: 'أحمد' } });

      const nextButton = screen.getByRole('button', { name: 'التالي' });
      fireEvent.click(nextButton);

      // Advances with nextCursor from pageData
      expect(mockUseStaffPage).toHaveBeenCalledWith(
        expect.objectContaining({
          cursor: 'hosny@clinic.com',
        })
      );
    });
  });
});
