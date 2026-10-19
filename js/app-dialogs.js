/**
 * ASCPT Clinic PWA - App Dialogs & Modal Stack Subsystem
 * Encapsulates Custom Dialogs (alert/confirm/prompt), Toast notifications,
 * and unified multi-modal stacking lifecycle & browser history integration.
 */

import { triggerHaptic } from './utils.js';

export class AppDialogsManager {
  /**
   * @param {import('./app.js').App} app - Master application coordinator
   */
  constructor(app) {
    this.app = app;
    this.dialogResolve = null;
    this.openModalStack = [];
    this._toastTimer = null;
  }

  get _openModalStack() {
    return this.openModalStack;
  }

  set _openModalStack(val) {
    this.openModalStack = Array.isArray(val) ? val : [];
  }

  /**
   * Binds action listeners and keyboard navigation for universal modal-custom-dialog.
   */
  bindCustomDialog() {
    const btnConfirm = document.getElementById('dialog-btn-confirm');
    const btnCancel = document.getElementById('dialog-btn-cancel');

    if (btnConfirm) {
      btnConfirm.addEventListener('click', () => {
        const inputEl = document.getElementById('dialog-input');
        const isPrompt = inputEl && !inputEl.classList.contains('d-none') && inputEl.style.display !== 'none';
        const val = isPrompt ? inputEl.value.trim() : true;
        if (inputEl) {
          inputEl.classList.add('d-none');
          inputEl.style.removeProperty('display');
        }
        const res = this.dialogResolve;
        this.dialogResolve = null;
        this.closeModal('modal-custom-dialog');
        if (res) res(val);
      });
    }

    if (btnCancel) {
      btnCancel.addEventListener('click', () => {
        const inputEl = document.getElementById('dialog-input');
        const isPrompt = inputEl && !inputEl.classList.contains('d-none') && inputEl.style.display !== 'none';
        if (inputEl) {
          inputEl.classList.add('d-none');
          inputEl.style.removeProperty('display');
        }
        const res = this.dialogResolve;
        this.dialogResolve = null;
        this.closeModal('modal-custom-dialog');
        if (res) res(isPrompt ? null : false);
      });
    }

    const dialogInput = document.getElementById('dialog-input');
    if (dialogInput) {
      dialogInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          btnConfirm?.click();
        }
      });
    }
  }

  /**
   * Universal themed modal alert dialog returning Promise<void>
   */
  showAlert(message, title = 'تنبيه المركز', type = 'info') {
    return new Promise((resolve) => {
      this.dialogResolve = resolve;
      const inputEl = document.getElementById('dialog-input');
      if (inputEl) {
        inputEl.classList.add('d-none');
        inputEl.style.removeProperty('display');
      }
      const titleEl = document.getElementById('dialog-title');
      const msgEl = document.getElementById('dialog-message');
      const iconEl = document.getElementById('dialog-icon');
      const btnCancel = document.getElementById('dialog-btn-cancel');
      const btnConfirm = document.getElementById('dialog-btn-confirm');

      if (titleEl) titleEl.textContent = title;
      if (msgEl) msgEl.textContent = message;
      if (btnCancel) {
        btnCancel.classList.add('d-none');
        btnCancel.style.removeProperty('display');
      }
      if (btnConfirm) {
        btnConfirm.textContent = 'حسناً';
        btnConfirm.className = 'btn btn-primary';
      }

      if (iconEl) {
        iconEl.className = `custom-dialog-icon ${type}`;
        if (type === 'warning') iconEl.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i>';
        else if (type === 'danger') iconEl.innerHTML = '<i class="fa-solid fa-circle-exclamation"></i>';
        else if (type === 'success') iconEl.innerHTML = '<i class="fa-solid fa-circle-check"></i>';
        else iconEl.innerHTML = '<i class="fa-solid fa-circle-info"></i>';
      }

      this.openModal('modal-custom-dialog');
    });
  }

  /**
   * Universal themed confirmation dialog returning Promise<boolean>
   */
  showConfirm(message, title = 'تأكيد الإجراء', confirmText = 'تأكيد', cancelText = 'إلغاء', confirmClass = 'btn btn-danger', iconType = 'warning') {
    return new Promise((resolve) => {
      this.dialogResolve = resolve;
      const inputEl = document.getElementById('dialog-input');
      if (inputEl) {
        inputEl.classList.add('d-none');
        inputEl.style.removeProperty('display');
      }
      const titleEl = document.getElementById('dialog-title');
      const msgEl = document.getElementById('dialog-message');
      const iconEl = document.getElementById('dialog-icon');
      const btnCancel = document.getElementById('dialog-btn-cancel');
      const btnConfirm = document.getElementById('dialog-btn-confirm');

      if (titleEl) titleEl.textContent = title;
      if (msgEl) msgEl.textContent = message;
      if (btnCancel) {
        btnCancel.textContent = cancelText;
        btnCancel.classList.remove('d-none');
        btnCancel.style.removeProperty('display');
      }
      if (btnConfirm) {
        btnConfirm.textContent = confirmText;
        btnConfirm.className = confirmClass;
      }

      if (iconEl) {
        iconEl.className = "custom-dialog-icon " + (iconType || "warning");
        iconEl.innerHTML = iconType === 'warning'
          ? '<i class="fa-solid fa-triangle-exclamation"></i>'
          : (iconType === 'danger' ? '<i class="fa-solid fa-circle-exclamation"></i>' : '<i class="fa-solid fa-circle-info"></i>');
      }

      this.openModal('modal-custom-dialog');
    });
  }

  /**
   * Universal single-input prompt modal returning Promise<string|null>
   */
  showPrompt(message, title = 'إدخال بيانات', placeholder = '', isPassword = false) {
    return new Promise((resolve) => {
      this.dialogResolve = resolve;
      const titleEl = document.getElementById('dialog-title');
      const msgEl = document.getElementById('dialog-message');
      const iconEl = document.getElementById('dialog-icon');
      const inputEl = document.getElementById('dialog-input');
      const btnCancel = document.getElementById('dialog-btn-cancel');
      const btnConfirm = document.getElementById('dialog-btn-confirm');

      if (titleEl) titleEl.textContent = title;
      if (msgEl) msgEl.textContent = message;
      if (btnCancel) {
        btnCancel.classList.remove('d-none');
        btnCancel.style.removeProperty('display');
        btnCancel.textContent = 'إلغاء';
      }
      if (btnConfirm) {
        btnConfirm.textContent = 'تأكيد';
        btnConfirm.className = 'btn btn-primary';
      }

      if (inputEl) {
        inputEl.classList.remove('d-none');
        inputEl.style.removeProperty('display');
        inputEl.value = '';
        inputEl.placeholder = placeholder;
        inputEl.style.webkitTextSecurity = isPassword ? 'disc' : 'none';
      }

      if (iconEl) {
        iconEl.className = 'custom-dialog-icon info';
        iconEl.innerHTML = isPassword ? '<i class="fa-solid fa-key"></i>' : '<i class="fa-solid fa-pen-to-square"></i>';
      }

      this.openModal('modal-custom-dialog');
      setTimeout(() => {
        if (inputEl) inputEl.focus();
      }, 150);
    });
  }

  /**
   * Opens modal by ID with sub-modal dynamic z-index stacking and history state sentinel
   */
  openModal(modalId, options = {}) {
    const modal = document.getElementById(modalId);
    if (modal) {
      // NOTE: toasts are intentionally left visible (z-index sits above modals);
      // hiding them here used to swallow save confirmations shown just before a modal.
      if (options.noSlide) {
        modal.classList.add('modal-no-slide');
      } else {
        modal.classList.remove('modal-no-slide');
      }
      modal.classList.add('active');

      if (!this._openModalStack) this._openModalStack = [];
      if (!this._openModalStack.includes(modalId)) {
        this._openModalStack.push(modalId);
      }
      document.body.classList.add('modal-open');

      // Automatic sub-modal stacking guardrail: ensure nested modals always sit above their parents
      if (this._openModalStack.length > 1 && modalId !== 'modal-custom-dialog') {
        const stackDepth = this._openModalStack.indexOf(modalId);
        const dynamicZ = 1000 + (stackDepth * 100);
        try {
          const currentZ = parseInt(window.getComputedStyle(modal).zIndex, 10) || 1000;
          if (currentZ < dynamicZ) {
            modal.style.zIndex = dynamicZ;
          }
        } catch (_) {
          modal.style.zIndex = dynamicZ;
        }
      }

      // Maintain exactly one active modal sentinel in browser history
      // so the Android hardware back gesture closes the modal instead of exiting the PWA
      if (modalId !== 'modal-auth' && !options.alreadyInHistory) {
        if (!history.state || !history.state.isModal) {
          history.pushState({ isModal: true, modalId: modalId, view: this.app?.currentView || '' }, '');
        }
      }
    }
  }

  /**
   * Closes modal by ID, cleans stacking z-index, resolves dialog promise if needed,
   * unlocks body scroll when stack is empty, and synchronizes history state.
   */
  closeModal(modalId, options = {}) {
    const modal = document.getElementById(modalId);
    if (modal) {
      modal.classList.remove('active');
      modal.classList.remove('modal-no-slide');
      modal.style.removeProperty('z-index');
      if (modalId === 'modal-image-lightbox') {
        modal.style.display = 'none';
        modal.classList.add('d-none');
      }
    }
    if (modalId === 'modal-custom-dialog' && this.dialogResolve) {
      const res = this.dialogResolve;
      this.dialogResolve = null;
      res(false);
    }

    if (this._openModalStack) {
      this._openModalStack = this._openModalStack.filter(id => id !== modalId);
    }
    if (!this._openModalStack || this._openModalStack.length === 0) {
      document.body.classList.remove('modal-open');
    }

    // When the last open modal closes via on-screen action (not popstate or skipHistory),
    // cleanly consume the history sentinel so history stack never accumulates dead entries
    if (!options.isFromPopstate && !options.skipHistory && !options.keepHistory && (!this._openModalStack || this._openModalStack.length === 0)) {
      if (history.state && history.state.isModal) {
        history.back();
      }
    }
  }

  /**
   * System-wide toast notification popup with haptic feedback and error styling
   */
  showToast(message, type = 'success') {
    const toast = document.getElementById('toast-notification');
    const msgEl = document.getElementById('toast-message');
    const iconEl = document.getElementById('toast-icon');
    if (toast && msgEl) {
      toast.style.removeProperty('display');
      triggerHaptic(type === 'error' ? 'warning' : 'success');
      msgEl.textContent = message;
      toast.className = 'toast-capsule';
      if (type === 'error' || message.includes('خطأ') || message.includes('فشل') || message.includes('غير مسموح')) {
        toast.classList.add('is-error');
        if (iconEl) iconEl.className = 'fa-solid fa-circle-xmark';
      } else if (type === 'warning' || message.includes('تنبيه') || message.includes('يرجى') || message.includes('برجاء')) {
        toast.classList.add('is-warning');
        if (iconEl) iconEl.className = 'fa-solid fa-triangle-exclamation';
      } else {
        toast.classList.add('is-success');
        if (iconEl) iconEl.className = 'fa-solid fa-circle-check';
      }

      if (this._toastTimer) clearTimeout(this._toastTimer);
      // Offline-saves stay visible longer so a later connectivity toast can't hide them.
      const stickyOffline = typeof message === 'string' && message.includes('سيُرسل تلقائيا');
      // Record last toast for on-device diagnostics (tap version x5).
      try { localStorage.setItem('ascpt_last_toast', JSON.stringify({ msg: message, at: new Date().toISOString() })); } catch (_) {}
      // Force reflow for smooth re-trigger
      void toast.offsetWidth;
      toast.classList.add('show');
      this._toastTimer = setTimeout(() => {
        toast.classList.remove('show');
      }, stickyOffline ? 30000 : 3200);
    }
  }
}
