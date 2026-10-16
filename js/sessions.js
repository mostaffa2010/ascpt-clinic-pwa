import { escapeHTML, getLocalDateStr, getLatestTherapySession, sequencePatientSessionsChronologically, sanitizePatientCycles, cleanDoctorName, formatDoctorName, isDoctorMatch, toEnglishDigits, toArabicDigits, toArabicDate, toISODate, formatArabicNumber, isDoctorExamining, getCleanSessionNotes } from './utils.js';
import { CLINIC_CONFIG } from './clinic-config.js';
// ========================================================
// ASCPT - Daily Sessions & Check-in Module
// ========================================================

import { db } from './db.js';
import { auth } from './auth.js';
import { RolesManager } from './roles.js';
import { withOfflineStallGuard, isStallError } from './offline-queue.js';

export class SessionsManager {
  get todayDateStr() {
    return getLocalDateStr();
  }

  constructor(app) {
    this.app = app;
    this.currentSessionDate = getLocalDateStr();
    this.sessions = [];
    this._hasLoadedOnce = false;
    this.selectedPatientId = null;
    this.editingSessionId = null;
    this.insEditMode = false;
    this.bodyPartsEditMode = false;
    this.currentContractType = 'direct';
    this.entryMode = 'session'; // 'session' | 'examination'
    this.examType = 'cash'; // 'cash' | 'contract'
    this.selectedPatient = null;
    this.currentPage = 1;
    this.pageSize = 12;
    this.viewMode = 'cards';
    try {
      localStorage.setItem('ascpt_sessions_view_mode', 'cards');
    } catch (_) {}
    this.newlyAddedSessionId = null;
    this.unsubscribeSessions = null;
    this._subscribedDate = null;
    this._unsubscribeSyncBus = null;
    this.activeSessionsTab = 'clinic'; // 'clinic' | 'home_visits'
    this.allHomeVisits = [];
    this.homeVisitsSearchQuery = "";
    this.clinicSessionsSearchQuery = "";
    this.activeHomeVisitsStatus = "pending"; // "pending" | "settled" 
    window.sessionsManager = this;
  }

  async init() {
    this.bindEvents();
    const dateInput = document.getElementById('session-date');
    if (dateInput) { dateInput.value = toArabicDate(this.currentSessionDate); dateInput.dataset.isoDate = this.currentSessionDate; }
    this.updateDateLabel();
    this.renderAllInsuranceChips();
    this.renderBodyPartsChips();
    this.renderSessionProgramsList();

    // Subscribe to unified sessions delta sync (Home Visits & global triggers)
    if (typeof db.subscribeToSessionsSync === 'function') {
      if (typeof this._unsubscribeSyncBus === 'function') {
        try { this._unsubscribeSyncBus(); } catch (_) {}
      }
      this._unsubscribeSyncBus = db.subscribeToSessionsSync((change) => {
        if (!change) return;
        if (change.isHomeVisit) {
          this.updateHomeVisitsBadge().catch(() => {});
          if (this.activeSessionsTab === 'home_visits') {
            this.renderHomeVisitsList().catch(() => {});
          }
        }
      });
    }

    // Phase 2: Lazy loading - loadTodaySessions is called on-demand by refreshCurrentView/switchView
    if (this.app?.currentView === 'sessions') {
      await this.loadTodaySessions();
    }
  }

