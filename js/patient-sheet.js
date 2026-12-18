import { db } from './db.js';
import { auth } from './auth.js';
import { RolesManager } from './roles.js';
if (typeof RolesManager !== 'undefined' && RolesManager) {
  RolesManager.canAccessClinicalSheet = (user) => Boolean(user && (user.role === 'admin' || user.role === 'doctor' || user.role === 'receptionist'));
}
import {
  escapeHTML,
  sequencePatientSessionsChronologically,
  sanitizePatientCycles,
  toArabicDigits,
  toArabicDate,
  toISODate,
  formatCurrencyArabic,
  formatDoctorName,
  getCleanSessionNotes
} from './utils.js';

// =========================================================================
// ASCPT Clinic PWA — Patient Clinical Sheet & Sessions Timeline Module
// Dedicated Manager for Clinical Examination Sheet, Diagnostic Chips,
// Sessions History Timeline Cards, Sheet Collapse/Expand, and Sheet Printing
// =========================================================================

export class PatientSheetManager {
  constructor(patientsManager) {
    this.patientsManager = patientsManager;
    this.app = patientsManager?.app || window.app;

    // Clinical Sheet state
    this.currentSheetPatient = null;
    this.currentPatientSessions = [];
    this.currentSheetModalities = [];
    this.currentSheetProcedures = [];
    this.currentSheetExercises = [];
    this.chipsEditMode = {
      modality: false,
      procedure: false,
      exercise: false
    };
    this.activeSessionsModalPatient = null;
    this.activeSessionsModalSessions = [];
    this._isPrinting = false;
    this._listenersAttached = false;
  }

  get patients() {
    return this.patientsManager?.patients || [];
  }

  set patients(v) {
    if (this.patientsManager) this.patientsManager.patients = v;
  }

  get openedFromDocs() {
    return this.patientsManager?.openedFromDocs;
  }

  set openedFromDocs(v) {
    if (this.patientsManager) this.patientsManager.openedFromDocs = v;
  }

  get activeDocsPatientId() {
    return this.patientsManager?.activeDocsPatientId;
  }

  set activeDocsPatientId(v) {
    if (this.patientsManager) this.patientsManager.activeDocsPatientId = v;
  }

  sortSessionsList(list) {
    return this.patientsManager?.sortSessionsList(list);
  }

  sortCurrentPatientSessions() {
    return this.patientsManager?.sortCurrentPatientSessions();
  }

  loadAndRenderPatientImages(id) {
    return this.patientsManager?.loadAndRenderPatientImages(id);
  }

  loadPatients() {
    return this.patientsManager?.loadPatients();
  }

  renderAllInsuranceChips() {
    return this.patientsManager?.renderAllInsuranceChips();
  }

  updateSheetBodyPartsPreview(selectedParts = []) {
    this.currentSheetBodyParts = Array.isArray(selectedParts) ? [...selectedParts] : [];
    const previewEl = document.getElementById('sheet-body-parts-preview');
    const badgeEl = document.getElementById('sheet-body-parts-badge');
    const chipsWrapEl = document.getElementById('sheet-body-parts-chips-wrap');
    const hiddenInp = document.getElementById('sheet-affected-area');

    if (badgeEl) badgeEl.textContent = `${toArabicDigits(this.currentSheetBodyParts.length)} أعضاء`;
    if (hiddenInp) hiddenInp.value = this.currentSheetBodyParts.join('، ');

    if (previewEl) {
      if (this.currentSheetBodyParts.length === 0) {
        previewEl.innerHTML = `<span class="text-muted">-- اضغط لاختيار وتحديد الأعضاء من القائمة --</span>`;
      } else {
        previewEl.innerHTML = `<span style="font-weight: 700; color: var(--primary); font-size: 0.88rem;"><i class="fa-solid fa-circle-check"></i> تم تحديد ${toArabicDigits(this.currentSheetBodyParts.length)} أعضاء (انظر الشارات بالأسفل)</span>`;
      }
    }

    if (chipsWrapEl) {
      if (this.currentSheetBodyParts.length === 0) {
        chipsWrapEl.innerHTML = '';
      } else {
        chipsWrapEl.innerHTML = this.currentSheetBodyParts.map(part => `
          <span class="clinical-selected-chip">
            <i class="fa-solid fa-bone"></i> ${escapeHTML(part)}
            <button type="button" class="chip-remove-btn" data-action="remove-sheet-body-part" data-val="${escapeHTML(part)}" title="إزالة">&times;</button>
          </span>
        `).join('');
      }
    }
  }

  renderSheetProgramsList(prog) {
    return this.patientsManager?.renderSheetProgramsList(prog);
  }

  updateSheetProgramHint(val) {
    return this.patientsManager?.updateSheetProgramHint(val);
  }

  updateSheetProgramHeaderBadge(val) {
    return this.patientsManager?.updateSheetProgramHeaderBadge(val);
  }

  updateSheetAffectedAreaVisibility(val) {
    return this.patientsManager?.updateSheetAffectedAreaVisibility(val);
  }

  applySheetProgramDefaultBodyParts(programId) {
    let defaults = [];
    try {
      if (typeof db.getProgramDefaultBodyParts === 'function') defaults = db.getProgramDefaultBodyParts(programId) || [];
    } catch (_) {}
    this.updateSheetBodyPartsPreview(defaults);
    return defaults;
  }

  handleLocalSessionChange(action, id, data) {
    return this.patientsManager?.handleLocalSessionChange(action, id, data);
  }

