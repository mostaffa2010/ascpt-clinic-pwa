import { db } from './db.js';
import { escapeHTML, normalizeArabic, toArabicDigits } from './utils.js';

// =========================================================================
// ASCPT Clinic PWA — Custom Dropdown Pickers & Multi-Select Module
// Dedicated Manager for Touch-Friendly Custom Select Menus, Universal Multi-Select,
// Dynamic Clinical Options CRUD, and Insurance Company Pickers
// =========================================================================

export class AppCustomSelectManager {
  constructor(app) {
    this.app = app;
    this.activeMultiPicker = null;
    this.multiPickerSearchQuery = '';
  }

  isSheetClinicalCategory(category) {
    return category === 'modality' || category === 'procedure' || category === 'exercise';
  }

  getSortedClinicalOptionsByUsage(category, rawOptions = []) {
    if (!Array.isArray(rawOptions) || rawOptions.length <= 1) return [...(rawOptions || [])];
    if (!this.isSheetClinicalCategory(category)) return [...rawOptions];

    const sheetFieldMap = {
      modality: 'modalities',
      procedure: 'procedures',
      exercise: 'exercises'
    };
    const sheetField = sheetFieldMap[category];
    const usageMap = new Map();

    // 1. Count actual clinical usage across all cached patient sheets (0 Firestore reads)
    try {
      const patients = this.app?.patientsManager?.patients || db._patientsCache || [];
      if (Array.isArray(patients) && sheetField) {
        for (const p of patients) {
          const items = p?.clinicalSheet?.[sheetField];
          if (Array.isArray(items)) {
            for (const item of items) {
              const key = String(item || '').trim();
              if (key) {
                usageMap.set(key, (usageMap.get(key) || 0) + 1);
              }
            }
          }
        }
      }
    } catch (_) {}

    // 2. Include local usage counters recorded during selections on this device
    try {
      const rawLocal = localStorage.getItem('ascpt_clinical_options_usage');
      if (rawLocal) {
        const parsed = JSON.parse(rawLocal);
        const catCounts = parsed && parsed[category];
        if (catCounts && typeof catCounts === 'object') {
          for (const [optName, cnt] of Object.entries(catCounts)) {
            const key = String(optName || '').trim();
            const num = Number(cnt) || 0;
            if (key && num > 0) {
              usageMap.set(key, (usageMap.get(key) || 0) + num);
            }
          }
        }
      }
    } catch (_) {}

    return rawOptions
      .map((opt, idx) => {
        const name = String(typeof opt === 'object' ? opt.name : opt).trim();
        return {
          opt,
          idx,
          count: usageMap.get(name) || 0
        };
      })
      .sort((a, b) => (b.count !== a.count) ? (b.count - a.count) : (a.idx - b.idx))
      .map(entry => entry.opt);
  }

  recordClinicalOptionsUsage(category, items = []) {
    if (!this.isSheetClinicalCategory(category) || !Array.isArray(items) || items.length === 0) return;
    try {
      const rawLocal = localStorage.getItem('ascpt_clinical_options_usage');
      const store = rawLocal ? (JSON.parse(rawLocal) || {}) : {};
      if (!store[category] || typeof store[category] !== 'object') {
        store[category] = {};
      }
      for (const item of items) {
        const key = String(item || '').trim();
        if (key) {
          store[category][key] = (Number(store[category][key]) || 0) + 1;
        }
      }
      localStorage.setItem('ascpt_clinical_options_usage', JSON.stringify(store));
    } catch (_) {}
  }

  handleMultiPickerSearchInput(val = '') {
    this.multiPickerSearchQuery = String(val || '').trim();
    const btnClear = document.getElementById('btn-clear-multi-picker-search');
    if (btnClear) {
      btnClear.classList.toggle('d-none', !this.multiPickerSearchQuery);
    }
    this.renderMultiPickerOptions();
  }

  clearMultiPickerSearch() {
    this.multiPickerSearchQuery = '';
    const searchInp = document.getElementById('multi-picker-search-input');
    const btnClear = document.getElementById('btn-clear-multi-picker-search');
    if (searchInp) searchInp.value = '';
    if (btnClear) btnClear.classList.add('d-none');
    this.renderMultiPickerOptions();
  }

