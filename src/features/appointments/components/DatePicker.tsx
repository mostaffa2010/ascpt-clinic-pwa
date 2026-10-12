import { useState, useRef, useEffect } from 'react';
import { isFriday, getLocalDateStr, getArabicDayName } from '../utils/appointmentUtils';
import { Button } from '@/shared/components/ui/Button';

export interface DatePickerProps {
  value: string; // YYYY-MM-DD
  onChange: (value: string) => void;
  label?: string;
  error?: string;
  disabled?: boolean;
  allowFridays?: boolean;
}

const MONTH_NAMES_AR = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
];

const WEEKDAY_NAMES_AR = [
  { dayIndex: 6, label: 'سبت' },
  { dayIndex: 0, label: 'أحد' },
  { dayIndex: 1, label: 'إثنين' },
  { dayIndex: 2, label: 'ثلاثاء' },
  { dayIndex: 3, label: 'أربعاء' },
  { dayIndex: 4, label: 'خميس' },
  { dayIndex: 5, label: 'جمعة' }, // Disabled
];

/**
 * Custom Accessible Arabic DatePicker for ASCPT Alexandria Clinic
 *
 * NON-NEGOTIABLE ARCHITECTURAL RULES:
 * - Replaces native HTML date input with custom accessible calendar picker.
 * - Fridays (Day 5) are strictly disabled across all months unless allowFridays=true.
 * - Touch targets >= 44px for clinic tablets and desktop receptionists.
 */
