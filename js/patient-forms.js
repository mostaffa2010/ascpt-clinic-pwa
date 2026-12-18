import { db } from './db.js';
import { auth } from './auth.js';
import { withOfflineStallGuard } from './offline-queue.js';
import {
  escapeHTML,
  getLocalDateStr,
  sequencePatientSessionsChronologically,
  toEnglishDigits,
  toArabicDigits,
  toArabicDate,
  toISODate,
  formatDoctorName
} from './utils.js';

// =========================================================================
// ASCPT Clinic PWA — Patient Forms, Registration & Approval Lifecycle Module
// Dedicated Manager for Add/Edit Patient Modals, Insurance Networks,
// Approval Cycle Renewals, Rollbacks, and Form Validation
// =========================================================================

export class PatientFormsManager {
  constructor(patientsManager) {
    this.patientsManager = patientsManager;
    this.app = patientsManager?.app || window.app;

    // Forms & Lifecycle state
    this.insEditMode = false;
    this.currentContractType = "direct";
    this.newlyAddedPatientId = null;
    this.pendingPromptPatientId = null;
    this.editingFromSheet = false;
    this._listenersAttached = false;
  }

  get patients() {
    return this.patientsManager?.patients || [];
  }

  set patients(val) {
    if (this.patientsManager) this.patientsManager.patients = val;
  }

  get selectedPatientBodyParts() {
    return this.patientsManager?.selectedPatientBodyParts || [];
  }

  set selectedPatientBodyParts(val) {
    if (this.patientsManager) this.patientsManager.selectedPatientBodyParts = val;
  }

  get currentSheetPatient() {
    return this.patientsManager?.currentSheetPatient || null;
  }

  get activePatientSheetId() {
    return this.currentSheetPatient?.id || null;
  }

  get openedFromDocs() {
    return this.patientsManager?.openedFromDocs || false;
  }

  set openedFromDocs(val) {
    if (this.patientsManager) this.patientsManager.openedFromDocs = val;
  }

  get activeDocsPatientId() {
    return this.patientsManager?.activeDocsPatientId || null;
  }

  set activeDocsPatientId(val) {
    if (this.patientsManager) this.patientsManager.activeDocsPatientId = val;
  }

  getPatientBodyParts(patient) {
    return this.patientsManager?.getPatientBodyParts(patient) || [];
  }

  renderPatientModalProgramsList(selectedProgram) {
    return this.patientsManager?.renderPatientModalProgramsList(selectedProgram);
  }

  renderPatients() {
    return this.patientsManager?.renderPatients();
  }

  renderFilterPickerCounts() {
    return this.patientsManager?.renderFilterPickerCounts();
  }

  updatePaginationBar() {
    return this.patientsManager?.updatePaginationBar();
  }

  updateTotalCountBadge() {
    return this.patientsManager?.updateTotalCountBadge();
  }

  updatePatientBodyAreaVisibility(prog) {
    return this.patientsManager?.updatePatientBodyAreaVisibility(prog);
  }

  applyPatientProgramDefaultBodyParts(prog) {
    return this.patientsManager?.applyPatientProgramDefaultBodyParts(prog);
  }

  updatePatientBodyPartsPreview(parts) {
    return this.patientsManager?.updatePatientBodyPartsPreview(parts);
  }

  createPatientCardElement(patient) {
    return this.patientsManager?.createPatientCardElement(patient);
  }

  openPatientSheet(id, fallback) {
    return this.patientsManager?.openPatientSheet(id, fallback);
  }

