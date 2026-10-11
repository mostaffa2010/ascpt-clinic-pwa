import { useState } from 'react';
import { Link } from 'react-router-dom';
import { usePatients } from '@/features/patients/hooks/usePatients';
import { PatientSearch } from '@/features/patients/components/PatientSearch';
import { PatientFilters } from '@/features/patients/components/PatientFilters';
import { PatientList } from '@/features/patients/components/PatientList';
import { usePermissions } from '@/features/auth/hooks/usePermissions';
import { Button } from '@/shared/components/ui/Button';
import { UserPlus } from 'lucide-react';
import type { PatientBilling } from '@/features/patients/schemas/patientSchemas';

export function PatientDirectoryPage() {
  const [search, setSearch] = useState('');
  const [billing, setBilling] = useState<'all' | PatientBilling>('all');
  const { hasPermission } = usePermissions();
  const canCreate = hasPermission('patients:write');

  const { patients, isLoading, error, refetch, isSearchActive } = usePatients({
    search,
    billing,
  });

  return (
    <div className="py-4 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">سجل المرضى</h1>
          <p className="text-sm text-slate-500 mt-1">
            إدارة بيانات المرضى، الكشف، والملفات التعاقدية
          </p>
        </div>

        {canCreate && (
          <Link to="/patients/new">
            <Button variant="primary" className="w-full sm:w-auto">
              <UserPlus className="w-4 h-4 ml-2" />
              تسجيل مريض جديد
            </Button>
          </Link>
        )}
      </div>

      {/* Search and Filters */}
      <div className="space-y-3 bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
        <PatientSearch
          value={search}
          onChange={setSearch}
        />
        <PatientFilters
          selectedBilling={billing}
          onBillingChange={setBilling}
        />
      </div>

      {/* Directory Count Summary */}
      <div className="flex items-center justify-between text-xs sm:text-sm text-slate-600 px-1">
        <span>
          {isSearchActive ? 'نتائج البحث:' : 'إجمالي المعروض:'}{' '}
          <strong className="text-slate-900">{patients.length}</strong> مريض
        </span>
      </div>

      {/* Patient List */}
      <PatientList
        patients={patients}
        isLoading={isLoading}
        error={error}
        onRetry={() => refetch()}
        isSearchActive={isSearchActive}
      />
    </div>
  );
}
