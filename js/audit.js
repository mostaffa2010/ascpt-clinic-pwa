// ========================================================
// ASCPT - Staff User Management & Audit Trail Module
// Production Architecture: Exclusively Server-Controlled via Backend Admin SDK
// Endpoint: /api/admin/users
// ========================================================

import { firebaseAuth } from './firebase-init.js';
import { db } from './db.js';
import { auth } from './auth.js';
import { CLINIC_CONFIG } from './clinic-config.js';
import { RolesManager } from './roles.js';
import { escapeHTML, compressClinicLogo, initStackDeck, getShiftLabel, cleanDoctorName, formatDoctorName, toArabicDigits, toEnglishDigits, formatArabicNumber, toArabicDate, toISODate } from './utils.js';

export class AuditAndAdminManager {
  constructor(app) {
    this.app = app;
    this.users = [];
    this.auditLogs = [];
    this.currentAuditDate = null;
    this.hasMoreAudit = false;
    this.isLoadingMoreAudit = false;
    this.PAGE_SIZE = 10;
    this._eventsBound = false;
    this.bindEvents();
  }

  async init() {
    this.bindEvents();
    const curUser = auth.getCurrentUser();
    // Phase 2: Lazy loading - only fetch users and audit logs if admin view is currently active
    if (curUser && curUser.role === 'admin') {
      if (this.app?.currentView === 'admin') {
        await this.loadUsers();
        await this.loadClinicalPrograms();
        await this.loadAuditLogs();
        this.populateClinicSettingsForm();
      }
    }
  }

