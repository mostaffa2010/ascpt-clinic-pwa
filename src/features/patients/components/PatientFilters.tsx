import type { PatientBilling } from '../schemas/patientSchemas';

export interface PatientFiltersProps {
  selectedBilling: 'all' | PatientBilling;
  onBillingChange: (billing: 'all' | PatientBilling) => void;
  className?: string;
}

export function PatientFilters({
  selectedBilling,
  onBillingChange,
  className = '',
}: PatientFiltersProps) {
  const options: Array<{ id: 'all' | PatientBilling; label: string }> = [
    { id: 'all', label: 'جميع المرضى' },
    { id: 'cash', label: 'نقدي / كشف خاص' },
    { id: 'insurance', label: 'تأمين / تعاقد' },
  ];

  return (
    <div className={`flex flex-wrap items-center gap-2 ${className}`} role="group" aria-label="تصفية سجل المرضى">
      {options.map((opt) => {
        const isSelected = selectedBilling === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => onBillingChange(opt.id)}
            className={`px-3 py-1.5 rounded-full text-xs sm:text-sm font-medium transition-colors min-h-[36px] flex items-center justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 ${
              isSelected
                ? 'bg-primary-600 text-white shadow-sm'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
            aria-pressed={isSelected}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