  bindEvents() {
    // 0. Session Date Change
    const dateInput = document.getElementById('session-date');
    if (dateInput) {
      dateInput.addEventListener('change', (e) => {
        const val = toISODate(e.target.value) || toISODate(e.target.dataset?.isoDate) || this.todayDateStr;
        this.currentSessionDate = val;
        if (e.target.dataset) e.target.dataset.isoDate = val;
        this.currentPage = 1;
        this.syncQuickDateButtons(this.currentSessionDate);
        this.updateDateLabel();
        this.loadTodaySessions();
      });
    }

    // Quick Date Buttons
    document.getElementById('btn-quick-sess-today')?.addEventListener('click', () => this.setDateQuick('today'));
    document.getElementById('btn-quick-sess-yesterday')?.addEventListener('click', () => this.setDateQuick('yesterday'));

    // View Switcher Tabs: [ جلسات المركز ] [ الزيارات المنزلية ]
    document.getElementById('btn-tab-clinic-sessions')?.addEventListener('click', () => {
      this.switchSessionsTab('clinic');
    });
    document.getElementById('btn-tab-home-visits')?.addEventListener('click', () => {
      this.switchSessionsTab('home_visits');
    });
    // Clinic Sessions Live Search Input
    const clinicSearchInput = document.getElementById("input-search-clinic-sessions");
    const btnClearClinic = document.getElementById("btn-clear-search-clinic");
    if (clinicSearchInput) {
      clinicSearchInput.addEventListener("input", (e) => {
        this.clinicSessionsSearchQuery = e.target.value.trim().toLowerCase();
        if (btnClearClinic) {
          if (this.clinicSessionsSearchQuery) {
            btnClearClinic.classList.remove("d-none");
          } else {
            btnClearClinic.classList.add("d-none");
          }
        }
        this.currentPage = 1;
        this.renderFilteredTodaySessions();
      });
    }
    if (btnClearClinic) {
      btnClearClinic.addEventListener("click", () => {
        this.clearClinicSearch();
      });
    }

    // Home Visits Settlement Status Tabs (قيد التسوية / تمت التسوية)
    document.getElementById("btn-hv-tab-pending")?.addEventListener("click", () => {
      this.switchHomeVisitsStatusTab("pending");
    });
    document.getElementById("btn-hv-tab-settled")?.addEventListener("click", () => {
      this.switchHomeVisitsStatusTab("settled");
    });

    // Session Form Manual Expand / Collapse Toggle
    document.getElementById("btn-toggle-session-form")?.addEventListener("click", () => {
      this.toggleSessionForm();
    });

    document.getElementById('input-search-home-visits')?.addEventListener('input', (e) => {
      this.homeVisitsSearchQuery = e.target.value.trim();
      this.renderHomeVisitsList();
    });

    // View Mode Toggle (Cards vs Table v1.4.57)
    document.getElementById('sessions-view-mode-toggle')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.btn-view-mode');
      if (!btn) return;
      this.setViewMode(btn.getAttribute('data-view-mode'));
    });

    // Mode Switcher (Session vs Examination)
    document.getElementById('btn-mode-session')?.addEventListener('click', () => this.setEntryMode('session'));
    document.getElementById('btn-mode-exam')?.addEventListener('click', () => {
      this.setEntryMode('examination');
      const docSelect = document.getElementById('session-doctor-select');
      const val = docSelect?.value;
      if (val && !isDoctorExamining(val)) {
        if (typeof this.app?.showToast === 'function') {
          this.app.showToast(`⚠️ تنبيه: الطبيب المختار (${val}) ليس لديه صلاحية إجراء كشف، يرجى اختيار طبيب له حق الكشف`, 'warning');
        }
      }
    });

    document.getElementById('session-doctor-select')?.addEventListener('change', (e) => {
      const docVal = e.target.value;
      if (this.entryMode === 'examination' && docVal && !isDoctorExamining(docVal)) {
        if (typeof this.app?.showToast === 'function') {
          this.app.showToast(`⚠️ تنبيه: الطبيب (${docVal}) ليس لديه صلاحية إجراء كشف، يرجى اختيار طبيب له حق الكشف`, 'warning');
        }
      }
    });

    // Custom Multi-Picker Trigger for Body Parts
    document.getElementById('btn-open-picker-body-parts')?.addEventListener('click', () => {
      this.app.openMultiPicker({
        category: 'body_parts',
        title: 'المنطقة أو الأعضاء المعالجة في الجلسة',
        currentSelected: this.selectedBodyParts || [],
        onConfirm: (selected) => {
          this.updateBodyPartsPickerButtonPreview(selected);
        }
      });
    });

    // Examination Type Toggle (Cash vs Contract)
    document.getElementById('btn-exam-type-cash')?.addEventListener('click', () => this.setExamType('cash'));
    document.getElementById('btn-exam-type-contract')?.addEventListener('click', () => this.setExamType('contract'));

    // 1. Dynamic Body Parts Management (Add, Delete & Select)
    document.getElementById('btn-toggle-chips-body-parts')?.addEventListener('click', () => this.toggleBodyPartsEditMode());

    const chipsContainer = document.getElementById('body-parts-container');
    if (chipsContainer) {
      chipsContainer.addEventListener('click', async (e) => {
        const delTag = e.target.closest('[data-action="delete-body-part"]');
        if (delTag) {
          e.stopPropagation();
          await this.deleteBodyPart(delTag.dataset.part);
          return;
        }

        const addBtn = e.target.closest('[data-action="add-body-part"]');
        if (addBtn) {
          e.stopPropagation();
          await this.promptAddBodyPart();
          return;
        }

        const btn = e.target.closest('.chip-choice');
        if (btn && !this.bodyPartsEditMode) {
          e.preventDefault();
          btn.classList.toggle('selected');
          this.updateBodyPartsCount();
        }
      });
    }

    // 2. Patient Picker Search Filter & Triggers
    document.getElementById('patient-picker-trigger')?.addEventListener('click', () => this.openPatientPicker());
    document.getElementById('btn-change-patient-picker')?.addEventListener('click', () => this.openPatientPicker());

    const pickerSearch = document.getElementById('picker-search-input');
    if (pickerSearch) {
      pickerSearch.addEventListener('input', () => this.renderPickerPatients());
    }

    // Event Delegation: Patient Picker List
    const pickerList = document.getElementById('picker-patients-list');
    if (pickerList) {
      pickerList.addEventListener('click', (e) => {
        const addBtn = e.target.closest('.btn-picker-add-patient');
        if (addBtn) {
          this.app.closeModal('modal-patient-picker');
          this.app.patientsManager.openAddModal();
          return;
        }
        const item = e.target.closest('.picker-item');
        if (item) {
          const pid = item.getAttribute('data-patient-id');
          if (pid) this.selectPatient(pid);
        }
      });
    }

    // Program Type Radios Delegation: update hint badge and auto-fill price
    const progContainer = document.getElementById('session-program-segmented-container');
    if (progContainer) {
      progContainer.addEventListener('change', (e) => {
        if (e.target && e.target.name === 'session-program-type') {
          this.onSessionProgramChanged(e);
        }
      });
    }

    // 3. Toggle Insurance fields on radio change
    const payRadios = document.querySelectorAll('input[name="session-pay-type"]');
    payRadios.forEach(r => {
      r.addEventListener('change', (e) => {
        const insFields = document.getElementById('session-insurance-fields');
        insFields.style.display = e.target.value === 'insurance' ? 'block' : 'none';
      });
    });

    // Contract Type Radios in Session Form
    document.querySelectorAll('input[name="session-contract-type"]').forEach(r => {
      r.addEventListener('change', (e) => this.onContractTypeChanged(e.target.value));
    });

    // Toggle Insurance Edit Mode
    document.getElementById('btn-toggle-chips-ins-session')?.addEventListener('click', () => this.toggleInsuranceEditMode('session'));

    // Event Delegation: Session Insurance Chips Containers
    ['session-ins-direct-container', 'session-ins-indirect-container'].forEach(id => {
      const container = document.getElementById(id);
      if (container) {
        container.addEventListener('click', (e) => {
          const delTag = e.target.closest('[data-action="delete-insurance"]');
          if (delTag) {
            e.stopPropagation();
            this.deleteInsuranceDirect(delTag.dataset.contract, delTag.dataset.company);
            return;
          }
          const addBtn = e.target.closest('[data-action="add-insurance"]');
          if (addBtn) {
            e.stopPropagation();
            this.openAddInsuranceModal(addBtn.dataset.contract, addBtn.dataset.source || 'session');
            return;
          }
          const chip = e.target.closest('[data-action="select-insurance"]');
          if (chip) {
            this.selectInsuranceCompany(chip.dataset.contract, chip.dataset.company);
          }
        });
      }
    });

    // Modal Add Insurance Company Form & Radio sync
    const formAddCompany = document.getElementById('form-add-insurance-company');
    if (formAddCompany) {
      formAddCompany.addEventListener('submit', (e) => this.handleSaveNewCompany(e));
    }
    const updateTargetContract = (val) => {
      const targetInput = document.getElementById('ins-target-contract');
      if (targetInput) targetInput.value = val;
    };
    document.getElementById('new-ins-type-direct')?.addEventListener('change', (e) => updateTargetContract(e.target.value));
    document.getElementById('new-ins-type-indirect')?.addEventListener('change', (e) => updateTargetContract(e.target.value));

    // 4. Form Submit
    const form = document.getElementById('form-log-session');
    if (form) {
      form.addEventListener('submit', (e) => this.handleSaveSession(e));
    }


  }

  updateBodyPartsCount() {
    const selected = document.querySelectorAll('#body-parts-container .chip-choice.selected');
    const countDisplay = document.getElementById('selected-parts-count');
    if (countDisplay) {
      countDisplay.textContent = selected.length;
    }

    const hintEl = document.getElementById('body-parts-cash-hint');
    if (hintEl) {
      const isCashPatient = Boolean(this.selectedPatient && this.selectedPatient.billing === 'cash');
      const count = selected.length;
      if (this.entryMode === 'session' && isCashPatient && count >= 2) {
        hintEl.textContent = `💡 تم تحديد ${toArabicDigits(count)} عضو (يُحاسب المريض على ${toArabicDigits(count)} جلسة نقدياً)`;
        hintEl.style.display = 'block';
      } else {
        hintEl.textContent = '';
        hintEl.style.display = 'none';
      }
    }
  }

  getSelectedBodyParts() {
    return this.selectedBodyParts || [];
  }

  // Searchable Patient Picker
  async openPatientPicker() {
    const searchInput = document.getElementById('picker-search-input');
    if (searchInput) searchInput.value = '';
    await this.renderPickerPatients();
    this.app.openModal('modal-patient-picker');
    if (searchInput) {
      setTimeout(() => searchInput.focus(), 250);
    }
  }

  // ================= Smart Arabic Search & Relevance Ranking =================
  normalizeArabic(text) {
    if (!text) return '';
    return toEnglishDigits(text).trim().toLowerCase()
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ى/g, 'ي')
      .replace(/[\u064B-\u065F\u0670]/g, '')
      .replace(/[\u0640]/g, '');
  }

  getPatientSearchScore(p, rawQuery) {
    const q = this.normalizeArabic(rawQuery);
    if (!q) return 1;

    const name = this.normalizeArabic(p.name);
    const words = name.split(/\s+/);

    // 1. First name starts directly with query (Top Priority: 10,000+)
    if (words[0] && words[0].startsWith(q)) {
      return 10000 - words[0].length;
    }

    // 2. Second word (Father's name) starts with query (Priority: 5,000+)
    if (words[1] && words[1].startsWith(q)) {
      return 5000 - words[1].length;
    }

    // 3. Third or subsequent word starts with query (Priority: 2,000+)
    for (let i = 2; i < words.length; i++) {
      if (words[i].startsWith(q)) {
        return 2000 - (i * 10);
      }
    }

    // 4. Substring match in full name
    if (name.includes(q)) {
      return 500;
    }

    // 5. Phone match
    const phone = (p.phone || '').replace(/[^0-9]/g, '');
    const cleanDigits = toEnglishDigits(rawQuery).replace(/[^0-9]/g, '');
    if (cleanDigits && phone.includes(cleanDigits)) {
      return phone.startsWith(cleanDigits) ? 200 : 100;
    }

    // 6. Insurance match
    if (p.insuranceCompany && this.normalizeArabic(p.insuranceCompany).includes(q)) {
      return 50;
    }

    return -1;
  }

  async renderPickerPatients() {
    const container = document.getElementById('picker-patients-list');
    if (!container) return;

    const rawSearch = document.getElementById('picker-search-input')?.value.trim() || '';
    const patients = await db.getPatients();

    let scored = [];
    for (const p of patients) {
      if (!rawSearch) {
        scored.push({ patient: p, score: 0 });
      } else {
        const score = this.getPatientSearchScore(p, rawSearch);
        if (score > 0) {
          scored.push({ patient: p, score });
        }
      }
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;

      // With no search query, prioritize patients by most recent clinical interaction.
      // Patients never interacted with are kept in alphabetical order at the end.
      if (!rawSearch) {
        const tA = a.patient.lastInteractionAt || '';
        const tB = b.patient.lastInteractionAt || '';
        const hasA = Boolean(tA);
        const hasB = Boolean(tB);
        if (hasA !== hasB) return hasA ? -1 : 1;
        if (hasA && hasB && tA !== tB) return tB.localeCompare(tA);
      }

      return a.patient.name.localeCompare(b.patient.name, 'ar');
    });

    const filtered = scored.map(item => item.patient);

    if (filtered.length === 0) {
      container.innerHTML = `
        <div style="text-align: center; padding: 24px; color: var(--text-muted); font-size: 0.9rem;">
          لا يوجد مريض بهذا الاسم أو الرقم.<br>
          <button type="button" class="btn btn-primary btn-sm btn-picker-add-patient" style="margin-top: 10px;">
            <i class="fa-solid fa-user-plus"></i> تسجيل مريض جديد الآن
          </button>
        </div>
      `;
      return;
    }

    container.innerHTML = filtered.map(p => {
      let badge = '';
      const safeComp = escapeHTML(p.insuranceCompany || 'تأمين');
      if (p.billing === 'cash') {
        badge = `<span class="badge badge-cash">نقدي</span>`;
      } else {
        const cType = p.contractType === 'direct' ? 'مباشر' : 'غير مباشر';
        badge = `<span class="badge badge-direct">${safeComp} (${cType})</span>`;
      }

      const safeId = escapeHTML(p.id);
      const safeName = escapeHTML(p.name);
      const safePhone = escapeHTML(p.phone);
      const safeDoctor = escapeHTML(formatDoctorName(p.doctor));

      return `
        <div class="picker-item" data-patient-id="${safeId}">
          <div>
            <div style="font-weight: 700; color: var(--text-main); font-size: 0.95rem;">
              <i class="fa-solid fa-user" style="color: var(--primary); margin-left: 6px;"></i> ${safeName}
            </div>
            <div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 3px;">
              <i class="fa-solid fa-phone" style="font-size: 0.75rem;"></i> ${safePhone} | <span style="color: var(--text-main); font-weight: 600;">${safeDoctor}</span>
            </div>
          </div>
          <div>${badge}</div>
        </div>
      `;
    }).join('');
  }

  // ================= Mode Switcher: Session vs Examination =================
  setEntryMode(mode) {
    this.entryMode = mode === 'examination' ? 'examination' : 'session';
    const isExam = (this.entryMode === 'examination');

    const btnSession = document.getElementById('btn-mode-session');
    const btnExam = document.getElementById('btn-mode-exam');
    const bodyPartsGroup = document.getElementById('form-group-body-parts');
    const examTypeGroup = document.getElementById('form-group-exam-type');
    const dateLabel = document.getElementById('session-date-label');
    const payLabel = document.getElementById('session-payment-method-label');
    const btnSubmitText = document.getElementById('btn-submit-session-text');
    const btnSubmitIcon = document.getElementById('icon-submit-session');

    if (btnSession && btnExam) {
      btnExam.classList.toggle('active', isExam);
      btnSession.classList.toggle('active', !isExam);
      btnExam.style.background = '';
      btnExam.style.color = '';
      btnExam.style.boxShadow = '';
      btnSession.style.background = '';
      btnSession.style.color = '';
      btnSession.style.boxShadow = '';
    }

    const specialGroup = document.getElementById('form-group-special-session');
    if (bodyPartsGroup) {
      bodyPartsGroup.hidden = isExam;
      bodyPartsGroup.style.display = isExam ? 'none' : 'block';
    }
    if (specialGroup) {
      specialGroup.hidden = isExam;
      specialGroup.style.display = isExam ? 'none' : 'block';
    }
    if (examTypeGroup) {
      examTypeGroup.hidden = !isExam;
      examTypeGroup.style.display = isExam ? 'block' : 'none';
    }

    if (dateLabel) {
      dateLabel.innerHTML = `<i class="fa-solid fa-calendar-day"></i> ${isExam ? 'تاريخ الكشف *' : 'تاريخ الجلسة *'}`;
    }
    if (payLabel) {
      payLabel.textContent = isExam ? 'جهة السداد ونظام المحاسبة للكشف *' : 'نظام وطريقة السداد للجلسة *';
    }
    if (btnSubmitText) {
      if (this.editingSessionId) {
        btnSubmitText.textContent = isExam ? 'حفظ تعديلات الكشف' : 'حفظ تعديلات الجلسة';
      } else {
        btnSubmitText.textContent = isExam ? 'حفظ الكشف' : 'حفظ الجلسة';
      }
    }
    if (btnSubmitIcon) {
      btnSubmitIcon.className = isExam ? 'fa-solid fa-stethoscope' : 'fa-solid fa-check';
    }

    const notesLabel = document.getElementById('session-notes-label');
    const notesInput = document.getElementById('session-notes');
    if (notesLabel) {
      notesLabel.textContent = isExam ? 'ملاحظات الكشف (اختياري)' : 'ملاحظات الجلسة (اختياري)';
    }
    if (notesInput) {
      notesInput.placeholder = isExam ? 'أي ملاحظة بخصوص الكشف' : 'أي ملاحظة بخصوص الجلسة';
    }

    if (isExam) {
      this.updateExamPaymentUI();
    } else {
      if (this.selectedPatient) {
        this.updateSessionPaymentUI(this.selectedPatient);
        if (!this.editingSessionId) {
          this.autoRestoreLastSessionSettings(this.selectedPatient);
        }
      } else {
        const paymentContainer = document.getElementById('session-payment-method-container');
        if (paymentContainer) {
          paymentContainer.innerHTML = `
            <div style="background: var(--bg-subtle); border: 1.5px dashed var(--border-color); border-radius: 10px; padding: 14px; text-align: center; color: var(--text-muted); font-size: 0.85rem;">
              <i class="fa-solid fa-hand-pointer" style="margin-left: 6px; color: var(--primary);"></i> اختر المريض بالأعلى لتحديد نظام السداد تلقائياً (نقدي / تأمين)
            </div>
          `;
        }
      }
    }
  }

  setExamType(type) {
    this.examType = type === 'contract' ? 'contract' : 'cash';
    this.updateExamPaymentUI();
  }

  updateExamPaymentUI() {
    const btnCash = document.getElementById('btn-exam-type-cash');
    const btnContract = document.getElementById('btn-exam-type-contract');
    const paymentContainer = document.getElementById('session-payment-method-container');
    const amountLabel = document.getElementById('session-amount-label');
    const amountHelp = document.getElementById('session-amount-help');
    const payTypeInput = document.getElementById('session-pay-type-hidden');

    const isContract = (this.examType === 'contract');

    if (btnCash && btnContract) {
      btnContract.classList.toggle('active', isContract);
      btnCash.classList.toggle('active', !isContract);
      btnContract.style.borderColor = '';
      btnContract.style.background = '';
      btnContract.style.color = '';
      btnCash.style.borderColor = '';
      btnCash.style.background = '';
      btnCash.style.color = '';
    }

    if (payTypeInput) payTypeInput.value = isContract ? 'insurance' : 'cash';

    if (amountLabel) {
      amountLabel.textContent = isContract ? 'مبلغ التحمل المسدد بالدرج (إن وجد) *' : 'سعر الكشف المسدد بالدرج (ج.م) *';
    }
    if (amountHelp) {
      amountHelp.textContent = isContract ? 'في حالة كشف التعاقد، ضع مبلغ نسبة التحمل النقدي إن وُجد، أو ٠.' : 'اكتب المبلغ المسدد بالدرج للكشف النقدي.';
    }

    if (!paymentContainer) return;

    if (!isContract) {
      paymentContainer.innerHTML = `
        <div class="payment-info-box-contract">
          <div style="display: flex; align-items: center; gap: 10px;">
            <div class="pay-icon">
              <i class="fa-solid fa-money-bill-wave"></i>
            </div>
            <div>
              <div class="pay-title">كشف نقدي مباشر</div>
              <div class="pay-sub">يتم تحصيل سعر الكشف نقداً وتوريده لخزينة المركز</div>
            </div>
          </div>
          <span class="badge badge-cash" style="font-size: 0.76rem; padding: 4px 10px; border-radius: 9999px;">كشف نقدي</span>
        </div>
      `;
    } else {
      const allCompanies = (typeof db.getAllInsuranceCompaniesWithTypes === 'function')
        ? db.getAllInsuranceCompaniesWithTypes()
        : db.getInsuranceCompaniesList();

      const patientComp = (this.selectedPatient?.insuranceCompany || document.getElementById('session-insurance-name')?.value || '').trim();
      const defaultComp = patientComp || (allCompanies[0]?.name || '');
      const patientContractType = this.selectedPatient?.contractType || 'direct';
      const cTypeLabel = patientContractType === 'indirect' ? 'تعاقد غير مباشر' : 'تعاقد مباشر';

      const insInput = document.getElementById('session-insurance-name');
      if (insInput) insInput.value = defaultComp;
      const contractInput = document.getElementById('session-contract-type-hidden');
      if (contractInput) contractInput.value = patientContractType;

      paymentContainer.innerHTML = `
        <div class="payment-info-box-contract" style="flex-direction: column; gap: 10px;">
          <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; width: 100%;">
            <div style="display: flex; align-items: center; gap: 10px;">
              <div class="pay-icon">
                <i class="fa-solid fa-file-contract"></i>
              </div>
              <div>
                <div class="pay-title" id="exam-company-display-title">
                  ${escapeHTML(defaultComp || 'شركة تأمين')}
                </div>
                <div class="pay-sub">
                  كشف تعاقد • <span class="badge badge-direct" id="exam-contract-badge" style="font-size: 0.7rem; padding: 1px 6px;">${cTypeLabel}</span>
                </div>
              </div>
            </div>
            <span class="badge badge-direct" style="font-weight: 700; font-size: 0.76rem; padding: 4px 10px; border-radius: 9999px;">
              كشف تعاقد
            </span>
          </div>
          <div style="border-top: 1px dashed var(--border-color); padding-top: 8px; width: 100%;">
            <label style="font-size: 0.82rem; font-weight: 700; color: var(--text-main); margin-bottom: 5px; display: block;">اختيار / تغيير شركة التعاقد للكشف:</label>
            <div class="custom-select-wrapper" style="width: 100%;">
              <select id="exam-contract-company-select" class="form-control" style="display: none;">
                ${allCompanies.map(c => `<option value="${escapeHTML(c.name)}" data-contract="${escapeHTML(c.contractType)}" ${c.name === defaultComp ? 'selected' : ''}>${escapeHTML(c.name)} (${c.contractType === 'direct' ? 'تعاقد مباشر' : 'تعاقد غير مباشر'})</option>`).join('')}
              </select>
              <button type="button" class="custom-select-btn" id="btn-select-exam-contract-company-select" data-open-picker="exam-contract-company-select" data-picker-title="اختر شركة التعاقد للكشف" style="background: var(--bg-surface); border: 1.5px solid var(--border-color); border-radius: 8px; padding: 8px 12px; width: 100%; display: flex; justify-content: space-between; align-items: center; cursor: pointer;">
                <span class="btn-text" style="font-weight: 700; color: var(--text-main);">${escapeHTML(defaultComp ? `${defaultComp} (${cTypeLabel})` : '-- اختر شركة التعاقد --')}</span>
                <i class="fa-solid fa-chevron-down" style="color: var(--primary);"></i>
              </button>
            </div>
          </div>
        </div>
      `;

      const compSelect = document.getElementById('exam-contract-company-select');
      if (compSelect) {
        compSelect.addEventListener('change', (e) => {
          const opt = compSelect.options[compSelect.selectedIndex];
          const cName = e.target.value;
          const cType = opt?.getAttribute('data-contract') || 'direct';
          const insNameInput = document.getElementById('session-insurance-name');
          const contractTypeInput = document.getElementById('session-contract-type-hidden');
          if (insNameInput) insNameInput.value = cName;
          if (contractTypeInput) contractTypeInput.value = cType;
          const titleEl = document.getElementById('exam-company-display-title');
          if (titleEl) titleEl.textContent = cName;
          const badgeEl = document.getElementById('exam-contract-badge');
          if (badgeEl) {
            badgeEl.textContent = cType === 'indirect' ? 'تعاقد غير مباشر' : 'تعاقد مباشر';
            badgeEl.className = cType === 'indirect' ? 'badge badge-indirect' : 'badge badge-direct';
          }
          const btnText = document.querySelector('#btn-select-exam-contract-company-select .btn-text');
          if (btnText) {
            btnText.textContent = `${cName} (${cType === 'indirect' ? 'تعاقد غير مباشر' : 'تعاقد مباشر'})`;
          }
        });
      }
    }
  }

  updateSessionPaymentUI(patient) {
    const isInsurance = Boolean(
      patient.billing === 'insurance' ||
      (patient.insuranceCompany && String(patient.insuranceCompany).trim().length > 0)
    );
    const payTypeInput = document.getElementById('session-pay-type-hidden');
    if (payTypeInput) payTypeInput.value = isInsurance ? 'insurance' : 'cash';

    const insNameInput = document.getElementById('session-insurance-name');
    if (insNameInput) insNameInput.value = isInsurance ? (patient.insuranceCompany || '') : '';

    const contractTypeInput = document.getElementById('session-contract-type-hidden');
    if (contractTypeInput) contractTypeInput.value = patient.contractType || 'direct';

    const paymentContainer = document.getElementById('session-payment-method-container');
    const amountLabel = document.getElementById('session-amount-label');
    const amountInput = document.getElementById('session-amount-paid');

    if (paymentContainer) {
      if (isInsurance) {
        const cTypeLabel = patient.contractType === 'direct' ? 'تعاقد مباشر' : 'تعاقد غير مباشر';
        const safeCompName = escapeHTML(patient.insuranceCompany || 'شركة تأمين');
        const approvedVisits = patient.approvedSessions || 12;
        const approvedParts = patient.approvedBodyParts || 1;
        paymentContainer.innerHTML = `
          <div class="payment-info-box-contract">
            <div style="display: flex; align-items: center; gap: 10px;">
              <div class="pay-icon">
                <i class="fa-solid fa-file-contract"></i>
              </div>
              <div>
                <div class="pay-title">
                  ${safeCompName} • رصيد ${toArabicDigits(approvedVisits)} زيارة معتمدة (${toArabicDigits(approvedParts)} أعضاء)
                </div>
                <div class="pay-sub">
                  تأمين المريض التلقائي • <span class="badge badge-direct" style="font-size: 0.7rem; padding: 1px 6px;">${cTypeLabel}</span> • حضور اليوم يُحتسب زيارة واحدة للمريض
                </div>
              </div>
            </div>
            <span class="badge badge-cash" style="font-size: 0.76rem; padding: 4px 10px; border-radius: 9999px;">
              حالة تأمين
            </span>
          </div>
        `;
        if (amountLabel) amountLabel.textContent = 'نسبة التحمل المدفوعة بالدرج (ج.م) *';
        if (amountInput && !this.editingSessionId) { amountInput.value = ''; amountInput.placeholder = '٠'; }
      } else {
        paymentContainer.innerHTML = `
          <div class="payment-info-box-cash">
            <div style="display: flex; align-items: center; gap: 10px;">
              <div class="pay-icon">
                <i class="fa-solid fa-money-bill-wave"></i>
              </div>
              <div>
                <div class="pay-title">
                  سداد نقدي مباشر
                </div>
                <div class="pay-sub">
                  المريض غير خاضع لأي تعاقد تأميني
                </div>
              </div>
            </div>
            <span class="badge badge-cash" style="font-size: 0.76rem; padding: 4px 10px; border-radius: 9999px;">
              نقدي
            </span>
          </div>
        `;
        if (amountLabel) amountLabel.textContent = 'المبلغ المدفوع بالدرج (ج.م) *';
      }
    }
  }

  // ================= Session Form Collapse & Expand Controls =================
  expandSessionForm() {
    const collEl = document.getElementById("session-form-collapsible-body");
    const toggleBtn = document.getElementById("btn-toggle-session-form");
    const toggleLabel = document.getElementById("label-toggle-session-form");
    if (collEl) {
      collEl.classList.remove("d-none");
    }
    if (toggleBtn) {
      toggleBtn.setAttribute("aria-expanded", "true");
      toggleBtn.classList.add("active");
    }
    if (toggleLabel) {
      toggleLabel.innerHTML = '<i class="fa-solid fa-chevron-up session-toggle-arrow"></i> <span>طي تفاصيل الجلسة</span>';
    }
  }

  collapseSessionForm() {
    const collEl = document.getElementById("session-form-collapsible-body");
    const toggleBtn = document.getElementById("btn-toggle-session-form");
    const toggleLabel = document.getElementById("label-toggle-session-form");
    if (collEl) {
      collEl.classList.add("d-none");
    }
    if (toggleBtn) {
      toggleBtn.setAttribute("aria-expanded", "false");
      toggleBtn.classList.remove("active");
    }
    if (toggleLabel) {
      toggleLabel.innerHTML = '<i class="fa-solid fa-chevron-down session-toggle-arrow"></i> <span>تفاصيل الجلسة والبيانات السريرية</span>';
    }
  }

  toggleSessionForm() {
    const collEl = document.getElementById("session-form-collapsible-body");
    if (collEl && collEl.classList.contains("d-none")) {
      this.expandSessionForm();
    } else {
      this.collapseSessionForm();
    }
  }

  clearClinicSearch() {
    const input = document.getElementById("input-search-clinic-sessions");
    const btnClear = document.getElementById("btn-clear-search-clinic");
    if (input) input.value = "";
    if (btnClear) btnClear.classList.add("d-none");
    this.clinicSessionsSearchQuery = "";
    this.currentPage = 1;
    this.renderFilteredTodaySessions();
  }

  switchHomeVisitsStatusTab(status) {
    this.activeHomeVisitsStatus = status;
    const btnPending = document.getElementById("btn-hv-tab-pending");
    const btnSettled = document.getElementById("btn-hv-tab-settled");
    if (btnPending) btnPending.classList.toggle("active", status === "pending");
    if (btnSettled) btnSettled.classList.toggle("active", status === "settled");
    this.renderHomeVisitsList();
  }

  async selectPatient(patientId) {
    // 1. Dismiss picker modal immediately and blur active focus
    this.app.closeModal('modal-patient-picker');
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      try { document.activeElement.blur(); } catch (_) {}
    }

    const patients = await db.getPatients();
    const patient = patients.find(p => p.id === patientId);
    if (!patient) return;

    this.selectedPatientId = patient.id;
    document.getElementById('session-patient-id').value = patient.id;

    // Update UI Box
    const trigger = document.getElementById('patient-picker-trigger');
    const selectedBox = document.getElementById('selected-patient-box');
    const nameEl = document.getElementById('selected-patient-name');
    const subEl = document.getElementById('selected-patient-sub');

    if (trigger) {
      trigger.classList.add('d-none');
      trigger.style.display = 'none';
    }
    if (selectedBox) {
      selectedBox.classList.remove('d-none');
      selectedBox.style.display = 'flex';
    }

    if (nameEl) nameEl.textContent = patient.name;
    if (subEl) {
      let billingTxt = 'نقدي';
      if (patient.billing === 'insurance') {
        const cTypeLabel = patient.contractType === 'direct' ? 'مباشر' : 'غير مباشر';
        const visits = patient.approvedSessions || 12;
        const parts = patient.approvedBodyParts || 1;
        billingTxt = `تأمين: ${patient.insuranceCompany || 'شركة'} (${cTypeLabel}) • رصيد الجواب: ${visits} زيارة (${parts} أعضاء)`;
      }
      subEl.textContent = `الهاتف: ${patient.phone} | الطبيب: ${formatDoctorName(patient.doctor)} | ${billingTxt}`;
    }

    this.selectedPatient = patient;
    this.expandSessionForm();

    // Automatically synchronize session program type to patient's clinical program
    const pProgType = patient.programId || patient.programType || patient.clinicalSheet?.programId || patient.clinicalSheet?.programType || 'regular';
    this.setSessionProgramType(pProgType);

    if (this.entryMode === 'examination') {
      if (!this.editingSessionId && patient.doctor) {
        this.setDoctorSelectValue(patient.doctor, patient.doctorUid || '');
      }
      const isIns = Boolean(patient.billing === 'insurance' || (patient.insuranceCompany && String(patient.insuranceCompany).trim().length > 0));
      this.setExamType(isIns ? 'contract' : 'cash');
    } else {
      this.updateSessionPaymentUI(patient);
      if (!this.editingSessionId) {
        await withOfflineStallGuard(this.autoRestoreLastSessionSettings(patient), 4000).catch(() => {});
        // Duplicate Warning: Check if patient already had a session today
        try {
          const dateEl = document.getElementById('session-date');
          const checkDate = toISODate(dateEl?.value) || toISODate(dateEl?.dataset?.isoDate) || toISODate(this.currentSessionDate) || getLocalDateStr();
          const existing = ((await withOfflineStallGuard(db.getSessions(checkDate), 4000).catch(() => [])) || []).filter(s =>
            s.patientId === patient.id &&
            !s.isHomeVisit && s.visitType !== 'home' &&
            (s.entryType === 'session' || !s.entryType) &&
            s.status !== 'cancelled'
          );
          if (existing.length > 0) {
            const ex = existing[0];
            const docTxt = ex.doctor ? `مع ${formatDoctorName(ex.doctor)}` : '';
            this.app.showToast(`⚠️ تنبيه: تم تسجيل جلسة هذا اليوم للمريض (${patient.name}) بالفعل ${docTxt}`, 'warning');
          }
        } catch (_) {}
      }
    }

    this.updateBodyPartsCount();
    this.app.closeModal('modal-patient-picker');
  }

  setDoctorSelectValue(docIdentifier, docUid = '') {
    const docSelect = document.getElementById('session-doctor-select');
    if (!docSelect) return;

    if (!docIdentifier && !docUid) {
      docSelect.value = '';
      this.app?.updateCustomSelectDisplay('session-doctor-select');
      return;
    }

    const targetUid = String(docUid || '').trim();
    const targetName = String(docIdentifier || '').trim();
    const cleanTarget = cleanDoctorName(targetName).toLowerCase();

    const options = Array.from(docSelect.options);

    // 1. Try UID match if UID provided
    let match = targetUid ? options.find(o => o.getAttribute('data-uid') === targetUid || (o.value && o.value === targetUid)) : null;

    // 2. Try exact value match
    if (!match && targetName) {
      match = options.find(o => o.value && o.value.trim() === targetName);
    }

    // 3. Try robust doctor matching with Arabic normalization & title stripping
    if (!match && (targetUid || targetName)) {
      match = options.find(o => {
        const oUid = o.getAttribute('data-uid') || '';
        const oName = o.textContent || o.value || '';
        return isDoctorMatch({ doctorUid: oUid, doctor: oName }, targetUid, targetName);
      });
    }

    if (match) {
      docSelect.value = match.value;
    } else if (targetName) {
      docSelect.value = targetName;
    }
    if (this.entryMode === 'examination' && (match?.value || targetName)) {
      const chosen = match?.value || targetName;
      if (!isDoctorExamining(chosen)) {
        if (typeof this.app?.showToast === 'function') {
          this.app.showToast(`⚠️ تنبيه: الطبيب (${chosen}) ليس لديه صلاحية إجراء كشف، يرجى اختيار طبيب له حق الكشف`, 'warning');
        }
      }
    }
    this.app?.updateCustomSelectDisplay('session-doctor-select');
  }

  renderSessionProgramsList(selectedCode = null) {
    const container = document.getElementById('session-program-segmented-container');
    if (!container) return;

    let programs = [];
    try {
      programs = (typeof db.getClinicalPrograms === 'function')
        ? db.getClinicalPrograms(false)
        : [];
    } catch (_) {}

    if (!Array.isArray(programs)) programs = [];

    if (programs.length === 0) return;

    const currentChecked = selectedCode || container.querySelector('input[name="session-program-type"]:checked')?.value || 'regular';

    container.innerHTML = programs.map(p => {
      const isChecked = (p.id === currentChecked || p.code === currentChecked);
      const safeId = escapeHTML(p.id || p.code || 'regular');
      const safeName = escapeHTML(p.name || p.shortName || 'عام');
      const safeIcon = escapeHTML(p.icon || 'fa-solid fa-notes-medical');
      const patPrice = typeof p.defaultPatientPrice === 'number' ? p.defaultPatientPrice : 0;

      return `
        <label class="program-pill-opt">
          <input type="radio" name="session-program-type" value="${safeId}" data-patient-price="${patPrice}" ${isChecked ? 'checked' : ''}>
          <span class="program-pill-btn">
            <i class="${safeIcon}"></i> ${safeName}
          </span>
        </label>
      `;
    }).join('');

    this.updateSessionProgramHintBadge();
  }

  onSessionProgramChanged(e) {
    const radio = e.target;
    if (!radio || !radio.checked) return;
    this.updateSessionProgramHintBadge();

    // Auto-Pricing feature (Phase 3):
    // When a program has defaultPatientPrice > 0, auto-fill the session amount paid
    const progId = radio.value;
    const prog = (typeof db.getClinicalProgramById === 'function') ? db.getClinicalProgramById(progId) : null;
    const patPrice = (prog && typeof prog.defaultPatientPrice === 'number' && prog.defaultPatientPrice > 0)
      ? prog.defaultPatientPrice
      : (parseFloat(radio.getAttribute('data-patient-price')) || 0);

    const amountInput = document.getElementById('session-amount-paid');
    const payType = document.getElementById('session-pay-type-hidden')?.value || 'cash';

    if (amountInput && patPrice > 0 && payType === 'cash') {
      amountInput.value = toArabicDigits(patPrice);
      if (typeof this.app?.showToast === 'function') {
        this.app.showToast(`تم تنزيل تسعيرة الجلسة (${patPrice} ج.م) تلقائياً`, 'info');
      }
    }
  }

  updateSessionProgramHintBadge() {
    const checkedRadio = document.querySelector('input[name="session-program-type"]:checked');
    const hint = document.getElementById('session-program-badge-hint');
    if (!hint) return;

    if (!checkedRadio) {
      hint.textContent = 'تأهيل عام';
      return;
    }

    const progId = checkedRadio.value;
    const prog = (typeof db.getClinicalProgramById === 'function') ? db.getClinicalProgramById(progId) : null;
    if (prog) {
      hint.textContent = prog.name || prog.shortName;
    } else {
      if (progId === 'scoliosis') hint.textContent = 'Scoliosis';
      else if (progId === 'hemiplegia') hint.textContent = 'Hemiplegia';
      else if (progId === 'quadriplegia' || progId === 'pediatric') hint.textContent = 'Quadriplegia';
      else hint.textContent = 'تأهيل عام';
    }
  }

  setSessionProgramType(prog = 'regular') {
    let p = (prog || 'regular').trim().toLowerCase();
    if (p === 'pediatric') p = 'quadriplegia';

    const progObj = (typeof db?.getClinicalProgramById === 'function') ? db.getClinicalProgramById(p) : null;
    if (progObj && progObj.id) {
      p = progObj.id.toLowerCase();
    }

    const container = document.getElementById('session-program-segmented-container');
    if (container) {
      const radios = container.querySelectorAll('input[name="session-program-type"]');
      let matched = false;
      radios.forEach(r => {
        const isMatch = (r.value.toLowerCase() === p);
        r.checked = isMatch;
        if (isMatch) matched = true;
      });

      if (!matched && radios.length > 0) {
        this.renderSessionProgramsList(p);
      } else {
        this.updateSessionProgramHintBadge();
      }
    } else {
      this.updateSessionProgramHintBadge();
    }
  }

  async autoRestoreLastSessionSettings(patient) {
    if (!patient || !patient.id) return;
    try {
      const allSessions = await db.getSessionsForPatient(patient.id, false, patient.name);
      const lastSession = getLatestTherapySession(allSessions);

      if (lastSession) {
        // 1. Doctor: restore doctor from last session if available, fallback to patient.doctor
        const docToSelect = (lastSession.doctor && lastSession.doctor !== 'طبيب المركز') ? lastSession.doctor : (patient.doctor || lastSession.doctor);
        const docUidToSelect = lastSession.doctorUid || patient.doctorUid || '';
        this.setDoctorSelectValue(docToSelect, docUidToSelect);

        // 2. Body Parts: restore from patient.bodyParts first (if edited on card), fallback to lastSession
        let savedParts = [];
        if (Array.isArray(patient.bodyParts) && patient.bodyParts.length > 0) {
          savedParts = [...patient.bodyParts];
        } else if (Array.isArray(lastSession.bodyParts) && lastSession.bodyParts.length > 0) {
          savedParts = [...lastSession.bodyParts];
        } else if (patient.affectedArea) {
          savedParts = patient.affectedArea.split(/[,،]/).map(s => s.trim()).filter(Boolean);
        }
        this.renderBodyPartsChips(savedParts);

        // 3. Special Session Checkbox & Clinical Program
        const chkSpecial = document.getElementById('session-is-special');
        if (chkSpecial) {
          chkSpecial.checked = Boolean(lastSession.isSpecial || lastSession.sessionPricingType === 'special');
        }
        const prog = lastSession.programId || lastSession.sessionPricingType || lastSession.programType || patient.programId || patient.programType || 'regular';
        this.setSessionProgramType(prog);

        // 4. Amount Paid: restore last session's amount paid
        const amountInput = document.getElementById('session-amount-paid');
        if (amountInput && lastSession.amountPaid !== undefined && lastSession.amountPaid !== null && lastSession.amountPaid !== '') {
          amountInput.value = toArabicDigits(lastSession.amountPaid);
        }

        // 5. Notes: restore last session's notes
        const notesInput = document.getElementById('session-notes');
        if (notesInput) {
          notesInput.value = lastSession.notes || '';
        }

        if (typeof this.app?.showToast === 'function') {
          const partsCount = savedParts.length;
          const countText = partsCount === 1 ? 'عضو واحد' : partsCount === 2 ? 'عضوان' : `${partsCount} أعضاء`;
          this.app.showToast(`تم استرجاع إعدادات آخر جلسة للمريض تلقائياً (${countText})`, 'info');
        }
      } else {
        // Patient has no previous physical therapy sessions -> Default clean state
        this.setDoctorSelectValue(patient.doctor, patient.doctorUid || '');
        let savedParts = [];
        if (Array.isArray(patient.bodyParts) && patient.bodyParts.length > 0) {
          savedParts = [...patient.bodyParts];
        } else if (patient.affectedArea) {
          savedParts = patient.affectedArea.split(/[,،]/).map(s => s.trim()).filter(Boolean);
        }
        this.renderBodyPartsChips(savedParts);
        const chkSpecial = document.getElementById('session-is-special');
        if (chkSpecial) chkSpecial.checked = false;
        const notesInput = document.getElementById('session-notes');
        if (notesInput) notesInput.value = '';
        const amountInput = document.getElementById('session-amount-paid');
        if (amountInput) {
          if (patient.billing === 'insurance') {
            amountInput.value = '';
            amountInput.placeholder = '٠';
          } else {
            const pProg = patient.programType || patient.clinicalSheet?.programType || 'regular';
            const progObj = (typeof db.getClinicalProgramById === 'function') ? db.getClinicalProgramById(pProg) : null;
            if (progObj && typeof progObj.defaultPatientPrice === 'number' && progObj.defaultPatientPrice > 0) {
              amountInput.value = toArabicDigits(progObj.defaultPatientPrice);
            } else {
              amountInput.value = '';
            }
          }
        }
      }
    } catch (err) {
      console.warn('Error in autoRestoreLastSessionSettings:', err);
      if (patient?.doctor) {
        this.setDoctorSelectValue(patient.doctor, patient.doctorUid || '');
      }
    }
  }

  resetPatientSelection() {
    this.selectedPatientId = null;
    this.selectedPatient = null;
    document.getElementById('session-patient-id').value = '';
    const trigger = document.getElementById('patient-picker-trigger');
    const selectedBox = document.getElementById('selected-patient-box');
    if (trigger) {
      trigger.classList.remove('d-none');
      trigger.style.display = 'flex';
    }
    if (selectedBox) {
      selectedBox.classList.add('d-none');
      selectedBox.style.display = 'none';
    }

    const paymentContainer = document.getElementById('session-payment-method-container');
    if (paymentContainer) {
      paymentContainer.innerHTML = `
        <div class="payment-method-placeholder-compact">
          <i class="fa-solid fa-hand-pointer text-primary"></i> <span>يُحدد تلقائياً عند اختيار المريض</span>
        </div>
      `;
    }
    const amountLabel = document.getElementById('session-amount-label');
    if (amountLabel) amountLabel.textContent = 'المبلغ المدفوع بالدرج (ج.م) *';
    const payTypeInput = document.getElementById('session-pay-type-hidden');
    if (payTypeInput) payTypeInput.value = 'cash';
    const insNameInput = document.getElementById('session-insurance-name');
    if (insNameInput) insNameInput.value = '';

    if (!this.editingSessionId) {
      this.renderBodyPartsChips([]);
      const chkSpecial = document.getElementById('session-is-special');
      if (chkSpecial) chkSpecial.checked = false;
      const amtInput = document.getElementById('session-amount-paid');
      if (amtInput) amtInput.value = '';
      const notesInput = document.getElementById('session-notes');
      if (notesInput) notesInput.value = '';
      const docSelect = document.getElementById('session-doctor-select');
      if (docSelect) {
        docSelect.value = '';
        this.app.updateCustomSelectDisplay('session-doctor-select');
      }
    }
  }

  async handleSaveSession(e) {
    e.preventDefault();
    const submitBtn = e.target.querySelector('button[type="submit"]');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> جاري تسجيل الجلسة...';
      setTimeout(() => {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<i class="fa-solid fa-check"></i> حفظ الجلسة';
      }, 1500);
    }
    const currentUser = auth.getCurrentUser();
    
    if (!this.selectedPatientId) {
      await this.app.showAlert('يرجى اختيار المريض من السجل أولاً لتسجيل الجلسة.', 'تنبيه', 'warning');
      this.openPatientPicker();
      return;
    }

    const patients = await db.getPatients();
    const patient = patients.find(p => p.id === this.selectedPatientId);
    const patientName = patient ? patient.name : 'مريض';

    const docSelectEl = document.getElementById('session-doctor-select');
    const doctor = (docSelectEl?.value || '').trim();
    if (!doctor || doctor === '') {
      await this.app.showAlert(
        'يرجى اختيار الطبيب المعالج الذي أجرى ' + (this.entryMode === 'examination' ? 'الكشف' : 'الجلسة') + ' أولاً.',
        'بيانات ناقصة: اختيار الطبيب',
        'warning'
      );
      return;
    }
    const selectedDoctorOpt = docSelectEl?.options[docSelectEl.selectedIndex];
    let doctorUid = selectedDoctorOpt?.getAttribute('data-uid') || '';
    let matchedDoc = null;
    if (doctor) {
      const docList = await db.getDoctorsList();
      matchedDoc = docList.find(d => isDoctorMatch(d, null, doctor)) || null;
      if (matchedDoc && !doctorUid) {
        doctorUid = matchedDoc.uid;
      }
    }
    if (!doctorUid && patient?.doctor && isDoctorMatch(patient, null, doctor)) {
      doctorUid = patient.doctorUid || '';
    }

    // Every new session must carry an authoritative doctor UID.
    // Historical sessions may lack it; new writes must not.
    if (!doctorUid) {
      await this.app.showAlert(
        'تعذر تحديد هوية الطبيب بشكل موثوق. يرجى اختيار الطبيب من قائمة الأطباء ثم المحاولة مرة أخرى.',
        'هوية الطبيب غير متاحة',
        'warning'
      );
      return;
    }

    if (this.entryMode === 'examination' && !isDoctorExamining(doctor, matchedDoc)) {
      await this.app.showAlert(
        `الطبيب (${doctor}) ليس لديه صلاحية إجراء كشف سريري. يرجى اختيار طبيب له حق الكشف لإتمام التسجيل.`,
        'صلاحية الكشف غير متوفرة',
        'warning'
      );
      return;
    }
    
    // Body parts selection (Required for session, skipped for examination)
    let selectedParts = [];
    if (this.entryMode === 'session') {
      selectedParts = this.getSelectedBodyParts();
      if (selectedParts.length === 0) {
        await this.app.showAlert('يرجى تحديد عضو واحد على الأقل تم علاجه في الجلسة (اضغط على أزرار الأعضاء المعالجة).', 'تنبيه', 'warning');
        return;
      }
    }

    let payType = 'cash';
    let insuranceName = '';
    let contractType = '-';

    if (this.entryMode === 'examination') {
      if (this.examType === 'contract') {
        payType = 'insurance';
        const compSelect = document.getElementById('exam-contract-company-select');
        insuranceName = (compSelect?.value || patient?.insuranceCompany || document.getElementById('session-insurance-name')?.value || '').trim();
        const selOpt = compSelect?.options[compSelect?.selectedIndex];
        contractType = selOpt?.getAttribute('data-contract') || patient?.contractType || 'direct';
        if (!insuranceName) {
          await this.app.showAlert('يرجى اختيار شركة التعاقد المحول منها المريض للكشف.', 'بيانات ناقصة', 'warning');
          return;
        }
      } else {
        payType = 'cash';
        insuranceName = '';
        contractType = '-';
      }
    } else {
      const isPatientInsured = Boolean(
        patient?.billing === 'insurance' ||
        (patient?.insuranceCompany && String(patient?.insuranceCompany).trim().length > 0)
      );
      payType = isPatientInsured ? 'insurance' : 'cash';
      if (payType === 'insurance') {
        insuranceName = (patient?.insuranceCompany || document.getElementById('session-insurance-name')?.value || '').trim();
        contractType = patient?.contractType || document.getElementById('session-contract-type-hidden')?.value || 'direct';
      }
    }

    const amountPaid = parseFloat(toEnglishDigits(document.getElementById('session-amount-paid').value)) || 0;
    const notes = document.getElementById('session-notes').value.trim();

    const dateEl = document.getElementById('session-date');
    const sessionDateVal = toISODate(dateEl?.value) || toISODate(dateEl?.dataset?.isoDate) || toISODate(this.currentSessionDate) || getLocalDateStr();
    this.currentSessionDate = sessionDateVal;
    const isEdit = Boolean(this.editingSessionId);
    let isOverrideDuplicate = false;

    // Duplicate Prevention & Confirmation Override (Sessions & Examinations)
    if (!isEdit) {
      try {
        const isExam = (this.entryMode === 'examination');
        const itemLabel = isExam ? 'كشف' : 'جلسة';
        const existingOnDate = (await db.getSessions(sessionDateVal) || []).filter(s =>
          s.patientId === this.selectedPatientId &&
          !s.isHomeVisit && s.visitType !== 'home' &&
          (isExam ? s.entryType === 'examination' : (s.entryType === 'session' || !s.entryType)) &&
          s.status !== 'cancelled'
        );
        if (existingOnDate.length > 0) {
          const ex = existingOnDate[0];
          const docTxt = ex.doctor ? `مع (${formatDoctorName(ex.doctor)})` : '';
          const timeTxt = ex.recordedAt ? ` في تمام الساعة (${toArabicDigits(ex.recordedAt)})` : '';
          const partsTxt = (!isExam && Array.isArray(ex.bodyParts) && ex.bodyParts.length > 0) ? ` [${ex.bodyParts.join('، ')}]` : '';
          const formattedDate = toArabicDate(sessionDateVal);

          const warningMsg = `المريض (${patientName}) مسجل له ${itemLabel} بالفعل في هذا التاريخ (${formattedDate}) ${docTxt}${timeTxt}${partsTxt}.

هل ترغب في التراجع وإلغاء التسجيل، أم المتابعة لتسجيل ${itemLabel} إضافي لنفس المريض اليوم؟`;

          const proceed = await this.app.showConfirm(
            warningMsg,
            `⚠️ تنبيه: ${itemLabel} مكرر لنفس المريض اليوم`,
            `متابعة وتسجيل ${itemLabel} إضافي ⚠️`,
            'تراجع وإلغاء التسجيل',
            'btn btn-warning',
            'warning'
          );

          if (!proceed) {
            if (submitBtn) {
              submitBtn.disabled = false;
              submitBtn.innerHTML = isExam ? '<i class="fa-solid fa-stethoscope"></i> حفظ الكشف' : '<i class="fa-solid fa-check"></i> حفظ الجلسة';
            }
            return;
          }
          isOverrideDuplicate = true;
        }
      } catch (dupErr) {
        console.warn('Duplicate record check notice:', dupErr);
      }
    }

    // Calculate session number for patient's approval cycle (Option A rollover & explicit cycle start dates)
    let sessionNumber = 1;
    let cycleNumber = 1;
    let approvedSessionsTotal = 12;
    if (this.entryMode === 'session' && patient) {
      try {
        const allPatientSessions = (await db.getSessionsForPatient(patient.id, false, patient.name)).filter(x => (x.entryType === 'session' || !x.entryType) && x.status !== 'cancelled');
        const approvedTotal = parseInt(patient.approvedSessions, 10) || 12;
        approvedSessionsTotal = approvedTotal;

        const hasExplicitRenewal = Boolean(patient.lastRenewalDate || (Array.isArray(patient.approvalCycles) && patient.approvalCycles.length > 1));
        const cycleOpts = {
          currentApprovalStartDate: hasExplicitRenewal ? patient.currentApprovalStartDate : '',
          approvalCycles: hasExplicitRenewal ? patient.approvalCycles : null
        };

        if (isEdit && this.editingSessionId) {
          const seqMap = sequencePatientSessionsChronologically(allPatientSessions, approvedTotal, cycleOpts);
          const info = seqMap.get(this.editingSessionId);
          if (info) {
            sessionNumber = info.sessionNumber;
            cycleNumber = info.cycleNumber;
          }
        } else {
          const simulated = [...allPatientSessions, { id: 'temp_new', date: sessionDateVal, entryType: 'session' }];
          const seqMap = sequencePatientSessionsChronologically(simulated, approvedTotal, cycleOpts);
          const info = seqMap.get('temp_new');
          if (info) {
            sessionNumber = info.sessionNumber;
            cycleNumber = info.cycleNumber;
          }
        }
      } catch (_) {}
    }

    const isSpecial = (this.entryMode === 'session') && Boolean(document.getElementById('session-is-special')?.checked);
    const progRadio = document.querySelector('input[name="session-program-type"]:checked');
    const selectedProgram = progRadio ? progRadio.value : (patient?.programId || patient?.programType || 'regular');
    const formattedDoctor = formatDoctorName(doctor);

    const sessionData = {
      id: this.editingSessionId || null,
      entryType: this.entryMode, // 'session' | 'examination'
      examType: this.entryMode === 'examination' ? this.examType : null,
      isSpecial,
      programId: selectedProgram,
      sessionPricingType: selectedProgram,
      programType: selectedProgram,
      date: sessionDateVal,
      patientId: this.selectedPatientId,
      patientName,
      doctor: formattedDoctor,
      doctorUid,
      bodyParts: this.entryMode === 'examination' ? [] : selectedParts,
      bodyPartsCount: this.entryMode === 'examination' ? 0 : selectedParts.length,
      payType,
      insuranceName,
      contractType,
      amountPaid,
      notes,
      sessionNumber,
      cycleNumber,
      approvedSessionsTotal,
      approvedBodyPartsTotal: patient?.approvedBodyParts || 1
    };

    const saveRes = await db.saveSession(sessionData, currentUser);
    this.newlyAddedSessionId = (saveRes && saveRes.id) ? saveRes.id : (sessionData.id || this.editingSessionId);

    // Keep the patient picker ordered by the most recent completed interaction.
    // Only a newly recorded session/examination changes this timestamp; editing a
    // historical record must not unexpectedly reorder the picker.
    // Best-effort patient touch-ups run WITHOUT blocking the save feedback
    // (fire-and-forget with stall guard offline; results merged back on success).
    if (patient && !isEdit) {
      const interactionAt = new Date().toISOString();
      withOfflineStallGuard(db.savePatient({ ...patient, lastInteractionAt: interactionAt }, currentUser), 2500).then(
        () => { patient.lastInteractionAt = interactionAt; },
        (e) => { if (!isStallError(e)) console.warn('Update patient interaction timestamp notice:', e); }
      );
    }

    // Dynamic Treating / Examining Doctor Synchronization:
    if (patient && doctor) {
      const isExamMode = (this.entryMode === 'examination');
      const updatePayload = { ...patient };
      let needsPatientSave = false;

      if (isExamMode) {
        if (patient.examiningDoctor !== formattedDoctor) {
          updatePayload.examiningDoctor = formattedDoctor;
          updatePayload.examiningDoctorUid = doctorUid || '';
          needsPatientSave = true;
        }
        if (!patient.doctor || patient.doctor === '' || patient.doctor === 'طبيب المركز') {
          updatePayload.doctor = formattedDoctor;
          updatePayload.doctorUid = doctorUid || '';
          needsPatientSave = true;
        }
      } else {
        // Therapy Session: update active treating doctor to the latest doctor who performed this session
        if (patient.doctor !== formattedDoctor || patient.lastTreatingDoctor !== formattedDoctor) {
          updatePayload.doctor = formattedDoctor;
          updatePayload.doctorUid = doctorUid || '';
          updatePayload.lastTreatingDoctor = formattedDoctor;
          updatePayload.lastTreatingDoctorUid = doctorUid || '';
          needsPatientSave = true;
        }
      }

      if (needsPatientSave) {
        withOfflineStallGuard(db.savePatient(updatePayload, currentUser), 2500).then(
          () => { Object.assign(patient, updatePayload); },
          (e) => { if (!isStallError(e)) console.warn('Sync doctor to patient notice:', e); }
        );
      }
    }

    // Synchronize session body parts back to patient record if not set
    if (patient && selectedParts.length > 0) {
      const pCurrentParts = Array.isArray(patient.bodyParts) ? patient.bodyParts : [];
      if (pCurrentParts.length === 0) {
        withOfflineStallGuard(db.savePatient({
          ...patient,
          bodyParts: selectedParts,
          affectedArea: selectedParts.join('، ')
        }, currentUser), 2500).then(
          () => {
            patient.bodyParts = selectedParts;
            patient.affectedArea = selectedParts.join('، ');
          },
          (e) => { if (!isStallError(e)) console.warn('Sync patient body parts notice:', e); }
        );
      }
    }

    // Automatic Appointment Sync: best-effort, never blocks save feedback.
    (async () => {
      try {
        if (typeof db.getAppointments === 'function' && typeof db.updateAppointmentStatus === 'function') {
          const allAppts = await withOfflineStallGuard(db.getAppointments(), 2500);
          const matchedAppt = allAppts.find(a =>
            a.patientId === this.selectedPatientId &&
            (a.date === sessionDateVal || !a.date) &&
            a.status !== 'completed'
          );
          if (matchedAppt) {
            await withOfflineStallGuard(db.updateAppointmentStatus(matchedAppt.id, 'attended', {
              attendedAt: new Date().toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' })
            }), 2500);
            matchedAppt.status = 'attended';
          }
        }
      } catch (syncErr) {
        if (!isStallError(syncErr)) console.warn('Sync appointment status notice:', syncErr);
      }
    })();
    // Trigger Push Notification to Attending Doctor on Patient Arrival (v2.10.0)
    if (!isEdit && (doctorUid || doctor)) {
      try {
        const progObj = (typeof db.getClinicalProgramById === 'function') ? db.getClinicalProgramById(selectedProgram) : null;
            const progLabel = progObj?.shortName || progObj?.name || selectedProgram || 'علاج طبيعي عام';
        const partsText = selectedParts.length > 0 ? selectedParts.join('، ') : '';
        const titleText = this.entryMode === 'examination' ? `حضور كشف: ${patientName}` : `حضور مريض: ${patientName}`;
        const formattedDoc = formatDoctorName(doctor);
        const bodyText = `${this.entryMode === 'examination' ? 'كشف سريري' : 'جلسة ' + progLabel}${partsText ? ' (' + partsText + ')' : ''} مع ${formattedDoc}`;

        window.app?.notificationsManager?.sendNotification({
          type: 'patient_checkin',
          title: titleText,
          body: bodyText,
          target: { doctorUid: doctorUid || '', doctorName: formattedDoc },
          data: { screen: 'doctor-dashboard', patientId: this.selectedPatientId }
        });
      } catch (notifErr) {
        console.warn('Session notification dispatch notice:', notifErr);
      }
    }

    this.currentPage = 1;
    
    let auditAction = isEdit ? 'تعديل جلسة' : 'تسجيل جلسة';
    let auditDesc = '';
    const overrideNote = isOverrideDuplicate ? ' [حركة إضافية بنفس التاريخ بموافقة المستخدم]' : '';
    const auditDoc = formatDoctorName(doctor);
    if (this.entryMode === 'examination') {
      auditAction = isEdit ? 'تعديل كشف' : 'تسجيل كشف';
      auditDesc = isEdit
        ? `تعديل بيانات كشف المريض ${patientName} بتاريخ ${sessionDateVal} (${this.examType === 'contract' ? 'كشف تعاقد: ' + insuranceName : 'كشف نقدي'} - مسدد: ${amountPaid} ج.م)`
        : `تسجيل كشف للمريض ${patientName} مع ${auditDoc} بتاريخ ${sessionDateVal} (${this.examType === 'contract' ? 'كشف تعاقد: ' + insuranceName : 'كشف نقدي'} - مسدد: ${amountPaid} ج.م)${overrideNote}`;
    } else {
      const specialNote = isSpecial ? ' [جلسة خاصة]' : '';
      auditDesc = isEdit
        ? `تعديل بيانات جلسة${specialNote} للمريض ${patientName} بتاريخ ${sessionDateVal} (مسدد: ${amountPaid} ج.م)`
        : `تسجيل جلسة${specialNote} للمريض ${patientName} مع ${auditDoc} بتاريخ ${sessionDateVal} (${selectedParts.length} أعضاء: ${selectedParts.join('، ')} - مسدد: ${amountPaid} ج.م)${overrideNote}`;
    }

    withOfflineStallGuard(db.logAudit(auditAction, auditDesc, currentUser), 2500).catch(() => {});
    const wasQueuedOffline = Boolean(saveRes && saveRes._queuedOffline);
    const toastMsg = wasQueuedOffline
      ? 'تم الحفظ محليا — سيُرسل تلقائيا عند عودة الإنترنت'
      : isEdit 
      ? (this.entryMode === 'examination' ? 'تم تعديل بيانات الكشف بنجاح' : 'تم تعديل بيانات الجلسة بنجاح')
      : (this.entryMode === 'examination' ? 'تم تسجيل وحفظ الكشف بنجاح' : 'تم تسجيل وحفظ الجلسة بنجاح');
    this.app.showToast(toastMsg);
    this.resetSessionForm();
    this.renderAllInsuranceChips();
    this.renderBodyPartsChips();
    try {
      await withOfflineStallGuard(this.loadTodaySessions(), 2500);
    } catch (e) { if (!isStallError(e)) throw e; }
    
    // التحديث الفوري للحسابات والتقرير اليومي
    try {
      await withOfflineStallGuard(this.app.financeManager.loadDailyReport(), 2500);
    } catch (e) { if (!isStallError(e)) throw e; }
    if (this.app?.doctorDashboardManager && typeof this.app.doctorDashboardManager.handleLocalSessionChange === 'function') {
      this.app.doctorDashboardManager.handleLocalSessionChange(isEdit ? 'updated' : 'created', this.newlyAddedSessionId, sessionData);
    }
    // التحديث الفوري لشيت المريض وسجل الجلسات (محلياً ولحظياً)
    if (this.app?.patientsManager && typeof this.app.patientsManager.handleLocalSessionChange === 'function') {
      this.app.patientsManager.handleLocalSessionChange(isEdit ? 'updated' : 'created', this.newlyAddedSessionId, {
        ...sessionData,
        id: this.newlyAddedSessionId
      });
    }
  }


  // ================= Dynamic Body Parts Custom Multi-Picker =================
  updateBodyPartsPickerButtonPreview(selectedParts = []) {
    this.selectedBodyParts = Array.isArray(selectedParts) ? [...selectedParts] : [];
    const previewEl = document.getElementById('session-body-parts-preview');
    const badgeEl = document.getElementById('session-body-parts-badge');
    const countEl = document.getElementById('selected-parts-count');

    if (badgeEl) badgeEl.textContent = `${toArabicDigits(this.selectedBodyParts.length)} أعضاء`;
    if (countEl) countEl.textContent = this.selectedBodyParts.length;

    if (previewEl) {
      if (this.selectedBodyParts.length === 0) {
        previewEl.innerHTML = `<span style="color: var(--text-muted); font-size: 0.88rem;">-- اضغط لاختيار وتحديد الأعضاء المعالجة --</span>`;
      } else {
        previewEl.innerHTML = this.selectedBodyParts.map(part => `
          <span class="clinical-selected-chip">
            <i class="fa-solid fa-bone"></i> <span>${escapeHTML(part)}</span>
          </span>
        `).join('');
      }
    }

    // Populate hidden container for backward compatibility
    const hiddenContainer = document.getElementById('body-parts-container');
    if (hiddenContainer) {
      hiddenContainer.innerHTML = this.selectedBodyParts.map(p => `
        <button type="button" class="chip-choice selected" data-part="${escapeHTML(p)}"></button>
      `).join('');
    }

    this.updateBodyPartsCount();
  }

  renderBodyPartsChips(selectedParts = []) {
    this.updateBodyPartsPickerButtonPreview(selectedParts);
  }

  toggleBodyPartsEditMode() {
    this.bodyPartsEditMode = !this.bodyPartsEditMode;
    const isEdit = this.bodyPartsEditMode;

    const btn = document.getElementById('btn-toggle-chips-body-parts');
    if (btn) {
      if (isEdit) {
        btn.className = 'btn-edit-chips active';
        btn.innerHTML = '<i class="fa-solid fa-check"></i> <span class="edit-text">تم الانتهاء</span>';
      } else {
        btn.className = 'btn-edit-chips';
        btn.innerHTML = '<i class="fa-solid fa-pen-to-square"></i> <span class="edit-text">تعديل الأزرار</span>';
      }
    }

    const curSelected = this.getSelectedBodyParts();
    this.renderBodyPartsChips(curSelected);
  }

  async deleteBodyPart(partName) {
    const confirmed = await this.app.showConfirm(`هل أنت متأكد من حذف زر "${partName}" نهائياً؟`, 'حذف زر');
    if (confirmed) {
      await db.deleteClinicalOption('body_parts', partName);
      const curSelected = this.getSelectedBodyParts().filter(p => p !== partName);
      this.renderBodyPartsChips(curSelected);
      this.app.showToast(`تم حذف زر "${partName}"`);
    }
  }

  async promptAddBodyPart() {
    const name = await this.app.showPrompt(
      'اكتب اسم العضو المعالج الجديد لإضافته كزر دائم:',
      'إضافة عضو معالج جديد',
      'مثال: الفقرات الصدرية'
    );
    if (name && name.trim()) {
      await db.addClinicalOption('body_parts', name.trim());
      const curSelected = this.getSelectedBodyParts();
      curSelected.push(name.trim());
      this.renderBodyPartsChips(curSelected);
      this.app.showToast(`تمت إضافة زر "${name.trim()}" بنجاح`);
    }
  }

    // ================= Insurance Interactive Buttons =================
  renderAllInsuranceChips() {
    this.renderInsuranceChips('direct', 'session-ins-direct-container');
    this.renderInsuranceChips('indirect', 'session-ins-indirect-container');
  }

  renderInsuranceChips(contractType, containerId) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const companies = db.getInsuranceCompanies(contractType);
    const selectedCompany = document.getElementById('session-insurance-name')?.value || '';
    const isEdit = Boolean(this.insEditMode);
    const icon = contractType === 'direct' ? 'fa-solid fa-file-contract' : 'fa-solid fa-handshake';

    let html = companies.map(comp => {
      const isSelected = comp === selectedCompany;
      const safeComp = comp.replace(/'/g, "\\'");
      const editClass = isEdit ? 'in-edit-mode' : '';
      const deleteIconHtml = isEdit
        ? `<span class="chip-delete-tag" data-action="delete-insurance" data-contract="${contractType}" data-company="${safeComp}" title="حذف الشركة"><i class="fa-solid fa-circle-xmark"></i></span>`
        : '';

      return `
        <button type="button" class="chip-choice sheet-chip chip-${contractType} ${isSelected ? 'selected' : ''} ${editClass}" data-action="select-insurance" data-contract="${contractType}" data-company="${safeComp}">
          <i class="${icon}"></i> <span>${comp}</span>
          ${deleteIconHtml}
        </button>
      `;
    }).join('');

    if (isEdit) {
      html += `
        <button type="button" class="chip-add-new-btn" data-action="add-insurance" data-contract="${contractType}" data-source="session">
          <i class="fa-solid fa-plus"></i> <span>إضافة شركة جديدة</span>
        </button>
      `;
    }

    container.innerHTML = html;
  }

  selectInsuranceCompany(contractType, compName) {
    if (this.insEditMode) return;

    const input = document.getElementById('session-insurance-name');
    if (input) input.value = compName;

    const preview = document.getElementById('session-selected-ins-preview');
    if (preview) preview.textContent = `المختارة: ${compName}`;

    // Highlight selected chip in both direct and indirect containers
    document.querySelectorAll('#session-ins-direct-container .sheet-chip, #session-ins-indirect-container .sheet-chip').forEach(btn => {
      const isMatch = btn.textContent.trim().includes(compName);
      btn.classList.toggle('selected', isMatch);
    });
  }

  onContractTypeChanged(contractType) {
    this.currentContractType = contractType;
    const directCont = document.getElementById('session-ins-direct-container');
    const indirectCont = document.getElementById('session-ins-indirect-container');

    if (directCont && indirectCont) {
      if (contractType === 'direct') {
        directCont.style.display = 'flex';
        indirectCont.style.display = 'none';
      } else {
        directCont.style.display = 'none';
        indirectCont.style.display = 'flex';
      }
    }
  }

  toggleInsuranceEditMode(_caller = 'session') {
    const user = auth.getCurrentUser();
    if (!RolesManager.canManageUsers(user)) {
      this.app.showAlert('تعديل وحذف شركات التأمين متاح لمدير المركز فقط.', 'صلاحية المدير');
      return;
    }

    this.insEditMode = !this.insEditMode;
    const isEdit = this.insEditMode;

    const btn = document.getElementById('btn-toggle-chips-ins-session');
    if (btn) {
      if (isEdit) {
        btn.className = 'btn-edit-chips active';
        btn.innerHTML = '<i class="fa-solid fa-check"></i> <span class="edit-text">تم الانتهاء</span>';
      } else {
        btn.className = 'btn-edit-chips';
        btn.innerHTML = '<i class="fa-solid fa-pen-to-square"></i> <span class="edit-text">تعديل الشركات</span>';
      }
    }

    this.renderAllInsuranceChips();
    this.renderBodyPartsChips();
  }

  async deleteInsuranceDirect(contractType, compName) {
    const user = auth.getCurrentUser();
    if (!RolesManager.canManageUsers(user)) return;

    const confirmed = await this.app.showConfirm(`هل أنت متأكد من حذف شركة "${compName}" نهائياً؟`, 'حذف شركة تأمين');
    if (confirmed) {
      await db.deleteInsuranceCompany(contractType, compName);
      this.renderAllInsuranceChips();
    this.renderBodyPartsChips();
      if (this.app.patientsManager) this.app.patientsManager.renderAllInsuranceChips();
      this.app.showToast(`تم حذف شركة "${compName}"`);
      await db.logAudit('حذف شركة تأمين', `حذف شركة ${compName} من قائمة ${contractType}`, user);
    }
  }

  openAddInsuranceModal(contractType, caller = 'session') {
    const user = auth.getCurrentUser();
    if (!RolesManager.canManageUsers(user)) {
      this.app.showAlert('إضافة شركات التأمين متاح لمدير المركز فقط.', 'صلاحية المدير');
      return;
    }

    document.getElementById('ins-target-contract').value = contractType;
    document.getElementById('ins-caller-context').value = caller;
    document.getElementById('ins-new-name').value = '';

    const rDirect = document.getElementById('new-ins-type-direct');
    const rIndirect = document.getElementById('new-ins-type-indirect');
    if (rDirect) rDirect.checked = (contractType === 'direct');
    if (rIndirect) rIndirect.checked = (contractType === 'indirect');

    this.app.openModal('modal-add-insurance-company');
  }

  async handleSaveNewCompany(e) {
    e.preventDefault();
    const contractType = document.getElementById('ins-target-contract').value;
    const nameInput = document.getElementById('ins-new-name');
    const name = nameInput.value.trim();

    if (!name || !contractType) return;

    await db.addInsuranceCompany(contractType, name);
    this.renderAllInsuranceChips();
    this.renderBodyPartsChips();
    if (this.app.patientsManager) this.app.patientsManager.renderAllInsuranceChips();

    this.selectInsuranceCompany(contractType, name);
    this.app.closeModal('modal-add-insurance-company');
    this.app.showToast(`تمت إضافة شركة "${name}" بنجاح`);
    await db.logAudit('إضافة شركة تأمين', `إضافة شركة ${name} في تعاقد ${contractType}`, auth.getCurrentUser());
  }


  setDateQuick(type) {
    if (type === 'today') {
      this.currentSessionDate = this.todayDateStr;
    } else if (type === 'yesterday') {
      const d = new Date();
      d.setDate(d.getDate() - 1);
      this.currentSessionDate = getLocalDateStr(d);
    }
    const dateInput = document.getElementById('session-date');
    if (dateInput) { dateInput.value = toArabicDate(this.currentSessionDate); dateInput.dataset.isoDate = this.currentSessionDate; }

    this.syncQuickDateButtons(this.currentSessionDate);
    this.updateDateLabel();
    this.loadTodaySessions();
  }

  syncQuickDateButtons(dateStr) {
    const btnToday = document.getElementById('btn-quick-sess-today');
    const btnYest = document.getElementById('btn-quick-sess-yesterday');
    const today = this.todayDateStr;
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

  updateDateLabel() {
    const label = document.getElementById('sessions-table-date-label');
    if (!label) return;
    if (this.currentSessionDate === this.todayDateStr) {
      label.innerHTML = 'اليوم';
    } else {
      const yest = new Date();
      yest.setDate(yest.getDate() - 1);
      const yestStr = getLocalDateStr(yest);
      if (this.currentSessionDate === yestStr) {
        label.innerHTML = `أمس • <bdi dir="ltr">${this.currentSessionDate}</bdi>`;
      } else {
        label.innerHTML = `<bdi dir="ltr">${this.currentSessionDate}</bdi>`;
      }
    }
  }

    scrollToFormTop() {
    try {
      window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
    } catch (_) {
      window.scrollTo(0, 0);
    }
    if (document.documentElement) {
      try {
        document.documentElement.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
      } catch (_) {
        document.documentElement.scrollTop = 0;
      }
    }
    if (document.body) {
      try {
        document.body.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
      } catch (_) {
        document.body.scrollTop = 0;
      }
    }
    const formEl = document.getElementById('form-log-session');
    const target = formEl?.closest('.card') || formEl || document.getElementById('view-sessions');
    if (target && typeof target.scrollIntoView === 'function') {
      try {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch (_) {
        target.scrollIntoView(true);
      }
    }
  }

  async editSession(sessionId) {
    this.scrollToFormTop();
    const s = await db.getSessionById(sessionId);
    if (!s) return;

    // 1. Switch to sessions view
    this.app.switchView('sessions');

    // 2. Set mode & exam type
    if (s.entryType === 'examination') {
      this.setEntryMode('examination');
      if (s.examType) {
        this.setExamType(s.examType);
      }
    } else {
      this.setEntryMode('session');
    }

    // 2. Set state
    this.editingSessionId = s.id;
    this.expandSessionForm();
    this.currentSessionDate = toISODate(s.date) || this.todayDateStr;
    const dateInput = document.getElementById('session-date');
    if (dateInput) { dateInput.value = toArabicDate(this.currentSessionDate); dateInput.dataset.isoDate = this.currentSessionDate; }
    this.updateDateLabel();

    // 3. Select patient
    await this.selectPatient(s.patientId);

    // 4. Select doctor
    this.setDoctorSelectValue(s.doctor, s.doctorUid || '');

    // 5. Select body parts & special case
    const savedParts = s.bodyParts || [];
    this.renderBodyPartsChips(savedParts);
    const chkSpecial = document.getElementById('session-is-special');
    if (chkSpecial) {
      chkSpecial.checked = Boolean(s.isSpecial || s.sessionPricingType === 'special');
    }
    const editProg = s.programId || s.sessionPricingType || s.programType || (s.isSpecial ? 'special' : 'regular');
    this.setSessionProgramType(editProg);

    // 6. Payment
    const payRadios = document.querySelectorAll('input[name="session-pay-type"]');
    payRadios.forEach(r => { r.checked = (r.value === s.payType); });

    const insFields = document.getElementById('session-insurance-fields');
    if (s.payType === 'insurance') {
      insFields.style.display = 'block';
      document.getElementById('session-insurance-name').value = s.insuranceName || '';
      const cRadios = document.querySelectorAll('input[name="session-contract-type"]');
      cRadios.forEach(r => { r.checked = (r.value === (s.contractType || 'direct')); });
    } else {
      insFields.style.display = 'none';
    }

    document.getElementById('session-amount-paid').value = toArabicDigits(s.amountPaid || 0);
    document.getElementById('session-notes').value = getCleanSessionNotes(s.notes);

    // 7. Update submit button
    const submitBtn = document.querySelector('#form-log-session button[type="submit"]');
    if (submitBtn) {
      submitBtn.innerHTML = '<i class="fa-solid fa-pen-to-square"></i> حفظ تعديل الجلسة';
      submitBtn.className = 'btn btn-success';
    }

    this.scrollToFormTop();
    requestAnimationFrame(() => {
      this.scrollToFormTop();
    });
    setTimeout(() => {
      this.scrollToFormTop();
    }, 120);
    this.app.showToast(`جاري تعديل جلسة: ${s.patientName}`);
  }

  resetSessionForm() {
    this.editingSessionId = null;
    this.selectedPatient = null;
    document.getElementById('form-log-session').reset();
    const docSelect = document.getElementById('session-doctor-select');
    if (docSelect) {
      docSelect.value = '';
      this.app.updateCustomSelectDisplay('session-doctor-select');
    }
    const dateInput = document.getElementById('session-date');
    if (dateInput) { dateInput.value = toArabicDate(this.currentSessionDate); dateInput.dataset.isoDate = this.currentSessionDate; }
    this.renderBodyPartsChips([]);
    const chkSpecial = document.getElementById('session-is-special');
    if (chkSpecial) chkSpecial.checked = false;
    const amtInput = document.getElementById('session-amount-paid');
    if (amtInput) amtInput.value = '';
    const countEl = document.getElementById('selected-parts-count');
    if (countEl) countEl.textContent = '0';
    const insF = document.getElementById('session-insurance-fields');
    if (insF) insF.style.display = 'none';
    this.resetPatientSelection();
    this.setEntryMode('session');
    this.collapseSessionForm();
  }

  async loadTodaySessions() {
    this.currentSessionDate = toISODate(this.currentSessionDate) || this.todayDateStr;
    if (!this._hasLoadedOnce && (!this.sessions || this.sessions.length === 0)) {
      this.renderSkeleton();
    }
    // Real-time zero-cost listener: subscribe to changes for the selected session date
    if (db.subscribeToTodaySessions && (!this._subscribedDate || this._subscribedDate !== this.currentSessionDate)) {
      if (this.unsubscribeSessions) {
        try { this.unsubscribeSessions(); } catch (_) {}
      }
      this._subscribedDate = this.currentSessionDate;
      try {
        this.unsubscribeSessions = db.subscribeToTodaySessions(this.currentSessionDate, async (updatedSessions) => {
          await this.renderTodaySessionsList(updatedSessions);
        });
      } catch (subErr) {
        console.warn('subscribeToTodaySessions attach notice:', subErr);
      }
    }

    try {
      const sessions = await db.getSessions(this.currentSessionDate);
      await this.renderTodaySessionsList(sessions);
    } catch (err) {
      console.warn('loadTodaySessions fetch notice:', err);
      await this.renderTodaySessionsList(this.sessions || []);
    }
    this.updateHomeVisitsBadge().catch(() => {});
  }

  renderSkeleton() {
    const mobileCardsContainer = document.getElementById('sessions-today-mobile-cards');
    if (mobileCardsContainer && (!this.sessions || this.sessions.length === 0)) {
      mobileCardsContainer.innerHTML = Array.from({ length: 4 }).map(() => `
        <div class="hero-styled-card skeleton-card" style="padding: 12px 14px; margin-bottom: 10px; border-radius: 14px;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
            <div style="display: flex; align-items: center; gap: 10px;">
              <div class="skeleton-shimmer skeleton-avatar" style="width: 36px; height: 36px;"></div>
              <div style="display: flex; flex-direction: column; gap: 5px;">
                <div class="skeleton-shimmer skeleton-line" style="width: 120px; height: 16px;"></div>
                <div class="skeleton-shimmer skeleton-line" style="width: 80px; height: 12px;"></div>
              </div>
            </div>
            <div class="skeleton-shimmer skeleton-badge" style="width: 60px;"></div>
          </div>
          <div style="display: flex; justify-content: space-between; align-items: center; padding-top: 8px; border-top: 1px dashed var(--border-color, #e2e8f0);">
            <div class="skeleton-shimmer skeleton-line" style="width: 90px; height: 12px;"></div>
            <div class="skeleton-shimmer skeleton-line" style="width: 50px; height: 12px;"></div>
          </div>
        </div>
      `).join('');
    }
  }

  async renderTodaySessionsList(sessionsList) {
    this._hasLoadedOnce = true;
    const rawSessions = Array.isArray(sessionsList) ? [...sessionsList] : [];
    // Strict isolation: Home visits must NOT appear in clinic daily sessions log
    const sessions = rawSessions.filter(s => !s.isHomeVisit && s.visitType !== 'home');
    sessions.sort((a, b) => {
      const timeA = a.createdAt || a.recordedAt || '';
      const timeB = b.createdAt || b.recordedAt || '';
      return timeB.localeCompare(timeA);
    });
    this.sessions = sessions;

    // Legacy doctor auto-registration notifications removed; clinical completion now flows through appointments/reception.
    const badge = document.getElementById("sessions-today-count-badge");
    const examsCount = sessions.filter(s => s.entryType === "examination").length;
    const sessCount = sessions.length - examsCount;
    if (badge) {
      if (examsCount > 0 && sessCount > 0) {
        badge.textContent = `${toArabicDigits(sessions.length)} حركات (${toArabicDigits(sessCount)} جلسة • ${toArabicDigits(examsCount)} كشف)`;
      } else if (examsCount > 0) {
        badge.textContent = `${toArabicDigits(examsCount)} كشف`;
      } else {
        badge.textContent = `${toArabicDigits(sessions.length)} جلسة`;
      }
    }

    await this.renderFilteredTodaySessions();
  }

  async renderFilteredTodaySessions() {
    const mobileCardsContainer = document.getElementById("sessions-today-mobile-cards");
    if (!mobileCardsContainer) return;
    const sessions = this.sessions || [];
    const q = (this.clinicSessionsSearchQuery || "").trim().toLowerCase();

    const filtered = q ? sessions.filter(s => {
      const safeP = (s.patientName || "").toLowerCase();
      const safeD = (s.doctor || "").toLowerCase();
      const safeI = (s.insuranceName || "").toLowerCase();
      const safeN = (s.notes || "").toLowerCase();
      const safeB = Array.isArray(s.bodyParts) ? s.bodyParts.join(" ").toLowerCase() : (s.bodyParts || "").toLowerCase();
      return safeP.includes(q) || safeD.includes(q) || safeI.includes(q) || safeN.includes(q) || safeB.includes(q);
    }) : sessions;

    if (sessions.length === 0) {
      mobileCardsContainer.innerHTML = `
        <div class="hero-styled-card" style="text-align: center; padding: 36px 20px; grid-column: 1 / -1;">
          <div style="width: 56px; height: 56px; border-radius: 50%; background: var(--primary-light); color: var(--primary); display: inline-flex; align-items: center; justify-content: center; font-size: 1.4rem; margin-bottom: 12px;">
            <i class="fa-solid fa-calendar-check"></i>
          </div>
          <div style="font-weight: 800; font-size: 1.05rem; color: var(--text-main);">لا توجد جلسات مسجلة اليوم</div>
          <div style="font-size: 0.84rem; color: var(--text-muted); margin-top: 5px; margin-bottom: 16px;">لم يتم تسجيل أي حضور لجلسات أو كشوفات في هذا التاريخ حتى الآن.</div>
          <button type="button" class="btn btn-primary btn-sm" onclick="app.switchView('patients')" style="display: inline-flex; align-items: center; gap: 8px; border-radius: 999px; padding: 8px 20px; font-weight: 700;">
            <i class="fa-solid fa-user-check"></i> <span>تسجيل جلسة من قائمة المرضى</span>
          </button>
        </div>
      `;
      this.applyViewModeUI();
      return;
    }

    if (filtered.length === 0 && q) {
      mobileCardsContainer.innerHTML = `
        <div class="hero-styled-card" style="text-align: center; padding: 32px 20px; grid-column: 1 / -1;">
          <div style="width: 48px; height: 48px; border-radius: 50%; background: rgba(239, 68, 68, 0.1); color: var(--danger); display: inline-flex; align-items: center; justify-content: center; font-size: 1.3rem; margin-bottom: 10px;">
            <i class="fa-solid fa-magnifying-glass"></i>
          </div>
          <div style="font-weight: 800; font-size: 0.98rem; color: var(--text-main); margin-bottom: 4px;">لا توجد حركات مطابقة لبحثك في جلسات اليوم</div>
          <div style="font-size: 0.82rem; color: var(--text-muted); margin-bottom: 12px;">لم يتم العثور على أي جلسة مطابقة لكلمة: "<strong>${escapeHTML(q)}</strong>"</div>
          <button type="button" class="btn btn-outline btn-sm" onclick="sessionsManager.clearClinicSearch()" style="border-radius: 999px; padding: 6px 16px; font-weight: 700;">
            <i class="fa-solid fa-xmark"></i> مسح كلمة البحث
          </button>
        </div>
      `;
      this.applyViewModeUI();
      return;
    }

    const currentUser = auth.getCurrentUser();
    const canDelete = RolesManager.canDelete(currentUser);
    const patientsList = await db.getPatients();
    const patientsMap = new Map(patientsList.map(p => [p.id, p]));

    const pageLimit = this.pageSize || 10;
    const totalPages = Math.ceil(filtered.length / pageLimit) || 1;
    if (this.currentPage > totalPages) this.currentPage = totalPages;
    if (this.currentPage < 1) this.currentPage = 1;

    const startIdx = (this.currentPage - 1) * pageLimit;
    const visibleSessions = filtered.slice(startIdx, startIdx + pageLimit);

      mobileCardsContainer.innerHTML = visibleSessions.map(s => {
        const isNewlyAdded = Boolean(s.id && s.id === this.newlyAddedSessionId);
        const rowHighlightClass = isNewlyAdded ? "session-row-newly-added" : "";
        const safeId = escapeHTML(s.id);
        const safePid = escapeHTML(s.patientId || "");
        const safePatient = escapeHTML(s.patientName);
        const safeDoc = escapeHTML(formatDoctorName(s.doctor));
        const safeIns = escapeHTML(s.insuranceName || "تعاقد");
        const safeAmount = formatArabicNumber(s.amountPaid);
        const safeRecAt = escapeHTML(toArabicDigits(s.recordedAt));
         const cleanNotes = getCleanSessionNotes(s.notes);
        const isExam = (s.entryType === "examination");

        const pObj = patientsMap.get(s.patientId);
        const isFemale = pObj?.gender === "female";
        const genderIcon = isFemale ? "fa-solid fa-venus" : (pObj?.gender === "male" ? "fa-solid fa-mars" : "fa-solid fa-user");
        const avatarClass = isFemale ? "female" : (pObj?.gender === "male" ? "male" : "");

        let billingBadge = "";
        if (isExam) {
          const isCashExam = (s.examType === "cash" || s.payType === "cash");
          billingBadge = isCashExam
            ? `<span class="pc-billing-tag pc-badge-cash"><i class="fa-solid fa-money-bill-wave"></i> نقدي</span>`
            : `<span class="pc-billing-tag pc-badge-direct" title="${safeIns}"><i class="fa-solid fa-file-contract"></i> كشف ${safeIns}</span>`;
        } else {
          if (s.payType === "cash") {
            billingBadge = `<span class="pc-billing-tag pc-badge-cash"><i class="fa-solid fa-money-bill-wave"></i> نقدي</span>`
          } else if (s.contractType === "direct") {
            billingBadge = `<span class="pc-billing-tag pc-badge-direct" title="${safeIns}"><i class="fa-solid fa-file-contract"></i> ${safeIns}</span>`;
          } else {
            billingBadge = `<span class="pc-billing-tag pc-badge-indirect" title="${safeIns}"><i class="fa-solid fa-handshake"></i> ${safeIns}</span>`;
          }
        }

        let sessionNumText = "";
        if (isExam) {
          sessionNumText = `<span style="color: var(--warning); font-weight: 700;"><i class="fa-solid fa-stethoscope"></i> كشف</span>`;
        } else {
          const approvedTotal = parseInt(s.approvedSessionsTotal) || parseInt(pObj?.approvedSessions) || 12;
          const sessNum = s.sessionNumber || 1;
          const cycleNum = s.cycleNumber || Math.floor(((s.sessionNumber || 1) - 1) / approvedTotal) + 1;
          const cycleSuffix = cycleNum > 1 ? ` (دورة ${toArabicDigits(cycleNum)})` : "";

          if (s.payType === "insurance") {
            const isLastVisit = sessNum >= approvedTotal || sessNum >= 12;
            const isNearEndVisit = !isLastVisit && (sessNum === 11 || (approvedTotal > 1 && sessNum === approvedTotal - 1));

            if (isLastVisit) {
              sessionNumText = `<span style="color: var(--danger); font-weight: 700;"><i class="fa-solid fa-calendar-check"></i> زيارة ${toArabicDigits(sessNum)} من ${toArabicDigits(approvedTotal)}${cycleSuffix}</span>`;
            } else if (isNearEndVisit) {
              sessionNumText = `<span style="color: var(--warning); font-weight: 700;"><i class="fa-solid fa-calendar-check"></i> زيارة ${toArabicDigits(sessNum)} من ${toArabicDigits(approvedTotal)}${cycleSuffix}</span>`;
            } else {
              sessionNumText = `<span><i class="fa-solid fa-calendar-check text-primary"></i> زيارة ${toArabicDigits(sessNum)} من ${toArabicDigits(approvedTotal)}${cycleSuffix}</span>`;
            }
          } else {
            sessionNumText = `<span><i class="fa-solid fa-calendar-check text-primary"></i> الجلسة ${toArabicDigits(sessNum)}${cycleSuffix}</span>`;
          }
        }

        const safeParts = Array.isArray(s.bodyParts)
          ? s.bodyParts.map(b => escapeHTML(b)).join(" ▪ ")
          : escapeHTML((s.bodyParts || "").replace(/ • /g, " ▪ ").replace(/، /g, " ▪ "));

        return `
          <div class="hero-styled-card hero-patient-card session-card ${rowHighlightClass}" data-session-id="${safeId}">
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

            <!-- 2. Demographics Line: Doctor, Time, Session Number & Special indicator -->
            <div class="pc-demographics-line">
              <span class="pc-demo-item"><i class="fa-solid fa-user-doctor text-primary"></i> <span>${safeDoc}</span></span>
              <span class="pc-demo-sep">•</span>
              <span class="pc-demo-item"><i class="fa-regular fa-clock"></i> <span>${safeRecAt}</span></span>
              <span class="pc-demo-sep">•</span>
              <span class="pc-demo-item">${sessionNumText}</span>
              ${(!isExam && (s.isSpecial || s.sessionPricingType === "special")) ? `<span class="pc-demo-sep">•</span><span class="pc-demo-item" style="color: #f59e0b; font-weight: 800;"><i class="fa-solid fa-star"></i> <span>خاصة</span></span>` : ""}
            </div>

            <!-- 3. Diagnosis / Treated Area Presentation: Clean Condition Strip -->
            ${safeParts ? `
              <div class="pc-condition-strip">
                <i class="fa-solid fa-bone" style="color: var(--primary);"></i>
                <span class="pc-condition-text">${safeParts}</span>
              </div>
            ` : ""}

            ${cleanNotes ? `
              <div class="pc-condition-strip" style="background: rgba(255, 255, 255, 0.02); font-size: 0.78rem;">
                <i class="fa-regular fa-comment-dots" style="color: var(--text-muted);"></i>
                <span class="pc-condition-text" style="color: var(--text-muted);">${escapeHTML(cleanNotes)}</span>
              </div>
            ` : ""}

            <!-- 4. Utility Actions Row: Edit, Sheet, WhatsApp on Right, Safe Delete on Left -->
            <div class="pc-footer-row pc-utility-row">
              <div class="pc-squircle-actions pc-utility-actions">
                <button type="button" class="btn-pc-squircle btn-pc-edit btn-edit-session" data-session-id="${safeId}" onclick="sessionsManager.scrollToFormTop(); sessionsManager.editSession('${safeId}')" title="${isExam ? "تعديل بيانات الكشف" : "تعديل بيانات الجلسة"}">
                  <i class="fa-solid fa-pen-to-square"></i>
                </button>
                <button type="button" class="btn-pc-squircle btn-pc-sheet" onclick="app.openPatientClinicalSheet('${safePid}')" title="فتح الشيت الطبي">
                  <i class="fa-solid fa-file-waveform"></i>
                </button>
                ${pObj?.phone ? `
                  <button type="button" class="btn-pc-squircle btn-pc-wa" onclick="patientsManager.openWhatsAppTemplates('${escapeHTML(pObj.phone)}', '${safePatient}', '${safeDoc}')" title="مراسلة واتساب">
                    <i class="fa-brands fa-whatsapp"></i>
                  </button>
                ` : ""}
              </div>

              ${canDelete ? `
                <div class="pc-utility-danger">
                  <button type="button" class="btn-pc-squircle btn-pc-del btn-delete-session" data-session-id="${safeId}" onclick="sessionsManager.deleteSession('${safeId}')" title="${isExam ? "حذف الكشف" : "حذف الجلسة"}">
                    <i class="fa-solid fa-trash-can"></i>
                  </button>
                </div>
              ` : ""}
            </div>
          </div>
        `;
      }).join('') + (totalPages > 1 ? `
        <div class="mobile-pagination-bar no-print">
          <button type="button" class="btn btn-outline btn-sm btn-page-nav" id="btn-sessions-prev-page" ${this.currentPage <= 1 ? 'disabled style="opacity: 0.4; pointer-events: none;"' : ''}>
            <i class="fa-solid fa-chevron-right"></i> <span>السابق</span>
          </button>
          <div class="page-indicator">
            <span class="page-num-pill">صفحة ${toArabicDigits(this.currentPage)} من ${toArabicDigits(totalPages)}</span>
            <small class="page-range-sub">(${toArabicDigits(startIdx + 1)} - ${toArabicDigits(Math.min(startIdx + pageLimit, filtered.length))} من ${toArabicDigits(filtered.length)})</small>
          </div>
          <button type="button" class="btn btn-outline btn-sm btn-page-nav" id="btn-sessions-next-page" ${this.currentPage >= totalPages ? 'disabled style="opacity: 0.4; pointer-events: none;"' : ''}>
            <span>التالي</span> <i class="fa-solid fa-chevron-left"></i>
          </button>
        </div>
      ` : '');

      if (totalPages > 1) {
        mobileCardsContainer.querySelector('#btn-sessions-prev-page')?.addEventListener('click', () => {
          if (this.currentPage > 1) {
            this.currentPage--;
            this.renderFilteredTodaySessions();
            document.getElementById('card-sessions-today')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        });
        mobileCardsContainer.querySelector('#btn-sessions-next-page')?.addEventListener('click', () => {
          if (this.currentPage < totalPages) {
            this.currentPage++;
            this.renderFilteredTodaySessions();
            document.getElementById('card-sessions-today')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        });
      }
    this.applyViewModeUI();
  }

  setViewMode(mode) {
    this.viewMode = mode;
    try { localStorage.setItem('ascpt_sessions_view_mode', mode); } catch (_) {}
    this.applyViewModeUI();
  }

  applyViewModeUI() {
    this.viewMode = 'cards';
    const cardsContainer = document.getElementById('sessions-today-mobile-cards');
    const tableContainer = document.getElementById('sessions-today-table-container');
    const toggleGroup = document.getElementById('sessions-view-mode-toggle');

    if (tableContainer) {
      tableContainer.classList.add('d-none');
      tableContainer.style.display = 'none';
    }
    if (cardsContainer) {
      if (this.activeSessionsTab === 'home_visits') {
        cardsContainer.classList.add('d-none');
        cardsContainer.style.display = 'none';
      } else {
        cardsContainer.classList.remove('d-none');
        cardsContainer.style.display = 'grid';
      }
    }
    if (toggleGroup) {
      toggleGroup.classList.add('d-none');
      toggleGroup.style.display = 'none';
    }
  }

  async deleteSession(sessionId) {
    const s = await db.getSessionById(sessionId);
    const itemLabel = s?.entryType === 'examination' ? 'الكشف' : 'الجلسة';
    const confirmed = await this.app.showConfirm(`هل أنت متأكد من حذف ${itemLabel} من سجلات اليوم؟`, `تأكيد حذف ${itemLabel}`);
    if (confirmed) {
      const currentUser = auth.getCurrentUser();
      const delRes = await db.deleteSession(sessionId);
      const wasQueued = Boolean(delRes && delRes._queuedOffline);
      const auditAction = s?.entryType === 'examination' ? 'حذف كشف' : 'حذف جلسة';
      await withOfflineStallGuard(db.logAudit(auditAction, `حذف حركة ${itemLabel} برقم ${sessionId}`, currentUser), 2500).catch(() => {});
      this.app.showToast(wasQueued ? 'تم الحذف محليا — سيُرسل تلقائيا عند عودة الإنترنت' : `تم حذف ${itemLabel}`);
      this.renderAllInsuranceChips();
      this.renderBodyPartsChips();
      try {
        await withOfflineStallGuard(this.loadTodaySessions(), 2500);
      } catch (e) { if (!isStallError(e)) throw e; }
      try {
        await withOfflineStallGuard(this.app.financeManager.loadDailyReport(), 2500);
      } catch (e) { if (!isStallError(e)) throw e; }
      if (this.app?.doctorDashboardManager && typeof this.app.doctorDashboardManager.handleLocalSessionChange === 'function') {
        this.app.doctorDashboardManager.handleLocalSessionChange('deleted', sessionId, s);
      }
      if (this.app?.patientsManager && typeof this.app.patientsManager.handleLocalSessionChange === 'function') {
        this.app.patientsManager.handleLocalSessionChange('deleted', sessionId, s);
      }
    }
  }

  // ================= Sessions View Tabs & Home Visits Management (v2.7.5) =================
  switchSessionsTab(tab) {
    this.activeSessionsTab = tab;
    const card = document.getElementById('card-sessions-today');
    const btnClinic = document.getElementById('btn-tab-clinic-sessions');
    const btnHV = document.getElementById('btn-tab-home-visits');

    if (card) {
      card.setAttribute('data-active-tab', tab);
    }

    const todayCards = document.getElementById('sessions-today-mobile-cards');
    const hvView = document.getElementById('sessions-home-visits-view');

    if (tab === 'home_visits') {
      if (btnClinic) {
        btnClinic.classList.remove('active');
        btnClinic.style.removeProperty('background');
        btnClinic.style.removeProperty('color');
      }
      if (btnHV) {
        btnHV.classList.add('active');
        btnHV.style.removeProperty('background');
        btnHV.style.removeProperty('color');
      }

      if (todayCards) {
        todayCards.classList.add('d-none');
        todayCards.style.display = 'none';
      }
      if (hvView) {
        hvView.classList.remove('d-none');
        hvView.style.display = 'block';
      }

      this.renderHomeVisitsList();
    } else {
      if (btnClinic) {
        btnClinic.classList.add('active');
        btnClinic.style.removeProperty('background');
        btnClinic.style.removeProperty('color');
      }
      if (btnHV) {
        btnHV.classList.remove('active');
        btnHV.style.removeProperty('background');
        btnHV.style.removeProperty('color');
      }

      if (todayCards) {
        todayCards.classList.remove('d-none');
        todayCards.style.display = 'grid';
      }
      if (hvView) {
        hvView.classList.add('d-none');
        hvView.style.display = 'none';
      }

      this.loadTodaySessions();
    }
  }

  async updateHomeVisitsBadge() {
    try {
      const allHV = (typeof db.getHomeVisits === 'function') ? await db.getHomeVisits() : [];
      this.allHomeVisits = allHV;
      const hvBadge = document.getElementById('sessions-home-visits-count-badge');
      if (hvBadge) hvBadge.textContent = toArabicDigits(allHV.length);
      if (this.activeSessionsTab === 'home_visits') {
        await this.renderHomeVisitsList();
      }
    } catch (_) {}
  }

  async renderHomeVisitsList() {
    const mobileCards = document.getElementById('sessions-hv-mobile-cards');
    const countBadge = document.getElementById('sessions-home-visits-count-badge');
    const currentUser = auth.getCurrentUser();
    const canDelete = RolesManager.canDelete(currentUser);

    try {
      const allHV = (typeof db.getHomeVisits === 'function') ? await db.getHomeVisits() : [];
      this.allHomeVisits = allHV;

      if (countBadge) {
        countBadge.textContent = toArabicDigits(allHV.length);
      }

      let filteredHV = allHV;
      const q = (this.homeVisitsSearchQuery || '').toLowerCase();
      if (q) {
        filteredHV = allHV.filter(s =>
          (s.patientName && s.patientName.toLowerCase().includes(q)) ||
          (s.doctor && s.doctor.toLowerCase().includes(q)) ||
          (s.insuranceName && s.insuranceName.toLowerCase().includes(q)) ||
          (s.letterRef && s.letterRef.toLowerCase().includes(q))
        );
      }

      if (filteredHV.length === 0) {
        const emptyMsg = q
          ? 'لا توجد زيارات منزلية مطابقة للبحث.'
          : 'لا توجد زيارات منزلية مسجلة بالنظام حتى الآن.';
        if (mobileCards) {
          mobileCards.innerHTML = `
            <div class="hero-styled-card" style="text-align: center; padding: 32px 20px; grid-column: 1 / -1;">
              <i class="fa-solid fa-house-chimney-medical" style="font-size: 2rem; color: #cbd5e1; margin-bottom: 10px; display: block;"></i>
              <div style="font-weight: 800; font-size: 1rem; color: var(--text-main); margin-bottom: 4px;">${emptyMsg}</div>
              <div style="font-size: 0.82rem; color: var(--text-muted);">يتم تسجيل جوابات الزيارات المنزلية من شاشة المرضى &gt; المستندات &gt; تسجيل جواب زيارات منزلية</div>
            </div>
          `;
        }
        return;
      }

      // Group by patient & individual letter/cycle batch (كل جواب كارت منفصل)
      this.homeVisitsGroupsMap = new Map();
      const groupsList = [];

      // 1. Group all filtered home visits by patient
      const byPatient = new Map();
      filteredHV.forEach((s) => {
        const pKey = s.patientId ? `id_${s.patientId}` : `name_${s.patientName}`;
        if (!byPatient.has(pKey)) byPatient.set(pKey, []);
        byPatient.get(pKey).push(s);
      });

      const chunkAndAddGroups = (sList, baseKey) => {
        const rawApproved = parseInt(sList[0]?.approvedSessionsTotal, 10);
        const approvedTotal = (rawApproved > 0 && rawApproved <= 30) ? rawApproved : 12;
        if (sList.length <= approvedTotal) {
          addSingleGroupInternal(sList, baseKey, sList[0]?.cycleNumber || 1);
        } else {
          for (let i = 0; i < sList.length; i += approvedTotal) {
            const chunk = sList.slice(i, i + approvedTotal);
            const partNum = Math.floor(i / approvedTotal) + 1;
            addSingleGroupInternal(chunk, `${baseKey}_p${partNum}`, partNum);
          }
        }
      };

      const addSingleGroupInternal = (sList, subKey, cycleNumOverride = null) => {
        if (!sList || sList.length === 0) return;
        const first = sList[0];
        const cycleNum = cycleNumOverride || first.cycleNumber || 1;
        const safePId = first.patientId || first.patientName || 'p';
        const groupId = `grp_${safePId}_${subKey}_${first.id}`;

        const groupObj = {
          groupId,
          patientId: first.patientId,
          patientName: first.patientName,
          doctor: formatDoctorName(first.doctor),
          doctorUid: first.doctorUid || '',
          insuranceName: first.insuranceName || (first.payType === 'cash' ? 'نقدي' : 'تأمين'),
          contractType: first.contractType || 'direct',
          letterRef: first.letterRef || '',
          cycleNumber: cycleNum,
          sessions: sList
        };

        this.homeVisitsGroupsMap.set(groupId, groupObj);
        groupsList.push(groupObj);
      };

      const addSingleGroup = (sList, subKey, cycleNumOverride = null) => {
        if (!sList || sList.length === 0) return;
        const rawApproved = parseInt(sList[0]?.approvedSessionsTotal, 10);
        const approvedTotal = (rawApproved > 0 && rawApproved <= 30) ? rawApproved : 12;
        // Strictly guarantee that any group with more than approvedTotal is partitioned into cards of 12
        if (sList.length > approvedTotal) {
          chunkAndAddGroups(sList, subKey);
        } else {
          addSingleGroupInternal(sList, subKey, cycleNumOverride);
        }
      };

      // 2. Partition each patient's visits into distinct letter/cycle batches
      byPatient.forEach((patientSessions, _pKey) => {
        patientSessions.sort((a, b) => {
          const dateA = toISODate(a.date) || (a.date || '');
          const dateB = toISODate(b.date) || (b.date || '');
          const dComp = dateA.localeCompare(dateB);
          if (dComp !== 0) return dComp;
          const tA = a.createdAt || a.recordedAt || '';
          const tB = b.createdAt || b.recordedAt || '';
          if (tA && tB) return tA.localeCompare(tB);
          return (a.id || '').localeCompare(b.id || '');
        });

        const hasBatchId = patientSessions.some(s => s.batchId);
        const hasLetterRef = patientSessions.some(s => s.letterRef && s.letterRef.trim());
        const hasDistinctCycle = new Set(patientSessions.map(s => s.cycleNumber).filter(Boolean)).size > 1;

        if (hasBatchId) {
          const bMap = new Map();
          patientSessions.forEach(s => {
            const bKey = s.batchId || 'default';
            if (!bMap.has(bKey)) bMap.set(bKey, []);
            bMap.get(bKey).push(s);
          });
          bMap.forEach((sList, bKey) => {
            addSingleGroup(sList, bKey);
          });
        } else if (hasLetterRef) {
          const rMap = new Map();
          patientSessions.forEach(s => {
            const rKey = s.letterRef ? s.letterRef.trim() : 'no_ref';
            if (!rMap.has(rKey)) rMap.set(rKey, []);
            rMap.get(rKey).push(s);
          });
          rMap.forEach((sList, rKey) => {
            chunkAndAddGroups(sList, rKey);
          });
        } else if (hasDistinctCycle) {
          const cMap = new Map();
          patientSessions.forEach(s => {
            const cKey = s.cycleNumber || 1;
            if (!cMap.has(cKey)) cMap.set(cKey, []);
            cMap.get(cKey).push(s);
          });
          const sortedCycleKeys = Array.from(cMap.keys()).sort((a, b) => Number(a) - Number(b));
          sortedCycleKeys.forEach(cKey => {
            addSingleGroup(cMap.get(cKey), `cycle_${cKey}`, cKey);
          });
        } else {
          chunkAndAddGroups(patientSessions, 'pkg');
        }
      });

      // Separate into pending vs settled groups
      const pendingGroups = groupsList.filter(g => !g.sessions.every(s => Boolean(s.isPreSettled)));
      const settledGroups = groupsList.filter(g => g.sessions.every(s => Boolean(s.isPreSettled)));

      // Update badge counts on both tabs
      const badgePending = document.getElementById("badge-hv-pending-count");
      const badgeSettled = document.getElementById("badge-hv-settled-count");
      if (badgePending) badgePending.textContent = toArabicDigits(pendingGroups.length);
      if (badgeSettled) badgeSettled.textContent = toArabicDigits(settledGroups.length);

      // Filter groups by active sub-tab (default: pending)
      const activeStatus = this.activeHomeVisitsStatus || "pending";
      const btnPending = document.getElementById("btn-hv-tab-pending");
      const btnSettled = document.getElementById("btn-hv-tab-settled");
      if (btnPending) btnPending.classList.toggle("active", activeStatus === "pending");
      if (btnSettled) btnSettled.classList.toggle("active", activeStatus === "settled");

      const displayedGroups = (activeStatus === "settled") ? settledGroups : pendingGroups;

      if (displayedGroups.length === 0) {
        const emptyMsg = q
          ? (activeStatus === "settled" ? "لا توجد زيارات منزلية تمت تسويتها مطابقة للبحث." : "لا توجد زيارات منزلية قيد التسوية مطابقة للبحث.")
          : (activeStatus === "settled" ? "لا توجد جوابات زيارات منزلية تمت تسويتها حتى الآن." : "لا توجد جوابات زيارات منزلية قيد التسوية حالياً.");
        const emptySub = activeStatus === "settled"
          ? "الجوابات التي تم تسويتها مع الأطباء ستظهر هنا بأرشيف الحسابات."
          : "يتم تسجيل جوابات الزيارات المنزلية من شاشة المرضى > المستندات > تسجيل جواب زيارات منزلية";
        if (mobileCards) {
          mobileCards.innerHTML = `
            <div class="hero-styled-card" style="text-align: center; padding: 32px 20px; grid-column: 1 / -1;">
              <i class="fa-solid ${activeStatus === "settled" ? "fa-box-archive" : "fa-clock"}" style="font-size: 2rem; color: #cbd5e1; margin-bottom: 10px; display: block;"></i>
              <div style="font-weight: 800; font-size: 1rem; color: var(--text-main); margin-bottom: 4px;">${emptyMsg}</div>
              <div style="font-size: 0.82rem; color: var(--text-muted);">${emptySub}</div>
            </div>
          `;
        }
        return;
      }

      // Render Mobile / Responsive Cards
      if (mobileCards) {
        mobileCards.innerHTML = displayedGroups.map((group) => {
          const sList = group.sessions.sort((a, b) => {
            const dateA = toISODate(a.date) || (a.date || "");
            const dateB = toISODate(b.date) || (b.date || "");
            return dateA.localeCompare(dateB);
          });
          const firstDate = sList[0]?.date || "-";
          const lastDate = sList[sList.length - 1]?.date || "-";
          const dateRange = (firstDate === lastDate) ? toArabicDate(firstDate) : `من ${toArabicDate(firstDate)} إلى ${toArabicDate(lastDate)}`;
          const isPre = sList.every((s) => Boolean(s.isPreSettled));
          const statusBadge = isPre
            ? '<span class="badge" style="background: rgba(100, 116, 139, 0.15); color: #475569; border: 1px solid #cbd5e1; font-weight: 800; font-size: 0.72rem; padding: 2px 7px;"><i class="fa-solid fa-box-archive"></i> مسواة</span>'
            : '<span class="badge badge-warning" style="font-weight: 800; font-size: 0.72rem; padding: 2px 7px;"><i class="fa-solid fa-clock"></i> قيد التسوية</span>';

          const safePid = escapeHTML(group.patientId || "");
          const safeName = escapeHTML(group.patientName || "");
          const safeDoc = escapeHTML(formatDoctorName(group.doctor));
          const cTypeLabel = group.contractType === "indirect" ? "غير مباشر" : "مباشر";

          return `
            <div class="hero-styled-card hero-patient-card home-visit-group-card" data-group-id="${escapeHTML(group.groupId || "")}">
              <!-- 1. Header: Patient Name & Home Avatar on Right, Insurance Capsule on Left -->
              <div class="pc-row-name-company">
                <div class="pc-name-avatar-wrap">
                  <span class="pc-avatar-icon" style="background: rgba(5, 150, 105, 0.12); color: #059669; border: 1px solid rgba(5, 150, 105, 0.25);">
                    <i class="fa-solid fa-house-chimney-medical"></i>
                  </span>
                  <span class="pc-name-title" onclick="app.openPatientClinicalSheet('${safePid}')" title="اضغط لفتح الشيت الطبي">${safeName}</span>
                </div>
                <div class="pc-billing-wrap" style="display: flex; align-items: center; gap: 6px;">
                  <span class="badge" style="background: rgba(5, 150, 105, 0.12); color: #059669; border: 1px solid rgba(5, 150, 105, 0.3); font-weight: 800; font-size: 0.78rem;">${toArabicDigits(group.sessions.length)} زيارات</span>
                  <span class="pc-billing-tag pc-badge-direct" title="${escapeHTML(group.insuranceName)}"><i class="fa-solid fa-file-contract"></i> ${escapeHTML(group.insuranceName)} (${cTypeLabel})</span>
                </div>
              </div>

              <!-- 2. Demographics Line: Doctor, Cycle, Letter Reference & Status -->
              <div class="pc-demographics-line">
                <span class="pc-demo-item"><i class="fa-solid fa-user-doctor text-primary"></i> <span>${safeDoc}</span></span>
                <span class="pc-demo-sep">•</span>
                <span class="pc-demo-item"><i class="fa-solid fa-rotate-right"></i> <span>دورة ${group.cycleNumber || 1}</span></span>
                ${group.letterRef ? `<span class="pc-demo-sep">•</span><span class="pc-demo-item"><span>خطاب #${escapeHTML(group.letterRef)}</span></span>` : ""}
                <span class="pc-demo-sep">•</span>
                <span class="pc-demo-item">${statusBadge}</span>
              </div>

              <!-- 3. Date Range Strip: Clean Condition Box Style -->
              <div class="pc-condition-strip">
                <i class="fa-regular fa-calendar-days" style="color: var(--primary);"></i>
                <span class="pc-condition-text">${dateRange} (${toArabicDigits(group.sessions.length)} زيارات مسجلة)</span>
              </div>

              <!-- 4. Primary Actions (تسوية) if pending -->
              ${(!isPre && canDelete) ? `
                <div class="pc-pill-actions pc-primary-actions" style="margin-top: 2px;">
                  <button type="button" class="btn-pc-pill btn-pc-session btn-settle-hv" style="background: rgba(16, 185, 129, 0.15); border: 1px solid rgba(16, 185, 129, 0.35); color: #10b981; font-weight: 800;" onclick="sessionsManager.settleHomeVisitsGroup('${escapeHTML(group.groupId || "")}', '${safePid}', '${escapeHTML(group.letterRef || "")}', '${safeName}')" title="اعتماد تسوية هذا الجواب مع الطبيب">
                    <i class="fa-solid fa-handshake"></i> <span>اعتماد تسوية الجواب (${toArabicDigits(group.sessions.length)} زيارات)</span>
                  </button>
                </div>
              ` : ""}

              <!-- 5. Utility Actions Row: Sheet, Docs on Right, Delete on Left -->
              <div class="pc-footer-row pc-utility-row">
                <div class="pc-squircle-actions pc-utility-actions">
                  <button type="button" class="btn-pc-squircle btn-pc-sheet" onclick="app.openPatientClinicalSheet('${safePid}')" title="فتح الشيت الطبي وسجل الجلسات">
                    <i class="fa-solid fa-file-waveform"></i>
                  </button>
                  <button type="button" class="btn-pc-squircle btn-pc-docs" onclick="patientsManager.openPatientDocsModal('${safePid}')" title="مستندات وتقارير المريض">
                    <i class="fa-solid fa-file-invoice"></i>
                  </button>
                </div>

                ${canDelete ? `
                  <div class="pc-utility-danger">
                    <button type="button" class="btn-pc-squircle btn-pc-del btn-delete-hv" onclick="sessionsManager.deleteHomeVisitsGroup('${escapeHTML(group.groupId || "")}', '${safePid}', '${escapeHTML(group.letterRef || "")}', '${safeName}')" title="حذف جواب الزيارات بالكامل">
                      <i class="fa-solid fa-trash-can"></i>
                    </button>
                  </div>
                ` : ""}
              </div>
            </div>
          `;
        }).join('');
      }
    } catch (err) {
      console.error('renderHomeVisitsList error:', err);
      if (mobileCards) mobileCards.innerHTML = `<div class="hero-styled-card" style="text-align: center; color: var(--danger); padding: 20px;">تعذر تحميل الزيارات المنزلية: ${escapeHTML(err.message)}</div>`;
    }
  }


  async deleteHomeVisitsGroup(groupIdOrPatientId, patientIdOrRef, letterRefOrName, _patientNameParam) {
    const currentUser = auth.getCurrentUser();
    if (!RolesManager.canDelete(currentUser)) {
      this.app.showAlert('عفواً، حذف الجلسات متاح لإدارة المركز والاستقبال فقط.', 'صلاحية غير كافية', 'warning');
      return;
    }

    let matchingSessions = [];
    let pName = '';
    let refTxt = '';

    const group = this.homeVisitsGroupsMap?.get(groupIdOrPatientId);
    if (group) {
      matchingSessions = group.sessions || [];
      pName = group.patientName || 'المريض';
      const cycleTxt = group.cycleNumber ? ` (دورة ${group.cycleNumber})` : '';
      const lRef = group.letterRef ? ` برقم خطاب (${group.letterRef})` : '';
      refTxt = `${cycleTxt}${lRef}`;
    } else {
      const patientId = groupIdOrPatientId;
      const letterRef = patientIdOrRef;
      const patientName = letterRefOrName;
      matchingSessions = (this.allHomeVisits || []).filter(s => {
        const matchP = patientId ? (s.patientId === patientId) : (s.patientName === patientName);
        const matchRef = letterRef ? (s.letterRef === letterRef) : true;
        return matchP && matchRef;
      });
      pName = patientName || matchingSessions[0]?.patientName || 'المريض';
      refTxt = letterRef ? ` برقم خطاب (${letterRef})` : '';
    }

    if (matchingSessions.length === 0) {
      this.app.showToast('لم يتم العثور على الجلسات لحذفها', 'warning');
      return;
    }

    const count = matchingSessions.length;
    const confirmed = await this.app.showConfirm(
      `هل أنت متأكد من حذف جواب الزيارات المنزلية بالكامل للمريض (${pName})${refTxt}؟\n\nتنبيه: سيتم حذف عدد ${toArabicDigits(count)} زيارة مسجلة لهذا الجواب نهائياً من قاعدة البيانات وسجل الطبيب.`,
      'تأكيد حذف الزيارات المنزلية'
    );

    if (!confirmed) return;

    try {
      const sessionIds = matchingSessions.map(s => s.id);
      const targetPatientId = group?.patientId || matchingSessions[0]?.patientId || (typeof patientIdOrRef === 'string' && patientIdOrRef.length > 5 ? patientIdOrRef : null);

      const batchRes = await db.deleteBatchSessions(sessionIds);
      const batchQueued = Boolean(batchRes && batchRes._queuedOffline);

      await withOfflineStallGuard(db.logAudit('حذف زيارات منزلية', `حذف جواب زيارات منزلية (${toArabicDigits(count)} زيارة) للمريض ${pName}${refTxt}`, currentUser), 2500).catch(() => {});
      this.app.showToast(batchQueued ? 'تم الحذف محليا — سيُرسل تلقائيا عند عودة الإنترنت' : `تم بنجاح حذف جواب الزيارات المنزلية (${toArabicDigits(count)} زيارة) للمريض ${pName}`, 'success');

      await this.updateHomeVisitsBadge();
      await this.renderHomeVisitsList();

      if (targetPatientId) {
        try {
          const patientObj = (this.app?.patientsManager?.patients || []).find(x => x.id === targetPatientId) || await db.getPatientById(targetPatientId);
          if (patientObj) {
            const allRemaining = (await db.getSessionsForPatient(targetPatientId, false, patientObj?.name || pName)).filter(s => !sessionIds.includes(s.id));
            if (sanitizePatientCycles(patientObj, allRemaining)) {
              await db.savePatient(patientObj, currentUser);
            }
          }
        } catch (_) {}
      }

      if (this.app?.patientsManager && targetPatientId) {
        if (typeof this.app.patientsManager.handleBatchSessionsChange === 'function') {
          this.app.patientsManager.handleBatchSessionsChange('deleted', sessionIds, targetPatientId);
        } else if (this.app.patientsManager.currentSheetPatient?.id === targetPatientId) {
          const removedSet = new Set(sessionIds);
          this.app.patientsManager.currentPatientSessions = (this.app.patientsManager.currentPatientSessions || []).filter(s => !removedSet.has(s.id));
          if (typeof this.app.patientsManager.updatePatientSheetSessionState === 'function') {
            this.app.patientsManager.updatePatientSheetSessionState();
          } else {
            await this.app.patientsManager.openPatientClinicalSheet(targetPatientId);
          }
        }
      }

      if (this.app?.doctorDashboardManager && typeof this.app.doctorDashboardManager.render === 'function') {
        this.app.doctorDashboardManager.render().catch(() => {});
      }
    } catch (err) {
      console.error('deleteHomeVisitsGroup error:', err);
      this.app.showAlert('تعذر حذف الزيارات: ' + err.message, 'خطأ', 'danger');
    }
  }


  async settleHomeVisitsGroup(groupIdOrPatientId, patientIdOrRef, letterRefOrName, _patientNameParam) {
    const currentUser = auth.getCurrentUser();
    if (!RolesManager.canDelete(currentUser)) {
      this.app.showAlert('عفواً، تسوية الجلسات متاحة لإدارة المركز والاستقبال فقط.', 'صلاحية غير كافية', 'warning');
      return;
    }

    let matchingSessions = [];
    let pName = '';
    let refTxt = '';

    const group = this.homeVisitsGroupsMap?.get(groupIdOrPatientId);
    if (group) {
      matchingSessions = (group.sessions || []).filter(s => !s.isPreSettled);
      pName = group.patientName || 'المريض';
      const cycleTxt = group.cycleNumber ? ` (دورة ${group.cycleNumber})` : '';
      const lRef = group.letterRef ? ` برقم خطاب (${group.letterRef})` : '';
      refTxt = `${cycleTxt}${lRef}`;
    } else {
      const patientId = groupIdOrPatientId;
      const letterRef = patientIdOrRef;
      const patientName = letterRefOrName;
      matchingSessions = (this.allHomeVisits || []).filter(s => {
        const matchP = patientId ? (s.patientId === patientId) : (s.patientName === patientName);
        const matchRef = letterRef ? (s.letterRef === letterRef) : true;
        return matchP && matchRef && !s.isPreSettled;
      });
      pName = patientName || matchingSessions[0]?.patientName || 'المريض';
      refTxt = letterRef ? ` برقم خطاب (${letterRef})` : '';
    }

    if (matchingSessions.length === 0) {
      this.app.showToast('جميع زيارات هذا الجواب مسواة بالفعل', 'info');
      return;
    }

    const count = matchingSessions.length;
    const confirmed = await this.app.showConfirm(
      `هل أنت متأكد من اعتماد تسوية جواب الزيارات المنزلية للمريض (${pName})${refTxt}؟\n\nيشمل ذلك اعتماد تسوية عدد ${toArabicDigits(count)} زيارة منزلية لهذا الجواب مع الطبيب المعالج وتحويل حالتها إلى مسواة.`,
      'تأكيد تسوية الزيارات المنزلية'
    );

    if (!confirmed) return;

    try {
      const sessionIds = matchingSessions.map(s => s.id);
      const settleRes = await db.settleBatchSessions(sessionIds, currentUser);
      const settleQueued = Boolean(settleRes && settleRes._queuedOffline);

      await withOfflineStallGuard(db.logAudit('تسوية زيارات منزلية', `اعتماد تسوية جواب زيارات منزلية (${toArabicDigits(count)} زيارة) للمريض ${pName}${refTxt}`, currentUser), 2500).catch(() => {});
      this.app.showToast(settleQueued ? 'تمت التسوية محليا — سيُرسل تلقائيا عند عودة الإنترنت' : `تمت تسوية جواب الزيارات المنزلية (${toArabicDigits(count)} زيارة) للمريض ${pName} بنجاح`, 'success');

      await this.updateHomeVisitsBadge();
      await this.renderHomeVisitsList();

      if (this.app?.doctorDashboardManager && typeof this.app.doctorDashboardManager.render === 'function') {
        this.app.doctorDashboardManager.render().catch(() => {});
      }
    } catch (err) {
      console.error('settleHomeVisitsGroup error:', err);
      this.app.showAlert('تعذر إتمام التسوية: ' + err.message, 'خطأ', 'danger');
    }
  }

}
