import { Input } from '@/shared/components/ui/Input';
import { Search, X } from 'lucide-react';

export interface PatientSearchProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}

export function PatientSearch({
  value,
  onChange,
  placeholder = 'بحث بالاسم أو برقم الموبايل...',
  className = '',
}: PatientSearchProps) {
  return (
    <div className={`relative ${className}`}>
      <div className="relative">
        <Input
          id="patient-search-input"
          label="البحث في سجل المرضى"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="pl-10"
          autoComplete="off"
        />
        <div className="absolute left-3 top-[38px] text-slate-400 pointer-events-none">
          <Search className="w-5 h-5" />
        </div>
        {value && (
          <button
            type="button"
            onClick={() => onChange('')}
            className="absolute left-10 top-[38px] text-slate-400 hover:text-slate-600 focus:outline-none p-0.5"
            aria-label="مسح نص البحث"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );
}
