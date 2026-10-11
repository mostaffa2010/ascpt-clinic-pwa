import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { StaffTable } from '@/features/administration/components/StaffTable';
import { DoctorTable } from '@/features/administration/components/DoctorTable';
import { AuditLogViewer } from '@/features/administration/components/AuditLogViewer';
import type { StaffProfile } from '@/features/administration/types/staffTypes';
import type { AuditLogEntry } from '@/features/administration/types/auditLogTypes';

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
});
