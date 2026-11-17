import { CLINIC_CONFIG } from './clinic-config.js';
import { escapeHTML, getLocalDateStr, sequencePatientSessionsChronologically, sanitizePatientCycles, toEnglishDigits, toArabicDigits, toArabicDate, toISODate, formatCurrencyArabic, cleanDoctorName, formatDoctorName, getCleanSessionNotes } from './utils.js';
// ========================================================
// ASCPT - Patients Management Module
// ========================================================

import { PatientImagingManager } from './patient-images.js';
import { PatientDocumentsManager } from './patient-documents.js';
import { PatientSheetManager } from './patient-sheet.js';
import { PatientFormsManager } from './patient-forms.js';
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
    this.formsManager = new PatientFormsManager(this);

    this.pageSize = 12;
    this.viewMode = 'cards';
    try {
      localStorage.setItem('ascpt_patients_view_mode', 'cards');
    } catch (_) {}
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
    const btnClearSearch = document.getElementById('btn-clear-search-patients');
    if (btnClearSearch) {
      btnClearSearch.classList.toggle('d-none', !rawSearch);
    }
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
          const prev = this.currentSheetPatient;
          const fresh = this.patients.find(p => p.id === prev.id);
          if (fresh) {
            const sheetChanged = (fresh.lastUpdatedAt !== prev.lastUpdatedAt) ||
              (fresh.clinicalSheet?.lastUpdated !== prev.clinicalSheet?.lastUpdated) ||
              (fresh.lastImageUpdatedAt !== prev.lastImageUpdatedAt) ||
              (fresh.name !== prev.name) ||
              (fresh.phone !== prev.phone) ||
              (fresh.age !== prev.age) ||
              (fresh.address !== prev.address) ||
              (fresh.programType !== prev.programType) ||
              (fresh.approvedSessions !== prev.approvedSessions) ||
              (JSON.stringify(fresh.clinicalSheet || {}) !== JSON.stringify(prev.clinicalSheet || {}));
            this.currentSheetPatient = { ...prev, ...fresh };
            if (sheetChanged && (this.app?.currentView === 'patient-sheet' || this.app?.currentView === 'sheet')) {
              if (this.sheetManager && typeof this.sheetManager.refreshOpenSheetFromPatient === 'function') {
                this.sheetManager.refreshOpenSheetFromPatient(this.currentSheetPatient);
              } else {
                const nameEl = document.getElementById('sheet-patient-name');
                if (nameEl) nameEl.textContent = fresh.name || '';
                const phoneEl = document.getElementById('sheet-patient-phone');
                if (phoneEl) phoneEl.textContent = fresh.phone || '-';
                const ageEl = document.getElementById('sheet-patient-age');
                if (ageEl) ageEl.textContent = fresh.age || '-';
              }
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

    if (action === 'retroactive_refresh' || action === 'reload' || action === 'batch_saved' || action === 'batch_deleted' || action === 'batch_settled') {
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
    const btnClearPatientsSearch = document.getElementById('btn-clear-search-patients');
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        if (btnClearPatientsSearch) {
          btnClearPatientsSearch.classList.toggle('d-none', !searchInput.value.trim());
        }
        this.currentPage = 1;
        this.renderPatients();
      });
    }
    if (btnClearPatientsSearch) {
      btnClearPatientsSearch.addEventListener('click', () => {
        this.clearPatientSearch();
      });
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

    // Patient Forms, Registration & Lifecycle Event Listeners (delegated to js/patient-forms.js)
    this.formsManager.setupEventListeners();

    // Patient Documents & Batch Visits Event Listeners (delegated to js/patient-documents.js)
    this.documentsManager.setupEventListeners();

    const btnViewSessions = document.getElementById('btn-view-patient-sessions');
    if (btnViewSessions) {
      btnViewSessions.addEventListener('click', () => this.openPatientSessionsModal());
    }

    // Patient Sheet Navigation Buttons
    document.getElementById('btn-back-to-patients-top')?.addEventListener('click', () => {
      this.resetSearch();
      this.app.switchView('patients');
    });

    document.getElementById('btn-back-to-patients-bottom')?.addEventListener('click', () => {
      this.resetSearch();
      this.app.switchView('patients');
    });

    // Dynamic Clinical Programs Selectors Initial Render (Phase 4)
    this.renderAllProgramsLists();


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
    progHeaderBadge.innerHTML = `<span class="pcm-clean-prog" style="font-size: 0.82rem; font-weight: 700; color: ${bColor}; display: inline-flex; align-items: center; gap: 6px;"><i class="${escapeHTML(bIcon)}"></i> <span>${escapeHTML(bText)}</span></span>`;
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

  clearPatientSearch() {
    const searchInput = document.getElementById('patient-search-input');
    const btnClear = document.getElementById('btn-clear-search-patients');
    if (searchInput) {
      searchInput.value = '';
    }
    if (btnClear) {
      btnClear.classList.add('d-none');
    }
    this.currentPage = 1;
    this.renderPatients();
  }

  resetSearch() {
    const searchInput = document.getElementById('patient-search-input');
    const btnClear = document.getElementById('btn-clear-search-patients');
    if (searchInput) {
      searchInput.value = '';
    }
    if (btnClear) {
      btnClear.classList.add('d-none');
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
    const canAccessSheet = Boolean(currentUser && (RolesManager.canAccessClinicalSheet(currentUser) || currentUser.role === 'receptionist'));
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
    const canAccessSheet = Boolean(currentUser && (RolesManager.canAccessClinicalSheet(currentUser) || currentUser.role === 'receptionist'));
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
    if (this.app.sessionsManager && typeof this.app.sessionsManager.syncSessionDateToToday === 'function') {
      this.app.sessionsManager.syncSessionDateToToday();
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

  // ================= Patient Forms, Registration & Lifecycle (Delegated to js/patient-forms.js) =================
  get insEditMode() { return this.formsManager?.insEditMode || false; }
  set insEditMode(v) { if (this.formsManager) this.formsManager.insEditMode = v; }
  get currentContractType() { return this.formsManager?.currentContractType || 'direct'; }
  set currentContractType(v) { if (this.formsManager) this.formsManager.currentContractType = v; }
  get newlyAddedPatientId() { return this.formsManager?.newlyAddedPatientId || null; }
  set newlyAddedPatientId(v) { if (this.formsManager) this.formsManager.newlyAddedPatientId = v; }
  get pendingPromptPatientId() { return this.formsManager?.pendingPromptPatientId || null; }
  set pendingPromptPatientId(v) { if (this.formsManager) this.formsManager.pendingPromptPatientId = v; }
  get editingFromSheet() { return this.formsManager?.editingFromSheet || false; }
  set editingFromSheet(v) { if (this.formsManager) this.formsManager.editingFromSheet = v; }

  renderAllInsuranceChips() {
    return this.formsManager.renderAllInsuranceChips();
  }
  renderInsuranceChips(contractType, containerId) {
    return this.formsManager.renderInsuranceChips(contractType, containerId);
  }
  renderInsuranceQuickChips(contractType = null) {
    return this.formsManager.renderInsuranceQuickChips(contractType);
  }
  selectInsuranceCompany(contractType, compName) {
    return this.formsManager.selectInsuranceCompany(contractType, compName);
  }
  onContractTypeChanged(contractType) {
    return this.formsManager.onContractTypeChanged(contractType);
  }
  toggleInsuranceEditMode() {
    return this.formsManager.toggleInsuranceEditMode();
  }
  deleteInsuranceDirect(contractType, compName) {
    return this.formsManager.deleteInsuranceDirect(contractType, compName);
  }
  validatePhoneLive() {
    return this.formsManager.validatePhoneLive();
  }
  clearPhoneValidation() {
    return this.formsManager.clearPhoneValidation();
  }
  updateApprovalUnitsSummary(scope = 'patient') {
    return this.formsManager.updateApprovalUnitsSummary(scope);
  }
  setGender(gender) {
    return this.formsManager.setGender(gender);
  }
  updateGenderToggleUI(gender) {
    return this.formsManager.updateGenderToggleUI(gender);
  }
  hasUnsavedChanges() {
    return this.formsManager.hasUnsavedChanges();
  }
  openAddModal() {
    return this.formsManager.openAddModal();
  }
  openEditModalFromSheet(patientId) {
    return this.formsManager.openEditModalFromSheet(patientId);
  }
  confirmDeleteFromSheet(patientId) {
    return this.formsManager.confirmDeleteFromSheet(patientId);
  }
  openEditModal(patientId) {
    return this.formsManager.openEditModal(patientId);
  }
  handleSavePatient(e) {
    return this.formsManager.handleSavePatient(e);
  }
  confirmDelete(patientId) {
    return this.formsManager.confirmDelete(patientId);
  }
  openRenewApprovalModal(patientId) {
    return this.formsManager.openRenewApprovalModal(patientId);
  }
  handleConfirmRenewApproval(e) {
    return this.formsManager.handleConfirmRenewApproval(e);
  }
  promptRollbackLastApprovalCycle(patientId) {
    return this.formsManager.promptRollbackLastApprovalCycle(patientId);
  }
  rollbackLastApprovalCycle(patientId) {
    return this.formsManager.rollbackLastApprovalCycle(patientId);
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
  set currentSheetPatient(val) {
    if (this.sheetManager) this.sheetManager.currentSheetPatient = val;
    if (this.documentsManager) this.documentsManager._localCurrentSheetPatient = val;
  }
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