export function DatePicker({
  value,
  onChange,
  label = 'تاريخ الموعد',
  error,
  disabled = false,
  allowFridays = false,
}: DatePickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Parse initial view date
  const selectedDate = value ? new Date(`${value}T00:00:00`) : new Date();
  const validSelected = !isNaN(selectedDate.getTime()) ? selectedDate : new Date();

  const [viewYear, setViewYear] = useState<number>(validSelected.getFullYear());
  const [viewMonth, setViewMonth] = useState<number>(validSelected.getMonth());

  // Close popup when clicking outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  // Generate grid days for the current viewMonth
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const firstDayOfWeek = new Date(viewYear, viewMonth, 1).getDay(); // 0 is Sunday, 6 is Saturday

  // Calculate padding days to start on Saturday (index 6 in JS getDay)
  // Our week starts on Saturday (6), so:
  // Saturday (6) -> 0 padding
  // Sunday (0) -> 1 padding
  // Monday (1) -> 2 padding
  // Tuesday (2) -> 3 padding
  // Wednesday (3) -> 4 padding
  // Thursday (4) -> 5 padding
  // Friday (5) -> 6 padding
  const paddingBefore = (firstDayOfWeek + 1) % 7;

  const handlePrevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleSelectDay = (dayNum: number) => {
    const monthStr = String(viewMonth + 1).padStart(2, '0');
    const dayStr = String(dayNum).padStart(2, '0');
    const dateStr = `${viewYear}-${monthStr}-${dayStr}`;

    if (isFriday(dateStr)) {
      return; // Never allow selecting Friday
    }

    onChange(dateStr);
    setIsOpen(false);
  };

  const handleTodayClick = () => {
    const today = new Date();
    const todayStr = getLocalDateStr(today);
    if (allowFridays || !isFriday(todayStr)) {
      onChange(todayStr);
      setViewYear(today.getFullYear());
      setViewMonth(today.getMonth());
      setIsOpen(false);
    } else {
      // If today is Friday, pick tomorrow (Saturday)
      const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000);
      const tomorrowStr = getLocalDateStr(tomorrow);
      onChange(tomorrowStr);
      setViewYear(tomorrow.getFullYear());
      setViewMonth(tomorrow.getMonth());
      setIsOpen(false);
    }
  };

  const displayArabicName = value ? getArabicDayName(value) : '';

  return (
    <div className="relative w-full" ref={containerRef}>
      {label && (
        <label className="block text-sm font-medium text-slate-700 mb-1">
          {label}
        </label>
      )}

      {/* Trigger Button - Touch Target >= 44px */}
      <button
        type="button"
        disabled={disabled}
        onClick={() => setIsOpen(!isOpen)}
        className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-lg border text-right flex items-center justify-between text-sm transition-colors ${
          disabled
            ? 'bg-slate-100 text-slate-400 cursor-not-allowed border-slate-200'
            : error
              ? 'border-danger-500 bg-white text-slate-900 focus:ring-2 focus:ring-danger-200'
              : 'border-slate-300 bg-white text-slate-900 hover:border-slate-400 focus:ring-2 focus:ring-primary-200 focus:border-primary-500'
        }`}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
      >
        <div className="flex items-center gap-2 truncate">
          <span className="text-slate-500">📅</span>
          {value ? (
            <span className="font-medium text-slate-900">
              {displayArabicName ? `${displayArabicName}، ${value}` : value}
            </span>
          ) : (
            <span className="text-slate-400">اضغط لاختيار التاريخ...</span>
          )}
        </div>
        <span className="text-xs text-slate-400">تغيير</span>
      </button>

      {error && <p className="mt-1 text-xs text-danger-600 font-medium">{error}</p>}

      {/* Calendar Popover */}
      {isOpen && (
        <div
          role="dialog"
          aria-label="محدد تاريخ الموعد"
          className="absolute z-50 mt-2 right-0 left-0 sm:left-auto sm:w-84 bg-white rounded-xl shadow-xl border border-slate-200 p-4"
        >
          {/* Header Month / Year controls */}
          <div className="flex items-center justify-between mb-3 border-b border-slate-100 pb-2">
            <button
              type="button"
              onClick={handlePrevMonth}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-600"
              title="الشهر السابق"
            >
              ◀
            </button>
            <div className="font-bold text-slate-800 text-sm">
              {MONTH_NAMES_AR[viewMonth]} {viewYear}
            </div>
            <button
              type="button"
              onClick={handleNextMonth}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-600"
              title="الشهر القادم"
            >
              ▶
            </button>
          </div>

          {/* Weekday Labels Header */}
          <div className="grid grid-cols-7 gap-1 text-center text-xs font-semibold text-slate-500 mb-2">
            {WEEKDAY_NAMES_AR.map((w) => (
              <div
                key={w.dayIndex}
                className={w.dayIndex === 5 ? 'text-danger-500 font-bold' : ''}
              >
                {w.label}
              </div>
            ))}
          </div>

          {/* Days Grid */}
          <div className="grid grid-cols-7 gap-1">
            {/* Blank padding days */}
            {Array.from({ length: paddingBefore }).map((_, idx) => (
              <div key={`pad-${idx}`} className="h-10" />
            ))}

            {/* Days of month */}
            {Array.from({ length: daysInMonth }).map((_, idx) => {
              const dayNum = idx + 1;
              const monthStr = String(viewMonth + 1).padStart(2, '0');
              const dayStr = String(dayNum).padStart(2, '0');
              const cellDateStr = `${viewYear}-${monthStr}-${dayStr}`;
              const isCellFriday = !allowFridays && isFriday(cellDateStr);
              const isSelected = value === cellDateStr;

              return (
                <button
                  key={cellDateStr}
                  type="button"
                  disabled={isCellFriday}
                  onClick={() => handleSelectDay(dayNum)}
                  title={isCellFriday ? 'عطلة أسبوعية رسمية' : cellDateStr}
                  className={`min-h-[44px] min-w-[44px] rounded-lg text-xs font-medium flex flex-col items-center justify-center transition-colors ${
                    isCellFriday
                      ? 'bg-danger-50/60 text-danger-300 cursor-not-allowed line-through'
                      : isSelected
                        ? 'bg-primary-600 text-white font-bold shadow-xs'
                        : 'hover:bg-primary-50 hover:text-primary-700 text-slate-700'
                  }`}
                >
                  <span>{dayNum}</span>
                  {isCellFriday && (
                    <span className="text-[9px] text-danger-400 no-underline leading-none">
                      عطلة
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Quick Shortcuts Footer */}
          <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
            <span className="text-danger-600 font-medium text-[11px]">
              * الجمعة عطلة بالمركز
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleTodayClick}
              className="text-xs py-1"
            >
              أقرب يوم عمل
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
