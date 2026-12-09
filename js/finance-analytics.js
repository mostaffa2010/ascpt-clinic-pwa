import { db } from './db.js';
import { auth } from './auth.js';
import { CLINIC_CONFIG } from './clinic-config.js';
import {
  escapeHTML,
  getLocalDateStr,
  cleanDoctorName,
  formatDoctorName,
  toArabicDigits,
  toISODate,
  formatArabicNumber,
  formatCurrencyArabic,
  isDoctorExamining,
  isDoctorMatch
} from './utils.js';

// =========================================================================
// ASCPT Clinic PWA — Finance Analytics & Admin Dashboard Cockpit Module
// Dedicated Manager for 3-Card Admin Analytics, Income vs Expenses Chart,
// Day-of-Week Workload, Doctor Productivity and Income Period Modals
// =========================================================================

export class FinanceAnalyticsManager {
  constructor(financeManager) {
    this.financeManager = financeManager;
    this.app = financeManager?.app || window.app;

    // Analytics state
    this.adminIncomeSelectedMonths = [];
    this._tempAdminIncomeMonths = [];
    this.adminSessionsMonth = null;
    this.adminWorkloadMonth = null;
    this._adminAnalyticsListenersAttached = false;
    this._cachedDocList = null;
    this._cachedPatients = null;
  }

  invalidateCache() {
    this._cachedDocList = null;
    this._cachedPatients = null;
  }

