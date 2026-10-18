import { escapeHTML, getLocalDateStr, cleanDoctorName, formatDoctorName, initStackDeck, isDoctorOnDuty, toArabicDigits, toEnglishDigits, toArabicDate, toISODate, formatArabicNumber, formatCurrencyArabic, isDoctorExamining, isDoctorMatch, getCleanSessionNotes } from './utils.js';
import { CLINIC_CONFIG } from './clinic-config.js';

export { isDoctorExamining };
// ========================================================
// ASCPT - Daily & Monthly Financial & Statistical Reports
// ========================================================

import { FinanceAnalyticsManager } from './finance-analytics.js';
import { FinanceMonthlyManager } from './finance-monthly.js';
import { FinanceDailyManager } from './finance-daily.js';
import { db } from './db.js';
import { auth } from './auth.js';
import { RolesManager } from './roles.js';
import { withOfflineStallGuard, isStallError } from './offline-queue.js';

function getClinicalProgramsReportLabel() {
  try {
    const programs = db.getClinicalPrograms(true);
    const labels = programs
      .filter(p => p && (p.active !== false || p.id === 'regular'))
      .map(p => p.shortName || p.name || p.id)
      .filter(Boolean);
    return labels.length ? labels.join(' / ') : 'البرامج العلاجية';
  } catch (_) {
    return 'البرامج العلاجية';
  }
}

export class FinanceManager {
  invalidateCache() {
    this._cachedDocList = null;
    this._cachedPatients = null;
    this.analyticsManager?.invalidateCache();
  }

  constructor(app) {
    this.app = app;
    this.reportMode = 'daily'; // 'daily' | 'monthly'
    this.currentDate = getLocalDateStr();
    this.currentMonth = this.currentDate.substring(0, 7); // YYYY-MM
    this.selectedDoctor = 'all';
    this.analyticsManager = new FinanceAnalyticsManager(this);
    this.monthlyManager = new FinanceMonthlyManager(this);
    this.dailyManager = new FinanceDailyManager(this);
  }

  async init() {
    this.bindEvents();
    
    const datePicker = document.getElementById('finance-date-picker');
    if (datePicker) { datePicker.value = toArabicDate(this.currentDate); datePicker.dataset.isoDate = this.currentDate; }

    const monthPicker = document.getElementById('finance-month-picker');
    if (monthPicker) { monthPicker.value = toArabicDate(this.currentMonth); monthPicker.dataset.isoDate = this.currentMonth; }

    this.populateExpenseCategoriesDropdown();
    this.initExpensesSyncSubscription();
    this.initSessionsSyncSubscription();
    this.initInsuranceSettlementsSyncSubscription();
  }

  initSessionsSyncSubscription() {
    if (this._sessionsSyncUnsubscribe) return;
    if (typeof db.subscribeToSessionsSync === 'function') {
      this._sessionsSyncUnsubscribe = db.subscribeToSessionsSync((change) => {
        this.handleSessionsSyncChange(change);
      });
    }
  }

  handleSessionsSyncChange(change) {
    if (!change) return;
    const todayStr = getLocalDateStr();
    if (!change.date || change.date === todayStr || change.date === this.currentDate) {
      this.updateTodaySessionsStats();
      if (this.reportMode === 'daily') {
        this.loadDailyReport().catch(() => {});
      }
    }
    if (!change.month || change.month === this.currentMonth) {
      if (this.reportMode === 'monthly') {
        this.loadMonthlyReport().catch(() => {});
      }
    }
  }

  async updateTodaySessionsStats() {
    try {
      const todayStr = getLocalDateStr();
      const sessions = await db.getSessions(todayStr);
      const dashPatients = document.getElementById('stat-patients-today');
      if (dashPatients) {
        dashPatients.textContent = toArabicDigits((sessions || []).length);
      }
    } catch (_) {}
  }

  initInsuranceSettlementsSyncSubscription() {
    if (this._insuranceSettlementsSyncUnsubscribe) return;
    if (typeof db.subscribeToInsuranceSettlementsSync === 'function') {
      this._insuranceSettlementsSyncUnsubscribe = db.subscribeToInsuranceSettlementsSync((change) => {
        this.handleInsuranceSettlementsSyncChange(change);
      });
    }
  }

  handleInsuranceSettlementsSyncChange(change) {
    if (!change) return;
    const todayStr = getLocalDateStr();

    if (!change.date || change.date === todayStr || change.date === this.currentDate) {
      if (this.reportMode === 'daily') {
        this.loadDailyReport().catch(() => {});
      }
    }

    if (!change.month || change.month === this.currentMonth) {
      if (this.reportMode === 'monthly') {
        this.loadMonthlyReport().catch(() => {});
      }
    }

    // The claims view also displays settlement-linked claim state.
    // Refresh it when an insurance settlement changes on another device.
    if (this.reportMode === 'claims') {
      const claimsManager = this.app?.claimsManager;
      if (claimsManager && typeof claimsManager.loadClaims === 'function') {
        claimsManager.loadClaims().catch(() => {});
      }
    }
  }

