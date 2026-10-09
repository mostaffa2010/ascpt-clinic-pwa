import { escapeHTML, getLocalDateStr, cleanDoctorName, formatDoctorName, initStackDeck, isDoctorOnDuty, toArabicDigits, toEnglishDigits, toArabicDate, toISODate, formatArabicNumber, formatCurrencyArabic, isDoctorExamining, sortDoctorNamesByRank } from './utils.js';
import { CLINIC_CONFIG } from './clinic-config.js';

export { isDoctorExamining };
// ========================================================
// ASCPT - Daily & Monthly Financial & Statistical Reports
// ========================================================

import { db } from './db.js';
import { auth } from './auth.js';
import { RolesManager } from './roles.js';

export class FinanceManager {
  invalidateCache() {
    this._cachedDocList = null;
    this._cachedPatients = null;
  }

  constructor(app) {
    this.app = app;
    this.reportMode = 'daily'; // 'daily' | 'monthly'
    this.currentDate = getLocalDateStr();
    this.currentMonth = this.currentDate.substring(0, 7); // YYYY-MM
    this.selectedDoctor = 'all';
  }

  async init() {
    this.bindEvents();
    
    const datePicker = document.getElementById('finance-date-picker');
    if (datePicker) { datePicker.value = toArabicDate(this.currentDate); datePicker.dataset.isoDate = this.currentDate; }

    const monthPicker = document.getElementById('finance-month-picker');
    if (monthPicker) { monthPicker.value = toArabicDate(this.currentMonth); monthPicker.dataset.isoDate = this.currentMonth; }

    this.populateExpenseCategoriesDropdown();

    // Subscribe to Real-Time Expenses Delta Sync across all devices & roles
    if (typeof db.subscribeToExpensesSync === 'function') {
      if (typeof this.unsubscribeExpensesSync === 'function') {
        try { this.unsubscribeExpensesSync(); } catch (_) {}
      }
      this.unsubscribeExpensesSync = db.subscribeToExpensesSync((change) => {
        this.handleExpensesSyncChange(change);
      });
    }

    // Subscribe to Real-Time Sessions Delta Sync across all devices & roles
    if (typeof db.subscribeToSessionsSync === 'function') {
      if (typeof this.unsubscribeSessionsSync === 'function') {
        try { this.unsubscribeSessionsSync(); } catch (_) {}
      }
      this.unsubscribeSessionsSync = db.subscribeToSessionsSync((change) => {
        this.handleSessionsSyncChange(change);
      });
    }
  }

  handleSessionsSyncChange(change) {
    if (!change) return;
    const { action, session, sessionId, date, month } = change;
    const todayStr = getLocalDateStr();
    const currentView = this.app?.currentView || 'dashboard';

    // 1. Always update Dashboard "جلسات اليوم", "إيراد اليوم", "حالات التأمين" cards if today is affected
    if (!date || date === todayStr || action === 'deleted' || action === 'batch_saved' || action === 'batch_deleted') {
      this.updateTodaySessionsStats();
    }

    // 2. If Finance view is active, reactively re-render active report in 0 cloud reads
    if (currentView === 'finance') {
      if (this.reportMode === 'daily') {
        if (!date || date === this.currentDate || action === 'deleted') {
          this.loadDailyReport();
        }
      } else if (this.reportMode === 'monthly') {
        if (!month || month === this.currentMonth || (date && date.startsWith(this.currentMonth)) || action === 'deleted') {
          this.loadMonthlyReport();
        }
      }
    }

    // 3. If Admin Analytics Cockpit is loaded, refresh if month affected
    const user = auth.getCurrentUser();
    if (user?.role === 'admin' && typeof this.loadAdminDashboardAnalytics === 'function') {
      if (!month || month === this.currentMonth || (this.adminIncomeSelectedMonths && this.adminIncomeSelectedMonths.includes(month)) || action === 'deleted') {
        this.loadAdminDashboardAnalytics(true);
      }
    }
  }

  async updateTodaySessionsStats() {
    const dashPatients = document.getElementById('stat-patients-today');
    const dashCash = document.getElementById('stat-cash-today');
    const dashInsurance = document.getElementById('stat-insurance-count');
    if (!dashPatients && !dashCash && !dashInsurance) return;
    try {
      const todayStr = getLocalDateStr();
      const allSessions = await db.getSessions(todayStr);
      if (dashPatients) dashPatients.textContent = toArabicDigits((allSessions || []).length);
      if (dashCash) {
        const cashSessions = (allSessions || []).filter(s => s.payType === 'cash' || !s.payType);
        const totalCash = cashSessions.reduce((sum, s) => sum + (parseFloat(s.amountPaid) || 0), 0);
        dashCash.textContent = formatCurrencyArabic(totalCash);
      }
      if (dashInsurance) {
        const insCount = (allSessions || []).filter(s => s.payType === 'insurance').length;
        dashInsurance.textContent = `${toArabicDigits(insCount)} حالات`;
      }
    } catch (_) {}
  }

  handleExpensesSyncChange(change) {
    if (!change) return;
    const { action, expense, id, date, month } = change;
    const todayStr = getLocalDateStr();
    const currentView = this.app?.currentView || 'dashboard';

    // 1. Always update Dashboard "مصروفات اليوم" card if today is affected
    if (date === todayStr || (!date && !month)) {
      this.updateTodayExpensesStat();
    }

    // 2. If Finance view is active, reactively re-render active report in 0 cloud reads
    if (currentView === 'finance') {
      if (this.reportMode === 'daily') {
        if (!date || date === this.currentDate) {
          this.loadDailyReport();
        }
      } else if (this.reportMode === 'monthly') {
        if (!month || month === this.currentMonth || (date && date.startsWith(this.currentMonth))) {
          this.loadMonthlyReport();
        }
      }
    }

    // 3. If Admin Analytics Cockpit is loaded, refresh Card 1 if month affected
    const user = auth.getCurrentUser();
    if (user?.role === 'admin' && typeof this.loadAdminDashboardAnalytics === 'function') {
      if (!month || month === this.currentMonth || (this.adminIncomeSelectedMonths && this.adminIncomeSelectedMonths.includes(month))) {
        this.loadAdminDashboardAnalytics(true);
      }
    }
  }

  async updateTodayExpensesStat() {
    const dashExpenses = document.getElementById('stat-expenses-today');
    if (!dashExpenses) return;
    try {
      const todayStr = getLocalDateStr();
      const todayExpenses = await db.getExpenses(todayStr);
      const total = (todayExpenses || []).reduce((acc, curr) => acc + (parseFloat(curr.amount) || 0), 0);
      dashExpenses.textContent = formatCurrencyArabic(total);
    } catch (_) {}
  }

  bindEvents() {
    // Daily Date Picker
    const datePicker = document.getElementById('finance-date-picker');
    if (datePicker) {
      datePicker.addEventListener('change', (e) => {
        this.currentDate = toISODate(e.target.value);
        this.syncQuickDateButtons(this.currentDate);
        this.loadDailyReport();
      });
    }

    // Monthly Month Picker
    const monthPicker = document.getElementById('finance-month-picker');
    if (monthPicker) {
      monthPicker.addEventListener('click', () => {
        if (this.app?.openMonthPicker) {
          this.app.openMonthPicker('finance-month-picker');
        }
      });
      monthPicker.addEventListener('change', (e) => {
        this.currentMonth = toISODate(e.target.value);
        this.loadMonthlyReport();
      });
    }

    // Doctor Filter for Daily
    const doctorFilter = document.getElementById('finance-doctor-filter');
    if (doctorFilter) {
      doctorFilter.addEventListener('change', (e) => {
        this.selectedDoctor = e.target.value;
        this.loadDailyReport();
      });
    }

    // Expense Form
    const formExpense = document.getElementById('form-expense');
    if (formExpense) {
      formExpense.addEventListener('submit', (e) => this.handleAddExpense(e));
    }

    // Mode Buttons
    document.getElementById('btn-mode-daily')?.addEventListener('click', () => this.setReportMode('daily'));
    document.getElementById('btn-mode-monthly')?.addEventListener('click', () => this.setReportMode('monthly'));
    document.getElementById('btn-mode-claims')?.addEventListener('click', () => this.setReportMode('claims'));

    // Quick Date Buttons
    document.getElementById('btn-quick-fin-today')?.addEventListener('click', () => this.setDateQuick('today'));
    document.getElementById('btn-quick-fin-yesterday')?.addEventListener('click', () => this.setDateQuick('yesterday'));

    // Add Expense Button
    document.getElementById('btn-add-expense')?.addEventListener('click', () => this.app.openAddExpenseModal());
    document.getElementById('btn-confirm-cash-handoff')?.addEventListener('click', () => this.handleConfirmCashHandoff());

    // Insurance Claim Settlements Triggers & Forms
    document.getElementById('btn-add-settlement')?.addEventListener('click', () => this.openSettleClaimModal());
    document.getElementById('btn-settle-claim-action')?.addEventListener('click', () => this.openSettleClaimModalFromClaims());

    ['settle-gross-amount', 'settle-deductions'].forEach(id => {
      document.getElementById(id)?.addEventListener('input', () => this.updateNetSettlementDisplay());
    });

    document.getElementById('form-settle-claim')?.addEventListener('submit', (e) => {
      e.preventDefault();
      this.handleSubmitSettlement(e);
    });

    document.getElementById('monthly-settlements-tbody')?.addEventListener('click', (e) => {
      const delBtn = e.target.closest('.btn-delete-settlement');
      if (delBtn) {
        const sid = delBtn.getAttribute('data-settlement-id');
        if (sid) this.handleDeleteSettlement(sid);
      }
    });

    // Expense Categories Management
    document.getElementById('btn-manage-expense-categories')?.addEventListener('click', () => {
      this.openManageExpenseCategoriesModal();
    });

    document.getElementById('form-add-expense-category')?.addEventListener('submit', (e) => {
      e.preventDefault();
      this.handleAddExpenseCategory();
    });

    document.getElementById('manage-expense-categories-list')?.addEventListener('click', (e) => {
      const delBtn = e.target.closest('.btn-delete-exp-cat');
      if (delBtn) {
        const catName = delBtn.getAttribute('data-cat-name');
        if (catName) this.handleDeleteExpenseCategory(catName);
      }
    });

    // Export & Print Buttons are handled exclusively in export.js to prevent duplicate events

// Daily sessions table removed from finance report (already present in Sessions view)

    // Event Delegation: Daily Expenses Table
    const dailySetMob = document.getElementById('daily-settlements-mobile-cards');
    if (dailySetMob) {
      dailySetMob.addEventListener('click', async (e) => {
        const btn = e.target.closest('.btn-delete-settlement');
        if (btn) {
          const sid = btn.getAttribute('data-settlement-id');
          await this.deleteSettlement(sid);
        }
      });
    }

    const mSetMob = document.getElementById('monthly-settlements-mobile-cards');
    if (mSetMob) {
      mSetMob.addEventListener('click', async (e) => {
        const btn = e.target.closest('.btn-delete-settlement');
        if (btn) {
          const sid = btn.getAttribute('data-settlement-id');
          await this.deleteSettlement(sid);
        }
      });
    }

    const expensesTbody = document.getElementById('finance-expenses-tbody');
    if (expensesTbody) {
      expensesTbody.addEventListener('click', (e) => {
        const delBtn = e.target.closest('.btn-delete-expense');
        if (delBtn) {
          const eid = delBtn.getAttribute('data-expense-id');
          if (eid) this.deleteExpense(eid);
        }
      });
    }

    // Event Delegation: Mobile Containers
// Mobile daily sessions cards removed from finance report

    const expensesMob = document.getElementById('finance-expenses-mobile-cards');
    if (expensesMob) {
      expensesMob.addEventListener('click', (e) => {
        const delBtn = e.target.closest('.btn-delete-expense');
        if (delBtn) {
          const eid = delBtn.getAttribute('data-expense-id');
          if (eid) this.deleteExpense(eid);
        }
      });
    }

    // Event Delegation: Monthly Expenses Table (Desktop)
    const mExpTbody = document.getElementById('monthly-expenses-tbody');
    if (mExpTbody) {
      mExpTbody.addEventListener('click', (e) => {
        const delBtn = e.target.closest('.btn-delete-expense');
        if (delBtn) {
          const eid = delBtn.getAttribute('data-expense-id');
          if (eid) this.deleteExpense(eid);
        }
      });
    }

    // Event Delegation: Monthly Expenses Cards (Mobile)
    const mExpMob = document.getElementById('monthly-expenses-mobile-cards');
    if (mExpMob) {
      mExpMob.addEventListener('click', (e) => {
        const delBtn = e.target.closest('.btn-delete-expense');
        if (delBtn) {
          const eid = delBtn.getAttribute('data-expense-id');
          if (eid) this.deleteExpense(eid);
        }
      });
    }
  }

  setDateQuick(type) {
    if (type === 'today') {
      this.currentDate = getLocalDateStr();
    } else if (type === 'yesterday') {
      const d = new Date();
      d.setDate(d.getDate() - 1);
      this.currentDate = getLocalDateStr(d);
    }
    const datePicker = document.getElementById('finance-date-picker');
    if (datePicker) { datePicker.value = toArabicDate(this.currentDate); datePicker.dataset.isoDate = this.currentDate; }

    this.syncQuickDateButtons(this.currentDate);
    this.loadDailyReport();
  }

  syncQuickDateButtons(dateStr) {
    const btnToday = document.getElementById('btn-quick-fin-today');
    const btnYest = document.getElementById('btn-quick-fin-yesterday');
    const today = getLocalDateStr();
    const d = new Date();
    d.setDate(d.getDate() - 1);
    const yesterday = getLocalDateStr(d);

    if (btnToday) {
      if (dateStr === today) {
        btnToday.classList.add('active');
      } else {
        btnToday.classList.remove('active');
      }
    }
    if (btnYest) {
      if (dateStr === yesterday) {
        btnYest.classList.add('active');
      } else {
        btnYest.classList.remove('active');
      }
    }
  }

  openAddExpenseModal() {
    this.app.openAddExpenseModal();
  }

  populateExpenseCategoriesDropdown() {
    const select = document.getElementById('exp-category-select');
    if (!select) return;

    const categories = db.getClinicalOptions('expense_categories') || [];
    const prevVal = select.value;

    select.innerHTML = categories.map(cat => 
      `<option value="${escapeHTML(cat)}" ${cat === prevVal ? 'selected' : ''}>${escapeHTML(cat)}</option>`
    ).join('');

    if (this.app?.updateCustomSelectDisplay) {
      this.app.updateCustomSelectDisplay('exp-category-select');
    }
  }

  openManageExpenseCategoriesModal() {
    this.renderManageCategoriesList();
    this.app.openModal('modal-manage-expense-categories');
    const input = document.getElementById('input-new-expense-category');
    if (input) {
      input.value = '';
      setTimeout(() => input.focus(), 250);
    }
  }

  renderManageCategoriesList() {
    const container = document.getElementById('manage-expense-categories-list');
    if (!container) return;

    const categories = db.getClinicalOptions('expense_categories') || [];
    if (categories.length === 0) {
      container.innerHTML = `<div class="manage-categories-empty-hint">لا توجد بنود مصروفات حالياً. أضف بنداً جديداً بالأعلى.</div>`;
      return;
    }

    container.innerHTML = categories.map(cat => `
      <div class="custom-picker-row manage-category-item-row">
        <div class="manage-category-name-group">
          <i class="fa-solid fa-tag text-primary"></i>
          <span>${escapeHTML(cat)}</span>
        </div>
        <button type="button" class="btn btn-outline btn-sm btn-delete-exp-cat" data-cat-name="${escapeHTML(cat)}" title="حذف هذا البند من القائمة">
          <i class="fa-solid fa-trash-can"></i>
        </button>
      </div>
    `).join('');
  }

