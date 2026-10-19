import { db } from './db.js';
import { escapeHTML, toArabicDigits } from './utils.js';

// =========================================================================
// ASCPT Clinic PWA — Custom Dropdown Pickers & Multi-Select Module
// Dedicated Manager for Touch-Friendly Custom Select Menus, Universal Multi-Select,
// Dynamic Clinical Options CRUD, and Insurance Company Pickers
// =========================================================================

export class AppCustomSelectManager {
  constructor(app) {
    this.app = app;
    this.activeMultiPicker = null;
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
    this.activeMultiPicker = {
      category,
      title,
      selected: isSingleSelect ? (currentSelected ? [currentSelected] : []) : [...currentSelected],
      onConfirm,
      isSingleSelect,
      contractType
    };

    const titleEl = document.getElementById('multi-picker-title');
    if (titleEl) titleEl.innerHTML = `<i class="fa-solid fa-list-check text-primary"></i> ${title}`;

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
    }

    const filtered = options;

    if (filtered.length === 0) {
      container.innerHTML = `
        <div style="text-align: center; color: var(--text-muted); padding: 24px; font-size: 0.88rem;">
          <i class="fa-solid fa-folder-open" style="font-size: 1.5rem; display: block; margin-bottom: 8px; color: var(--text-muted);"></i>
          لا توجد خيارات مضافة حالياً. اضغط على "إضافة خيار" بالأسفل لإضافة أول عنصر.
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
    const { selected, onConfirm } = this.activeMultiPicker;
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