  setupEventListeners() {
    if (this._listenersAttached) return;
    this._listenersAttached = true;

    // Patient Sheet Header Card Collapse / Expand Toggle (v2.10.41)
    const sheetHeaderToggle = document.getElementById('sheet-card-header-toggle');
    if (sheetHeaderToggle) {
      sheetHeaderToggle.addEventListener('click', (e) => {
        if (e.target.closest('button, a, input, select, textarea')) return;
        this.togglePatientSheetCard();
      });
      sheetHeaderToggle.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          this.togglePatientSheetCard();
        }
      });
    }

    const btnTop = document.getElementById('btn-print-sheet-top');
    if (btnTop) {
      btnTop.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (btnTop.disabled) return;
        this.printCurrentSheet();
      };
    }
    const btnBottom = document.getElementById('btn-print-sheet-bottom');
    if (btnBottom) {
      btnBottom.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (btnBottom.disabled) return;
        this.printCurrentSheet();
      };
    }

    // Multi-Picker Triggers for Clinical Sheet
    document.getElementById('btn-open-picker-modalities')?.addEventListener('click', () => {
      this.app.openMultiPicker({
        category: 'modality',
        title: 'الأجهزة والوسائل الفيزيائية',
        currentSelected: this.currentSheetModalities || [],
        onConfirm: (selected) => {
          this.currentSheetModalities = selected;
          this.updateSheetPickerPreview('modality', selected);
        }
      });
    });

    document.getElementById('btn-open-picker-procedures')?.addEventListener('click', () => {
      this.app.openMultiPicker({
        category: 'procedure',
        title: 'الإجراءات والعلاج اليدوي',
        currentSelected: this.currentSheetProcedures || [],
        onConfirm: (selected) => {
          this.currentSheetProcedures = selected;
          this.updateSheetPickerPreview('procedure', selected);
        }
      });
    });

    document.getElementById('btn-open-picker-exercises')?.addEventListener('click', () => {
      this.app.openMultiPicker({
        category: 'exercise',
        title: 'التمارين العلاجية والتأهيل',
        currentSelected: this.currentSheetExercises || [],
        onConfirm: (selected) => {
          this.currentSheetExercises = selected;
          this.updateSheetPickerPreview('exercise', selected);
        }
      });
    });

    // Patient Sheet Form Submit
    const formSheet = document.getElementById('form-patient-sheet');
    if (formSheet) {
      formSheet.addEventListener('submit', (e) => this.handleSaveSheet(e));
    }

    // Body Parts Picker in Clinical Sheet (Pure Multi-Picker Engine)
    const openSheetBodyPartsPicker = () => {
      this.app.openMultiPicker({
        category: 'body_parts',
        title: 'اختر العضو / المنطقة المصابة',
        currentSelected: this.currentSheetBodyParts || [],
        onConfirm: (selected) => {
          this.updateSheetBodyPartsPreview(selected);
        }
      });
    };
    document.getElementById('btn-sheet-picker-body-parts')?.addEventListener('click', openSheetBodyPartsPicker);

    // Event Delegation: Remove single body part chip from sheet
    document.getElementById('sheet-body-parts-chips-wrap')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action="remove-sheet-body-part"]');
      if (btn) {
        const val = btn.getAttribute('data-val');
        const updated = (this.currentSheetBodyParts || []).filter(p => p !== val);
        this.updateSheetBodyPartsPreview(updated);
      }
    });

    // Program Radios in Sheet: update hint & header badge via event delegation (Phase 4)
    const sheetProgContainer = document.getElementById('sheet-program-segmented-container');
    if (sheetProgContainer) {
      sheetProgContainer.addEventListener('change', (e) => {
        if (e.target && e.target.name === 'sheet-program-type') {
          this.updateSheetProgramHint(e.target.value);
          this.updateSheetProgramHeaderBadge(e.target.value);
          this.updateSheetAffectedAreaVisibility(e.target.value);
          // Changing the program replaces the parts with its defaults (cleared when it has none).
          this.applySheetProgramDefaultBodyParts(e.target.value);
        }
      });
    }

    // Toggle Chips Edit Mode Buttons in Clinical Sheet
    document.getElementById('btn-toggle-chips-modality')?.addEventListener('click', () => this.toggleChipsEditMode('modality'));
    document.getElementById('btn-toggle-chips-procedure')?.addEventListener('click', () => this.toggleChipsEditMode('procedure'));
    document.getElementById('btn-toggle-chips-exercise')?.addEventListener('click', () => this.toggleChipsEditMode('exercise'));

    // Event Delegation: Clinical Sheet Chips Containers (Modality, Procedure, Exercise)
    [
      { id: 'sheet-modalities-container', cat: 'modality' },
      { id: 'sheet-procedures-container', cat: 'procedure' },
      { id: 'sheet-exercises-container', cat: 'exercise' }
    ].forEach(({ id, cat }) => {
      const container = document.getElementById(id);
      if (container) {
        container.addEventListener('click', async (e) => {
          const delTag = e.target.closest('[data-action="delete-option"]');
          if (delTag) {
            e.preventDefault();
            e.stopPropagation();
            const optName = delTag.dataset.option || delTag.closest('.chip-choice')?.getAttribute('data-val');
            await this.deleteOptionDirect(delTag.dataset.category || cat, optName);
            return;
          }

          const addBtn = e.target.closest('[data-action="add-option"]');
          if (addBtn) {
            e.preventDefault();
            e.stopPropagation();
            this.openAddOptionModal(addBtn.dataset.category || cat);
            return;
          }

          const chip = e.target.closest('.chip-choice');
          if (chip && !this.chipsEditMode[cat]) {
            e.preventDefault();
            chip.classList.toggle('selected');
          }
        });
      }
    });

    // Modal Add Clinical Option Form Submit
    const formAddOption = document.getElementById('form-add-clinical-option');
    if (formAddOption) {
      formAddOption.addEventListener('submit', (e) => this.handleSaveNewOption(e));
    }
  }

  togglePatientSheetCard(forceExpand) {
    const card = document.getElementById('patient-clinical-card');
    const chevron = document.getElementById('sheet-card-chevron');
    const toggleText = document.getElementById('sheet-card-toggle-text');
    if (!card) return;

    const shouldExpand = (typeof forceExpand === 'boolean')
      ? forceExpand
      : card.classList.contains('pcm-collapsed');

    if (shouldExpand) {
      card.classList.remove('pcm-collapsed');
      if (chevron) chevron.className = 'fa-solid fa-chevron-up pcm-toggle-icon';
      if (toggleText) toggleText.textContent = 'طي';
    } else {
      card.classList.add('pcm-collapsed');
      if (chevron) chevron.className = 'fa-solid fa-chevron-down pcm-toggle-icon';
      if (toggleText) toggleText.textContent = 'التفاصيل';
    }
  }

  openPatientClinicalSheet(patientId, fallbackName = null) {
    return this.openPatientSheet(patientId, fallbackName);
  }

  resolvePatientActiveDoctor(patient, sessions = []) {
    if (!Array.isArray(sessions) || sessions.length === 0) {
      const fallback = (patient?.doctor && patient.doctor !== 'طبيب المركز') ? formatDoctorName(patient.doctor) : '';
      const eDoc = patient?.examiningDoctor ? formatDoctorName(patient.examiningDoctor) : '';
      return {
        doctorName: fallback,
        doctorUid: patient?.doctorUid || '',
        label: fallback || 'لم يسجل طبيب بعد',
        type: 'fallback',
        lastTreatingDoctor: fallback,
        examiningDoctor: eDoc,
        tooltip: fallback ? `الطبيب: ${fallback}` : ''
      };
    }

    // Sessions are sorted descending (most recent first at index 0)
    // 1. Latest physical therapy session (non-examination)
    const therapySession = sessions.find(s => s.entryType !== 'examination' && s.doctor && s.doctor.trim().length > 0 && s.doctor !== 'طبيب المركز');

    // 2. Examination session (clinical consultation / examination)
    const examSession = sessions.find(s => s.entryType === 'examination' && s.doctor && s.doctor.trim().length > 0 && s.doctor !== 'طبيب المركز');

    if (therapySession) {
      const tDocName = formatDoctorName(therapySession.doctor);
      const eDocName = examSession ? formatDoctorName(examSession.doctor) : (patient?.examiningDoctor ? formatDoctorName(patient.examiningDoctor) : '');
      return {
        doctorName: tDocName,
        doctorUid: therapySession.doctorUid || '',
        label: `آخر معالج: ${tDocName}`,
        type: 'treating',
        lastTreatingDoctor: tDocName,
        examiningDoctor: eDocName,
        tooltip: (eDocName && eDocName !== tDocName)
          ? `آخر طبيب معالج: ${tDocName} • كشف بواسطة: ${eDocName}`
          : `آخر طبيب معالج أجرى جلسة: ${tDocName}`
      };
    }

    if (examSession) {
      const eDocName = formatDoctorName(examSession.doctor);
      return {
        doctorName: eDocName,
        doctorUid: examSession.doctorUid || '',
        label: `كشف: ${eDocName}`,
        type: 'examination',
        lastTreatingDoctor: '',
        examiningDoctor: eDocName,
        tooltip: `طبيب الكشف والمناظرة الأولى: ${eDocName}`
      };
    }

    const fallback = (patient?.doctor && patient.doctor !== 'طبيب المركز') ? formatDoctorName(patient.doctor) : '';
    const eDoc = patient?.examiningDoctor ? formatDoctorName(patient.examiningDoctor) : '';
    return {
      doctorName: fallback,
      doctorUid: patient?.doctorUid || '',
      label: fallback || 'لم يسجل طبيب بعد',
      type: 'fallback',
      lastTreatingDoctor: fallback,
      examiningDoctor: eDoc,
      tooltip: fallback ? `الطبيب: ${fallback}` : ''
    };
  }

  updatePatientSheetSessionState() {
    if (!this.currentSheetPatient) return;
    const p = this.currentSheetPatient;
    const pSessions = this.currentPatientSessions || [];

    // Automatically sanitize orphaned cycles if earlier sessions were deleted (Admin/Receptionist only; doctors cannot write top-level cycle fields)
    try {
      const currentUser = (typeof auth !== 'undefined' && auth.getCurrentUser) ? auth.getCurrentUser() : null;
      if (sanitizePatientCycles(p, pSessions) && currentUser && currentUser.role !== 'doctor') {
        const { clinicalSheet: _omitAutoCycleSheet, ...pWithoutSheet } = p;
        db.savePatient(pWithoutSheet, currentUser).catch(() => {});
      }
    } catch (_) {}

    const actualSessions = pSessions.filter(s => s.entryType !== 'examination');
    const examCount = pSessions.length - actualSessions.length;

    const sessBadge = document.getElementById('sheet-sessions-badge-count');
    if (sessBadge) {
      if (examCount > 0 && actualSessions.length > 0) {
        sessBadge.textContent = `${toArabicDigits(actualSessions.length)} جلسة • ${toArabicDigits(examCount)} كشف`;
      } else if (examCount > 0) {
        sessBadge.textContent = `${toArabicDigits(examCount)} كشف طبي`;
      } else {
        sessBadge.textContent = `${toArabicDigits(actualSessions.length)} جلسة`;
      }
    }

    // Dynamic Treating & Examining Doctor Resolution Engine (Single Source of Truth)
    const docResolution = this.resolvePatientActiveDoctor(p, this.currentPatientSessions);

    const docEl = document.getElementById('sheet-patient-doctor');
    if (docEl) {
      docEl.textContent = docResolution.label;
      const docWrap = docEl.closest('.pcm-demo-doc') || docEl.parentElement;
      if (docWrap && docResolution.tooltip) {
        docWrap.title = docResolution.tooltip;
      }
    }

    // Synchronize latest active doctor state back to patient object and DB silently if changed (Admin/Receptionist only; doctors cannot write top-level doctor fields)
    if (docResolution.doctorName && (p.doctor !== docResolution.doctorName || p.doctorUid !== docResolution.doctorUid || (docResolution.examiningDoctor && p.examiningDoctor !== docResolution.examiningDoctor))) {
      p.doctor = docResolution.doctorName;
      p.doctorUid = docResolution.doctorUid || p.doctorUid || '';
      if (docResolution.lastTreatingDoctor) p.lastTreatingDoctor = docResolution.lastTreatingDoctor;
      if (docResolution.examiningDoctor) p.examiningDoctor = docResolution.examiningDoctor;
      const curActor = (typeof auth !== 'undefined' && auth.getCurrentUser) ? auth.getCurrentUser() : null;
      if (db && typeof db.savePatient === 'function' && curActor && curActor.role !== 'doctor') {
        const { clinicalSheet: _omitAutoDocSheet, ...pWithoutSheet } = p;
        db.savePatient(pWithoutSheet, curActor).catch(() => {});
      }
    }

    const badgeEl = document.getElementById('sheet-patient-billing-badge');
    const sessBtnText = document.getElementById('sheet-sessions-btn-text');
    const sessBtn = document.getElementById('btn-view-patient-sessions');
    const insLetterBtn = document.getElementById('btn-print-insurance-letter');
    if (insLetterBtn) insLetterBtn.style.display = (p.billing === 'cash') ? 'none' : 'inline-flex';

    if (badgeEl) {
      const therapySessions = pSessions.filter(s => s.entryType !== 'examination');
      const therapyCount = therapySessions.length;

      if (p.billing === 'cash') {
        badgeEl.innerHTML = '<span class="pc-billing-tag pc-badge-cash"><i class="fa-solid fa-money-bill-wave"></i> <span>نقدي</span></span>';
        if (sessBtnText) {
          if (examCount > 0 && therapyCount > 0) {
            sessBtnText.innerHTML = `سجل الجلسات (<strong>${toArabicDigits(therapyCount)}</strong> جلسة • <strong>${toArabicDigits(examCount)}</strong> كشف)`;
          } else if (examCount > 0) {
            sessBtnText.innerHTML = `سجل الحركات (<strong>${toArabicDigits(examCount)}</strong> كشف)`;
          } else {
            sessBtnText.innerHTML = `سجل الجلسات (<strong>${toArabicDigits(therapyCount)}</strong>)`;
          }
        }
        if (sessBtn) {
          sessBtn.className = 'pcm-sessions-full-btn';
        }
      } else {
        const cType = p.contractType === 'direct' ? 'مباشر' : 'غير مباشر';
        const badgeTagClass = p.contractType === 'direct' ? 'pc-badge-direct' : 'pc-badge-indirect';
        const iconTagClass = p.contractType === 'direct' ? 'fa-building' : 'fa-handshake';
        const approvedTotal = parseInt(p.approvedSessions, 10) || 12;
        const hasExplicitRenewal = Boolean(p.lastRenewalDate || (Array.isArray(p.approvalCycles) && p.approvalCycles.length > 1));

        const seqMap = sequencePatientSessionsChronologically(this.currentPatientSessions, approvedTotal, {
          currentApprovalStartDate: hasExplicitRenewal ? p.currentApprovalStartDate : '',
          approvalCycles: hasExplicitRenewal ? p.approvalCycles : null
        });

        // Determine the actual active cycle:
        // Highest cycle reached by actual sessions, OR explicit renewal cycle count if greater
        const highestSessionCycle = therapySessions.length > 0 ? Math.max(...therapySessions.map(s => {
          const seq = seqMap.get(s.id);
          return seq ? seq.cycleNumber : (s.cycleNumber || 1);
        })) : 1;

        const explicitCycleCount = Array.isArray(p.approvalCycles) && p.approvalCycles.length > 0
          ? p.approvalCycles.length
          : (hasExplicitRenewal ? 2 : 1);

        const targetCycleNum = Math.max(explicitCycleCount, highestSessionCycle);

        // Resolve sessions in the target active cycle
        const therapyInActiveCycle = therapySessions.filter(s => {
          const seq = seqMap.get(s.id);
          const cNum = seq ? seq.cycleNumber : (s.cycleNumber || 1);
          return cNum === targetCycleNum;
        });

        const cycleSessionsCount = therapyInActiveCycle.length;
        const displayCount = Math.min(cycleSessionsCount, approvedTotal);
        const isCompleted = (displayCount === approvedTotal && cycleSessionsCount > 0);
        const isNearLimit = (displayCount >= approvedTotal - 2 && !isCompleted && cycleSessionsCount > 0);
        const cycleText = ` (دورة ${toArabicDigits(targetCycleNum)})`;

        const safeComp = escapeHTML(p.insuranceCompany || 'تأمين');
        badgeEl.innerHTML = `<span class="pc-billing-tag ${badgeTagClass}" title="${safeComp} (${cType})"><i class="fa-solid ${iconTagClass}"></i> <span>${safeComp}</span></span>`;

        if (sessBtnText) {
          let extraStatus = '';
          if (isCompleted) extraStatus = ' <i class="fa-solid fa-circle-check text-success" title="اكتمل الجواب"></i>';
          else if (isNearLimit) extraStatus = ' <i class="fa-solid fa-triangle-exclamation text-warning" title="اقتراب الانتهاء"></i>';
          const examExtra = examCount > 0 ? ` • <strong>${toArabicDigits(examCount)}</strong> كشف` : '';
          sessBtnText.innerHTML = `سجل الجلسات: <strong>${toArabicDigits(displayCount)} من ${toArabicDigits(approvedTotal)}</strong>${cycleText}${examExtra}${extraStatus}`;
        }
        if (sessBtn) {
          sessBtn.className = 'pcm-sessions-full-btn';
          if (isCompleted) sessBtn.classList.add('cycle-completed');
          else if (isNearLimit) sessBtn.classList.add('cycle-near-limit');
        }
      }
    }

    const modalEl = document.getElementById('modal-patient-sessions-history');
    if (modalEl && (modalEl.classList.contains('active') || modalEl.style.display === 'flex' || modalEl.classList.contains('show'))) {
      this.renderPatientSessionsHistoryModal();
    }
  }

  async openPatientSheet(patientId, fallbackName = null) {
    const currentUser = auth.getCurrentUser();
    const canAccessSheet = Boolean(currentUser && (RolesManager.canAccessClinicalSheet(currentUser) || currentUser.role === 'receptionist'));
    if (!canAccessSheet) {
      this.app.showAlert('الدخول على الشيت الطبي متاح للأطباء المعالجين والاستقبال ومدير المركز فقط.', 'صلاحية الشيت الطبي');
      return;
    }

    if (!this.patients || this.patients.length === 0) {
      await this.loadPatients();
    }

    let p = (this.patients || []).find(item => item.id === patientId || String(item.id) === String(patientId));
    if (!p && fallbackName) {
      p = (this.patients || []).find(item => item.name === fallbackName);
    }
    if (!p && patientId) {
      p = (this.patients || []).find(item => item.name === patientId);
    }
    if (!p) {
      const refreshed = await db.getPatients(false);
      this.patients = refreshed;
      p = (this.patients || []).find(item => item.id === patientId || String(item.id) === String(patientId) || item.name === patientId || (fallbackName && item.name === fallbackName));
    }
    if (!p) {
      this.app.showAlert('تعذر العثور على ملف هذا المريض في السجلات.', 'تنبيه');
      return;
    }

    this.currentSheetPatient = p;
    const sheet = p.clinicalSheet || {};

    // 0. Load Patient Past Sessions (Zero-Cost Scoped Patient Lookup & Retroactive Healing)
    try {
      const pSessions = await db.getSessionsForPatient(p.id, false, p.name);
      this.currentPatientSessions = pSessions;
      this.sortCurrentPatientSessions();
    } catch (e) {
      this.currentPatientSessions = [];
    }

    // 1. Fill Header info with Pattern A (Gender Customization: Male / Female)
    const isFemale = (p.gender === 'female');
    const cardEl = document.getElementById('patient-clinical-card');
    if (cardEl) {
      cardEl.classList.remove('gender-male', 'gender-female');
      cardEl.classList.add(isFemale ? 'gender-female' : 'gender-male');
    }

    const avatarIcon = document.getElementById('sheet-pcm-avatar-icon');
    if (avatarIcon) {
      avatarIcon.className = isFemale ? 'fa-solid fa-person-dress' : 'fa-solid fa-person';
    }

    // Ensure header card starts collapsed by default on open (v2.10.41)
    this.togglePatientSheetCard(false);

    const nameEl = document.getElementById('sheet-patient-name');
    if (nameEl) nameEl.textContent = p.name;

    const ageEl = document.getElementById('sheet-patient-age');
    if (ageEl) ageEl.textContent = p.age ? toArabicDigits(p.age) : '-';

    const genderBadge = document.getElementById('sheet-patient-gender-badge');
    const genderIcon = document.getElementById('sheet-gender-icon');
    const genderWrap = document.getElementById('sheet-pcm-gender-wrap');
    const genderText = document.getElementById('sheet-patient-gender-text');
    if (genderBadge) {
      genderBadge.className = isFemale ? 'pcm-demo-item female' : 'pcm-demo-item male';
    }
    if (genderWrap) {
      genderWrap.className = isFemale ? 'pcm-avatar-icon female' : 'pcm-avatar-icon male';
    }
    if (genderIcon) {
      genderIcon.className = isFemale ? 'fa-solid fa-venus' : 'fa-solid fa-mars';
    }
    if (genderText) {
      genderText.textContent = isFemale ? 'أنثى' : 'ذكر';
    }

    const phoneEl = document.getElementById('sheet-patient-phone');
    if (phoneEl) phoneEl.textContent = p.phone ? toArabicDigits(p.phone) : '-';

    const addrEl = document.getElementById('sheet-patient-address');
    if (addrEl) addrEl.textContent = p.address || 'غير محدد';

    // Populate Program Type Badge in Header and Radios in Section 1 (v2.8.9 & Phase 4)
    const currentProg = p.programType || p.clinicalSheet?.programType || 'regular';
    this.renderSheetProgramsList(currentProg);
    this.updateSheetProgramHeaderBadge(currentProg);
    this.updateSheetAffectedAreaVisibility(currentProg);

    // Dynamic Treating & Examining Doctor Resolution Engine (Single Source of Truth) & Session State
    this.updatePatientSheetSessionState();
    const docResolution = this.resolvePatientActiveDoctor(p, this.currentPatientSessions);

    const phoneLink = document.getElementById('sheet-patient-phone-link');
    if (phoneLink) {
      const cleanPhone = (p.phone || '').replace(/[^0-9]/g, '');
      phoneLink.href = `tel:${cleanPhone}`;
    }

    const updateEl = document.getElementById('sheet-last-update-text');
    if (updateEl) {
      updateEl.textContent = sheet.lastUpdated 
        ? `${sheet.lastUpdated} (بواسطة: ${sheet.updatedBy || 'الطبيب'})`
        : 'لم يتم تعديل الشيت بعد (شيت جديد)';
    }

    // 2. Fill Diagnosis & Body Parts (Structured from list)
    document.getElementById('sheet-diagnosis').value = sheet.diagnosis || '';

    let initialParts = [];
    if (Array.isArray(sheet.bodyParts) && sheet.bodyParts.length > 0) {
      initialParts = [...sheet.bodyParts];
    } else if (Array.isArray(p.bodyParts) && p.bodyParts.length > 0) {
      initialParts = [...p.bodyParts];
    } else if (sheet.affectedArea) {
      initialParts = sheet.affectedArea.split(/[,،]/).map(s => s.trim()).filter(Boolean);
    } else if (p.affectedArea) {
      initialParts = p.affectedArea.split(/[,،]/).map(s => s.trim()).filter(Boolean);
    }
    this.updateSheetBodyPartsPreview(initialParts);

    // 3, 4, 5. Dynamic Clinical Chips (Manager Controlled)
    this.renderAllClinicalChips(sheet);
    const exerciseDetailsEl = document.getElementById('sheet-exercise-details');
    if (exerciseDetailsEl) exerciseDetailsEl.value = sheet.exerciseDetails || '';

    // 6. Plan & Notes
    document.getElementById('sheet-sessions-count').value = sheet.plannedSessions || '';
    document.getElementById('sheet-doctor-notes').value = sheet.doctorNotes || '';

    // 7. Switch View
    this.app.switchView('patient-sheet');
    setTimeout(() => this.setupSheetTextareas(), 60);

    // 8. Load and Render Patient Medical Imaging (v1.4.78)
    this.loadAndRenderPatientImages(p.id);
  }

  refreshOpenSheetFromPatient(p) {
    if (!p) return;
    this.currentSheetPatient = p;
    const sheet = p.clinicalSheet || {};
    const activeEl = document.activeElement;

    const nameEl = document.getElementById('sheet-patient-name');
    if (nameEl) nameEl.textContent = p.name || '';
    const ageEl = document.getElementById('sheet-patient-age');
    if (ageEl) ageEl.textContent = p.age ? toArabicDigits(p.age) : '-';
    const phoneEl = document.getElementById('sheet-patient-phone');
    if (phoneEl) phoneEl.textContent = p.phone ? toArabicDigits(p.phone) : '-';
    const addrEl = document.getElementById('sheet-patient-address');
    if (addrEl) addrEl.textContent = p.address || 'غير محدد';

    const currentProg = p.programType || sheet.programType || 'regular';
    this.renderSheetProgramsList(currentProg);
    this.updateSheetProgramHeaderBadge(currentProg);
    this.updateSheetAffectedAreaVisibility(currentProg);
    this.updatePatientSheetSessionState();

    const updateEl = document.getElementById('sheet-last-update-text');
    if (updateEl) {
      updateEl.textContent = sheet.lastUpdated
        ? `${sheet.lastUpdated} (بواسطة: ${sheet.updatedBy || 'الطبيب'})`
        : 'لم يتم تعديل الشيت بعد (شيت جديد)';
    }

    const diagEl = document.getElementById('sheet-diagnosis');
    if (diagEl && activeEl !== diagEl) {
      diagEl.value = sheet.diagnosis || '';
    }

    let initialParts = [];
    if (Array.isArray(sheet.bodyParts) && sheet.bodyParts.length > 0) {
      initialParts = [...sheet.bodyParts];
    } else if (Array.isArray(p.bodyParts) && p.bodyParts.length > 0) {
      initialParts = [...p.bodyParts];
    } else if (sheet.affectedArea) {
      initialParts = sheet.affectedArea.split(/[,،]/).map(s => s.trim()).filter(Boolean);
    } else if (p.affectedArea) {
      initialParts = p.affectedArea.split(/[,،]/).map(s => s.trim()).filter(Boolean);
    }
    this.updateSheetBodyPartsPreview(initialParts);
    this.renderAllClinicalChips(sheet);

    const exerciseDetailsEl = document.getElementById('sheet-exercise-details');
    if (exerciseDetailsEl && activeEl !== exerciseDetailsEl) {
      exerciseDetailsEl.value = sheet.exerciseDetails || '';
    }
    const plannedEl = document.getElementById('sheet-sessions-count');
    if (plannedEl && activeEl !== plannedEl) {
      plannedEl.value = sheet.plannedSessions || '';
    }
    const notesEl = document.getElementById('sheet-doctor-notes');
    if (notesEl && activeEl !== notesEl) {
      notesEl.value = sheet.doctorNotes || '';
    }

    this.loadAndRenderPatientImages(p.id);
  }

  setupSheetTextareas() {
    ['sheet-diagnosis', 'sheet-exercise-details', 'sheet-doctor-notes'].forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        const minH = (id === 'sheet-doctor-notes') ? 105 : 95;
        el.style.height = 'auto';
        el.style.height = Math.max(el.scrollHeight, minH) + 'px';
        if (!el.__autoResizeBound) {
          el.__autoResizeBound = true;
          el.addEventListener('input', () => {
            el.style.height = 'auto';
            el.style.height = Math.max(el.scrollHeight, minH) + 'px';
          });
        }
      }
    });
  }

  async handleSaveSheet(e) {
    e.preventDefault();
    if (!this.currentSheetPatient) return;

    const diagnosis = document.getElementById('sheet-diagnosis')?.value.trim();
    const selectedProg = document.querySelector('input[name="sheet-program-type"]:checked')?.value || 'regular';
    const isRegularProgram = selectedProg === 'regular';
    const affectedArea = (this.currentSheetBodyParts && this.currentSheetBodyParts.length > 0)
      ? this.currentSheetBodyParts.join('، ')
      : (document.getElementById('sheet-affected-area')?.value.trim()
        || this.currentSheetPatient?.clinicalSheet?.affectedArea
        || this.currentSheetPatient?.affectedArea
        || '');

    if (!diagnosis) {
      await this.app.showAlert('يرجى كتابة التشخيص الطبي أو شكوى المريض الرئيسية قبل حفظ الشيت.', 'بيانات مطلوبة', 'warning');
      document.getElementById('sheet-diagnosis')?.focus();
      return;
    }

    if (isRegularProgram && !affectedArea) {
      await this.app.showAlert('يرجى تحديد المنطقة أو العضو المصاب لبرنامج التأهيل / عظام.', 'بيانات مطلوبة', 'warning');
      document.getElementById('sheet-affected-area')?.focus();
      return;
    }

    const currentUser = auth.getCurrentUser();
    const saveBtn = document.getElementById('btn-save-sheet');
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> <span>جاري الحفظ...</span>';
    }

    try {
      // Collect Modalities, Procedures, Exercises
      const modalities = this.currentSheetModalities || [];
      const procedures = this.currentSheetProcedures || [];
      const exercises = this.currentSheetExercises || [];

      const existingSheet = (this.currentSheetPatient?.clinicalSheet && typeof this.currentSheetPatient.clinicalSheet === 'object')
        ? this.currentSheetPatient.clinicalSheet
        : {};
      const clinicalSheet = {
        ...existingSheet,
        diagnosis: document.getElementById('sheet-diagnosis')?.value.trim() || diagnosis,
        affectedArea,
        bodyParts: [...(this.currentSheetBodyParts || [])],
        programId: selectedProg,
        programType: selectedProg,
        modalities,
        customModalities: '',
        procedures,
        customProcedures: '',
        exercises,
        exerciseDetails: document.getElementById('sheet-exercise-details')?.value.trim() || '',
        plannedSessions: document.getElementById('sheet-sessions-count')?.value.trim() || '',
        doctorNotes: document.getElementById('sheet-doctor-notes')?.value.trim() || '',
        lastUpdated: new Date().toLocaleString('en-US'),
        updatedBy: (currentUser?.role === 'doctor' ? formatDoctorName(currentUser.name) : (currentUser?.name || 'الطبيب المعالج'))
      };

      this.currentSheetPatient.programType = selectedProg;
      this.currentSheetPatient.programId = selectedProg;
      this.currentSheetPatient.bodyParts = [...(this.currentSheetBodyParts || [])];
      this.currentSheetPatient.affectedArea = affectedArea;
      clinicalSheet.programType = selectedProg;
      clinicalSheet.programId = selectedProg;

      // Scoped update payload ensuring doctors never touch forbidden demographic fields
      const updatePayload = {
        id: this.currentSheetPatient.id,
        clinicalSheet,
        _isClinicalSheetSave: true,
        bodyParts: [...(this.currentSheetBodyParts || [])],
        affectedArea,
        programType: selectedProg,
        programId: selectedProg
      };

      await db.savePatient(updatePayload, currentUser);

      // Reflect into local memory object
      this.currentSheetPatient.programType = selectedProg;
      this.currentSheetPatient.programId = selectedProg;
      this.currentSheetPatient.clinicalSheet = clinicalSheet;

      const auditActor = currentUser?.role === 'doctor' ? formatDoctorName(currentUser.name) : (currentUser?.name || 'الطبيب');
      await db.logAudit(
        'تحديث الشيت الطبي',
        `قام ${auditActor} بتحديث الشيت الطبي وخطة العلاج للمريض: ${this.currentSheetPatient.name}`,
        currentUser
      ).catch(() => {});

      const updateEl = document.getElementById('sheet-last-update-text');
      if (updateEl) {
        updateEl.textContent = `${clinicalSheet.lastUpdated} (بواسطة: ${clinicalSheet.updatedBy})`;
      }

      this.app.showToast('تم حفظ وتحديث الشيت الطبي للمريض بنجاح');
      this.renderAllInsuranceChips();
      if (this.currentSheetPatient) {
        const idx = this.patients.findIndex(p => p.id === this.currentSheetPatient.id);
        if (idx !== -1) {
          this.patients[idx] = { ...this.patients[idx], ...this.currentSheetPatient };
        }
      }
    } catch (saveErr) {
      console.error('Error saving patient sheet:', saveErr);
      await this.app.showAlert('تعذر حفظ الشيت الطبي: ' + (saveErr.message || 'حدث خطأ غير متوقع'), 'خطأ في الحفظ', 'danger');
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> <span>حفظ الشيت الطبي</span>';
      }
    }
  }

  // Legacy Insurance Names Unification (Completed & retired for multi-clinic compatibility)
  async checkAndMigrateLegacyInsuranceNames() {
    return;
  }

  // ================= Dynamic Clinical Chips (Manager Controlled) =================
  toggleChipsEditMode(category) {
    const user = auth.getCurrentUser();
    if (!RolesManager.canManageUsers(user)) {
      this.app.showAlert('تعديل وحذف الأزرار متاح لمدير المركز فقط.', 'صلاحية المدير');
      return;
    }

    this.chipsEditMode[category] = !this.chipsEditMode[category];
    const isEdit = this.chipsEditMode[category];

    const btn = document.getElementById(`btn-toggle-chips-${category}`);
    if (btn) {
      if (isEdit) {
        btn.className = 'btn-edit-chips active';
        btn.innerHTML = '<i class="fa-solid fa-check"></i> <span class="edit-text">تم الانتهاء</span>';
      } else {
        btn.className = 'btn-edit-chips';
        btn.innerHTML = '<i class="fa-solid fa-pen-to-square"></i> <span class="edit-text">تعديل الأزرار</span>';
      }
    }

    const containerMap = {
      modality: 'sheet-modalities-container',
      procedure: 'sheet-procedures-container',
      exercise: 'sheet-exercises-container'
    };

    const curSelected = Array.from(document.querySelectorAll(`#${containerMap[category]} .sheet-chip.selected`))
      .map(b => b.getAttribute('data-val'));

    this.renderCategoryChips(category, containerMap[category], curSelected);
  }

  updateSheetPickerPreview(category, selectedList = []) {
    const containerMap = {
      modality: { preview: 'sheet-modalities-selected-preview', badge: 'sheet-modalities-count-badge', chipsWrap: 'sheet-modalities-chips-wrap', placeholder: '-- اضغط لاختيار وتحديد الأجهزة المقررة --', icon: 'fa-bolt-lightning' },
      procedure: { preview: 'sheet-procedures-selected-preview', badge: 'sheet-procedures-count-badge', chipsWrap: 'sheet-procedures-chips-wrap', placeholder: '-- اضغط لاختيار وتحديد إجراءات العلاج اليدوي --', icon: 'fa-hand-holding-hand' },
      exercise: { preview: 'sheet-exercises-selected-preview', badge: 'sheet-exercises-count-badge', chipsWrap: 'sheet-exercises-chips-wrap', placeholder: '-- اضغط لاختيار وتحديد التمارين العلاجية --', icon: 'fa-person-running' }
    };
    const cfg = containerMap[category];
    if (!cfg) return;

    const previewEl = document.getElementById(cfg.preview);
    const badgeEl = document.getElementById(cfg.badge);
    const chipsWrapEl = document.getElementById(cfg.chipsWrap);

    if (badgeEl) badgeEl.textContent = `${toArabicDigits(selectedList.length)} محدد`;

    if (previewEl) {
      if (!selectedList || selectedList.length === 0) {
        previewEl.innerHTML = `<span style="color: var(--text-muted); font-size: 0.88rem;">${cfg.placeholder}</span>`;
      } else {
        previewEl.innerHTML = `<span style="font-weight: 700; color: var(--primary); font-size: 0.88rem;"><i class="fa-solid fa-check-circle"></i> تم تحديد ${toArabicDigits(selectedList.length)} عنصر (انظر الشارات بالأسفل)</span>`;
      }
    }

    if (chipsWrapEl) {
      if (!selectedList || selectedList.length === 0) {
        chipsWrapEl.innerHTML = '';
      } else {
        chipsWrapEl.innerHTML = selectedList.map(item => `
          <span class="sheet-interactive-tag">
            <i class="fa-solid ${cfg.icon}"></i>
            <span>${escapeHTML(item)}</span>
            <button type="button" class="sheet-tag-remove-btn" data-category="${category}" data-item="${escapeHTML(item)}" title="إلغاء هذا الاختيار">&times;</button>
          </span>
        `).join('');

        // Bind remove event on tags
        chipsWrapEl.querySelectorAll('.sheet-tag-remove-btn').forEach(btn => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const cat = btn.getAttribute('data-category');
            const itemToRemove = btn.getAttribute('data-item');
            this.removeSheetTag(cat, itemToRemove);
          });
        });
      }
    }

    // Populate hidden container for backward compatibility
    const hiddenContainer = document.getElementById(`sheet-${category === 'modality' ? 'modalities' : category === 'procedure' ? 'procedures' : 'exercises'}-container`);
    if (hiddenContainer) {
      hiddenContainer.innerHTML = selectedList.map(item => `
        <button type="button" class="sheet-chip selected" data-val="${escapeHTML(item)}"></button>
      `).join('');
    }
  }

  removeSheetTag(category, item) {
    if (category === 'modality') {
      this.currentSheetModalities = (this.currentSheetModalities || []).filter(i => i !== item);
      this.updateSheetPickerPreview('modality', this.currentSheetModalities);
    } else if (category === 'procedure') {
      this.currentSheetProcedures = (this.currentSheetProcedures || []).filter(i => i !== item);
      this.updateSheetPickerPreview('procedure', this.currentSheetProcedures);
    } else if (category === 'exercise') {
      this.currentSheetExercises = (this.currentSheetExercises || []).filter(i => i !== item);
      this.updateSheetPickerPreview('exercise', this.currentSheetExercises);
    }
  }

  renderAllClinicalChips(sheet = {}) {
    this.currentSheetModalities = Array.isArray(sheet.modalities) ? [...sheet.modalities] : [];
    this.currentSheetProcedures = Array.isArray(sheet.procedures) ? [...sheet.procedures] : [];
    this.currentSheetExercises = Array.isArray(sheet.exercises) ? [...sheet.exercises] : [];

    this.updateSheetPickerPreview('modality', this.currentSheetModalities);
    this.updateSheetPickerPreview('procedure', this.currentSheetProcedures);
    this.updateSheetPickerPreview('exercise', this.currentSheetExercises);
  }

  renderCategoryChips(category, containerId, selectedList = []) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const rawOptions = db.getClinicalOptions(category);
    const options = this.app?.customSelectManager?.getSortedClinicalOptionsByUsage
      ? this.app.customSelectManager.getSortedClinicalOptionsByUsage(category, rawOptions)
      : rawOptions;
    const iconMap = {
      modality: 'fa-solid fa-bolt-lightning',
      procedure: 'fa-solid fa-hand-holding-hand',
      exercise: 'fa-solid fa-person-running'
    };
    const defaultIcon = iconMap[category] || 'fa-solid fa-circle-check';
    const isEdit = Boolean(this.chipsEditMode[category]);

    let html = options.map(opt => {
      const isSelected = selectedList.includes(opt);
      const editClass = isEdit ? 'in-edit-mode' : '';
      const safeOpt = escapeHTML(opt);
      const safeCat = escapeHTML(category);
      const deleteIconHtml = isEdit
        ? `<span class="chip-delete-tag" data-action="delete-option" data-category="${safeCat}" data-option="${safeOpt}" title="حذف هذا الزر"><i class="fa-solid fa-circle-xmark"></i></span>`
        : '';

      return `
        <button type="button" class="chip-choice sheet-chip ${isSelected ? 'selected' : ''} ${editClass}" data-group="${safeCat}" data-val="${safeOpt}">
          <i class="${defaultIcon}"></i> <span>${safeOpt}</span>
          ${deleteIconHtml}
        </button>
      `;
    }).join('');

    if (isEdit) {
      const addLabels = {
        modality: 'إضافة جهاز جديد',
        procedure: 'إضافة إجراء جديد',
        exercise: 'إضافة تمرين جديد'
      };
      html += `
        <button type="button" class="chip-add-new-btn" data-action="add-option" data-category="${category}">
          <i class="fa-solid fa-plus"></i> <span>${addLabels[category] || 'إضافة جديد'}</span>
        </button>
      `;
    }

    container.innerHTML = html;
  }

  async deleteOptionDirect(category, optionName) {
    const user = auth.getCurrentUser();
    if (!RolesManager.canManageUsers(user)) return;

    const confirmed = await this.app.showConfirm(
      `هل أنت متأكد من حذف زر "${optionName}" نهائياً من قائمة الأطباء؟`,
      'حذف زر دائم'
    );
    if (confirmed) {
      await db.deleteClinicalOption(category, optionName);
      const containerMap = {
        modality: 'sheet-modalities-container',
        procedure: 'sheet-procedures-container',
        exercise: 'sheet-exercises-container'
      };
      const curSelected = Array.from(document.querySelectorAll(`#${containerMap[category]} .sheet-chip.selected`))
        .map(b => b.getAttribute('data-val'))
        .filter(v => v !== optionName);

      this.renderCategoryChips(category, containerMap[category], curSelected);
      this.app.showToast(`تم حذف زر "${optionName}" بنجاح`);
      await db.logAudit('حذف زر سريري', `حذف زر ${optionName} من قسم ${category}`, user);
    }
  }

  openAddOptionModal(category) {
    const user = auth.getCurrentUser();
    if (!RolesManager.canManageUsers(user)) {
      this.app.showAlert('إضافة الأزرار الدائمة متاح لمدير المركز فقط.', 'صلاحية المدير');
      return;
    }

    const titles = {
      modality: 'إضافة جهاز فيزيائي جديد',
      procedure: 'إضافة إجراء / علاج يدوي جديد',
      exercise: 'إضافة تمرين علاجي جديد'
    };

    document.getElementById('opt-target-category').value = category;
    document.getElementById('modal-opt-title').innerHTML = `<i class="fa-solid fa-circle-plus"></i> ${titles[category] || 'إضافة زر جديد'}`;
    document.getElementById('opt-new-name').value = '';
    this.app.openModal('modal-add-clinical-option');
  }

  async handleSaveNewOption(e) {
    e.preventDefault();
    const category = document.getElementById('opt-target-category').value;
    const nameInput = document.getElementById('opt-new-name');
    const name = nameInput.value.trim();

    if (!name) {
      await this.app.showAlert('يرجى كتابة اسم الزر الجديد أولاً قبل الحفظ.', 'بيانات مطلوبة', 'warning');
      nameInput?.focus();
      return;
    }
    if (!category) return;

    await db.addClinicalOption(category, name);
    const containerMap = {
      modality: 'sheet-modalities-container',
      procedure: 'sheet-procedures-container',
      exercise: 'sheet-exercises-container'
    };

    const curSelected = Array.from(document.querySelectorAll(`#${containerMap[category]} .sheet-chip.selected`)).map(b => b.getAttribute('data-val'));
    curSelected.push(name);
    this.renderCategoryChips(category, containerMap[category], curSelected);

    this.app.closeModal('modal-add-clinical-option');
    this.app.showToast(`تمت إضافة زر "${name}" بنجاح`);
    await db.logAudit('إضافة زر سريري', `إضافة زر ${name} في قسم ${category}`, auth.getCurrentUser());
  }

  // ================= Patient Sessions History Modal (Timeline Cards) =================
  renderPatientSessionsHistoryModal(targetPatient = null, targetSessions = null) {
    const p = targetPatient || this.activeSessionsModalPatient || this.currentSheetPatient;
    if (!p) return;
    const sessions = targetSessions !== null ? targetSessions : (this.activeSessionsModalSessions || this.currentPatientSessions || []);
    const currentUser = (typeof auth !== 'undefined' && auth.getCurrentUser) ? auth.getCurrentUser() : null;
    const canDelete = RolesManager.canDelete(currentUser);

    const nameEl = document.getElementById('modal-p-sess-patient-name');
    if (nameEl) nameEl.textContent = p.name;
    
    const therapySessions = sessions.filter(s => s.entryType !== 'examination');
    const examCount = sessions.length - therapySessions.length;

    const countEl = document.getElementById('modal-p-sess-total-badge');
    if (countEl) {
      if (examCount > 0 && therapySessions.length > 0) {
        countEl.textContent = `${toArabicDigits(therapySessions.length)} جلسة علاجية • ${toArabicDigits(examCount)} كشف`;
      } else if (examCount > 0) {
        countEl.textContent = `${toArabicDigits(examCount)} كشف طبي`;
      } else {
        countEl.textContent = `${toArabicDigits(therapySessions.length)} جلسة`;
      }
    }

    const listEl = document.getElementById('modal-p-sess-list');
    if (!listEl) return;

    if (sessions.length === 0) {
      listEl.innerHTML = `
        <div class="stc-empty-box">
          <i class="fa-solid fa-calendar-xmark"></i>
          <h4>لا توجد حركات مسجلة لهذا المريض بعد</h4>
          <p>يتم تسجيل حضور الجلسات والكشوفات من شاشة "تسجيل الجلسات" اليومية</p>
        </div>
      `;
    } else {
      const approvedTotal = parseInt(p.approvedSessions, 10) || 12;
      const hasExplicitRenewal = Boolean(p.lastRenewalDate || (Array.isArray(p.approvalCycles) && p.approvalCycles.length > 1));
      const seqMap = sequencePatientSessionsChronologically(sessions, approvedTotal, {
        currentApprovalStartDate: hasExplicitRenewal ? p.currentApprovalStartDate : '',
        approvalCycles: hasExplicitRenewal ? p.approvalCycles : null
      });

      listEl.innerHTML = sessions.map((s, idx) => {
        const isExam = (s.entryType === 'examination');
        const isHome = Boolean(s.isHomeVisit || s.visitType === 'home');

        let sessionTitleText = '';
        let titleIcon = 'fa-solid fa-calendar-check';
        let avatarClass = 'session';

        if (isExam) {
          sessionTitleText = 'كشف واستشارة';
          titleIcon = 'fa-solid fa-stethoscope';
          avatarClass = 'exam';
        } else {
          const seqInfo = seqMap.get(s.id);
          const sessNum = seqInfo?.sessionNumber || s.sessionNumber || 1;
          const cycleNum = seqInfo?.cycleNumber || s.cycleNumber || 1;
          const cycleSuffix = cycleNum > 1 ? ` (دورة ${toArabicDigits(cycleNum)})` : '';

          if (isHome) {
            sessionTitleText = `زيارة منزلية #${toArabicDigits(sessNum)}${cycleSuffix}`;
            titleIcon = 'fa-solid fa-house-chimney-medical';
            avatarClass = 'home-visit';
          } else {
            sessionTitleText = `الجلسة #${toArabicDigits(sessNum)}${cycleSuffix}`;
            titleIcon = 'fa-solid fa-calendar-check';
            avatarClass = 'session';
          }
        }

        const isLatest = (idx === 0);

        let billingBadge = '';
        const safeAmount = formatCurrencyArabic(s.amountPaid || 0);
        if (s.payType === 'cash') {
          billingBadge = `<span class="pc-billing-tag pc-badge-cash"><i class="fa-solid fa-money-bill-wave"></i> نقدي (${safeAmount})</span>`;
        } else if (s.contractType === 'direct') {
          billingBadge = `<span class="pc-billing-tag pc-badge-direct" title="${escapeHTML(s.insuranceName || 'تأمين')}"><i class="fa-solid fa-file-contract"></i> ${escapeHTML(s.insuranceName || 'تأمين')} (مباشر) • ${safeAmount}</span>`;
        } else {
          billingBadge = `<span class="pc-billing-tag pc-badge-indirect" title="${escapeHTML(s.insuranceName || 'تأمين')}"><i class="fa-solid fa-handshake"></i> ${escapeHTML(s.insuranceName || 'تأمين')} (غير مباشر) • ${safeAmount}</span>`;
        }

        let dateLabel = s.date;
        try {
          const iso = toISODate(s.date) || s.date;
          const d = new Date(iso + 'T00:00:00');
          if (!isNaN(d.getTime())) {
            const days = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
            dateLabel = `${days[d.getDay()]} ${toArabicDate(iso)}`;
          }
        } catch (e) {}

        const partsText = isExam
          ? 'فحص وتقييم سريري'
          : (Array.isArray(s.bodyParts) ? s.bodyParts.join(' ▪ ') : (s.bodyParts || 'غير محدد').replace(/ • /g, ' ▪ ').replace(/، /g, ' ▪ '));

        const safeDoc = escapeHTML(formatDoctorName(s.doctor));

        return `
          <div class="hero-styled-card hero-patient-card session-timeline-card ${isLatest ? 'is-latest' : ''}" data-session-id="${escapeHTML(s.id)}">
            <!-- 1. Header: Session Title & Icon on Right, Billing Capsule on Left -->
            <div class="pc-row-name-company">
              <div class="pc-name-avatar-wrap">
                <span class="pc-avatar-icon ${avatarClass}">
                  <i class="${titleIcon}"></i>
                </span>
                <span class="pc-name-title">${sessionTitleText}</span>
                ${isLatest ? `<span class="badge badge-success session-latest-badge"><i class="fa-solid fa-sparkles"></i> الأحدث</span>` : ''}
              </div>
              <div class="pc-billing-wrap">
                ${billingBadge}
              </div>
            </div>

            <!-- 2. Demographics Line: Date, Time, Doctor, Special indicator -->
            <div class="pc-demographics-line">
              <span class="pc-demo-item"><i class="fa-regular fa-calendar text-primary"></i> <span>${toArabicDigits(dateLabel)}</span></span>
              ${s.recordedAt ? `
                <span class="pc-demo-sep">•</span>
                <span class="pc-demo-item"><i class="fa-regular fa-clock"></i> <span>${toArabicDigits(s.recordedAt)}</span></span>
              ` : ''}
              <span class="pc-demo-sep">•</span>
              <span class="pc-demo-item"><i class="fa-solid fa-user-doctor text-primary"></i> <span>${safeDoc}</span></span>
              ${(!isExam && (s.isSpecial || s.sessionPricingType === "special")) ? `
                <span class="pc-demo-sep">•</span>
                <span class="pc-demo-item" style="color: #f59e0b; font-weight: 800;"><i class="fa-solid fa-star"></i> <span>خاصة</span></span>
              ` : ''}
            </div>

            <!-- 3. Diagnosis / Treated Area Presentation: Clean Condition Strip -->
            <div class="pc-condition-strip">
              <i class="${isExam ? 'fa-solid fa-stethoscope' : 'fa-solid fa-bone'}"></i>
              <span class="pc-condition-text">${escapeHTML(partsText)}</span>
            </div>

            ${getCleanSessionNotes(s.notes) ? `
              <div class="pc-condition-strip" style="background: rgba(255, 255, 255, 0.02); font-size: 0.78rem;">
                <i class="fa-regular fa-comment-dots" style="color: var(--text-muted);"></i>
                <span class="pc-condition-text" style="color: var(--text-muted);">${escapeHTML(getCleanSessionNotes(s.notes))}</span>
              </div>
            ` : ''}

            <!-- 4. Utility Actions Row: Recorder on Right, Safe Delete on Left -->
            <div class="pc-footer-row pc-utility-row">
              <div class="pc-utility-info">
                <span class="stc-recorded-by"><i class="fa-solid fa-user-check"></i> المسجل: ${escapeHTML(s.recordedBy || 'موظف الاستقبال')}</span>
              </div>

              ${canDelete ? `
                <div class="pc-utility-danger">
                  <button type="button" class="btn-pc-squircle btn-pc-del btn-delete-history-session" onclick="patientsManager.deletePatientSession('${escapeHTML(s.id)}')" title="حذف هذه الجلسة" aria-label="حذف هذه الجلسة">
                    <i class="fa-solid fa-trash-can"></i>
                  </button>
                </div>
              ` : ''}
            </div>
          </div>
        `;
      }).join('');
    }
  }

  async openPatientSessionsModal(patientId = null) {
    if (patientId) {
      this.openedFromDocs = true;
      this.activeDocsPatientId = patientId;
      this.app.closeModal('modal-patient-docs', { skipHistory: true });

      let p = this.patients.find(item => item.id === patientId);
      if (!p && db && typeof db.getPatient === 'function') {
        try { p = await db.getPatient(patientId); } catch (_) {}
      }
      if (!p) return;

      this.activeSessionsModalPatient = p;
      this.activeSessionsModalSessions = [];

      this.renderPatientSessionsHistoryModal(p, []);
      this.app.openModal('modal-patient-sessions-history', { noSlide: true, alreadyInHistory: true });

      try {
        const fresh = await db.getSessionsForPatient(p.id, false, p.name);
        this.activeSessionsModalSessions = Array.isArray(fresh) ? fresh : [];
        this.sortSessionsList(this.activeSessionsModalSessions);
        this.renderPatientSessionsHistoryModal(p, this.activeSessionsModalSessions);
      } catch (err) {
        console.error('Failed to load sessions for history modal:', err);
      }
      return;
    }

    if (!this.currentSheetPatient) return;
    this.activeSessionsModalPatient = this.currentSheetPatient;
    this.activeSessionsModalSessions = this.currentPatientSessions || [];
    this.renderPatientSessionsHistoryModal(this.currentSheetPatient, this.currentPatientSessions);
    this.app.openModal('modal-patient-sessions-history');

    // Background verification to ensure no stale data in memory/IDB
    const p = this.currentSheetPatient;
    if (p && p.id && db && typeof db.getSessionsForPatient === 'function') {
      db.getSessionsForPatient(p.id, false, p.name).then(fresh => {
        if (this.currentSheetPatient && this.currentSheetPatient.id === p.id && Array.isArray(fresh)) {
          const prevLen = (this.currentPatientSessions || []).length;
          this.currentPatientSessions = fresh;
          this.sortCurrentPatientSessions();
          this.updatePatientSheetSessionState();
          if (prevLen !== fresh.length) {
            this.renderPatientSessionsHistoryModal(this.currentSheetPatient, this.currentPatientSessions);
          }
        }
      }).catch(() => {});
    }
  }

  printCurrentSheet() {
    if (this._isPrinting) return;
    this._isPrinting = true;
    setTimeout(() => { this._isPrinting = false; }, 800);

    const currentUser = auth.getCurrentUser();
    if (!RolesManager.canPrintSheet(currentUser)) {
      this.app.showAlert('عفواً، طباعة وحفظ الشيت الطبي متاح لإدارة المركز فقط.', 'صلاحية الطباعة');
      return;
    }

    if (!this.currentSheetPatient) {
      this.app.showAlert('يرجى فتح شيت المريض أولاً قبل الطباعة.', 'تنبيه', 'warning');
      return;
    }

    const p = this.currentSheetPatient;
    const sheet = p.clinicalSheet || {};

    // 1. Fill Printable Template
    const now = new Date().toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' });
    const today = toArabicDigits(new Date().toLocaleDateString('ar-EG-u-nu-latn'));
    document.getElementById('print-sheet-meta').textContent = `تاريخ ووقت الطباعة: ${toArabicDigits(today)} ${toArabicDigits(now)}`;

    document.getElementById('p-print-name').textContent = p.name || '';
    document.getElementById('p-print-age').textContent = p.age ? `${toArabicDigits(p.age)} سنة` : '-';
    document.getElementById('p-print-phone').textContent = p.phone ? toArabicDigits(p.phone) : '-';
    const printDocRes = this.resolvePatientActiveDoctor(p, this.currentPatientSessions);
    let printDoctorText = '-';
    if (printDocRes.type === 'treating') {
      printDoctorText = printDocRes.doctorName;
      if (printDocRes.examiningDoctor && printDocRes.examiningDoctor !== printDocRes.doctorName) {
        printDoctorText += ` (كشف: ${printDocRes.examiningDoctor})`;
      }
    } else if (printDocRes.type === 'examination') {
      printDoctorText = `${printDocRes.doctorName} (كشف طبي)`;
    } else if (p.doctor) {
      printDoctorText = formatDoctorName(p.doctor);
    }
    document.getElementById('p-print-doctor').textContent = printDoctorText;
    document.getElementById('p-print-billing').textContent = (p.billing === 'cash' || p.payType === 'cash')
      ? 'سداد نقدي' 
      : `${p.insuranceCompany || p.insuranceName || 'تأمين'} (${p.contractType === 'direct' ? 'تعاقد مباشر' : 'تعاقد غير مباشر'})`;

    // 2. Diagnosis
    const printedArea = (Array.isArray(sheet.bodyParts) && sheet.bodyParts.length > 0)
      ? sheet.bodyParts.join('، ')
      : (sheet.affectedArea || 'غير محدد');
    document.getElementById('p-print-diagnosis').textContent = 
      `${sheet.diagnosis || 'لم يحدد'} | العضو/المنطقة: ${printedArea}`;

    // 3. Modalities
    const mods = [...(sheet.modalities || [])];
    if (sheet.customModalities) mods.push(sheet.customModalities);
    document.getElementById('p-print-modalities').textContent = mods.length > 0 ? toArabicDigits(mods.join(' • ')) : 'لا توجد أجهزة مقررة';

    // 4. Procedures
    const procs = [...(sheet.procedures || [])];
    if (sheet.customProcedures) procs.push(sheet.customProcedures);
    document.getElementById('p-print-procedures').textContent = procs.length > 0 ? toArabicDigits(procs.join(' • ')) : 'لا توجد إجراءات يدوية مقررة';

    // 5. Exercises
    const exList = [...(sheet.exercises || [])];
    document.getElementById('p-print-exercises').textContent = exList.length > 0 ? toArabicDigits(exList.join(' • ')) : 'لا توجد تمارين محددة';
    document.getElementById('p-print-exercise-details').textContent = sheet.exerciseDetails ? `التفاصيل: ${toArabicDigits(sheet.exerciseDetails)}` : '';

    // 6. Plan & Notes
    const planText = sheet.plannedSessions ? `الخطة: ${toArabicDigits(sheet.plannedSessions)} | ` : '';
    document.getElementById('p-print-notes').textContent = `${planText}${toArabicDigits(sheet.doctorNotes || 'لا توجد ملاحظات إضافية')}`;

    // 3. Activate print class and trigger print with layout stabilization
    const printEl = document.getElementById('printable-patient-sheet');
    if (printEl) printEl.style.display = 'block';
    document.body.classList.add('printing-sheet');

    setTimeout(() => {
      window.print();
      const cleanPrintClass = () => {
        document.body.classList.remove('printing-sheet');
        if (printEl) printEl.style.display = 'none';
        window.removeEventListener('afterprint', cleanPrintClass);
      };
      window.addEventListener('afterprint', cleanPrintClass, { once: true });
      setTimeout(cleanPrintClass, 3000);
    }, 150);
  }


  async deletePatientSession(sessionId) {
    const currentUser = auth.getCurrentUser();
    if (!RolesManager.canDelete(currentUser)) {
      this.app.showAlert('عفواً، حذف الجلسات متاح للإدارة والاستقبال فقط.', 'صلاحية غير كافية', 'warning');
      return;
    }

    const s = (await db.getSessionById(sessionId)) || (this.currentPatientSessions || []).find(x => x.id === sessionId) || (this.activeSessionsModalSessions || []).find(x => x.id === sessionId);
    const itemLabel = (s?.isHomeVisit || s?.visitType === 'home') ? 'الزيارة المنزلية' : (s?.entryType === 'examination' ? 'الكشف' : 'الجلسة');
    const dateLabel = s?.date ? ` بتاريخ ${s.date}` : '';
    const patientName = this.currentSheetPatient?.name || this.activeSessionsModalPatient?.name || '';

    const confirmed = await this.app.showConfirm(
      `هل أنت متأكد من حذف ${itemLabel}${dateLabel} للمريض (${patientName})؟`,
      `تأكيد حذف ${itemLabel}`
    );

    if (!confirmed) return;

    try {
      await db.deleteSession(sessionId);
      await db.logAudit(`حذف ${itemLabel}`, `حذف ${itemLabel} للمريض ${patientName} برقم ${sessionId}`, currentUser);
      this.app.showToast(`تم حذف ${itemLabel} بنجاح`);

      if (this.currentSheetPatient) {
        this.handleLocalSessionChange('deleted', sessionId);
      } else if (this.activeSessionsModalPatient) {
        this.activeSessionsModalSessions = (this.activeSessionsModalSessions || []).filter(item => item.id !== sessionId);
        this.renderPatientSessionsHistoryModal(this.activeSessionsModalPatient, this.activeSessionsModalSessions);
      }

      if (this.app?.doctorDashboardManager && typeof this.app.doctorDashboardManager.handleLocalSessionChange === 'function') {
        this.app.doctorDashboardManager.handleLocalSessionChange('deleted', sessionId);
      } else if (this.app?.doctorDashboardManager && typeof this.app.doctorDashboardManager.render === 'function') {
        this.app.doctorDashboardManager.render(true).catch(() => {});
      }
      if (this.app?.sessionsManager && typeof this.app.sessionsManager.updateHomeVisitsBadge === 'function') {
        this.app.sessionsManager.updateHomeVisitsBadge().catch(() => {});
      }
    } catch (err) {
      console.error('deletePatientSession error:', err);
      this.app.showAlert('تعذر حذف الجلسة: ' + err.message, 'خطأ', 'danger');
    }
  }


}