  async handleAddExpenseCategory() {
    const input = document.getElementById('input-new-expense-category');
    const newName = input?.value.trim();
    if (!newName) return;

    try {
      await db.addClinicalOption('expense_categories', newName);
      input.value = '';
      this.renderManageCategoriesList();
      this.populateExpenseCategoriesDropdown();
      const select = document.getElementById('exp-category-select');
      if (select) {
        select.value = newName;
        this.app?.updateCustomSelectDisplay('exp-category-select');
      }
      this.app.showToast(`تمت إضافة بند (${newName}) للقائمة بنجاح`);
    } catch (err) {
      this.app.showAlert('تعذر إضافة البند: ' + err.message, 'خطأ', 'danger');
    }
  }

  async handleDeleteExpenseCategory(catName) {
    const confirmed = await this.app.showConfirm(`هل تريد بالتأكيد حذف بند (${catName}) من قائمة المصروفات؟`, 'تأكيد الحذف');
    if (!confirmed) return;

    try {
      await db.deleteClinicalOption('expense_categories', catName);
      this.renderManageCategoriesList();
      this.populateExpenseCategoriesDropdown();
      this.app.showToast(`تم حذف بند (${catName}) من القائمة`);
    } catch (err) {
      this.app.showAlert('تعذر حذف البند: ' + err.message, 'خطأ', 'danger');
    }
  }

  // ================= Insurance Claim Settlements Handlers =================
  openSettleClaimModal(prefill = {}) {
    this.currentSettlingClaimId = prefill.claimId || null;
    const allCompanies = (typeof db.getAllInsuranceCompaniesWithTypes === 'function')
      ? db.getAllInsuranceCompaniesWithTypes()
      : db.getInsuranceCompaniesList();

    const compSelect = document.getElementById('settle-company-select');
    if (compSelect) {
      compSelect.innerHTML = allCompanies.map(c => 
        `<option value="${escapeHTML(c.name)}" ${c.name === prefill.company ? 'selected' : ''}>${escapeHTML(c.name)}</option>`
      ).join('');
      if (this.app?.updateCustomSelectDisplay) {
        this.app.updateCustomSelectDisplay('settle-company-select');
      }
    }

    const periodInput = document.getElementById('settle-claim-period');
    if (periodInput) {
      periodInput.value = prefill.period || '';
      periodInput.placeholder = 'مثال: مطالبة شهر ٠٩-٢٠٢٦ أو أغسطس ٢٠٢٦';
    }

    const dateInput = document.getElementById('settle-date');
    if (dateInput) {
      dateInput.value = this.currentDate || getLocalDateStr();
    }

    const grossInput = document.getElementById('settle-gross-amount');
    if (grossInput) {
      grossInput.value = prefill.grossAmount ? prefill.grossAmount : '';
    }

    const dedInput = document.getElementById('settle-deductions');
    if (dedInput) dedInput.value = '';

    const refInput = document.getElementById('settle-ref-number');
    if (refInput) refInput.value = '';

    const notesInput = document.getElementById('settle-notes');
    if (notesInput) notesInput.value = '';

    const reasonSelect = document.getElementById('settle-deduction-reason');
    if (reasonSelect) {
      reasonSelect.value = 'لا توجد خصومات';
      if (this.app?.updateCustomSelectDisplay) {
        this.app.updateCustomSelectDisplay('settle-deduction-reason');
      }
    }

    const bankRadio = document.querySelector('input[name="settle-pay-method"][value="bank"]');
    if (bankRadio) bankRadio.checked = true;

    this.updateNetSettlementDisplay();
    this.app.openModal('modal-settle-claim');
  }

  openSettleClaimModalFromClaims() {
    const claimsMgr = this.app?.claimsManager;
    const company = claimsMgr?.currentCompany || '';
    const grossAmount = claimsMgr?.totalClaimAmount || 0;
    const period = (claimsMgr?.startDate && claimsMgr?.endDate) 
      ? `فترة ${claimsMgr.startDate} إلى ${claimsMgr.endDate}`
      : '';
    this.openSettleClaimModal({ company, grossAmount, period });
  }

  updateNetSettlementDisplay() {
    const gross = parseFloat(toEnglishDigits(document.getElementById('settle-gross-amount')?.value)) || 0;
    const ded = parseFloat(toEnglishDigits(document.getElementById('settle-deductions')?.value)) || 0;
    const net = Math.max(0, gross - ded);
    const disp = document.getElementById('settle-net-display');
    if (disp) {
      disp.textContent = `${formatCurrencyArabic(net)}`;
    }
  }

  async handleSubmitSettlement(_e) {
    const compSelect = document.getElementById('settle-company-select');
    const company = compSelect?.value?.trim();
    const period = document.getElementById('settle-claim-period')?.value?.trim();
    const date = toISODate(document.getElementById('settle-date')?.value?.trim()) || getLocalDateStr();
    const payMethodRadio = document.querySelector('input[name="settle-pay-method"]:checked');
    const paymentMethod = payMethodRadio?.value || 'bank';

    const gross = parseFloat(toEnglishDigits(document.getElementById('settle-gross-amount')?.value)) || 0;
    const deductions = parseFloat(document.getElementById('settle-deductions')?.value) || 0;
    const reason = document.getElementById('settle-deduction-reason')?.value || 'لا توجد خصومات';
    const refNum = document.getElementById('settle-ref-number')?.value?.trim() || '';
    const notes = document.getElementById('settle-notes')?.value?.trim() || '';

    if (!company) {
      await this.app.showAlert('يرجى اختيار شركة التأمين المحصل منها.', 'بيانات ناقصة', 'warning');
      return;
    }
    if (!period) {
      await this.app.showAlert('يرجى كتابة شهر أو فترة المطالبة.', 'بيانات ناقصة', 'warning');
      return;
    }
    if (gross <= 0) {
      await this.app.showAlert('يرجى إدخال مبلغ صحيح للمطالبة أكبر من صفر.', 'مبلغ غير صحيح', 'warning');
      return;
    }

    const netAmount = Math.max(0, gross - deductions);
    const currentUser = auth.getCurrentUser();

    const settlementData = {
      companyName: company,
      claimPeriod: period,
      settlementDate: date,
      paymentMethod,
      grossAmount: gross,
      deductions,
      deductionReason: deductions > 0 ? reason : 'تحصيل كامل',
      netAmount,
      referenceNumber: refNum,
      notes,
      recordedBy: currentUser?.name || 'مدير المركز',
      recordedByUid: currentUser?.uid || ''
    };

    try {
      const savedSettlement = await db.saveInsuranceSettlement(settlementData, currentUser);

      // Update linked claim if this settlement was initiated from a claim
      try {
        const linkedClaimId = this.currentSettlingClaimId;
        if (linkedClaimId) {
          await db.updateInsuranceClaim(linkedClaimId, {
            status: deductions > 0 ? 'partial' : 'settled',
            settledAmount: netAmount,
            deductions: deductions,
            deductionReason: deductions > 0 ? reason : 'تحصيل كامل',
            settledDate: date,
            settlementId: savedSettlement.id
          });
        } else {
          // Check if there is an exact pending claim for this company matching this period
          const allClaims = await db.getInsuranceClaims(company);
          const match = allClaims.find(c => c.status === 'pending' && (
            (c.startDate && period.includes(c.startDate)) ||
            (c.endDate && period.includes(c.endDate)) ||
            (c.claimCode && period.includes(c.claimCode)) ||
            (Math.abs((parseFloat(c.totalAmount) || 0) - gross) < 1)
          ));
          if (match) {
            await db.updateInsuranceClaim(match.id, {
              status: deductions > 0 ? 'partial' : 'settled',
              settledAmount: netAmount,
              deductions: deductions,
              deductionReason: deductions > 0 ? reason : 'تحصيل كامل',
              settledDate: date,
              settlementId: savedSettlement.id
            });
          }
        }
      } catch (claimErr) {
        console.warn('Update claim status notice:', claimErr);
      }
      this.currentSettlingClaimId = null;

      try {
        await db.logAudit(
          'تحصيل مطالبة تأمين',
          `تحصيل مطالبة ${company} صافي: ${netAmount} ج.م (${paymentMethod === 'cash' ? 'نقدي بالدرج' : 'تحويل بنكي/شيك'})`,
          currentUser
        );
      } catch (_) {}

      this.app.closeModal('modal-settle-claim');
      this.app.showToast(`تم تسجيل تحصيل مطالبة (${company}) بمبلغ صافي ${formatCurrencyArabic(netAmount)}`);
      await this.loadReport();
      if (this.app.claimsManager && typeof this.app.claimsManager.loadClaims === 'function') {
        await this.app.claimsManager.loadClaims();
      }
      this.app.refreshAll();
    } catch (err) {
      this.app.showAlert('تعذر تسجيل التحصيل: ' + err.message, 'خطأ', 'danger');
    }
  }

  async handleDeleteSettlement(id) {
    const confirmed = await this.app.showConfirm('هل أنت متأكد من حذف حركة تحصيل التأمين هذه؟', 'تأكيد الحذف');
    if (!confirmed) return;

    try {
      const currentUser = auth.getCurrentUser();
      await db.deleteInsuranceSettlement(id);

      // Revert any claim linked to this settlement
      try {
        const allClaims = await db.getInsuranceClaims();
        const linked = allClaims.find(c => c.settlementId === id);
        if (linked) {
          await db.updateInsuranceClaim(linked.id, {
            status: 'pending',
            settledAmount: 0,
            deductions: 0,
            deductionReason: '',
            settledDate: null,
            settlementId: null
          });
        }
      } catch (_) {}

      try { await db.logAudit('حذف تحصيل تأمين', `حذف حركة تحصيل تأمين برقم ${id}`, currentUser); } catch (_) {}
      this.app.showToast('تم حذف حركة التحصيل بنجاح');
      await this.loadReport();
      if (this.app.claimsManager && typeof this.app.claimsManager.loadClaims === 'function') {
        await this.app.claimsManager.loadClaims();
      }
      this.app.refreshAll();
    } catch (err) {
      this.app.showAlert('تعذر حذف الحركة: ' + err.message, 'خطأ', 'danger');
    }
  }

  async handleAddExpense(e) {
    e.preventDefault();
    const categorySelect = document.getElementById('exp-category-select');
    const notesInput = document.getElementById('exp-notes');
    const amountInput = document.getElementById('exp-amount');

    const category = categorySelect?.value?.trim();
    const notes = notesInput?.value?.trim() || '';
    const amountStr = amountInput?.value?.trim();
    const amount = parseFloat(toEnglishDigits(amountStr));

    if (!category) {
      await this.app.showAlert('يرجى اختيار بند المصروف من القائمة.', 'بيانات مطلوبة', 'warning');
      return;
    }

    if (isNaN(amount) || amount <= 0) {
      await this.app.showAlert('يرجى إدخال مبلغ صحيح للمصروف أكبر من صفر.', 'مبلغ غير صحيح', 'warning');
      amountInput?.focus();
      return;
    }

    const fullTitle = notes ? `${category} (${notes})` : category;
    const currentUser = auth.getCurrentUser();
    const todayStr = getLocalDateStr();
    const expenseData = {
      title: fullTitle,
      category,
      notes,
      amount,
      date: this.currentDate || todayStr,
      recordedBy: currentUser?.name || 'مدير المركز'
    };

    await db.saveExpense(expenseData, currentUser);
    try { await db.logAudit('تسجيل مصروف', `تسجيل مصروف: ${fullTitle} بمبلغ ${formatCurrencyArabic(amount)}`, currentUser); } catch (_) {}

    this.app.closeModal('modal-expense');
    this.app.showToast('تم تسجيل وحفظ المصروف بنجاح');
    document.getElementById('form-expense')?.reset();
    if (this.app?.updateCustomSelectDisplay) {
      this.app.updateCustomSelectDisplay('exp-category-select');
    }
    await this.loadReport();
    this.app.refreshAll();
  }

  async deleteExpense(expenseId) {
    const currentUser = auth.getCurrentUser();
    if (!RolesManager.canDeleteFinance(currentUser)) {
      this.app.showAlert('عذراً، صلاحية حذف المصروفات مقصورة على مدير المركز فقط.', 'تنبيه الصلاحيات', 'warning');
      return;
    }
    const confirmed = await this.app.showConfirm('هل أنت متأكد من حذف هذا المصروف نهائياً؟ سيتم خصمه وتحديث إجماليات الحسابات والخزينة فوراً.', 'تأكيد حذف المصروف');
    if (confirmed) {
      await db.deleteExpense(expenseId);
      try { await db.logAudit('حذف مصروف', `حذف مصروف برقم ${expenseId}`, currentUser); } catch (_) {}
      this.app.showToast('تم حذف المصروف بنجاح وتحديث الحسابات');
      await this.loadReport();
      this.app.refreshAll();
    }
  }

  setReportMode(mode) {
    this.reportMode = mode;
    
    const btnDaily = document.getElementById('btn-mode-daily');
    const btnMonthly = document.getElementById('btn-mode-monthly');
    const btnClaims = document.getElementById('btn-mode-claims');
    const filterDaily = document.getElementById('filter-group-daily');
    const filterMonthly = document.getElementById('filter-group-monthly');
    const contentDaily = document.getElementById('finance-daily-content');
    const contentMonthly = document.getElementById('finance-monthly-content');
    const contentClaims = document.getElementById('finance-claims-content');
    const labelPatients = document.getElementById('rep-total-patients-label');
    const drawerCard = document.getElementById('card-cash-drawer-glance');

    if (mode === 'daily') {
      if (btnDaily) btnDaily.className = 'btn btn-primary btn-sm';
      if (btnMonthly) btnMonthly.className = 'btn btn-outline btn-sm';
      if (btnClaims) btnClaims.className = 'btn btn-outline btn-sm';

      if (filterDaily) filterDaily.style.display = 'flex';
      if (filterMonthly) filterMonthly.style.display = 'none';
      const topActions = document.getElementById('finance-top-actions');
      const filterCard = document.getElementById('finance-filter-bar-card');
      const kpiCards = document.getElementById('finance-kpi-stats-grid');
      if (topActions) topActions.style.display = 'flex';
      if (filterCard) filterCard.style.display = 'block';
      if (kpiCards) kpiCards.style.display = 'grid';
      if (contentDaily) contentDaily.style.display = 'block';
      if (contentMonthly) contentMonthly.style.display = 'none';
      if (contentClaims) contentClaims.style.display = 'none';
      if (drawerCard) drawerCard.style.display = 'block';

      if (labelPatients) labelPatients.textContent = 'إجمالي مرضى اليوم';
      const title = document.getElementById('finance-header-title');
      const sub = document.getElementById('finance-header-sub');
      if (title) title.innerHTML = '<i class="fa-solid fa-calculator text-primary"></i> الحسابات والتقرير اليومي';
      if (sub) sub.style.display = 'none';
      const viewFinance = document.getElementById('view-finance');
      if (viewFinance) {
        viewFinance.classList.toggle('mode-monthly', mode === 'monthly');
        viewFinance.classList.toggle('mode-daily', mode === 'daily');
        viewFinance.classList.toggle('mode-claims', mode === 'claims');
      }
      document.body.classList.toggle('finance-monthly-mode', mode === 'monthly');
      document.body.classList.toggle('finance-daily-mode', mode === 'daily');
      document.body.classList.toggle('finance-claims-mode', mode === 'claims');
      this.loadDailyReport();
    } else if (mode === 'monthly') {
      if (btnDaily) btnDaily.className = 'btn btn-outline btn-sm';
      if (btnMonthly) btnMonthly.className = 'btn btn-primary btn-sm';
      if (btnClaims) btnClaims.className = 'btn btn-outline btn-sm';

      if (filterDaily) filterDaily.style.display = 'none';
      if (filterMonthly) filterMonthly.style.display = 'flex';
      if (contentDaily) contentDaily.style.display = 'none';
      if (contentMonthly) contentMonthly.style.display = 'block';
      if (contentClaims) contentClaims.style.display = 'none';
      if (drawerCard) drawerCard.style.display = 'none';

      if (labelPatients) labelPatients.textContent = 'إجمالي مرضى الشهر';
      const title = document.getElementById('finance-header-title');
      const sub = document.getElementById('finance-header-sub');
      if (title) title.innerHTML = '<i class="fa-solid fa-chart-pie text-primary"></i> التقرير الشهري الشامل';
      if (sub) sub.style.display = 'none';
      const viewFinance = document.getElementById('view-finance');
      if (viewFinance) {
        viewFinance.classList.toggle('mode-monthly', mode === 'monthly');
        viewFinance.classList.toggle('mode-daily', mode === 'daily');
        viewFinance.classList.toggle('mode-claims', mode === 'claims');
      }
      document.body.classList.toggle('finance-monthly-mode', mode === 'monthly');
      document.body.classList.toggle('finance-daily-mode', mode === 'daily');
      document.body.classList.toggle('finance-claims-mode', mode === 'claims');
      this.loadMonthlyReport();
    } else if (mode === 'claims') {
      if (btnDaily) btnDaily.className = 'btn btn-outline btn-sm';
      if (btnMonthly) btnMonthly.className = 'btn btn-outline btn-sm';
      if (btnClaims) btnClaims.className = 'btn btn-primary btn-sm';

      if (filterDaily) filterDaily.style.display = 'none';
      if (filterMonthly) filterMonthly.style.display = 'none';
      if (contentDaily) contentDaily.style.display = 'none';
      if (contentMonthly) contentMonthly.style.display = 'none';
      if (contentClaims) contentClaims.style.display = 'block';
      if (drawerCard) drawerCard.style.display = 'none';

      // Hide top actions, filter bar card, and 4 KPI cards when in claims mode
      const topActions = document.getElementById('finance-top-actions');
      const filterCard = document.getElementById('finance-filter-bar-card');
      const kpiCards = document.getElementById('finance-kpi-stats-grid');
      if (topActions) topActions.style.display = 'none';
      if (filterCard) filterCard.style.display = 'none';
      if (kpiCards) kpiCards.style.display = 'none';

      const title = document.getElementById('finance-header-title');
      const sub = document.getElementById('finance-header-sub');
      if (title) title.innerHTML = '<i class="fa-solid fa-file-invoice-dollar text-primary"></i> مطالبات شركات التأمين وبطاقات التردد';
      if (sub) sub.style.display = 'none';

      // Mode switched to claims cleanly without premature alert
      setTimeout(() => {
        if (this.app.claimsManager) {
          this.app.claimsManager.setupScrollSync();
          if (typeof this.app.claimsManager.loadClaims === 'function') {
            this.app.claimsManager.loadClaims();
          }
        }
      }, 100);
    }
  }

