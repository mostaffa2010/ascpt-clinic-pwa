// ================= Global Bulletproof Event-Driven Lock on window.print =================
if (typeof window !== 'undefined' && !window.__print_lock_installed) {
  window.__print_lock_installed = true;
  const _origPrint = window.print.bind(window);
  window.__isPrintingNow = false;

  window.print = function() {
    if (window.__isPrintingNow) {
      console.warn('Prevented duplicate window.print() call.');
      return;
    }
    window.__isPrintingNow = true;



    // 1. Remove focus immediately so Android Chrome cannot replay click event on return
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      try { document.activeElement.blur(); } catch (e) {}
    }

    // 2. Disable all print buttons on the page
    const printBtns = document.querySelectorAll(
      '#btn-print-report, #btn-print-sheet-top, #btn-print-sheet-bottom, .btn-print-sheet, #btn-print-claim-statement, #btn-print-attendance-cards, #btn-card-print-current'
    );
    printBtns.forEach(btn => {
      btn.setAttribute('disabled', 'true');
      btn.style.pointerEvents = 'none';
    });

    try {
      _origPrint();
    } catch (e) {
      console.error('Print trigger notice:', e);
    }

    // 3. Restore theme and unlock 1 second AFTER user returns
    const unlock = () => {
      setTimeout(() => {
        window.__isPrintingNow = false;

        printBtns.forEach(btn => {
          btn.removeAttribute('disabled');
          btn.style.pointerEvents = '';
        });
      }, 1000);
    };

    const onReturn = () => {
      window.removeEventListener('focus', onReturn);
      window.removeEventListener('afterprint', onReturn);
      document.removeEventListener('visibilitychange', onVisChange);
      unlock();
    };

    const onVisChange = () => {
      if (document.visibilityState === 'visible') {
        onReturn();
      }
    };

    window.addEventListener('focus', onReturn, { once: true });
    window.addEventListener('afterprint', onReturn, { once: true });
    document.addEventListener('visibilitychange', onVisChange);

    // Fallback unlock after 6 seconds in case browser doesn't dispatch focus event
    setTimeout(unlock, 6000);
  };
}

import { escapeHTML, getLocalDateStr, triggerHaptic, cleanDoctorName, formatDoctorName, toEnglishDigits, toArabicDigits, toArabicDate, toISODate } from './utils.js';
import { ClaimsManager } from './claims.js';
// ========================================================
// ASCPT - Main Application Coordinator
// ========================================================

import { PWAManager } from './pwa.js';
import { auth } from './auth.js';
import { db } from './db.js';
import { PatientsManager } from './patients.js';
import { SessionsManager } from './sessions.js';
import { FinanceManager } from './finance.js';
import { DoctorDashboardManager } from './doctor-dashboard.js';
import { AppointmentsManager } from './appointments.js';
import { ExportManager } from './export.js';
import { AuditAndAdminManager } from './audit.js';
import { RolesManager } from './roles.js';
import { NotificationsManager } from './notifications.js';
import { CLINIC_CONFIG } from './clinic-config.js';
import { ThemeManager } from './theme.js';
import { AppCalendarManager } from './app-calendar.js';
import { AppCustomSelectManager } from './app-custom-select.js';
import { AppDialogsManager } from './app-dialogs.js';
import { AppProfileManager } from './app-profile.js';
import { AppShellManager } from './app-shell.js';

class App {
  constructor() {
    this.currentView = 'dashboard';
    this.dialogResolve = null;

    // ربط مبكر وفوري لضمان عمل كافة الأزرار بدون أي تأخير
    window.app = this;
    window.auth = auth;
    window.db = db;
    this.themeManager = new ThemeManager(this);
    window.themeManager = this.themeManager;
    this.patientsManager = new PatientsManager(this);
    this.sessionsManager = new SessionsManager(this);
    this.financeManager = new FinanceManager(this);
    this.exportManager = new ExportManager(this, this.financeManager);
    this.auditManager = new AuditAndAdminManager(this);
    this.claimsManager = new ClaimsManager(this);
    this.doctorDashboardManager = new DoctorDashboardManager(this);
    this.appointmentsManager = new AppointmentsManager(this);
    this.notificationsManager = new NotificationsManager(this);
    window.notificationsManager = this.notificationsManager;

    window.patientsManager = this.patientsManager;
    window.sessionsManager = this.sessionsManager;
    window.appointmentsManager = this.appointmentsManager;
    window.financeManager = this.financeManager;
    window.exportManager = this.exportManager;
    window.auditManager = this.auditManager;
    window.claimsManager = this.claimsManager;
    window.doctorDashboardManager = this.doctorDashboardManager;
    this.calendarManager = new AppCalendarManager(this);
    this.customSelectManager = new AppCustomSelectManager(this);
    this.dialogsManager = new AppDialogsManager(this);
    this.profileManager = new AppProfileManager(this);
    window.profileManager = this.profileManager;
    this.shellManager = new AppShellManager(this);
    window.shellManager = this.shellManager;
  }

