import { CLINIC_CONFIG } from './clinic-config.js';
import { escapeHTML, getLocalDateStr, sequencePatientSessionsChronologically, sanitizePatientCycles, toEnglishDigits, toArabicDigits, toArabicDate, toISODate, formatCurrencyArabic, cleanDoctorName, formatDoctorName, getCleanSessionNotes } from './utils.js';
// ========================================================
// ASCPT - Patients Management Module
// ========================================================

import { PatientImagingManager } from './patient-images.js';
import { PatientDocumentsManager } from './patient-documents.js';
import { PatientSheetManager } from './patient-sheet.js';
import { db } from './db.js';
import { auth } from './auth.js';
import { RolesManager } from './roles.js';
import { withOfflineStallGuard } from './offline-queue.js';

export class PatientsManager {
  constructor(app) {
    this.app = app;
    this.patients = [];
    this._hasLoadedOnce = false;
    window.patientsManager = this;
    this.insEditMode = false;
    this.currentContractType = "direct";
    this.sortBy = localStorage.getItem('ascpt_patient_sort') || 'recent';
    this.currentPage = 1;

    // Real-time zero-overhead delta sync state
    this._patientsSubscribed = false;
    this._realtimeSyncUnsubscribe = null;

    // Medical Imaging & Polish Studio & Lightbox Subsystem (delegated to js/patient-images.js)
    this.imagingManager = new PatientImagingManager(this);

    // Patient Documents & Printing Hub Subsystem (delegated to js/patient-documents.js)
    this.documentsManager = new PatientDocumentsManager(this);

    // Patient Clinical Sheet & Sessions Timeline Subsystem (delegated to js/patient-sheet.js)
    this.sheetManager = new PatientSheetManager(this);

    this.pageSize = 12;
    this.viewMode = 'cards';
    try {
      localStorage.setItem('ascpt_patients_view_mode', 'cards');
    } catch (_) {}
    this.newlyAddedPatientId = null;
    this.pendingPromptPatientId = null;
  }

  async init() {
    this.bindEvents();
    this.renderAllInsuranceChips();
    this.attachRealtimeSync();
  }

  sortPatientList(list) {
    if (!Array.isArray(list)) return;
    if (this.sortBy === 'alphabetical') {
      list.sort((a, b) => {
        const nameA = this.normalizeArabic(a.name || '');
        const nameB = this.normalizeArabic(b.name || '');
        return nameA.localeCompare(nameB, 'ar');
      });
    } else {
      list.sort((a, b) => {
        const timeA = a.createdAt || a.lastUpdatedAt || '';
        const timeB = b.createdAt || b.lastUpdatedAt || '';
        return timeB.localeCompare(timeA);
      });
    }
  }

  updateTotalCountBadge() {
    const totalCountBadge = document.getElementById('patients-total-count-badge');
    if (!totalCountBadge) return;

    const rawSearch = document.getElementById('patient-search-input')?.value.trim() || '';
    const filterType = document.getElementById('patient-filter-type')?.value || 'all';

    if (!rawSearch && filterType === 'all') {
      totalCountBadge.textContent = `${toArabicDigits(this.patients.length)} مريض`;
    } else {
      let count = 0;
      for (const p of this.patients) {
        if (filterType === 'cash' && p.billing !== 'cash') continue;
        if (filterType === 'insurance_direct' && !(p.billing === 'insurance' && p.contractType === 'direct')) continue;
        if (filterType === 'insurance_indirect' && !(p.billing === 'insurance' && p.contractType === 'indirect')) continue;
        if (rawSearch) {
          const normSearch = this.normalizeArabic(rawSearch);
          const cleanDigits = toEnglishDigits(rawSearch).replace(/[^0-9]/g, '');
          const normName = this.normalizeArabic(p.name);
          const normPhone = (p.phone || '').replace(/[^0-9]/g, '');
          const normComp = this.normalizeArabic(p.insuranceCompany || '');
          const normDoc = this.normalizeArabic(p.doctor || '');
          const normProg = this.normalizeArabic(p.programType || '');
          const progObj = (db && typeof db.getClinicalProgramById === 'function') ? db.getClinicalProgramById(p.programType) : null;
          const normProgName = progObj ? this.normalizeArabic((progObj.name || '') + ' ' + (progObj.shortName || '')) : '';
          const normArea = this.normalizeArabic(p.clinicalSheet?.affectedArea || p.affectedArea || p.clinicalSheet?.diagnosis || p.diagnosis || '');
          const normAddr = this.normalizeArabic(p.address || '');

          const match = normName.includes(normSearch) ||
            (cleanDigits.length > 0 && normPhone.includes(cleanDigits)) ||
            normComp.includes(normSearch) ||
            normDoc.includes(normSearch) ||
            normProg.includes(normSearch) ||
            (normProgName && normProgName.includes(normSearch)) ||
            normArea.includes(normSearch) ||
            normAddr.includes(normSearch);
          if (!match) continue;
        }
        count++;
      }
      totalCountBadge.textContent = `${toArabicDigits(count)} مريض`;
    }
  }

  updatePaginationBar(mobileContainer) {
    if (!mobileContainer) return;
    const pageLimit = this.pageSize || 10;
    const cards = mobileContainer.querySelectorAll('.patient-card');
    if (this.currentPage === 1 && cards.length > pageLimit) {
      for (let i = pageLimit; i < cards.length; i++) {
        cards[i].remove();
      }
    }
    const totalPages = Math.ceil(this.patients.length / pageLimit) || 1;
    const pagePill = mobileContainer.querySelector('.page-num-pill');
    if (pagePill) {
      pagePill.textContent = `صفحة ${toArabicDigits(this.currentPage)} من ${toArabicDigits(totalPages)}`;

    }
    const pageSub = mobileContainer.querySelector('.page-range-sub');
    if (pageSub) {
      const startIdx = (this.currentPage - 1) * pageLimit;
      pageSub.textContent = `(${toArabicDigits(startIdx + 1)} - ${toArabicDigits(Math.min(startIdx + pageLimit, this.patients.length))} من ${toArabicDigits(this.patients.length)})`;
    }
  }

  attachRealtimeSync() {
    if (this._patientsSubscribed && this._sessionsSubscribed) return;

    if (db.subscribeToPatients && !this._patientsSubscribed) {
      this._patientsSubscribed = true;
      this._realtimeSyncUnsubscribe = db.subscribeToPatients((updatedPatients) => {
        this.patients = updatedPatients || [];
        this.sortPatientList(this.patients);
        this._hasLoadedOnce = true;

        if (this.currentSheetPatient) {
          const fresh = this.patients.find(p => p.id === this.currentSheetPatient.id);
          if (fresh) {
            this.currentSheetPatient = { ...this.currentSheetPatient, ...fresh };
            if (this.app?.currentView === 'patient-sheet' || this.app?.currentView === 'sheet') {
              const nameEl = document.getElementById('sheet-patient-name');
              if (nameEl) nameEl.textContent = fresh.name || '';
              const phoneEl = document.getElementById('sheet-patient-phone');
              if (phoneEl) phoneEl.textContent = fresh.phone || '-';
              const ageEl = document.getElementById('sheet-patient-age');
              if (ageEl) ageEl.textContent = fresh.age || '-';
            }
          }
        }

        if (this.app?.currentView === 'patients') {
          this.renderPatients();
        } else {
          this.updateTotalCountBadge();
          this.renderFilterPickerCounts();
        }
      });
    }

    if (db.subscribeToSessionsSync && !this._sessionsSubscribed) {
      this._sessionsSubscribed = true;
      this._sessionsSyncUnsubscribe = db.subscribeToSessionsSync((change) => {
        this.handleRemoteSessionChange(change);
      });
    }
  }

  unsubscribeRealtimeSync() {
    if (typeof this._realtimeSyncUnsubscribe === 'function') {
      try {
        this._realtimeSyncUnsubscribe();
      } catch (err) {
        console.warn('PatientsManager unsubscribe notice:', err);
      }
      this._realtimeSyncUnsubscribe = null;
      this._patientsSubscribed = false;
    }
    if (typeof this._sessionsSyncUnsubscribe === 'function') {
      try {
        this._sessionsSyncUnsubscribe();
      } catch (err) {
        console.warn('PatientsManager sessions unsubscribe notice:', err);
      }
      this._sessionsSyncUnsubscribe = null;
      this._sessionsSubscribed = false;
    }
  }

  handleRemoteSessionChange(change) {
    if (!change) return;
    const { action, sessionId, session, patientId, patientName } = change;

    if (action === 'retroactive_refresh' || action === 'reload') {
      if (this.currentSheetPatient) {
        this.refreshCurrentPatientSessions();
      }
      return;
    }

    if (this.currentSheetPatient) {
      const curP = this.currentSheetPatient;
      const targetPid = patientId || session?.patientId;
      const targetPname = patientName || session?.patientName;
      const matchesPatient = (targetPid && (curP.id === targetPid || String(curP.id) === String(targetPid))) ||
                             (targetPname && curP.name && curP.name.trim() === targetPname.trim()) ||
                             (sessionId && Array.isArray(this.currentPatientSessions) && this.currentPatientSessions.some(s => s.id === sessionId));

      if (matchesPatient) {
        this.handleLocalSessionChange(action, sessionId, session);
      }
    }
  }

  handleLocalSessionChange(action, sessionId, sessionData = null) {
    if (!this.currentSheetPatient) return;
    const p = this.currentSheetPatient;

    if (!Array.isArray(this.currentPatientSessions)) {
      this.currentPatientSessions = [];
    }

    if (action === 'deleted') {
      if (sessionId) {
        this.currentPatientSessions = this.currentPatientSessions.filter(s => s.id !== sessionId);
      }
    } else if (action === 'created' || action === 'updated') {
      if (sessionData && (sessionData.id || sessionId)) {
        const fullSession = {
          ...sessionData,
          id: sessionData.id || sessionId
        };
        const filtered = this.currentPatientSessions.filter(s => s.id !== fullSession.id);
        this.currentPatientSessions = [fullSession, ...filtered];
      }
    }

    this.sortCurrentPatientSessions();
    this.updatePatientSheetSessionState();

    // Background reconciliation to ensure full server-truth and sequence consistency
    if (p && p.id && db && typeof db.getSessionsForPatient === 'function') {
      db.getSessionsForPatient(p.id, true, p.name).then(fresh => {
        if (this.currentSheetPatient && this.currentSheetPatient.id === p.id && Array.isArray(fresh)) {
          this.currentPatientSessions = fresh;
          this.sortCurrentPatientSessions();
          this.updatePatientSheetSessionState();
        }
      }).catch(() => {});
    }
  }

  handleBatchSessionsChange(action, sessionIds = [], targetPatientId = null) {
    if (!this.currentSheetPatient) return;
    const p = this.currentSheetPatient;
    const idSet = new Set(sessionIds);
    const matchesPatient = (targetPatientId && (p.id === targetPatientId || String(p.id) === String(targetPatientId))) ||
                           (Array.isArray(this.currentPatientSessions) && this.currentPatientSessions.some(s => idSet.has(s.id)));

    if (matchesPatient) {
      if (action === 'deleted') {
        this.currentPatientSessions = (this.currentPatientSessions || []).filter(s => !idSet.has(s.id));
      }
      this.sortCurrentPatientSessions();
      this.updatePatientSheetSessionState();

      if (p && p.id && db && typeof db.getSessionsForPatient === 'function') {
        db.getSessionsForPatient(p.id, true, p.name).then(fresh => {
          if (this.currentSheetPatient && this.currentSheetPatient.id === p.id && Array.isArray(fresh)) {
            this.currentPatientSessions = fresh;
            this.sortCurrentPatientSessions();
            this.updatePatientSheetSessionState();
          }
        }).catch(() => {});
      }
    }
  }

  refreshCurrentPatientSessions() {
    if (!this.currentSheetPatient) return;
    const p = this.currentSheetPatient;
    if (p && p.id && db && typeof db.getSessionsForPatient === 'function') {
      db.getSessionsForPatient(p.id, true, p.name).then(fresh => {
        if (this.currentSheetPatient && this.currentSheetPatient.id === p.id && Array.isArray(fresh)) {
          this.currentPatientSessions = fresh;
          this.sortCurrentPatientSessions();
          this.updatePatientSheetSessionState();
        }
      }).catch(() => {});
    }
  }

  sortSessionsList(list) {
    if (!Array.isArray(list)) return;
    list.sort((a, b) => {
      const dateA = toISODate(a.date) || a.date || '';
      const dateB = toISODate(b.date) || b.date || '';
      const dComp = dateB.localeCompare(dateA);
      if (dComp !== 0) return dComp;
      const timeA = a.createdAt || a.recordedAt || '';
      const timeB = b.createdAt || b.recordedAt || '';
      if (timeA && timeB) return timeB.localeCompare(timeA);
      return String(b.id || '').localeCompare(String(a.id || ''));
    });
  }

  sortCurrentPatientSessions() {
    this.sortSessionsList(this.currentPatientSessions);
  }