  // ================= 4. ADMIN DASHBOARD ANALYTICS (Manager 3-Card Analytics) =================
  initAdminAnalyticsListeners() {
    if (this._adminAnalyticsListenersAttached) return;
    this._adminAnalyticsListenersAttached = true;

    // 1. Period button for Card 1 (Income vs Expenses)
    const badgeIncome = document.getElementById('badge-admin-income-period');
    if (badgeIncome) {
      badgeIncome.addEventListener('click', () => {
        this.openAdminIncomePeriodModal();
      });
    }

    // Modal Presets for Card 1
    const btnQuick6 = document.getElementById('admin-income-period-quick-6');
    const btnQuick3 = document.getElementById('admin-income-period-quick-3');
    const btnQuickCurrent = document.getElementById('admin-income-period-quick-current');

    if (btnQuick6) {
      btnQuick6.addEventListener('click', () => this.selectAdminIncomePreset(6));
    }
    if (btnQuick3) {
      btnQuick3.addEventListener('click', () => this.selectAdminIncomePreset(3));
    }
    if (btnQuickCurrent) {
      btnQuickCurrent.addEventListener('click', () => this.selectAdminIncomePreset(1));
    }

    // Confirm button for Card 1 modal
    const btnConfirmIncome = document.getElementById('btn-admin-income-period-confirm');
    if (btnConfirmIncome) {
      btnConfirmIncome.addEventListener('click', () => this.confirmAdminIncomePeriod());
    }

    // 2. Month button for Card 2 (Sessions by Day of Month)
    const badgeDay = document.getElementById('badge-admin-day-month');
    if (badgeDay) {
      badgeDay.addEventListener('click', () => {
        if (this.app?.openMonthPicker) {
          this.app.openMonthPicker('badge-admin-day-month');
        }
      });
      badgeDay.addEventListener('change', async (e) => {
        const iso = e.target.dataset.isoDate || toISODate(e.target.value);
        if (iso) {
          this.adminSessionsMonth = iso.substring(0, 7);
          const span = badgeDay.querySelector('span');
          if (span) span.textContent = this.formatMonthArabicLabel(this.adminSessionsMonth);
          await this.reloadAdminDaySessions();
        }
      });
    }

    // 3. Month button for Card 3 (Doctor Workload)
    const badgeDoc = document.getElementById('badge-admin-doc-month');
    if (badgeDoc) {
      badgeDoc.addEventListener('click', () => {
        if (this.app?.openMonthPicker) {
          this.app.openMonthPicker('badge-admin-doc-month');
        }
      });
      badgeDoc.addEventListener('change', async (e) => {
        const iso = e.target.dataset.isoDate || toISODate(e.target.value);
        if (iso) {
          this.adminWorkloadMonth = iso.substring(0, 7);
          const span = badgeDoc.querySelector('span');
          if (span) span.textContent = this.formatMonthArabicLabel(this.adminWorkloadMonth);
          await this.reloadAdminDoctorWorkload();
        }
      });
    }

    // Global listener to dismiss active bar tooltips on touch outside
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.chart-bar')) {
        document.querySelectorAll('.chart-bar.active-bar').forEach(b => b.classList.remove('active-bar'));
      }
    });
  }

  formatMonthArabicLabel(monthKey) {
    if (!monthKey || !monthKey.includes('-')) return '';
    const parts = monthKey.split('-').map(Number);
    const arabicMonthNames = [
      'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
      'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'
    ];
    const mIdx = parts[1] - 1;
    const mName = arabicMonthNames[mIdx] || '';
    const y = toArabicDigits(parts[0]);
    return `${mName} ${y}`;
  }

  openAdminIncomePeriodModal() {
    if (!this.adminIncomeSelectedMonths || this.adminIncomeSelectedMonths.length === 0) {
      this.adminIncomeSelectedMonths = this.getLastNMonths(6);
    }
    this._tempAdminIncomeMonths = [...this.adminIncomeSelectedMonths];
    this.renderAdminIncomeMonthsGrid();
    if (this.app?.openModal) {
      this.app.openModal('modal-admin-income-period');
    }
  }

  getLastNMonths(n = 6) {
    const list = [];
    const d = new Date();
    for (let i = n - 1; i >= 0; i--) {
      const mDate = new Date(d.getFullYear(), d.getMonth() - i, 1);
      const y = mDate.getFullYear();
      const m = String(mDate.getMonth() + 1).padStart(2, '0');
      list.push(`${y}-${m}`);
    }
    return list;
  }

  renderAdminIncomeMonthsGrid() {
    const container = document.getElementById('admin-income-months-grid');
    const countDisplay = document.getElementById('admin-income-period-selected-count');
    if (!container) return;

    const availableMonths = [];
    const d = new Date();
    for (let i = 0; i < 12; i++) {
      const mDate = new Date(d.getFullYear(), d.getMonth() - i, 1);
      const y = mDate.getFullYear();
      const m = String(mDate.getMonth() + 1).padStart(2, '0');
      const key = `${y}-${m}`;
      availableMonths.push({
        key,
        label: this.formatMonthArabicLabel(key)
      });
    }

    if (countDisplay) {
      countDisplay.textContent = `تم اختيار ${toArabicDigits(this._tempAdminIncomeMonths.length)} من 6`;
    }

    container.innerHTML = availableMonths.map(m => {
      const isSelected = this._tempAdminIncomeMonths.includes(m.key);
      return `
        <button type="button" class="month-select-pill ${isSelected ? 'selected' : ''}" data-key="${m.key}">
          ${m.label}
        </button>
      `;
    }).join('');

    container.querySelectorAll('.month-select-pill').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const key = e.currentTarget.dataset.key;
        if (!key) return;

        const idx = this._tempAdminIncomeMonths.indexOf(key);
        if (idx >= 0) {
          if (this._tempAdminIncomeMonths.length <= 1) {
            this.app?.showToast?.('يجب اختيار شهر واحد على الأقل للمقارنة', 'warning');
            return;
          }
          this._tempAdminIncomeMonths.splice(idx, 1);
        } else {
          if (this._tempAdminIncomeMonths.length >= 6) {
            this.app?.showToast?.('الحد الأقصى للمقارنة هو 6 شهور', 'warning');
            return;
          }
          this._tempAdminIncomeMonths.push(key);
        }
        this.renderAdminIncomeMonthsGrid();
      });
    });
  }

  selectAdminIncomePreset(n) {
    this._tempAdminIncomeMonths = this.getLastNMonths(n);
    this.renderAdminIncomeMonthsGrid();
  }

  async confirmAdminIncomePeriod() {
    if (!this._tempAdminIncomeMonths || this._tempAdminIncomeMonths.length === 0) {
      this.app?.showToast?.('يرجى اختيار شهر واحد على الأقل', 'warning');
      return;
    }

    this._tempAdminIncomeMonths.sort();
    this.adminIncomeSelectedMonths = [...this._tempAdminIncomeMonths];

    const badgeIncome = document.getElementById('badge-admin-income-period');
    if (badgeIncome) {
      const span = badgeIncome.querySelector('span');
      if (span) {
        if (this.adminIncomeSelectedMonths.length === 6) {
          span.textContent = 'آخر 6 شهور';
        } else if (this.adminIncomeSelectedMonths.length === 3) {
          span.textContent = 'آخر 3 شهور';
        } else if (this.adminIncomeSelectedMonths.length === 1) {
          span.textContent = this.formatMonthArabicLabel(this.adminIncomeSelectedMonths[0]);
        } else {
          span.textContent = `${toArabicDigits(this.adminIncomeSelectedMonths.length)} شهور مختارة`;
        }
      }
    }

    if (this.app?.closeModal) {
      this.app.closeModal('modal-admin-income-period');
    }

    await this.renderAdminIncomeExpenseChart(this.adminIncomeSelectedMonths);
  }

  async reloadAdminDaySessions() {
    const monthKey = this.adminSessionsMonth;
    const container = document.getElementById('container-admin-sessions-by-day');
    if (container) {
      container.innerHTML = `
        <div class="analytics-loading-placeholder">
          <i class="fa-solid fa-spinner fa-spin"></i>
          <span>جاري تحميل بيانات جلسات ${this.formatMonthArabicLabel(monthKey)}...</span>
        </div>
      `;
    }
    try {
      const rawMonthSessions = await db.getSessions(monthKey);
      this.renderAdminDayOfWeekChart(rawMonthSessions, monthKey);
    } catch (err) {
      console.warn('Error reloading admin day sessions:', err.message);
    }
  }

  async reloadAdminDoctorWorkload() {
    const monthKey = this.adminWorkloadMonth;
    const container = document.getElementById('container-admin-doctor-workload');
    if (container) {
      container.innerHTML = `
        <div class="analytics-loading-placeholder">
          <i class="fa-solid fa-spinner fa-spin"></i>
          <span>جاري تحميل نشاط الأطباء لشهر ${this.formatMonthArabicLabel(monthKey)}...</span>
        </div>
      `;
    }
    try {
      const [rawMonthSessions, docList, allPatients] = await Promise.all([
        db.getSessions(monthKey),
        (typeof db.getDoctorsList === 'function') ? await db.getDoctorsList(true) : (this._cachedDocList || []),
        (typeof db.getPatients === 'function') ? db.getPatients() : (this._cachedPatients || [])
      ]);
      this._cachedDocList = docList;
      const monthSessions = (rawMonthSessions || []).filter(s =>
        s.status !== 'cancelled' && !s.isHomeVisit && s.visitType !== 'home'
      );
      await this.renderAdminDoctorWorkload(monthSessions, docList, allPatients, monthKey);
    } catch (err) {
      console.warn('Error reloading admin doctor workload:', err.message);
    }
  }

  async loadAdminDashboardAnalytics(forceRefresh = false) {
    const user = auth.getCurrentUser();
    if (!user || user.role !== 'admin') return;

    const cockpitContainer = document.getElementById('dashboard-admin-analytics');
    if (!cockpitContainer) return;

    this.initAdminAnalyticsListeners();

    try {
      const now = new Date();
      const currentMonthKey = getLocalDateStr(now).substring(0, 7);

      if (!this.adminSessionsMonth) this.adminSessionsMonth = currentMonthKey;
      if (!this.adminWorkloadMonth) this.adminWorkloadMonth = currentMonthKey;
      if (!this.adminIncomeSelectedMonths || this.adminIncomeSelectedMonths.length === 0) {
        this.adminIncomeSelectedMonths = this.getLastNMonths(6);
      }

      const badgeDoc = document.getElementById('badge-admin-doc-month');
      const badgeDay = document.getElementById('badge-admin-day-month');
      if (badgeDoc) {
        const span = badgeDoc.querySelector('span') || badgeDoc;
        span.textContent = this.formatMonthArabicLabel(this.adminWorkloadMonth);
      }
      if (badgeDay) {
        const span = badgeDay.querySelector('span') || badgeDay;
        span.textContent = this.formatMonthArabicLabel(this.adminSessionsMonth);
      }

      const [rawMonthSessions, docList, allPatients] = await Promise.all([
        db.getSessions(this.adminSessionsMonth, forceRefresh),
        (typeof db.getDoctorsList === 'function') ? db.getDoctorsList(false) : [],
        (typeof db.getPatients === 'function') ? db.getPatients() : []
      ]);

      this._cachedDocList = docList;
      this._cachedPatients = allPatients;

      this.renderAdminDayOfWeekChart(rawMonthSessions, this.adminSessionsMonth);

      let workloadSessions = rawMonthSessions;
      if (this.adminWorkloadMonth !== this.adminSessionsMonth) {
        workloadSessions = await db.getSessions(this.adminWorkloadMonth, forceRefresh);
      }
      const filteredWorkloadSessions = (workloadSessions || []).filter(s =>
        s.status !== 'cancelled' && !s.isHomeVisit && s.visitType !== 'home'
      );

      await this.renderAdminDoctorWorkload(filteredWorkloadSessions, docList, allPatients, this.adminWorkloadMonth);
      await this.renderAdminIncomeExpenseChart(this.adminIncomeSelectedMonths);
    } catch (err) {
      console.warn('Error loading admin dashboard analytics:', err.message);
    }
  }

  calculateMonthDoctorsSalaries(monthSessions, docList, patientMap, directorName) {
    if (!Array.isArray(monthSessions) || monthSessions.length === 0) return 0;

    // Deduplicate doctors by canonical UID or cleaned name and never count a session twice
    const countedSessionKeys = new Set();
    let totalSalaries = 0;

    monthSessions.forEach((s, idx) => {
      if (!s) return;
      const doc = (s.doctor || '').trim();
      if (!doc || doc === 'طبيب المركز' || doc === 'الكل') return;

      const sessKey = s.id || `idx_${idx}`;
      if (countedSessionKeys.has(sessKey)) return;
      countedSessionKeys.add(sessKey);

      const docObj = (docList || []).find(d => isDoctorMatch(d, s.doctorUid, doc));
      const isExaminingDoc = isDoctorExamining(doc, docObj);

      if (s.entryType === 'examination') {
        if (isExaminingDoc) {
          const examRate = (docObj && typeof docObj.examinationRate === 'number')
            ? docObj.examinationRate
            : (docObj?.rates && typeof docObj.rates.examinationRate === 'number' ? docObj.rates.examinationRate : 0);
          totalSalaries += examRate;
        }
        return;
      }
      const patient = patientMap.get(s.patientId) || patientMap.get((s.patientName || '').trim());
      totalSalaries += db.calculateDoctorSessionDues(docObj, s, patient);
    });

    return totalSalaries;
  }

  renderAdminDayOfWeekChart(monthSessions, monthKey) {
    const container = document.getElementById('container-admin-sessions-by-day');
    if (!container) return;

    let targetYear, targetMonth;
    if (monthKey && monthKey.includes('-')) {
      const parts = monthKey.split('-').map(Number);
      targetYear = parts[0];
      targetMonth = parts[1];
    } else {
      const now = new Date();
      targetYear = now.getFullYear();
      targetMonth = now.getMonth() + 1;
    }

    const daysInMonth = new Date(targetYear, targetMonth, 0).getDate();
    const dayNamesAr = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

    const now = new Date();
    const todayStr = getLocalDateStr(now);

    // Filter actual physical therapy sessions (exclude cancelled, home visits, and examinations performed by examining consultants)
    const validSessions = (monthSessions || []).filter(s =>
      s.status !== 'cancelled' &&
      !s.isHomeVisit &&
      s.visitType !== 'home' &&
      (s.entryType !== 'examination' || (s.doctor && !isDoctorExamining(s.doctor)))
    );

    let totalMonthSessions = 0;
    let peakCount = 0;
    let peakDayItem = null;
    const daysData = [];

    for (let dayNum = 1; dayNum <= daysInMonth; dayNum++) {
      const dayDateStr = `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
      const dObj = new Date(targetYear, targetMonth - 1, dayNum);
      const dayOfWeekIdx = dObj.getDay();
      const dayName = dayNamesAr[dayOfWeekIdx];

      const daySessions = validSessions.filter(s => {
        const sDate = (s.date || s.sessionDate || '').substring(0, 10);
        return sDate === dayDateStr;
      });

      const count = daySessions.reduce((acc, s) => acc + (s.bodyPartsCount || (Array.isArray(s.bodyParts) && s.bodyParts.length) || 1), 0);
      totalMonthSessions += count;

      if (count > peakCount) {
        peakCount = count;
        peakDayItem = { dayNum, dayName, count, dateStr: dayDateStr, subdate: `${dayNum}/${targetMonth}` };
      }

      daysData.push({
        dayNum,
        dayName,
        dateStr: dayDateStr,
        arabicSubdate: `${toArabicDigits(dayNum)}/${toArabicDigits(targetMonth)}`,
        count,
        isToday: dayDateStr === todayStr
      });
    }

    const maxVal = Math.max(peakCount, 10);

    const colsHtml = daysData.map(d => {
      const pct = Math.max(Math.round((d.count / maxVal) * 100), d.count > 0 ? 8 : 0);
      const isPeak = d.count === peakCount && peakCount > 0;
      const countDisplay = d.count > 0 ? toArabicDigits(d.count) : '•';
      const tooltip = `${d.dayName} ${d.arabicSubdate}: ${toArabicDigits(d.count)} جلسة فعلية`;

      return `
        <div class="chart-day-col ${d.isToday ? 'is-today' : ''} ${isPeak ? 'is-peak' : ''}" data-date="${d.dateStr}" title="${escapeHTML(tooltip)}">
          <span class="chart-day-val">${countDisplay}</span>
          <div class="chart-day-bar-wrapper">
            <div class="chart-day-bar ${isPeak ? 'peak-bar' : ''}" style="height: ${pct}%;"></div>
          </div>
          <span class="chart-day-name">${d.dayName}</span>
          <span class="chart-day-subdate">${d.arabicSubdate}</span>
        </div>
      `;
    }).join('');

    const peakText = (peakDayItem && peakDayItem.count > 0)
      ? `<span><i class="fa-solid fa-crown" style="color: #f59e0b; margin-left: 4px;"></i>الأكثر نشاطاً: <strong>يوم ${peakDayItem.dayName} ${toArabicDigits(peakDayItem.subdate)} (${toArabicDigits(peakDayItem.count)} جلسة)</strong></span>`
      : '';

    container.innerHTML = `
      <div class="days-chart-scroll-wrapper" id="admin-days-scroll-wrapper">
        <div class="days-chart-grid-monthly days-chart-grid">
          ${colsHtml}
        </div>
      </div>
      <div class="days-summary-footer">
        <span>إجمالي جلسات الشهر: <strong>${toArabicDigits(totalMonthSessions)}</strong></span>
        ${peakText}
      </div>
    `;

    // Do not auto-scroll the page while the admin dashboard analytics finish loading.
  }

  async renderAdminIncomeExpenseChart(selectedMonthsParam) {
    const container = document.getElementById('container-admin-income-vs-expenses');
    if (!container) return;

    let monthsToLoad = [];
    if (Array.isArray(selectedMonthsParam) && selectedMonthsParam.length > 0) {
      monthsToLoad = selectedMonthsParam;
    } else if (typeof selectedMonthsParam === 'string' && selectedMonthsParam.includes('-')) {
      monthsToLoad = [selectedMonthsParam];
    } else {
      monthsToLoad = this.getLastNMonths(6);
    }

    const arabicMonthNames = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
    const monthsData = monthsToLoad.map(key => {
      const parts = key.split('-').map(Number);
      const mIdx = parts[1] - 1;
      const label = arabicMonthNames[mIdx] || key;
      return { key, label, income: 0, expense: 0 };
    });

    const directorName = CLINIC_CONFIG?.director?.name || 'د. حسني أحمد الجويلي';
    let docList = [];
    let patients = [];
    try {
      [docList, patients] = await Promise.all([
        db.getDoctorsList ? db.getDoctorsList(false) : (db.getUsers ? db.getUsers() : []),
        db.getPatients ? db.getPatients() : []
      ]);
    } catch (_) {}

    const patientMap = new Map();
    (patients || []).forEach(p => {
      if (p.id) patientMap.set(p.id, p);
      if (p.name) patientMap.set(p.name.trim(), p);
    });

    await Promise.all(monthsData.map(async (m) => {
      try {
        const [sess, exp, setts] = await Promise.all([
          db.getSessions(m.key),
          db.getExpenses(m.key),
          db.getInsuranceSettlements(null, m.key)
        ]);
        const validSessions = (sess || []).filter(s => s.status !== 'cancelled' && !s.isHomeVisit && s.visitType !== 'home');
        const sessIncome = validSessions.reduce((acc, curr) => acc + (parseFloat(curr.amountPaid) || 0), 0);
        const setNet = (setts || []).reduce((acc, s) => acc + (parseFloat(s.netAmount) || 0), 0);
        m.income = sessIncome + setNet;

        const clinicExpenses = (exp || []).reduce((acc, curr) => acc + (parseFloat(curr.amount) || 0), 0);
        const totalDoctorSalaries = this.calculateMonthDoctorsSalaries(validSessions, docList, patientMap, directorName);
        m.expense = clinicExpenses + totalDoctorSalaries;
      } catch (e) {
        console.warn('Error loading month analytics:', m.key, e.message);
      }
    }));

    const maxVal = Math.max(...monthsData.map(m => Math.max(m.income, m.expense)), 100);
    let totalPeriodIncome = 0;
    let totalPeriodExpense = 0;
    monthsData.forEach(m => {
      totalPeriodIncome += m.income;
      totalPeriodExpense += m.expense;
    });
    const totalPeriodNet = totalPeriodIncome - totalPeriodExpense;

    const colsHtml = monthsData.map(m => {
      const incPct = Math.max(Math.round((m.income / maxVal) * 100), m.income > 0 ? 6 : 0);
      const expPct = Math.max(Math.round((m.expense / maxVal) * 100), m.expense > 0 ? 6 : 0);
      const formattedIncome = formatArabicNumber(m.income);
      const formattedExpense = formatArabicNumber(m.expense);

      return `
        <div class="chart-month-col">
          <div class="chart-bars-pair">
            <div class="chart-bar bar-income" style="height: ${incPct}%;" data-type="income" data-val="${m.income}">
              <div class="chart-bar-badge income-badge">
                <span>إيراد ${m.label}</span>
                <strong>${formattedIncome} ج.م</strong>
              </div>
            </div>
            <div class="chart-bar bar-expense" style="height: ${expPct}%;" data-type="expense" data-val="${m.expense}">
              <div class="chart-bar-badge expense-badge">
                <span>مصروفات ${m.label}</span>
                <strong>${formattedExpense} ج.م</strong>
              </div>
            </div>
          </div>
          <span class="chart-month-label">${m.label}</span>
        </div>
      `;
    }).join('');

    const netColor = totalPeriodNet >= 0 ? 'var(--success)' : 'var(--danger)';
    const netIcon = totalPeriodNet >= 0 ? 'fa-arrow-trend-up' : 'fa-arrow-trend-down';
    const periodLabelText = monthsData.length === 1
      ? `صافي شهر ${monthsData[0].label}:`
      : `صافي فترة (${toArabicDigits(monthsData.length)} شهور):`;

    container.innerHTML = `
      <div class="income-expense-chart">
        ${colsHtml}
      </div>
      <div class="chart-summary-footer">
        <span>${periodLabelText}</span>
        <span class="chart-summary-net" style="color: ${netColor};">
          <i class="fa-solid ${netIcon}"></i>
          <strong>${formatCurrencyArabic(totalPeriodNet)}</strong>
        </span>
      </div>
    `;

    container.querySelectorAll('.chart-bar').forEach(bar => {
      bar.addEventListener('click', (e) => {
        e.stopPropagation();
        const wasActive = bar.classList.contains('active-bar');
        container.querySelectorAll('.chart-bar.active-bar').forEach(b => b.classList.remove('active-bar'));
        if (!wasActive) {
          bar.classList.add('active-bar');
        }
      });
    });
  }

  async renderAdminDoctorWorkload(monthSessions, docList, allPatients, monthKey) {
    const container = document.getElementById('container-admin-doctor-workload');
    if (!container) return;

    const patientMap = new Map();
    (allPatients || []).forEach(p => {
      if (p.id) patientMap.set(p.id, p);
      if (p.name) patientMap.set(p.name.trim(), p);
    });

    let activeDoctors = Array.from(new Set((docList || []).map(d => (d.name || '').trim()))).filter(Boolean);
    if (activeDoctors.length === 0) {
      const rawDocs = await db.getDoctors();
      rawDocs.forEach(d => { if (d && !activeDoctors.includes(d.trim())) activeDoctors.push(d.trim()); });
    }

    const totalClinicSessions = (monthSessions || []).filter(s =>
      s.entryType !== 'examination' || (s.doctor && !isDoctorExamining(s.doctor))
    ).reduce((acc, s) => acc + (s.bodyPartsCount || (Array.isArray(s.bodyParts) && s.bodyParts.length) || 1), 0);

    const doctorWorkload = activeDoctors.map(docName => {
      const docObj = (docList || []).find(d => isDoctorMatch(d, null, docName));
      const isExaminingDoc = isDoctorExamining(docName, docObj);
      const docSessions = (monthSessions || []).filter(s => isDoctorMatch(s, docObj?.uid, docName));

      const sessionsCount = docSessions.filter(s => {
        if (s.entryType === 'examination') return !isExaminingDoc;
        return true;
      }).reduce((acc, s) => acc + (s.bodyPartsCount || (Array.isArray(s.bodyParts) && s.bodyParts.length) || 1), 0);

      const examsCount = isExaminingDoc
        ? docSessions.filter(s => s.entryType === 'examination').length
        : 0;

      let totalSalary = 0;
      docSessions.forEach(s => {
        if (s.entryType === 'examination') {
          if (isExaminingDoc) {
            const examRate = (docObj && typeof docObj.examinationRate === 'number')
              ? docObj.examinationRate
              : (docObj?.rates && typeof docObj.rates.examinationRate === 'number' ? docObj.rates.examinationRate : 0);
            totalSalary += examRate;
          }
          return;
        }
        const patient = patientMap.get(s.patientId) || patientMap.get((s.patientName || '').trim());
        totalSalary += db.calculateDoctorSessionDues(docObj, s, patient);
      });

      const pct = totalClinicSessions > 0 ? Math.round((sessionsCount / totalClinicSessions) * 100) : 0;

      return {
        docName,
        sessionsCount,
        examsCount,
        totalSalary,
        pct
      };
    });

    doctorWorkload.sort((a, b) => b.sessionsCount - a.sessionsCount);

    if (doctorWorkload.length === 0 || totalClinicSessions === 0) {
      const monthLabel = monthKey ? this.formatMonthArabicLabel(monthKey) : 'هذا الشهر';
      container.innerHTML = `
        <div class="analytics-empty-state">
          <i class="fa-solid fa-user-doctor"></i>
          <span>لا توجد جلسات مسجلة للأطباء في شهر ${monthLabel} حتى الآن.</span>
        </div>
      `;
      return;
    }

    const listHtml = doctorWorkload.map(d => {
      const safeDoc = escapeHTML(formatDoctorName(d.docName));
      const safeDues = formatCurrencyArabic(d.totalSalary);
      const safeSessions = toArabicDigits(d.sessionsCount);
      const safePct = toArabicDigits(d.pct);
      const barWidth = Math.max(d.pct, d.sessionsCount > 0 ? 3 : 0);
      return `
        <div class="doctor-workload-item">
          <div class="doc-workload-top">
            <span class="doc-workload-name">
              <i class="fa-solid fa-user-doctor"></i>
              <span>${safeDoc}</span>
            </span>
            <span class="doc-workload-dues">${safeDues}</span>
          </div>
          <div class="doc-workload-progress-bar">
            <div class="doc-workload-progress-fill" style="width: ${barWidth}%;"></div>
          </div>
          <div class="doc-workload-bottom">
            <span>${safeSessions} جلسات</span>
            <span>${safePct}٪ من إجمالي جلسات المركز</span>
          </div>
        </div>
      `;
    }).join('');

    container.innerHTML = `<div class="doctor-workload-list">${listHtml}</div>`;
  }

}
