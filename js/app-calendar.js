import {
  toISODate,
  toArabicDate,
  toArabicDigits,
  getLocalDateStr
} from './utils.js';

// =========================================================================
// ASCPT Clinic PWA — Application Calendar & Month Picker Module
// Dedicated Manager for Custom Medical Calendar Picker, Date Quick Selections,
// Month / Year Grid Navigation, and Accessible Date Picker Lifecycle
// =========================================================================

export class AppCalendarManager {
  constructor(app) {
    this.app = app;

    // Calendar state
    this.calendarTargetInputId = null;
    this.calendarViewingYear = new Date().getFullYear();
    this.calendarViewingMonth = new Date().getMonth();
    this.calendarSelectedDate = null;

    // Month picker state
    this.monthPickerTargetInputId = null;
    this.monthPickerViewingYear = new Date().getFullYear();
    this.monthPickerSelectedMonth = new Date().getMonth();
    this.monthPickerSelectedYear = new Date().getFullYear();
  }

  openModal(modalId) {
    if (this.app?.openModal) return this.app.openModal(modalId);
  }

  closeModal(modalId) {
    if (this.app?.closeModal) return this.app.closeModal(modalId);
  }

  openCalendarPicker(targetInputId) {
    this.calendarTargetInputId = targetInputId;
    const input = document.getElementById(targetInputId);
    let initDate = new Date();

    if (input && (input.value || input.dataset?.isoDate)) {
      const raw = toISODate(input.dataset?.isoDate || input.value);
      const parts = raw.split('-');
      if (parts.length === 3) {
        initDate = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
      }
    }

    this.calendarViewingYear = initDate.getFullYear();
    this.calendarViewingMonth = initDate.getMonth();
    this.calendarSelectedDate = toISODate(input?.dataset?.isoDate || input?.value) || getLocalDateStr(initDate);

    this.renderCalendar();
    this.openModal('modal-custom-calendar');
  }

  calendarNavigate(direction) {
    this.calendarViewingMonth += direction;
    if (this.calendarViewingMonth < 0) {
      this.calendarViewingMonth = 11;
      this.calendarViewingYear--;
    } else if (this.calendarViewingMonth > 11) {
      this.calendarViewingMonth = 0;
      this.calendarViewingYear++;
    }
    this.renderCalendar();
  }

  calendarSelectDay(y, m, d) {
    const mm = String(m + 1).padStart(2, '0');
    const dd = String(d).padStart(2, '0');
    this.calendarSelectedDate = `${y}-${mm}-${dd}`;
    this.renderCalendar();
  }

  calendarSelectQuick(type) {
    const today = new Date();
    if (type === 'today') {
      this.calendarSelectedDate = getLocalDateStr(today);
    } else if (type === 'yesterday') {
      const yest = new Date();
      yest.setDate(yest.getDate() - 1);
      this.calendarSelectedDate = getLocalDateStr(yest);
    } else if (type === 'firstOfMonth') {
      const mm = String(this.calendarViewingMonth + 1).padStart(2, '0');
      this.calendarSelectedDate = `${this.calendarViewingYear}-${mm}-01`;
    }
    this.calendarConfirmSelection();
  }