  openModal(modalId) {
    if (this.app?.openModal) return this.app.openModal(modalId);
  }

  closeModal(modalId) {
    if (this.app?.closeModal) return this.app.closeModal(modalId);
  }

  showPrompt(msg, title, placeholder) {
    if (this.app?.showPrompt) return this.app.showPrompt(msg, title, placeholder);
  }

  showConfirm(msg, title) {
    if (this.app?.showConfirm) return this.app.showConfirm(msg, title);
  }

  showToast(msg, type) {
    if (this.app?.showToast) return this.app.showToast(msg, type);
  }

  // ================= Custom Picker Management =================
  openCustomPicker(selectId, modalTitle = 'اختر من القائمة') {
    const select = document.getElementById(selectId);
    if (!select) return;

    const titleEl = document.getElementById('custom-picker-title');
    if (titleEl) {
      const isFilter = (modalTitle || '').includes('تصفية');
      const iconClass = isFilter ? 'fa-solid fa-filter' : 'fa-solid fa-list-check';
      titleEl.innerHTML = `<i class="${iconClass}" style="color: var(--primary);"></i> <span>${escapeHTML(modalTitle)}</span>`;
    }

    const container = document.getElementById('custom-picker-list');
    if (!container) return;

    const options = Array.from(select.options).filter(opt => opt.value !== '');
    const currentVal = select.value;

    container.innerHTML = options.map((opt) => {
      const isSelected = opt.value === currentVal;
      const contractType = opt.getAttribute('data-contract') || '';
      let badgeHtml = '';
      if (contractType === 'direct') {
        badgeHtml = `<span class="badge" style="font-size: 0.72rem; padding: 2px 8px; font-weight: 800; background: rgba(56, 189, 248, 0.15); color: var(--primary); border: 1px solid rgba(56, 189, 248, 0.3); border-radius: 6px; white-space: nowrap;">تعاقد مباشر</span>`;
      } else if (contractType === 'indirect') {
        badgeHtml = `<span class="badge" style="font-size: 0.72rem; padding: 2px 8px; font-weight: 800; background: rgba(251, 191, 36, 0.15); color: var(--warning); border: 1px solid rgba(251, 191, 36, 0.3); border-radius: 6px; white-space: nowrap;">تعاقد غير مباشر</span>`;
      }

      // Clean company display name by removing the parenthetical contract tag if present
      const cleanLabel = opt.text.replace(/\s*\((تعاقد مباشر|تعاقد غير مباشر)\)\s*/g, '').trim();

      return `
        <div class="custom-picker-row ${isSelected ? 'active-choice' : ''}" data-select-id="${selectId}" data-select-value="${escapeHTML(opt.value)}" style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
          <span style="font-weight: 700; color: var(--text-main);">${escapeHTML(cleanLabel)}</span>
          <div style="display: flex; align-items: center; gap: 8px;">
            ${badgeHtml}
            ${isSelected ? '<i class="fa-solid fa-check check-icon" style="color: var(--primary);"></i>' : ''}
          </div>
        </div>
      `;
    }).join('');

    this.openModal('modal-custom-picker');
  }

  selectCustomOption(selectId, value) {
    const select = document.getElementById(selectId);
    if (!select) return;

    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    this.updateCustomSelectDisplay(selectId);
    this.closeModal('modal-custom-picker');
  }

  updateCustomSelectDisplay(selectId) {
    const select = document.getElementById(selectId);
    const btn = document.getElementById(`btn-select-${selectId}`);
    if (!select || !btn) return;

    const textSpan = btn.querySelector('.btn-text');
    if (textSpan) {
      const selectedOpt = select.options[select.selectedIndex];
      if (!selectedOpt || !selectedOpt.value) {
        if (selectId === 'session-doctor-select' || selectId === 'appt-doctor-select' || selectId === 'batch-hv-doctor' || selectId === 'walkin-doctor-select') {
          textSpan.textContent = '-- اضغط لاختيار الطبيب المعالج --';
        } else if (selectId === 'walkin-slot-select') {
          textSpan.textContent = '-- اختر الفترة --';
        } else {
          textSpan.textContent = selectedOpt ? selectedOpt.text : '-- اختر --';
        }
      } else {
        textSpan.textContent = selectedOpt.text;
      }
    }
  }

