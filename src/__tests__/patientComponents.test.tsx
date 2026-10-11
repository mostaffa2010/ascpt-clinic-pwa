import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { PatientCard } from '@/features/patients/components/PatientCard';
import { PatientSearch } from '@/features/patients/components/PatientSearch';
import { PatientFilters } from '@/features/patients/components/PatientFilters';
import { PatientList } from '@/features/patients/components/PatientList';
import { PatientForm } from '@/features/patients/components/PatientForm';
import type { Patient } from '@/features/patients/types/patientTypes';

const mockPatient: Patient = {
  id: 'p-card-1',
  clinicId: 'c-1',
  name: 'محمد عبد الله',
  phone: '01012345678',
  displayPhone: '010 1234 5678',
  age: 38,
  gender: 'male',
  billing: 'cash',
  diagnosis: 'التهاب أوتار الكتف',
  affectedArea: 'الكتف الأيمن',
  doctor: 'د. خالد سليم',
  address: 'جليم، الإسكندرية',
  insuranceCompany: '',
  programType: 'regular',
  notes: '',
  createdAt: '2026-10-11T00:00:00Z',
  updatedAt: '2026-10-11T00:00:00Z',
};

describe('Patient UI Components', () => {
  describe('PatientCard', () => {
    it('renders patient demographics and billing badge', () => {
      render(
        <BrowserRouter>
          <PatientCard patient={mockPatient} />
        </BrowserRouter>
      );

      expect(screen.getByText('محمد عبد الله')).toBeInTheDocument();
      expect(screen.getByText('010 1234 5678')).toBeInTheDocument();
      expect(screen.getByText('نقدي / كشف خاص')).toBeInTheDocument();
      expect(screen.getByText('العمر: 38 سنة')).toBeInTheDocument();
      expect(screen.getByText('الطبيب: د. خالد سليم')).toBeInTheDocument();
    });
  });

  describe('PatientSearch', () => {
    it('invokes onChange when user types query', () => {
      const handleChange = vi.fn();
      render(<PatientSearch value="" onChange={handleChange} />);

      const input = screen.getByLabelText('البحث في سجل المرضى');
      fireEvent.change(input, { target: { value: 'أحمد' } });

      expect(handleChange).toHaveBeenCalledWith('أحمد');
    });

    it('renders clear button when query has content', () => {
      const handleChange = vi.fn();
      render(<PatientSearch value="مريض" onChange={handleChange} />);

      const clearBtn = screen.getByLabelText('مسح نص البحث');
      fireEvent.click(clearBtn);

      expect(handleChange).toHaveBeenCalledWith('');
    });
  });

  describe('PatientFilters', () => {
    it('triggers onBillingChange when filter chip is clicked', () => {
      const handleBilling = vi.fn();
      render(
        <PatientFilters selectedBilling="all" onBillingChange={handleBilling} />
      );

      const cashChip = screen.getByText('نقدي / كشف خاص');
      fireEvent.click(cashChip);

      expect(handleBilling).toHaveBeenCalledWith('cash');
    });
  });

  describe('PatientList', () => {
    it('renders loading state when isLoading is true', () => {
      render(<PatientList patients={[]} isLoading={true} error={null} />);
      expect(screen.getByRole('status')).toBeInTheDocument();
      expect(screen.getByText('جاري تحميل سجل المرضى...')).toBeInTheDocument();
    });

    it('renders error alert when error is passed', () => {
      render(
        <PatientList
          patients={[]}
          isLoading={false}
          error={new Error('فشل الاتصال')}
        />
      );
      expect(screen.getByText('تعذر تحميل سجل المرضى')).toBeInTheDocument();
      expect(screen.getByText('فشل الاتصال')).toBeInTheDocument();
    });

    it('renders empty state when patient list is empty', () => {
      render(<PatientList patients={[]} isLoading={false} error={null} />);
      expect(screen.getByText('السجل فارغ')).toBeInTheDocument();
    });

    it('renders patient cards when patients are available', () => {
      render(
        <BrowserRouter>
          <PatientList patients={[mockPatient]} isLoading={false} error={null} />
        </BrowserRouter>
      );
      expect(screen.getByText('محمد عبد الله')).toBeInTheDocument();
    });
  });

  describe('PatientForm', () => {
    it('displays validation errors when required fields are missing', async () => {
      const handleSubmit = vi.fn();
      render(<PatientForm onSubmit={handleSubmit} />);

      const submitButton = screen.getByText('حفظ بيانات المريض');
      fireEvent.click(submitButton);

      await waitFor(() => {
        expect(screen.getByText('يرجى إدخال اسم المريض ثلاثياً على الأقل')).toBeInTheDocument();
        expect(screen.getByText('رقم الموبايل مطلوب')).toBeInTheDocument();
      });

      expect(handleSubmit).not.toHaveBeenCalled();
    });

    it('submits form successfully with valid patient inputs', async () => {
      const handleSubmit = vi.fn().mockResolvedValue(undefined);
      render(<PatientForm onSubmit={handleSubmit} />);

      fireEvent.change(screen.getByLabelText('اسم المريض (ثلاثياً)'), {
        target: { value: 'كريم محمود إسماعيل' },
      });
      fireEvent.change(screen.getByLabelText('رقم الموبايل (11 رقم)'), {
        target: { value: '01012345678' },
      });

      const submitButton = screen.getByText('حفظ بيانات المريض');
      fireEvent.click(submitButton);

      await waitFor(() => {
        expect(handleSubmit).toHaveBeenCalledTimes(1);
      });
    });
  });
});