  bindEvents() {
    if (this._eventsBound) return;
    this._eventsBound = true;

    const formClinicSettings = document.getElementById('form-clinic-settings');
    if (formClinicSettings) {
      formClinicSettings.addEventListener('submit', (e) => this.handleSaveClinicSettings(e));
    }

    const btnUploadLogo = document.getElementById('btn-upload-clinic-logo');
    const logoFileInput = document.getElementById('clinic-logo-file-input');
    const btnRemoveLogo = document.getElementById('btn-remove-clinic-logo');
    const logoPreviewImg = document.getElementById('clinic-logo-preview-img');
    const logoPlaceholder = document.getElementById('clinic-logo-placeholder');
    const logoInp = document.getElementById('clinic-setting-logo-url');

    btnUploadLogo?.addEventListener('click', () => {
      logoFileInput?.click();
    });

    logoFileInput?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const dataUrl = await compressClinicLogo(file);
        if (logoInp) logoInp.value = dataUrl;
        if (logoPreviewImg) {
          logoPreviewImg.src = dataUrl;
          logoPreviewImg.classList.remove('d-none');
        }
        if (logoPlaceholder) logoPlaceholder.classList.add('d-none');
        if (btnRemoveLogo) btnRemoveLogo.classList.remove('d-none');
        if (typeof this.app?.showToast === 'function') {
          this.app.showToast('تم تحميل صورة الشعار بنجاح ✓ اضغط حفظ لتطبيقها');
        }
      } catch (err) {
        console.error('Logo compression error:', err);
        if (typeof this.app?.showAlert === 'function') {
          await this.app.showAlert('تعذر معالجة صورة الشعار: ' + err.message, 'خطأ في الصورة', 'danger');
        }
      } finally {
        e.target.value = '';
      }
    });

    btnRemoveLogo?.addEventListener('click', () => {
      if (logoInp) logoInp.value = '';
      if (logoPreviewImg) {
        logoPreviewImg.src = '';
        logoPreviewImg.classList.add('d-none');
      }
      if (logoPlaceholder) logoPlaceholder.classList.remove('d-none');
      if (btnRemoveLogo) btnRemoveLogo.classList.add('d-none');
    });

    const formAddUser = document.getElementById('form-add-user');
    if (formAddUser) {
      formAddUser.addEventListener('submit', (e) => this.handleAddUser(e));
    }

    const roleSelect = document.getElementById('newuser-role');
    const shiftGroup = document.getElementById('form-group-newuser-shift');
    const ratesGroup = document.getElementById('form-group-newuser-rates');
    if (roleSelect) {
      const toggleDoctorFields = () => {
        const isDoc = (roleSelect.value === 'doctor');
        if (shiftGroup) shiftGroup.style.display = isDoc ? 'block' : 'none';
        if (ratesGroup) ratesGroup.style.display = isDoc ? 'block' : 'none';
      };
      roleSelect.addEventListener('change', toggleDoctorFields);
      toggleDoctorFields();
    }

    const newUserCanExamine = document.getElementById('newuser-can-examine');
    const newUserExamRateWrap = document.getElementById('newuser-examination-rate-wrap');
    newUserCanExamine?.addEventListener('change', () => {
      newUserExamRateWrap?.classList.toggle('d-none', !newUserCanExamine.checked);
    });

    const shiftCanExamine = document.getElementById('shift-modal-can-examine');
    const shiftExamRateWrap = document.getElementById('shift-modal-examination-rate-wrap');
    shiftCanExamine?.addEventListener('change', () => {
      shiftExamRateWrap?.classList.toggle('d-none', !shiftCanExamine.checked);
    });

    document.getElementById('btn-save-doctor-shift')?.addEventListener('click', () => {
      this.handleSaveDoctorShift();
    });

    const handleStaffAction = async (e) => {
      const btnShift = e.target.closest('.btn-change-doctor-shift');
      if (btnShift) {
        e.preventDefault();
        e.stopPropagation();
        try {
          const userId = btnShift.getAttribute('data-user-id') || '';
          const userName = btnShift.getAttribute('data-user-name') || '';
          const currentShift = btnShift.getAttribute('data-current-shift') || 'sat_mon_wed';
          const regRate = parseFloat(btnShift.getAttribute('data-regular-rate')) || 0;
          const scolRate = parseFloat(btnShift.getAttribute('data-scoliosis-rate')) || 0;
          const hemiRate = parseFloat(btnShift.getAttribute('data-hemiplegia-rate')) || 0;
          const quadRate = parseFloat(btnShift.getAttribute('data-quadriplegia-rate') || btnShift.getAttribute('data-pediatric-rate')) || 0;
          const seniority = btnShift.getAttribute('data-seniority') || 'junior';
          const specRate = parseFloat(btnShift.getAttribute('data-special-rate')) || 0;
          this.openChangeShiftModal(userId, userName, currentShift, regRate, scolRate, hemiRate, quadRate, seniority, specRate);
        } catch (err) {
          console.error('Error opening shift modal:', err);
          this.app?.showAlert?.('تعذر فتح نافذة التعديل: ' + err.message, 'خطأ', 'danger');
        }
        return;
      }

      const btnDelete = e.target.closest('.btn-delete-user');
      if (btnDelete) {
        e.preventDefault();
        e.stopPropagation();
        const userId = btnDelete.getAttribute('data-user-id');
        const userName = btnDelete.getAttribute('data-user-name');
        await this.deleteUser(userId, userName);
        return;
      }

      const btnPass = e.target.closest('.btn-reset-password');
      if (btnPass) {
        e.preventDefault();
        e.stopPropagation();
        const userId = btnPass.getAttribute('data-user-id');
        const userName = btnPass.getAttribute('data-user-name');
        await this.resetUserPassword(userId, userName);
        return;
      }
    };

    document.getElementById('card-admin-staff-list')?.addEventListener('click', handleStaffAction);
    document.addEventListener('click', (e) => {
      if (e.target.closest('.btn-change-doctor-shift, .btn-delete-user, .btn-reset-password')) {
        handleStaffAction(e);
      }
    });

    document.getElementById('btn-admin-add-program')?.addEventListener('click', () => {
      this.openProgramModal();
    });

    document.getElementById('btn-save-admin-program')?.addEventListener('click', () => {
      this.handleSaveProgram();
    });

    // Default body parts for the treatment program (applied automatically in sessions and sheets)
    document.getElementById('btn-open-admin-prog-body-parts')?.addEventListener('click', () => {
      this.app.openMultiPicker({
        category: 'body_parts',
        title: 'الأعضاء الافتراضية للبرنامج العلاجي',
        currentSelected: this.adminProgramDefaultParts || [],
        onConfirm: (selected) => this.updateAdminProgramBodyPartsPreview(selected)
      });
    });

    const progContainer = document.getElementById('admin-programs-cards-container');
    if (progContainer) {
      progContainer.addEventListener('click', async (e) => {
        const btnEdit = e.target.closest('.btn-edit-program');
        if (btnEdit) {
          const progId = btnEdit.getAttribute('data-prog-id');
          const prog = db.getClinicalProgramById(progId);
          if (prog) this.openProgramModal(prog);
          return;
        }

        const btnToggle = e.target.closest('.btn-toggle-program-status');
        if (btnToggle) {
          const progId = btnToggle.getAttribute('data-prog-id');
          const isAct = btnToggle.getAttribute('data-current-active') === 'true';
          await this.toggleProgramStatus(progId, isAct);
          return;
        }

        const btnDel = e.target.closest('.btn-delete-program');
        if (btnDel) {
          const progId = btnDel.getAttribute('data-prog-id');
          await this.deleteProgram(progId);
          return;
        }
      });
    }

    document.querySelectorAll('input[name="newuser-seniority"]').forEach(r => {
      r.addEventListener('change', () => this.renderNewUserProgramRates());
    });

    document.querySelectorAll('input[name="shift-modal-seniority"]').forEach(r => {
      r.addEventListener('change', () => {
        const targetUid = document.getElementById("shift-modal-target-uid")?.value;
        const userObj = this.users?.find(u => u.id === targetUid);
        this.renderShiftModalProgramRates(userObj, {}, true);
      });
    });

    this.renderNewUserProgramRates();

    // Audit Date Filter & Clear Controls
    const auditDateFilter = document.getElementById('audit-date-filter');
    if (auditDateFilter) {
      auditDateFilter.addEventListener('change', () => {
        const isoDate = auditDateFilter.dataset?.isoDate || toISODate(auditDateFilter.value);
        this.handleAuditDateFilter(isoDate);
      });
    }

    document.getElementById('btn-clear-audit-date')?.addEventListener('click', () => {
      this.clearAuditDateFilter();
    });
  }

  async handleAddUser(e) {
    e.preventDefault();
    const currentUser = auth.getCurrentUser();
    if (!RolesManager.canManageUsers(currentUser)) {
      await this.app.showAlert('عذراً، هذه الصلاحية لمدير المركز فقط.', 'تنبيه', 'warning');
      return;
    }

    const nameInput = document.getElementById('newuser-name');
    const emailInput = document.getElementById('newuser-email');
    const passwordInput = document.getElementById('newuser-password');
    const roleInput = document.getElementById('newuser-role');
    const btnSubmit = e.target.querySelector('button[type="submit"]') || document.querySelector('#form-add-user button[type="submit"]');

    const rawName = nameInput?.value?.trim() || "";
    const role = roleInput?.value || "doctor";
    const name = (role === "doctor") ? cleanDoctorName(rawName) : rawName;
    const email = emailInput?.value?.trim().toLowerCase();
    const password = passwordInput?.value;
    const shiftInput = document.getElementById('newuser-shift');
    const shift = (role === 'doctor') ? (shiftInput?.value || 'sat_mon_wed') : null;
    const seniorityLevel = document.querySelector('input[name="newuser-seniority"]:checked')?.value || 'junior';
    const regRateInput = document.getElementById('newuser-regular-rate');
    const scolRateInput = document.getElementById('newuser-scoliosis-rate');
    const hemiRateInput = document.getElementById('newuser-hemiplegia-rate');
    const quadRateInput = document.getElementById('newuser-quadriplegia-rate') || document.getElementById('newuser-pediatric-rate');
    const specRateInput = document.getElementById('newuser-special-rate');
    const regularSessionRate = (role === 'doctor') ? (parseFloat(toEnglishDigits(regRateInput?.value)) || 0) : null;
    const scoliosisRate = (role === 'doctor') ? (parseFloat(toEnglishDigits(scolRateInput?.value)) || 0) : null;
    const hemiplegiaRate = (role === 'doctor') ? (parseFloat(toEnglishDigits(hemiRateInput?.value)) || 0) : null;
    const quadriplegiaRate = (role === 'doctor') ? (parseFloat(toEnglishDigits(quadRateInput?.value)) || 0) : null;
    const pediatricRate = quadriplegiaRate;
    const specialSessionRate = (role === 'doctor') ? (parseFloat(toEnglishDigits(specRateInput?.value)) || 0) : null;
    const canExamineInput = document.getElementById('newuser-can-examine');
    const examRateInput = document.getElementById('newuser-examination-rate');
    const canExamine = (role === 'doctor') ? (canExamineInput?.checked || false) : false;
    const examinationRate = (role === 'doctor' && canExamine) ? (parseFloat(toEnglishDigits(examRateInput?.value)) || 0) : null;

    const customProgramRates = {};
    if (role === 'doctor') {
      const ratesContainer = document.getElementById('newuser-dynamic-rates-container');
      if (ratesContainer) {
        ratesContainer.querySelectorAll('.newuser-prog-rate-input').forEach(inp => {
          const pid = inp.dataset.programId;
          const val = parseFloat(toEnglishDigits(inp.value)) || 0;
          if (pid && val > 0) {
            customProgramRates[pid] = val;
          }
        });
      }
    }

    if (!name || name.length < 2) {
      await this.app.showAlert('يرجى إدخال اسم صحيح للموظف (حرفين على الأقل).', 'بيانات غير مكتملة', 'warning');
      nameInput?.focus();
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!email || !emailRegex.test(email)) {
      await this.app.showAlert('يرجى إدخال بريد إلكتروني صحيح (مثال: staff@clinic.com).', 'بريد إلكتروني غير صالح', 'warning');
      emailInput?.focus();
      return;
    }

    if (!password || password.length < 6) {
      await this.app.showAlert('كلمة المرور يجب ألا تقل عن 6 خانات/أحرف لضمان الأمان.', 'كلمة المرور قصيرة', 'warning');
      passwordInput?.focus();
      return;
    }

    const origBtnHtml = btnSubmit ? btnSubmit.innerHTML : '<i class="fa-solid fa-plus"></i> إنشاء الحساب';
    if (btnSubmit) {
      btnSubmit.disabled = true;
      btnSubmit.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> <span>جاري إنشاء الحساب عبر الخادم...</span>';
    }

    try {
      // 1. Obtain verified Firebase ID Token from currently authenticated Admin
      if (!firebaseAuth.currentUser) {
        throw new Error('جلسة تسجيل الدخول منتهية، يرجى إعادة تسجيل الدخول.');
      }
      const idToken = await firebaseAuth.currentUser.getIdToken(true);

      // 2. Invoke trusted backend serverless endpoint
      const response = await fetch('/api/admin/users', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`
        },
        body: JSON.stringify({ name, email, password, role, shift, seniorityLevel, regularSessionRate, scoliosisRate, hemiplegiaRate, quadriplegiaRate, pediatricRate, specialSessionRate, customProgramRates, canExamine, examinationRate })
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || 'فشل إنشاء الحساب عبر الخادم.');
      }

      // 3. Clear form inputs on verified success
      if (nameInput) nameInput.value = '';
      if (emailInput) emailInput.value = '';
      if (passwordInput) passwordInput.value = '';
      if (canExamineInput) canExamineInput.checked = false;
      if (examRateInput) examRateInput.value = '';
      document.getElementById('newuser-examination-rate-wrap')?.classList.add('d-none');

      this.app.showToast(`تم إنشاء وتوثيق حساب ${name} بنجاح كـ (${RolesManager.getRoleLabel(role)})`);

      // 4. Reload verified users directory and doctor dropdowns & broadcast to all devices
      if (typeof db.bumpUsersSyncVersion === 'function') await db.bumpUsersSyncVersion();
      if (db.invalidateAllCaches) db.invalidateAllCaches();
      await this.app.populateDoctorDropdowns();
      await this.loadUsers();
      await this.loadAuditLogs();
    } catch (err) {
      console.error('User provisioning failed:', err);
      await this.app.showAlert(err.message || 'حدث خطأ أثناء إنشاء الحساب.', 'خطأ في إنشاء الحساب', 'danger');
    } finally {
      if (btnSubmit) {
        btnSubmit.disabled = false;
        btnSubmit.innerHTML = origBtnHtml;
      }
    }
  }

  async resetUserPassword(userId, userName) {
    const newPass = await this.app.showPrompt(
      `أدخل كلمة المرور الجديدة للموظف (${userName}):\n(يجب ألا تقل عن 6 خانات)`,
      'تعيين كلمة مرور جديدة',
      '6 أحرف على الأقل',
      true
    );
    if (!newPass) return;
    if (newPass.length < 6) {
      await this.app.showAlert('كلمة المرور يجب ألا تقل عن 6 خانات/أحرف.', 'خطأ', 'warning');
      return;
    }

    try {
      if (!firebaseAuth.currentUser) {
        throw new Error('جلسة تسجيل الدخول منتهية.');
      }
      const idToken = await firebaseAuth.currentUser.getIdToken(true);
      const res = await fetch('/api/admin/users', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`
        },
        body: JSON.stringify({ targetUid: userId, password: newPass })
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'فشل تغيير كلمة المرور.');
      this.app.showToast(`تم تعيين كلمة مرور جديدة للموظف (${userName}) بنجاح 🔑`);
      await this.loadAuditLogs();
    } catch (err) {
      await this.app.showAlert(err.message, 'خطأ', 'danger');
    }
  }

  async deleteUser(userId, userName) {
    const confirmed = await this.app.showConfirm(
      `هل أنت متأكد من حذف حساب الموظف: (${userName}) نهائياً من النظام؟`,
      'تأكيد الحذف النهائي'
    );

    if (!confirmed) return;

    try {
      if (!firebaseAuth.currentUser) {
        throw new Error('جلسة تسجيل الدخول منتهية.');
      }
      const idToken = await firebaseAuth.currentUser.getIdToken(true);

      const response = await fetch('/api/admin/users', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`
        },
        body: JSON.stringify({ targetUid: userId })
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || 'فشل حذف الموظف من الخادم.');
      }

      this.app.showToast(`تم حذف حساب ${userName} نهائياً.`);
      if (typeof db.bumpUsersSyncVersion === 'function') await db.bumpUsersSyncVersion();
      if (db.invalidateAllCaches) db.invalidateAllCaches();
      await this.app.populateDoctorDropdowns();
      await this.loadUsers();
      await this.loadAuditLogs();
    } catch (err) {
      console.error('User deletion error:', err);
      await this.app.showAlert(err.message || 'فشل حذف الموظف.', 'خطأ', 'danger');
    }
  }
  openChangeShiftModal(userId, userName, currentShift, regularRate = 0, scoliosisRate = 0, hemiplegiaRate = 0, quadriplegiaRate = 0, seniorityLevel = 'junior', specialRate = 0) {
    try {
      this.app.openModal('modal-change-doctor-shift');

      const userObj = this.users?.find(u => (u.id && u.id === userId) || (u.uid && u.uid === userId)) || null;
      const effectiveSeniority = userObj?.seniorityLevel || seniorityLevel || 'junior';

      const seniorityRadios = document.querySelectorAll('input[name="shift-modal-seniority"]');
      seniorityRadios.forEach(r => {
        r.checked = (r.value === effectiveSeniority);
      });

      const modalNameEl = document.getElementById("shift-modal-doctor-name");
      const modalNameInput = document.getElementById("shift-modal-doctor-name-input");
      const modalUidInp = document.getElementById("shift-modal-target-uid");
      const regInp = document.getElementById('shift-modal-regular-rate');
      const scolInp = document.getElementById('shift-modal-scoliosis-rate');
      const hemiInp = document.getElementById('shift-modal-hemiplegia-rate');
      const quadInp = document.getElementById('shift-modal-quadriplegia-rate') || document.getElementById('shift-modal-pediatric-rate');
      const specInp = document.getElementById('shift-modal-special-rate');

      if (modalNameEl) modalNameEl.textContent = formatDoctorName(userName || '');
      if (modalNameInput) modalNameInput.value = cleanDoctorName(userName || '');
      if (modalUidInp) modalUidInp.value = userId || userObj?.id || userObj?.uid || '';

      const effReg = (typeof regularRate === 'number' && regularRate > 0) ? regularRate : (userObj?.regularSessionRate || 0);
      const effScol = (typeof scoliosisRate === 'number' && scoliosisRate > 0) ? scoliosisRate : (userObj?.scoliosisRate || 0);
      const effHemi = (typeof hemiplegiaRate === 'number' && hemiplegiaRate > 0) ? hemiplegiaRate : (userObj?.hemiplegiaRate || 0);
      const effQuad = (typeof quadriplegiaRate === 'number' && quadriplegiaRate > 0) ? quadriplegiaRate : (userObj?.quadriplegiaRate || 0);
      const effSpec = (typeof specialRate === 'number' && specialRate > 0) ? specialRate : (userObj?.specialSessionRate || 0);

      if (regInp) regInp.value = effReg > 0 ? toArabicDigits(effReg) : '';
      if (scolInp) scolInp.value = effScol > 0 ? toArabicDigits(effScol) : '';
      if (hemiInp) hemiInp.value = effHemi > 0 ? toArabicDigits(effHemi) : '';
      if (quadInp) quadInp.value = effQuad > 0 ? toArabicDigits(effQuad) : '';
      if (specInp) specInp.value = effSpec > 0 ? toArabicDigits(effSpec) : '';

      const canExamineCheck = document.getElementById('shift-modal-can-examine');
      const examRateInput = document.getElementById('shift-modal-examination-rate');
      const examRateWrap = document.getElementById('shift-modal-examination-rate-wrap');

      const canExamine = userObj?.canExamine === true || userObj?.isDirector === true || (typeof userObj?.examinationRate === 'number' && userObj.examinationRate > 0) || (typeof userObj?.rates?.examinationRate === 'number' && userObj.rates.examinationRate > 0);
      const effExamRate = typeof userObj?.examinationRate === 'number' && userObj.examinationRate > 0 ? userObj.examinationRate : (userObj?.rates?.examinationRate || 0);

      if (canExamineCheck) canExamineCheck.checked = canExamine;
      if (examRateWrap) examRateWrap.classList.toggle('d-none', !canExamine);
      if (examRateInput) examRateInput.value = effExamRate > 0 ? toArabicDigits(effExamRate) : '';

      try {
        this.renderShiftModalProgramRates(userObj, {
          regularRate: effReg,
          scoliosisRate: effScol,
          hemiplegiaRate: effHemi,
          quadriplegiaRate: effQuad,
          seniorityLevel: effectiveSeniority,
          specialRate: effSpec
        });
      } catch (renderErr) {
        console.warn('renderShiftModalProgramRates warning:', renderErr);
      }

      const radios = document.querySelectorAll('input[name="doctor-shift-choice"]');
      radios.forEach(r => {
        r.checked = (r.value === currentShift);
      });
    } catch (err) {
      console.error('Critical openChangeShiftModal error:', err);
      this.app?.showAlert?.('تعذر فتح نافذة التعديل: ' + err.message, 'خطأ', 'danger');
    }
  }

  async handleSaveDoctorShift() {
    const modalUidInp = document.getElementById("shift-modal-target-uid");
    const targetUid = modalUidInp?.value;
    if (!targetUid) return;

    const modalNameInput = document.getElementById("shift-modal-doctor-name-input");
    const docName = modalNameInput ? cleanDoctorName(modalNameInput.value) : "";
    if (!docName || docName.length < 2) {
      await this.app.showAlert("يرجى كتابة اسم الطبيب بشكل صحيح (حرفين على الأقل بدون د.).", "بيانات ناقصة", "warning");
      modalNameInput?.focus();
      return;
    }

    const selectedRadio = document.querySelector('input[name="doctor-shift-choice"]:checked');
    const shift = selectedRadio?.value || 'sat_mon_wed';
    const seniorityLevel = document.querySelector('input[name="shift-modal-seniority"]:checked')?.value || 'junior';
    const regInp = document.getElementById('shift-modal-regular-rate');
    const scolInp = document.getElementById('shift-modal-scoliosis-rate');
    const hemiInp = document.getElementById('shift-modal-hemiplegia-rate');
    const quadInp = document.getElementById('shift-modal-quadriplegia-rate') || document.getElementById('shift-modal-pediatric-rate');
    const specInp = document.getElementById('shift-modal-special-rate');
    const regularSessionRate = Math.max(0, parseFloat(toEnglishDigits(regInp?.value)) || 0);
    const scoliosisRate = Math.max(0, parseFloat(toEnglishDigits(scolInp?.value)) || 0);
    const hemiplegiaRate = Math.max(0, parseFloat(toEnglishDigits(hemiInp?.value)) || 0);
    const quadriplegiaRate = Math.max(0, parseFloat(toEnglishDigits(quadInp?.value)) || 0);
    const pediatricRate = quadriplegiaRate;
    const specialSessionRate = Math.max(0, parseFloat(toEnglishDigits(specInp?.value)) || 0);

    const canExamineCheck = document.getElementById('shift-modal-can-examine');
    const examRateInput = document.getElementById('shift-modal-examination-rate');
    const canExamine = canExamineCheck ? canExamineCheck.checked : false;
    const examinationRate = canExamine ? Math.max(0, parseFloat(toEnglishDigits(examRateInput?.value)) || 0) : 0;

    const customProgramRates = {};
    const shiftRatesContainer = document.getElementById('shift-modal-dynamic-rates-container');
    if (shiftRatesContainer) {
      shiftRatesContainer.querySelectorAll('.shift-modal-prog-rate-input').forEach(inp => {
        const pid = inp.dataset.programId;
        const val = parseFloat(toEnglishDigits(inp.value)) || 0;
        if (pid && val > 0) {
          customProgramRates[pid] = val;
        }
      });
    }

    const btnSave = document.getElementById('btn-save-doctor-shift');
    const origHtml = btnSave ? btnSave.innerHTML : '';
    if (btnSave) {
      btnSave.disabled = true;
      btnSave.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> جاري الحفظ...';
    }

    try {
      if (!firebaseAuth.currentUser) {
        throw new Error('جلسة تسجيل الدخول منتهية.');
      }
      const idToken = await firebaseAuth.currentUser.getIdToken(true);
      const res = await fetch('/api/admin/users', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`
        },
        body: JSON.stringify({ targetUid, name: docName, shift, seniorityLevel, regularSessionRate, scoliosisRate, hemiplegiaRate, quadriplegiaRate, pediatricRate, specialSessionRate, customProgramRates, canExamine, examinationRate })
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'فشل تحديث بيانات الطبيب.');

      this.app.closeModal('modal-change-doctor-shift');
      this.app.showToast('تم تحديث بيانات وشفت وأسعار جلسات الطبيب بنجاح');
      if (typeof db.bumpUsersSyncVersion === 'function') await db.bumpUsersSyncVersion();
      if (typeof db.invalidateUsersCache === 'function') db.invalidateUsersCache();
      if (db.invalidateAllCaches) db.invalidateAllCaches();
      if (this.app.financeManager) {
        if (typeof this.app.financeManager.invalidateCache === 'function') {
          this.app.financeManager.invalidateCache();
        }
        if (this.app.currentView === 'dashboard') {
          this.app.financeManager.reloadAdminDoctorWorkload?.();
        }
      }
      await this.loadUsers(true);
      await this.app.populateDoctorDropdowns?.();
      await this.loadAuditLogs();
    } catch (err) {
      await this.app.showAlert(err.message, 'خطأ في التحديث', 'danger');
    } finally {
      if (btnSave) {
        btnSave.disabled = false;
        btnSave.innerHTML = origHtml;
      }
    }
  }


  async loadUsers(forceRefresh = false) {
    const tbody = document.getElementById('admin-users-tbody');
    const mobContainer = document.getElementById('admin-users-mobile-cards');
    if (!tbody && !mobContainer) return;

    let users = [];
    try {
      users = await db.getUsers(forceRefresh);
    } catch (err) {
      console.error('Error loading users:', err);
    }
    this.users = users;

    const currentUser = auth.getCurrentUser();

    // Update KPI Stats
    const totalUsersEl = document.getElementById('stat-admin-total-users');
    const doctorsCountEl = document.getElementById('stat-admin-doctors-count');
    const staffCountEl = document.getElementById('stat-admin-staff-count');
    if (totalUsersEl) totalUsersEl.textContent = toArabicDigits(users.length);
    if (doctorsCountEl) doctorsCountEl.textContent = toArabicDigits(users.filter(u => u.role === 'doctor').length);
    if (staffCountEl) staffCountEl.textContent = toArabicDigits(users.filter(u => u.role === 'receptionist' || u.role === 'admin').length);

    // Desktop Table
    if (tbody) {
      if (users.length === 0) {
        tbody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--text-muted); padding: 20px;">لا يوجد أطباء أو موظفين مسجلين حالياً. استخدم النموذج أعلاه لإنشاء حساب جديد.</td></tr>`;
      } else {
        tbody.innerHTML = users.map(u => {
          const isSelf = currentUser && (currentUser.uid === u.id || currentUser.id === u.id || currentUser.email === u.email);
          const isDoc = (u.role === "doctor");
          const displayName = isDoc ? formatDoctorName(u.name) : (u.name || "موظف");
          const safeName = escapeHTML(displayName);
          const safeEmail = escapeHTML(u.email || '-');
          const safeRole = escapeHTML(u.role || 'doctor');
          const roleLabel = escapeHTML(RolesManager.getRoleLabel(u.role));

          let shiftDisplay = '';
          if (u.role === 'admin') {
            shiftDisplay = `
              <div style="font-size: 0.82rem; font-weight: 800; color: #8b5cf6; display: flex; align-items: center; gap: 5px;">
                <i class="fa-solid fa-shield-halved"></i> <span>إدارة وإشراف المركز</span>
              </div>
              <div style="font-size: 0.72rem; color: var(--text-muted); margin-top: 2px;">صلاحية شاملة • طوال الأسبوع</div>
            `;
          } else if (u.role === 'receptionist') {
            shiftDisplay = `
              <div style="font-size: 0.82rem; font-weight: 800; color: var(--primary); display: flex; align-items: center; gap: 5px;">
                <i class="fa-solid fa-desktop"></i> <span>استقبال وصالة المركز</span>
              </div>
              <div style="font-size: 0.72rem; color: var(--text-muted); margin-top: 2px;">تشغيل يومي • حضور وخزينة</div>
            `;
          } else if (u.role === 'doctor') {
            const sKey = u.shift || 'sat_mon_wed';
            const sLabel = getShiftLabel(sKey);
            const sIcon = sKey === 'sat_mon_wed' ? 'fa-calendar-days' : (sKey === 'sun_tue_thu' ? 'fa-calendar-week' : 'fa-calendar-check');
            const regRate = typeof u.regularSessionRate === 'number' ? u.regularSessionRate : 0;
            const scolRate = typeof u.scoliosisRate === 'number' ? u.scoliosisRate : 0;
            const hemiRate = typeof u.hemiplegiaRate === 'number' ? u.hemiplegiaRate : 0;
            const quadRate = typeof u.quadriplegiaRate === 'number' ? u.quadriplegiaRate : (typeof u.pediatricRate === 'number' ? u.pediatricRate : 0);
            const seniority = u.seniorityLevel || 'junior';
            const specRate = typeof u.specialSessionRate === 'number' ? u.specialSessionRate : 0;
            shiftDisplay = `
              <button type="button" class="btn btn-outline btn-sm btn-change-doctor-shift" data-user-id="${escapeHTML(u.id || u.uid || '')}" data-user-name="${safeName}" data-current-shift="${sKey}" data-regular-rate="${regRate}" data-scoliosis-rate="${scolRate}" data-hemiplegia-rate="${hemiRate}" data-quadriplegia-rate="${quadRate}" data-seniority="${seniority}" data-special-rate="${specRate}" style="border-radius: 6px; padding: 5px 8px; font-size: 0.78rem; text-align: right; color: var(--text-main); border-color: var(--border-color); display: inline-flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 175px;" title="اضغط لتعديل الشفت وأسعار الجلسات">
                <div>
                  <div style="font-weight: 800; color: var(--primary); display: flex; align-items: center; gap: 5px;">
                    <i class="fa-solid ${sIcon}"></i> <span>${escapeHTML(sLabel)}</span>
                  </div>
                  <div style="font-size: 0.72rem; color: var(--text-muted); margin-top: 2px;">
                    عام: <strong style="color: var(--text-main);">${regRate > 0 ? `${formatArabicNumber(regRate)} ج.م` : `تلقائي (${seniority === 'senior' ? 'أخصائي' : 'ممارس'})`}</strong>${scolRate > 0 || hemiRate > 0 ? ` • تخصصي: <strong style="color: #b45309;">${formatArabicNumber(scolRate || hemiRate)} ج.م</strong>` : ''}${(u.canExamine || u.isDirector || (typeof u.examinationRate === 'number' && u.examinationRate > 0)) ? ` • <strong style="color: var(--primary);">كشف طبي</strong>` : ''}
                  </div>
                </div>
                <i class="fa-solid fa-pencil" style="font-size: 0.68rem; opacity: 0.7; color: var(--primary);"></i>
              </button>
            `;
          }

          return `
            <tr>
              <td style="font-weight: 700;">${safeName}</td>
              <td dir="ltr" style="text-align: right;">${safeEmail}</td>
              <td><span class="badge badge-role-${safeRole}">${roleLabel}</span></td>
              <td>${shiftDisplay}</td>
              <td>
                ${!isSelf ? `
                  <div style="display: flex; gap: 6px; align-items: center;">
                    <button type="button" class="btn btn-outline btn-sm btn-reset-password" style="color: var(--primary); border-radius: 6px; padding: 4px 8px;" data-user-id="${escapeHTML(u.id)}" data-user-name="${safeName}" title="إعادة تعيين كلمة المرور">
                      <i class="fa-solid fa-key"></i>
                    </button>
                    <button type="button" class="btn btn-outline btn-sm btn-delete-user" style="color: var(--danger); border-radius: 6px; padding: 4px 8px;" data-user-id="${escapeHTML(u.id)}" data-user-name="${safeName}" title="حذف المستخدم نهائياً">
                      <i class="fa-solid fa-trash"></i>
                    </button>
                  </div>
                ` : '<span style="font-size: 0.8rem; color: var(--text-muted); font-weight: 700;">حسابك الحالي</span>'}
              </td>
            </tr>
          `;
        }).join('');
      }
    }

    // Mobile Stack Deck
    if (mobContainer) {
      if (users.length === 0) {
        mobContainer.innerHTML = `<div class="hero-styled-card" style="text-align: center; color: var(--text-muted); padding: 25px;">لا يوجد أطباء أو موظفين مسجلين حالياً.</div>`;
      } else {
        const cardsHTML = users.map((u, index) => {
          const isSelf = currentUser && (currentUser.uid === u.id || currentUser.id === u.id || currentUser.email === u.email);
          const isDoc = (u.role === "doctor");
          const displayName = isDoc ? formatDoctorName(u.name) : (u.name || "موظف");
          const safeName = escapeHTML(displayName);
          const safeEmail = escapeHTML(u.email || '-');
          const safeRole = escapeHTML(u.role || 'doctor');
          const roleLabel = escapeHTML(RolesManager.getRoleLabel(u.role));

          let avatarIcon = 'fa-user-doctor';
          let avatarColorClass = 'blue';
          if (safeRole === 'admin') {
            avatarIcon = 'fa-user-shield';
            avatarColorClass = 'purple';
          } else if (safeRole === 'receptionist') {
            avatarIcon = 'fa-user-tie';
            avatarColorClass = 'amber';
          }

          return `
            <div class="hero-styled-card doc-stack-card ${index === 0 ? 'is-active-card' : 'is-peeking-card'}" data-stack-index="${index}">
              <div style="display: flex; align-items: center; justify-content: space-between; gap: 10px;">
                <div style="display: flex; align-items: center; gap: 10px; min-width: 0;">
                  <div class="stat-icon ${avatarColorClass}" style="width: 40px; height: 40px; border-radius: 12px; font-size: 1.1rem; flex-shrink: 0; display: flex; align-items: center; justify-content: center;">
                    <i class="fa-solid ${avatarIcon}"></i>
                  </div>
                  <div style="min-width: 0;">
                    <div style="font-weight: 800; font-size: 0.98rem; color: var(--text-main); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
                      ${safeName}
                    </div>
                    <div dir="ltr" style="font-size: 0.78rem; color: var(--text-muted); text-align: right; margin-top: 1px;">
                      <i class="fa-regular fa-envelope" style="font-size: 0.72rem;"></i> ${safeEmail}
                    </div>
                  </div>
                </div>
                <span class="badge badge-role-${safeRole}" style="font-size: 0.76rem; padding: 4px 10px; border-radius: 999px; flex-shrink: 0;">
                  ${roleLabel}
                </span>
              </div>

              ${u.role === 'doctor' ? `
                <div style="margin-top: 10px; background: var(--bg-subtle); padding: 10px 12px; border-radius: 10px; border: 1px solid var(--border-color); min-height: 72px; display: flex; flex-direction: column; justify-content: center;">
                  <div style="display: flex; align-items: center; justify-content: space-between;">
                    <div style="font-size: 0.76rem; color: var(--text-muted); font-weight: 700;">
                      <i class="fa-solid fa-calendar-days text-primary"></i> الشفت: <strong style="color: var(--text-main);">${escapeHTML(getShiftLabel(u.shift || 'sat_mon_wed'))}</strong>
                    </div>
                    <button type="button" class="btn btn-outline btn-sm btn-change-doctor-shift" data-user-id="${escapeHTML(u.id || u.uid || '')}" data-user-name="${safeName}" data-current-shift="${u.shift || 'sat_mon_wed'}" data-regular-rate="${typeof u.regularSessionRate === 'number' ? u.regularSessionRate : 0}" data-scoliosis-rate="${typeof u.scoliosisRate === 'number' ? u.scoliosisRate : 0}" data-hemiplegia-rate="${typeof u.hemiplegiaRate === 'number' ? u.hemiplegiaRate : 0}" data-quadriplegia-rate="${typeof u.quadriplegiaRate === 'number' ? u.quadriplegiaRate : (typeof u.pediatricRate === 'number' ? u.pediatricRate : 0)}" data-pediatric-rate="${typeof u.quadriplegiaRate === 'number' ? u.quadriplegiaRate : (typeof u.pediatricRate === 'number' ? u.pediatricRate : 0)}" data-seniority="${u.seniorityLevel || 'junior'}" data-special-rate="${typeof u.specialSessionRate === 'number' ? u.specialSessionRate : 0}" style="padding: 3px 9px; font-size: 0.74rem; font-weight: 700;">
                      <i class="fa-solid fa-pencil"></i> تعديل
                    </button>
                  </div>
                  <div style="font-size: 0.72rem; color: var(--text-muted); margin-top: 5px; border-top: 1px dashed var(--border-color); padding-top: 5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
                    الأجر: <strong style="color: var(--text-main);">${typeof u.regularSessionRate === 'number' && u.regularSessionRate > 0 ? `${formatArabicNumber(u.regularSessionRate)} ج.م (مخصص)` : `تلقائي (${u.seniorityLevel === 'senior' ? 'أخصائي' : 'ممارس'})`}</strong>${(u.canExamine || u.isDirector || (typeof u.examinationRate === 'number' && u.examinationRate > 0)) ? ` • <strong style="color: var(--primary);">كشف طبي</strong>` : ''}
                  </div>
                </div>
              ` : (u.role === 'admin' ? `
                <div style="margin-top: 10px; background: var(--bg-subtle); padding: 10px 12px; border-radius: 10px; border: 1px solid var(--border-color); min-height: 72px; display: flex; flex-direction: column; justify-content: center;">
                  <div style="display: flex; align-items: center; justify-content: space-between;">
                    <div style="font-size: 0.76rem; color: var(--text-muted); font-weight: 700;">
                      <i class="fa-solid fa-shield-halved" style="color: #8b5cf6;"></i> نطاق العمل: <strong style="color: var(--text-main);">إدارة وإشراف المركز</strong>
                    </div>
                    <span class="badge" style="background: rgba(139, 92, 246, 0.12); color: #8b5cf6; border: 1px solid rgba(139, 92, 246, 0.28); font-size: 0.70rem; font-weight: 800; padding: 2px 8px; border-radius: 6px;">
                      صلاحيات كاملة
                    </span>
                  </div>
                  <div style="font-size: 0.72rem; color: var(--text-muted); margin-top: 5px; border-top: 1px dashed var(--border-color); padding-top: 5px;">
                    مسؤوليات: <strong style="color: var(--text-main);">الإدارة الشاملة • التقارير المالية • الموظفين</strong>
                  </div>
                </div>
              ` : `
                <div style="margin-top: 10px; background: var(--bg-subtle); padding: 10px 12px; border-radius: 10px; border: 1px solid var(--border-color); min-height: 72px; display: flex; flex-direction: column; justify-content: center;">
                  <div style="display: flex; align-items: center; justify-content: space-between;">
                    <div style="font-size: 0.76rem; color: var(--text-muted); font-weight: 700;">
                      <i class="fa-solid fa-desktop text-primary"></i> نطاق العمل: <strong style="color: var(--text-main);">استقبال وصالة المركز</strong>
                    </div>
                    <span class="badge" style="background: rgba(245, 158, 11, 0.12); color: #b45309; border: 1px solid rgba(245, 158, 11, 0.28); font-size: 0.70rem; font-weight: 800; padding: 2px 8px; border-radius: 6px;">
                      تشغيل يومي
                    </span>
                  </div>
                  <div style="font-size: 0.72rem; color: var(--text-muted); margin-top: 5px; border-top: 1px dashed var(--border-color); padding-top: 5px;">
                    مهام: <strong style="color: var(--text-main);">تسجيل المرضى • الحضور اليومي • الخزينة</strong>
                  </div>
                </div>
              `)}
              <div class="hsc-divider" style="margin: 12px 0 10px 0;"></div>

              <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
                ${!isSelf ? `
                  <div style="display: flex; gap: 8px; width: 100%;">
                    <button type="button" class="btn btn-outline btn-sm btn-reset-password" style="flex: 1; border-radius: 10px; height: 36px; font-size: 0.82rem; font-weight: 700; color: var(--primary);" data-user-id="${escapeHTML(u.id)}" data-user-name="${safeName}">
                      <i class="fa-solid fa-key"></i> كلمة المرور
                    </button>
                    <button type="button" class="btn btn-outline btn-sm btn-delete-user" style="border-radius: 10px; height: 36px; padding: 0 14px; font-size: 0.82rem; font-weight: 700; color: var(--danger); border-color: rgba(239, 68, 68, 0.3);" data-user-id="${escapeHTML(u.id)}" data-user-name="${safeName}">
                      <i class="fa-solid fa-trash"></i> حذف
                    </button>
                  </div>
                ` : `
                  <div style="width: 100%; text-align: center; font-size: 0.82rem; font-weight: 800; color: #34d399; background: rgba(16, 185, 129, 0.14); border: 1px solid rgba(16, 185, 129, 0.3); padding: 7px 12px; border-radius: 10px;">
                    <i class="fa-solid fa-circle-check"></i> حسابك الحالي المسجل
                  </div>
                `}
              </div>
            </div>
          `;
        }).join('');

        const dotsHTML = users.map((_, i) => `<span class="doc-dot ${i === 0 ? 'active' : ''}" data-dot-index="${i}"></span>`).join('');

        mobContainer.innerHTML = `
          <div class="doc-stack-wrapper">
            <div class="doc-stack-header-bar">
              <span style="font-size: 0.86rem; font-weight: 800; color: var(--text-main);">
                <i class="fa-solid fa-users" style="color: var(--primary); margin-left: 5px;"></i> ${toArabicDigits(users.length)} موظفين بالفريق
              </span>
              <div style="display: flex; align-items: center; gap: 8px;">
                ${users.length > 1 ? `
                  <span id="admin-stack-counter" style="font-size: 0.78rem; font-weight: 800; color: var(--primary); background: rgba(2, 132, 199, 0.12); padding: 2px 10px; border-radius: 999px;">1 من ${toArabicDigits(users.length)}</span>
                  <button type="button" class="btn btn-outline btn-sm" id="btn-toggle-admin-stack" style="font-size: 0.75rem; padding: 3px 9px; border-radius: 8px; height: 28px;" title="تبديل بين التراكم والقائمة">
                    <i class="fa-solid fa-list" id="icon-admin-stack-toggle"></i>
                  </button>
                ` : ''}
              </div>
            </div>
            <div class="doc-stack-container" id="admin-stack-container">
              ${cardsHTML}
            </div>
            ${users.length > 1 ? `
              <div class="doc-stack-nav-bar" id="admin-stack-nav-bar">
                <button type="button" class="doc-stack-nav-btn" id="btn-admin-stack-prev">
                  <i class="fa-solid fa-chevron-right"></i> السابق
                </button>
                <div class="doc-stack-dots" id="admin-stack-dots">
                  ${dotsHTML}
                </div>
                <button type="button" class="doc-stack-nav-btn" id="btn-admin-stack-next">
                  التالي <i class="fa-solid fa-chevron-left"></i>
                </button>
              </div>
            ` : ''}
          </div>
        `;

        if (window.innerWidth < 768) {
          this.initStackDeck('admin-stack');
        }
      }
    }
    await this.loadClinicalPrograms();
  }

  // ================= Dynamic Doctor Rates Synchronization =================
  renderNewUserProgramRates() {
    const container = document.getElementById('newuser-dynamic-rates-container');
    if (!container) return;

    const activePrograms = (typeof db.getClinicalPrograms === 'function')
      ? db.getClinicalPrograms(false)
      : [];

    const seniorityLevel = document.querySelector('input[name="newuser-seniority"]:checked')?.value || 'junior';

    const existingValues = {};
    container.querySelectorAll('.newuser-prog-rate-input').forEach(inp => {
      const pid = inp.dataset.programId;
      if (pid && inp.value) existingValues[pid] = inp.value;
    });

    container.innerHTML = activePrograms.map(p => {
      const pid = p.id || p.code;
      const safeId = escapeHTML(pid);
      const progName = escapeHTML(p.name || p.shortName || pid);
      const defaultRate = seniorityLevel === 'senior'
        ? (p.seniorDoctorRate || p.defaultDoctorRate || 0)
        : (p.juniorDoctorRate || p.defaultDoctorRate || 0);
      const placeholder = defaultRate > 0 ? toArabicDigits(defaultRate) : '0';
      const existingVal = existingValues[pid] ? escapeHTML(existingValues[pid]) : '';

      let inputId = `newuser-rate-${safeId}`;
      if (pid === 'regular') inputId = 'newuser-regular-rate';
      else if (pid === 'scoliosis') inputId = 'newuser-scoliosis-rate';
      else if (pid === 'hemiplegia') inputId = 'newuser-hemiplegia-rate';

      return `
        <div class="admin-rate-field-group">
          <label class="admin-rate-label">${progName} (ج.م):</label>
          <input type="text" id="${inputId}" data-program-id="${safeId}" class="form-control admin-rate-input newuser-prog-rate-input" placeholder="${placeholder}" value="${existingVal}" inputmode="decimal">
        </div>
      `;
    }).join('');
  }

  renderShiftModalProgramRates(userObj, initialRates = {}, isSeniorityToggle = false) {
    const container = document.getElementById('shift-modal-dynamic-rates-container');
    if (!container) return;

    let programs = [];
    try {
      if (typeof db.getClinicalPrograms === 'function') {
        const raw = db.getClinicalPrograms(false);
        if (Array.isArray(raw)) programs = raw.filter(Boolean);
      }
    } catch (e) {
      console.warn('getClinicalPrograms error:', e);
    }

    const seniorityLevel = document.querySelector('input[name="shift-modal-seniority"]:checked')?.value || initialRates.seniorityLevel || userObj?.seniorityLevel || 'junior';

    // If doctor has a custom rate on an inactive program, preserve it
    try {
      const allProgs = (typeof db.getClinicalPrograms === 'function') ? (db.getClinicalPrograms(true) || []).filter(Boolean) : [];
      allProgs.forEach(p => {
        if (!p) return;
        const pid = p.id || p.code;
        if (pid && !programs.some(act => act && (act.id === pid || act.code === pid))) {
          let hasCustomRate = false;
          if (pid === 'quadriplegia' && (initialRates.quadriplegiaRate > 0 || userObj?.quadriplegiaRate > 0)) hasCustomRate = true;
          if (userObj?.customProgramRates?.[pid] > 0) hasCustomRate = true;
          if (hasCustomRate) {
            programs.push(p);
          }
        }
      });
    } catch (e) {
      console.warn('Inactive programs check error:', e);
    }

    if (!programs.length) {
      programs = (typeof db.getClinicalPrograms === 'function')
        ? db.getClinicalPrograms(true)
        : [{ id: 'regular', name: 'تأهيل عام / عظام' }];
    }

    container.innerHTML = programs.map(p => {
      if (!p) return '';
      const pid = p.id || p.code || 'program';
      const safeId = escapeHTML(pid);
      const progName = escapeHTML(p.name || p.shortName || pid);
      const defaultRate = seniorityLevel === 'senior'
        ? (p.seniorDoctorRate || p.defaultDoctorRate || 0)
        : (p.juniorDoctorRate || p.defaultDoctorRate || 0);
      const placeholder = defaultRate > 0 ? toArabicDigits(defaultRate) : '0';

      let rateVal = 0;
      if (isSeniorityToggle) {
        rateVal = defaultRate;
      } else {
        if (pid === 'regular') rateVal = initialRates.regularRate !== undefined ? initialRates.regularRate : (userObj?.regularSessionRate || 0);
        else if (pid === 'scoliosis') rateVal = initialRates.scoliosisRate !== undefined ? initialRates.scoliosisRate : (userObj?.scoliosisRate || 0);
        else if (pid === 'hemiplegia') rateVal = initialRates.hemiplegiaRate !== undefined ? initialRates.hemiplegiaRate : (userObj?.hemiplegiaRate || 0);
        else if (pid === 'quadriplegia') rateVal = initialRates.quadriplegiaRate !== undefined ? initialRates.quadriplegiaRate : (userObj?.quadriplegiaRate || 0);
        else if (userObj?.customProgramRates?.[pid]) rateVal = userObj.customProgramRates[pid];

        if (rateVal === 0 && defaultRate > 0) {
          rateVal = defaultRate;
        }
      }

      let inputId = `shift-modal-rate-${safeId}`;
      if (pid === 'regular') inputId = 'shift-modal-regular-rate';
      else if (pid === 'scoliosis') inputId = 'shift-modal-scoliosis-rate';
      else if (pid === 'hemiplegia') inputId = 'shift-modal-hemiplegia-rate';
      else if (pid === 'quadriplegia') inputId = 'shift-modal-quadriplegia-rate';

      const displayVal = rateVal > 0 ? toArabicDigits(rateVal) : '';

      return `
        <div class="admin-rate-field-group">
          <label class="label-sub-bold">${progName} (ج.م):</label>
          <input type="text" id="${inputId}" data-program-id="${safeId}" class="form-control btn-h38-700 shift-modal-prog-rate-input" placeholder="${placeholder}" value="${displayVal}" inputmode="decimal">
        </div>
      `;
    }).join('');
  }

  async deleteProgram(progId) {
    const curUser = auth.getCurrentUser();
    if (!curUser || curUser.role !== 'admin') {
      await this.app.showAlert('عذراً، هذه الصلاحية لمدير المركز فقط.', 'تنبيه', 'warning');
      return;
    }

    const prog = db.getClinicalProgramById(progId);
    if (!prog) return;

    if (prog.id === 'regular') {
      await this.app.showAlert('لا يمكن حذف البرنامج العام الأساسي للمركز.', 'تنبيه', 'warning');
      return;
    }

    const confirmed = await this.app.showConfirm(
      `هل أنت متأكد من مسح البرنامج العلاجي (${prog.name}) نهائياً من المركز؟`,
      'تأكيد مسح البرنامج',
      'danger'
    );
    if (!confirmed) return;

    try {
      await db.deleteClinicalProgram(progId);
      await db.logAudit(
        'حذف برنامج علاجي',
        `قام المدير ${curUser.name || 'مدير المركز'} بـ مسح البرنامج العلاجي: ${prog.name}`,
        curUser
      );
      this.app.showToast(`تم مسح البرنامج العلاجي (${prog.name}) بنجاح`);
      await this.loadClinicalPrograms();
      this.renderNewUserProgramRates();
      if (this.app?.sessionsManager?.renderSessionProgramsList) {
        this.app.sessionsManager.renderSessionProgramsList();
      }
      if (this.app?.patientsManager?.renderAllProgramsLists) {
        this.app.patientsManager.renderAllProgramsLists();
      }
    } catch (err) {
      console.error('Delete program error:', err);
      await this.app.showAlert(err.message || 'فشل مسح البرنامج العلاجي.', 'خطأ', 'danger');
    }
  }

  // ================= Clinical Programs Management =================
  async loadClinicalPrograms() {
    const container = document.getElementById('admin-programs-cards-container');
    if (!container) return;

    let programs = [];
    try {
      programs = db.getClinicalPrograms(true);
    } catch (err) {
      console.error('Error loading clinical programs:', err);
    }

    if (!Array.isArray(programs) || programs.length === 0) {
      container.innerHTML = `
        <div style="grid-column: 1/-1; text-align: center; padding: 24px; color: var(--text-muted); background: var(--bg-surface); border: 1.5px dashed var(--border-color); border-radius: 14px;">
          <i class="fa-solid fa-notes-medical" style="font-size: 1.8rem; margin-bottom: 8px; color: var(--primary); display: block;"></i>
          <div style="font-weight: 800; font-size: 0.95rem; color: var(--text-main); margin-bottom: 4px;">لم يتم تسجيل برامج علاجية بعد</div>
          <div style="font-size: 0.8rem;">اضغط على زر \"إضافة برنامج علاجي\" أعلاه لتعريف البرامج الخاصة بالمركز.</div>
        </div>
      `;
      return;
    }

    container.innerHTML = programs.map(p => {
      const isAct = p.active !== false;
      const isCore = (p.id === 'regular');
      const safeId = escapeHTML(p.id || '');
      const safeName = escapeHTML(p.name || 'برنامج علاجي');
      const safeShort = escapeHTML(p.shortName || p.name || '');
      const safeIcon = escapeHTML(p.icon || 'fa-solid fa-notes-medical');
      const patPrice = typeof p.defaultPatientPrice === 'number' ? p.defaultPatientPrice : 0;
      const juniorRate = typeof p.juniorDoctorRate === 'number' ? p.juniorDoctorRate : (typeof p.defaultDoctorRate === 'number' ? p.defaultDoctorRate : 0);
      const seniorRate = typeof p.seniorDoctorRate === 'number' ? p.seniorDoctorRate : (typeof p.defaultDoctorRate === 'number' ? p.defaultDoctorRate : 0);

      return `
        <div class="admin-program-card apg ${isAct ? '' : 'is-inactive'}" id="admin-prog-card-${safeId}">
          <!-- 1. Identity: icon tile, the program name as the headline, badges at the far end -->
          <div class="apg-id">
            <span class="apg-icon ${isCore ? 'is-core' : 'is-custom'}"><i class="${safeIcon}"></i></span>
            <span class="apg-name" title="${safeName}">${safeName}</span>
            <span class="apg-badges">
              <span class="apg-badge ${isCore ? 'apg-badge-core' : 'apg-badge-custom'}">${isCore ? 'أساسي' : 'مخصص'}</span>
              <span class="apg-badge ${isAct ? 'apg-badge-on' : 'apg-badge-off'}">${isAct ? 'مفعّل' : 'معطل'}</span>
            </span>
          </div>

          <!-- 2. Prices: one quiet strip, a small label over a bold value -->
          <div class="apg-prices">
            <span class="apg-price">
              <span class="apg-price-k" title="سعر المريض">المريض</span>
              <span class="apg-price-v ${patPrice > 0 ? '' : 'is-auto'}">${patPrice > 0 ? `${formatArabicNumber(patPrice)} ج.م` : 'تلقائي'}</span>
            </span>
            <span class="apg-price">
              <span class="apg-price-k" title="مستحق جلسة الممارس (Junior)">ممارس</span>
              <span class="apg-price-v ${juniorRate > 0 ? '' : 'is-auto'}">${juniorRate > 0 ? `${formatArabicNumber(juniorRate)} ج.م` : 'غير محدد'}</span>
            </span>
            <span class="apg-price">
              <span class="apg-price-k" title="مستحق جلسة الأخصائي (Senior)">أخصائي</span>
              <span class="apg-price-v ${seniorRate > 0 ? '' : 'is-auto'}">${seniorRate > 0 ? `${formatArabicNumber(seniorRate)} ج.م` : 'غير محدد'}</span>
            </span>
          </div>

          <!-- 3. One bar: every action visible with its icon and its word -->
          <div class="apg-bar">
            <button type="button" class="apg-act apg-act-edit btn-edit-program" data-prog-id="${safeId}" title="تعديل البرنامج وسعره">
              <i class="fa-solid fa-pen"></i> <span class="lbl">تعديل</span>
            </button>
            ${!isCore ? `
              <button type="button" class="apg-act apg-act-warn btn-toggle-program-status" data-prog-id="${safeId}" data-current-active="${isAct}" title="${isAct ? 'تعطيل البرنامج مؤقتاً' : 'إعادة تفعيل البرنامج'}">
                <i class="fa-solid ${isAct ? 'fa-ban' : 'fa-check'}"></i> <span class="lbl">${isAct ? 'تعطيل' : 'تفعيل'}</span>
              </button>
              <button type="button" class="apg-act apg-act-danger btn-delete-program" data-prog-id="${safeId}" title="حذف البرنامج نهائياً">
                <i class="fa-solid fa-trash-can"></i> <span class="lbl">مسح</span>
              </button>
            ` : `
              <span class="apg-locked" title="البرنامج الأساسي لا يُعطَّل ولا يُمسح">
                <i class="fa-solid fa-lock"></i> <span class="lbl">رئيسي</span>
              </span>
            `}
          </div>
        </div>
      `;
    }).join('');
  }

  openProgramModal(program = null) {
    const modalTitle = document.getElementById('admin-program-modal-title');
    const inpId = document.getElementById('admin-prog-id');
    const inpIsBuiltin = document.getElementById('admin-prog-is-builtin');
    const inpName = document.getElementById('admin-prog-name');
    const inpShortName = document.getElementById('admin-prog-short-name');
    const inpPatPrice = document.getElementById('admin-prog-patient-price');
    const inpJuniorRate = document.getElementById('admin-prog-junior-rate');
    const inpSeniorRate = document.getElementById('admin-prog-senior-rate');
    const inpDocRate = document.getElementById('admin-prog-doctor-rate');
    const selIcon = document.getElementById('admin-prog-icon');

    if (program) {
      if (modalTitle) modalTitle.innerHTML = `<i class="fa-solid fa-notes-medical text-primary"></i> <span>تعديل برنامج: ${escapeHTML(program.shortName || program.name)}</span>`;
      if (inpId) inpId.value = program.id || '';
      if (inpIsBuiltin) inpIsBuiltin.value = program.isBuiltIn ? 'true' : 'false';
      if (inpName) inpName.value = program.name || '';
      if (inpShortName) inpShortName.value = program.shortName || program.name || '';
      if (inpPatPrice) inpPatPrice.value = (typeof program.defaultPatientPrice === 'number' && program.defaultPatientPrice > 0) ? toArabicDigits(program.defaultPatientPrice) : '';
      const jVal = typeof program.juniorDoctorRate === 'number' && program.juniorDoctorRate > 0
        ? program.juniorDoctorRate
        : (typeof program.defaultDoctorRate === 'number' && program.defaultDoctorRate > 0 ? program.defaultDoctorRate : 0);
      const sVal = typeof program.seniorDoctorRate === 'number' && program.seniorDoctorRate > 0
        ? program.seniorDoctorRate
        : (typeof program.defaultDoctorRate === 'number' && program.defaultDoctorRate > 0 ? program.defaultDoctorRate : 0);

      if (inpJuniorRate) inpJuniorRate.value = jVal > 0 ? toArabicDigits(jVal) : '';
      if (inpSeniorRate) inpSeniorRate.value = sVal > 0 ? toArabicDigits(sVal) : '';
      if (inpDocRate) inpDocRate.value = jVal > 0 ? toArabicDigits(jVal) : '';
      this.updateAdminProgramBodyPartsPreview(Array.isArray(program.defaultBodyParts) ? program.defaultBodyParts : []);
      if (selIcon) {
        selIcon.value = program.icon || 'fa-solid fa-notes-medical';
        this.app.updateCustomSelectDisplay('admin-prog-icon');
      }
    } else {
      if (modalTitle) modalTitle.innerHTML = `<i class="fa-solid fa-notes-medical text-primary"></i> <span>إضافة برنامج علاجي خاص</span>`;
      if (inpId) inpId.value = '';
      if (inpIsBuiltin) inpIsBuiltin.value = 'false';
      if (inpName) inpName.value = '';
      if (inpShortName) inpShortName.value = '';
      if (inpPatPrice) inpPatPrice.value = '';
      if (inpJuniorRate) inpJuniorRate.value = '';
      if (inpSeniorRate) inpSeniorRate.value = '';
      if (inpDocRate) inpDocRate.value = '';
      this.updateAdminProgramBodyPartsPreview([]);
      if (selIcon) {
        selIcon.value = 'fa-solid fa-notes-medical';
        this.app.updateCustomSelectDisplay('admin-prog-icon');
      }
    }

    this.app.openModal('modal-admin-program');
    setTimeout(() => {
      inpName?.focus();
    }, 150);
  }

  updateAdminProgramBodyPartsPreview(selectedParts = []) {
    this.adminProgramDefaultParts = Array.isArray(selectedParts)
      ? selectedParts.map(part => String(part == null ? '' : part).trim()).filter(Boolean)
      : [];
    const previewEl = document.getElementById('admin-prog-body-parts-preview');
    const hiddenInp = document.getElementById('admin-prog-default-parts');
    if (hiddenInp) hiddenInp.value = JSON.stringify(this.adminProgramDefaultParts);
    if (!previewEl) return;
    if (this.adminProgramDefaultParts.length === 0) {
      previewEl.innerHTML = `<span class="text-muted">-- اختر الأعضاء الافتراضية للبرنامج --</span>`;
      return;
    }
    previewEl.innerHTML = this.adminProgramDefaultParts.map(part => `
      <span class="clinical-selected-chip">
        <i class="fa-solid fa-bone"></i> <span>${escapeHTML(part)}</span>
      </span>
    `).join('');
  }

  async handleSaveProgram() {
    const curUser = auth.getCurrentUser();
    if (!curUser || curUser.role !== 'admin') {
      await this.app.showAlert('عذراً، هذه الصلاحية لمدير المركز فقط.', 'تنبيه', 'warning');
      return;
    }

    const inpId = document.getElementById('admin-prog-id');
    const inpIsBuiltin = document.getElementById('admin-prog-is-builtin');
    const inpName = document.getElementById('admin-prog-name');
    const inpShortName = document.getElementById('admin-prog-short-name');
    const inpPatPrice = document.getElementById('admin-prog-patient-price');
    const inpJuniorRate = document.getElementById('admin-prog-junior-rate');
    const inpSeniorRate = document.getElementById('admin-prog-senior-rate');
    const inpDocRate = document.getElementById('admin-prog-doctor-rate');
    const selIcon = document.getElementById('admin-prog-icon');
    const btnSave = document.getElementById('btn-save-admin-program');

    const name = inpName?.value?.trim() || '';
    if (!name || name.length < 2) {
      await this.app.showAlert('يرجى كتابة اسم صحيح للبرنامج العلاجي (حرفين على الأقل).', 'بيانات غير مكتملة', 'warning');
      inpName?.focus();
      return;
    }

    const shortName = inpShortName?.value?.trim() || name;
    const patPrice = Math.max(0, parseFloat(toEnglishDigits(inpPatPrice?.value || '0')) || 0);
    const juniorRate = Math.max(0, parseFloat(toEnglishDigits(inpJuniorRate?.value || inpSeniorRate?.value || inpDocRate?.value || '0')) || 0);
    const seniorRate = Math.max(0, parseFloat(toEnglishDigits(inpSeniorRate?.value || inpJuniorRate?.value || inpDocRate?.value || '0')) || 0);
    const icon = selIcon?.value || 'fa-solid fa-notes-medical';
    const progId = inpId?.value?.trim() || '';
    const isBuiltIn = inpIsBuiltin?.value === 'true';

    // The doctor price is required: a program without it would silently pay 0.
    if (juniorRate <= 0 && seniorRate <= 0) {
      await this.app.showAlert(
        'سعر البرنامج للطبيب مطلوب: اكتب أجر الجلسة للممارس أو للأخصائي قبل حفظ البرنامج العلاجي.',
        'سعر الطبيب مطلوب',
        'warning'
      );
      (inpJuniorRate || inpSeniorRate)?.focus();
      return;
    }

    const defaultBodyParts = Array.isArray(this.adminProgramDefaultParts) ? [...this.adminProgramDefaultParts] : [];

    const payload = {
      name,
      shortName,
      defaultPatientPrice: patPrice,
      juniorDoctorRate: juniorRate,
      seniorDoctorRate: seniorRate,
      defaultDoctorRate: juniorRate,
      defaultBodyParts,
      icon,
      isBuiltIn
    };
    if (progId) payload.id = progId;

    const origHtml = btnSave?.innerHTML || '';
    if (btnSave) {
      btnSave.disabled = true;
      btnSave.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> جاري الحفظ...';
    }

    try {
      const saved = await db.saveClinicalProgram(payload);
      const isNew = !progId;
      await db.logAudit(
        isNew ? 'إضافة برنامج علاجي' : 'تعديل برنامج علاجي',
        `قام المدير ${curUser.name || 'مدير المركز'} بـ ${isNew ? 'إضافة' : 'تعديل'} البرنامج العلاجي: ${saved.name} (سعر المريض: ${patPrice > 0 ? patPrice + ' ج.م' : 'غير محدد'} • ممارس: ${juniorRate} ج.م • أخصائي: ${seniorRate} ج.م)`,
        curUser
      );

      this.app.closeModal('modal-admin-program');
      this.app.showToast(`تم حفظ البرنامج العلاجي (${saved.shortName}) بنجاح`);
      await this.loadClinicalPrograms();
      this.renderNewUserProgramRates();
      if (this.app?.sessionsManager?.renderSessionProgramsList) {
        this.app.sessionsManager.renderSessionProgramsList();
      }
      if (this.app?.patientsManager?.renderAllProgramsLists) {
        this.app.patientsManager.renderAllProgramsLists();
      }
      if (this.app?.financeManager) {
        this.app.financeManager.invalidateCache?.();
      }
    } catch (err) {
      console.error('Save program error:', err);
      await this.app.showAlert(err.message || 'فشل حفظ البرنامج العلاجي.', 'خطأ', 'danger');
    } finally {
      if (btnSave) {
        btnSave.disabled = false;
        btnSave.innerHTML = origHtml;
      }
    }
  }

  async toggleProgramStatus(programId, currentActive) {
    const curUser = auth.getCurrentUser();
    if (!curUser || curUser.role !== 'admin') {
      await this.app.showAlert('عذراً، هذه الصلاحية لمدير المركز فقط.', 'تنبيه', 'warning');
      return;
    }

    const prog = db.getClinicalProgramById(programId);
    if (!prog) return;

    if (prog.id === 'regular') {
      await this.app.showAlert('لا يمكن تعطيل البرنامج العام الأساسي للمركز.', 'تنبيه', 'warning');
      return;
    }

    const actionText = currentActive ? 'تعطيل' : 'تفعيل';
    const confirmMsg = `هل أنت متأكد من ${actionText} البرنامج العلاجي (${prog.shortName || prog.name})؟`;
    const confirmed = await (this.app?.showConfirm ? this.app.showConfirm(confirmMsg, 'تأكيد الإجراء') : window.confirm(confirmMsg));
    if (!confirmed) return;

    try {
      await db.toggleClinicalProgramStatus(programId, !currentActive);
      await db.logAudit(
        'تعديل حالة برنامج علاجي',
        `قام المدير ${curUser.name || 'مدير المركز'} بـ ${actionText} البرنامج العلاجي: ${prog.name}`,
        curUser
      );

      this.app.showToast(`تم ${actionText} البرنامج العلاجي (${prog.shortName || prog.name}) بنجاح`);
      await this.loadClinicalPrograms();
      if (this.app?.sessionsManager?.renderSessionProgramsList) {
        this.app.sessionsManager.renderSessionProgramsList();
      }
      if (this.app?.patientsManager?.renderAllProgramsLists) {
        this.app.patientsManager.renderAllProgramsLists();
      }
    } catch (err) {
      console.error('Toggle program error:', err);
      await this.app.showAlert(err.message || 'فشل تعديل حالة البرنامج.', 'خطأ', 'danger');
    }
  }

  async handleAuditDateFilter(isoDate) {
    if (!isoDate) {
      await this.clearAuditDateFilter();
      return;
    }
    this.currentAuditDate = isoDate;
    await this.loadAuditLogs(true);
  }

  async clearAuditDateFilter() {
    const auditDateFilter = document.getElementById('audit-date-filter');
    if (auditDateFilter) {
      auditDateFilter.value = '';
      if (auditDateFilter.dataset) auditDateFilter.dataset.isoDate = '';
    }
    this.currentAuditDate = null;
    await this.loadAuditLogs(true);
  }

  async loadAuditLogs(forceRefresh = false) {
    const mobLogs = document.getElementById('audit-log-mobile-cards');
    if (!mobLogs) return;

    // Automatic 60-day audit log purge in background
    try { await db.purgeOldAuditLogs(); } catch (_) {}

    mobLogs.innerHTML = `
      <div style="text-align: center; padding: 25px; color: var(--text-muted);">
        <i class="fa-solid fa-spinner fa-spin" style="font-size: 1.2rem; color: var(--primary);"></i>
        <div style="margin-top: 8px; font-size: 0.85rem; font-weight: 600;">جاري تحميل حركات الرقابة...</div>
      </div>
    `;

    try {
      const options = {
        limitCount: this.PAGE_SIZE,
        targetDate: this.currentAuditDate,
        forceRefresh
      };
      const fetchedLogs = await db.getAuditLogs(options, forceRefresh);
      this.auditLogs = Array.isArray(fetchedLogs) ? [...fetchedLogs] : [];
      this.hasMoreAudit = this.auditLogs.length >= this.PAGE_SIZE;
    } catch (err) {
      console.warn('Error loading audit logs:', err.message);
      this.auditLogs = [];
      this.hasMoreAudit = false;
    }

    this.renderAuditTimeline();
  }

  async loadMoreAuditLogs() {
    if (this.isLoadingMoreAudit || !this.hasMoreAudit || this.auditLogs.length === 0) return;
    const btn = document.getElementById('btn-load-more-audit');
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = `
        <i class="fa-solid fa-spinner fa-spin"></i>
        <span>جاري تحميل الحركات الأقدم...</span>
      `;
    }

    this.isLoadingMoreAudit = true;
    try {
      const oldestLog = this.auditLogs[this.auditLogs.length - 1];
      const oldestTimestamp = oldestLog?.timestampRaw;
      if (!oldestTimestamp) {
        this.hasMoreAudit = false;
        this.renderAuditTimeline();
        return;
      }

      const options = {
        limitCount: this.PAGE_SIZE,
        beforeTimestamp: oldestTimestamp,
        targetDate: this.currentAuditDate
      };

      const olderLogs = await db.getAuditLogs(options, true);
      if (Array.isArray(olderLogs) && olderLogs.length > 0) {
        this.auditLogs.push(...olderLogs);
        this.hasMoreAudit = olderLogs.length >= this.PAGE_SIZE;
      } else {
        this.hasMoreAudit = false;
      }
    } catch (err) {
      console.warn('Error loading older audit logs:', err.message);
      await this.app.showAlert('فشل تحميل الحركات الأقدم.', 'خطأ', 'danger');
    } finally {
      this.isLoadingMoreAudit = false;
      this.renderAuditTimeline();
    }
  }

  renderAuditTimeline() {
    const mobLogs = document.getElementById('audit-log-mobile-cards');
    if (!mobLogs) return;

    // Update KPI Stat
    const auditCountEl = document.getElementById('stat-admin-audit-count');
    if (auditCountEl) auditCountEl.textContent = toArabicDigits(this.auditLogs.length);

    // Update Header Badge Info
    const badgeInfo = document.getElementById('badge-admin-audit-info');
    if (badgeInfo) {
      if (this.currentAuditDate) {
        badgeInfo.textContent = `تصفية: ${toArabicDate(this.currentAuditDate)}`;
      } else {
        badgeInfo.textContent = `أحدث الحركات • تنظيف تلقائي 60 يوم`;
      }
    }

    if (this.auditLogs.length === 0) {
      if (this.currentAuditDate) {
        mobLogs.innerHTML = `
          <div class="hero-styled-card" style="text-align: center; color: var(--text-muted); padding: 25px;">
            <i class="fa-regular fa-calendar-xmark" style="font-size: 1.5rem; margin-bottom: 8px; display: block; color: var(--text-muted);"></i>
            لا توجد حركات رقابة مسجلة في تاريخ ${escapeHTML(toArabicDate(this.currentAuditDate))}.
          </div>
        `;
      } else {
        mobLogs.innerHTML = `
          <div class="hero-styled-card" style="text-align: center; color: var(--text-muted); padding: 25px;">
            لا توجد حركات رقابة مسجلة حتى الآن.
          </div>
        `;
      }
      return;
    }

    const itemsHtml = this.auditLogs.map((l) => {
      const isDoc = (l.userRole === 'doctor' || (l.userName && l.userName.startsWith('د.')));
      const displayName = isDoc ? formatDoctorName(l.userName) : (l.userName || 'مستخدم المركز');
      const safeName = escapeHTML(displayName);
      const safeRole = escapeHTML(l.userRole || 'staff');
      const roleLabel = escapeHTML(RolesManager.getRoleLabel(l.userRole));
      const safeAction = escapeHTML(l.actionType || 'إجراء');
      const safeDesc = escapeHTML(l.description || '');
      const safeTime = escapeHTML(l.timestamp || '');

      return `
        <div class="audit-mobile-item">
          <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
            <span class="badge badge-direct" style="font-size: 0.76rem; font-weight: 800; padding: 3px 8px; border-radius: 6px;">
              ${safeAction}
            </span>
            <span style="font-size: 0.74rem; color: var(--text-muted); font-weight: 600;">
              <i class="fa-regular fa-clock" style="font-size: 0.7rem;"></i> ${safeTime}
            </span>
          </div>
          <div style="font-weight: 700; font-size: 0.88rem; color: var(--text-main); margin: 6px 0;">
            ${safeDesc}
          </div>
          <div style="display: flex; align-items: center; gap: 6px; font-size: 0.78rem; color: var(--text-muted);">
            <i class="fa-solid fa-user-pen" style="color: var(--primary);"></i>
            <span style="font-weight: 700; color: var(--text-main);">${safeName}</span>
            <span>•</span>
            <span class="badge badge-role-${safeRole}" style="font-size: 0.68rem; padding: 2px 6px;">${roleLabel}</span>
          </div>
        </div>
      `;
    }).join('');

    const moreButtonHtml = this.hasMoreAudit ? `
      <button type="button" id="btn-load-more-audit" class="btn-load-more-audit" aria-label="تحميل 10 حركات أقدم">
        <i class="fa-solid fa-clock-rotate-left"></i>
        <span>تحميل 10 حركات أقدم</span>
      </button>
    ` : (this.auditLogs.length > 0 ? `
      <div class="audit-all-loaded-notice">
        <i class="fa-solid fa-check-circle" style="color: var(--success); margin-left: 4px;"></i>
        تم عرض جميع الحركات السابقة (${toArabicDigits(this.auditLogs.length)} حركة)
      </div>
    ` : '');

    mobLogs.innerHTML = `
      <div class="audit-mobile-timeline">
        ${itemsHtml}
        ${moreButtonHtml}
      </div>
    `;

    if (this.hasMoreAudit) {
      document.getElementById('btn-load-more-audit')?.addEventListener('click', () => {
        this.loadMoreAuditLogs();
      });
    }
  }

  // ================= 3D Stack Deck Handler (Admin Staff Members) =================
  initStackDeck(prefix) {
    if (typeof window !== 'undefined' && window.innerWidth >= 768) return;
    initStackDeck(prefix);
  }

  // ================= Clinic Profile & Dynamic Branding Settings =================
  populateClinicSettingsForm() {
    const brandInp = document.getElementById('clinic-setting-brand-name');
    if (!brandInp) return;

    const shortInp = document.getElementById('clinic-setting-short-name');
    const currInp = document.getElementById('clinic-setting-currency');
    const dirNameInp = document.getElementById('clinic-setting-director-name');
    const dirTitleInp = document.getElementById('clinic-setting-director-title');
    const phoneInp = document.getElementById('clinic-setting-phone');
    const addrInp = document.getElementById('clinic-setting-address');
    const emailInp = document.getElementById('clinic-setting-email');
    const logoInp = document.getElementById('clinic-setting-logo-url');

    brandInp.value = CLINIC_CONFIG.brandName || '';
    if (shortInp) shortInp.value = CLINIC_CONFIG.shortName || '';
    if (currInp) currInp.value = CLINIC_CONFIG.settings?.defaultCurrency || 'ج.م';
    if (dirNameInp) dirNameInp.value = CLINIC_CONFIG.director?.name || '';
    if (dirTitleInp) dirTitleInp.value = CLINIC_CONFIG.director?.title || '';
    if (phoneInp) phoneInp.value = CLINIC_CONFIG.contact?.phone || '';
    if (addrInp) addrInp.value = CLINIC_CONFIG.contact?.address || '';
    if (emailInp) emailInp.value = CLINIC_CONFIG.contact?.email || '';
    if (logoInp) logoInp.value = CLINIC_CONFIG.logoUrl || '';

    const logoPreviewImg = document.getElementById('clinic-logo-preview-img');
    const logoPlaceholder = document.getElementById('clinic-logo-placeholder');
    const btnRemoveLogo = document.getElementById('btn-remove-clinic-logo');

    if (CLINIC_CONFIG.logoUrl) {
      if (logoPreviewImg) {
        logoPreviewImg.src = CLINIC_CONFIG.logoUrl;
        logoPreviewImg.classList.remove('d-none');
      }
      if (logoPlaceholder) logoPlaceholder.classList.add('d-none');
      if (btnRemoveLogo) btnRemoveLogo.classList.remove('d-none');
    } else {
      if (logoPreviewImg) {
        logoPreviewImg.src = '';
        logoPreviewImg.classList.add('d-none');
      }
      if (logoPlaceholder) logoPlaceholder.classList.remove('d-none');
      if (btnRemoveLogo) btnRemoveLogo.classList.add('d-none');
    }
  }

  async handleSaveClinicSettings(e) {
    if (e) e.preventDefault();
    const btnSave = document.getElementById('btn-save-clinic-settings');
    const brandName = document.getElementById('clinic-setting-brand-name')?.value?.trim() || '';
    if (!brandName) {
      if (typeof this.app?.showAlert === 'function') {
        await this.app.showAlert('يرجى كتابة اسم المركز بالكامل.', 'بيانات ناقصة', 'warning');
      }
      return;
    }

    const shortName = document.getElementById('clinic-setting-short-name')?.value?.trim() || brandName;
    const defaultCurrency = document.getElementById('clinic-setting-currency')?.value?.trim() || 'ج.م';
    const directorName = document.getElementById('clinic-setting-director-name')?.value?.trim() || '';
    const directorTitle = document.getElementById('clinic-setting-director-title')?.value?.trim() || '';
    const phone = document.getElementById('clinic-setting-phone')?.value?.trim() || '';
    const address = document.getElementById('clinic-setting-address')?.value?.trim() || '';
    const email = document.getElementById('clinic-setting-email')?.value?.trim() || '';
    const logoUrl = document.getElementById('clinic-setting-logo-url')?.value?.trim() || '';

    const originalBtnHtml = btnSave?.innerHTML || '';
    if (btnSave) {
      btnSave.disabled = true;
      btnSave.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> <span>جاري الحفظ...</span>';
    }

    try {
      await db.saveClinicSettings({
        brandName,
        shortName,
        logoUrl,
        director: {
          name: directorName ? formatDoctorName(directorName) : '',
          title: directorTitle
        },
        contact: {
          phone,
          address,
          email
        },
        settings: {
          defaultCurrency
        }
      }, auth.getCurrentUser());

      if (typeof this.app?.applyClinicBranding === 'function') {
        this.app.applyClinicBranding();
      }

      if (typeof this.app?.showToast === 'function') {
        this.app.showToast('تم حفظ وتحديث إعدادات وهوية المركز بنجاح', 'success');
      }
    } catch (err) {
      console.error('Error saving clinic settings:', err);
      if (typeof this.app?.showAlert === 'function') {
        await this.app.showAlert(`تعذر حفظ إعدادات المركز: ${err.message}`, 'خطأ في الحفظ', 'danger');
      }
    } finally {
      if (btnSave) {
        btnSave.disabled = false;
        btnSave.innerHTML = originalBtnHtml;
      }
    }
  }
}