  // ================= Universal Multi-Select & Option Management Custom Picker =================
  openMultiPicker({ category, title, currentSelected = [], onConfirm, isSingleSelect = false, contractType = null }) {
    const initialSelected = isSingleSelect ? (currentSelected ? [currentSelected] : []) : [...currentSelected];
    this.activeMultiPicker = {
      category,
      title,
      initialSelected: [...initialSelected],
      selected: [...initialSelected],
      onConfirm,
      isSingleSelect,
      contractType
    };
    this.multiPickerSearchQuery = '';

    const titleEl = document.getElementById('multi-picker-title');
    if (titleEl) titleEl.innerHTML = `<i class="fa-solid fa-list-check text-primary"></i> ${title}`;

    const searchWrap = document.getElementById('multi-picker-search-wrap');
    const searchInput = document.getElementById('multi-picker-search-input');
    const btnClearSearch = document.getElementById('btn-clear-multi-picker-search');
    const showSearch = this.isSheetClinicalCategory(category);
    if (searchWrap) {
      searchWrap.classList.toggle('d-none', !showSearch);
    }
    if (searchInput) {
      searchInput.value = '';
      const placeholders = {
        modality: 'ابحث في الأجهزة والوسائل الفيزيائية...',
        procedure: 'ابحث في الإجراءات والعلاج اليدوي...',
        exercise: 'ابحث في التمارين العلاجية...'
      };
      searchInput.placeholder = placeholders[category] || 'ابحث في القائمة...';
    }
    if (btnClearSearch) {
      btnClearSearch.classList.add('d-none');
    }

    const confirmBtn = document.getElementById('btn-multi-picker-confirm');
    if (confirmBtn) {
      confirmBtn.classList.toggle('d-none', isSingleSelect);
      confirmBtn.style.removeProperty('display');
    }

    this.renderMultiPickerOptions();
    this.openModal('modal-multi-picker');
  }

