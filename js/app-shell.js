/**
 * ASCPT Clinic PWA - App Mobile Shell & Hardware Integration Subsystem
 * Encapsulates Android Hardware Back button & popstate navigation,
 * pull-to-refresh prevention, native context menu locks, and Eastern Arabic digit normalization.
 */

import { toEnglishDigits } from './utils.js';
import { CLINIC_CONFIG } from './clinic-config.js';

export class AppShellManager {
  /**
   * @param {import('./app.js').App} app - Master application coordinator
   */
  constructor(app) {
    this.app = app;
  }

  /**
   * Initialize all shell behaviors in one coordinated call
   */
  initShell() {
    this.bindHardwareBackButton();
    this.disablePullToRefresh();
    this.disableBrowserContextMenu();
    this.bindInputDigitNormalizer();
  }

  /**
   * Delegated listener to convert Eastern Arabic (٠-٩) and Persian (۰-۹) digits to English (0-9)
   * on phone, number, numeric inputs, and search fields to safeguard calculations and queries.
   */
  bindInputDigitNormalizer() {
    document.addEventListener('input', (e) => {
      const target = e.target;
      if (!target || target.tagName !== 'INPUT') return;
      const type = (target.type || 'text').toLowerCase();
      const isNumeric = type === 'tel' ||
        type === 'number' ||
        target.inputMode === 'numeric' ||
        target.id === 'patient-search-input' ||
        target.id === 'appt-picker-search-input' ||
        target.id === 'picker-search-input' ||
        target.id === 'p-phone';

      if (isNumeric && /[٠-٩۰-۹]/.test(target.value)) {
        const start = target.selectionStart;
        const end = target.selectionEnd;
        target.value = toEnglishDigits(target.value);
        if (type !== 'number' && start !== null && end !== null) {
          try {
            target.setSelectionRange(start, end);
          } catch (_) {}
        }
      }
    });
  }

  /**
   * Disables browser context menu and selection start outside text editable fields
   */
  disableBrowserContextMenu() {
    window.addEventListener('contextmenu', (e) => {
      const tag = e.target.tagName;
      if (tag !== 'INPUT' && tag !== 'TEXTAREA' && !e.target.isContentEditable) {
        e.preventDefault();
      }
    });

    window.addEventListener('selectstart', (e) => {
      const tag = e.target.tagName;
      if (tag !== 'INPUT' && tag !== 'TEXTAREA' && !e.target.isContentEditable) {
        e.preventDefault();
      }
    });
  }

  /**
   * Prevents accidental pull-to-refresh on mobile browsers via standard CSS
   */
  disablePullToRefresh() {
    document.documentElement.style.overscrollBehaviorY = 'none';
    document.body.style.overscrollBehaviorY = 'none';
  }

  /**
   * Seamless Android hardware back button gesture integration with modal stack
   * and view navigation hierarchy.
   */
  bindHardwareBackButton() {
    // Initial state setup for dashboard
    if (!history.state) {
      history.replaceState({ view: 'dashboard', depth: 0 }, '');
    }

    window.addEventListener('popstate', async (event) => {
      // 0. If print dialog is active, ignore popstate to prevent accidental back navigation
      if (window.__isPrintingNow) {
        return;
      }

      // 1. If any modal is active, close the topmost modal only
      const activeModals = Array.from(document.querySelectorAll('.modal-backdrop.active:not(#modal-auth)'));
      if (activeModals.length > 0) {
        const topModal = activeModals[activeModals.length - 1];
        const subModals = [
          'modal-batch-home-visits',
          'modal-medical-statement',
          'modal-renew-approval',
          'modal-insurance-letter',
          'modal-cash-receipt',
          'modal-patient-sessions-history'
        ];
        if (subModals.includes(topModal.id) && this.app.patientsManager?.openedFromDocs && this.app.patientsManager?.activeDocsPatientId) {
          const pid = this.app.patientsManager.activeDocsPatientId;
          this.app.patientsManager.openedFromDocs = false;
          this.app.closeModal(topModal.id, { isFromPopstate: true });
          // Restore sentinel so subsequent back gesture continues to close docs modal safely
          history.pushState({ isModal: true, modalId: 'modal-patient-docs', view: this.app.currentView }, '');
          this.app.patientsManager.openPatientDocsModal(pid, { noSlide: true, alreadyInHistory: true });
          return;
        }
        this.app.closeModal(topModal.id, { isFromPopstate: true });
        return;
      }

      // 2. If navigating back to an existing view in history state
      if (event.state && event.state.view) {
        if (event.state.view !== this.app.currentView) {
          this.app.switchView(event.state.view, true);
        }
      } else {
        // 3. User reached dashboard and wants to exit the application
        if (this.app.currentView === 'dashboard') {
          const clinicAbbr = CLINIC_CONFIG?.abbreviation || 'العيادة';
          const wantExit = await this.app.showConfirm(
            'هل ترغب في الخروج من تطبيق ' + clinicAbbr + ' وإغلاقه؟',
            'تأكيد الخروج'
          );
          if (wantExit) {
            history.back();
          } else {
            history.pushState({ view: 'dashboard', depth: 0 }, '');
          }
        } else {
          // Natural hierarchical back navigation between screens
          if (this.app.currentView === 'patient-sheet') {
            this.app.switchView('patients', true);
          } else if (this.app.currentView === 'settings' || this.app.currentView === 'clinic-settings') {
            this.app.switchView('profile', true);
          } else {
            this.app.switchView('dashboard', true);
          }
        }
      }
    });
  }
}