  calendarConfirmSelection() {
    if (this.calendarTargetInputId && this.calendarSelectedDate) {
      const input = document.getElementById(this.calendarTargetInputId);
      if (input) {
        input.value = toArabicDate(this.calendarSelectedDate);
        input.dataset.isoDate = this.calendarSelectedDate;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    this.closeModal('modal-custom-calendar');
  }

  renderCalendar() {
    const monthNames = [
      'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
      'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'
    ];

    const y = this.calendarViewingYear;
    const m = this.calendarViewingMonth;

    // Header Title
    const monthYearEl = document.getElementById('cal-month-year');
    if (monthYearEl) {
      monthYearEl.textContent = `${monthNames[m]} ${toArabicDigits(y)}`;
    }

    // Selected Subtitle
    const subEl = document.getElementById('cal-selected-sub');
    if (subEl && this.calendarSelectedDate) {
      const [sy, sm, sd] = this.calendarSelectedDate.split('-').map(Number);
      const selObj = new Date(sy, sm - 1, sd);
      subEl.textContent = toArabicDigits(selObj.toLocaleDateString('ar-EG-u-nu-latn', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric'
      }));
    }

    const container = document.getElementById('cal-days-container');
    if (!container) return;

    const firstDay = new Date(y, m, 1);
    const lastDate = new Date(y, m + 1, 0).getDate();
    const prevMonthLastDate = new Date(y, m, 0).getDate();

    // السبت = 0, الأحد = 1, ... الجمعة = 6
    const startDayIndex = (firstDay.getDay() + 1) % 7;

    const todayStr = getLocalDateStr();
    let cellsHtml = '';

    // أيام الشهر السابق للحشو
    for (let i = startDayIndex - 1; i >= 0; i--) {
      const pDate = prevMonthLastDate - i;
      cellsHtml += `<div class="cal-day-cell other-month">${toArabicDigits(pDate)}</div>`;
    }

    // أيام الشهر الحالي
    for (let d = 1; d <= lastDate; d++) {
      const mm = String(m + 1).padStart(2, '0');
      const dd = String(d).padStart(2, '0');
      const dateStr = `${y}-${mm}-${dd}`;

      const isSelected = dateStr === this.calendarSelectedDate;
      const isToday = dateStr === todayStr;

      let cls = 'cal-day-cell';
      if (isSelected) cls += ' selected';
      if (isToday) cls += ' today';

      cellsHtml += `
        <button type="button" class="${cls}" data-cal-y="${y}" data-cal-m="${m}" data-cal-d="${d}">
          ${toArabicDigits(d)}
        </button>
      `;
    }

    // إكمال الشبكة حتى 35 أو 42 خلية
    const totalCells = startDayIndex + lastDate;
    const remaining = (7 - (totalCells % 7)) % 7;
    for (let n = 1; n <= remaining; n++) {
      cellsHtml += `<div class="cal-day-cell other-month">${toArabicDigits(n)}</div>`;
    }

    container.innerHTML = cellsHtml;
  }

  // ================= Custom Month Picker =================
  openMonthPicker(targetInputId) {
    this.monthPickerTargetInputId = targetInputId;
    const input = document.getElementById(targetInputId);
    let initDate = new Date();

    if (input && input.value) {
      const raw = toISODate(input.dataset?.isoDate || input.value);
      const parts = raw.split('-');
      if (parts.length >= 2) {
        initDate = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, 1);
      }
    }

    this.monthPickerViewingYear = initDate.getFullYear();
    this.monthPickerSelectedMonth = initDate.getMonth();
    this.monthPickerSelectedYear = initDate.getFullYear();

    this.renderMonthPicker();
    this.openModal('modal-custom-month-picker');
  }

  monthPickerNavigateYear(direction) {
    this.monthPickerViewingYear += direction;
    this.renderMonthPicker();
  }

  monthPickerSelectMonth(m) {
    this.monthPickerSelectedMonth = m;
    this.monthPickerSelectedYear = this.monthPickerViewingYear;
    this.renderMonthPicker();
  }

  monthPickerSelectQuick(type) {
    const now = new Date();
    if (type === 'current') {
      this.monthPickerSelectedYear = now.getFullYear();
      this.monthPickerSelectedMonth = now.getMonth();
    } else if (type === 'last') {
      now.setMonth(now.getMonth() - 1);
      this.monthPickerSelectedYear = now.getFullYear();
      this.monthPickerSelectedMonth = now.getMonth();
    }
    this.monthPickerViewingYear = this.monthPickerSelectedYear;
    this.monthPickerConfirm();
  }

  monthPickerConfirm() {
    if (this.monthPickerTargetInputId) {
      const mm = String(this.monthPickerSelectedMonth + 1).padStart(2, '0');
      const val = `${this.monthPickerSelectedYear}-${mm}`;
      const input = document.getElementById(this.monthPickerTargetInputId);
      if (input) {
        input.value = toArabicDate(val);
        input.dataset.isoDate = val;
        const span = input.querySelector('span');
        if (span) {
          const monthNames = [
            'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
            'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'
          ];
          span.textContent = `${monthNames[this.monthPickerSelectedMonth]} ${toArabicDigits(this.monthPickerSelectedYear)}`;
        }
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    this.closeModal('modal-custom-month-picker');
  }

  renderMonthPicker() {
    const monthNames = [
      'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
      'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'
    ];

    const yearEl = document.getElementById('month-picker-year');
    if (yearEl) yearEl.textContent = toArabicDigits(this.monthPickerViewingYear);

    const subEl = document.getElementById('month-picker-sub');
    if (subEl) {
      subEl.textContent = `${monthNames[this.monthPickerSelectedMonth]} ${toArabicDigits(this.monthPickerSelectedYear)}`;
    }

    const container = document.getElementById('month-picker-months-container');
    if (!container) return;

    const now = new Date();
    const curY = now.getFullYear();
    const curM = now.getMonth();

    container.innerHTML = monthNames.map((name, idx) => {
      const isSelected = (idx === this.monthPickerSelectedMonth && this.monthPickerViewingYear === this.monthPickerSelectedYear);
      const isCurrent = (idx === curM && this.monthPickerViewingYear === curY);

      let cls = 'cal-month-cell';
      if (isSelected) cls += ' selected';
      if (isCurrent) cls += ' current-month';

      const numStr = toArabicDigits(String(idx + 1).padStart(2, '0'));
      return `
        <button type="button" class="${cls}" data-month-index="${idx}">
          <div style="font-size: 0.95rem;">${name}</div>
          <div style="font-size: 0.72rem; opacity: 0.75;">(${numStr})</div>
        </button>
      `;
    }).join('');
  }


}