  renderMultiPickerOptions() {
    if (!this.activeMultiPicker) return;
    const { category, selected, isSingleSelect, contractType } = this.activeMultiPicker;
    const container = document.getElementById('multi-picker-options-list');
    if (!container) return;

    let options = [];
    if (category === 'insurance_company') {
      if (contractType) {
        options = db.getInsuranceCompanies(contractType).map(c => ({ name: c, contract: contractType }));
      } else {
        const direct = db.getInsuranceCompanies('direct').map(c => ({ name: c, contract: 'direct' }));
        const indirect = db.getInsuranceCompanies('indirect').map(c => ({ name: c, contract: 'indirect' }));
        options = [...direct, ...indirect];
      }
    } else if (category === 'card_treatments') {
      const modalities = (typeof db !== 'undefined' && db.getClinicalOptions) ? db.getClinicalOptions('modality') : [];
      const defaultTreatments = ['pulsed Ultrasound', 'Heat application', 'Interferential current', 'Therapeutic ex', 'Laser Therapy', 'Cryotherapy'];
      options = (modalities && modalities.length > 0) ? modalities : defaultTreatments;
    } else {
      options = db.getClinicalOptions(category);
      if (this.isSheetClinicalCategory(category)) {
        options = this.getSortedClinicalOptionsByUsage(category, options);
      }
    }

    let filtered = options;
    const rawQuery = (this.multiPickerSearchQuery || '').trim();
    if (rawQuery && this.isSheetClinicalCategory(category)) {
      const normQuery = normalizeArabic(rawQuery);
      const lowerQuery = rawQuery.toLowerCase();
      filtered = options.filter(opt => {
        const name = String(typeof opt === 'object' ? opt.name : opt);
        return normalizeArabic(name).includes(normQuery) || name.toLowerCase().includes(lowerQuery);
      });
    }

    if (filtered.length === 0) {
      const emptyMsg = (rawQuery && this.isSheetClinicalCategory(category))
        ? 'لا توجد نتائج مطابقة للبحث. يمكنك إضافته من زر "إضافة خيار" بالأسفل.'
        : 'لا توجد خيارات مضافة حالياً. اضغط على "إضافة خيار" بالأسفل لإضافة أول عنصر.';
      container.innerHTML = `
        <div style="text-align: center; color: var(--text-muted); padding: 24px; font-size: 0.88rem;">
          <i class="fa-solid ${rawQuery ? 'fa-magnifying-glass' : 'fa-folder-open'}" style="font-size: 1.5rem; display: block; margin-bottom: 8px; color: var(--text-muted);"></i>
          ${emptyMsg}
        </div>
      `;
      this.updateMultiPickerConfirmBtn();
      return;
    }

    container.innerHTML = filtered.map(opt => {
      const name = typeof opt === 'object' ? opt.name : opt;
      const cType = typeof opt === 'object' ? opt.contract : '';
      const isSelected = selected.includes(name);

      let badgeHtml = '';
      if (cType === 'direct') {
        badgeHtml = `<span class="badge" style="font-size: 0.72rem; padding: 2px 8px; font-weight: 800; background: rgba(56, 189, 248, 0.15); color: var(--primary); border: 1px solid rgba(56, 189, 248, 0.3); border-radius: 6px;">تعاقد مباشر</span>`;
      } else if (cType === 'indirect') {
        badgeHtml = `<span class="badge" style="font-size: 0.72rem; padding: 2px 8px; font-weight: 800; background: rgba(251, 191, 36, 0.15); color: var(--warning); border: 1px solid rgba(251, 191, 36, 0.3); border-radius: 6px;">تعاقد غير مباشر</span>`;
      }

      const iconClass = isSingleSelect
        ? (isSelected ? 'fa-solid fa-circle-dot' : 'fa-regular fa-circle')
        : (isSelected ? 'fa-solid fa-square-check' : 'fa-regular fa-square');

      return `
        <div class="multi-picker-row ${isSelected ? 'selected active-choice' : ''}" data-val="${escapeHTML(name)}" data-contract="${escapeHTML(cType)}" style="display: flex; align-items: center; justify-content: space-between; padding: 10px 12px; border-radius: 8px; border: 1.5px solid ${isSelected ? 'var(--primary)' : 'var(--border-color)'}; background: ${isSelected ? 'var(--primary-light)' : 'var(--bg-surface)'}; cursor: pointer; transition: all 0.15s ease;">
          <div style="display: flex; align-items: center; gap: 10px; flex: 1;">
            <i class="${iconClass}" style="color: ${isSelected ? 'var(--primary)' : 'var(--text-muted)'}; font-size: 1.15rem; flex-shrink: 0;"></i>
            <span style="font-weight: 700; font-size: 0.9rem; color: var(--text-main);">${escapeHTML(name)}</span>
          </div>
          <div style="display: flex; align-items: center; gap: 8px;">
            ${badgeHtml}
            <button type="button" class="btn-delete-option-direct" data-action="delete-multi-option" data-val="${escapeHTML(name)}" data-contract="${escapeHTML(cType)}" style="background: none; border: none; color: #ef4444; padding: 4px 6px; cursor: pointer; font-size: 0.9rem; border-radius: 4px;" title="حذف من النظام">
              <i class="fa-solid fa-trash-can"></i>
            </button>
          </div>
        </div>
      `;
    }).join('');

    this.updateMultiPickerConfirmBtn();
  }

  updateMultiPickerConfirmBtn() {
    if (!this.activeMultiPicker || this.activeMultiPicker.isSingleSelect) return;
    const count = this.activeMultiPicker.selected.length;
    const txt = document.getElementById('multi-picker-confirm-text');
    if (txt) {
      txt.textContent = `تأكيد الاختيار (${toArabicDigits(count)})`;
    }
  }