  setupEventListeners() {
    if (this._listenersAttached) return;
    this._listenersAttached = true;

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
          // Changing the program replaces the parts with its defaults (cleared when it has none).
          this.applyPatientProgramDefaultBodyParts(e.target.value);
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

    // Real-time phone input digits filter
    const phoneInp = document.getElementById('p-phone');
    if (phoneInp) {
      phoneInp.addEventListener('input', (e) => {
        e.target.value = toEnglishDigits(e.target.value).replace(/[^0-9]/g, '');
      });
    }

    // Patient Form Submit
    const formPatient = document.getElementById('form-patient');
    if (formPatient) {
      formPatient.addEventListener('submit', (e) => this.handleSavePatient(e));
    }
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
        feedback.innerHTML = '<i class="fa-solid fa-circle-check" style="margin-top: 2px;"></i> <span>رقم موبايل مصري صحيح ومكتمل (11 رقماً).</span>';
      }
      return true;
    } else {
      phoneInput.classList.remove('input-success');
      phoneInput.classList.add('input-error');
      let whatIsWrong = '';
      let whatToDo = 'اكتب 11 رقماً يبدأ بأحد شبكات المحمول المصرية (010، 011، 012، 015).';

      if (!val.startsWith('01')) {
        whatIsWrong = 'الرقم لا يبدأ بـ 01.';
      } else if (val.length >= 3 && !/^01[0125]/.test(val)) {
        whatIsWrong = `كود الشبكة (${toArabicDigits(val.slice(0, 3))}) غير معروف.`;
      } else if (val.length < 11) {
        whatIsWrong = `الرقم ناقص (${toArabicDigits(val.length)} أرقام فقط من 11).`;
      } else if (val.length > 11) {
        whatIsWrong = `الرقم زائد عن 11 رقماً (${toArabicDigits(val.length)} رقماً).`;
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
    this.applyPatientProgramDefaultBodyParts('regular');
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
    if (initialParts.length === 0) {
      this.applyPatientProgramDefaultBodyParts(pProg);
    }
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
      await this.app.showAlert('يرجى إدخال سن صحيح للمريض (بين 1 و 120 سنة).', 'خطأ في السن', 'warning');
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
        whatIsWrong = `الرقم المدخل (${toArabicDigits(cleanPhone)}) لا يبدأ بـ 01.`;
      } else if (cleanPhone.length !== 11) {
        whatIsWrong = `عدد أرقام الهاتف الحالي (${toArabicDigits(cleanPhone.length)} أرقام) والمطلوب 11 رقماً.`;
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
      let mergedPatientRecord;
      if (existingIdx !== -1) {
        mergedPatientRecord = { ...this.patients[existingIdx], ...patientData };
        this.patients[existingIdx] = mergedPatientRecord;
      } else {
        mergedPatientRecord = { ...patientData };
        this.patients.unshift(mergedPatientRecord);
      }

      if (this.currentSheetPatient && this.currentSheetPatient.id === savedId) {
        if (this.patientsManager) {
          this.patientsManager.currentSheetPatient = { ...this.currentSheetPatient, ...mergedPatientRecord };
          if (this.app?.currentView === 'patient-sheet' || this.app?.currentView === 'sheet') {
            this.patientsManager.sheetManager?.refreshOpenSheetFromPatient?.(this.patientsManager.currentSheetPatient);
          }
        }
      }

      if (this.app?.currentView === 'patients') {
        const mobileContainer = document.getElementById('patients-mobile-cards');
        const existingCard = mobileContainer?.querySelector(`.patient-card[data-patient-id="${savedId}"]`);
        if (existingCard) {
          const newCardEl = this.createPatientCardElement(mergedPatientRecord);
          if (newCardEl) existingCard.replaceWith(newCardEl);
        } else if (isNew && mobileContainer && !mobileContainer.querySelector('.empty-state-box')) {
          const newCardEl = this.createPatientCardElement(mergedPatientRecord);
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
      `هل أنت متأكد من بدء دورة جديدة للمريض (${patient.name})؟\n\nسيتم إنهاء الدورة السابقة واحتساب الجلسات القادمة من الجلسة رقم 1 لهذا الجواب الجديد.`,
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

      const { clinicalSheet: _omitRenewalSheet, ...patientWithoutSheet } = patient;
      await db.savePatient({ ...patientWithoutSheet, ...updates }, currentUser);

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
          ...updates,
          approvedSessions: newSessions,
          currentApprovalStartDate: renewDate
        };
      }
      this.updateTotalCountBadge();
      this.renderFilterPickerCounts();
      if (this.app?.currentView === 'patients') {
        this.renderPatients();
      }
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
      const { clinicalSheet: _omitRollbackSheet, ...patientBaseForRollback } = patient;
      const updatedPatient = { ...patientBaseForRollback, ...updates };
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
      if (this.app?.currentView === 'patients') {
        this.renderPatients();
      }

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


}
