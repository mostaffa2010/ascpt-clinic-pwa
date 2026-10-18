import { escapeHTML, getLocalDateStr, cleanDoctorName, formatDoctorName, initStackDeck, isDoctorOnDuty, toArabicDigits, toEnglishDigits, toArabicDate, toISODate, formatArabicNumber, formatCurrencyArabic, isDoctorExamining, isDoctorMatch, getCleanSessionNotes } from './utils.js';
import { CLINIC_CONFIG } from './clinic-config.js';

export { isDoctorExamining };
// ========================================================
// ASCPT - Daily & Monthly Financial & Statistical Reports
// ========================================================

import { FinanceAnalyticsManager } from './finance-analytics.js';
import { FinanceMonthlyManager } from './finance-monthly.js';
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

    const doctors = Array.from(doctorNamesSet);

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

    const dailyProgramsHeader = document.getElementById('daily-report-programs-header');
    if (dailyProgramsHeader) dailyProgramsHeader.textContent = `البرنامج`;

    // Doctors Breakdown Table (Daily Desktop & Print - Unified with Monthly Table)
    const patientMap = new Map();
    allPatients.forEach(p => {
      if (p.id) patientMap.set(p.id, p);
      if (p.name) patientMap.set(p.name.trim(), p);
    });
    const docDailyTbody = document.getElementById('daily-doctors-tbody');
    if (docDailyTbody) {
      if (doctors.length === 0) {
        docDailyTbody.innerHTML = '<tr><td colspan="4" class="expenses-table-empty-cell">لا توجد جلسات أو أطباء مسجلين لهذا اليوم.</td></tr>';
      } else {
        const doctorStats = doctors.map(doc => {
          const docObj = (doctorObjects || []).find(d => isDoctorMatch(d, null, doc));
          const docSessions = allSessions.filter(s => isDoctorMatch(s, docObj?.uid, doc));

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

          const programCounts = new Map();
          docSessions.forEach(s => {
            if (s.entryType === 'examination' && isExaminingDoc) return;
            const count = s.bodyPartsCount || (Array.isArray(s.bodyParts) && s.bodyParts.length) || 1;
            const patient = patientMap.get(s.patientId) || patientMap.get((s.patientName || '').trim());
            const programId = db.resolveSessionProgram(s, patient);
            programCounts.set(programId, (programCounts.get(programId) || 0) + count);
          });
          const programSummary = Array.from(programCounts.entries()).map(([programId, count]) => {
            const program = db.getClinicalProgramById(programId);
            const label = program?.name || program?.shortName || programId;
            return `${escapeHTML(label)}: ${toArabicDigits(count)}`;
          }).join(' • ');

          return {
            doc,
            formattedDoc: formatDoctorName(doc),
            sessionsCount,
            examsCount,
            cashPatients,
            insPatients,
            programSummary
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
              <bdi dir="rtl">${stat.programSummary || '-'}</bdi>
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
          const docObj = (doctorObjects || []).find(d => isDoctorMatch(d, null, doc));
          const docSessions = allSessions.filter(s => isDoctorMatch(s, docObj?.uid, doc));
          const patientCount = docSessions.length;
          const creditedSessions = docSessions.reduce((acc, s) => {
            if (s.entryType === 'examination') return acc + 1;
            return acc + (s.bodyPartsCount || 1);
          }, 0);

          let programCounts = new Map();
          let examCount = 0;

          docSessions.forEach(s => {
            if (s.entryType === 'examination') {
              examCount++;
              return;
            }
            const count = s.bodyPartsCount || 1;
            const patient = patientMap.get(s.patientId) || patientMap.get((s.patientName || '').trim());
            const programId = db.resolveSessionProgram(s, patient);
            programCounts.set(programId, (programCounts.get(programId) || 0) + count);
          });

          const programSummary = Array.from(programCounts.entries()).map(([programId, count]) => {
            const program = db.getClinicalProgramById(programId);
            const label = program?.name || program?.shortName || programId;
            return `${escapeHTML(label)}: ${toArabicDigits(count)}`;
          }).join(' • ');
          const safeDoc = escapeHTML(cleanDoc);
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
                    <div class="doc-stack-doc-name">د. ${cleanDoc}</div>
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
                    <span class="text-primary">${programSummary || '-'}</span>${examCount > 0 ? ` • <span class="text-muted">كشف: ${toArabicDigits(examCount)}</span>` : ''}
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
          const doctorText = docNames.join(' • ') || 'طبيب المركز';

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
          const safeDoc = escapeHTML((s.doctor || '').replace(/^د\.\s*/, ''));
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
                <span class="pc-demo-item"><i class="fa-solid fa-user-doctor text-primary"></i> <span>د. ${safeDoc}</span></span>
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

              ${getCleanSessionNotes(s.notes) ? `
                <div class="pc-condition-strip" style="background: rgba(255, 255, 255, 0.02); font-size: 0.78rem;">
                  <i class="fa-regular fa-comment-dots" style="color: var(--text-muted);"></i>
                  <span class="pc-condition-text" style="color: var(--text-muted);">${escapeHTML(getCleanSessionNotes(s.notes))}</span>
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