  toggleMultiPickerOption(val, contractType = '') {
    if (!this.activeMultiPicker) return;
    const { isSingleSelect, selected, onConfirm } = this.activeMultiPicker;

    if (isSingleSelect) {
      this.activeMultiPicker.selected = [val];
      if (typeof onConfirm === 'function') {
        onConfirm(val, contractType);
      }
      this.closeModal('modal-multi-picker');
      return;
    }

    const idx = selected.indexOf(val);
    if (idx >= 0) {
      selected.splice(idx, 1);
    } else {
      selected.push(val);
    }

    this.renderMultiPickerOptions();
  }

  confirmMultiPickerSelection() {
    if (!this.activeMultiPicker) return;
    const { category, initialSelected = [], selected, onConfirm } = this.activeMultiPicker;
    if (this.isSheetClinicalCategory(category) && Array.isArray(selected)) {
      const newlyAdded = selected.filter(item => !initialSelected.includes(item));
      if (newlyAdded.length > 0) {
        this.recordClinicalOptionsUsage(category, newlyAdded);
      }
    }
    if (typeof onConfirm === 'function') {
      onConfirm(selected);
    }
    this.closeModal('modal-multi-picker');
  }

  async handleMultiPickerAddNew() {
    if (!this.activeMultiPicker) return;
    const { category, contractType } = this.activeMultiPicker;

    const titles = {
      modality: 'إضافة وسيلة فيزيائية جديدة',
      procedure: 'إضافة إجراء علاجي يدوي جديد',
      exercise: 'إضافة تمرين علاجي جديد',
      body_parts: 'إضافة عضو أو منطقة علاجية جديدة',
      card_treatments: 'إضافة وسيلة جديدة لكارت التردد',
      insurance_company: 'إضافة شركة تأمين جديدة'
    };
    const title = titles[category] || 'إضافة خيار جديد';

    const val = await this.showPrompt(
      'اكتب اسم العنصر الجديد لإضافته بشكل دائم للنظام:',
      title,
      'اكتب الاسم هنا...'
    );

    if (val && val.trim()) {
      const cleanVal = val.trim();
      if (category === 'insurance_company') {
        const cType = contractType || 'direct';
        await db.addInsuranceCompany(cType, cleanVal);
        this.activeMultiPicker.selected = [cleanVal];
        if (typeof this.activeMultiPicker.onConfirm === 'function') {
          this.activeMultiPicker.onConfirm(cleanVal, cType);
        }
        this.showToast(`تمت إضافة شركة التأمين: ${cleanVal}`);
        this.closeModal('modal-multi-picker');
        return;
      } else if (category === 'card_treatments') {
        await db.addClinicalOption('modality', cleanVal);
      } else {
        await db.addClinicalOption(category, cleanVal);
      }

      if (!this.activeMultiPicker.selected.includes(cleanVal)) {
        this.activeMultiPicker.selected.push(cleanVal);
      }
      if (this.isSheetClinicalCategory(category)) {
        this.recordClinicalOptionsUsage(category, [cleanVal]);
        this.clearMultiPickerSearch();
      }
      this.showToast(`تمت إضافة: ${cleanVal}`);
      this.renderMultiPickerOptions();
    }
  }

  async handleMultiPickerDeleteOption(val, optContract) {
    if (!this.activeMultiPicker) return;
    const { category, contractType } = this.activeMultiPicker;

    const confirmed = await this.showConfirm(`هل أنت متأكد من حذف "${val}" نهائياً من النظام؟`, 'حذف عنصر');
    if (!confirmed) return;

    if (category === 'insurance_company') {
      const cType = optContract || contractType || 'direct';
      await db.deleteInsuranceCompany(cType, val);
      this.activeMultiPicker.selected = this.activeMultiPicker.selected.filter(x => x !== val);
    } else if (category === 'card_treatments') {
      await db.deleteClinicalOption('modality', val);
      this.activeMultiPicker.selected = this.activeMultiPicker.selected.filter(x => x !== val);
    } else {
      await db.deleteClinicalOption(category, val);
      this.activeMultiPicker.selected = this.activeMultiPicker.selected.filter(x => x !== val);
    }

    this.showToast(`تم حذف: ${val}`);
    this.renderMultiPickerOptions();
  }


}