  initExpensesSyncSubscription() {
    if (this._expensesSyncUnsubscribe) return;
    if (typeof db.subscribeToExpensesSync === 'function') {
      this._expensesSyncUnsubscribe = db.subscribeToExpensesSync((change) => {
        this.handleExpensesSyncChange(change);
      });
    }
  }

  handleExpensesSyncChange(change) {
    if (!change) return;
    const todayStr = getLocalDateStr();
    if (!change.date || change.date === todayStr || change.date === this.currentDate) {
      this.updateTodayExpensesStat();
      if (this.reportMode === 'daily') {
        this.loadDailyReport().catch(() => {});
      }
    }
    if (!change.month || change.month === this.currentMonth) {
      if (this.reportMode === 'monthly') {
        this.loadMonthlyReport().catch(() => {});
      }
    }
  }

  async updateTodayExpensesStat() {
    try {
      const todayStr = getLocalDateStr();
      const expenses = await db.getExpenses(todayStr);
      const totalExpenses = (expenses || []).reduce((acc, curr) => acc + (parseFloat(curr.amount) || 0), 0);
      const dashExpenses = document.getElementById('stat-expenses-today');
      if (dashExpenses) {
        dashExpenses.textContent = formatCurrencyArabic(totalExpenses);
      }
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
        const rawIso = e.target.dataset?.isoDate || e.target.value;
        this.currentMonth = toISODate(rawIso);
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
          await this.handleDeleteSettlement(sid);
        }
      });
    }

    const mSetMob = document.getElementById('monthly-settlements-mobile-cards');
    if (mSetMob) {
      mSetMob.addEventListener('click', async (e) => {
        const btn = e.target.closest('.btn-delete-settlement');
        if (btn) {
          const sid = btn.getAttribute('data-settlement-id');
          await this.handleDeleteSettlement(sid);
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
      const settleQueued = Boolean(savedSettlement && savedSettlement._queuedOffline);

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
      this.app.showToast(settleQueued ? 'تم الحفظ محليا — سيُرسل تلقائيا عند عودة الإنترنت' : `تم تسجيل تحصيل مطالبة (${company}) بمبلغ صافي ${formatCurrencyArabic(netAmount)}`);
      if (settleQueued) {
        await withOfflineStallGuard(this.loadReport(), 2500).catch(() => {});
      } else {
        await this.loadReport();
      }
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
      const delSettleRes = await db.deleteInsuranceSettlement(id);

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

      try { await withOfflineStallGuard(db.logAudit('حذف تحصيل تأمين', `حذف حركة تحصيل تأمين برقم ${id}`, currentUser), 800); } catch (_) {}
      this.app.showToast(delSettleRes && delSettleRes._queuedOffline ? 'تم الحذف محليا — سيُرسل تلقائيا عند عودة الإنترنت' : 'تم حذف حركة التحصيل بنجاح');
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

    const expRes = await db.saveExpense(expenseData, currentUser);
    const expQueued = Boolean(expRes && expRes._queuedOffline);
    try { await withOfflineStallGuard(db.logAudit('تسجيل مصروف', `تسجيل مصروف: ${fullTitle} بمبلغ ${formatCurrencyArabic(amount)}`, currentUser), 800); } catch (_) {}

    this.app.closeModal('modal-expense');
    this.app.showToast(expQueued ? 'تم الحفظ محليا — سيُرسل تلقائيا عند عودة الإنترنت' : 'تم تسجيل وحفظ المصروف بنجاح');
    document.getElementById('form-expense')?.reset();
    if (this.app?.updateCustomSelectDisplay) {
      this.app.updateCustomSelectDisplay('exp-category-select');
    }
    if (expQueued) {
      await withOfflineStallGuard(this.loadReport(), 2500).catch(() => {});
    } else {
      await this.loadReport();
    }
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
      const delExpRes = await db.deleteExpense(expenseId);
      const delExpQueued = Boolean(delExpRes && delExpRes._queuedOffline);
      try { await withOfflineStallGuard(db.logAudit('حذف مصروف', `حذف مصروف برقم ${expenseId}`, currentUser), 800); } catch (_) {}
      this.app.showToast(delExpQueued ? 'تم الحذف محليا — سيُرسل تلقائيا عند عودة الإنترنت' : 'تم حذف المصروف بنجاح وتحديث الحسابات');
      if (delExpQueued) {
        await withOfflineStallGuard(this.loadReport(), 2500).catch(() => {});
      } else {
        await this.loadReport();
      }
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

  // ================= 1. DAILY REPORT (Delegated to js/finance-daily.js) =================
  loadDailyReport() {
    return this.dailyManager.loadDailyReport();
  }

  // ================= 4. ADMIN DASHBOARD ANALYTICS (Delegated to js/finance-analytics.js) =================
  get adminIncomeSelectedMonths() { return this.analyticsManager?.adminIncomeSelectedMonths || []; }
  set adminIncomeSelectedMonths(v) { if (this.analyticsManager) this.analyticsManager.adminIncomeSelectedMonths = v; }
  get _tempAdminIncomeMonths() { return this.analyticsManager?._tempAdminIncomeMonths || []; }
  set _tempAdminIncomeMonths(v) { if (this.analyticsManager) this.analyticsManager._tempAdminIncomeMonths = v; }
  get adminSessionsMonth() { return this.analyticsManager?.adminSessionsMonth || null; }
  set adminSessionsMonth(v) { if (this.analyticsManager) this.analyticsManager.adminSessionsMonth = v; }
  get adminWorkloadMonth() { return this.analyticsManager?.adminWorkloadMonth || null; }
  set adminWorkloadMonth(v) { if (this.analyticsManager) this.analyticsManager.adminWorkloadMonth = v; }
  get _adminAnalyticsListenersAttached() { return this.analyticsManager?._adminAnalyticsListenersAttached || false; }
  set _adminAnalyticsListenersAttached(v) { if (this.analyticsManager) this.analyticsManager._adminAnalyticsListenersAttached = v; }

  initAdminAnalyticsListeners() {
    return this.analyticsManager.initAdminAnalyticsListeners();
  }
  formatMonthArabicLabel(monthKey) {
    return this.analyticsManager.formatMonthArabicLabel(monthKey);
  }
  openAdminIncomePeriodModal() {
    return this.analyticsManager.openAdminIncomePeriodModal();
  }
  getLastNMonths(n = 6) {
    return this.analyticsManager.getLastNMonths(n);
  }
  renderAdminIncomeMonthsGrid() {
    return this.analyticsManager.renderAdminIncomeMonthsGrid();
  }
  selectAdminIncomePreset(n) {
    return this.analyticsManager.selectAdminIncomePreset(n);
  }
  confirmAdminIncomePeriod() {
    return this.analyticsManager.confirmAdminIncomePeriod();
  }
  reloadAdminDaySessions() {
    return this.analyticsManager.reloadAdminDaySessions();
  }
  reloadAdminDoctorWorkload() {
    return this.analyticsManager.reloadAdminDoctorWorkload();
  }
  loadAdminDashboardAnalytics(forceRefresh = false) {
    return this.analyticsManager.loadAdminDashboardAnalytics(forceRefresh);
  }
  calculateMonthDoctorsSalaries(monthSessions, docList, patientMap, directorName) {
    return this.analyticsManager.calculateMonthDoctorsSalaries(monthSessions, docList, patientMap, directorName);
  }
  renderAdminDayOfWeekChart(monthSessions, monthKey) {
    return this.analyticsManager.renderAdminDayOfWeekChart(monthSessions, monthKey);
  }
  renderAdminIncomeExpenseChart(selectedMonthsParam) {
    return this.analyticsManager.renderAdminIncomeExpenseChart(selectedMonthsParam);
  }
  renderAdminDoctorWorkload(monthSessions, docList, allPatients, monthKey) {
    return this.analyticsManager.renderAdminDoctorWorkload(monthSessions, docList, allPatients, monthKey);
  }

  // ================= 2. MONTHLY REPORT (Delegated to js/finance-monthly.js) =================
  renderMonthlySkeleton() {
    return this.monthlyManager.renderMonthlySkeleton();
  }
  loadMonthlyReport() {
    return this.monthlyManager.loadMonthlyReport();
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
      const handoffRes = await db.saveCashHandoff({
        date: this.currentDate,
        netCash: currentNetCash,
        handedBy: currentUser.name,
        handedByUid: currentUser.uid
      }, currentUser);
      const handoffQueued = Boolean(handoffRes && handoffRes._queuedOffline);

      try {
        await withOfflineStallGuard(this.app.auditManager?.logAction(
          'تسليم نقدية الدرج',
          'تم تسليم عهدة نقدية الدرج ليوم ' + this.currentDate + ' بمبلغ ' + currentNetCash + ' ج.م',
          currentUser
        ), 800);
      } catch (_) {}

      this.app.showToast(handoffQueued ? 'تم الحفظ محليا — سيُرسل تلقائيا عند عودة الإنترنت' : 'تم تسجيل وتأكيد تسليم النقدية بنجاح!', 'success');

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
      if (handoffQueued) {
        await withOfflineStallGuard(this.loadDailyReport(), 2500).catch(() => {});
      } else {
        await this.loadDailyReport();
      }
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