  bindEvents() {
    // One-Tap Patient Count Badge Sync
    const totalCountBadge = document.getElementById('patients-total-count-badge');
    if (totalCountBadge) {
      totalCountBadge.setAttribute('title', 'اضغط للتحديث والمزامنة الفورية');
      totalCountBadge.addEventListener('click', async () => {
        if (this._isSyncingBadge) return;
        this._isSyncingBadge = true;
        const originalText = totalCountBadge.textContent;
        totalCountBadge.textContent = '⏳ جاري المزامنة...';
        try {
          const refreshed = await db.getPatients(true);
          this.patients = refreshed;
          this.renderPatients();
          if (this.app?.showToast) {
            this.app.showToast(`تمت المزامنة بنجاح: ${toArabicDigits(refreshed.length)} مريض`, 'success');
          }
        } catch (err) {
          totalCountBadge.textContent = originalText;
          if (this.app?.showToast) {
            this.app.showToast('تعذر تحديث سجل المرضى الآن', 'error');
          }
        } finally {
          this._isSyncingBadge = false;
        }
      });
    }

    const searchInput = document.getElementById('patient-search-input');
    if (searchInput) {
      searchInput.addEventListener('input', () => { this.currentPage = 1; this.renderPatients(); });
    }

    const filterType = document.getElementById('patient-filter-type');
    if (filterType) {
      filterType.addEventListener('change', () => { this.currentPage = 1; this.renderPatients(); });
    }

    // Systems Filter Modal Dynamic Patient Counts
    const pickerList = document.getElementById('custom-picker-list');
    if (pickerList && typeof MutationObserver !== 'undefined') {
      const observer = new MutationObserver(() => {
        if (pickerList.querySelector('[data-select-id="patient-filter-type"]')) {
          this.renderFilterPickerCounts();
        }
      });
      observer.observe(pickerList, { childList: true });
    }

    document.addEventListener('click', (e) => {
      if (e.target.closest('#btn-select-patient-filter-type, [data-open-picker="patient-filter-type"]')) {
        setTimeout(() => this.renderFilterPickerCounts(), 0);
      }
    });

    // Sort Toggle Buttons (Recent vs Alphabetical)
    document.getElementById('btn-sort-recent')?.addEventListener('click', () => this.setSort('recent'));
    document.getElementById('btn-sort-alphabetical')?.addEventListener('click', () => this.setSort('alphabetical'));

    // View Mode Toggle (Cards vs Table v1.4.57)
    document.getElementById('patients-view-mode-toggle')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.btn-view-mode');
      if (!btn) return;
      this.setViewMode(btn.getAttribute('data-view-mode'));
    });

    // Post-Registration Action Prompt Handlers
    document.getElementById('btn-prompt-record-session')?.addEventListener('click', async () => {
      const pid = this.pendingPromptPatientId;
      this.app.closeModal('modal-patient-action-prompt');
      if (pid) {
        this.app.switchView('sessions');
        if (this.app?.sessionsManager?.selectPatient) {
          await this.app.sessionsManager.selectPatient(pid);
        }
      }
    });

    document.getElementById('btn-prompt-stay-patients')?.addEventListener('click', () => {
      this.app.closeModal('modal-patient-action-prompt');
    });

    const btnOpenAdd = document.getElementById('btn-open-add-patient');
    if (btnOpenAdd) {
      btnOpenAdd.addEventListener('click', () => this.openAddModal());
    }

    // Patient Documents & Batch Visits Event Listeners (delegated to js/patient-documents.js)
    this.documentsManager.setupEventListeners();

    const btnViewSessions = document.getElementById('btn-view-patient-sessions');
    if (btnViewSessions) {
      btnViewSessions.addEventListener('click', () => this.openPatientSessionsModal());
    }

    // Body Parts Multi-Picker in Patient Modal
    document.getElementById('btn-open-patient-body-parts')?.addEventListener('click', () => {
      this.app.openMultiPicker({
        category: 'body_parts',
        title: 'المنطقة أو الأعضاء المعالجة للمريض',
        currentSelected: this.selectedPatientBodyParts || [],
        onConfirm: (selected) => {
          this.updatePatientBodyPartsPreview(selected);
        }
      });
    });

    // Toggle Insurance Fields in Patient Form
    const billingRadios = document.querySelectorAll('input[name="p-billing"]');
    billingRadios.forEach(r => {
      r.addEventListener('change', (e) => {
        const insBox = document.getElementById('p-insurance-details');
        if (insBox) {
          const isIns = e.target.value === 'insurance';
          insBox.style.display = isIns ? 'block' : 'none';
          if (isIns) {
            setTimeout(() => {
              insBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }, 60);
          }
        }
      });
    });

    // Patient program controls the body-area requirement.
    const patientProgramContainer = document.getElementById('patient-modal-program-segmented-container');
    if (patientProgramContainer) {
      patientProgramContainer.addEventListener('change', (e) => {
        if (e.target?.name === 'p-program-type') {
          this.updatePatientBodyAreaVisibility(e.target.value);
        }
      });
    }

    // Contract Type Radios in Patient Form
    document.querySelectorAll('input[name="p-contract-type"]').forEach(r => {
      r.addEventListener('change', (e) => this.onContractTypeChanged(e.target.value));
    });

    // Modern Patient Form Gender Segmented Buttons
    document.getElementById('btn-gender-male')?.addEventListener('click', () => this.setGender('male'));
    document.getElementById('btn-gender-female')?.addEventListener('click', () => this.setGender('female'));

    // Toggle Insurance Edit Mode in Patient Form
    document.getElementById('btn-toggle-chips-ins-patient')?.addEventListener('click', () => this.toggleInsuranceEditMode('patient'));

    // Event Delegation: Patient Modal Insurance Chips Containers
    ['p-ins-direct-container', 'p-ins-indirect-container'].forEach(id => {
      const container = document.getElementById(id);
      if (container) {
        container.addEventListener('click', async (e) => {
          const delTag = e.target.closest('[data-action="delete-insurance"]');
          if (delTag) {
            e.stopPropagation();
            this.deleteInsuranceDirect(delTag.dataset.contract, delTag.dataset.company);
            return;
          }
          const addBtn = e.target.closest('[data-action="add-insurance"]');
          if (addBtn) {
            e.stopPropagation();
            const contract = addBtn.dataset.contract || this.currentContractType || 'direct';
            const contractLabel = contract === 'direct' ? 'تعاقد مباشر' : 'تعاقد غير مباشر';
            const name = await this.app.showPrompt(
              `اكتب اسم شركة التأمين الجديدة (${contractLabel}):`,
              'إضافة شركة تأمين جديدة',
              'مثال: شركة أكسا / أليانز'
            );
            if (name && name.trim()) {
              await db.addInsuranceCompany(contract, name.trim());
              this.renderAllInsuranceChips();
              this.selectInsuranceCompany(contract, name.trim());
              this.app.showToast(`تمت إضافة شركة "${name.trim()}" بنجاح`);
            }
            return;
          }
          const chip = e.target.closest('[data-action="select-insurance"]');
          if (chip) {
            this.selectInsuranceCompany(chip.dataset.contract, chip.dataset.company);
          }
        });
      }
    });

    // Patient Sheet Navigation & Print Buttons
    document.getElementById('btn-back-to-patients-top')?.addEventListener('click', () => {
      this.resetSearch();
      this.app.switchView('patients');
    });

    document.getElementById('btn-back-to-patients-bottom')?.addEventListener('click', () => {
      this.resetSearch();
      this.app.switchView('patients');
    });



    // Renew Insurance Approval Form Submit
    const formRenew = document.getElementById('form-renew-approval');
    if (formRenew) {
      formRenew.addEventListener('submit', (e) => this.handleConfirmRenewApproval(e));
    }

    const renewConfirmCheckbox = document.getElementById('renew-confirm-checkbox');
    if (renewConfirmCheckbox) {
      renewConfirmCheckbox.addEventListener('change', () => {
        const confirmBtn = document.getElementById('btn-confirm-renew-approval');
        if (confirmBtn) {
          confirmBtn.disabled = !renewConfirmCheckbox.checked;
        }
      });
    }

    // Dynamic Approval Units Calculation Listeners
    document.getElementById('p-approved-sessions')?.addEventListener('input', () => this.updateApprovalUnitsSummary('patient'));
    document.getElementById('p-approved-body-parts')?.addEventListener('change', () => this.updateApprovalUnitsSummary('patient'));
    document.getElementById('renew-sessions-count')?.addEventListener('input', () => this.updateApprovalUnitsSummary('renew'));
    document.getElementById('renew-approved-body-parts')?.addEventListener('change', () => this.updateApprovalUnitsSummary('renew'));



    // Custom Picker Trigger for Insurance Company in Patient Modal
    document.getElementById('btn-open-picker-p-insurance')?.addEventListener('click', () => {
      const cType = document.querySelector('input[name="p-contract-type"]:checked')?.value || 'direct';
      this.app.openMultiPicker({
        category: 'insurance_company',
        title: 'اختر شركة التأمين',
        contractType: cType,
        isSingleSelect: true,
        currentSelected: document.getElementById('p-insurance-company')?.value || '',
        onConfirm: (compName, optContract) => {
          this.selectInsuranceCompany(optContract || cType, compName);
        }
      });
    });



    // Dynamic Clinical Programs Selectors Initial Render (Phase 4)
    this.renderAllProgramsLists();

    // Real-time phone input digits filter
    const phoneInp = document.getElementById('p-phone');
    if (phoneInp) {
      phoneInp.addEventListener('input', (e) => {
        e.target.value = toEnglishDigits(e.target.value).replace(/[^0-9]/g, '');
      });
    }

    // Patient Clinical Sheet & Chips Event Listeners (delegated to js/patient-sheet.js)
    this.sheetManager.setupEventListeners();

    // Medical Imaging, Polish Studio & Lightbox Event Listeners (delegated to js/patient-images.js)
    this.imagingManager.setupEventListeners();

    window.addEventListener('keydown', (e) => {
      const lb = document.getElementById('modal-image-lightbox');
      if (lb && lb.style.display !== 'none') {
        if (e.key === 'ArrowLeft') {
          this.lightboxNext();
        } else if (e.key === 'ArrowRight') {
          this.lightboxPrev();
        } else if (e.key === 'Escape') {
          this.closeLightbox();
        }
      }
    });

    // Modal Add Clinical Option Form Submit
    const formAddOption = document.getElementById('form-add-clinical-option');
    if (formAddOption) {
      formAddOption.addEventListener('submit', (e) => this.handleSaveNewOption(e));
    }

    // Form Submission for Patient
    const form = document.getElementById('form-patient');
    if (form) {
      form.addEventListener('submit', (e) => this.handleSavePatient(e));
    }
  }

  // ================= Dynamic Clinical Programs Selectors (Phase 4) =================
  renderSheetProgramsList(selectedProgram = 'regular') {
    const container = document.getElementById('sheet-program-segmented-container');
    if (!container) return;

    let programs = (db && typeof db.getClinicalPrograms === 'function')
      ? db.getClinicalPrograms(false)
      : [];

    let currentSel = (selectedProgram === 'pediatric') ? 'quadriplegia' : (selectedProgram || 'regular');

    // If the patient already has an inactive program selected, preserve it on their file
    if (currentSel && currentSel !== 'regular' && !programs.some(p => p.id === currentSel || p.code === currentSel)) {
      const existingProg = (db && typeof db.getClinicalProgramById === 'function') ? db.getClinicalProgramById(currentSel) : null;
      if (existingProg) {
        programs = [...programs, existingProg];
      }
    }

    if (!Array.isArray(programs)) programs = [];


    const exists = programs.some(p => p.id === currentSel || p.code === currentSel);
    if (!exists && currentSel !== 'regular') {
      const match = (db && typeof db.getClinicalProgramById === 'function') ? db.getClinicalProgramById(currentSel) : null;
      if (match) currentSel = match.id || currentSel;
    }

    container.innerHTML = programs.map(prog => {
      const val = prog.id || prog.code;
      const isChecked = (val === currentSel || prog.code === currentSel);
      const icon = prog.icon || 'fa-solid fa-notes-medical';
      const label = prog.name || prog.shortName;
      return `
        <label class="program-pill-opt">
          <input type="radio" name="sheet-program-type" value="${escapeHTML(val)}" ${isChecked ? 'checked' : ''}>
          <span class="program-pill-btn"><i class="${escapeHTML(icon)}"></i> ${escapeHTML(label)}</span>
        </label>
      `;
    }).join('');

    this.updateSheetProgramHint(currentSel);
  }

  updateSheetProgramHint(progVal) {
    const hint = document.getElementById('sheet-program-hint');
    if (!hint) return;
    const currentProg = (progVal || 'regular');
    const prog = (db && typeof db.getClinicalProgramById === 'function') ? db.getClinicalProgramById(currentProg) : null;
    if (prog) {
      hint.textContent = prog.name || prog.shortName;
    } else {
      if (currentProg === 'scoliosis') hint.textContent = 'Scoliosis';
      else if (currentProg === 'hemiplegia') hint.textContent = 'Hemiplegia';
      else if (currentProg === 'quadriplegia') hint.textContent = 'Quadriplegia';
      else hint.textContent = 'تأهيل عام';
    }
  }

  updateSheetAffectedAreaVisibility(progVal) {
    const currentProg = (progVal === 'pediatric') ? 'quadriplegia' : (progVal || 'regular');
    const areaGroup = document.querySelector('#sheet-affected-area')?.closest('.form-group');
    const areaInput = document.getElementById('sheet-affected-area');
    const pickerBtn = document.getElementById('btn-sheet-picker-body-parts');
    if (!areaGroup || !areaInput) return;
    const isRegular = currentProg === 'regular';
    areaGroup.style.display = isRegular ? '' : 'none';
    areaInput.required = isRegular;
    if (pickerBtn) pickerBtn.disabled = !isRegular;
  }

  updateSheetProgramHeaderBadge(progVal) {
    const progHeaderBadge = document.getElementById('sheet-patient-program-badge');
    if (!progHeaderBadge) return;
    const currentProg = (progVal === 'pediatric') ? 'quadriplegia' : (progVal || 'regular');
    const progObj = (db && typeof db.getClinicalProgramById === 'function') ? db.getClinicalProgramById(currentProg) : null;
    let bIcon = progObj?.icon || 'fa-solid fa-notes-medical';
    let bText = progObj?.name || progObj?.shortName || 'علاج عام';
    let bColor = 'var(--primary)';
    if (currentProg === 'scoliosis') {
      bIcon = 'fa-solid fa-arrows-split-up-and-left';
      bText = 'Scoliosis';
      bColor = 'var(--warning)';
    } else if (currentProg === 'hemiplegia') {
      bIcon = 'fa-solid fa-brain';
      bText = 'Hemiplegia';
      bColor = '#a855f7';
    } else if (currentProg === 'quadriplegia' || currentProg === 'pediatric') {
      bIcon = 'fa-solid fa-wheelchair';
      bText = 'Quadriplegia';
      bColor = '#38bdf8';
    } else if (currentProg === 'regular') {
      bIcon = 'fa-solid fa-bone';
      bText = 'علاج عام';
      bColor = 'var(--primary)';
    } else if (progObj) {
      bColor = '#10b981';
    }
    progHeaderBadge.innerHTML = `<span class="pcm-clean-prog" style="font-size: 0.82rem; font-weight: 700; color: ${bColor}; display: inline-flex; align-items: center; gap: 6px;"><i class="${bIcon}"></i> <span>${bText}</span></span>`;
  }

  updatePatientBodyAreaVisibility(programId = 'regular') {
    const currentProg = (programId === 'pediatric') ? 'quadriplegia' : (programId || 'regular');
    const bodyGroup = document.getElementById('btn-open-patient-body-parts')?.closest('.form-group-modern');
    const bodyInput = document.getElementById('p-body-parts');
    const isRegular = currentProg === 'regular';
    if (!bodyGroup || !bodyInput) return;

    bodyGroup.style.display = isRegular ? '' : 'none';
    bodyInput.required = isRegular;
    const trigger = document.getElementById('btn-open-patient-body-parts');
    if (trigger) trigger.disabled = !isRegular;
  }

  renderPatientModalProgramsList(selectedProgram = 'regular') {
    const container = document.getElementById('patient-modal-program-segmented-container');
    if (!container) return;

    let programs = (db && typeof db.getClinicalPrograms === 'function')
      ? db.getClinicalPrograms(false)
      : [];

    let currentSel = (selectedProgram === 'pediatric') ? 'quadriplegia' : (selectedProgram || 'regular');

    // If the patient already has an inactive program selected, preserve it on their file
    if (currentSel && currentSel !== 'regular' && !programs.some(p => p.id === currentSel || p.code === currentSel)) {
      const existingProg = (db && typeof db.getClinicalProgramById === 'function') ? db.getClinicalProgramById(currentSel) : null;
      if (existingProg) {
        programs = [...programs, existingProg];
      }
    }

    if (!Array.isArray(programs)) programs = [];


    const exists = programs.some(p => p.id === currentSel || p.code === currentSel);
    if (!exists && currentSel !== 'regular') {
      const match = (db && typeof db.getClinicalProgramById === 'function') ? db.getClinicalProgramById(currentSel) : null;
      if (match) currentSel = match.id || currentSel;
    }

    container.innerHTML = programs.map(prog => {
      const val = prog.id || prog.code;
      const isChecked = (val === currentSel || prog.code === currentSel);
      const icon = prog.icon || 'fa-solid fa-notes-medical';
      const label = prog.name || prog.shortName;
      return `
        <label class="program-pill-opt">
          <input type="radio" name="p-program-type" value="${escapeHTML(val)}" ${isChecked ? 'checked' : ''}>
          <span class="program-pill-btn"><i class="${escapeHTML(icon)}"></i> ${escapeHTML(label)}</span>
        </label>
      `;
    }).join('');
  }

  renderAllProgramsLists() {
    const curSheetRadio = document.querySelector('input[name="sheet-program-type"]:checked');
    const curSheetProg = curSheetRadio ? curSheetRadio.value : 'regular';
    this.renderSheetProgramsList(curSheetProg);

    const curModalRadio = document.querySelector('input[name="p-program-type"]:checked');
    const curModalProg = curModalRadio ? curModalRadio.value : 'regular';
    this.renderPatientModalProgramsList(curModalProg);
  }

  async loadPatients(forceRefresh = false) {
    if (!this._hasLoadedOnce && (!this.patients || this.patients.length === 0)) {
      this.renderSkeleton();
    }
    // Real-time zero-cost listener: subscribe to changes across the patients directory
    this.attachRealtimeSync();

    // Phase 4: Isolated Patients Loading - no eager cascade to sessions or appointments

    if (!this.patients || this.patients.length === 0 || forceRefresh) {
      this.patients = await db.getPatients(forceRefresh);
    }
    this._hasLoadedOnce = true;
    this.renderPatients();
    this.checkAndMigrateLegacyInsuranceNames();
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

  setSort(type) {
    this.sortBy = type === 'alphabetical' ? 'alphabetical' : 'recent';
    this.currentPage = 1;
    localStorage.setItem('ascpt_patient_sort', this.sortBy);
    this.updateSortUI();
    this.renderPatients();
  }

  updateSortUI() {
    const btnRecent = document.getElementById('btn-sort-recent');
    const btnAlpha = document.getElementById('btn-sort-alphabetical');
    if (btnRecent && btnAlpha) {
      btnRecent.classList.toggle('active', this.sortBy === 'recent');
      btnAlpha.classList.toggle('active', this.sortBy === 'alphabetical');
    }
  }

  resetSearch() {
    const searchInput = document.getElementById('patient-search-input');
    if (searchInput) {
      searchInput.value = '';
    }
    const filterType = document.getElementById('patient-filter-type');
    if (filterType && filterType.value !== 'all') {
      filterType.value = 'all';
      if (this.app?.updateCustomSelectDisplay) {
        this.app.updateCustomSelectDisplay('patient-filter-type');
      }
    }
    this.currentPage = 1;
    this.renderPatients();
  }

  getSystemCounts() {
    const patients = this.patients || [];
    let cash = 0;
    let direct = 0;
    let indirect = 0;

    for (const p of patients) {
      if (p.billing === 'cash') {
        cash++;
      } else if (p.billing === 'insurance') {
        if (p.contractType === 'direct') {
          direct++;
        } else if (p.contractType === 'indirect') {
          indirect++;
        }
      }
    }

    return {
      all: patients.length,
      cash,
      insurance_direct: direct,
      insurance_indirect: indirect
    };
  }

  renderFilterPickerCounts() {
    const list = document.getElementById('custom-picker-list');
    if (!list) return;

    const rows = list.querySelectorAll('[data-select-id="patient-filter-type"]');
    if (!rows || rows.length === 0) return;

    const counts = this.getSystemCounts();

    rows.forEach(row => {
      const val = row.getAttribute('data-select-value');
      const count = counts[val] !== undefined ? counts[val] : 0;

      let badge = row.querySelector('.patient-filter-count-badge');
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'patient-filter-count-badge';
        const rightContainer = row.querySelector('div') || row;
        rightContainer.insertBefore(badge, rightContainer.firstChild);
      }
      badge.textContent = `${toArabicDigits(count)} مريض`;
    });
  }

  renderSkeleton() {
    const mobileContainer = document.getElementById('patients-mobile-cards');

    if (mobileContainer && (!this.patients || this.patients.length === 0)) {
      mobileContainer.innerHTML = Array.from({ length: 4 }).map(() => `
        <div class="patient-card skeleton-card sk-card-padded">
          <div class="sk-card-top-row">
            <div class="sk-card-info-wrap">
              <div class="skeleton-shimmer skeleton-avatar"></div>
              <div class="sk-card-lines-wrap">
                <div class="skeleton-shimmer skeleton-line sk-w-45 sk-h-16"></div>
                <div class="skeleton-shimmer skeleton-line sk-w-30 sk-h-12"></div>
              </div>
            </div>
            <div class="sk-card-badges-wrap">
              <div class="skeleton-shimmer skeleton-badge sk-w-50px"></div>
              <div class="skeleton-shimmer skeleton-badge sk-w-50px"></div>
            </div>
          </div>
          <div class="sk-card-bottom-row">
            <div class="skeleton-shimmer skeleton-line sk-w-35 sk-h-12"></div>
            <div class="skeleton-shimmer skeleton-line sk-w-20 sk-h-12"></div>
          </div>
        </div>
      `).join('');
    }
  }

  renderPatients() {
    const mobileContainer = document.getElementById('patients-mobile-cards');
    if (!mobileContainer) return;

    if (!this._hasLoadedOnce && (!this.patients || this.patients.length === 0)) {
      this.renderSkeleton();
      return;
    }

    const rawSearch = document.getElementById('patient-search-input')?.value.trim() || '';
    const filterType = document.getElementById('patient-filter-type')?.value || 'all';
    const normSearch = this.normalizeArabic(rawSearch);
    const cleanDigits = toEnglishDigits(rawSearch).replace(/[^0-9]/g, '');

    let filtered = this.patients.filter(p => {
      // 1. Smart Normalized Arabic & Phone Search
      let matchSearch = true;
      if (rawSearch) {
        const normName = this.normalizeArabic(p.name);
        const normPhone = (p.phone || '').replace(/[^0-9]/g, '');
        const normComp = this.normalizeArabic(p.insuranceCompany || '');
        const normDoc = this.normalizeArabic(p.doctor || '');
        const normProg = this.normalizeArabic(p.programType || '');
        const progObj = (db && typeof db.getClinicalProgramById === 'function') ? db.getClinicalProgramById(p.programType) : null;
        const normProgName = progObj ? this.normalizeArabic((progObj.name || '') + ' ' + (progObj.shortName || '')) : '';
        const normArea = this.normalizeArabic(p.clinicalSheet?.affectedArea || p.affectedArea || p.clinicalSheet?.diagnosis || p.diagnosis || '');
        const normAddr = this.normalizeArabic(p.address || '');

        matchSearch = 
          normName.includes(normSearch) ||
          (cleanDigits.length > 0 && normPhone.includes(cleanDigits)) ||
          normComp.includes(normSearch) ||
          normDoc.includes(normSearch) ||
          normProg.includes(normSearch) ||
          (normProgName && normProgName.includes(normSearch)) ||
          normArea.includes(normSearch) ||
          normAddr.includes(normSearch);
      }

      if (!matchSearch) return false;

      // 2. Billing Filter
      if (filterType === 'cash') return p.billing === 'cash';
      if (filterType === 'insurance_direct') return p.billing === 'insurance' && p.contractType === 'direct';
      if (filterType === 'insurance_indirect') return p.billing === 'insurance' && p.contractType === 'indirect';

      return true;
    });

    this.updateSortUI();
    const totalCountBadge = document.getElementById('patients-total-count-badge');
    if (totalCountBadge) {
      totalCountBadge.textContent = `${toArabicDigits(filtered.length)} مريض`;
    }
    this.renderFilterPickerCounts();

    // 3. Smart Sorting (Search Relevance OR User Toggle: Recent / Alphabetical)
    if (rawSearch) {
      filtered.sort((a, b) => {
        const scoreA = this.getPatientSearchScore(a, rawSearch);
        const scoreB = this.getPatientSearchScore(b, rawSearch);
        if (scoreB !== scoreA) {
          return scoreB - scoreA;
        }
        return (a.name || '').localeCompare(b.name || '', 'ar');
      });
    } else {
      if (this.sortBy === 'alphabetical') {
        filtered.sort((a, b) => {
          const nameA = this.normalizeArabic(a.name || '');
          const nameB = this.normalizeArabic(b.name || '');
          return nameA.localeCompare(nameB, 'ar');
        });
      } else {
        filtered.sort((a, b) => {
          const timeA = a.createdAt || a.lastUpdatedAt || '';
          const timeB = b.createdAt || b.lastUpdatedAt || '';
          return timeB.localeCompare(timeA);
        });
      }
    }

    if (filtered.length === 0) {
      if (rawSearch) {
        const remoteCount = db.getRemotePatientsCount ? db.getRemotePatientsCount() : null;
        const localCount = Array.isArray(this.patients) ? this.patients.length : 0;
        const hasUncachedRemote = (typeof remoteCount === 'number' && remoteCount > localCount);

        let emptySearchCard;
        if (hasUncachedRemote) {
          emptySearchCard = `
          <div class="hero-styled-card empty-state-box">
            <div class="empty-state-icon-circle empty-state-icon-circle-subtle">
              <i class="fa-solid fa-cloud-arrow-down"></i>
            </div>
            <div class="empty-state-title">لم يتم العثور على المريض محلياً</div>
            <div class="empty-state-desc">لم يظهر المريض في ذاكرة الهاتف، ويوجد مرضى مسجلون في الأرشيف السحابي للمركز (${toArabicDigits(remoteCount)} مريض إجمالي). هل تريد البحث عن: <strong>"${escapeHTML(rawSearch)}"</strong> في السحابة؟</div>
            <div style="display: flex; gap: 10px; justify-content: center; flex-wrap: wrap; margin-top: 14px;">
              <button type="button" class="btn btn-primary btn-sm empty-state-btn" id="btn-search-cloud-archive">
                <i class="fa-solid fa-cloud"></i> <span>البحث في الأرشيف السحابي</span>
              </button>
              <button type="button" class="btn btn-outline btn-sm empty-state-btn" onclick="patientsManager.openAddModal()">
                <i class="fa-solid fa-user-plus"></i> <span>تسجيل مريض جديد</span>
              </button>
            </div>
          </div>
        `;
        } else {
          emptySearchCard = `
          <div class="hero-styled-card empty-state-box">
            <div class="empty-state-icon-circle empty-state-icon-circle-subtle">
              <i class="fa-solid fa-magnifying-glass"></i>
            </div>
            <div class="empty-state-title">لا توجد نتائج مطابقة</div>
            <div class="empty-state-desc">لم يتم العثور على مريض مطابق لكلمة: <strong>"${escapeHTML(rawSearch)}"</strong></div>
            <button type="button" class="btn btn-primary btn-sm empty-state-btn" onclick="patientsManager.openAddModal()">
              <i class="fa-solid fa-user-plus"></i> <span>تسجيل مريض جديد الآن</span>
            </button>
          </div>
        `;
        }
        if (mobileContainer) {
          mobileContainer.innerHTML = emptySearchCard;
          if (hasUncachedRemote) {
            const btnSearchCloud = mobileContainer.querySelector('#btn-search-cloud-archive');
            if (btnSearchCloud) {
              btnSearchCloud.addEventListener('click', async () => {
                btnSearchCloud.disabled = true;
                btnSearchCloud.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> <span>جاري البحث في السحابة...</span>';
                try {
                  const found = await db.searchPatientInCloud(rawSearch);
                  if (found && found.length > 0) {
                    for (const p of found) {
                      const idx = this.patients.findIndex(existing => existing.id === p.id);
                      if (idx !== -1) {
                        this.patients[idx] = { ...this.patients[idx], ...p };
                      } else {
                        this.patients.unshift(p);
                      }
                    }
                    this.updateTotalCountBadge();
                    this.renderFilterPickerCounts();
                    if (this.app?.showToast) {
                      this.app.showToast(`تم العثور على ${toArabicDigits(found.length)} مريض في الأرشيف السحابي وتخزينه في الهاتف`, 'success');
                    }
                    this.renderPatients();
                  } else {
                    if (this.app?.showToast) {
                      this.app.showToast('لم يتم العثور على مريض مطابق في الأرشيف السحابي', 'info');
                    }
                    btnSearchCloud.disabled = false;
                    btnSearchCloud.innerHTML = '<i class="fa-solid fa-cloud"></i> <span>إعادة البحث في السحابة</span>';
                  }
                } catch (searchErr) {
                  console.warn('Cloud patient search notice:', searchErr);
                  if (this.app?.showToast) {
                    this.app.showToast('تعذر البحث في السحابة حالياً', 'error');
                  }
                  btnSearchCloud.disabled = false;
                  btnSearchCloud.innerHTML = '<i class="fa-solid fa-cloud"></i> <span>البحث في الأرشيف السحابي</span>';
                }
              });
            }
          }
        }
        return;
      }

      if (filterType !== 'all') {
        const emptyFilterCard = `
          <div class="hero-styled-card empty-state-box">
            <div class="empty-state-icon-circle empty-state-icon-circle-subtle">
              <i class="fa-solid fa-filter"></i>
            </div>
            <div class="empty-state-title">لا توجد حالات بهذا النظام</div>
            <div class="empty-state-desc">لم يتم العثور على أي مريض مسجل بهذا النظام حالياً.</div>
            <button type="button" class="btn btn-primary btn-sm empty-state-btn" onclick="patientsManager.openAddModal()">
              <i class="fa-solid fa-user-plus"></i> <span>تسجيل مريض جديد الآن</span>
            </button>
          </div>
        `;
        if (mobileContainer) mobileContainer.innerHTML = emptyFilterCard;
        return;
      }

      if (!this._hasLoadedOnce) {
        this.renderSkeleton();
        return;
      }

      const emptyAllCard = `
        <div class="hero-styled-card empty-state-box">
          <div class="empty-state-icon-circle">
            <i class="fa-solid fa-users"></i>
          </div>
          <div class="empty-state-title">سجل المرضى فارغ</div>
          <div class="empty-state-desc">لم يتم تسجيل أي مرضى بعد. ابدأ بإضافة أول مريض في المركز.</div>
          <button type="button" class="btn btn-primary btn-sm empty-state-btn" onclick="patientsManager.openAddModal()">
            <i class="fa-solid fa-user-plus"></i> <span>تسجيل مريض جديد الآن</span>
          </button>
        </div>
      `;
      if (mobileContainer) mobileContainer.innerHTML = emptyAllCard;
      return;
    }

    const currentUser = auth.getCurrentUser();
    const canAccessSheet = RolesManager.canAccessClinicalSheet(currentUser);
    const canDeletePatient = RolesManager.canDeletePatient(currentUser);
    const isDoctor = currentUser?.role === 'doctor';

    // Render Handcrafted Cards (10 per page pagination)
    if (mobileContainer) {
      const pageLimit = this.pageSize || 10;
      const totalPages = Math.ceil(filtered.length / pageLimit) || 1;
      if (this.currentPage > totalPages) this.currentPage = totalPages;
      if (this.currentPage < 1) this.currentPage = 1;

      const startIdx = (this.currentPage - 1) * pageLimit;
      const visiblePatients = filtered.slice(startIdx, startIdx + pageLimit);

      mobileContainer.innerHTML = visiblePatients.map(p => this.createPatientCardHTML(p)).join('') + (totalPages > 1 ? `
        <div class="mobile-pagination-bar no-print">
          <button type="button" class="btn btn-outline btn-sm btn-page-nav" id="btn-patients-prev-page" ${this.currentPage <= 1 ? 'disabled style="opacity: 0.4; pointer-events: none;"' : ''}>
            <i class="fa-solid fa-chevron-right"></i> <span>السابق</span>
          </button>
          <div class="page-indicator">
            <span class="page-num-pill">صفحة ${toArabicDigits(this.currentPage)} من ${toArabicDigits(totalPages)}</span>
            <small class="page-range-sub">(${toArabicDigits(startIdx + 1)} - ${toArabicDigits(Math.min(startIdx + pageLimit, filtered.length))} من ${toArabicDigits(filtered.length)})</small>
          </div>
          <button type="button" class="btn btn-outline btn-sm btn-page-nav" id="btn-patients-next-page" ${this.currentPage >= totalPages ? 'disabled style="opacity: 0.4; pointer-events: none;"' : ''}>
            <span>التالي</span> <i class="fa-solid fa-chevron-left"></i>
          </button>
        </div>
      ` : '');

      if (totalPages > 1) {
        mobileContainer.querySelector('#btn-patients-prev-page')?.addEventListener('click', () => {
          if (this.currentPage > 1) {
            this.currentPage--;
            this.renderPatients();
            document.getElementById('card-patients-directory')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        });
        mobileContainer.querySelector('#btn-patients-next-page')?.addEventListener('click', () => {
          if (this.currentPage < totalPages) {
            this.currentPage++;
            this.renderPatients();
            document.getElementById('card-patients-directory')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        });
      }
    }
    this.applyViewModeUI();
  }

  createPatientCardElement(p) {
    const tempDiv = document.createElement('div');
    tempDiv.innerHTML = this.createPatientCardHTML(p).trim();
    return tempDiv.firstElementChild;
  }

  createPatientCardHTML(p) {
    const isNewlyAdded = Boolean(p.id && p.id === this.newlyAddedPatientId);
    const rowHighlightClass = isNewlyAdded ? 'patient-row-newly-added' : '';
    let billingBadge = '';
    const safeComp = escapeHTML(p.insuranceCompany || 'تأمين');
    const approvedVisits = toArabicDigits(p.approvedSessions || 12);
    if (p.billing === 'cash') {
      billingBadge = `<span class="pc-billing-tag pc-badge-cash"><i class="fa-solid fa-money-bill-wave"></i> <span>نقدي</span></span>`;
    } else if (p.contractType === 'direct') {
      billingBadge = `<span class="pc-billing-tag pc-badge-direct" title="${safeComp} - ${approvedVisits} زيارة"><i class="fa-solid fa-building"></i> <span>${safeComp}</span></span>`;
    } else {
      billingBadge = `<span class="pc-billing-tag pc-badge-indirect" title="${safeComp} - ${approvedVisits} زيارة"><i class="fa-solid fa-handshake"></i> <span>${safeComp}</span></span>`;
    }

    const safeId = escapeHTML(p.id);
    const safeName = escapeHTML(p.name);
    const safeAge = escapeHTML(toArabicDigits(p.age));
    const safeAddress = escapeHTML(p.address || '');
    const safeCity = escapeHTML(safeAddress && safeAddress !== '-' ? safeAddress : 'غير محدد');
    const mobileAreaInfo = this.getPatientTreatedAreaDisplay(p);
    const safeDoctor = escapeHTML(p.doctor ? formatDoctorName(p.doctor) : '');

    const isFemale = (p.gender === 'female');
    const genderClass = isFemale ? 'gender-female' : 'gender-male';
    const genderIcon = isFemale ? 'fa-solid fa-venus' : 'fa-solid fa-mars';
    const genderText = isFemale ? 'أنثى' : 'ذكر';

    const currentUser = auth.getCurrentUser();
    const canAccessSheet = RolesManager.canAccessClinicalSheet(currentUser);
    const canDeletePatient = RolesManager.canDeletePatient(currentUser);
    const isDoctor = currentUser?.role === 'doctor';

    return `
      <div class="hero-styled-card hero-patient-card patient-card ${genderClass} ${rowHighlightClass}" data-patient-id="${safeId}">
        <!-- 1. Header: Patient Name & Gender Icon on Right, Payment Capsule on Left -->
        <div class="pc-row-name-company">
          <div class="pc-name-avatar-wrap">
            <span class="pc-avatar-icon ${isFemale ? 'female' : 'male'}">
              <i class="${genderIcon}"></i>
            </span>
            <span class="pc-name-title" onclick="patientsManager.openPatientSheet('${safeId}')" title="اضغط لفتح الشيت الطبي">${safeName}</span>
          </div>
          <div class="pc-billing-wrap">
            ${billingBadge}
          </div>
        </div>

        <!-- 2. Demographics Line: Gender, Age, City in Calm Muted Typography -->
        <div class="pc-demographics-line">
          <span class="pc-demo-item"><i class="${genderIcon}"></i> <span>${genderText}</span></span>
          <span class="pc-demo-sep">•</span>
          <span class="pc-demo-item"><span>${safeAge} سنة</span></span>
          <span class="pc-demo-sep">•</span>
          <span class="pc-demo-item pc-demo-city" title="${safeCity}"><i class="fa-solid fa-location-dot"></i> <span>${safeCity}</span></span>
        </div>

        <!-- 3. Diagnosis Presentation: Clean & Natural with Diagnosis/Bone Icon -->
        <div class="pc-condition-strip ${mobileAreaInfo.badgeClass || ''}">
          <i class="${mobileAreaInfo.icon}"></i>
          <span class="pc-condition-text">${escapeHTML((mobileAreaInfo.text || '').replace(/ • /g, ' ▪ '))}</span>
        </div>

        <!-- 4. Primary Action Buttons: جلسة and الشيت with Uniform Height and Balanced Contrast -->
        <div class="pc-pill-actions pc-primary-actions">
          ${!isDoctor ? `
            <button type="button" class="btn-pc-pill btn-pc-session btn-quick-attend" onclick="patientsManager.quickLogSession('${safeId}')" title="تسجيل جلسة سريعة لهذا المريض">
              <i class="fa-solid fa-bolt"></i> <span>جلسة</span>
            </button>
          ` : ''}
          ${canAccessSheet ? `
            <button type="button" class="btn-pc-pill btn-pc-sheet btn-hero-sheet btn-patient-sheet-action" onclick="patientsManager.openPatientSheet('${safeId}')" title="فتح الشيت الطبي">
              <i class="fa-solid fa-file-lines"></i> <span>الشيت</span>
            </button>
          ` : ''}
        </div>

        <!-- 5. Utility Actions Row: WhatsApp, Docs, Edit, Delete (Understated Action Strip) -->
        <div class="pc-footer-row pc-utility-row">
          <div class="pc-squircle-actions pc-utility-actions">
            <button type="button" class="btn-pc-squircle btn-pc-wa btn-whatsapp-action" onclick="patientsManager.openWhatsAppTemplates('${escapeHTML(p.phone || '')}', '${safeName}', '${safeDoctor}')" aria-label="خيارات واتساب الذكية" title="واتساب">
              <i class="fa-brands fa-whatsapp"></i>
            </button>
            ${!isDoctor ? `
              <button type="button" class="btn-pc-squircle btn-pc-docs btn-patient-docs" onclick="event.stopPropagation(); patientsManager.openPatientDocsModal('${safeId}')" aria-label="المستندات والتقارير الطبية" title="المستندات">
                <i class="fa-solid fa-file-circle-plus"></i>
              </button>
              <button type="button" class="btn-pc-squircle btn-pc-edit btn-edit-patient" onclick="patientsManager.openEditModal('${safeId}')" aria-label="تعديل بيانات المريض" title="تعديل">
                <i class="fa-solid fa-pen-to-square"></i>
              </button>
            ` : ''}
          </div>

          ${!isDoctor && canDeletePatient ? `
            <div class="pc-utility-danger">
              <button type="button" class="btn-pc-squircle btn-pc-del btn-delete-patient" onclick="patientsManager.confirmDelete('${safeId}')" aria-label="حذف المريض" title="حذف">
                <i class="fa-solid fa-trash-can"></i>
              </button>
            </div>
          ` : ''}
        </div>
      </div>
    `;
  }


  // ================= Dynamic Patient Body Parts Resolution (Two-Way Session Sync) =================
  getPatientTreatedAreaDisplay(p) {
    if (!p) return { text: 'لم تحدد الأعضاء بعد', icon: 'fa-solid fa-bone', badgeClass: 'prog-regular' };

    const rawProg = (p.programId || p.programType || p.clinicalSheet?.programId || p.clinicalSheet?.programType || 'regular');
    const progObj = (db && typeof db.getClinicalProgramById === 'function') ? db.getClinicalProgramById(rawProg) : null;
    const prog = progObj?.id || rawProg;
    const pParts = this.getPatientBodyParts(p);
    const hasParts = pParts.length > 0;
    const partsText = pParts.join(' • ');

    if (prog !== 'regular' && progObj) {
      const displayName = progObj.name || progObj.shortName || prog;
      return {
        text: displayName,
        icon: progObj.icon || 'fa-solid fa-notes-medical',
        badgeClass: `prog-${progObj.id || 'custom'}`
      };
    }

    // Regular (عام / عظام)
    return {
      text: hasParts ? partsText : 'لم تحدد الأعضاء بعد',
      icon: 'fa-solid fa-bone',
      badgeClass: 'prog-regular'
    };
  }

  getPatientBodyParts(patient) {
    if (!patient) return [];
    if (Array.isArray(patient.bodyParts) && patient.bodyParts.length > 0) {
      return patient.bodyParts;
    }
    if (Array.isArray(patient.clinicalSheet?.bodyParts) && patient.clinicalSheet.bodyParts.length > 0) {
      return patient.clinicalSheet.bodyParts;
    }
    if (patient.affectedArea) {
      const split = patient.affectedArea.split(/[,،]/).map(s => s.trim()).filter(Boolean);
      if (split.length > 0) return split;
    }

    // Fallback: look in loaded sessions (today's sessions, month sessions, and session cache)
    const allAvailableSessions = [];
    if (this.app?.sessionsManager?.sessions) {
      allAvailableSessions.push(...this.app.sessionsManager.sessions);
    }
    if (typeof db !== 'undefined' && db._sessionDocCache) {
      allAvailableSessions.push(...db._sessionDocCache.values());
    }

    const patientSessions = allAvailableSessions.filter(s =>
      s && s.patientId === patient.id && Array.isArray(s.bodyParts) && s.bodyParts.length > 0
    );

    if (patientSessions.length > 0) {
      patientSessions.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
      return patientSessions[0].bodyParts;
    }

    return [];
  }

  // ================= Patient Body Parts Multi-Picker Support =================
  updatePatientBodyPartsPreview(selectedParts = []) {
    this.selectedPatientBodyParts = Array.isArray(selectedParts) ? [...selectedParts] : [];
    const previewEl = document.getElementById('patient-body-parts-preview');
    const badgeEl = document.getElementById('patient-body-parts-badge');
    const hiddenInp = document.getElementById('p-body-parts');

    if (badgeEl) badgeEl.textContent = `${toArabicDigits(this.selectedPatientBodyParts.length)} أعضاء`;
    if (hiddenInp) hiddenInp.value = JSON.stringify(this.selectedPatientBodyParts);

    if (previewEl) {
      if (this.selectedPatientBodyParts.length === 0) {
        previewEl.innerHTML = `<span style="color: var(--text-muted); font-size: 0.88rem;">-- اضغط لاختيار وتحديد الأعضاء المعالجة --</span>`;
      } else {
        previewEl.innerHTML = this.selectedPatientBodyParts.map(part => `
          <span class="clinical-selected-chip">
            <i class="fa-solid fa-bone"></i> <span>${escapeHTML(part)}</span>
          </span>
        `).join('');
      }
    }
  }

  // ================= 1-Tap Quick Attendance & Smart WhatsApp Action Sheet =================
  quickLogSession(patientId) {
    if (!patientId) return;
    const user = auth.getCurrentUser();
    if (user && user.role === 'doctor') {
      this.app.showAlert('تسجيل الجلسات متاح لموظفي الاستقبال والإدارة فقط.', 'صلاحية الاستقبال', 'warning');
      return;
    }
    this.app.switchView('sessions');
    setTimeout(() => {
      if (this.app.sessionsManager) {
        this.app.sessionsManager.selectPatient(patientId);
      }
    }, 150);
  }

  openWhatsAppTemplates(phone, name, doctor) {
    if (!phone || phone.length < 5) {
      this.app.showToast('لا يوجد رقم هاتف صالح مسجل لهذا المريض', 'warning');
      return;
    }
    const cleanPhone = phone.replace(/[^0-9]/g, '').replace(/^0/, '20');
    const displayPhone = (phone.startsWith('20') && phone.length === 12) ? '0' + phone.slice(2) : phone;
    const nameEl = document.getElementById('wa-modal-patient-name');
    const phoneEl = document.getElementById('wa-modal-patient-phone');
    if (nameEl) nameEl.textContent = name || 'المريض';
    if (phoneEl) phoneEl.textContent = displayPhone;

    const btnAppt = document.getElementById('btn-wa-tpl-appt');
    const btnRenew = document.getElementById('btn-wa-tpl-renew');
    const btnDirect = document.getElementById('btn-wa-tpl-direct');

    const formattedDoctor = doctor ? formatDoctorName(doctor) : 'الطبيب المعالج';
    const apptMsg = `السلام عليكم ورحمة الله وبركاته أستاذ/ة ${name}،\nنذكركم بموعد جلستكم القادمة مع ${formattedDoctor} ب${CLINIC_CONFIG.brandName}.\nنتمنى لكم دوام الصحة والعافية.`;
    const renewMsg = `السلام عليكم ورحمة الله وبركاته أستاذ/ة ${name}،\nنود إعلامكم باقتراب انتهاء الجلسات المعتمدة من شركة التأمين ب${CLINIC_CONFIG.shortName}، يرجى إحضار أصل تجديد الموافقة لمواصلة الخطة العلاجية دون انقطاع.\nشكراً لتعاونكم معنا.`;

    const openWhatsAppDirect = (msg) => {
      const url = msg 
        ? `https://api.whatsapp.com/send?phone=${cleanPhone}&text=${encodeURIComponent(msg)}`
        : `https://api.whatsapp.com/send?phone=${cleanPhone}`;
      window.open(url, '_blank');
      this.app.closeModal('modal-whatsapp-templates');
    };

    if (btnAppt) btnAppt.onclick = () => openWhatsAppDirect(apptMsg);
    if (btnRenew) btnRenew.onclick = () => openWhatsAppDirect(renewMsg);
    if (btnDirect) btnDirect.onclick = () => openWhatsAppDirect('');

    this.app.openModal('modal-whatsapp-templates');
  }

  // ================= Insurance Interactive Buttons for Patient Registration =================
  renderAllInsuranceChips() {
    // Companies are selected via Custom Picker
    const directCont = document.getElementById('p-ins-direct-container');
    const indirectCont = document.getElementById('p-ins-indirect-container');
    if (directCont) { directCont.innerHTML = ''; directCont.classList.add('d-none'); directCont.style.display = 'none'; }
    if (indirectCont) { indirectCont.innerHTML = ''; indirectCont.classList.add('d-none'); indirectCont.style.display = 'none'; }
  }

  renderInsuranceChips(contractType, containerId) {
    const container = document.getElementById(containerId);
    if (container) { container.innerHTML = ''; container.style.display = 'none'; }
    this.renderInsuranceQuickChips();
  }

  renderInsuranceQuickChips(contractType = null) {
    const cType = contractType || this.currentContractType || 'direct';
    const container = document.getElementById('p-insurance-quick-chips');
    if (!container) return;

    const companies = db.getInsuranceCompanies(cType) || [];
    const currentVal = document.getElementById('p-insurance-company')?.value || '';

    // Show top 8 companies as quick chips
    const quickList = companies.slice(0, 8);
    // Strict contract isolation: ONLY include currentVal if it actually belongs to this contractType
    if (currentVal && companies.includes(currentVal) && !quickList.includes(currentVal)) {
      quickList.unshift(currentVal);
    }

    container.innerHTML = quickList.map(comp => {
      const isSel = (comp === currentVal);
      return `
        <button type="button" class="ins-quick-chip ${isSel ? 'selected' : ''}" data-company="${escapeHTML(comp)}" data-contract="${cType}">
          <i class="fa-solid ${isSel ? 'fa-circle-check' : 'fa-building-shield'}"></i>
          <span>${escapeHTML(comp)}</span>
        </button>
      `;
    }).join('');

    // Attach click listeners to chips
    container.querySelectorAll('.ins-quick-chip').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const compName = btn.getAttribute('data-company');
        const contract = btn.getAttribute('data-contract') || cType;
        this.selectInsuranceCompany(contract, compName);
      });
    });
  }

  selectInsuranceCompany(contractType, compName) {
    if (this.insEditMode) return;

    const input = document.getElementById('p-insurance-company');
    if (input) input.value = compName;

    const preview = document.getElementById('p-selected-ins-preview');
    if (preview) {
      preview.innerHTML = `<span class="badge badge-success" style="font-size:0.75rem; padding: 2px 8px; border-radius: 999px;"><i class="fa-solid fa-check"></i> ${escapeHTML(compName)}</span>`;
    }

    const btnText = document.getElementById('p-insurance-btn-text');
    if (btnText) {
      const cLabel = contractType === 'direct' ? 'تعاقد مباشر' : 'تعاقد غير مباشر';
      btnText.innerHTML = `المختارة: <strong>${escapeHTML(compName)}</strong> (${cLabel}) - اضغط للتغيير`;
    }

    // Keep contract switcher radio in strict sync
    const contractRadios = document.querySelectorAll('input[name="p-contract-type"]');
    contractRadios.forEach(r => {
      if (r.value === contractType) r.checked = true;
    });
    this.currentContractType = contractType;

    this.renderInsuranceQuickChips(contractType);
  }

  onContractTypeChanged(contractType) {
    this.currentContractType = contractType;
    const directCont = document.getElementById('p-ins-direct-container');
    const indirectCont = document.getElementById('p-ins-indirect-container');
    if (directCont) directCont.style.display = 'none';
    if (indirectCont) indirectCont.style.display = 'none';

    // If current selected company does not belong to the newly selected contract, reset selection cleanly
    const companies = db.getInsuranceCompanies(contractType) || [];
    const compInput = document.getElementById('p-insurance-company');
    const currentVal = compInput?.value || '';
    if (currentVal && !companies.includes(currentVal)) {
      if (compInput) compInput.value = '';
      const preview = document.getElementById('p-selected-ins-preview');
      if (preview) preview.innerHTML = '';
      const btnText = document.getElementById('p-insurance-btn-text');
      if (btnText) btnText.innerHTML = 'بحث في كل الشركات أو إضافة شركة جديدة...';
    }

    this.renderInsuranceQuickChips(contractType);
  }

  toggleInsuranceEditMode() {
    const user = auth.getCurrentUser();
    if (!user || user.role === 'doctor') {
      this.app.showAlert('تعديل وحذف شركات التأمين متاح للإدارة والاستقبال فقط.', 'تنبيه');
      return;
    }

    this.insEditMode = !this.insEditMode;
    const isEdit = this.insEditMode;

    const btn = document.getElementById('btn-toggle-chips-ins-patient');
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
  }

  async deleteInsuranceDirect(contractType, compName) {
    const user = auth.getCurrentUser();
    if (!user || user.role === 'doctor') return;

    const confirmed = await this.app.showConfirm(`هل أنت متأكد من حذف شركة "${compName}" نهائياً؟`, 'حذف شركة تأمين');
    if (confirmed) {
      await db.deleteInsuranceCompany(contractType, compName);
      this.renderAllInsuranceChips();
      this.app.showToast(`تم حذف شركة "${compName}" بنجاح`);
    }
  }


  validatePhoneLive() {
    const phoneInput = document.getElementById('p-phone');
    const feedback = document.getElementById('p-phone-feedback');
    if (!phoneInput) return false;

    let val = phoneInput.value.trim().replace(/[\s\-().]/g, '');
    if (val.startsWith('+20')) val = '0' + val.slice(3);
    else if (val.startsWith('20') && val.length === 12) val = '0' + val.slice(2);

    if (!val) {
      phoneInput.classList.remove('input-error', 'input-success');
      if (feedback) { feedback.style.display = 'none'; feedback.innerHTML = ''; }
      return false;
    }

    const isValid = /^01[0125][0-9]{8}$/.test(val);

    if (isValid) {
      phoneInput.classList.remove('input-error');
      phoneInput.classList.add('input-success');
      if (feedback) {
        feedback.className = 'form-feedback-msg success';
        feedback.style.display = 'flex';
        feedback.innerHTML = '<i class="fa-solid fa-circle-check" style="margin-top: 2px;"></i> <span>رقم موبايل مصري صحيح ومكتمل (١١ رقماً).</span>';
      }
      return true;
    } else {
      phoneInput.classList.remove('input-success');
      phoneInput.classList.add('input-error');
      let whatIsWrong = '';
      let whatToDo = 'اكتب ١١ رقماً يبدأ بأحد شبكات المحمول المصرية (٠١٠، ٠١١، ٠١٢، ٠١٥).';

      if (!val.startsWith('01')) {
        whatIsWrong = 'الرقم لا يبدأ بـ ٠١.';
      } else if (val.length >= 3 && !/^01[0125]/.test(val)) {
        whatIsWrong = `كود الشبكة (${toArabicDigits(val.slice(0, 3))}) غير معروف.`;
      } else if (val.length < 11) {
        whatIsWrong = `الرقم ناقص (${toArabicDigits(val.length)} أرقام فقط من ١١).`;
      } else if (val.length > 11) {
        whatIsWrong = `الرقم زائد عن ١١ رقماً (${toArabicDigits(val.length)} رقماً).`;
      } else {
        whatIsWrong = 'صيغة الرقم غير صحيحة.';
      }

      if (feedback) {
        feedback.className = 'form-feedback-msg error';
        feedback.style.display = 'flex';
        feedback.innerHTML = `<i class="fa-solid fa-circle-exclamation" style="margin-top: 2px; flex-shrink: 0;"></i> <div><strong>خطأ:</strong> ${whatIsWrong}<br><span style="color: #7f1d1d;"><strong>الصحيح:</strong> ${whatToDo}</span></div>`;
      }
      return false;
    }
  }

  clearPhoneValidation() {
    const phoneInput = document.getElementById('p-phone');
    const feedback = document.getElementById('p-phone-feedback');
    if (phoneInput) phoneInput.classList.remove('input-error', 'input-success');
    if (feedback) { feedback.style.display = 'none'; feedback.innerHTML = ''; }
  }

  updateApprovalUnitsSummary(scope = 'patient') {
    if (scope === 'patient') {
      const v = parseInt(document.getElementById('p-approved-sessions')?.value) || 12;
      const p = parseInt(document.getElementById('p-approved-body-parts')?.value) || 1;
      const totalUnits = v * p;
      const txt = document.getElementById('p-approval-units-text');
      if (txt) {
        txt.textContent = `الرصيد: ${v} زيارة للمريض • يعادل ${totalUnits} جلسة/وحدة عمل للطبيب (${v} زيارة × ${p} عضو)`;
      }
    } else if (scope === 'renew') {
      const v = parseInt(document.getElementById('renew-sessions-count')?.value) || 12;
      const p = parseInt(document.getElementById('renew-approved-body-parts')?.value) || 1;
      const totalUnits = v * p;
      const txt = document.getElementById('renew-approval-units-text');
      if (txt) {
        txt.textContent = `الرصيد: ${v} زيارة للمريض • يعادل ${totalUnits} جلسة/وحدة عمل للطبيب (${v} زيارة × ${p} عضو)`;
      }
    }
  }

  setGender(gender) {
    const hiddenInp = document.getElementById('p-gender');
    if (hiddenInp) hiddenInp.value = gender;
    this.updateGenderToggleUI(gender);
  }

  updateGenderToggleUI(gender) {
    const maleBtn = document.getElementById('btn-gender-male');
    const femaleBtn = document.getElementById('btn-gender-female');
    if (maleBtn && femaleBtn) {
      if (gender === 'female') {
        maleBtn.classList.remove('active');
        femaleBtn.classList.add('active');
      } else {
        femaleBtn.classList.remove('active');
        maleBtn.classList.add('active');
      }
    }
  }

  hasUnsavedChanges() {
    const pid = document.getElementById('p-id')?.value.trim() || '';
    if (!pid) {
      const name = document.getElementById('p-name')?.value.trim() || '';
      const phone = document.getElementById('p-phone')?.value.trim() || '';
      const diag = document.getElementById('p-diagnosis')?.value.trim() || '';
      return name.length > 0 || phone.length > 0 || diag.length > 0;
    }
    return false;
  }

  openAddModal() {
    document.getElementById('form-patient').reset();
    this.clearPhoneValidation();
    document.getElementById('p-id').value = '';
    this.setGender('male');
    this.updatePatientBodyPartsPreview([]);
    const insComp = document.getElementById('p-insurance-company');
    if (insComp) insComp.value = '';
    const insPrev = document.getElementById('p-selected-ins-preview');
    if (insPrev) insPrev.textContent = '';
    const insBtnText = document.getElementById('p-insurance-btn-text');
    if (insBtnText) insBtnText.textContent = 'بحث في كل الشركات أو إضافة شركة جديدة...';
    this.renderInsuranceQuickChips('direct');
    document.querySelectorAll('#p-ins-direct-container .insurance-company-card, #p-ins-indirect-container .insurance-company-card').forEach(btn => {
      btn.classList.remove('selected');
    });
    document.getElementById('modal-patient-title').innerHTML = '<i class="fa-solid fa-user-plus"></i> تسجيل مريض جديد';
    document.getElementById('p-insurance-details').style.display = 'none';
    const appSessionsInp = document.getElementById('p-approved-sessions');
    if (appSessionsInp) appSessionsInp.value = '12';
    const appPartsSelect = document.getElementById('p-approved-body-parts');
    if (appPartsSelect) appPartsSelect.value = '1';
    this.app.updateCustomSelectDisplay('p-approved-body-parts');
    this.updateApprovalUnitsSummary('patient');
    this.onContractTypeChanged('direct');
    const directRadio = document.querySelector('input[name="p-contract-type"][value="direct"]');
    if (directRadio) directRadio.checked = true;
    this.renderPatientModalProgramsList('regular');
    this.updatePatientBodyAreaVisibility('regular');
    this.app.openModal('modal-patient');
  }

  openEditModalFromSheet(patientId) {
    this.editingFromSheet = true;
    this.openEditModal(patientId);
  }

  async confirmDeleteFromSheet(patientId) {
    const p = this.patients.find(item => item.id === patientId);
    if (!p) return;

    const confirmed = await this.app.showConfirm(
      `هل أنت متأكد من حذف ملف المريض (${p.name}) نهائياً من المركز؟`,
      'حذف المريض'
    );

    if (confirmed) {
      const delRes = await db.deletePatient(patientId);
      await withOfflineStallGuard(db.logAudit('حذف مريض', `قام بحذف ملف المريض: ${p.name}`, auth.getCurrentUser()), 800).catch(() => {});
      this.patients = this.patients.filter(item => item.id !== patientId);
      this.updateTotalCountBadge();
      this.renderFilterPickerCounts();
      this.app.switchView('patients');
      this.renderPatients();
      this.app.showToast(delRes && delRes._queuedOffline ? 'تم الحذف محليا — سيُرسل تلقائيا عند عودة الإنترنت' : `تم حذف ملف المريض (${p.name}) بنجاح`);
    }
  }

  openEditModal(patientId) {
    const p = this.patients.find(item => item.id === patientId);
    if (!p) return;

    document.getElementById('p-id').value = p.id;
    document.getElementById('p-name').value = p.name;
    document.getElementById('p-age').value = toArabicDigits(p.age);
    this.setGender(p.gender === 'female' ? 'female' : 'male');
    document.getElementById('p-phone').value = p.phone;
    document.getElementById('p-address').value = p.address || '';
    const initialParts = this.getPatientBodyParts(p);
    this.updatePatientBodyPartsPreview(initialParts);

    const pProg = p.programId || ((p.programType === 'pediatric') ? 'quadriplegia' : (p.programType || 'regular'));
    this.renderPatientModalProgramsList(pProg);
    this.updatePatientBodyAreaVisibility(pProg);
    const isIns = (p.billing === 'insurance') || (!p.billing && Boolean(p.insuranceCompany && String(p.insuranceCompany).trim().length > 0)) || (p.payType === 'insurance');
    const effectiveBilling = isIns ? 'insurance' : 'cash';
    const billingRadios = document.querySelectorAll('input[name="p-billing"]');
    billingRadios.forEach(r => { r.checked = (r.value === effectiveBilling); });

    const insBox = document.getElementById('p-insurance-details');
    if (effectiveBilling === 'insurance') {
      insBox.style.display = 'block';
      document.getElementById('p-insurance-company').value = p.insuranceCompany || '';
      const cType = p.contractType || 'direct';
      if (p.insuranceCompany) {
        this.selectInsuranceCompany(cType, p.insuranceCompany);
      } else {
        const insBtnText = document.getElementById('p-insurance-btn-text');
        if (insBtnText) insBtnText.textContent = 'بحث في كل الشركات أو إضافة شركة جديدة...';
    this.renderInsuranceQuickChips('direct');
      }
      const contractRadios = document.querySelectorAll('input[name="p-contract-type"]');
      contractRadios.forEach(r => { r.checked = (r.value === cType); });
      this.onContractTypeChanged(cType);
      const appSessionsInp = document.getElementById('p-approved-sessions');
      if (appSessionsInp) appSessionsInp.value = p.approvedSessions || 12;
      const appPartsSelect = document.getElementById('p-approved-body-parts');
      if (appPartsSelect) appPartsSelect.value = String(p.approvedBodyParts || 1);
      this.app.updateCustomSelectDisplay('p-approved-body-parts');
      this.updateApprovalUnitsSummary('patient');
    } else {
      insBox.style.display = 'none';
    }

    document.getElementById('modal-patient-title').innerHTML = '<i class="fa-solid fa-pen-to-square"></i> تعديل بيانات مريض';
    this.app.openModal('modal-patient');
  }

  async handleSavePatient(e) {
    e.preventDefault();
    const saveBtn = document.getElementById('btn-save-patient');
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> جاري الحفظ...';
      setTimeout(() => {
        saveBtn.disabled = false;
        saveBtn.innerHTML = 'حفظ المريض';
      }, 1500);
    }
    const currentUser = auth.getCurrentUser();
    const id = document.getElementById('p-id').value;
    const name = document.getElementById('p-name').value.trim();
    const age = parseInt(toEnglishDigits(document.getElementById('p-age').value));
    const gender = document.getElementById('p-gender').value;
    const phone = document.getElementById('p-phone').value.trim();
    const address = document.getElementById('p-address').value.trim();
    const selectedParts = this.selectedPatientBodyParts || [];
    const billing = document.querySelector('input[name="p-billing"]:checked')?.value || 'cash';

    // 1. Name Validation (must be at least 2 words and not contain numbers)
    const nameWords = name.split(/\s+/).filter(w => w.length > 0);
    if (nameWords.length < 2 || name.length < 5) {
      if (saveBtn) { saveBtn.disabled = false; saveBtn.innerHTML = 'حفظ المريض'; }
      await this.app.showAlert('يرجى إدخال اسم المريض ثنائياً على الأقل (الاسم واسم العائلة).', 'اسم المريض غير مكتمل', 'warning');
      document.getElementById('p-name')?.focus();
      return;
    }
    if (/[0-9]/.test(name)) {
      if (saveBtn) { saveBtn.disabled = false; saveBtn.innerHTML = 'حفظ المريض'; }
      await this.app.showAlert('اسم المريض يجب ألا يحتوي على أرقام.', 'خطأ في الاسم', 'warning');
      document.getElementById('p-name')?.focus();
      return;
    }

    // 2. Age Validation (must be between 1 and 120)
    if (isNaN(age) || age < 1 || age > 120) {
      if (saveBtn) { saveBtn.disabled = false; saveBtn.innerHTML = 'حفظ المريض'; }
      await this.app.showAlert('يرجى إدخال سن صحيح للمريض (بين ١ و ١٢٠ سنة).', 'خطأ في السن', 'warning');
      document.getElementById('p-age')?.focus();
      return;
    }

    // 2.أ. Gender Validation
    if (gender !== 'male' && gender !== 'female') {
      if (saveBtn) { saveBtn.disabled = false; saveBtn.innerHTML = 'حفظ المريض'; }
      await this.app.showAlert('يرجى اختيار نوع المريض (ذكر / أنثى).', 'بيانات ناقصة', 'warning');
      document.getElementById('p-gender')?.focus();
      return;
    }

    // 3. Strict Egyptian Mobile Phone Validation (010, 011, 012, 015 - exactly 11 digits)
    let cleanPhone = phone.replace(/[\s\-().]/g, '');
    if (cleanPhone.startsWith('+20')) cleanPhone = '0' + cleanPhone.slice(3);
    else if (cleanPhone.startsWith('20') && cleanPhone.length === 12) cleanPhone = '0' + cleanPhone.slice(2);

    const egyptianMobileRegex = /^01[0125][0-9]{8}$/;
    if (!egyptianMobileRegex.test(cleanPhone)) {
      if (saveBtn) { saveBtn.disabled = false; saveBtn.innerHTML = 'حفظ المريض'; }
      const phoneInput = document.getElementById('p-phone');
      phoneInput?.classList.add('input-error');

      let whatIsWrong = '';
      if (!cleanPhone.startsWith('01')) {
        whatIsWrong = `الرقم المدخل (${toArabicDigits(cleanPhone)}) لا يبدأ بـ ٠١.`;
      } else if (cleanPhone.length !== 11) {
        whatIsWrong = `عدد أرقام الهاتف الحالي (${toArabicDigits(cleanPhone.length)} أرقام) والمطلوب ١١ رقماً.`;
      } else {
        whatIsWrong = `كود الشبكة (${toArabicDigits(cleanPhone.slice(0, 3))}) غير معتمد في شبكات مصر.`;
      }

      const alertMsg = `⚠️ خطأ في رقم الموبايل:\n${whatIsWrong}\n\n✅ كيف تملأ الحقل بشكل صحيح؟\nيجب كتابة 11 رقماً بالضبط، يبدأ بأحد أكواد شبكات المحمول:\n• 010 (فودافون)\n• 011 (إتصالات)\n• 012 (أورنج)\n• 015 (وي)\n\nمثال صحيح: 01012345678`;

      await this.app.showAlert(alertMsg, 'رقم الموبايل غير صحيح', 'warning');
      phoneInput?.focus();
      return;
    }
    const normalizedPhone = cleanPhone;

    // Duplicate Phone Check for new patients
    if (!id) {
      const existingPatient = this.patients.find(p => p.phone === normalizedPhone);
      if (existingPatient) {
        const confirmDup = await this.app.showConfirm(
          `رقم الهاتف (${normalizedPhone}) مسجل بالفعل للمريض (${existingPatient.name}). هل ترغب في الاستمرار وتسجيل ملف جديد بنفس الرقم؟`,
          'تنبيه رقم مكرر'
        );
        if (!confirmDup) {
          if (saveBtn) { saveBtn.disabled = false; saveBtn.innerHTML = 'حفظ المريض'; }
          return;
        }
      }
    }



    // 5. Insurance Company Validation
    let insuranceCompany = '';
    let contractType = '';
    if (billing === 'insurance') {
      insuranceCompany = document.getElementById('p-insurance-company').value.trim();
      if (!insuranceCompany || insuranceCompany.length < 2) {
        if (saveBtn) { saveBtn.disabled = false; saveBtn.innerHTML = 'حفظ المريض'; }
        await this.app.showAlert('يرجى كتابة أو اختيار اسم شركة التأمين أو جهة التعاقد.', 'جهة التأمين مطلوبة', 'warning');
        document.getElementById('p-insurance-company')?.focus();
        return;
      }
      contractType = document.querySelector('input[name="p-contract-type"]:checked')?.value || document.querySelector('input[name="p-contract"]:checked')?.value || 'direct';
    }

    let approvedSessions = 12;
    let approvedBodyParts = 1;
    if (billing === 'insurance') {
      approvedSessions = parseInt(document.getElementById('p-approved-sessions')?.value) || 12;
      approvedBodyParts = parseInt(document.getElementById('p-approved-body-parts')?.value) || 1;
    }

    const programType = document.querySelector('input[name="p-program-type"]:checked')?.value || 'regular';
    const isRegularProgram = programType === 'regular';

    if (isRegularProgram && selectedParts.length === 0) {
      if (saveBtn) { saveBtn.disabled = false; saveBtn.innerHTML = 'حفظ المريض'; }
      await this.app.showAlert('يرجى تحديد المنطقة أو العضو المعالج لبرنامج التأهيل / عظام.', 'بيانات مطلوبة', 'warning');
      document.getElementById('btn-open-patient-body-parts')?.focus();
      return;
    }

    const existingP = id ? this.patients.find(p => p.id === id) : null;
    const doctor = existingP?.doctor ? formatDoctorName(existingP.doctor) : '';
    const doctorUid = existingP?.doctorUid || '';
    const partsText = selectedParts.join('، ');

    const patientData = {
      id: id || null,
      name,
      age,
      gender,
      phone: normalizedPhone,
      address,
      doctor,
      doctorUid,
      bodyParts: selectedParts,
      affectedArea: partsText || existingP?.affectedArea || '',
      diagnosis: partsText || existingP?.diagnosis || '',
      programType,
      programId: programType,
      billing,
      insuranceCompany,
      contractType,
      approvedSessions,
      approvedBodyParts
    };

    if (existingP?.examiningDoctor) {
      patientData.examiningDoctor = formatDoctorName(existingP.examiningDoctor);
      patientData.examiningDoctorUid = existingP.examiningDoctorUid || '';
    }
    if (existingP?.lastTreatingDoctor) {
      patientData.lastTreatingDoctor = formatDoctorName(existingP.lastTreatingDoctor);
      patientData.lastTreatingDoctorUid = existingP.lastTreatingDoctorUid || '';
    }

    if (!id && billing === 'insurance') {
      patientData.currentApprovalStartDate = getLocalDateStr();
    } else if (id && billing === 'insurance') {
      patientData.currentApprovalStartDate = existingP?.currentApprovalStartDate || '';
    }

    try {
      const isNew = !id;
      const actionResult = await db.savePatient(patientData, currentUser);
      const patientQueuedOffline = Boolean(actionResult && actionResult._queuedOffline);
      const savedId = (actionResult && actionResult.id) ? actionResult.id : (patientData.id || id);
      const auditDesc = id 
        ? `تعديل ملف المريض: ${name}`
        : `تسجيل مريض جديد: ${name} (نظام: ${billing})`;
        
      try { await withOfflineStallGuard(db.logAudit(id ? 'تعديل مريض' : 'إضافة مريض', auditDesc, currentUser), 800); } catch (_) {}

      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.innerHTML = 'حفظ المريض';
      }

      this.app.closeModal('modal-patient');
      this.renderAllInsuranceChips();

      patientData.id = savedId;
      if (!patientData.createdAt) {
        patientData.createdAt = new Date().toISOString();
      }
      patientData.lastUpdatedAt = new Date().toISOString();

      const existingIdx = this.patients.findIndex(p => p.id === savedId);
      if (existingIdx !== -1) {
        this.patients[existingIdx] = { ...this.patients[existingIdx], ...patientData };
      } else {
        this.patients.unshift({ ...patientData });
      }

      if (this.app?.currentView === 'patients') {
        const mobileContainer = document.getElementById('patients-mobile-cards');
        const existingCard = mobileContainer?.querySelector(`.patient-card[data-patient-id="${savedId}"]`);
        if (existingCard) {
          const newCardEl = this.createPatientCardElement({ ...patientData });
          if (newCardEl) existingCard.replaceWith(newCardEl);
        } else if (isNew && mobileContainer && !mobileContainer.querySelector('.empty-state-box')) {
          const newCardEl = this.createPatientCardElement({ ...patientData });
          if (newCardEl) {
            newCardEl.classList.add('patient-row-newly-added');
            mobileContainer.insertAdjacentElement('afterbegin', newCardEl);
            this.updatePaginationBar(mobileContainer);
          }
        } else {
          this.renderPatients();
        }
      }
      this.updateTotalCountBadge();
      this.renderFilterPickerCounts();

      if (isNew && savedId) {
        this.pendingPromptPatientId = savedId;
        this.newlyAddedPatientId = savedId;
        const promptName = document.getElementById('action-prompt-patient-name');
        if (promptName) promptName.textContent = name;
        if (patientQueuedOffline) this.app.showToast('تم الحفظ محليا — سيُرسل تلقائيا عند عودة الإنترنت');
        this.app.openModal('modal-patient-action-prompt');
      } else {
        this.app.showToast(patientQueuedOffline ? 'تم الحفظ محليا — سيُرسل تلقائيا عند عودة الإنترنت' : 'تم تعديل بيانات المريض بنجاح');
      }
    } catch (err) {
      console.error('handleSavePatient error:', err);
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.innerHTML = 'حفظ المريض';
      }
      await this.app.showAlert('تعذر حفظ بيانات المريض: ' + err.message, 'خطأ في الحفظ', 'danger');
    }
  }

  async confirmDelete(patientId) {
    const p = this.patients.find(item => item.id === patientId);
    if (!p) return;

    const confirmed = await this.app.showConfirm(`هل أنت متأكد من حذف ملف المريض: ${p.name}؟ هذا الإجراء لا يمكن التراجع عنه.`, 'تأكيد حذف المريض');
    if (confirmed) {
      const currentUser = auth.getCurrentUser();
      const delRes = await db.deletePatient(patientId);
      await withOfflineStallGuard(db.logAudit('حذف مريض', `قام بحذف ملف المريض: ${p.name}`, currentUser), 800).catch(() => {});
      this.app.showToast(delRes && delRes._queuedOffline ? 'تم الحذف محليا — سيُرسل تلقائيا عند عودة الإنترنت' : 'تم حذف ملف المريض');
      this.renderAllInsuranceChips();
      this.patients = this.patients.filter(item => item.id !== patientId);
      const card = document.querySelector(`.patient-card[data-patient-id="${patientId}"]`);
      if (card) card.remove();
      this.updateTotalCountBadge();
      this.renderFilterPickerCounts();
      if (document.querySelectorAll('.patient-card').length === 0) {
        this.renderPatients();
      }
    }
  }

  openRenewApprovalModal(patientId) {
    const patient = this.patients.find(p => p.id === patientId);
    if (!patient) return;

    this.openedFromDocs = true;
    this.activeDocsPatientId = patientId;
    this.app.closeModal('modal-patient-docs', { skipHistory: true });

    document.getElementById('renew-patient-id').value = patient.id;
    document.getElementById('renew-patient-name').textContent = patient.name;
    const cTypeLabel = patient.contractType === 'indirect' ? 'تعاقد غير مباشر' : 'تعاقد مباشر';
    document.getElementById('renew-company-name').textContent = `${patient.insuranceCompany || 'شركة التأمين'} (${cTypeLabel})`;
    document.getElementById('renew-sessions-count').value = patient.approvedSessions || 12;
    const renewPartsSelect = document.getElementById('renew-approved-body-parts');
    if (renewPartsSelect) renewPartsSelect.value = String(patient.approvedBodyParts || 1);
    this.app.updateCustomSelectDisplay('renew-approved-body-parts');
    this.updateApprovalUnitsSummary('renew');
    document.getElementById('renew-approval-date').value = toArabicDate(getLocalDateStr());
    document.getElementById('renew-approval-no').value = patient.insuranceApprovalNo || '';

    // Safeguards: Reset confirmation checkbox and disable submit button
    const renewCheckbox = document.getElementById('renew-confirm-checkbox');
    const submitBtn = document.getElementById('btn-confirm-renew-approval');
    if (renewCheckbox) renewCheckbox.checked = false;
    if (submitBtn) submitBtn.disabled = true;

    // Current cycle status & rollback banner
    const statusTextEl = document.getElementById('renew-current-cycle-status-text');
    if (statusTextEl) {
      statusTextEl.textContent = 'جاري احتساب حالة الدورة الحالية...';
    }

    const hasExplicitRenewal = Boolean(
      (Array.isArray(patient.approvalCycles) && patient.approvalCycles.length > 1) ||
      patient.lastRenewalDate
    );
    const rollbackContainer = document.getElementById('renew-rollback-container');
    if (rollbackContainer) {
      rollbackContainer.style.display = hasExplicitRenewal ? 'flex' : 'none';
      const rollbackBtn = document.getElementById('btn-renew-rollback-link');
      if (rollbackBtn) {
        rollbackBtn.onclick = () => {
          this.promptRollbackLastApprovalCycle(patient.id);
        };
      }
    }

    db.getSessionsForPatient(patient.id, false, patient.name).then(allSessions => {
      const therapySessions = (allSessions || []).filter(
        s => (s.entryType === 'session' || !s.entryType) && s.status !== 'cancelled'
      );
      const approvedTotal = parseInt(patient.approvedSessions, 10) || 12;
      const seqMap = sequencePatientSessionsChronologically(therapySessions, approvedTotal, {
        currentApprovalStartDate: patient.currentApprovalStartDate,
        approvalCycles: patient.approvalCycles
      });

      const currentCycleNum = (patient.approvalCycles && patient.approvalCycles.length > 0)
        ? patient.approvalCycles.length
        : 1;

      const currentCycleSessions = therapySessions.filter(s => {
        const seq = seqMap.get(s.id);
        return (seq?.cycleNumber || s.cycleNumber || 1) === currentCycleNum;
      });

      const completedInCycle = currentCycleSessions.length;
      const remainingInCycle = Math.max(0, approvedTotal - completedInCycle);

      if (statusTextEl) {
        statusTextEl.innerHTML = `الدورة الحالية: <b>دورة ${toArabicDigits(currentCycleNum)}</b> • المسجل: <b>${toArabicDigits(completedInCycle)} جلسة</b> من أصل ${toArabicDigits(approvedTotal)} • المتبقي: <b style="color: ${remainingInCycle > 0 ? '#ea580c' : '#16a34a'};">${toArabicDigits(remainingInCycle)} جلسة</b>`;
      }
    }).catch(() => {
      if (statusTextEl) {
        statusTextEl.textContent = 'الدورة الحالية: دورة ' + toArabicDigits(patient.approvalCycles?.length || 1);
      }
    });

    this.app.openModal('modal-renew-approval', { noSlide: true, alreadyInHistory: true });
  }

  async handleConfirmRenewApproval(e) {
    e.preventDefault();
    const pid = document.getElementById('renew-patient-id')?.value;
    const newSessions = parseInt(document.getElementById('renew-sessions-count')?.value) || 12;
    const newParts = parseInt(document.getElementById('renew-approved-body-parts')?.value) || 1;
    const renewDate = toISODate(document.getElementById('renew-approval-date')?.value) || getLocalDateStr();
    const newApprovalNo = document.getElementById('renew-approval-no')?.value?.trim() || '';

    const patient = this.patients.find(p => p.id === pid);
    if (!patient) return;

    // Safeguard 1: Mandatory confirmation checkbox
    const confirmCheckbox = document.getElementById('renew-confirm-checkbox');
    if (confirmCheckbox && !confirmCheckbox.checked) {
      this.app.showAlert('يرجى تحديد مربع تأكيد إحضار المريض لجواب موافقة جديد قبل بدء الدورة.', 'تنبيه', 'warning');
      return;
    }

    // Safeguard 2: Explicit confirmation modal prompt
    const confirmed = await this.app.showConfirm(
      `هل أنت متأكد من بدء دورة جديدة للمريض (${patient.name})؟\n\nسيتم إنهاء الدورة السابقة واحتساب الجلسات القادمة من الجلسة رقم ١ لهذا الجواب الجديد.`,
      'تأكيد بدء دورة جديدة',
      'نعم، ابدأ الدورة الجديدة',
      'إلغاء',
      'btn btn-primary',
      'info'
    );
    if (!confirmed) return;

    try {
      const currentUser = auth.getCurrentUser();

      // Maintain approval cycles history in database for audit & precision
      const existingCycles = Array.isArray(patient.approvalCycles) ? [...patient.approvalCycles] : [];
      if (existingCycles.length === 0) {
        const initialStart = patient.currentApprovalStartDate || patient.createdAt?.substring(0, 10) || renewDate;
        existingCycles.push({
          cycleNumber: 1,
          startDate: initialStart,
          approvedSessions: patient.approvedSessions || 12,
          approvedBodyParts: patient.approvedBodyParts || 1,
          approvalNo: patient.insuranceApprovalNo || ''
        });
      }

      // Check highest cycle reached naturally by actual therapy sessions
      let highestSessionCycle = 1;
      try {
        const allSessions = (await db.getSessionsForPatient(patient.id, false, patient.name)).filter(
          s => (s.entryType === 'session' || !s.entryType) && s.status !== 'cancelled'
        );
        const seqMap = sequencePatientSessionsChronologically(allSessions, patient.approvedSessions || 12, {
          currentApprovalStartDate: patient.currentApprovalStartDate,
          approvalCycles: existingCycles
        });
        highestSessionCycle = allSessions.length > 0 ? Math.max(...allSessions.map(s => (seqMap.get(s.id)?.cycleNumber || s.cycleNumber || 1))) : 1;
      } catch (_) {}

      while (existingCycles.length < highestSessionCycle) {
        const cNum = existingCycles.length + 1;
        existingCycles.push({
          cycleNumber: cNum,
          startDate: patient.currentApprovalStartDate || renewDate,
          approvedSessions: patient.approvedSessions || 12,
          approvedBodyParts: patient.approvedBodyParts || 1,
          approvalNo: patient.insuranceApprovalNo || ''
        });
      }

      const nextCycleNumber = existingCycles.length + 1;
      const newCycleEntry = {
        cycleNumber: nextCycleNumber,
        startDate: renewDate,
        approvedSessions: newSessions,
        approvedBodyParts: newParts,
        approvalNo: newApprovalNo,
        renewedAt: new Date().toISOString(),
        renewedBy: currentUser?.name || 'الاستقبال'
      };
      existingCycles.push(newCycleEntry);

      const updates = {
        approvedSessions: newSessions,
        approvedBodyParts: newParts,
        currentApprovalStartDate: renewDate,
        lastRenewalDate: renewDate,
        lastRenewedBy: currentUser?.name || 'الاستقبال',
        approvalCycles: existingCycles
      };
      if (newApprovalNo) {
        updates.insuranceApprovalNo = newApprovalNo;
      }

      await db.savePatient({ ...patient, ...updates }, currentUser);

      // Re-sequence existing sessions in Firestore to align with new cycle start date
      try {
        const allSessions = (await db.getSessionsForPatient(patient.id, false, patient.name)).filter(
          s => (s.entryType === 'session' || !s.entryType) && s.status !== 'cancelled'
        );
        if (allSessions.length > 0) {
          const seqMap = sequencePatientSessionsChronologically(allSessions, newSessions, {
            currentApprovalStartDate: renewDate,
            approvalCycles: existingCycles
          });
          const sessionsToUpdate = [];
          allSessions.forEach(s => {
            const seq = seqMap.get(s.id);
            if (seq && (s.sessionNumber !== seq.sessionNumber || s.cycleNumber !== seq.cycleNumber)) {
              sessionsToUpdate.push({
                ...s,
                sessionNumber: seq.sessionNumber,
                cycleNumber: seq.cycleNumber,
                approvedSessionsTotal: newSessions
              });
            }
          });
          if (sessionsToUpdate.length > 0) {
            await db.saveBatchSessions(sessionsToUpdate, currentUser);
          }
        }
      } catch (seqErr) {
        console.warn('Session re-sequencing notice on renewal:', seqErr);
      }

      try {
        await db.logAudit(
          'تجديد موافقة تأمين',
          `تجديد موافقة التأمين للمريض ${patient.name} (دورة جديدة ${newSessions} جلسة - بداية من ${renewDate})`,
          currentUser
        );
      } catch (_) {}

      this.app.closeModal('modal-renew-approval');
      this.app.showToast(`تم تجديد جواب الموافقة للمريض (${patient.name}) وبدء دورة جديدة (${newSessions} جلسة من ${renewDate}) بنجاح.`);
      const pIdx = this.patients.findIndex(p => p.id === pid);
      if (pIdx !== -1) {
        this.patients[pIdx] = {
          ...this.patients[pIdx],
          approvedSessions: newSessions,
          currentApprovalStartDate: renewDate
        };
      }
      this.updateTotalCountBadge();
      this.renderFilterPickerCounts();
      if (this.app?.sessionsManager?.loadTodaySessions) {
        await this.app.sessionsManager.loadTodaySessions();
      }
      if (this.activePatientSheetId === pid) {
        await this.openPatientSheet(pid);
      }
    } catch (err) {
      this.app.showAlert('تعذر تجديد الموافقة: ' + err.message, 'خطأ', 'danger');
    }
  }

  async promptRollbackLastApprovalCycle(patientId) {
    const patient = this.patients.find(p => p.id === patientId);
    if (!patient) return;

    const existingCycles = Array.isArray(patient.approvalCycles) ? [...patient.approvalCycles] : [];
    const currentCycleNum = existingCycles.length > 0 ? (existingCycles[existingCycles.length - 1].cycleNumber || existingCycles.length) : 2;
    const targetCycleNum = Math.max(1, currentCycleNum - 1);

    const confirmed = await this.app.showConfirm(
      `هل أنت متأكد من التراجع عن تجديد الموافقة وإلغاء الدورة الحالية (دورة رقم ${toArabicDigits(currentCycleNum)}) للمريض (${patient.name})؟\n\nسيتم العودة للدورة السابقة (دورة رقم ${toArabicDigits(targetCycleNum)}) وإعادة ترقيم وتسلسل الجلسات تلقائياً دون أي فقدان للبيانات.`,
      'تأكيد التراجع عن تجديد الموافقة',
      'نعم، تراجع عن الدورة',
      'إلغاء',
      'btn btn-danger',
      'warning'
    );

    if (confirmed) {
      await this.rollbackLastApprovalCycle(patientId);
    }
  }

  async rollbackLastApprovalCycle(patientId) {
    const patient = this.patients.find(p => p.id === patientId);
    if (!patient) return;

    try {
      const currentUser = (typeof auth !== 'undefined' && auth.getCurrentUser) ? auth.getCurrentUser() : null;

      // 1. Resolve approval cycles
      let existingCycles = Array.isArray(patient.approvalCycles) ? [...patient.approvalCycles] : [];
      if (existingCycles.length === 0 && patient.lastRenewalDate) {
        existingCycles = [
          {
            cycleNumber: 1,
            startDate: patient.createdAt?.substring(0, 10) || '1970-01-01',
            approvedSessions: patient.approvedSessions || 12,
            approvedBodyParts: patient.approvedBodyParts || 1,
            approvalNo: patient.insuranceApprovalNo || ''
          },
          {
            cycleNumber: 2,
            startDate: patient.currentApprovalStartDate || patient.lastRenewalDate,
            approvedSessions: patient.approvedSessions || 12,
            approvedBodyParts: patient.approvedBodyParts || 1,
            approvalNo: patient.insuranceApprovalNo || ''
          }
        ];
      }

      if (existingCycles.length <= 1) {
        this.app.showAlert('لا توجد دورة سابقة للتراجع إليها لهذا المريض.', 'تنبيه', 'warning');
        return;
      }

      const removedCycle = existingCycles.pop();
      const prevCycle = existingCycles[existingCycles.length - 1];

      const restoredApprovedSessions = prevCycle?.approvedSessions || 12;
      const restoredBodyParts = prevCycle?.approvedBodyParts || 1;
      const restoredStartDate = prevCycle?.startDate || patient.createdAt?.substring(0, 10) || getLocalDateStr();
      const restoredApprovalNo = prevCycle?.approvalNo || '';

      const updates = {
        approvedSessions: restoredApprovedSessions,
        approvedBodyParts: restoredBodyParts,
        currentApprovalStartDate: restoredStartDate,
        insuranceApprovalNo: restoredApprovalNo,
        approvalCycles: existingCycles.length > 1 ? existingCycles : []
      };

      if (existingCycles.length <= 1) {
        updates.lastRenewalDate = '';
        updates.lastRenewedBy = '';
      } else {
        updates.lastRenewalDate = prevCycle.startDate;
        updates.lastRenewedBy = prevCycle.renewedBy || '';
      }

      // 2. Fetch all therapy sessions for this patient (forcing fresh fetch)
      const allSessions = (await db.getSessionsForPatient(patient.id, true, patient.name)).filter(
        s => (s.entryType === 'session' || !s.entryType) && s.status !== 'cancelled'
      );

      // 3. Chronological re-sequencing
      const sessionsToUpdate = [];
      if (allSessions.length > 0) {
        const seqMap = sequencePatientSessionsChronologically(allSessions, restoredApprovedSessions, {
          currentApprovalStartDate: restoredStartDate,
          approvalCycles: existingCycles.length > 1 ? existingCycles : null
        });

        allSessions.forEach(s => {
          const seq = seqMap.get(s.id);
          if (seq && (s.sessionNumber !== seq.sessionNumber || s.cycleNumber !== seq.cycleNumber)) {
            sessionsToUpdate.push({
              ...s,
              sessionNumber: seq.sessionNumber,
              cycleNumber: seq.cycleNumber,
              approvedSessionsTotal: restoredApprovedSessions
            });
          }
        });
      }

      // 4. Save batch updated sessions first
      if (sessionsToUpdate.length > 0) {
        await db.saveBatchSessions(sessionsToUpdate, currentUser);
      }

      // 5. Update patient in Firestore
      const updatedPatient = { ...patient, ...updates };
      if (!updates.lastRenewalDate) delete updatedPatient.lastRenewalDate;
      if (!updates.lastRenewedBy) delete updatedPatient.lastRenewedBy;

      await db.savePatient(updatedPatient, currentUser);

      // 6. Log audit entry
      try {
        await db.logAudit(
          'تراجع عن تجديد موافقة تأمين',
          `تم التراجع عن الدورة (${removedCycle.cycleNumber || 2}) واستعادة الدورة السابقة للمريض ${patient.name} وإعادة ترقيم (${sessionsToUpdate.length}) جلسة.`,
          currentUser
        );
      } catch (_) {}

      // 7. Update in-memory patient object
      const pIdx = this.patients.findIndex(p => p.id === patientId);
      if (pIdx !== -1) {
        this.patients[pIdx] = updatedPatient;
      }

      this.app.closeModal('modal-patient-docs');
      this.app.closeModal('modal-renew-approval');

      this.app.showToast(`تم التراجع عن الدورة بنجاح للمريض (${patient.name}) واستعادة الدورة السابقة.`);

      this.updateTotalCountBadge();
      this.renderFilterPickerCounts();

      if (this.app?.sessionsManager?.loadTodaySessions) {
        await this.app.sessionsManager.loadTodaySessions();
      }
      if (this.activePatientSheetId === patientId) {
        await this.openPatientSheet(patientId);
      }
    } catch (err) {
      console.error('Error rolling back approval cycle:', err);
      this.app.showAlert('تعذر التراجع عن الدورة: ' + err.message, 'خطأ', 'danger');
    }
  }

  // ================= Clinical Patient Sheet =================
  // ================= Top & Bottom Horizontal Scroll Synchronization =================
  setViewMode(mode) {
    this.viewMode = mode;
    try { localStorage.setItem('ascpt_patients_view_mode', mode); } catch (_) {}
    this.applyViewModeUI();
  }

  applyViewModeUI() {
    this.viewMode = 'cards';
    const cardsContainer = document.getElementById('patients-mobile-cards');
    if (cardsContainer) {
      cardsContainer.classList.remove('d-none');
      cardsContainer.style.display = 'grid';
    }
  }

  setupScrollSync() {
    // Legacy desktop scroll-sync retired with table elimination
  }

  // ================= Clinical Patient Sheet (Delegated to js/patient-sheet.js) =================
  get currentSheetPatient() { return this.sheetManager?.currentSheetPatient || null; }
  set currentSheetPatient(val) { if (this.sheetManager) this.sheetManager.currentSheetPatient = val; }
  get currentPatientSessions() { return this.sheetManager?.currentPatientSessions || []; }
  set currentPatientSessions(val) { if (this.sheetManager) this.sheetManager.currentPatientSessions = val; }
  get chipsEditMode() { return this.sheetManager?.chipsEditMode || { modality: false, procedure: false, exercise: false }; }
  set chipsEditMode(val) { if (this.sheetManager) this.sheetManager.chipsEditMode = val; }
  get currentSheetModalities() { return this.sheetManager?.currentSheetModalities || []; }
  set currentSheetModalities(val) { if (this.sheetManager) this.sheetManager.currentSheetModalities = val; }
  get currentSheetProcedures() { return this.sheetManager?.currentSheetProcedures || []; }
  set currentSheetProcedures(val) { if (this.sheetManager) this.sheetManager.currentSheetProcedures = val; }
  get currentSheetExercises() { return this.sheetManager?.currentSheetExercises || []; }
  set currentSheetExercises(val) { if (this.sheetManager) this.sheetManager.currentSheetExercises = val; }
  get activeSessionsModalPatient() { return this.sheetManager?.activeSessionsModalPatient || null; }
  set activeSessionsModalPatient(val) { if (this.sheetManager) this.sheetManager.activeSessionsModalPatient = val; }
  get activeSessionsModalSessions() { return this.sheetManager?.activeSessionsModalSessions || []; }
  set activeSessionsModalSessions(val) { if (this.sheetManager) this.sheetManager.activeSessionsModalSessions = val; }

  togglePatientSheetCard(forceExpand) {
    return this.sheetManager.togglePatientSheetCard(forceExpand);
  }
  openPatientClinicalSheet(patientId, fallbackName = null) {
    return this.sheetManager.openPatientClinicalSheet(patientId, fallbackName);
  }
  resolvePatientActiveDoctor(patient, sessions = []) {
    return this.sheetManager.resolvePatientActiveDoctor(patient, sessions);
  }
  updatePatientSheetSessionState() {
    return this.sheetManager.updatePatientSheetSessionState();
  }
  openPatientSheet(patientId, fallbackName = null) {
    return this.sheetManager.openPatientSheet(patientId, fallbackName);
  }
  setupSheetTextareas() {
    return this.sheetManager.setupSheetTextareas();
  }
  handleSaveSheet(e) {
    return this.sheetManager.handleSaveSheet(e);
  }
  checkAndMigrateLegacyInsuranceNames() {
    return this.sheetManager.checkAndMigrateLegacyInsuranceNames();
  }
  toggleChipsEditMode(category) {
    return this.sheetManager.toggleChipsEditMode(category);
  }
  updateSheetPickerPreview(category, selectedList = []) {
    return this.sheetManager.updateSheetPickerPreview(category, selectedList);
  }
  removeSheetTag(category, item) {
    return this.sheetManager.removeSheetTag(category, item);
  }
  renderAllClinicalChips(sheet = {}) {
    return this.sheetManager.renderAllClinicalChips(sheet);
  }
  renderCategoryChips(category, containerId, selectedList = []) {
    return this.sheetManager.renderCategoryChips(category, containerId, selectedList);
  }
  deleteOptionDirect(category, optionName) {
    return this.sheetManager.deleteOptionDirect(category, optionName);
  }
  openAddOptionModal(category) {
    return this.sheetManager.openAddOptionModal(category);
  }
  handleSaveNewOption(e) {
    return this.sheetManager.handleSaveNewOption(e);
  }
  renderPatientSessionsHistoryModal(targetPatient = null, targetSessions = null) {
    return this.sheetManager.renderPatientSessionsHistoryModal(targetPatient, targetSessions);
  }
  openPatientSessionsModal(patientId = null) {
    return this.sheetManager.openPatientSessionsModal(patientId);
  }
  printCurrentSheet() {
    return this.sheetManager.printCurrentSheet();
  }

  // ================= Patient Documents & Printing Hub (Delegated to js/patient-documents.js) =================
  get batchHvDates() { return this.documentsManager?.batchHvDates || []; }
  set batchHvDates(val) { if (this.documentsManager) this.documentsManager.batchHvDates = val; }
  get batchHvSelectedPattern() { return this.documentsManager?.batchHvSelectedPattern || 'sat_mon_wed'; }
  set batchHvSelectedPattern(val) { if (this.documentsManager) this.documentsManager.batchHvSelectedPattern = val; }
  get activeBatchPatient() { return this.documentsManager?.activeBatchPatient || null; }
  set activeBatchPatient(val) { if (this.documentsManager) this.documentsManager.activeBatchPatient = val; }
  get batchSessionType() { return this.documentsManager?.batchSessionType || 'clinic_batch'; }
  set batchSessionType(val) { if (this.documentsManager) this.documentsManager.batchSessionType = val; }
  get openedFromDocs() { return this.documentsManager?.openedFromDocs || false; }
  set openedFromDocs(val) { if (this.documentsManager) this.documentsManager.openedFromDocs = val; }
  get activeDocsPatientId() { return this.documentsManager?.activeDocsPatientId || null; }
  set activeDocsPatientId(val) { if (this.documentsManager) this.documentsManager.activeDocsPatientId = val; }
  get activeReceiptPatient() { return this.documentsManager?.activeReceiptPatient || null; }
  set activeReceiptPatient(val) { if (this.documentsManager) this.documentsManager.activeReceiptPatient = val; }
  get activeStatementPatient() { return this.documentsManager?.activeStatementPatient || null; }
  set activeStatementPatient(val) { if (this.documentsManager) this.documentsManager.activeStatementPatient = val; }

  openInsuranceLetterModalForPatient(patientId, noSlide = false, fromDocs = false) {
    return this.documentsManager.openInsuranceLetterModalForPatient(patientId, noSlide, fromDocs);
  }
  openInsuranceLetterModal(noSlide = false, fromDocs = false) {
    return this.documentsManager.openInsuranceLetterModal(noSlide, fromDocs);
  }
  submitInsuranceLetter() {
    return this.documentsManager.submitInsuranceLetter();
  }
  openPatientDocsModal(patientId, options = {}) {
    return this.documentsManager.openPatientDocsModal(patientId, options);
  }
  openInsuranceLetterFromRow(patientId) {
    return this.documentsManager.openInsuranceLetterFromRow(patientId);
  }
  openCashReceiptModal(patientId) {
    return this.documentsManager.openCashReceiptModal(patientId);
  }
  printCashReceipt() {
    return this.documentsManager.printCashReceipt();
  }
  openMedicalStatementModal(patientId) {
    return this.documentsManager.openMedicalStatementModal(patientId);
  }
  printMedicalStatement() {
    return this.documentsManager.printMedicalStatement();
  }

  // ================= 12. Medical Imaging, Polish Studio & Lightbox (Delegated to js/patient-images.js) =================
  get currentPatientImages() { return this.imagingManager?.currentPatientImages || []; }
  set currentPatientImages(val) { if (this.imagingManager) this.imagingManager.currentPatientImages = val; }
  get polishQueue() { return this.imagingManager?.polishQueue || []; }
  set polishQueue(val) { if (this.imagingManager) this.imagingManager.polishQueue = val; }
  get currentPolishIndex() { return this.imagingManager?.currentPolishIndex || 0; }
  set currentPolishIndex(val) { if (this.imagingManager) this.imagingManager.currentPolishIndex = val; }
  get polishRotation() { return this.imagingManager?.polishRotation || 0; }
  set polishRotation(val) { if (this.imagingManager) this.imagingManager.polishRotation = val; }
  get polishBrightness() { return this.imagingManager?.polishBrightness || 100; }
  set polishBrightness(val) { if (this.imagingManager) this.imagingManager.polishBrightness = val; }
  get polishContrast() { return this.imagingManager?.polishContrast || 100; }
  set polishContrast(val) { if (this.imagingManager) this.imagingManager.polishContrast = val; }
  get polishPreset() { return this.imagingManager?.polishPreset || 'normal'; }
  set polishPreset(val) { if (this.imagingManager) this.imagingManager.polishPreset = val; }
  get rawOriginalImageObj() { return this.imagingManager?.rawOriginalImageObj || null; }
  set rawOriginalImageObj(val) { if (this.imagingManager) this.imagingManager.rawOriginalImageObj = val; }
  get currentPolishImageObj() { return this.imagingManager?.currentPolishImageObj || null; }
  set currentPolishImageObj(val) { if (this.imagingManager) this.imagingManager.currentPolishImageObj = val; }
  get isCropMode() { return this.imagingManager?.isCropMode || false; }
  set isCropMode(val) { if (this.imagingManager) this.imagingManager.isCropMode = val; }
  get cropBox() { return this.imagingManager?.cropBox || null; }
  set cropBox(val) { if (this.imagingManager) this.imagingManager.cropBox = val; }
  get lightboxIndex() { return this.imagingManager?.lightboxIndex || 0; }
  set lightboxIndex(val) { if (this.imagingManager) this.imagingManager.lightboxIndex = val; }
  get lightboxZoom() { return this.imagingManager?.lightboxZoom || 1; }
  set lightboxZoom(val) { if (this.imagingManager) this.imagingManager.lightboxZoom = val; }
  get lightboxRotation() { return this.imagingManager?.lightboxRotation || 0; }
  set lightboxRotation(val) { if (this.imagingManager) this.imagingManager.lightboxRotation = val; }
  get targetImageIdForCategory() { return this.imagingManager?.targetImageIdForCategory || null; }
  set targetImageIdForCategory(val) { if (this.imagingManager) this.imagingManager.targetImageIdForCategory = val; }

  loadAndRenderPatientImages(patientId) { return this.imagingManager.loadAndRenderPatientImages(patientId); }
  handleDeletePatientImage(imageId) { return this.imagingManager.handleDeletePatientImage(imageId); }
  handleImagingFilesSelected(e) { return this.imagingManager.handleImagingFilesSelected(e); }
  loadPolishQueueItem() { return this.imagingManager.loadPolishQueueItem(); }
  renderPolishCanvas() { return this.imagingManager.renderPolishCanvas(); }
  setPolishCategory(cat) { return this.imagingManager.setPolishCategory(cat); }
  detectCategoryFromText(text) { return this.imagingManager.detectCategoryFromText(text); }
  openChangeCategoryModal(imageId, currentCat) { return this.imagingManager.openChangeCategoryModal(imageId, currentCat); }
  handleChangeCategory(newCat) { return this.imagingManager.handleChangeCategory(newCat); }
  setPolishPreset(preset) { return this.imagingManager.setPolishPreset(preset); }
  rotatePolish(deg) { return this.imagingManager.rotatePolish(deg); }
  resetPolish() { return this.imagingManager.resetPolish(); }
  startCropMode() { return this.imagingManager.startCropMode(); }
  endCropMode() { return this.imagingManager.endCropMode(); }
  updateCropBoxDOM() { return this.imagingManager.updateCropBoxDOM(); }
  setupCropBoxDrag() { return this.imagingManager.setupCropBoxDrag(); }
  applyCrop() { return this.imagingManager.applyCrop(); }
  getPolishedExportDataUrl() { return this.imagingManager.getPolishedExportDataUrl(); }
  saveCurrentPolishedImage() { return this.imagingManager.saveCurrentPolishedImage(); }
  skipOrCancelPolish() { return this.imagingManager.skipOrCancelPolish(); }
  openLightbox(index) { return this.imagingManager.openLightbox(index); }
  closeLightbox() { return this.imagingManager.closeLightbox(); }
  updateLightboxDisplay() { return this.imagingManager.updateLightboxDisplay(); }
  applyLightboxTransform() { return this.imagingManager.applyLightboxTransform(); }
  renderLightboxFilmstrip() { return this.imagingManager.renderLightboxFilmstrip(); }
  lightboxNext() { return this.imagingManager.lightboxNext(); }
  lightboxPrev() { return this.imagingManager.lightboxPrev(); }
  lightboxZoomIn() { return this.imagingManager.lightboxZoomIn(); }
  lightboxZoomOut() { return this.imagingManager.lightboxZoomOut(); }
  lightboxZoomReset() { return this.imagingManager.lightboxZoomReset(); }
  lightboxRotate() { return this.imagingManager.lightboxRotate(); }
  setupLightboxTouch() { return this.imagingManager.setupLightboxTouch(); }



  // ================= Batch Home Visits Methods (Delegated to js/patient-documents.js) =================
  setBatchSessionType(type) {
    return this.documentsManager.setBatchSessionType(type);
  }
  setBatchPattern(pattern) {
    return this.documentsManager.setBatchPattern(pattern);
  }
  openBatchHomeVisitsModal(patientId, defaultType = 'clinic_batch') {
    return this.documentsManager.openBatchHomeVisitsModal(patientId, defaultType);
  }
  generateBatchHomeVisitDates() {
    return this.documentsManager.generateBatchHomeVisitDates();
  }
  renderBatchHvDates() {
    return this.documentsManager.renderBatchHvDates();
  }
  removeBatchHvDate(idx) {
    return this.documentsManager.removeBatchHvDate(idx);
  }
  addBatchHvSingleDate() {
    return this.documentsManager.addBatchHvSingleDate();
  }
  handleSaveBatchHomeVisits(e) {
    return this.documentsManager.handleSaveBatchHomeVisits(e);
  }

  deletePatientSession(sessionId) {
    return this.sheetManager.deletePatientSession(sessionId);
  }
}