  async init() {
    // 0. تفعيل مبكر وفوري لبيانات المستخدم والصلاحيات بدون أي تأخير
    const initialUser = auth.getCurrentUser();
    if (initialUser) {
      try {
        auth.updateUI();
        RolesManager.applyPermissions(initialUser);
      } catch (e) {
        console.warn('Early role sync notice:', e);
      }
    }

    // 1. تفعيل PWA والوضع الليلي
    PWAManager.init();
    this.initTheme();
    try {
      db.loadClinicSettings().then(() => this.applyClinicBranding()).catch(() => {});
    } catch (_) {}
    this.applyClinicBranding();
    const adminVerEl = document.getElementById('admin-system-version-label');
    if (adminVerEl) {
      adminVerEl.textContent = 'نظام ' + (CLINIC_CONFIG.abbreviation || 'المركز') + ' — الإصدار ' + (CLINIC_CONFIG.version || '1.1.23');
    }

    // 2. ضبط عرض التاريخ والترحيب الذكي الديناميكي
    this._lastActiveDateStr = getLocalDateStr();
    if (typeof document !== 'undefined' && !window.__ascpt_day_rollover_bound) {
      window.__ascpt_day_rollover_bound = true;
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        const nowDateStr = getLocalDateStr();
        if (this._lastActiveDateStr && this._lastActiveDateStr !== nowDateStr) {
          this._lastActiveDateStr = nowDateStr;
          const nowObj = new Date();
          const fmtDate = toArabicDigits(nowObj.toLocaleDateString('ar-EG-u-nu-latn', {
            weekday: 'long',
            year: 'numeric',
            month: 'long',
            day: 'numeric'
          }));
          const dEl = document.getElementById('dashboard-date-display');
          if (dEl) dEl.textContent = fmtDate;
          const docDEl = document.getElementById('doc-dashboard-date-display');
          if (docDEl) docDEl.textContent = fmtDate;
          if (this.appointmentsManager) {
            this.appointmentsManager.selectedDate = nowDateStr;
          }
          if (this.sessionsManager && !this.sessionsManager.editingSessionId && typeof this.sessionsManager.syncSessionDateToToday === 'function') {
            this.sessionsManager.syncSessionDateToToday();
          }
          this.refreshCurrentView().catch(() => {});
        } else if (auth.getCurrentUser()?.role === 'doctor' && this.currentView === 'dashboard') {
          this.doctorDashboardManager?.initRealtimeSubscription?.(nowDateStr);
        }
      });
    }
    const today = new Date();
    const formattedDate = toArabicDigits(today.toLocaleDateString('ar-EG-u-nu-latn', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    }));
    const dateDisplay = document.getElementById('dashboard-date-display');
    if (dateDisplay) dateDisplay.textContent = formattedDate;
    const docDateDisplay = document.getElementById('doc-dashboard-date-display');
    if (docDateDisplay) docDateDisplay.textContent = formattedDate;

    const hour = new Date().getHours();
    const greetingText = (hour >= 5 && hour < 12) ? 'صباح الخير' : (hour >= 12 && hour < 17 ? 'مساء الخير' : 'مساء النور');
    try {
      this.updateHeroGreetings(greetingText, auth.getCurrentUser());
    } catch (e) {
      console.warn('Greeting init notice:', e);
    }

    // 3. ربط أحداث التنقل والحوارات وتأمين الواجهة
    this.bindNavigation();
    this.shellManager.initShell();
    this.bindModalsAndAuth();
    this.bindCustomDialog();

    // 4. تهيئة المصادقة والوحدات والاشتراكات الفورية مبكراً قبل استقبال أول نبضة من السحابة (Fault-Tolerant)
    try { await this.patientsManager.init(); } catch (e) { console.warn('patientsManager early init notice:', e); }
    try { await this.sessionsManager.init(); } catch (e) { console.warn('sessionsManager early init notice:', e); }
    try { await this.financeManager.init(); } catch (e) { console.warn('financeManager early init notice:', e); }
    try { this.exportManager.init(); } catch (e) { console.warn('exportManager early init notice:', e); }
    try { await this.appointmentsManager.init(); } catch (e) { console.warn('appointmentsManager early init notice:', e); }
    try { this.notificationsManager.init(); } catch (e) { console.warn('notificationsManager early init notice:', e); }
    try { await this.claimsManager.init(); } catch (e) { console.warn('claimsManager init notice:', e); }
    try { this.doctorDashboardManager?.init(); } catch (e) { console.warn('doctorDashboardManager init notice:', e); }
    try {
      await auth.init(async (user) => {
        if (user) {
          db.ensureSyncBusAlive?.();
          const h = new Date().getHours();
          const gText = (h >= 5 && h < 12) ? 'صباح الخير' : (h >= 12 && h < 17 ? 'مساء الخير' : 'مساء النور');
          this.updateHeroGreetings(gText, user);
          try {
            await db.syncAndSeedCloudOptions();
            await db.loadClinicSettings();
            this.applyClinicBranding();
            this.patientsManager?.renderAllInsuranceChips();
            this.sessionsManager?.renderAllInsuranceChips();
            this.claimsManager?.populateCompaniesDropdown();
            this.sessionsManager?.renderSessionProgramsList();
            this.patientsManager?.renderAllProgramsLists();

            // Real-Time Dynamic Sync Subscriptions via Centralized Sync Bus
            if (typeof db.subscribeToClinicSettings === 'function' && !this._settingsSubscribed) {
              this._settingsSubscribed = true;
              db.subscribeToClinicSettings(() => {
                this.applyClinicBranding();
                db.invalidateUsersCache?.();
                this.populateDoctorDropdowns?.();
                if (this.currentView === 'admin' || this.currentView === 'audit') {
                  this.auditManager?.loadUsers?.(true);
                } else if (this.currentView === 'appointments') {
                  this.appointmentsManager?.render?.();
                } else if (this.currentView === 'dashboard') {
                  this.appointmentsManager?.renderReceptionWaitingList?.();
                  if (auth.getCurrentUser()?.role === 'admin') {
                    this.financeManager?.loadAdminDashboardAnalytics?.(true);
                  }
                }
              });
            }
            if (typeof db.subscribeToClinicalPrograms === 'function' && !this._programsSubscribed) {
              this._programsSubscribed = true;
              db.subscribeToClinicalPrograms(() => {
                this.sessionsManager?.renderSessionProgramsList();
                this.patientsManager?.renderAllProgramsLists();
                this.auditManager?.loadClinicalPrograms?.();
                this.auditManager?.renderNewUserProgramRates?.();
                const curU = auth.getCurrentUser();
                if (curU?.role === 'doctor') {
                  const curM = getLocalDateStr().substring(0, 7);
                  this.doctorDashboardManager?.renderAnalyticsUI?.(this.doctorDashboardManager?._analyticsMonth || curM);
                } else if (this.currentView === 'dashboard' || this.currentView === 'finance') {
                  this.financeManager?.loadDailyReport?.();
                  if (curU?.role === 'admin' && this.currentView === 'dashboard') {
                    this.financeManager?.loadAdminDashboardAnalytics?.();
                  }
                }
              });
            }
            if (typeof db.subscribeToClinicalOptions === 'function' && !this._optionsSubscribed) {
              this._optionsSubscribed = true;
              db.subscribeToClinicalOptions(() => {
                this.patientsManager?.renderAllInsuranceChips();
                this.sessionsManager?.renderAllInsuranceChips();
                this.claimsManager?.populateCompaniesDropdown();
              });
            }
          } catch (_) {}
          this.updateBackupStatusHint();
          this.checkBackupReminderToast(user);
          this.notificationsManager?.onUserAuthenticated(user);
          this.updateProfileNavAvatar?.(user);

          // إذا لم تكن هناك شاشة محفوظة سابقاً في الجلسة، يتم توجيه المستخدم تلقائياً للشاشة الرئيسية
          if (!sessionStorage.getItem('ascpt_active_view')) {
            this.resetToDashboard();
          }
        } else {
          // لا يوجد مستخدم مسجل: شاشة الدخول تظهر فوراً ولا يجوز أن تحجبها شاشة التحميل
          try { window.ASCPT_BOOT?.dismiss?.(); } catch (_) {}
        }
        await this.refreshAll();
        if (user) this.finishBootScreen();
      });
    } catch (e) { console.warn('auth init notice:', e); }

    // 5. تحميل وحدات الإدارة حسب الدور (Role Gating)
    try {
      const curUser = auth.getCurrentUser();
      if (curUser && curUser.role === 'admin') {
        await this.auditManager.init();
        if (this.currentView === 'dashboard') {
          this.financeManager?.loadAdminDashboardAnalytics();
        }
      }
    } catch (e) { console.warn('auditManager init notice:', e); }

    // حماية التوافق العكسي للربط العميق مع الشيت الطبي
    if (this.patientsManager && !this.patientsManager.openClinicalSheet) {
      this.patientsManager.openClinicalSheet = (id, name) => this.patientsManager.openPatientSheet(id, name);
    }

    // مزامنة أزرار القوائم المخصصة
    ['claim-company-select', 'patient-filter-type', 'session-doctor-select', 'finance-doctor-filter', 'newuser-role', 'p-gender', 'p-approved-body-parts', 'renew-approved-body-parts', 'appt-doctor-select', 'batch-hv-doctor', 'walkin-doctor-select', 'walkin-slot-select'].forEach(id => {
      this.updateCustomSelectDisplay(id);
    });

    // توجيه أي تنبيهات لتبدو بهوية التطبيق المخصصة
    window.alert = (msg) => this.showAlert(msg, 'تنبيه المركز', 'info');
    window.confirm = (msg) => this.showConfirm(msg, 'تأكيد الإجراء');

    // مزامنة وتبديل تبويبات لوحة تحكم الاستقبال (المرضى المنتظرون / آخر الجلسات)
    const tabWaiting = document.getElementById('tab-btn-waiting-patients');
    const tabRecent = document.getElementById('tab-btn-recent-sessions');
    const contentWaiting = document.getElementById('dashboard-tab-content-waiting');
    const contentRecent = document.getElementById('dashboard-tab-content-recent');
    const viewAllSessionsBtn = document.getElementById('btn-dashboard-view-all-sessions');
    const walkinActions = document.getElementById('waiting-tab-actions');

    if (tabWaiting && tabRecent) {
      tabWaiting.addEventListener('click', () => {
        tabWaiting.classList.add('active');
        tabWaiting.classList.remove('btn-outline');
        tabRecent.classList.remove('active');
        tabRecent.classList.add('btn-outline');
        if (contentWaiting) {
          contentWaiting.hidden = false;
          contentWaiting.classList.remove('d-none');
          contentWaiting.style.removeProperty('display');
        }
        if (contentRecent) {
          contentRecent.hidden = true;
          contentRecent.classList.add('d-none');
          contentRecent.style.removeProperty('display');
        }
        if (viewAllSessionsBtn) {
          viewAllSessionsBtn.hidden = true;
          viewAllSessionsBtn.classList.add('d-none');
          viewAllSessionsBtn.style.removeProperty('display');
        }
        if (walkinActions) {
          walkinActions.hidden = false;
          walkinActions.classList.remove('d-none');
          walkinActions.style.removeProperty('display');
        }
        this.appointmentsManager?.renderReceptionWaitingList();
      });

      tabRecent.addEventListener('click', () => {
        tabRecent.classList.add('active');
        tabRecent.classList.remove('btn-outline');
        tabWaiting.classList.remove('active');
        tabWaiting.classList.add('btn-outline');
        if (contentRecent) {
          contentRecent.hidden = false;
          contentRecent.classList.remove('d-none');
          contentRecent.style.removeProperty('display');
        }
        if (contentWaiting) {
          contentWaiting.hidden = true;
          contentWaiting.classList.add('d-none');
          contentWaiting.style.removeProperty('display');
        }
        if (viewAllSessionsBtn) {
          viewAllSessionsBtn.hidden = false;
          viewAllSessionsBtn.classList.remove('d-none');
          viewAllSessionsBtn.style.removeProperty('display');
        }
        if (walkinActions) {
          walkinActions.hidden = true;
          walkinActions.classList.add('d-none');
          walkinActions.style.removeProperty('display');
        }
        this.financeManager?.loadDailyReport();
      });
    }

    // استعادة الشاشة النشطة قبل التحديث (View Persistence across Reloads)
    await this.restoreActiveView();

    // تحميل مواعيد الاستقبال فورياً عند فتح الشاشة الرئيسية (مع منع تكرار الجلب)
    const currentActiveView = this.currentView || 'dashboard';
    if (currentActiveView === 'dashboard') {
      const curUser = auth.getCurrentUser();
      if (curUser && curUser.role !== 'doctor' && (!this.appointmentsManager?.appointments || this.appointmentsManager.appointments.length === 0)) {
        this.appointmentsManager?.renderReceptionWaitingList?.().catch(e => console.warn('Initial reception render notice:', e));
      }
    }

  }

  get calendarTargetInputId() { return this.calendarManager?.calendarTargetInputId || null; }
  set calendarTargetInputId(v) { if (this.calendarManager) this.calendarManager.calendarTargetInputId = v; }
  get calendarViewingYear() { return this.calendarManager?.calendarViewingYear || new Date().getFullYear(); }
  set calendarViewingYear(v) { if (this.calendarManager) this.calendarManager.calendarViewingYear = v; }
  get calendarViewingMonth() { return this.calendarManager?.calendarViewingMonth || new Date().getMonth(); }
  set calendarViewingMonth(v) { if (this.calendarManager) this.calendarManager.calendarViewingMonth = v; }
  get calendarSelectedDate() { return this.calendarManager?.calendarSelectedDate || null; }
  set calendarSelectedDate(v) { if (this.calendarManager) this.calendarManager.calendarSelectedDate = v; }

  get monthPickerTargetInputId() { return this.calendarManager?.monthPickerTargetInputId || null; }
  set monthPickerTargetInputId(v) { if (this.calendarManager) this.calendarManager.monthPickerTargetInputId = v; }
  get monthPickerViewingYear() { return this.calendarManager?.monthPickerViewingYear || new Date().getFullYear(); }
  set monthPickerViewingYear(v) { if (this.calendarManager) this.calendarManager.monthPickerViewingYear = v; }
  get monthPickerSelectedMonth() { return this.calendarManager?.monthPickerSelectedMonth || new Date().getMonth(); }
  set monthPickerSelectedMonth(v) { if (this.calendarManager) this.calendarManager.monthPickerSelectedMonth = v; }
  get monthPickerSelectedYear() { return this.calendarManager?.monthPickerSelectedYear || new Date().getFullYear(); }
  set monthPickerSelectedYear(v) { if (this.calendarManager) this.calendarManager.monthPickerSelectedYear = v; }

  get activeMultiPicker() { return this.customSelectManager?.activeMultiPicker || null; }
  set activeMultiPicker(v) { if (this.customSelectManager) this.customSelectManager.activeMultiPicker = v; }

  get _openModalStack() { return this.dialogsManager?.openModalStack || (this._fallbackModalStack || []); }
  set _openModalStack(v) {
    if (this.dialogsManager) this.dialogsManager.openModalStack = Array.isArray(v) ? v : [];
    else this._fallbackModalStack = Array.isArray(v) ? v : [];
  }
  get dialogResolve() { return this.dialogsManager?.dialogResolve || this._dialogResolve; }
  set dialogResolve(v) {
    if (this.dialogsManager) this.dialogsManager.dialogResolve = v;
    this._dialogResolve = v;
  }

  resetToDashboard() {
    this.currentView = 'dashboard';
    try {
      sessionStorage.removeItem('ascpt_active_view');
      sessionStorage.removeItem('ascpt_active_patient_id');
      const cleanUrl = window.location.pathname;
      history.replaceState({ view: 'dashboard', depth: 1 }, '', cleanUrl);
    } catch (_) {}

    // 1. تفعيل قسم الشاشة الرئيسية وإلغاء تفعيل أي أقسام أخرى
    document.querySelectorAll('.view-section').forEach(sec => sec.classList.remove('active'));
    const dashboardSection = document.getElementById('view-dashboard');
    if (dashboardSection) dashboardSection.classList.add('active');

    // 2. تحديث كلاسات الـ body الخاصة بالرئيسية
    document.body.classList.add('view-is-dashboard');
    document.body.classList.remove('view-is-patient-sheet');

    // 3. تحديث حالة أزرار القائمة الجانبية (Desktop)
    document.querySelectorAll('.sidebar-nav .nav-link').forEach(btn => {
      const btnView = btn.getAttribute('data-view');
      btn.classList.toggle('active', btnView === 'dashboard');
    });

    // 4. تحديث حالة أزرار شريط التنقل السفلي (Mobile)
    document.querySelectorAll('.bottom-nav .b-nav-item').forEach(btn => {
      const btnView = btn.getAttribute('data-view');
      btn.classList.toggle('active', btnView === 'dashboard');
    });

    // ضمان إتاحة تبويبي الإشعارات وحسابي في شريط التنقل السفلي لجميع الأدوار
    document.querySelectorAll('.bottom-nav [data-view="notifications"], .bottom-nav [data-view="profile"]').forEach(item => {
      item.classList.remove('d-none');
      item.style.removeProperty('display');
    });

    // تمرير الشاشة للأعلى
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  async restoreActiveView() {
    try {
      const urlParams = new URLSearchParams(window.location.search);
      const urlView = urlParams.get('view');
      const urlPatientId = urlParams.get('patientId');

      const savedView = urlView || sessionStorage.getItem('ascpt_active_view');
      const savedPatientId = urlPatientId || sessionStorage.getItem('ascpt_active_patient_id');

      // Clean up reload/view query parameters from the browser address bar without reload
      if (urlView || urlParams.has('reload')) {
        const cleanUrl = window.location.pathname;
        history.replaceState({ view: savedView || 'dashboard', depth: 1 }, '', cleanUrl);
      }

      if (savedView && savedView !== 'dashboard') {
        const user = auth.getCurrentUser();
        // Permission bounds
        if (user?.role === 'doctor' && (savedView !== 'patients' && savedView !== 'patient-sheet' && savedView !== 'notifications' && savedView !== 'profile' && savedView !== 'settings')) {
          return;
        }
        if (user?.role === 'receptionist' && (savedView === 'admin' || savedView === 'clinic-settings')) {
          return;
        }

        if (savedView === 'patient-sheet' && savedPatientId) {
          if (this.patientsManager && typeof this.patientsManager.openPatientSheet === 'function') {
            await this.patientsManager.openPatientSheet(savedPatientId);
          }
        } else {
          this.switchView(savedView, true);
        }
      }
    } catch (e) {
      console.warn('restoreActiveView notice:', e);
    }
  }

  // ================= Dark / Light Theme Manager =================
  updateHeroGreetings(gText, user) {
    try {
      const heroFull = document.getElementById('hero-greeting-full');
      if (heroFull) {
        if (user) {
          if (user.role === 'receptionist') {
            heroFull.textContent = `${gText}، ${user.name} (الاستقبال)`;
          } else if (user.role === 'admin') {
            const isDirectorDoc = Boolean(user.name && ((CLINIC_CONFIG.director?.name && cleanDoctorName(CLINIC_CONFIG.director.name) === cleanDoctorName(user.name)) || user.name.startsWith('د.')));
            const adminDisplay = isDirectorDoc ? formatDoctorName(user.name) : user.name;
            heroFull.textContent = `${gText}، ${adminDisplay} (إدارة المركز)`;
          } else {
            heroFull.textContent = `${gText}، ${formatDoctorName(user.name)}`;
          }
        } else {
          heroFull.textContent = `${gText}، مرحباً بك`;
        }
      }

      const docGreetEl = document.getElementById('doc-hero-greeting');
      if (docGreetEl) {
        if (user) {
          docGreetEl.textContent = `${gText}، ${formatDoctorName(user.name)}`;
        } else {
          docGreetEl.textContent = `${gText}، يا دكتور`;
        }
      }
    } catch (_) {}
  }

  initTheme() {
    if (this.themeManager) {
      this.themeManager.init();
    }
  }

  toggleTheme() {
    if (this.themeManager) {
      this.themeManager.toggleTheme();
    }
  }

  applyTheme(theme) {
    if (this.themeManager) {
      this.themeManager.applyTheme(theme);
    }
  }

  compressAndCropAvatar(file) {
    return this.profileManager.compressAndCropAvatar(file);
  }

  saveUserAvatar(base64) {
    return this.profileManager.saveUserAvatar(base64);
  }

  renderAvatarPhoto(photoUrl, user) {
    return this.profileManager.renderAvatarPhoto(photoUrl, user);
  }

  openUserProfileModal() {
    return this.profileManager.openUserProfileModal();
  }

  renderProfileView() {
    return this.profileManager.renderProfileView();
  }

  updateProfileNavAvatar(user) {
    return this.profileManager.updateProfileNavAvatar(user);
  }

  updateViewPushStatus() {
    return this.profileManager.updateViewPushStatus();
  }

  openChangePwdModal() {
    return this.profileManager.openChangePwdModal();
  }

  applyClinicBranding() {
    if (typeof CLINIC_CONFIG === 'undefined') return;

    const brandName = CLINIC_CONFIG.brandName || 'المركز التخصصي للعلاج الطبيعي';
    const shortName = CLINIC_CONFIG.shortName || brandName;
    const abbreviation = CLINIC_CONFIG.abbreviation || '';
    const fullBrand = abbreviation ? `${brandName} (${abbreviation})` : brandName;
    const directorName = CLINIC_CONFIG.director?.name ? formatDoctorName(CLINIC_CONFIG.director.name) : '';
    const directorTitle = CLINIC_CONFIG.director?.title || '';
    const directorFull = directorTitle ? `${directorName} — ${directorTitle}` : directorName;
    const addr = CLINIC_CONFIG.contact?.address || '';
    const phone = CLINIC_CONFIG.contact?.phone || '';
    const email = CLINIC_CONFIG.contact?.email || '';

    let contactParts = [];
    if (addr) contactParts.push(addr);
    if (phone) contactParts.push(`تليفون: ${phone}`);
    if (email) contactParts.push(`البريد: ${email}`);
    const contactInfo = contactParts.join(' | ');

    let contactShortParts = [];
    if (addr) contactShortParts.push(addr);
    if (phone) contactShortParts.push(`تليفون: ${phone}`);
    const contactShort = contactShortParts.join(' | ');

    // 1. Browser & Web App Title
    document.title = fullBrand;
    const metaAppTitle = document.querySelector('meta[name="apple-mobile-web-app-title"]');
    if (metaAppTitle && abbreviation) metaAppTitle.setAttribute('content', abbreviation);

    // 2. Dynamic DOM elements with data-clinic bindings
    document.querySelectorAll('[data-clinic="full-brand"]').forEach(el => el.textContent = fullBrand);
    document.querySelectorAll('[data-clinic="brand-name"]').forEach(el => el.textContent = brandName);
    document.querySelectorAll('[data-clinic="short-name"]').forEach(el => el.textContent = shortName);
    document.querySelectorAll('[data-clinic="abbreviation"]').forEach(el => el.textContent = abbreviation);
    document.querySelectorAll('[data-clinic="brand-title"]').forEach(el => el.textContent = `${abbreviation} Clinic`);
    document.querySelectorAll('[data-clinic="footer-brand"]').forEach(el => el.textContent = brandName);
    document.querySelectorAll('[data-clinic="director-name"]').forEach(el => el.textContent = directorName);
    document.querySelectorAll('[data-clinic="director-full"]').forEach(el => el.textContent = directorFull);
    document.querySelectorAll('[data-clinic="contact-info"]').forEach(el => el.textContent = contactInfo);
    document.querySelectorAll('[data-clinic="contact-short"]').forEach(el => el.textContent = contactShort);
    document.querySelectorAll('[data-clinic="address"]').forEach(el => el.textContent = addr);
    document.querySelectorAll('[data-clinic="phone"]').forEach(el => el.textContent = phone);
    document.querySelectorAll('[data-clinic="tagline"]').forEach(el => el.textContent = CLINIC_CONFIG.tagline || '');
    document.querySelectorAll('[data-clinic="version-badge"]').forEach(el => {
      el.textContent = `نظام ${abbreviation || 'المركز'} — الإصدار ${CLINIC_CONFIG.version || '1.1.23'}`;
    });

    if (CLINIC_CONFIG.logoUrl) {
      document.querySelectorAll('.sidebar-logo-img, .login-logo-img').forEach(img => {
        img.src = CLINIC_CONFIG.logoUrl;
      });
    }
  }

  bindNavigation() {
    // Desktop Sidebar Links
    document.querySelectorAll('.sidebar-nav .nav-link').forEach(btn => {
      btn.addEventListener('click', () => {
        const view = btn.getAttribute('data-view');
        this.switchView(view);
      });
    });

    // Mobile Bottom Nav Items
    document.querySelectorAll('.bottom-nav .b-nav-item').forEach(btn => {
      btn.addEventListener('click', () => {
        const view = btn.getAttribute('data-view');
        this.switchView(view);
      });
    });

    // Logout Buttons with Confirmation
    const handleLogout = async () => {
      const confirmed = await this.showConfirm('هل ترغب في تسجيل الخروج من نظام المركز؟', 'تأكيد تسجيل الخروج');
      if (confirmed) {
        await auth.logout();
        this.showToast('تم تسجيل الخروج بنجاح.');
      }
    };
    document.getElementById('btn-logout-mobile')?.addEventListener('click', handleLogout);

    // Hero Welcome Card Sync Now Buttons (Admin/Receptionist & Doctor Dashboards)
    document.querySelectorAll('[data-action="hero-sync-now"]').forEach(btn => {
      if (btn.dataset.syncBound === '1') return;
      btn.dataset.syncBound = '1';
      btn.addEventListener('click', () => {
        this.syncAllNow();
      });
    });

    // معالجة اللمس على الأجهزة المحمولة لمنع بقاء تأثير الفوكس (Sticky Touch Focus)
    document.addEventListener('touchend', (e) => {
      const el = e.target.closest('button, .profile-setting-item, .b-nav-item, .btn');
      if (el && typeof el.blur === 'function') {
        setTimeout(() => el.blur(), 80);
      }
    }, { passive: true });
  }

  switchView(viewName, isBackNavigation = false) {
    if (viewName === 'accounts') {
      viewName = 'finance';
    }
    const user = auth.getCurrentUser();
    // تقييد صلاحيات التنقل حسب الدور
    if (user?.role === 'doctor') {
      if (viewName !== 'dashboard' && viewName !== 'patients' && viewName !== 'patient-sheet' && viewName !== 'notifications' && viewName !== 'profile' && viewName !== 'settings') {
        viewName = 'dashboard';
      }
    } else if (user?.role === 'receptionist') {
      if (viewName === 'admin' || viewName === 'clinic-settings') {
        viewName = 'dashboard';
      }
    }

    if (this.currentView === viewName && !isBackNavigation) {
      const targetSection = document.getElementById(`view-${viewName}`);
      if (!targetSection || targetSection.classList.contains('active')) {
        return;
      }
    }

    const previousView = this.currentView;

    if (!isBackNavigation) {
      const depth = (history.state?.depth || 0) + 1;
      history.pushState({ view: viewName, depth }, '');
    }

    this.currentView = viewName;
    try {
      sessionStorage.setItem('ascpt_active_view', viewName);
      if (viewName === 'patient-sheet') {
        const pid = this.patientsManager?.currentSheetPatient?.id;
        if (pid) sessionStorage.setItem('ascpt_active_patient_id', pid);
      } else {
        sessionStorage.removeItem('ascpt_active_patient_id');
      }
    } catch (_) {}

    // Toggle active classes on view sections
    document.querySelectorAll('.view-section').forEach(sec => sec.classList.remove('active'));
    const targetSection = document.getElementById(`view-${viewName}`);
    if (targetSection) targetSection.classList.add('active');

    // تفعيل كلاس الصفحة الرئيسية للتحكم في إخفاء الهيدر على الموبايل
    document.body.classList.toggle('view-is-dashboard', viewName === 'dashboard');
    document.body.classList.toggle('view-is-patient-sheet', viewName === 'patient-sheet');

    // Update active state on Desktop sidebar
    document.querySelectorAll('.sidebar-nav .nav-link').forEach(btn => {
      const btnView = btn.getAttribute('data-view');
      const isActive = (btnView === viewName) || (btnView === 'profile' && (viewName === 'settings' || viewName === 'clinic-settings'));
      btn.classList.toggle('active', isActive);
    });

    // Update active state on Desktop sidebar user box
    const isProfileActive = (viewName === 'profile' || viewName === 'settings' || viewName === 'clinic-settings');
    const sidebarUserCard = document.querySelector('.sidebar-user-card');
    const sidebarTrigger = document.getElementById('sidebar-user-profile-trigger');
    if (sidebarUserCard) {
      sidebarUserCard.classList.toggle('is-profile-active', isProfileActive);
    }
    if (sidebarTrigger) {
      sidebarTrigger.classList.toggle('active', isProfileActive);
    }

    // Update active state on Mobile bottom nav
    document.querySelectorAll('.bottom-nav .b-nav-item').forEach(btn => {
      const btnView = btn.getAttribute('data-view');
      const isActive = (btnView === viewName) || (btnView === 'profile' && viewName === 'settings');
      btn.classList.toggle('active', isActive);
    });

    // ضمان إتاحة تبويبي الإشعارات وحسابي في شريط التنقل السفلي لجميع الأدوار
    document.querySelectorAll('.bottom-nav [data-view="notifications"], .bottom-nav [data-view="profile"]').forEach(item => {
      item.classList.remove('d-none');
      item.style.removeProperty('display');
    });

    // Scroll to top
    window.scrollTo({ top: 0, behavior: 'smooth' });

    // Refresh specific view data if needed
    if (viewName === 'dashboard') {
      if (user?.role === 'doctor') {
        if (this.doctorDashboardManager) this.doctorDashboardManager.render();
      } else {
        if (this.financeManager) {
          this.financeManager.loadDailyReport();
          if (user?.role === 'admin') {
            this.financeManager.loadAdminDashboardAnalytics();
          }
        }
        if (this.appointmentsManager) this.appointmentsManager.renderReceptionWaitingList();
      }
    }
    if (viewName === 'finance') this.financeManager.loadDailyReport();
    if (viewName === 'sessions') {
      this.sessionsManager.loadTodaySessions();
      this.sessionsManager?.renderSessionProgramsList();
    }
    if (viewName === 'patients') {
      if (previousView === 'patient-sheet') {
        this.patientsManager?.resetSearch?.();
      }
      this.patientsManager.loadPatients();
      this.patientsManager?.renderAllProgramsLists();
    }
    if (viewName === 'notifications') {
      if (this.notificationsManager) {
        if (typeof this.notificationsManager.renderNotifications === 'function') {
          this.notificationsManager.renderNotifications();
        }
        if (typeof this.notificationsManager.markAllAsRead === 'function') {
          this.notificationsManager.markAllAsRead(true);
        }
        if (typeof this.notificationsManager.updateBadge === 'function') {
          this.notificationsManager.updateBadge(0);
        }
      }
    }
    if (viewName === 'profile' || viewName === 'settings') {
      this.renderProfileView();
    }
    if (viewName === 'admin') {
      if (this.auditManager) {
        if (typeof this.auditManager.init === 'function') this.auditManager.init();
        this.auditManager.loadUsers();
        this.auditManager.loadAuditLogs();
      }
    }
    if (viewName === 'claims') {
      if (this.claimsManager) {
        if (typeof this.claimsManager.setupScrollSync === 'function') this.claimsManager.setupScrollSync();
        if (typeof this.claimsManager.loadClaims === 'function') this.claimsManager.loadClaims();
      }
    }
    if (viewName === 'appointments') this.appointmentsManager.render();
  }

  bindModalsAndAuth() {
    const formLogin = document.getElementById('form-login');
    const btnLogin = document.getElementById('btn-do-login');
    const emailInput = document.getElementById('login-email');
    const passwordInput = document.getElementById('login-password');
    const errMsg = document.getElementById('login-error-msg');
    const btnText = document.getElementById('btn-login-text');

    // The form is wired from here on, so the button may leave its "preparing" state and
    // the inline submit guard can step aside. Display only: login logic is untouched.
    if (btnLogin) {
      btnLogin.disabled = false;
      btnLogin.removeAttribute('aria-busy');
    }
    if (btnText) btnText.textContent = 'تسجيل الدخول';
    window.__ascptAuthReady = true;

    const handleLoginAction = async (e) => {
      if (e) {
        try { e.preventDefault(); } catch (_) {}
        try { e.stopPropagation(); } catch (_) {}
      }

      const email = emailInput?.value?.trim();
      const password = passwordInput?.value;

      if (!email || !password) {
        if (errMsg) {
          errMsg.textContent = 'يرجى إدخال البريد الإلكتروني وكلمة السر للمتابعة.';
          errMsg.classList.remove('d-none');
          errMsg.style.removeProperty('display');
        }
        return;
      }

      try {
        if (btnLogin) {
          btnLogin.disabled = true;
          if (btnText) btnText.textContent = 'جاري تسجيل الدخول...';
        }
        if (errMsg) {
          errMsg.classList.add('d-none');
          errMsg.style.removeProperty('display');
        }

        // شاشة التحميل تغطي أول دفعة بيانات بعد الدخول اليدوي، فلا تظهر أصفار مؤقتة
        try { window.ASCPT_BOOT?.show?.(); } catch (_) {}

        await auth.login(email, password);
      } catch (err) {
        // فشل الدخول: نرجع شاشة الدخول بدون شاشة تحميل
        try { window.ASCPT_BOOT?.dismiss?.(); } catch (_) {}
        if (errMsg) {
          errMsg.textContent = err.message || 'فشل تسجيل الدخول، يرجى مراجعة البيانات.';
          errMsg.classList.remove('d-none');
          errMsg.style.removeProperty('display');
        }
      } finally {
        if (btnLogin) {
          btnLogin.disabled = false;
          if (btnText) btnText.textContent = 'تسجيل الدخول';
        }
      }
    };

    if (formLogin) {
      formLogin.addEventListener('submit', handleLoginAction);
    }
    if (btnLogin) {
      btnLogin.addEventListener('click', handleLoginAction);
    }
    passwordInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') handleLoginAction(e);
    });
    emailInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        passwordInput?.focus();
      }
    });

    // Toggle Password Visibility (Native masked security support)
    const btnTogglePassword = document.getElementById('btn-toggle-password');
    if (btnTogglePassword) {
      btnTogglePassword.addEventListener('click', () => {
        if (passwordInput) {
          const isMasked = passwordInput.style.webkitTextSecurity !== 'none' && passwordInput.type !== 'text-plain';
          if (isMasked) {
            passwordInput.style.webkitTextSecurity = 'none';
            passwordInput.type = 'text';
          } else {
            passwordInput.style.webkitTextSecurity = 'disc';
          }
          const icon = document.getElementById('icon-toggle-password');
          if (icon) {
            icon.className = isMasked ? 'fa-solid fa-eye-slash' : 'fa-solid fa-eye';
          }
        }
      });
    }

    // Forgot Password Trigger
    document.getElementById('btn-forgot-password')?.addEventListener('click', async () => {
      const emailInput = document.getElementById('login-email');
      const email = emailInput?.value?.trim();
      if (!email) {
        await this.showAlert('يرجى كتابة البريد الإلكتروني في خانة البريد أولاً، ثم الضغط على "نسيت كلمة السر".', 'استعادة كلمة السر', 'warning');
        emailInput?.focus();
        return;
      }
      try {
        await auth.resetPassword(email);
        await this.showAlert(`تم إرسال رابط استعادة كلمة السر إلى بريدك الإلكتروني (${email}). يرجى فحص صندوق الوارد ورسائل الـ Spam.`, 'تم الإرسال بنجاح', 'success');
      } catch (err) {
        await this.showAlert(err.message || 'فشل إرسال رابط استعادة كلمة السر.', 'خطأ', 'danger');
      }
    });

    // ================= User Profile & Security Feature (v1.4.71) =================
    this.profileManager.bindProfileEvents();

    document.getElementById('btn-close-auth-modal')?.addEventListener('click', () => auth.hideLoginModal());
    document.getElementById('btn-cancel-login')?.addEventListener('click', () => auth.hideLoginModal());

    document.querySelectorAll('.modal-backdrop').forEach(modal => {
      modal.addEventListener('click', async (e) => {
        if (e.target === modal && modal.id !== 'modal-auth' && modal.id !== 'modal-custom-dialog') {
          if (modal.id === 'modal-patient') {
            if (this.patientsManager && typeof this.patientsManager.hasUnsavedChanges === 'function' && this.patientsManager.hasUnsavedChanges()) {
              const confirmClose = await this.showConfirm('هل ترغب في إغلاق نافذة المريض دون حفظ البيانات المدخلة؟', 'بيانات غير محفوظة');
              if (!confirmClose) return;
            }
          }
          const subModals = [
            'modal-batch-home-visits',
            'modal-medical-statement',
            'modal-renew-approval',
            'modal-insurance-letter',
            'modal-cash-receipt',
            'modal-patient-sessions-history'
          ];
          if (subModals.includes(modal.id) && this.patientsManager?.openedFromDocs && this.patientsManager?.activeDocsPatientId) {
            const pid = this.patientsManager.activeDocsPatientId;
            this.patientsManager.openedFromDocs = false;
            this.closeModal(modal.id, { skipHistory: true });
            this.patientsManager.openPatientDocsModal(pid, { noSlide: true, alreadyInHistory: true });
            return;
          }
          this.closeModal(modal.id);
        }
      });
    });

    // Universal Modal Close Event Delegation ([data-close-modal])
    document.addEventListener('click', async (e) => {
      const closeBtn = e.target.closest('[data-close-modal]');
      if (closeBtn) {
        const modalId = closeBtn.getAttribute('data-close-modal');
        if (modalId) {
          if (modalId === 'modal-patient') {
            if (this.patientsManager && typeof this.patientsManager.hasUnsavedChanges === 'function' && this.patientsManager.hasUnsavedChanges()) {
              const confirmClose = await this.showConfirm('هل ترغب في إغلاق نافذة المريض دون حفظ البيانات المدخلة؟', 'بيانات غير محفوظة');
              if (!confirmClose) return;
            }
          }
          const subModals = [
            'modal-batch-home-visits',
            'modal-medical-statement',
            'modal-renew-approval',
            'modal-insurance-letter',
            'modal-cash-receipt',
            'modal-patient-sessions-history'
          ];
          if (subModals.includes(modalId) && this.patientsManager?.openedFromDocs && this.patientsManager?.activeDocsPatientId) {
            const pid = this.patientsManager.activeDocsPatientId;
            this.patientsManager.openedFromDocs = false;
            this.closeModal(modalId, { skipHistory: true });
            this.patientsManager.openPatientDocsModal(pid, { noSlide: true, alreadyInHistory: true });
            return;
          }
          this.closeModal(modalId);
        }
      }
    });

    // Universal View Switch Event Delegation ([data-view-target])
    document.addEventListener('click', (e) => {
      const viewBtn = e.target.closest('[data-view-target]');
      if (viewBtn) {
        const targetView = viewBtn.getAttribute('data-view-target');
        if (targetView) this.switchView(targetView);
      }
    });

    // Quick Action: New Patient Direct Trigger
    document.getElementById('btn-quick-new-patient')?.addEventListener('click', () => {
      this.switchView('patients');
      setTimeout(() => {
        this.patientsManager?.openAddModal();
      }, 120);
    });

    // Universal Custom Picker Trigger Delegation ([data-open-picker])
    document.addEventListener('click', (e) => {
      const pickerBtn = e.target.closest('[data-open-picker]');
      if (pickerBtn) {
        const selId = pickerBtn.getAttribute('data-open-picker');
        const title = pickerBtn.getAttribute('data-picker-title') || 'اختر من القائمة';
        this.openCustomPicker(selId, title);
      }
    });

    // Universal Calendar Picker Trigger Delegation ([data-open-calendar])
    document.addEventListener('click', (e) => {
      const calInp = e.target.closest('[data-open-calendar]');
      if (calInp) {
        const inpId = calInp.getAttribute('data-open-calendar');
        this.openCalendarPicker(inpId);
      }
    });

    // Event Delegation: Custom Picker Options List
    const customPickerList = document.getElementById('custom-picker-list');
    if (customPickerList) {
      customPickerList.addEventListener('click', (e) => {
        const row = e.target.closest('[data-select-id]');
        if (row) {
          const selectId = row.getAttribute('data-select-id');
          const val = row.getAttribute('data-select-value');
          this.selectCustomOption(selectId, val);
        }
      });
    }



    // Multi-Picker Search Input & Clear Button
    const multiPickerSearchInput = document.getElementById('multi-picker-search-input');
    const btnClearMultiPickerSearch = document.getElementById('btn-clear-multi-picker-search');
    if (multiPickerSearchInput) {
      multiPickerSearchInput.addEventListener('input', (e) => {
        this.customSelectManager?.handleMultiPickerSearchInput(e.target.value);
      });
    }
    if (btnClearMultiPickerSearch) {
      btnClearMultiPickerSearch.addEventListener('click', () => {
        this.customSelectManager?.clearMultiPickerSearch();
      });
    }

    // Multi-Picker Add New Button
    document.getElementById('btn-multi-picker-add-new')?.addEventListener('click', () => {
      this.handleMultiPickerAddNew();
    });

    // Multi-Picker Confirm Button
    document.getElementById('btn-multi-picker-confirm')?.addEventListener('click', () => {
      this.confirmMultiPickerSelection();
    });

    // Event Delegation: Multi-Picker Options List
    const multiPickerList = document.getElementById('multi-picker-options-list');
    if (multiPickerList) {
      multiPickerList.addEventListener('click', (e) => {
        const delBtn = e.target.closest('[data-action="delete-multi-option"]');
        if (delBtn) {
          e.stopPropagation();
          const val = delBtn.getAttribute('data-val');
          const contract = delBtn.getAttribute('data-contract') || '';
          this.handleMultiPickerDeleteOption(val, contract);
          return;
        }

        const row = e.target.closest('.multi-picker-row');
        if (row) {
          const val = row.getAttribute('data-val');
          const contract = row.getAttribute('data-contract') || '';
          this.toggleMultiPickerOption(val, contract);
        }
      });
    }

    // Event Delegation: Calendar Days Grid
    const calDaysContainer = document.getElementById('cal-days-container');
    if (calDaysContainer) {
      calDaysContainer.addEventListener('click', (e) => {
        const cell = e.target.closest('[data-cal-d]');
        if (cell) {
          const y = parseInt(cell.dataset.calY);
          const m = parseInt(cell.dataset.calM);
          const d = parseInt(cell.dataset.calD);
          this.calendarSelectDay(y, m, d);
        }
      });
    }

    // Calendar Modal Controls
    document.getElementById('cal-btn-prev')?.addEventListener('click', () => this.calendarNavigate(-1));
    document.getElementById('cal-btn-next')?.addEventListener('click', () => this.calendarNavigate(1));
    document.getElementById('cal-btn-confirm')?.addEventListener('click', () => this.calendarConfirmSelection());
    document.querySelectorAll('[data-cal-quick]').forEach(btn => {
      btn.addEventListener('click', () => this.calendarSelectQuick(btn.getAttribute('data-cal-quick')));
    });

    // Month Picker Modal Controls
    document.getElementById('month-picker-prev-year')?.addEventListener('click', () => this.monthPickerNavigateYear(-1));
    document.getElementById('month-picker-next-year')?.addEventListener('click', () => this.monthPickerNavigateYear(1));
    document.getElementById('month-picker-quick-current')?.addEventListener('click', () => this.monthPickerSelectQuick('current'));
    document.getElementById('month-picker-quick-last')?.addEventListener('click', () => this.monthPickerSelectQuick('last'));
    document.getElementById('month-picker-confirm-btn')?.addEventListener('click', () => this.monthPickerConfirm());

    // Event Delegation: Month Picker Months Grid
    const monthPickerMonthsContainer = document.getElementById('month-picker-months-container');
    if (monthPickerMonthsContainer) {
      monthPickerMonthsContainer.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-month-index]');
        if (btn) {
          const idx = parseInt(btn.getAttribute('data-month-index'), 10);
          this.monthPickerSelectMonth(idx);
        }
      });
    }



    // Patient Picker Modal: Add New Patient Action
    document.getElementById('btn-picker-add-new-patient')?.addEventListener('click', () => {
      this.closeModal('modal-patient-picker');
      this.patientsManager.openAddModal();
    });

    // Admin Backup Controls
    document.getElementById('btn-download-backup')?.addEventListener('click', () => this.downloadBackup());
    document.getElementById('btn-restore-backup')?.addEventListener('click', () => this.triggerRestoreBackup());
    document.getElementById('backup-file-input')?.addEventListener('change', (e) => this.handleFileRestore(e));
  }

  bindCustomDialog() {
    return this.dialogsManager.bindCustomDialog();
  }


  // ================= App Shell & Mobile Hardware Integration =================
  bindInputDigitNormalizer() {
    return this.shellManager.bindInputDigitNormalizer();
  }

  disableBrowserContextMenu() {
    return this.shellManager.disableBrowserContextMenu();
  }

  disablePullToRefresh() {
    return this.shellManager.disablePullToRefresh();
  }

  bindHardwareBackButton() {
    return this.shellManager.bindHardwareBackButton();
  }





  // ================= Custom Medical Calendar & Month Pickers (Delegated to js/app-calendar.js) =================
  openCalendarPicker(targetInputId) {
    return this.calendarManager.openCalendarPicker(targetInputId);
  }

  calendarNavigate(direction) {
    return this.calendarManager.calendarNavigate(direction);
  }

  calendarSelectDay(y, m, d) {
    return this.calendarManager.calendarSelectDay(y, m, d);
  }

  calendarSelectQuick(type) {
    return this.calendarManager.calendarSelectQuick(type);
  }

  calendarConfirmSelection() {
    return this.calendarManager.calendarConfirmSelection();
  }

  renderCalendar() {
    return this.calendarManager.renderCalendar();
  }

  openMonthPicker(targetInputId) {
    return this.calendarManager.openMonthPicker(targetInputId);
  }

  monthPickerNavigateYear(direction) {
    return this.calendarManager.monthPickerNavigateYear(direction);
  }

  monthPickerSelectMonth(m) {
    return this.calendarManager.monthPickerSelectMonth(m);
  }

  monthPickerSelectQuick(type) {
    return this.calendarManager.monthPickerSelectQuick(type);
  }

  monthPickerConfirm() {
    return this.calendarManager.monthPickerConfirm();
  }

  renderMonthPicker() {
    return this.calendarManager.renderMonthPicker();
  }

  // ================= Backup Reminder (local, no server/cost involved) =================
  // Purely informational: reads/writes a timestamp in this browser's
  // localStorage only. It never uploads anything anywhere, so it stays
  // free and requires no account linking of any kind.
  updateBackupStatusHint() {
    const hintEl = document.getElementById('backup-status-hint');
    if (!hintEl) return;
    const lastBackupRaw = localStorage.getItem('ascpt_last_backup_at');
    if (!lastBackupRaw) {
      hintEl.textContent = '⚠️ لم يتم عمل أي نسخة احتياطية بعد على هذا الجهاز.';
      hintEl.className = 'text-danger';
      hintEl.style.removeProperty('color');
      return;
    }
    const lastBackup = new Date(lastBackupRaw);
    const daysSince = Math.floor((Date.now() - lastBackup.getTime()) / 86400000);
    const dateLabel = toArabicDigits(lastBackup.toLocaleDateString('ar-EG-u-nu-latn', { year: 'numeric', month: 'long', day: 'numeric' }));
    if (daysSince >= 7) {
      hintEl.textContent = `⚠️ آخر نسخة احتياطية كانت منذ ${toArabicDigits(daysSince)} يوم (${dateLabel}) — يُنصح بعمل نسخة جديدة الآن.`;
      hintEl.className = 'text-danger';
      hintEl.style.removeProperty('color');
    } else {
      hintEl.textContent = `آخر نسخة احتياطية: ${dateLabel} (منذ ${toArabicDigits(daysSince)} يوم).`;
      hintEl.className = 'text-muted';
      hintEl.style.removeProperty('color');
    }
  }

  checkBackupReminderToast(user) {
    if (!user || user.role !== 'admin') return;
    const lastBackupRaw = localStorage.getItem('ascpt_last_backup_at');
    const daysSince = lastBackupRaw
      ? Math.floor((Date.now() - new Date(lastBackupRaw).getTime()) / 86400000)
      : Infinity;
    if (daysSince < 7) return;

    // Only nag once per calendar day, not on every page load/refresh.
    const todayStr = getLocalDateStr();
    if (localStorage.getItem('ascpt_backup_reminder_shown_on') === todayStr) return;
    localStorage.setItem('ascpt_backup_reminder_shown_on', todayStr);

    this.showToast(
      lastBackupRaw
        ? `تنبيه: آخر نسخة احتياطية كانت منذ ${toArabicDigits(daysSince)} يوم. يُفضّل عمل نسخة جديدة من شاشة الإدارة.`
        : 'تنبيه: لم يتم عمل أي نسخة احتياطية بعد. يُفضّل عمل نسخة من شاشة الإدارة للحفاظ على بيانات المركز.'
    );
  }

  // ================= Backup & Restore =================
  async downloadBackup() {
    try {
      const backup = await db.createFullBackup();
      const str = JSON.stringify(backup, null, 2);
      const blob = new Blob([str], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const dateStr = getLocalDateStr();
      a.href = url;
      a.download = `نسخة_احتياطية_${CLINIC_CONFIG.abbreviation || 'عيادة'}_${dateStr}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      localStorage.setItem('ascpt_last_backup_at', new Date().toISOString());
      this.updateBackupStatusHint();
      this.showToast('تم تنزيل النسخة الاحتياطية بنجاح');
    } catch (err) {
      this.showAlert('تعذر إنشاء النسخة الاحتياطية: ' + err.message, 'خطأ', 'danger');
    }
  }

  triggerRestoreBackup() {
    const input = document.getElementById('backup-file-input');
    if (input) input.click();
  }

  async handleFileRestore(event) {
    const file = event.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const data = JSON.parse(text);

      const confirmed = await this.showConfirm(
        `هل أنت متأكد من استعادة النسخة الاحتياطية المؤرخة في: ${data.timestamp || 'غير محدد'}؟ سيتم دمج وتحديث السجلات.`,
        'تأكيد استعادة البيانات'
      );

      if (confirmed) {
        await db.restoreFromBackup(data);
        await this.refreshAll();
        this.showToast('تمت استعادة البيانات بنجاح');
      }
    } catch (err) {
      this.showAlert('فشلت استعادة البيانات: ' + err.message, 'خطأ في الملف', 'danger');
    } finally {
      event.target.value = '';
    }
  }

  // اختصارات مباشرة للأزرار
  exportToExcel() {
    if (this.exportManager) this.exportManager.exportToExcel();
  }

  printReport() {
    if (this.exportManager) this.exportManager.printReport();
  }

  openAddExpenseModal() {
    const form = document.getElementById('form-expense');
    if (form && typeof form.reset === "function") form.reset();
    if (this.financeManager && typeof this.financeManager.populateExpenseCategoriesDropdown === 'function') {
      this.financeManager.populateExpenseCategoriesDropdown();
    }
    this.openModal('modal-expense');
  }

  openAddPatientModal() {
    if (this.patientsManager) this.patientsManager.openAddModal();
  }

  // ================= Custom Picker & Multi-Select (Delegated to js/app-custom-select.js) =================
  openCustomPicker(selectId, modalTitle = 'اختر من القائمة') {
    return this.customSelectManager.openCustomPicker(selectId, modalTitle);
  }

  selectCustomOption(selectId, value) {
    return this.customSelectManager.selectCustomOption(selectId, value);
  }

  updateCustomSelectDisplay(selectId) {
    return this.customSelectManager.updateCustomSelectDisplay(selectId);
  }

  openMultiPicker(options) {
    return this.customSelectManager.openMultiPicker(options);
  }

  renderMultiPickerOptions() {
    return this.customSelectManager.renderMultiPickerOptions();
  }

  updateMultiPickerConfirmBtn() {
    return this.customSelectManager.updateMultiPickerConfirmBtn();
  }

  toggleMultiPickerOption(val, contractType = '') {
    return this.customSelectManager.toggleMultiPickerOption(val, contractType);
  }

  confirmMultiPickerSelection() {
    return this.customSelectManager.confirmMultiPickerSelection();
  }

  handleMultiPickerAddNew() {
    return this.customSelectManager.handleMultiPickerAddNew();
  }

  handleMultiPickerDeleteOption(val, optContract) {
    return this.customSelectManager.handleMultiPickerDeleteOption(val, optContract);
  }

  openPatientClinicalSheet(patientId, patientName = null) {
    return this.patientsManager?.openPatientSheet(patientId, patientName);
  }

  showAlert(message, title = 'تنبيه المركز', type = 'info') {
    return this.dialogsManager.showAlert(message, title, type);
  }

  showConfirm(message, title = 'تأكيد الإجراء', confirmText = 'تأكيد', cancelText = 'إلغاء', confirmClass = 'btn btn-danger', iconType = 'warning') {
    return this.dialogsManager.showConfirm(message, title, confirmText, cancelText, confirmClass, iconType);
  }

  showPrompt(message, title = 'إدخال بيانات', placeholder = '', isPassword = false) {
    return this.dialogsManager.showPrompt(message, title, placeholder, isPassword);
  }

  openModal(modalId, options = {}) {
    return this.dialogsManager.openModal(modalId, options);
  }

  closeModal(modalId, options = {}) {
    return this.dialogsManager.closeModal(modalId, options);
  }

  showToast(message, type = 'success') {
    return this.dialogsManager.showToast(message, type);
  }

  async populateDoctorDropdowns() {
    const doctorObjects = await db.getDoctorsList();

    const pDoc = document.getElementById('p-doctor');
    if (pDoc) {
      const prev = pDoc.value;
      pDoc.innerHTML = `<option value="">-- اضغط لاختيار الطبيب المعالج --</option>` + doctorObjects.map(d => {
        const fName = formatDoctorName(d.name);
        return `<option value="${escapeHTML(fName)}" data-uid="${escapeHTML(d.uid)}">${escapeHTML(fName)}</option>`;
      }).join('');
      pDoc.value = (prev && doctorObjects.some(d => d.name === prev || formatDoctorName(d.name) === prev))
        ? formatDoctorName(prev)
        : '';
    }

    const sessDoc = document.getElementById('session-doctor-select');
    if (sessDoc) {
      const prev = sessDoc.value;
      sessDoc.innerHTML = `<option value="">-- اضغط لاختيار الطبيب المعالج --</option>` + doctorObjects.map(d => {
        const fName = formatDoctorName(d.name);
        return `<option value="${escapeHTML(fName)}" data-uid="${escapeHTML(d.uid)}" data-can-examine="${d.canExamine ? '1' : '0'}">${escapeHTML(fName)}</option>`;
      }).join('');
      sessDoc.value = (prev && doctorObjects.some(d => d.name === prev || formatDoctorName(d.name) === prev))
        ? formatDoctorName(prev)
        : '';
    }

    const apptDoc = document.getElementById('appt-doctor-select');
    if (apptDoc) {
      const prev = apptDoc.value;
      apptDoc.innerHTML = `<option value="">-- اضغط لاختيار الطبيب المعالج --</option>` + doctorObjects.map(d =>
        `<option value="${escapeHTML(d.uid)}" data-name="${escapeHTML(formatDoctorName(d.name))}">${escapeHTML(formatDoctorName(d.name))}</option>`
      ).join('');
      apptDoc.value = (prev && doctorObjects.some(d => d.uid === prev)) ? prev : '';
    }

    // Sync custom button displays
    this.updateCustomSelectDisplay('p-doctor');
    this.updateCustomSelectDisplay('session-doctor-select');
    const batchDoc = document.getElementById('batch-hv-doctor');
    if (batchDoc) {
      const prev = batchDoc.value;
      batchDoc.innerHTML = `<option value="">-- اضغط لاختيار الطبيب المعالج --</option>` + doctorObjects.map(d =>
        `<option value="${escapeHTML(d.uid)}" data-name="${escapeHTML(formatDoctorName(d.name))}">${escapeHTML(formatDoctorName(d.name))}</option>`
      ).join('');
      batchDoc.value = (prev && doctorObjects.some(d => d.uid === prev)) ? prev : '';
    }

    const walkinDoc = document.getElementById('walkin-doctor-select');
    if (walkinDoc) {
      const prev = walkinDoc.value;
      walkinDoc.innerHTML = `<option value="">-- اضغط لاختيار الطبيب المعالج --</option>` + doctorObjects.map(d =>
        `<option value="${escapeHTML(d.uid)}" data-name="${escapeHTML(formatDoctorName(d.name))}">${escapeHTML(formatDoctorName(d.name))}</option>`
      ).join('');
      walkinDoc.value = (prev && doctorObjects.some(d => d.uid === prev)) ? prev : '';
    }

    this.updateCustomSelectDisplay('appt-doctor-select');
    this.updateCustomSelectDisplay('batch-hv-doctor');
    this.updateCustomSelectDisplay('walkin-doctor-select');
    this.updateCustomSelectDisplay('finance-doctor-filter');
  }

  async refreshAll() {
    // 1. Essential shared directory (served from high-performance cache)
    await this.populateDoctorDropdowns();

    // 2. High-performance Lazy Loading: Refresh ONLY the active view
    await this.refreshCurrentView();
  }

  /**
   * Startup boot screen hand-off (v1.1.39).
   * Called right after the first authenticated data pass has rendered, so the app
   * is revealed with today's real numbers instead of placeholder zeros.
   * Display only: it reads and writes no data, no listeners and no cache.
   */
  finishBootScreen() {
    try { window.ASCPT_BOOT?.ready?.(); } catch (_) {}
  }

  async syncAllNow() {
    if (this._isManualSyncInProgress) return;
    this._isManualSyncInProgress = true;

    const syncButtons = document.querySelectorAll('[data-action="hero-sync-now"]');
    syncButtons.forEach(btn => {
      btn.classList.add('is-syncing');
      btn.disabled = true;
      const lbl = btn.querySelector('.hero-sync-label');
      if (lbl) lbl.textContent = 'جاري المزامنة...';
    });

    try {
      const syncResult = await db.syncAllDataNow();

      this.applyClinicBranding();
      this.patientsManager?.renderAllInsuranceChips?.();
      this.sessionsManager?.renderAllInsuranceChips?.();
      this.claimsManager?.populateCompaniesDropdown?.();
      this.sessionsManager?.renderSessionProgramsList?.();
      this.patientsManager?.renderAllProgramsLists?.();
      if (this.financeManager && typeof this.financeManager.populateExpenseCategoriesDropdown === 'function') {
        this.financeManager.populateExpenseCategoriesDropdown();
      }

      await this.refreshAll();

      // Ensure background views (patients list, today sessions, daily finance, claims) also reflect freshly synced caches
      const user = auth.getCurrentUser();
      if (user?.role === 'doctor') {
        await this.doctorDashboardManager?.render?.();
      } else {
        await this.financeManager?.loadDailyReport?.();
        if (user?.role === 'admin' && typeof this.financeManager?.loadAdminDashboardAnalytics === 'function') {
          await this.financeManager.loadAdminDashboardAnalytics(true);
        }
        await this.appointmentsManager?.renderReceptionWaitingList?.();
      }

      if (syncResult && syncResult.replayedCount > 0) {
        this.showToast(`تمت المزامنة الشاملة بنجاح ورفع ${toArabicDigits(syncResult.replayedCount)} حركة محفوظة للسيرفر`, 'success');
      } else {
        this.showToast('تمت مزامنة جميع بيانات المركز بنجاح', 'success');
      }
    } catch (err) {
      console.warn('Manual sync error:', err);
      this.showToast('تعذر إكمال المزامنة اللحظية — تأكد من الاتصال بالإنترنت', 'warning');
    } finally {
      this._isManualSyncInProgress = false;
      syncButtons.forEach(btn => {
        btn.classList.remove('is-syncing');
        btn.disabled = false;
        const lbl = btn.querySelector('.hero-sync-label');
        if (lbl) lbl.textContent = 'مزامنة';
      });
    }
  }

  async refreshCurrentView() {
    const user = auth.getCurrentUser();
    const viewName = this.currentView || (user?.role === 'doctor' ? 'dashboard' : 'dashboard');

    if (viewName === 'dashboard') {
      if (user?.role === 'doctor') {
        if (this.doctorDashboardManager) await this.doctorDashboardManager.render();
      } else {
        if (this.financeManager) await this.financeManager.loadDailyReport();
        if (user?.role === 'admin' && typeof this.financeManager?.loadAdminDashboardAnalytics === 'function') {
          await this.financeManager.loadAdminDashboardAnalytics(true);
        }
        if (this.appointmentsManager) await this.appointmentsManager.renderReceptionWaitingList();
      }
    } else if (viewName === 'sessions') {
      if (this.sessionsManager) await this.sessionsManager.loadTodaySessions();
    } else if (viewName === 'patients') {
      if (this.patientsManager) await this.patientsManager.loadPatients();
    } else if (viewName === 'appointments') {
      if (this.appointmentsManager) await this.appointmentsManager.render(true);
    } else if (viewName === 'finance') {
      if (this.financeManager) await this.financeManager.loadDailyReport();
    } else if (viewName === 'claims') {
      if (this.claimsManager && typeof this.claimsManager.loadClaims === 'function') {
        await this.claimsManager.loadClaims();
      }
    } else if (viewName === 'admin') {
      if (this.auditManager) {
        if (typeof this.auditManager.init === 'function') await this.auditManager.init();
        if (typeof this.auditManager.loadUsers === 'function') await this.auditManager.loadUsers();
        if (typeof this.auditManager.loadAuditLogs === 'function') await this.auditManager.loadAuditLogs();
      }
    } else if (viewName === 'clinic-settings') {
      if (this.auditManager && typeof this.auditManager.populateClinicSettingsForm === 'function') {
        this.auditManager.populateClinicSettingsForm();
      }
    } else if (viewName === 'patient-sheet') {
      const pid = this.patientsManager?.currentSheetPatient?.id;
      if (pid && this.patientsManager) {
        try {
          const [freshP, freshSheet, freshSessions] = await Promise.all([
            typeof db.getPatient === 'function' ? db.getPatient(pid) : null,
            typeof db.getClinicalSheet === 'function' ? db.getClinicalSheet(pid, true) : null,
            typeof db.getSessionsForPatient === 'function' ? db.getSessionsForPatient(pid, true, this.patientsManager.currentSheetPatient?.name) : null
          ]);
          if (freshP) {
            this.patientsManager.currentSheetPatient = {
              ...this.patientsManager.currentSheetPatient,
              ...freshP,
              ...(freshSheet ? { clinicalSheet: { ...(freshP.clinicalSheet || {}), ...freshSheet } } : {})
            };
          }
          if (Array.isArray(freshSessions)) {
            this.patientsManager.currentPatientSessions = freshSessions;
          }
          this.patientsManager.sheetManager?.refreshOpenSheetFromPatient?.(this.patientsManager.currentSheetPatient);
        } catch (_) {}
      }
    }
  }

  // ================= Open Session Form Pre-filled for Finished Patient (v2.10.27) =================
  async openSessionForAppointment({ apptId, patientId, patientName, docUid: _docUid, docName }) {
    if (this.sessionsManager && typeof this.sessionsManager.syncSessionDateToToday === 'function') {
      this.sessionsManager.syncSessionDateToToday();
    }
    this.switchView('sessions');
    if (patientId && this.sessionsManager) {
      await this.sessionsManager.selectPatient(patientId);
      if (docName) {
        const docSel = document.getElementById('session-doctor-select');
        if (docSel) {
          const formattedName = formatDoctorName(docName);
          const match = Array.from(docSel.options).find(o =>
            o.value === docName || o.value === formattedName || o.textContent.includes(docName) || docName.includes(o.textContent)
          );
          if (match) {
            docSel.value = match.value;
            this.updateCustomSelectDisplay('session-doctor-select');
          }
        }
      }
      this.sessionsManager.sourceAppointmentId = apptId;
      window.scrollTo({ top: 0, behavior: 'smooth' });
      if (this.showToast) {
        this.showToast(`تم تجهيز نموذج تسجيل الجلسة للمريض (${patientName}) مع ${formatDoctorName(docName)}`, 'info');
      }
    }
  }
}

// تشغيل فوري وآمن يضمن عمل التطبيق مهما كانت حالة التحميل
function startApp() {
  if (window.__ascpt_app_started) return;
  window.__ascpt_app_started = true;
  const appInstance = new App();
  appInstance.init();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', startApp);
} else {
  startApp();
}