  async loadReport() {
    if (this.reportMode === 'daily') {
      await this.loadDailyReport();
    } else {
      await this.loadMonthlyReport();
    }
  }

  async updateDashboardStats() {
    await this.loadDailyReport();
    if (auth.getCurrentUser()?.role === 'admin') {
      await this.loadAdminDashboardAnalytics();
    }
  }

  // ================= 1. DAILY REPORT =================
  async loadDailyReport() {
    const allSessions = await db.getSessions(this.currentDate);
    const allExpenses = await db.getExpenses(this.currentDate);
    const doctorObjects = await db.getDoctorsList();

        const allPatients = (db._patientsCache && Array.isArray(db._patientsCache) && db._patientsCache.length > 0)
          ? db._patientsCache
          : ((typeof db.getPatients === 'function') ? await db.getPatients() : []);

    // All active doctors & clinic director who conducted sessions or are on duty today
    const sessionDocNames = allSessions.map(s => s.doctor).filter(Boolean);
    const activeDailyDoctorObjects = doctorObjects.filter(d => {
      const hasSessionsToday = allSessions.some(s =>
        (s.doctor && (s.doctor.trim() === d.name.trim() || cleanDoctorName(s.doctor) === cleanDoctorName(d.name))) ||
        (s.doctorUid && s.doctorUid === d.uid)
      );
      const onDuty = isDoctorOnDuty(d.shift, this.currentDate);
      return hasSessionsToday || onDuty;
    });

    const doctorNamesSet = new Set(activeDailyDoctorObjects.map(d => d.name));
    sessionDocNames.forEach(name => {
      const trimmed = name.trim().replace(/\s+/g, ' ');
      const alreadyHas = Array.from(doctorNamesSet).some(d =>
        d === trimmed || cleanDoctorName(d) === cleanDoctorName(trimmed)
      );
      if (!alreadyHas) {
        doctorNamesSet.add(trimmed);
      }
    });

    const doctors = sortDoctorNamesByRank(Array.from(doctorNamesSet), doctorObjects);

    let filteredSessions = allSessions;
    if (this.selectedDoctor !== 'all') {
      filteredSessions = allSessions.filter(s => s.doctor === this.selectedDoctor);
    }

    const todaySettlements = await db.getInsuranceSettlements(this.currentDate, null);
    const totalPatients = filteredSessions.length;
    const totalSessionsCash = filteredSessions.reduce((acc, curr) => acc + (parseFloat(curr.amountPaid) || 0), 0);
    const cashSettlements = todaySettlements.filter(s => s.paymentMethod === 'cash').reduce((acc, s) => acc + (parseFloat(s.netAmount) || 0), 0);
    const bankSettlements = todaySettlements.filter(s => s.paymentMethod !== 'cash').reduce((acc, s) => acc + (parseFloat(s.netAmount) || 0), 0);
    const totalDrawerCash = totalSessionsCash + cashSettlements;
    const totalExpenses = allExpenses.reduce((acc, curr) => acc + (parseFloat(curr.amount) || 0), 0);
    const netCash = totalDrawerCash - totalExpenses;

    const docCounts = {};
    allSessions.forEach(s => { docCounts[s.doctor] = (docCounts[s.doctor] || 0) + 1; });

    // Update KPI UI
    document.getElementById('rep-total-patients').textContent = toArabicDigits(totalPatients);
    document.getElementById('rep-total-cash').textContent = `${formatCurrencyArabic(totalDrawerCash)}`;
    document.getElementById('rep-total-expenses').textContent = `${formatCurrencyArabic(totalExpenses)}`;

    // Render Today Insurance Settlements
    const dailySetCard = document.getElementById('finance-daily-settlements-card');
    const dailySetBadge = document.getElementById('daily-settlements-total-badge');

    if (dailySetCard) {
      if (todaySettlements.length > 0) {
        dailySetCard.style.display = 'block';
        const totalNet = todaySettlements.reduce((acc, s) => acc + (parseFloat(s.netAmount) || 0), 0);
        if (dailySetBadge) {
          dailySetBadge.textContent = `صافي: ${formatCurrencyArabic(totalNet)} ${bankSettlements > 0 ? `(بنكي: ${formatCurrencyArabic(bankSettlements)})` : ''}`;
        }
        const canDel = RolesManager.canDeleteFinance(auth.getCurrentUser());

        const dailySetMob = document.getElementById('daily-settlements-mobile-cards');
        if (dailySetMob) {
          dailySetMob.innerHTML = todaySettlements.map(s => {
            const safeComp = escapeHTML(s.companyName);
            const safePeriod = escapeHTML(s.claimPeriod || '-');
            const gross = formatArabicNumber(s.grossAmount || 0);
            const ded = parseFloat(s.deductions) || 0;
            const net = formatArabicNumber(s.netAmount || 0);
            const isCash = s.paymentMethod === 'cash';
            const payBadge = isCash
              ? `<span class="badge badge-cash"><i class="fa-solid fa-money-bill-wave"></i> نقداً بالدرج</span>`
              : `<span class="badge badge-direct"><i class="fa-solid fa-building-columns"></i> تحويل بنكي</span>`;

            return `
              <div class="hero-styled-card fin-settlement-card">
                <div class="hsc-top">
                  <div class="hsc-patient-meta">
                    <div class="hsc-avatar fin-settlement-avatar">
                      <i class="fa-solid fa-file-invoice-dollar"></i>
                    </div>
                    <div class="hsc-name-box">
                      <span class="hsc-patient-name">${safeComp}</span>
                      <span class="hsc-doc-sub"><i class="fa-regular fa-calendar"></i> ${safePeriod}</span>
                    </div>
                  </div>
                  <div class="hsc-amount-box">
                    <span class="hsc-amount-val fin-settlement-amount-val">${net} <small>ج.م</small></span>
                  </div>
                </div>

                <div class="hsc-badges-row">
                  ${payBadge}
                  ${ded > 0 ? `<span class="badge badge-danger"><i class="fa-solid fa-tag"></i> خصم: ${formatArabicNumber(ded)} ج.م</span>` : ''}
                </div>

                <div class="hsc-divider"></div>

                <div class="fin-settlement-meta-row">
                  <div>الأصلي: <strong>${gross} ج.م</strong> • المسجل: ${escapeHTML(s.recordedBy || '-')}</div>
                  ${canDel ? `
                    <button type="button" class="btn btn-outline btn-sm btn-delete-record btn-delete-settlement" data-settlement-id="${s.id}">
                      <i class="fa-solid fa-trash"></i> حذف
                    </button>
                  ` : ''}
                </div>
              </div>
            `;
          }).join('');
        }
      } else {
        dailySetCard.style.display = 'none';
      }
    }
    
    const netCashEl = document.getElementById('rep-net-cash');
    if (netCashEl) {
      netCashEl.textContent = `${formatCurrencyArabic(netCash)}`;
      netCashEl.style.color = netCash >= 0 ? 'var(--success)' : 'var(--danger)';
    }

    // Cash Safe Drawer Glance Card Update
    const drawerCashEl = document.getElementById('drawer-net-cash-display');
    const drawerBreakdownEl = document.getElementById('drawer-calc-breakdown');
    if (drawerCashEl) {
      drawerCashEl.textContent = `${formatCurrencyArabic(netCash)}`;
      drawerCashEl.style.color = netCash >= 0 ? 'var(--success)' : 'var(--danger)';
    }
    if (drawerBreakdownEl) {
      drawerBreakdownEl.textContent = `المقبوضات النقدية (${formatCurrencyArabic(totalDrawerCash)}) − المصروفات (${formatCurrencyArabic(totalExpenses)})`;
    // Check & Render Cash Handoff Status
    try {
      const handoff = await db.getCashHandoff(this.currentDate);
      const statusEl = document.getElementById('drawer-handoff-status');
      const btnHandoff = document.getElementById('btn-confirm-cash-handoff');
      if (statusEl) {
        if (handoff) {
          const displayNet = handoff.netCash || netCash;
          const displayBy = escapeHTML(handoff.handedBy || 'الاستقبال');
          statusEl.innerHTML = '<span class="badge badge-success badge-drawer-status"><i class="fa-solid fa-circle-check"></i><span>تم تسليم العهدة: ' + displayNet + ' ج.م بواسطة ' + displayBy + ' (' + handoff.time + ')</span></span>';
          if (btnHandoff) {
            btnHandoff.innerHTML = '<i class="fa-solid fa-check-double"></i> <span>تم التسليم (تحديث)</span>';
          }
        } else {
          statusEl.innerHTML = '<span class="drawer-status-open-text"><i class="fa-regular fa-clock"></i><span>لم يتم تسليم نقدية اليوم بعد</span></span>';
          if (btnHandoff) {
            btnHandoff.innerHTML = '<i class="fa-solid fa-hand-holding-dollar"></i> <span>تأكيد تسليم النقدية</span>';
          }
        }
      }
    } catch (_) {}
    }

    // Dynamic Doctor Filter
    const docFilter = document.getElementById('finance-doctor-filter');
    if (docFilter) {
      const currentVal = docFilter.value;
      docFilter.innerHTML = '<option value="all">كل الأطباء</option>' + 
        doctors.map(d => `<option value="${escapeHTML(d)}">${escapeHTML(formatDoctorName(d))}</option>`).join('');
      if (doctors.includes(currentVal) || currentVal === 'all') {
        docFilter.value = currentVal;
      }
    }

    // Doctors Breakdown Table (Daily Desktop & Print - Unified with Monthly Table)
    const docDailyTbody = document.getElementById('daily-doctors-tbody');
    if (docDailyTbody) {
      if (doctors.length === 0) {
        docDailyTbody.innerHTML = '<tr><td colspan="4" class="expenses-table-empty-cell">لا توجد جلسات أو أطباء مسجلين لهذا اليوم.</td></tr>';
      } else {
        const patientMap = new Map();
        allPatients.forEach(p => {
          if (p.id) patientMap.set(p.id, p);
          if (p.name) patientMap.set(p.name.trim(), p);
        });

        const doctorStats = doctors.map(doc => {
          const cleanTarget = cleanDoctorName(doc);
          const docObj = doctorObjects.find(d =>
            (d.name && d.name.trim() === doc.trim()) ||
            (d.name && cleanDoctorName(d.name) === cleanTarget)
          );

          const docSessions = allSessions.filter(s =>
            (s.doctor === doc || (s.doctor && s.doctor.trim() === doc.trim())) ||
            (s.doctor && cleanDoctorName(s.doctor) === cleanTarget) ||
            (docObj && s.doctorUid === docObj.uid)
          );

          const isExaminingDoc = isDoctorExamining(doc, docObj);

          const sessionsCount = docSessions.filter(s => {
            if (s.entryType === 'examination') return !isExaminingDoc;
            return true;
          }).reduce((acc, s) => acc + (s.bodyPartsCount || (Array.isArray(s.bodyParts) && s.bodyParts.length) || 1), 0);
          const examsCount = isExaminingDoc ? docSessions.filter(s => s.entryType === 'examination').length : 0;

          const cashPatientIds = new Set(docSessions.filter(s => s.payType === 'cash').map(s => s.patientId || s.patientName));
          const insPatientIds = new Set(docSessions.filter(s => s.payType !== 'cash').map(s => s.patientId || s.patientName));
          const cashPatients = cashPatientIds.size;
          const insPatients = insPatientIds.size;

          let regCount = 0;
          let scolCount = 0;
          let hemiCount = 0;
          let quadCount = 0;
          let specCount = 0;

          docSessions.forEach(s => {
            if (s.entryType === 'examination' && isExaminingDoc) return;
            const count = s.bodyPartsCount || (Array.isArray(s.bodyParts) && s.bodyParts.length) || 1;

            const patient = patientMap.get(s.patientId) || patientMap.get((s.patientName || '').trim());
            let pType = (s.sessionPricingType || s.programType || '').toLowerCase().trim();

            if (!pType || pType === 'regular') {
              if (patient) {
                const pProg = (patient.programType || patient.clinicalSheet?.programType || '').toLowerCase().trim();
                if (pProg && pProg !== 'regular') {
                  pType = pProg;
                }
              }
            }

            if (!pType || pType === 'regular') {
              const diag = ((patient?.clinicalSheet?.diagnosis || '') + ' ' + (patient?.affectedArea || '') + ' ' + (s.notes || '')).toLowerCase();
              if (diag.includes('scoliosis') || diag.includes('اعوجاج') || diag.includes('جنف')) {
                pType = 'scoliosis';
              } else if (diag.includes('hemiplegia') || diag.includes('شلل نصفي') || diag.includes('جلطة')) {
                pType = 'hemiplegia';
              } else if (diag.includes('quadriplegia') || diag.includes('pediatric') || diag.includes('شلل رباعي') || diag.includes('أطفال') || diag.includes('ضمور')) {
                pType = 'quadriplegia';
              }
            }

            if (pType === 'pediatric') pType = 'quadriplegia';

            if (pType === 'scoliosis') scolCount += count;
            else if (pType === 'hemiplegia') hemiCount += count;
            else if (pType === 'quadriplegia') quadCount += count;
            else if (pType === 'special' || pType === 'custom_special') specCount += count;
            else regCount += count;
          });

          return {
            doc,
            formattedDoc: formatDoctorName(doc),
            sessionsCount,
            examsCount,
            cashPatients,
            insPatients,
            regCount,
            scolCount,
            hemiCount,
            quadCount,
            specCount
          };
        });

        docDailyTbody.innerHTML = doctorStats.map(stat => `
          <tr>
            <td class="col-session-doctor" style="border: 1px solid #333333 !important; padding: 4.5px 6px !important; line-height: 1.25 !important; vertical-align: middle !important; word-break: break-word !important; color: #000000 !important; font-weight: 700 !important; font-size: 8.5pt !important; text-align: right !important;">
              <i class="fa-solid fa-user-doctor text-primary ms-1"></i> ${escapeHTML(stat.formattedDoc)}
            </td>
            <td class="col-center-bold" style="border: 1px solid #333333 !important; padding: 4.5px 4px !important; line-height: 1.25 !important; vertical-align: middle !important; word-break: break-word !important; color: #000000 !important; font-weight: 700 !important; font-size: 8.5pt !important; text-align: center !important;">
              <bdi dir="rtl">${toArabicDigits(stat.sessionsCount)} / ${toArabicDigits(stat.examsCount)}</bdi>
            </td>
            <td class="col-center-bold" style="border: 1px solid #333333 !important; padding: 4.5px 4px !important; line-height: 1.25 !important; vertical-align: middle !important; word-break: break-word !important; color: #000000 !important; font-weight: 700 !important; font-size: 8.5pt !important; text-align: center !important;">
              <bdi dir="rtl">${toArabicDigits(stat.cashPatients)} / ${toArabicDigits(stat.insPatients)}</bdi>
            </td>
            <td class="col-center-bold" style="border: 1px solid #333333 !important; padding: 4.5px 4px !important; line-height: 1.25 !important; vertical-align: middle !important; word-break: break-word !important; color: #000000 !important; font-weight: 700 !important; font-size: 8.5pt !important; text-align: center !important;">
              <bdi dir="rtl">${toArabicDigits(stat.regCount + stat.specCount)} / ${toArabicDigits(stat.scolCount)} / ${toArabicDigits(stat.hemiCount)} / ${toArabicDigits(stat.quadCount)}</bdi>
            </td>
          </tr>
        `).join('');
      }
    }

    // Doctors Breakdown Stack Deck (Mobile)
    const dailyDocDeck = document.getElementById('daily-doctors-mobile-deck');
    if (dailyDocDeck) {
      if (doctors.length === 0) {
        dailyDocDeck.innerHTML = `<div class="fin-doc-deck-empty">لا توجد بيانات أطباء مسجلة لهذا اليوم.</div>`;
      } else {
        dailyDocDeck.style.display = 'block';
        dailyDocDeck.style.display = 'block';
        const cardsHTML = doctors.map((doc, index) => {
          const cleanDoc = cleanDoctorName(doc);
          const docObj = (doctorObjects || []).find(d =>
            (d.name && d.name.trim() === doc.trim()) ||
            (d.name && cleanDoctorName(d.name) === cleanDoc)
          );
          const docSessions = allSessions.filter(s =>
            s.doctor === doc ||
            (s.doctor && cleanDoctorName(s.doctor) === cleanDoc) ||
            (docObj && s.doctorUid === docObj.uid)
          );
          const patientCount = docSessions.length;
          const creditedSessions = docSessions.reduce((acc, s) => {
            if (s.entryType === 'examination') return acc + 1;
            return acc + (s.bodyPartsCount || 1);
          }, 0);

          let generalCount = 0;
          let specialCount = 0;
          let examCount = 0;

          docSessions.forEach(s => {
            if (s.entryType === 'examination') {
              examCount++;
              return;
            }
            const count = s.bodyPartsCount || 1;
            const pType = (s.sessionPricingType || s.programType || '').toLowerCase().trim();
            const isSpec = Boolean(
              s.isSpecial ||
              s.sessionPricingType === 'special' ||
              pType === 'scoliosis' ||
              pType === 'hemiplegia' ||
              pType === 'quadriplegia' ||
              pType === 'special'
            );
            if (isSpec) specialCount += count;
            else generalCount += count;
          });

          const safeDoc = escapeHTML(formatDoctorName(doc));
          const totalDailyPatients = allSessions.length;
          const pct = totalDailyPatients > 0 ? ((patientCount / totalDailyPatients) * 100).toFixed(1) : 0;

          return `
            <div class="hero-styled-card doc-stack-card ${index === 0 ? 'is-active-card' : 'is-peeking-card'}" data-stack-index="${index}">
              <div class="doc-stack-top-row">
                <div class="doc-stack-doc-info">
                  <div class="hsc-avatar doc-stack-avatar">
                    <i class="fa-solid fa-user-doctor"></i>
                  </div>
                  <div>
                    <div class="doc-stack-doc-name">${safeDoc}</div>
                    <div class="doc-stack-doc-sub">إحصائية اليوم</div>
                  </div>
                </div>
                <span class="badge badge-primary doc-stack-badge-pill">
                  ${patientCount} مريض
                </span>
              </div>
              <div class="hsc-divider"></div>
              <div class="doc-stack-stats-grid">
                <div class="doc-stack-stat-box">
                  <div class="doc-stack-stat-label">الجلسات المحتسبة</div>
                  <div class="doc-stack-stat-val">${creditedSessions} جلسة</div>
                </div>
                <div class="doc-stack-stat-box">
                  <div class="doc-stack-stat-label">نوع الجلسات</div>
                  <div class="doc-stack-types-val">
                    <span class="text-primary">عام: ${toArabicDigits(generalCount)}</span> • <span class="text-warning">خاص: ${toArabicDigits(specialCount)}</span>${examCount > 0 ? ` • <span class="text-muted">كشف: ${toArabicDigits(examCount)}</span>` : ''}
                  </div>
                </div>
              </div>
              <div class="doc-stack-progress-track">
                <div class="doc-stack-progress-bar" style="width: ${pct}%;"></div>
              </div>
            </div>
          `;
        }).join('');

        const dotsHTML = doctors.map((_, i) => `<span class="doc-dot ${i === 0 ? 'active' : ''}" data-dot-index="${i}"></span>`).join('');

        dailyDocDeck.innerHTML = `
          <div class="doc-stack-wrapper">
            <div class="doc-stack-header-bar">
              <span class="doc-stack-header-title">
                <i class="fa-solid fa-user-doctor text-primary ms-1"></i> ${toArabicDigits(doctors.length)} أطباء بالمركز
              </span>
              <div class="doc-stack-header-actions">
                ${doctors.length > 1 ? `
                  <span id="daily-doc-stack-counter" class="doc-stack-counter">١ من ${toArabicDigits(doctors.length)}</span>
                  <button type="button" class="btn btn-outline btn-sm btn-doc-stack-toggle" id="btn-toggle-daily-doc-stack" title="تبديل بين التراكم والقائمة">
                    <i class="fa-solid fa-list" id="icon-daily-doc-stack-toggle"></i>
                  </button>
                ` : ''}
              </div>
            </div>
            <div class="doc-stack-container" id="daily-doc-stack-container">
              ${cardsHTML}
            </div>
            ${doctors.length > 1 ? `
              <div class="doc-stack-nav-bar" id="daily-doc-stack-nav-bar">
                <button type="button" class="doc-stack-nav-btn" id="btn-daily-doc-stack-prev">
                  <i class="fa-solid fa-chevron-right"></i> السابق
                </button>
                <div class="doc-stack-dots" id="daily-doc-stack-dots">
                  ${dotsHTML}
                </div>
                <button type="button" class="doc-stack-nav-btn" id="btn-daily-doc-stack-next">
                  التالي <i class="fa-solid fa-chevron-left"></i>
                </button>
              </div>
            ` : ''}
          </div>
        `;

        this.initStackDeck('daily-doc-stack');
      }
    }

    // Render Daily Sessions & Examinations Table for Print Sheet (Single-Row Merged per Patient)
    const reportTbody = document.getElementById('finance-report-tbody');
    if (reportTbody) {
      if (allSessions.length === 0) {
        reportTbody.innerHTML = '<tr><td colspan="7" class="daily-sessions-empty-cell">لا توجد جلسات أو كشوفات مسجلة لهذا اليوم.</td></tr>';
      } else {
        // Group sessions and examinations by patient to merge if patient had both on the same day
        const patientSessionsMap = new Map();
        allSessions.forEach(s => {
          if (s.status === 'cancelled') return;
          const key = s.patientId ? ('id_' + String(s.patientId).trim()) : ('name_' + (s.patientName || '').trim());
          if (!patientSessionsMap.has(key)) {
            patientSessionsMap.set(key, []);
          }
          patientSessionsMap.get(key).push(s);
        });

        // Sort patients chronologically by arrival time (earliest arrival first)
        const sortedPatientEntries = Array.from(patientSessionsMap.values()).sort((itemsA, itemsB) => {
          const timeA = itemsA.reduce((min, s) => {
            const t = s.createdAt || s.recordedAt || s.time || '';
            return (!min || (t && t < min)) ? t : min;
          }, '');
          const timeB = itemsB.reduce((min, s) => {
            const t = s.createdAt || s.recordedAt || s.time || '';
            return (!min || (t && t < min)) ? t : min;
          }, '');
          return timeA.localeCompare(timeB);
        });

        const rowsHTML = [];
        let rowIdx = 1;

        sortedPatientEntries.forEach((items) => {
          const first = items[0];
          const patientName = first.patientName || 'مريض';

          // Doctors
          const docNames = Array.from(new Set(items.map(s => s.doctor).filter(Boolean)));
          const doctorText = docNames.map(d => formatDoctorName(d)).join(' • ') || 'طبيب المركز';

          // Body parts treated
          const partsSet = new Set();
          items.forEach(s => {
            if (Array.isArray(s.bodyParts)) {
              s.bodyParts.forEach(p => { if (p) partsSet.add(p.trim()); });
            } else if (typeof s.bodyParts === 'string' && s.bodyParts.trim()) {
              s.bodyParts.split(/[,،]/).forEach(p => { if (p.trim()) partsSet.add(p.trim()); });
            } else if (s.affectedArea) {
              s.affectedArea.split(/[,،]/).forEach(p => { if (p.trim()) partsSet.add(p.trim()); });
            }
          });

          // Action Type: session, examination, or merged "جلسة وكشف"
          const hasExam = items.some(s => s.entryType === 'examination');
          const hasSession = items.some(s => s.entryType === 'session' || !s.entryType);
          let actionType = 'جلسة';
          if (hasSession && hasExam) {
            actionType = 'جلسة وكشف';
          } else if (hasExam) {
            actionType = 'كشف';
          } else if (items.length > 1) {
            actionType = 'جلسة (' + toArabicDigits(items.length) + ')';
          } else {
            actionType = 'جلسة';
          }

          const treatedBodyParts = partsSet.size > 0
            ? Array.from(partsSet).join('، ')
            : (hasExam && !hasSession ? 'فحص سريري' : 'عام');

          // Insurance Company (company name or "-" for cash)
          const isInsurance = items.some(s => s.payType === 'insurance' || s.contractType === 'direct' || s.contractType === 'indirect');
          let companyName = '-';
          if (isInsurance) {
            const matchedItem = items.find(s => s.insuranceName);
            companyName = (matchedItem && matchedItem.insuranceName) ? matchedItem.insuranceName : 'تأمين';
          }

          // Total Amount Paid (numeric only without "ج.م")
          const totalPaid = items.reduce((acc, curr) => acc + (parseFloat(curr.amountPaid) || 0), 0);
          const amountDisplay = totalPaid === 0 ? '٠' : formatArabicNumber(totalPaid);

          rowsHTML.push(
            '<tr>' +
              '<td class="col-session-idx" style="text-align: center;">' + toArabicDigits(rowIdx++) + '</td>' +
              '<td class="col-session-patient">' + escapeHTML(patientName) + '</td>' +
              '<td class="col-session-treated">' + escapeHTML(treatedBodyParts) + '</td>' +
              '<td class="col-session-doctor">' + escapeHTML(doctorText) + '</td>' +
              '<td class="col-session-company" style="text-align: center;">' + escapeHTML(companyName) + '</td>' +
              '<td class="col-session-action" style="text-align: center;">' + escapeHTML(actionType) + '</td>' +
              '<td class="col-session-amount" style="text-align: center; font-weight: 900; font-size: 10.5pt;">' + amountDisplay + '</td>' +
            '</tr>'
          );
        });

        reportTbody.innerHTML = rowsHTML.join('');
      }
    }

    // Daily Expenses Table (Desktop & Print)
    const expCard = document.getElementById('card-finance-daily-expenses');
    if (expCard) {
      if (allExpenses.length === 0) {
        expCard.style.setProperty('display', 'none', 'important');
      } else {
        expCard.style.removeProperty('display');
      }
    }
    const expTbody = document.getElementById('finance-expenses-tbody');
    if (expTbody) {
      if (allExpenses.length === 0) {
        expTbody.innerHTML = `
          <tr>
            <td colspan="4" class="expenses-table-empty-cell">
              <i class="fa-solid fa-receipt expenses-empty-icon"></i>
              <div class="expenses-empty-title">لا توجد مصروفات مسجلة لهذا اليوم</div>
              <div class="expenses-empty-subtitle">جميع بنود الصرف والخزينة اليومية مستقرة</div>
            </td>
          </tr>
        `;
      } else {
        expTbody.innerHTML = allExpenses.map(e => `
          <tr>
            <td class="col-expense-title">${escapeHTML(e.title)}</td>
            <td class="col-expense-amount">${formatArabicNumber(parseFloat(e.amount) || 0)}</td>
            <td class="col-expense-meta">${escapeHTML(e.recordedBy)}</td>
            <td class="col-expense-meta">${toArabicDigits(e.time)}</td>
            <td class="no-print">
              ${RolesManager.canDeleteFinance(auth.getCurrentUser()) ? `
                <button type="button" class="btn btn-outline btn-sm btn-delete-record btn-delete-expense" data-expense-id="${e.id}" title="حذف">
                  <i class="fa-solid fa-trash"></i>
                </button>
              ` : '-'}
            </td>
          </tr>
        `).join('');
      }
    }

    // Daily Expenses Mobile Cards (Compact List)
    const expensesMob = document.getElementById('finance-expenses-mobile-cards');
    if (expensesMob) {
      if (allExpenses.length === 0) {
        expensesMob.innerHTML = `
          <div class="expenses-mobile-empty-card">
            <i class="fa-solid fa-receipt expenses-empty-icon"></i>
            <div class="expenses-empty-title">لا توجد مصروفات مسجلة لهذا اليوم</div>
            <div class="expenses-empty-hint">يمكنك تسجيل مصروف جديد بالضغط على زر "تسجيل مصروف" بالأعلى</div>
          </div>
        `;
      } else {
        const canDel = RolesManager.canDeleteFinance(auth.getCurrentUser());
        const hasMoreExp = allExpenses.length > 5;
        expensesMob.innerHTML = `
          <div class="expenses-compact-list">
            <div class="expenses-header-summary">
              <span><i class="fa-solid fa-receipt"></i> ${toArabicDigits(allExpenses.length)} مصروفات</span>
              <span class="expenses-total-amount">${formatCurrencyArabic(totalExpenses)}</span>
            </div>
            <div class="expenses-scroll-wrapper">
              ${allExpenses.map((e, idx) => `
                <div class="expense-row-item ${idx >= 5 ? 'expense-item-collapsed d-none' : ''}">
                  <div class="expense-row-right">
                    <div class="expense-avatar-icon">
                      <i class="fa-solid fa-receipt"></i>
                    </div>
                    <div class="expense-text-meta">
                      <div class="expense-title-text">${escapeHTML(e.title)}</div>
                      <div class="expense-sub-text">
                        <span><i class="fa-regular fa-clock"></i> ${escapeHTML(toArabicDigits(e.time || ''))}</span>
                        <span>•</span>
                        <span><i class="fa-regular fa-user"></i> ${escapeHTML(e.recordedBy || 'المسؤول')}</span>
                      </div>
                    </div>
                  </div>
                  <div class="expense-row-left">
                    <div class="expense-amount-badge">
                      -${formatArabicNumber(parseFloat(e.amount) || 0)} <small>ج.م</small>
                    </div>
                    ${canDel ? `
                      <button type="button" class="btn-delete-expense-compact btn-delete-expense" data-expense-id="${e.id}" title="حذف المصروف">
                        <i class="fa-solid fa-trash"></i>
                      </button>
                    ` : ''}
                  </div>
                </div>
              `).join('')}
            </div>
            ${hasMoreExp ? `
              <button type="button" class="btn-toggle-expenses-more" data-expanded="false">
                <span>عرض باقي المصروفات (${toArabicDigits(allExpenses.length - 5)}+)</span>
                <i class="fa-solid fa-chevron-down"></i>
              </button>
            ` : ''}
          </div>
        `;

        if (hasMoreExp) {
          expensesMob.querySelector('.btn-toggle-expenses-more')?.addEventListener('click', (ev) => {
            const btn = ev.currentTarget;
            const isExp = btn.getAttribute('data-expanded') === 'true';
            const hiddenRows = expensesMob.querySelectorAll('.expense-item-collapsed');
            if (isExp) {
              hiddenRows.forEach(r => r.classList.add('d-none'));
              btn.setAttribute('data-expanded', 'false');
              btn.innerHTML = `<span>عرض باقي المصروفات (${toArabicDigits(allExpenses.length - 5)}+)</span> <i class="fa-solid fa-chevron-down"></i>`;
            } else {
              hiddenRows.forEach(r => r.classList.remove('d-none'));
              btn.setAttribute('data-expanded', 'true');
              btn.innerHTML = `<span>عرض أقل</span> <i class="fa-solid fa-chevron-up"></i>`;
            }
          });
        }
      }
    }

    // Dashboard Stats update
    const dashPatients = document.getElementById('stat-patients-today');
    const dashCash = document.getElementById('stat-cash-today');
    const dashInsurance = document.getElementById('stat-insurance-count');
    const dashExpenses = document.getElementById('stat-expenses-today');

    if (dashPatients) dashPatients.textContent = toArabicDigits(allSessions.length);
    if (dashCash) dashCash.textContent = formatCurrencyArabic(totalDrawerCash);
    if (dashInsurance) dashInsurance.textContent = `${toArabicDigits(allSessions.filter(s => s.payType === 'insurance').length)} حالات`;
    if (dashExpenses) dashExpenses.textContent = formatCurrencyArabic(totalExpenses);

    const dashMobileCards = document.getElementById('dashboard-recent-mobile-cards');
    if (dashMobileCards) {
      // Sort newest recorded sessions first
      const sortedSessions = [...allSessions].sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
      const recent = sortedSessions.slice(0, 5);
      if (recent.length === 0) {
        dashMobileCards.innerHTML = `<div class="empty-state-card"><i class="fa-regular fa-calendar-xmark"></i> لا توجد جلسات مسجلة اليوم.</div>`;
      } else {
        const patientsList = window.patientsManager?.patients || [];
        const patientsMap = new Map(patientsList.map(p => [p.id, p]));

        dashMobileCards.innerHTML = recent.map(s => {
          const safeId = escapeHTML(s.id);
          const safePid = escapeHTML(s.patientId || '');
          const safePatient = escapeHTML(s.patientName);
          const safeDoc = escapeHTML(formatDoctorName(s.doctor));
          const safeIns = escapeHTML(s.insuranceName || 'تعاقد');
          const safeAmount = formatArabicNumber(s.amountPaid);
          const safeRecAt = escapeHTML(toArabicDigits(s.recordedAt || ''));
          const isExam = (s.entryType === 'examination');

          const pObj = patientsMap.get(s.patientId);
          const isFemale = pObj?.gender === 'female';
          const genderIcon = isFemale ? 'fa-solid fa-venus' : (pObj?.gender === 'male' ? 'fa-solid fa-mars' : 'fa-solid fa-user-injured');
          const avatarClass = isFemale ? 'female' : (pObj?.gender === 'male' ? 'male' : '');

          let billingBadge = '';
          if (isExam) {
            const isCashExam = (s.examType === 'cash' || s.payType === 'cash');
            billingBadge = isCashExam
              ? `<span class="pc-billing-tag pc-badge-cash"><i class="fa-solid fa-money-bill-wave"></i> نقدي</span>`
              : `<span class="pc-billing-tag pc-badge-direct" title="${safeIns}"><i class="fa-solid fa-file-contract"></i> كشف ${safeIns}</span>`;
          } else {
            if (s.payType === 'cash') {
              billingBadge = `<span class="pc-billing-tag pc-badge-cash"><i class="fa-solid fa-money-bill-wave"></i> نقدي</span>`;
            } else if (s.contractType === 'direct') {
              billingBadge = `<span class="pc-billing-tag pc-badge-direct" title="${safeIns}"><i class="fa-solid fa-file-contract"></i> ${safeIns}</span>`;
            } else {
              billingBadge = `<span class="pc-billing-tag pc-badge-indirect" title="${safeIns}"><i class="fa-solid fa-handshake"></i> ${safeIns}</span>`;
            }
          }

          const partsCount = s.bodyPartsCount || (Array.isArray(s.bodyParts) ? s.bodyParts.length : 1);
          const safeCount = isExam
            ? '<span style="color: var(--primary); font-weight: 700;"><i class="fa-solid fa-stethoscope"></i> كشف</span>'
            : `<span><i class="fa-solid fa-bone text-primary"></i> ${toArabicDigits(partsCount)} أعضاء</span>`;

          const safeParts = Array.isArray(s.bodyParts)
            ? s.bodyParts.map(b => escapeHTML(b)).join(' ▪ ')
            : escapeHTML((s.bodyParts || '').replace(/ • /g, ' ▪ ').replace(/، /g, ' ▪ '));

          return `
            <div class="hero-styled-card hero-patient-card session-card" data-session-id="${safeId}">
              <!-- 1. Header: Patient Name & Avatar on Right, Amount & Billing Capsule on Left -->
              <div class="pc-row-name-company">
                <div class="pc-name-avatar-wrap">
                  <span class="pc-avatar-icon ${avatarClass}">
                    <i class="${genderIcon}"></i>
                  </span>
                  <span class="pc-name-title" onclick="app.openPatientClinicalSheet('${safePid}')" title="اضغط لفتح الشيت الطبي">${safePatient}</span>
                </div>
                <div class="pc-billing-wrap" style="display: flex; align-items: center; gap: 8px;">
                  <span class="session-amount-pill">${safeAmount} <small>ج.م</small></span>
                  ${billingBadge}
                </div>
              </div>

              <!-- 2. Demographics Line: Doctor, Time, Session Count -->
              <div class="pc-demographics-line">
                <span class="pc-demo-item"><i class="fa-solid fa-user-doctor text-primary"></i> <span>${safeDoc}</span></span>
                <span class="pc-demo-sep">•</span>
                <span class="pc-demo-item"><i class="fa-regular fa-clock"></i> <span>${safeRecAt}</span></span>
                <span class="pc-demo-sep">•</span>
                <span class="pc-demo-item">${safeCount}</span>
              </div>

              <!-- 3. Notes or Treated Area if present -->
              ${(!isExam && safeParts) ? `
                <div class="pc-condition-strip">
                  <i class="fa-solid fa-bone" style="color: var(--primary);"></i>
                  <span class="pc-condition-text">${safeParts}</span>
                </div>
              ` : ''}

              ${s.notes ? `
                <div class="pc-condition-strip" style="background: rgba(255, 255, 255, 0.02); font-size: 0.78rem;">
                  <i class="fa-regular fa-comment-dots" style="color: var(--text-muted);"></i>
                  <span class="pc-condition-text" style="color: var(--text-muted);">${escapeHTML(s.notes)}</span>
                </div>
              ` : ''}

              <!-- 4. Footer Quick Action -->
              <div class="pc-footer-row pc-utility-row" style="margin-top: 6px; padding-top: 6px; border-top: 1px dashed var(--border-color); display: flex; justify-content: space-between; align-items: center;">
                <button type="button" class="btn btn-outline btn-sm" onclick="app.openPatientClinicalSheet('${safePid}')" style="border-radius: 8px; font-size: 0.76rem; padding: 4px 10px; font-weight: 700; display: inline-flex; align-items: center; gap: 5px;">
                  <i class="fa-solid fa-file-waveform"></i> <span>الشيت الطبي</span>
                </button>
                <button type="button" class="btn btn-outline btn-sm" onclick="app.switchView('sessions')" style="border-radius: 8px; font-size: 0.76rem; padding: 4px 10px; font-weight: 700; display: inline-flex; align-items: center; gap: 5px;">
                  <i class="fa-solid fa-arrow-left"></i> <span>شاشة الجلسات</span>
                </button>
              </div>
            </div>
          `;
        }).join('');
      }
    }
    // Render Admin Analytics Cockpit (if user is admin)
    if (auth.getCurrentUser()?.role === 'admin') {
      this.loadAdminDashboardAnalytics().catch(err => console.warn('Admin analytics notice:', err.message));
    }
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
      countDisplay.textContent = `تم اختيار ${toArabicDigits(this._tempAdminIncomeMonths.length)} من ٦`;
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
            this.app?.showToast?.('الحد الأقصى للمقارنة هو ٦ شهور', 'warning');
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
          span.textContent = 'آخر ٦ شهور';
        } else if (this.adminIncomeSelectedMonths.length === 3) {
          span.textContent = 'آخر ٣ شهور';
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

  calculateMonthDoctorsSalaries(monthSessions, docList, patientMap, directorName = null) {
    if (!Array.isArray(monthSessions) || monthSessions.length === 0) return 0;
    const doctors = Array.from(new Set(
      monthSessions
        .map(s => s.doctor)
        .filter(d => d && d.trim() !== '' && d !== 'طبيب المركز' && d !== 'الكل')
    ));

    let totalSalaries = 0;
    doctors.forEach(doc => {
      const cleanDoc = cleanDoctorName(doc);
      const docObj = (docList || []).find(d =>
        (d.name && d.name.trim() === doc.trim()) ||
        (d.name && cleanDoctorName(d.name) === cleanDoc)
      );

      const isExaminingDoc = isDoctorExamining(doc, docObj);

      const docSessions = monthSessions.filter(s =>
        (s.doctor === doc || (s.doctor && s.doctor.trim() === doc.trim())) ||
        (s.doctor && cleanDoctorName(s.doctor) === cleanDoc) ||
        (docObj && s.doctorUid === docObj.uid)
      );

      const regRate = db.resolveDoctorRate(docObj, 'regular');
      const scolRate = db.resolveDoctorRate(docObj, 'scoliosis');
      const hemiRate = db.resolveDoctorRate(docObj, 'hemiplegia');
      const quadRate = db.resolveDoctorRate(docObj, 'quadriplegia');
      const specRate = db.resolveDoctorRate(docObj, 'special');

      let docTotalSalary = 0;
      docSessions.forEach(s => {
        if (s.entryType === 'examination') {
          if (isExaminingDoc) {
            const examRate = (docObj && typeof docObj.examinationRate === 'number')
              ? docObj.examinationRate
              : (docObj?.rates && typeof docObj.rates.examinationRate === 'number' ? docObj.rates.examinationRate : 0);
            docTotalSalary += examRate;
          }
          return;
        }
        const patient = patientMap.get(s.patientId) || patientMap.get((s.patientName || '').trim());
        docTotalSalary += db.calculateDoctorSessionDues(docObj, s, patient);
      });

      totalSalaries += docTotalSalary;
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
      <div class="days-chart-outer-container">
        <button type="button" class="days-nav-btn days-nav-prev" id="btn-admin-days-prev" aria-label="الأيام السابقة" title="عرض الأيام السابقة (بداية الشهر)">
          <i class="fa-solid fa-chevron-right"></i>
        </button>

        <div class="days-chart-scroll-wrapper" id="admin-days-scroll-wrapper">
          <div class="days-chart-grid-monthly days-chart-grid">
            ${colsHtml}
          </div>
        </div>

        <button type="button" class="days-nav-btn days-nav-next" id="btn-admin-days-next" aria-label="الأيام التالية" title="عرض الأيام التالية (نهاية الشهر)">
          <i class="fa-solid fa-chevron-left"></i>
        </button>
      </div>
      <div class="days-summary-footer">
        <span>إجمالي جلسات الشهر: <strong>${toArabicDigits(totalMonthSessions)}</strong></span>
        ${peakText}
      </div>
    `;

    const todayCol = container.querySelector('.chart-day-col.is-today');
    if (todayCol) {
      setTimeout(() => {
        todayCol.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
      }, 100);
    }

    this.initDaysChartInteractiveScroll(container);
  }

  initDaysChartInteractiveScroll(container) {
    if (!container) return;
    const wrapper = container.querySelector('#admin-days-scroll-wrapper');
    const prevBtn = container.querySelector('#btn-admin-days-prev');
    const nextBtn = container.querySelector('#btn-admin-days-next');
    if (!wrapper) return;

    if (typeof this._cleanupDaysChartScroll === 'function') {
      try { this._cleanupDaysChartScroll(); } catch (_) {}
      this._cleanupDaysChartScroll = null;
    }

    const updateNavState = () => {
      const maxScroll = wrapper.scrollWidth - wrapper.clientWidth;
      if (maxScroll <= 10) {
        if (prevBtn) prevBtn.style.display = 'none';
        if (nextBtn) nextBtn.style.display = 'none';
        return;
      }
      if (prevBtn) prevBtn.style.display = 'flex';
      if (nextBtn) nextBtn.style.display = 'flex';

      const current = Math.abs(wrapper.scrollLeft);
      if (prevBtn) {
        prevBtn.disabled = current <= 5;
        prevBtn.style.opacity = current <= 5 ? '0.35' : '0.95';
      }
      if (nextBtn) {
        nextBtn.disabled = current >= (maxScroll - 5);
        nextBtn.style.opacity = current >= (maxScroll - 5) ? '0.35' : '0.95';
      }
    };

    const scrollChart = (delta) => {
      const prev = wrapper.scrollLeft;
      wrapper.scrollBy({ left: delta, behavior: 'smooth' });
      setTimeout(() => {
        if (wrapper.scrollLeft === prev) {
          wrapper.scrollBy({ left: -delta, behavior: 'smooth' });
        }
        updateNavState();
      }, 60);
    };

    // 1. Navigation Buttons (Arrows)
    if (prevBtn) {
      prevBtn.addEventListener('click', (e) => {
        e.preventDefault();
        const step = Math.max(wrapper.clientWidth * 0.65, 280);
        scrollChart(step);
      });
    }

    if (nextBtn) {
      nextBtn.addEventListener('click', (e) => {
        e.preventDefault();
        const step = Math.max(wrapper.clientWidth * 0.65, 280);
        scrollChart(-step);
      });
    }

    // 2. Mouse Wheel Horizontal Scrolling
    const onWheel = (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        const prev = wrapper.scrollLeft;
        wrapper.scrollLeft -= e.deltaY;
        if (wrapper.scrollLeft === prev) {
          wrapper.scrollLeft += e.deltaY;
        }
        updateNavState();
      }
    };
    wrapper.addEventListener('wheel', onWheel, { passive: false });

    // 3. Click & Drag to Scroll (Mouse Drag)
    let isDown = false;
    let startX = 0;
    let scrollStart = 0;
    let hasDragged = false;

    const onMouseDown = (e) => {
      if (e.button !== 0) return;
      isDown = true;
      hasDragged = false;
      wrapper.classList.add('is-dragging');
      startX = e.pageX;
      scrollStart = wrapper.scrollLeft;
    };

    const onMouseMove = (e) => {
      if (!isDown) return;
      const walk = e.pageX - startX;
      if (Math.abs(walk) > 4) {
        hasDragged = true;
      }
      wrapper.scrollLeft = scrollStart + walk;
      updateNavState();
    };

    const onMouseUp = () => {
      if (isDown) {
        isDown = false;
        wrapper.classList.remove('is-dragging');
        updateNavState();
      }
    };

    const onClickCapture = (e) => {
      if (hasDragged) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    wrapper.addEventListener('mousedown', onMouseDown);
    wrapper.addEventListener('click', onClickCapture, true);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);

    const onScroll = () => {
      updateNavState();
    };
    wrapper.addEventListener('scroll', onScroll, { passive: true });

    setTimeout(updateNavState, 150);
    setTimeout(updateNavState, 450);

    this._cleanupDaysChartScroll = () => {
      wrapper.removeEventListener('wheel', onWheel);
      wrapper.removeEventListener('mousedown', onMouseDown);
      wrapper.removeEventListener('click', onClickCapture, true);
      wrapper.removeEventListener('scroll', onScroll);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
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

    let docList = [];
    let patients = [];
    try {
      [docList, patients] = await Promise.all([
        db.getUsers ? db.getUsers() : [],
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
        const totalDoctorSalaries = this.calculateMonthDoctorsSalaries(validSessions, docList, patientMap);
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
      const cleanDoc = cleanDoctorName(docName);
      const docObj = (docList || []).find(d =>
        (d.name && d.name.trim() === docName) ||
        (d.name && cleanDoctorName(d.name) === cleanDoc)
      );

      const isExaminingDoc = isDoctorExamining(docName, docObj);

      const docSessions = (monthSessions || []).filter(s =>
        (s.doctor === docName || (s.doctor && s.doctor.trim() === docName)) ||
        (s.doctor && cleanDoctorName(s.doctor) === cleanDoc) ||
        (docObj && s.doctorUid === docObj.uid)
      );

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
  // ================= 2. MONTHLY REPORT =================
  renderMonthlySkeleton() {
    const docTbody = document.getElementById('monthly-doctors-tbody');
    const docMob = document.getElementById('monthly-doctors-mobile-cards');
    const summaryTbody = document.getElementById('monthly-financial-summary-tbody');
    const profitDisplay = document.getElementById('monthly-net-profit-display');

    if (profitDisplay) {
      profitDisplay.innerHTML = '<span class="skeleton-shimmer skeleton-line skeleton-profit-shimmer"></span>';
    }

    if (docTbody) {
      docTbody.innerHTML = Array.from({ length: 4 }).map(() => `
        <tr>
          <td class="skeleton-cell-pad"><div class="skeleton-shimmer skeleton-line sk-w-70 sk-h-14"></div></td>
          <td class="skeleton-cell-pad"><div class="skeleton-shimmer skeleton-line sk-w-50 sk-h-14 sk-mx-auto"></div></td>
          <td class="skeleton-cell-pad"><div class="skeleton-shimmer skeleton-line sk-w-50 sk-h-14 sk-mx-auto"></div></td>
          <td class="skeleton-cell-pad"><div class="skeleton-shimmer skeleton-line sk-w-60 sk-h-14 sk-mx-auto"></div></td>
          <td class="skeleton-cell-pad"><div class="skeleton-shimmer skeleton-line sk-w-40 sk-h-14 sk-mx-auto"></div></td>
        </tr>
      `).join('');
    }

    if (docMob) {
      docMob.innerHTML = Array.from({ length: 3 }).map(() => `
        <div class="hero-styled-card skeleton-card sk-cockpit-card mb-3">
          <div class="sk-doc-mob-top">
            <div class="skeleton-shimmer skeleton-line sk-w-130 sk-h-16"></div>
            <div class="skeleton-shimmer skeleton-badge sk-w-badge"></div>
          </div>
          <div class="sk-doc-mob-row">
            <div class="skeleton-shimmer skeleton-line sk-w-45 sk-h-12"></div>
            <div class="skeleton-shimmer skeleton-line sk-w-45 sk-h-12"></div>
          </div>
          <div class="skeleton-shimmer skeleton-line sk-w-100 sk-h-8"></div>
        </div>
      `).join('');
    }

    const summaryMob = document.getElementById('monthly-financial-summary-mobile');
    if (summaryTbody) {
      summaryTbody.innerHTML = Array.from({ length: 3 }).map(() => `
        <tr>
          <td class="skeleton-cell-pad"><div class="skeleton-shimmer skeleton-line sk-w-20 sk-h-14 sk-mx-auto"></div></td>
          <td class="skeleton-cell-pad"><div class="skeleton-shimmer skeleton-line sk-w-65 sk-h-14"></div></td>
          <td class="skeleton-cell-pad"><div class="skeleton-shimmer skeleton-line sk-w-50 sk-h-14 sk-mx-auto"></div></td>
          <td class="skeleton-cell-pad"><div class="skeleton-shimmer skeleton-line sk-w-40 sk-h-14 sk-mx-auto"></div></td>
          <td class="skeleton-cell-pad"><div class="skeleton-shimmer skeleton-line sk-w-30 sk-h-14 sk-mx-auto"></div></td>
        </tr>
      `).join('');
    }

    if (summaryMob) {
      summaryMob.innerHTML = `
        <div class="sk-summary-grid">
          <div class="hero-styled-card skeleton-card sk-cockpit-card sk-h-85"><div class="skeleton-shimmer skeleton-line sk-w-80 sk-h-20 sk-mx-auto"></div></div>
          <div class="hero-styled-card skeleton-card sk-cockpit-card sk-h-85"><div class="skeleton-shimmer skeleton-line sk-w-80 sk-h-20 sk-mx-auto"></div></div>
        </div>
        <div class="hero-styled-card skeleton-card sk-cockpit-card sk-h-110"><div class="skeleton-shimmer skeleton-line sk-w-90 sk-h-30 sk-mx-auto"></div></div>
      `;
    }
  }

  async loadMonthlyReport() {
    this.renderMonthlySkeleton();
    const rawSessions = await db.getSessions(this.currentMonth);
    // Exclude home visits strictly from monthly clinic report as requested
    const allSessions = (rawSessions || []).filter(s =>
      s.status !== 'cancelled' &&
      !s.isHomeVisit &&
      s.visitType !== 'home'
    );
    const allExpenses = await db.getExpenses(this.currentMonth);
    const rawDoctors = await db.getDoctors();
    const docList = (typeof db.getDoctorsList === 'function') ? await db.getDoctorsList(false) : [];
    const unsortedDoctors = Array.from(new Set(rawDoctors.map(d => (d || '').trim().replace(/\s+/g, ' ')))).filter(Boolean);
    const doctors = sortDoctorNamesByRank(unsortedDoctors, docList);
    const allPatients = (typeof db.getPatients === 'function') ? await db.getPatients() : [];
    const patientMap = new Map();
    allPatients.forEach(p => {
      if (p.id) patientMap.set(p.id, p);
      if (p.name) patientMap.set(p.name.trim(), p);
    });

    const monthSettlements = await db.getInsuranceSettlements(null, this.currentMonth);
    const totalPatients = allSessions.length;
    const _totalClinicSessions = allSessions.reduce((acc, s) => {
      if (s.entryType === 'examination') return acc + 1;
      return acc + (s.bodyPartsCount || 1);
    }, 0);
    const totalSessionsIncome = allSessions.reduce((acc, curr) => acc + (parseFloat(curr.amountPaid) || 0), 0);
    const totalSettlementsNet = monthSettlements.reduce((acc, s) => acc + (parseFloat(s.netAmount) || 0), 0);
    const totalSettlementsDeductions = monthSettlements.reduce((acc, s) => acc + (parseFloat(s.deductions) || 0), 0);
    // Calculate Doctor Performance & Salaries upfront so it is available for tables, expenses & summary
    let totalAllDoctorsSalaries = 0;
    const doctorStats = doctors.map(doc => {
      const cleanDoc = cleanDoctorName(doc);
      const docObj = (docList || []).find(d =>
        (d.name && d.name.trim() === doc.trim()) ||
        (d.name && cleanDoctorName(d.name) === cleanDoc)
      );

      const docSessions = allSessions.filter(s =>
        (s.doctor === doc || (s.doctor && s.doctor.trim() === doc.trim())) ||
        (s.doctor && cleanDoctorName(s.doctor) === cleanDoc) ||
        (docObj && s.doctorUid && s.doctorUid === docObj.uid)
      );

      const isExaminingDoc = isDoctorExamining(doc, docObj);

      const sessionsCount = docSessions.filter(s => {
        if (s.entryType === 'examination') return !isExaminingDoc;
        return true;
      }).reduce((acc, s) => acc + (s.bodyPartsCount || (Array.isArray(s.bodyParts) && s.bodyParts.length) || 1), 0);

      const examsCount = isExaminingDoc
        ? docSessions.filter(s => s.entryType === 'examination').length
        : 0;

      const cashPatientIds = new Set(docSessions.filter(s => s.payType === 'cash').map(s => s.patientId || s.patientName));
      const insPatientIds = new Set(docSessions.filter(s => s.payType !== 'cash').map(s => s.patientId || s.patientName));
      const cashPatients = cashPatientIds.size;
      const insPatients = insPatientIds.size;

      let regCount = 0;
      let scolCount = 0;
      let hemiCount = 0;
      let quadCount = 0;
      let specCount = 0;

      docSessions.forEach(s => {
        if (s.entryType === 'examination' && isExaminingDoc) return;
        const count = s.bodyPartsCount || (Array.isArray(s.bodyParts) && s.bodyParts.length) || 1;

        const patient = patientMap.get(s.patientId) || patientMap.get((s.patientName || '').trim());
        let pType = (s.sessionPricingType || s.programType || '').toLowerCase().trim();

        // Fallback to patient's assigned program if session didn't explicitly store specialized program
        if (!pType || pType === 'regular') {
          if (patient) {
            const pProg = (patient.programType || patient.clinicalSheet?.programType || '').toLowerCase().trim();
            if (pProg && pProg !== 'regular') {
              pType = pProg;
            }
          }
        }

        // Fallback to diagnosis / affectedArea / notes
        if (!pType || pType === 'regular') {
          const diag = ((patient?.clinicalSheet?.diagnosis || '') + ' ' + (patient?.affectedArea || '') + ' ' + (s.notes || '')).toLowerCase();
          if (diag.includes('scoliosis') || diag.includes('اعوجاج') || diag.includes('جنف')) {
            pType = 'scoliosis';
          } else if (diag.includes('hemiplegia') || diag.includes('شلل نصفي') || diag.includes('جلطة')) {
            pType = 'hemiplegia';
          } else if (diag.includes('quadriplegia') || diag.includes('pediatric') || diag.includes('شلل رباعي') || diag.includes('أطفال') || diag.includes('ضمور')) {
            pType = 'quadriplegia';
          }
        }

        if (pType === 'pediatric') pType = 'quadriplegia';

        if (pType === 'scoliosis') scolCount += count;
        else if (pType === 'hemiplegia') hemiCount += count;
        else if (pType === 'quadriplegia') quadCount += count;
        else if (pType === 'special' || pType === 'custom_special') specCount += count;
        else regCount += count;
      });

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

      totalAllDoctorsSalaries += totalSalary;

      return {
        doc,
        docObj,
        sessionsCount,
        examsCount,
        cashPatients,
        insPatients,
        regCount,
        scolCount,
        hemiCount,
        quadCount,
        specCount,
        totalSalary
      };
    });

    const totalIncome = totalSessionsIncome + totalSettlementsNet;
    const recordedExpenses = allExpenses.reduce((acc, curr) => acc + (parseFloat(curr.amount) || 0), 0);
    const totalExpenses = recordedExpenses + totalAllDoctorsSalaries;
    const netProfit = totalIncome - totalExpenses;

    // Update KPI UI
    const repPatients = document.getElementById('rep-total-patients');
    if (repPatients) repPatients.textContent = toArabicDigits(totalPatients);
    const repCash = document.getElementById('rep-total-cash');
    if (repCash) repCash.textContent = formatCurrencyArabic(totalIncome);
    const repExp = document.getElementById('rep-total-expenses');
    if (repExp) repExp.textContent = formatCurrencyArabic(totalExpenses);
    
    const netCashEl = document.getElementById('rep-net-cash');
    if (netCashEl) {
      netCashEl.textContent = formatCurrencyArabic(netProfit);
      netCashEl.style.color = netProfit >= 0 ? 'var(--success)' : 'var(--danger)';
    }

    // Update Monthly Operating Profit Glance Cockpit (v1.4.48)
    const marginPct = totalIncome > 0 ? ((netProfit / totalIncome) * 100).toFixed(1) : 0;
    const mProfitEl = document.getElementById('monthly-net-profit-display');
    const mCalcEl = document.getElementById('monthly-calc-breakdown');
    const mMarginPct = document.getElementById('monthly-margin-pct');
    const mCashVal = document.getElementById('monthly-cash-income-val');
    const mSetVal = document.getElementById('monthly-settlements-income-val');
    const mExpVal = document.getElementById('monthly-total-expenses-val');
    const mPill = document.getElementById('monthly-margin-status-pill');

    if (mProfitEl) {
      mProfitEl.textContent = formatCurrencyArabic(netProfit);
      mProfitEl.style.color = netProfit >= 0 ? 'var(--success)' : 'var(--danger)';
    }
    if (mCalcEl) {
      mCalcEl.textContent = `المقبوضات والتحصيلات (${formatCurrencyArabic(totalIncome)}) − المصروفات (${formatCurrencyArabic(totalExpenses)})`;
    }
    if (mMarginPct) {
      mMarginPct.textContent = `هامش التشغيل: ${toArabicDigits(marginPct)}%`;
    }
    if (mPill) {
      if (netProfit >= 0) {
        mPill.style.background = 'rgba(16, 185, 129, 0.12)';
        mPill.style.color = 'var(--success)';
        mPill.style.borderColor = 'rgba(16, 185, 129, 0.25)';
      } else {
        mPill.style.background = 'rgba(239, 68, 68, 0.12)';
        mPill.style.color = 'var(--danger)';
        mPill.style.borderColor = 'rgba(239, 68, 68, 0.25)';
      }
    }
    if (mCashVal) mCashVal.textContent = formatCurrencyArabic(totalSessionsIncome);
    if (mSetVal) mSetVal.textContent = formatCurrencyArabic(totalSettlementsNet);
    if (mExpVal) mExpVal.textContent = formatCurrencyArabic(totalExpenses);

    // Render Monthly Settlements Table
    const mSetTbody = document.getElementById('monthly-settlements-tbody');
    const mSetBadge = document.getElementById('monthly-settlements-total-badge');
    const mSetCard = document.getElementById('card-monthly-settlements');
    if (mSetCard) {
      if (monthSettlements.length === 0) {
        mSetCard.style.display = 'none';
        mSetCard.classList.add('no-print');
      } else {
        mSetCard.style.display = 'block';
        mSetCard.classList.remove('no-print');
      }
    }
    if (mSetBadge) {
      mSetBadge.textContent = `صافي: ${formatCurrencyArabic(totalSettlementsNet)} ${totalSettlementsDeductions > 0 ? `(استقطاعات: ${formatCurrencyArabic(totalSettlementsDeductions)})` : ''}`;
    }

    const mSetMob = document.getElementById('monthly-settlements-mobile-cards');
    if (mSetTbody) {
      if (monthSettlements.length === 0) {
        mSetTbody.innerHTML = `<tr><td colspan="9" class="expenses-table-empty-cell">لا توجد تحصيلات مطالبات مسجلة لهذا الشهر حتى الآن.</td></tr>`;
        if (mSetMob) mSetMob.innerHTML = `<div class="expenses-compact-empty">لا توجد تحصيلات مطالبات مسجلة لهذا الشهر حتى الآن.</div>`;
      } else {
        const canDel = RolesManager.canDeleteFinance(auth.getCurrentUser());
        mSetTbody.innerHTML = monthSettlements.map(s => `
          <tr>
            <td class="col-center-bold" style="text-align: center;">${escapeHTML(toArabicDate(s.settlementDate || '-'))}</td>
            <td class="col-session-patient">${escapeHTML(s.companyName)}</td>
            <td class="col-center-meta" style="text-align: center;">${escapeHTML(toArabicDigits(s.claimPeriod || '-'))}</td>
            <td class="col-center-bold" style="text-align: center;">${formatCurrencyArabic(parseFloat(s.grossAmount) || 0)}</td>
            <td class="col-center-meta" style="text-align: center;">
              ${(parseFloat(s.deductions) || 0) > 0 ? `${formatCurrencyArabic(parseFloat(s.deductions) || 0)} (${escapeHTML(s.deductionReason || '')})` : '-'}
            </td>
            <td class="col-center-bold" style="text-align: center;">${formatCurrencyArabic(parseFloat(s.netAmount) || 0)}</td>
            <td class="text-center">
              <span class="badge ${s.paymentMethod === 'cash' ? 'badge-cash' : 'badge-direct'}">
                <i class="fa-solid ${s.paymentMethod === 'cash' ? 'fa-money-bill-wave' : 'fa-building-columns'}"></i>
                ${s.paymentMethod === 'cash' ? 'نقداً بالدرج' : 'تحويل بنكي / شيك'}
              </span>
            </td>
            <td class="no-print col-expense-meta text-center">${escapeHTML(s.recordedBy || '-')}</td>
            <td class="no-print text-center">
              ${canDel ? `
                <button type="button" class="btn btn-outline btn-sm btn-delete-record btn-delete-settlement" data-settlement-id="${s.id}" title="حذف حركة التحصيل">
                  <i class="fa-solid fa-trash"></i>
                </button>
              ` : '-'}
            </td>
          </tr>
        `).join('');

        if (mSetMob) {
          mSetMob.innerHTML = monthSettlements.map(s => {
            const safeComp = escapeHTML(s.companyName);
            const safePeriod = escapeHTML(toArabicDigits(s.claimPeriod || '-'));
            const gross = formatCurrencyArabic(parseFloat(s.grossAmount) || 0);
            const ded = parseFloat(s.deductions) || 0;
            const net = formatCurrencyArabic(parseFloat(s.netAmount) || 0);
            const isCash = s.paymentMethod === 'cash';
            const payBadge = isCash
              ? `<span class="badge badge-cash"><i class="fa-solid fa-money-bill-wave"></i> نقداً بالدرج</span>`
              : `<span class="badge badge-direct"><i class="fa-solid fa-building-columns"></i> تحويل بنكي</span>`;

            return `
              <div class="hero-styled-card fin-settlement-card">
                <div class="hsc-top">
                  <div class="hsc-patient-meta">
                    <div class="hsc-avatar fin-settlement-avatar">
                      <i class="fa-solid fa-receipt"></i>
                    </div>
                    <div class="hsc-name-box">
                      <span class="hsc-patient-name">${safeComp}</span>
                      <span class="hsc-doc-sub"><i class="fa-solid fa-calendar-day"></i> ${escapeHTML(toArabicDate(s.settlementDate || ''))} • ${safePeriod}</span>
                    </div>
                  </div>
                  <div class="hsc-amount-box">
                    <span class="hsc-amount-val fin-settlement-amount-val">${net}</span>
                  </div>
                </div>

                <div class="hsc-badges-row">
                  ${payBadge}
                  ${ded > 0 ? `<span class="badge badge-danger"><i class="fa-solid fa-tag"></i> خصم: ${formatCurrencyArabic(ded)}</span>` : ''}
                </div>

                <div class="hsc-divider"></div>

                <div class="fin-settlement-meta-row">
                  <div>الأصلي: <strong>${gross}</strong> • المسجل: ${escapeHTML(s.recordedBy || '-')}</div>
                  ${canDel ? `
                    <button type="button" class="btn btn-outline btn-sm btn-delete-record btn-delete-settlement" data-settlement-id="${s.id}">
                      <i class="fa-solid fa-trash"></i> حذف
                    </button>
                  ` : ''}
                </div>
              </div>
            `;
          }).join('');
        }
      }
    }

    // A. Doctors Breakdown Table (Monthly)
    const docTbody = document.getElementById('monthly-doctors-tbody');
    const docMob = document.getElementById('monthly-doctors-mobile-cards');

    if (docTbody) {
      if (doctors.length === 0 || totalPatients === 0) {
        docTbody.innerHTML = '<tr><td colspan="5" class="expenses-table-empty-cell">لا توجد بيانات جلسات مسجلة لهذا الشهر.</td></tr>';
      } else {
        const rowsHTML = doctorStats.map(stat => {
          const safeDoc = escapeHTML(formatDoctorName(stat.doc));
          return `
            <tr>
              <td class="col-session-doctor"><i class="fa-solid fa-user-doctor text-primary ms-1"></i> ${safeDoc}</td>
              <td class="col-center-bold" style="text-align: center;"><bdi dir="rtl">${toArabicDigits(stat.sessionsCount)} / ${toArabicDigits(stat.examsCount)}</bdi></td>
              <td class="col-center-bold" style="text-align: center;"><bdi dir="rtl">${toArabicDigits(stat.cashPatients)} / ${toArabicDigits(stat.insPatients)}</bdi></td>
              <td class="col-center-bold" style="text-align: center;"><bdi dir="rtl">${toArabicDigits(stat.regCount + stat.specCount)} / ${toArabicDigits(stat.scolCount)} / ${toArabicDigits(stat.hemiCount)} / ${toArabicDigits(stat.quadCount)}</bdi></td>
              <td class="col-center-bold text-success" style="text-align: center; font-weight: 800; font-size: 10pt;">${formatArabicNumber(stat.totalSalary)}</td>
            </tr>
          `;
        }).join('');

        const totalRowHTML = `
          <tr class="total-row fin-doc-total-row">
            <td colspan="4" class="fin-doc-total-label" style="text-align: right; font-weight: 800;">مجموع رواتب الاطباء</td>
            <td class="fin-doc-total-val text-success" style="text-align: center; font-weight: 900; font-size: 10.5pt;">${formatArabicNumber(totalAllDoctorsSalaries)}</td>
          </tr>
        `;

        docTbody.innerHTML = rowsHTML + totalRowHTML;
      }
    }

    if (docMob) {
      if (doctors.length === 0 || totalPatients === 0) {
        docMob.innerHTML = `
          <div class="expenses-mobile-empty-card">
            <i class="fa-solid fa-user-doctor expenses-empty-icon text-primary"></i>
            <div class="expenses-empty-title">لا توجد جلسات مسجلة للأطباء في هذا الشهر حتى الآن</div>
            <div class="expenses-empty-hint">ستظهر إحصائية ورواتب الأطباء فور تسجيل أول جلسة بالشهر</div>
          </div>
        `;
      } else {
        const cardsHTML = doctors.map((doc, index) => {
          const cleanDoc = cleanDoctorName(doc);
          const docObj = (docList || []).find(d =>
            (d.name && d.name.trim() === doc.trim()) ||
            (d.name && cleanDoctorName(d.name) === cleanDoc)
          );
          const docSessions = allSessions.filter(s =>
            s.doctor === doc ||
            (s.doctor && cleanDoctorName(s.doctor) === cleanDoc) ||
            (docObj && s.doctorUid && s.doctorUid === docObj.uid)
          );
          const isExaminingDoc = isDoctorExamining(doc, docObj);

          const sessionsCount = docSessions.filter(s => {
            if (s.entryType === 'examination') return !isExaminingDoc;
            return true;
          }).reduce((acc, s) => acc + (s.bodyPartsCount || (Array.isArray(s.bodyParts) && s.bodyParts.length) || 1), 0);

          const examsCount = isExaminingDoc
            ? docSessions.filter(s => s.entryType === 'examination').length
            : 0;

          let regCount = 0, scolCount = 0, hemiCount = 0, quadCount = 0, specCount = 0;
          docSessions.forEach(s => {
            if (s.entryType === 'examination' && isExaminingDoc) return;
            const count = s.bodyPartsCount || (Array.isArray(s.bodyParts) && s.bodyParts.length) || 1;
            const patient = patientMap.get(s.patientId) || patientMap.get((s.patientName || '').trim());
            let pType = (s.sessionPricingType || s.programType || '').toLowerCase().trim();

            if (!pType || pType === 'regular') {
              if (patient) {
                const pProg = (patient.programType || patient.clinicalSheet?.programType || '').toLowerCase().trim();
                if (pProg && pProg !== 'regular') pType = pProg;
              }
            }

            if (!pType || pType === 'regular') {
              const diag = ((patient?.clinicalSheet?.diagnosis || '') + ' ' + (patient?.affectedArea || '') + ' ' + (s.notes || '')).toLowerCase();
              if (diag.includes('scoliosis') || diag.includes('اعوجاج') || diag.includes('جنف')) {
                pType = 'scoliosis';
              } else if (diag.includes('hemiplegia') || diag.includes('شلل نصفي') || diag.includes('جلطة')) {
                pType = 'hemiplegia';
              } else if (diag.includes('quadriplegia') || diag.includes('pediatric') || diag.includes('شلل رباعي') || diag.includes('أطفال') || diag.includes('ضمور')) {
                pType = 'quadriplegia';
              }
            }

            if (pType === 'pediatric') pType = 'quadriplegia';

            if (pType === 'scoliosis') scolCount += count;
            else if (pType === 'hemiplegia') hemiCount += count;
            else if (pType === 'quadriplegia') quadCount += count;
            else if (pType === 'special' || pType === 'custom_special') specCount += count;
            else regCount += count;
          });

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
          const safeDoc = escapeHTML(formatDoctorName(doc));

          return `
            <div class="hero-styled-card doc-stack-card ${index === 0 ? 'is-active-card' : 'is-peeking-card'}" data-stack-index="${index}">
              <div class="doc-stack-top-row">
                <div class="doc-stack-doc-info">
                  <div class="hsc-avatar doc-stack-avatar">
                    <i class="fa-solid fa-user-doctor"></i>
                  </div>
                  <div>
                    <div class="doc-stack-doc-name">${safeDoc}</div>
                    <div class="doc-stack-doc-sub">إحصائية وراتب الشهر</div>
                  </div>
                </div>
                <span class="badge badge-success doc-stack-badge-pill">
                  ${formatCurrencyArabic(totalSalary)}
                </span>
              </div>
              <div class="hsc-divider"></div>
              <div class="doc-stack-stats-grid">
                <div class="doc-stack-stat-box">
                  <div class="doc-stack-stat-label">جلسات / كشوفات</div>
                  <div class="doc-stack-stat-val">
                    <span class="doc-stat-flex-val"><span>${toArabicDigits(sessionsCount)}</span><span>/</span><span>${toArabicDigits(examsCount)}</span></span>
                  </div>
                </div>
                <div class="doc-stack-stat-box">
                  <div class="doc-stack-stat-label">نوع الجلسات</div>
                  <div class="doc-stack-stat-val">
                    <span class="doc-stat-flex-val"><span class="text-primary">عام: ${toArabicDigits(regCount)}</span><span>•</span><span class="text-warning">خاص: ${toArabicDigits(scolCount + hemiCount + quadCount + specCount)}</span></span>
                  </div>
                </div>
              </div>
              <div class="doc-special-details-pill">
                <span class="fw-bold">تفاصيل الخاصة:</span> ${toArabicDigits(scolCount)} Scoliosis • ${toArabicDigits(hemiCount)} Hemiplegia • ${toArabicDigits(quadCount)} Quadriplegia
              </div>
            </div>
          `;
        }).join('');

        const dotsHTML = doctors.map((_, i) => `<span class="doc-dot ${i === 0 ? 'active' : ''}" data-dot-index="${i}"></span>`).join('');

        docMob.innerHTML = `
          <div class="doc-stack-wrapper">
            <div class="doc-stack-header-bar">
              <span class="doc-stack-header-title">
                <i class="fa-solid fa-chart-pie text-primary ms-1"></i> ${toArabicDigits(doctors.length)} أطباء بالمركز
              </span>
              <div class="doc-stack-header-actions">
                ${doctors.length > 1 ? `
                  <span id="monthly-doc-stack-counter" class="doc-stack-counter">${toArabicDigits(1)} من ${toArabicDigits(doctors.length)}</span>
                  <button type="button" class="btn btn-outline btn-sm btn-doc-stack-toggle" id="btn-toggle-monthly-doc-stack" title="تبديل بين التراكم والقائمة">
                    <i class="fa-solid fa-list" id="icon-monthly-doc-stack-toggle"></i>
                  </button>
                ` : ''}
              </div>
            </div>
            <div class="doc-stack-container" id="monthly-doc-stack-container">
              ${cardsHTML}
            </div>
            ${doctors.length > 1 ? `
              <div class="doc-stack-nav-bar" id="monthly-doc-stack-nav-bar">
                <button type="button" class="doc-stack-nav-btn" id="btn-monthly-doc-stack-prev">
                  <i class="fa-solid fa-chevron-right"></i> السابق
                </button>
                <div class="doc-stack-dots" id="monthly-doc-stack-dots">
                  ${dotsHTML}
                </div>
                <button type="button" class="doc-stack-nav-btn" id="btn-monthly-doc-stack-next">
                  التالي <i class="fa-solid fa-chevron-left"></i>
                </button>
              </div>
            ` : ''}
          </div>
        `;

        this.initStackDeck('monthly-doc-stack');
      }
    }

    // B. Insurance & Cash Sessions Distribution Table
    const insTbody = document.getElementById('monthly-insurance-tbody');
    const insMob = document.getElementById('monthly-insurance-mobile-cards');

    let totalCashSessions = 0;
    let totalInsSessions = 0;

    allSessions.forEach(s => {
      const count = (s.entryType === 'examination') ? 1 : (s.bodyPartsCount || 1);
      if (s.payType === 'cash') {
        totalCashSessions += count;
      } else {
        totalInsSessions += count;
      }
    });

    if (insTbody) {
      insTbody.innerHTML = `
        <tr>
          <td class="ins-summary-td-cash" style="text-align: center; font-weight: 900; font-size: 1.15rem;">${toArabicDigits(totalCashSessions)}</td>
          <td class="ins-summary-td-ins" style="text-align: center; font-weight: 900; font-size: 1.15rem;">${toArabicDigits(totalInsSessions)}</td>
        </tr>
      `;
    }

    if (insMob) {
      insMob.innerHTML = `
        <div class="hero-styled-card fin-kpi-split-card">
          <div class="fin-kpi-sub-card cash">
            <div class="fin-kpi-sub-label"><i class="fa-solid fa-money-bill-wave text-success"></i> جلسات النقدي</div>
            <div class="fin-kpi-sub-val cash">${toArabicDigits(totalCashSessions)}</div>
          </div>
          <div class="fin-kpi-sub-card insurance">
            <div class="fin-kpi-sub-label"><i class="fa-solid fa-shield-halved text-primary"></i> جلسات التأمين</div>
            <div class="fin-kpi-sub-val insurance">${toArabicDigits(totalInsSessions)}</div>
          </div>
        </div>
      `;
    }

    // Render Monthly Expenses Breakdown by Category (v1.4.48)
    const mExpCatTbody = document.getElementById('monthly-expenses-categories-tbody');
    const mExpCatMob = document.getElementById('monthly-expenses-categories-mobile');
    const mExpCatBadge = document.getElementById('monthly-expense-categories-count-badge');

    const expCategories = {};
    allExpenses.forEach(e => {
      const cat = (e.title || 'مصروفات عامة').trim();
      if (!expCategories[cat]) {
        expCategories[cat] = { name: cat, count: 0, total: 0 };
      }
      expCategories[cat].count++;
      expCategories[cat].total += (parseFloat(e.amount) || 0);
    });

    if (totalAllDoctorsSalaries > 0) {
      const docsWithSal = doctorStats.filter(d => d.totalSalary > 0).length || doctors.length;
      expCategories['إجمالي راتب الاطباء'] = {
        name: 'إجمالي راتب الاطباء',
        count: docsWithSal,
        total: (expCategories['إجمالي راتب الاطباء']?.total || 0) + totalAllDoctorsSalaries
      };
    }

    const sortedCats = Object.values(expCategories).sort((a, b) => b.total - a.total);

    if (mExpCatBadge) {
      mExpCatBadge.textContent = `${toArabicDigits(sortedCats.length)} بنود • ${formatCurrencyArabic(totalExpenses)}`;
    }

    if (mExpCatTbody) {
      if (sortedCats.length === 0) {
        mExpCatTbody.innerHTML = `<tr><td colspan="5" class="expenses-table-empty-cell">لا توجد مصروفات مسجلة لهذا الشهر.</td></tr>`;
      } else {
        let expCatIdx = 1;
        mExpCatTbody.innerHTML = sortedCats.map(cat => {
          const pct = totalExpenses > 0 ? ((cat.total / totalExpenses) * 100).toFixed(1) : 0;
          return `
            <tr>
              <td class="col-center-bold" style="text-align: center;">${toArabicDigits(expCatIdx++)}</td>
              <td class="col-session-patient">${escapeHTML(cat.name)}</td>
              <td class="col-center-bold" style="text-align: center;">${toArabicDigits(cat.count)} حركات</td>
              <td class="col-center-bold text-danger" style="text-align: center; font-weight: 800;">${formatCurrencyArabic(cat.total)}</td>
              <td class="col-center-bold" style="text-align: center; font-weight: 800;">${toArabicDigits(pct)}%</td>
            </tr>
          `;
        }).join('');
      }
    }

    if (mExpCatMob) {
      if (sortedCats.length === 0) {
        mExpCatMob.innerHTML = `
          <div class="expenses-mobile-empty-card">
            <i class="fa-solid fa-receipt expenses-empty-icon text-danger"></i>
            <div class="expenses-empty-title">لا توجد مصروفات مسجلة لهذا الشهر حتى الآن</div>
          </div>
        `;
      } else {
        mExpCatMob.innerHTML = sortedCats.map(cat => {
          const pct = totalExpenses > 0 ? ((cat.total / totalExpenses) * 100).toFixed(1) : 0;
          return `
            <div class="hero-styled-card m-exp-cat-card">
              <div class="m-exp-cat-top">
                <div class="m-exp-cat-meta">
                  <div class="hsc-avatar m-exp-cat-avatar">
                    <i class="fa-solid fa-tag"></i>
                  </div>
                  <div class="m-exp-cat-title">${escapeHTML(cat.name)}</div>
                </div>
                <span class="badge badge-m-exp-amount">
                  ${formatCurrencyArabic(cat.total)}
                </span>
              </div>
              <div class="hsc-divider"></div>
              <div class="m-exp-cat-stats-row">
                <span class="text-muted">${toArabicDigits(cat.count)} حركات صرف مسجلة</span>
                <span class="fw-bold">${toArabicDigits(pct)}% من المصروفات</span>
              </div>
              <div class="m-exp-cat-progress-track">
                <div class="m-exp-cat-progress-bar" style="width: ${pct}%;"></div>
              </div>
            </div>
          `;
        }).join('');
      }
    }

    // D. Monthly Financial Summary Table (المقبوضات وصافي الدخل)
    const finSummaryTbody = document.getElementById('monthly-financial-summary-tbody');
    const finSummaryTfoot = document.getElementById('monthly-financial-summary-tfoot');
    if (finSummaryTbody) {
      const cashPct = totalIncome > 0 ? ((totalSessionsIncome / totalIncome) * 100).toFixed(1) : 0;
      const settlePct = totalIncome > 0 ? ((totalSettlementsNet / totalIncome) * 100).toFixed(1) : 0;

      const expPctVal = totalIncome > 0 ? ((totalExpenses / totalIncome) * 100).toFixed(1) : 0;
      finSummaryTbody.innerHTML = `
        <tr>
          <td class="col-session-idx" style="text-align: center;">${toArabicDigits(1)}</td>
          <td class="col-session-patient">إيرادات الجلسات والكشوفات</td>
          <td class="text-center" style="text-align: center;"><span class="badge badge-cash">نقداً بالخزينة (الدرج)</span></td>
          <td class="col-center-bold text-success" style="text-align: center; font-weight: 800;">${formatCurrencyArabic(totalSessionsIncome)}</td>
          <td class="col-center-bold" style="text-align: center; font-weight: 800;">${toArabicDigits(cashPct)}%</td>
        </tr>
        <tr>
          <td class="col-session-idx" style="text-align: center;">${toArabicDigits(2)}</td>
          <td class="col-session-patient">تحصيلات ومطالبات شركات التأمين</td>
          <td class="text-center" style="text-align: center;"><span class="badge badge-direct">تحويل بنكي / شيكات / درج</span></td>
          <td class="col-center-bold text-primary" style="text-align: center; font-weight: 800;">${formatCurrencyArabic(totalSettlementsNet)}</td>
          <td class="col-center-bold" style="text-align: center; font-weight: 800;">${toArabicDigits(settlePct)}%</td>
        </tr>
      `;

      if (finSummaryTfoot) {
        finSummaryTfoot.innerHTML = `
          <tr class="fin-summary-row-income">
            <td colspan="3" class="fin-summary-td-label" style="text-align: right; font-weight: 800;">إجمالي مقبوضات وتحصيلات المركز (الدخل العام)</td>
            <td class="fin-summary-td-amount text-success" style="text-align: center; font-weight: 900;">${formatCurrencyArabic(totalIncome)}</td>
            <td class="fin-summary-td-pct" style="text-align: center; font-weight: 800;">١٠٠%</td>
          </tr>
          <tr class="fin-summary-row-expense">
            <td colspan="3" class="fin-summary-td-label text-danger" style="text-align: right; font-weight: 800;">إجمالي المصروفات التشغيلية للشهر</td>
            <td class="fin-summary-td-amount text-danger" style="text-align: center; font-weight: 900;">-${formatCurrencyArabic(totalExpenses)}</td>
            <td class="fin-summary-td-pct text-danger" style="text-align: center; font-weight: 800;">${toArabicDigits(expPctVal)}%</td>
          </tr>
          <tr class="fin-summary-row-profit">
            <td colspan="3" class="fin-summary-td-label text-profit" style="text-align: right; font-weight: 900;">صافي الدخل التشغيلي للمركز (الأرباح)</td>
            <td class="fin-summary-td-amount text-profit" style="text-align: center; font-weight: 900;">${formatCurrencyArabic(netProfit)}</td>
            <td class="fin-summary-td-pct text-profit" style="text-align: center; font-weight: 800;">هامش: ${toArabicDigits(marginPct)}%</td>
          </tr>
        `;
      }

      const finSummaryMob = document.getElementById('monthly-financial-summary-mobile');
      if (finSummaryMob) {
        finSummaryMob.innerHTML = `
          <div class="fin-summary-mob-grid">
            <!-- 1. Cash Sessions Receipts -->
            <div class="hero-styled-card fin-kpi-sub-card cash text-center">
              <div class="fin-kpi-sub-label">
                <i class="fa-solid fa-money-bill-wave text-success"></i> إيرادات الجلسات
              </div>
              <div class="fin-kpi-sub-val cash">
                ${formatCurrencyArabic(totalSessionsIncome)}
              </div>
              <div class="fin-doc-shift-sub">
                <span class="badge badge-cash badge-sm">نقداً بالخزينة</span> • ${toArabicDigits(cashPct)}%
              </div>
            </div>

            <!-- 2. Insurance Claims Collections -->
            <div class="hero-styled-card fin-kpi-sub-card insurance text-center">
              <div class="fin-kpi-sub-label">
                <i class="fa-solid fa-file-invoice-dollar text-primary"></i> تحصيلات التأمين
              </div>
              <div class="fin-kpi-sub-val insurance">
                ${formatCurrencyArabic(totalSettlementsNet)}
              </div>
              <div class="fin-doc-shift-sub">
                <span class="badge badge-direct badge-sm">تحويلات/شيكات</span> • ${toArabicDigits(settlePct)}%
              </div>
            </div>
          </div>

          <!-- 3. Total Income, Expenses & Net Profit Summary Card -->
          <div class="hero-styled-card fin-summary-cockpit-card">
            <div class="fin-cockpit-row">
              <span class="fin-doc-breakdown-title text-main">إجمالي دخل وتحصيلات المركز:</span>
              <span class="fin-doc-breakdown-sub text-success">${formatCurrencyArabic(totalIncome)}</span>
            </div>
            <div class="fin-cockpit-row">
              <span class="fin-doc-breakdown-title text-danger">إجمالي المصروفات التشغيلية:</span>
              <span class="fin-doc-breakdown-sub text-danger">-${formatCurrencyArabic(totalExpenses)}</span>
            </div>

            <div class="hsc-divider"></div>

            <div class="fin-cockpit-profit-box">
              <div>
                <div class="fin-cockpit-profit-title">
                  <i class="fa-solid fa-chart-line"></i> صافي الدخل التشغيلي (الأرباح)
                </div>
                <div class="fin-cockpit-profit-sub">
                  هامش الربح التشغيلي: <strong>${toArabicDigits(marginPct)}%</strong>
                </div>
              </div>
              <div class="fin-cockpit-profit-val">
                ${formatCurrencyArabic(netProfit)}
              </div>
            </div>
          </div>
        `;
      }
    }

    const canDelFinance = RolesManager.canDeleteFinance(auth.getCurrentUser());

    // Monthly Expenses Mobile Cards (Compact List)
    const mExpCard = document.getElementById('card-monthly-expenses');
    if (mExpCard) {
      mExpCard.style.display = 'block';
    }
    const totalMExp = allExpenses.reduce((acc, curr) => acc + (parseFloat(curr.amount) || 0), 0);
    const mExpBadge = document.getElementById('monthly-expenses-count-badge');
    if (mExpBadge) {
      mExpBadge.textContent = allExpenses.length > 0
        ? `${toArabicDigits(allExpenses.length)} مصروفات • ${formatCurrencyArabic(totalMExp)}`
        : '٠ مصروفات';
    }

    const mExpMob = document.getElementById('monthly-expenses-mobile-cards');
    if (mExpMob) {
      if (allExpenses.length === 0) {
        mExpMob.innerHTML = `
          <div class="expenses-compact-list expenses-compact-empty">
            <i class="fa-solid fa-receipt expenses-empty-icon"></i>
            لا توجد مصروفات مسجلة لهذا الشهر.
          </div>
        `;
      } else {
        const hasMoreMExp = allExpenses.length > 5;
        mExpMob.innerHTML = `
          <div class="expenses-compact-list">
            <div class="expenses-header-summary">
              <span><i class="fa-solid fa-receipt"></i> ${toArabicDigits(allExpenses.length)} مصروفات مسجلة</span>
              <span class="expenses-total-amount">إجمالي: ${formatCurrencyArabic(totalMExp)}</span>
            </div>
            <div class="expenses-scroll-wrapper">
              ${allExpenses.map((e, idx) => `
                <div class="expense-row-item ${idx >= 5 ? 'expense-item-collapsed d-none' : ''}">
                  <div class="expense-row-right">
                    <div class="expense-avatar-icon">
                      <i class="fa-solid fa-receipt"></i>
                    </div>
                    <div class="expense-text-meta">
                      <div class="expense-title-text">${escapeHTML(e.title)}</div>
                      <div class="expense-sub-text">
                        <span><i class="fa-regular fa-calendar"></i> ${escapeHTML(toArabicDate(e.date || ''))}</span>
                        <span>•</span>
                        <span><i class="fa-regular fa-user"></i> ${escapeHTML(e.recordedBy || 'المسؤول')}</span>
                      </div>
                    </div>
                  </div>
                  <div class="expense-row-left">
                    <div class="expense-amount-badge">
                      -${formatArabicNumber(parseFloat(e.amount) || 0)} <small>ج.م</small>
                    </div>
                    ${canDelFinance ? `
                      <button type="button" class="btn-delete-expense-compact btn-delete-expense" data-expense-id="${e.id}" title="حذف المصروف">
                        <i class="fa-solid fa-trash"></i>
                      </button>
                    ` : ''}
                  </div>
                </div>
              `).join('')}
            </div>
            ${hasMoreMExp ? `
              <button type="button" class="btn-toggle-monthly-expenses-more" data-expanded="false">
                <span>عرض باقي المصروفات (${toArabicDigits(allExpenses.length - 5)}+)</span>
                <i class="fa-solid fa-chevron-down"></i>
              </button>
            ` : ''}
          </div>
        `;

        if (hasMoreMExp) {
          mExpMob.querySelector('.btn-toggle-monthly-expenses-more')?.addEventListener('click', (ev) => {
            const btn = ev.currentTarget;
            const isExp = btn.getAttribute('data-expanded') === 'true';
            const hiddenRows = mExpMob.querySelectorAll('.expense-item-collapsed');
            if (isExp) {
              hiddenRows.forEach(r => r.classList.add('d-none'));
              btn.setAttribute('data-expanded', 'false');
              btn.innerHTML = `<span>عرض باقي المصروفات (${toArabicDigits(allExpenses.length - 5)}+)</span> <i class="fa-solid fa-chevron-down"></i>`;
            } else {
              hiddenRows.forEach(r => r.classList.remove('d-none'));
              btn.setAttribute('data-expanded', 'true');
              btn.innerHTML = `<span>عرض أقل</span> <i class="fa-solid fa-chevron-up"></i>`;
            }
          });
        }
      }
    }
  }


  // ================= 3D Stack Deck Handler (Daily & Monthly Doctors) =================
  initStackDeck(prefix) {
    initStackDeck(prefix);
  }

  async handleConfirmCashHandoff() {
    const currentUser = auth.getCurrentUser();
    if (!currentUser) return;

    const drawerCashEl = document.getElementById('drawer-net-cash-display');
    const currentNetCash = drawerCashEl ? drawerCashEl.textContent.replace(' ج.م', '').trim() : '0';

    const confirmed = await this.app.showConfirm(
      'هل ترغب في تأكيد تسليم عهدة نقدية اليوم بقيمة (' + currentNetCash + ' ج.م) باسمك (' + currentUser.name + ')؟',
      'تأكيد تسليم نقدية الدرج'
    );

    if (!confirmed) return;

    try {
      await db.saveCashHandoff({
        date: this.currentDate,
        netCash: currentNetCash,
        handedBy: currentUser.name,
        handedByUid: currentUser.uid
      }, currentUser);

      try {
        await this.app.auditManager?.logAction(
          'تسليم نقدية الدرج',
          'تم تسليم عهدة نقدية الدرج ليوم ' + this.currentDate + ' بمبلغ ' + currentNetCash + ' ج.م',
          currentUser
        );
      } catch (_) {}

      this.app.showToast('تم تسجيل وتأكيد تسليم النقدية بنجاح!', 'success');

      if (window.app?.notificationsManager) {
        try {
          window.app.notificationsManager.sendNotification({
            type: 'cash_handoff',
            title: 'تسليم العهدة النقدية',
            body: `تم تسليم عهدة اليوم (${currentNetCash} ج.م) بواسطة ${currentUser.name}`,
            target: { role: 'admin' },
            data: { screen: 'finance', date: this.currentDate }
          });
        } catch (notifErr) {
          console.warn('Cash handoff notification notice:', notifErr);
        }
      }
      await this.loadDailyReport();
    } catch (err) {
      console.error('Cash handoff error:', err);
      this.app.showAlert('تعذر تسجيل تسليم النقدية: ' + err.message, 'خطأ', 'danger');
    }
  }

  getDataForExport() {
    return {
      mode: this.reportMode,
      date: this.currentDate,
      month: this.currentMonth,
      doctor: this.selectedDoctor
    };
  }
}
