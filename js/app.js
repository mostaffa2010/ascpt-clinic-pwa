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
      adminVerEl.textContent = 'نظام ' + (CLINIC_CONFIG.abbreviation || 'المركز') + ' — الإصدار ' + (CLINIC_CONFIG.version || '1.0.4');
    }

    // 2. ضبط عرض التاريخ والترحيب الذكي الديناميكي
    const today = new Date();
    const formattedDate = toArabicDigits(today.toLocaleDateString('ar-EG', {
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
    this.bindHardwareBackButton();
    this.disablePullToRefresh();
    this.disableBrowserContextMenu();
    this.bindModalsAndAuth();
    this.bindCustomDialog();
    this.bindInputDigitNormalizer();

    // 4. تهيئة المصادقة والوحدات بأمان تام (Fault-Tolerant)
    try { await this.claimsManager.init(); } catch (e) { console.warn('claimsManager init notice:', e); }
    try { this.doctorDashboardManager?.init(); } catch (e) { console.warn('doctorDashboardManager init notice:', e); }
    try {
      await auth.init(async (user) => {
        if (user) {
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
              });
            }
            if (typeof db.subscribeToClinicalPrograms === 'function' && !this._programsSubscribed) {
              this._programsSubscribed = true;
              db.subscribeToClinicalPrograms(() => {
                this.sessionsManager?.renderSessionProgramsList();
                this.patientsManager?.renderAllProgramsLists();
                this.auditManager?.loadClinicalPrograms?.();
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
        }
        await this.refreshAll();
      });
    } catch (e) { console.warn('auth init notice:', e); }

    // 5. تحميل الوحدات (Startup Optimization & Role Gating)
    try { await this.patientsManager.init(); } catch (e) { console.warn('patientsManager init notice:', e); }
    try { await this.sessionsManager.init(); } catch (e) { console.warn('sessionsManager init notice:', e); }
    try { await this.financeManager.init(); } catch (e) { console.warn('financeManager init notice:', e); }
    try { this.exportManager.init(); } catch (e) { console.warn('exportManager init notice:', e); }
    try {
      const curUser = auth.getCurrentUser();
      if (curUser && curUser.role === 'admin') {
        await this.auditManager.init();
        if (this.currentView === 'dashboard') {
          this.financeManager?.loadAdminDashboardAnalytics();
        }
      }
    } catch (e) { console.warn('auditManager init notice:', e); }
    try {
      await this.appointmentsManager.init();
      this.notificationsManager.init();
    } catch (e) { console.warn('appointmentsManager init notice:', e); }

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

    console.log('ASCPT Clinic Management System fully initialized.');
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
        if (user?.role === 'receptionist' && (savedView === 'admin' || savedView === 'patient-sheet')) {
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
    return new Promise((resolve, reject) => {
      if (!file || !file.type.startsWith('image/')) {
        return reject(new Error('الملف المحدد ليس صورة صالحة'));
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('خطأ في قراءة ملف الصورة'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('تعذر تحميل بيانات الصورة'));
        img.onload = () => {
          try {
            const canvas = document.createElement('canvas');
            const targetSize = 160;
            canvas.width = targetSize;
            canvas.height = targetSize;
            const ctx = canvas.getContext('2d');
            const minDim = Math.min(img.width, img.height);
            const sx = (img.width - minDim) / 2;
            const sy = (img.height - minDim) / 2;
            ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, targetSize, targetSize);

            let dataUrl = canvas.toDataURL('image/webp', 0.82);
            if (!dataUrl.startsWith('data:image/webp')) {
              dataUrl = canvas.toDataURL('image/jpeg', 0.82);
            }
            resolve(dataUrl);
          } catch (err) {
            reject(err);
          }
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  saveUserAvatar(base64) {
    const user = auth.getCurrentUser() || window.__ASCPT_INITIAL_USER || {};
    const userId = user.id || user.uid || 'current_user';
    try {
      localStorage.setItem(`ascpt_avatar_${userId}`, base64);
      user.photoURL = base64;
      user.avatar = base64;
      const cached = localStorage.getItem('ascpt_cached_user');
      if (cached) {
        try {
          const parsed = JSON.parse(cached);
          parsed.photoURL = base64;
          parsed.avatar = base64;
          localStorage.setItem('ascpt_cached_user', JSON.stringify(parsed));
        } catch (_) {}
      }
    } catch (e) {
      console.warn('Avatar storage notice:', e);
    }
    this.renderAvatarPhoto(base64, user);
  }

  renderAvatarPhoto(photoUrl, user) {
    const u = user || auth.getCurrentUser() || window.__ASCPT_INITIAL_USER || {};
    const userId = u.id || u.uid || 'current_user';
    let avatarData = photoUrl;
    if (!avatarData) {
      try {
        avatarData = localStorage.getItem(`ascpt_avatar_${userId}`) || u.photoURL || u.avatar;
      } catch (_) {}
    }

    const heroAvatarEl = document.getElementById('view-profile-avatar-letter');
    const navAvatarEl = document.getElementById('b-nav-avatar-letter');
    const sidebarAvatarEl = document.querySelector('.sidebar-avatar-circle');
    const displayName = u.name || 'مستخدم النظام';
    const initialLetter = displayName.trim().charAt(0).toUpperCase() || 'م';

    if (avatarData) {
      if (heroAvatarEl) {
        heroAvatarEl.innerHTML = `<img src="${avatarData}" alt="الصورة الشخصية" class="profile-hero-avatar-img">`;
      }
      if (navAvatarEl) {
        navAvatarEl.innerHTML = `<img src="${avatarData}" alt="حسابي" class="b-nav-avatar-img">`;
      }
      if (sidebarAvatarEl) {
        sidebarAvatarEl.innerHTML = `<img src="${avatarData}" alt="المستخدم" style="width:100%;height:100%;border-radius:50%;object-fit:cover;">`;
      }
    } else {
      if (heroAvatarEl) {
        heroAvatarEl.textContent = initialLetter;
      }
      if (navAvatarEl) {
        navAvatarEl.textContent = initialLetter;
      }
      if (sidebarAvatarEl) {
        sidebarAvatarEl.innerHTML = '<i class="fa-solid fa-user-doctor"></i>';
      }
    }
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
      el.textContent = `نظام ${abbreviation || 'المركز'} — الإصدار ${CLINIC_CONFIG.version || '1.0.4'}`;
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
      if (viewName === 'admin' || viewName === 'patient-sheet' || viewName === 'clinic-settings') {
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
      if (this.claimsManager && typeof this.claimsManager.loadClaims === 'function') {
        this.claimsManager.loadClaims();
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

        await auth.login(email, password);
      } catch (err) {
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

    // Close Auth Modal buttons
    // ================= User Profile Feature (v1.4.71) =================
    const openUserProfileModal = () => {
      const user = auth.getCurrentUser() || window.__ASCPT_INITIAL_USER;
      if (!user) {
        auth.showLoginModal();
        return;
      }
      this.switchView('profile');
    };
    this.openUserProfileModal = openUserProfileModal;

    // Clean #view-profile event wiring
    const bindProfileViewEvents = () => {
      document.getElementById('btn-profile-to-settings')?.addEventListener('click', () => {
        this.switchView('settings');
      });

      document.getElementById('btn-settings-back')?.addEventListener('click', () => {
        this.switchView('profile');
      });

      document.getElementById('btn-profile-to-clinic-settings')?.addEventListener('click', () => {
        this.switchView('clinic-settings');
      });

      document.getElementById('btn-clinic-settings-back')?.addEventListener('click', () => {
        this.switchView('profile');
      });

      const fileInput = document.getElementById('input-profile-avatar');
      document.getElementById('btn-profile-avatar-upload')?.addEventListener('click', () => {
        fileInput?.click();
      });

      fileInput?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const base64 = await this.compressAndCropAvatar(file);
          this.saveUserAvatar(base64);
          this.showToast('تم تحديث الصورة الشخصية بنجاح ✓');
        } catch (err) {
          console.error('Avatar upload failed:', err);
          this.showToast('تعذر معالجة الصورة، يرجى المحاولة مرة أخرى.');
        } finally {
          e.target.value = '';
        }
      });

      document.getElementById('btn-profile-to-accounts')?.addEventListener('click', () => {
        this.switchView('finance');
      });

      document.getElementById('btn-view-toggle-push')?.addEventListener('click', () => {
        this.notificationsManager?.openPrimerModal();
      });

      document.getElementById('btn-view-admin-panel')?.addEventListener('click', () => {
        this.switchView('admin');
      });

      document.getElementById('btn-view-change-pwd')?.addEventListener('click', (e) => {
        e.preventDefault();
        setTimeout(() => {
          openChangePwdModal();
        }, 50);
      });

      document.getElementById('btn-view-logout')?.addEventListener('click', async () => {
        const confirmed = await this.showConfirm('هل ترغب في تسجيل الخروج من نظام المركز؟', 'تأكيد تسجيل الخروج');
        if (confirmed) {
          await auth.logout();
          this.showToast('تم تسجيل الخروج بنجاح.');
        }
      });
    };
    bindProfileViewEvents();

    const updateViewPushStatus = () => {
      const badge = document.getElementById('view-push-status-badge');
      if (!badge) return;
      if (typeof Notification !== 'undefined') {
        if (Notification.permission === 'granted') {
          badge.textContent = 'مفعلة ✓';
          badge.className = 'badge badge-success';
        } else if (Notification.permission === 'denied') {
          badge.textContent = 'محظورة';
          badge.className = 'badge badge-danger';
        } else {
          badge.textContent = 'غير مفعلة';
          badge.className = 'badge badge-secondary';
        }
      } else {
        badge.textContent = 'غير مدعومة';
        badge.className = 'badge badge-secondary';
      }
    };
    this.updateViewPushStatus = updateViewPushStatus;

    const renderProfileView = () => {
      const user = auth.getCurrentUser() || window.__ASCPT_INITIAL_USER;
      if (!user) return;

      const nameEl = document.getElementById('view-profile-user-name');
      const emailEl = document.getElementById('view-profile-user-email');
      const roleEl = document.getElementById('view-profile-user-role');
      const avatarEl = document.getElementById('view-profile-avatar-letter');
      const btnAdmin = document.getElementById('btn-view-admin-panel');
      const adminCard = document.getElementById('card-profile-admin');
      const accountsCard = document.getElementById('card-profile-accounts');

      const isDoc = (user.role === 'doctor');
      const displayName = isDoc ? formatDoctorName(user.name) : (user.name || 'مستخدم النظام');
      if (nameEl) nameEl.textContent = displayName;
      if (emailEl) emailEl.textContent = user.email || '-';

      if (avatarEl) {
        avatarEl.textContent = cleanDoctorName(displayName).trim().charAt(0).toUpperCase() || 'م';
      }

      if (roleEl) {
        const rMap = { admin: 'مدير المركز', doctor: 'طبيب معالج', receptionist: 'سكرتارية / استقبال' };
        const label = (typeof RolesManager !== 'undefined' && RolesManager.getRoleLabel)
          ? RolesManager.getRoleLabel(user.role)
          : (rMap[user.role] || user.role || 'طبيب');
        roleEl.textContent = label;
        roleEl.className = `profile-hero-role role-${user.role || 'doctor'}`;
      }

      if (adminCard) {
        adminCard.classList.toggle('d-none', user.role !== 'admin');
      } else if (btnAdmin) {
        btnAdmin.classList.toggle('d-none', user.role !== 'admin');
      }

      const clinicSettingsCard = document.getElementById('card-profile-clinic-settings');
      if (clinicSettingsCard) {
        clinicSettingsCard.classList.toggle('d-none', user.role !== 'admin');
      }

      if (accountsCard) {
        const canAccessFinance = user && (user.role === 'admin' || user.role === 'receptionist');
        accountsCard.classList.toggle('d-none', !canAccessFinance);
      }

      this.renderAvatarPhoto(null, user);
      updateViewPushStatus();
    };
    this.renderProfileView = renderProfileView;

    const updateProfileNavAvatar = (user) => {
      const u = user || auth.getCurrentUser() || window.__ASCPT_INITIAL_USER;
      this.renderAvatarPhoto(null, u);
    };
    this.updateProfileNavAvatar = updateProfileNavAvatar;
    updateProfileNavAvatar();
    this.renderAvatarPhoto();

    document.getElementById('sidebar-user-profile-trigger')?.addEventListener('click', (e) => {
      e.preventDefault();
      this.switchView('profile');
    });

    document.getElementById('btn-close-user-profile-modal')?.addEventListener('click', () => {
      this.closeModal('modal-user-profile');
    });
    document.getElementById('btn-close-profile-footer')?.addEventListener('click', () => {
      this.closeModal('modal-user-profile');
    });

    document.getElementById('btn-profile-admin-panel')?.addEventListener('click', () => {
      this.closeModal('modal-user-profile', { skipHistory: true });
      this.switchView('admin');
    });

    document.getElementById('btn-profile-logout')?.addEventListener('click', async () => {
      this.closeModal('modal-user-profile', { skipHistory: true });
      const confirmed = await this.showConfirm('هل ترغب في تسجيل الخروج من نظام المركز؟', 'تأكيد تسجيل الخروج');
      if (confirmed) {
        await auth.logout();
        this.showToast('تم تسجيل الخروج بنجاح.');
      }
    });

    document.getElementById('btn-profile-change-pwd')?.addEventListener('click', (e) => {
      e.preventDefault();
      this.closeModal('modal-user-profile', { skipHistory: true });
      setTimeout(() => {
        openChangePwdModal();
      }, 50);
    });

    // ================= Change Password Feature (v1.4.67) ================
    const openChangePwdModal = () => {
      const user = auth.getCurrentUser();
      if (!user) {
        this.showAlert('يرجى تسجيل الدخول أولاً لتتمكن من تغيير كلمة المرور.', 'تنبيه', 'warning');
        return;
      }
      const form = document.getElementById('form-change-password');
      if (form) form.reset();
      const errBox = document.getElementById('change-pwd-error');
      if (errBox) {
        errBox.textContent = '';
        errBox.classList.add('d-none');
        errBox.style.removeProperty('display');
      }
      document.querySelectorAll('#modal-change-password .btn-toggle-pwd-visibility').forEach(btn => {
        const targetId = btn.getAttribute('data-target');
        const input = document.getElementById(targetId);
        if (input) input.type = 'password';
        const icon = btn.querySelector('i');
        if (icon) icon.className = 'fa-solid fa-eye';
      });

      this.openModal('modal-change-password');
      setTimeout(() => {
        document.getElementById('change-pwd-current')?.focus();
      }, 150);
    };

    document.querySelectorAll('.btn-open-change-password').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        openChangePwdModal();
      });
    });

    document.getElementById('btn-close-change-pwd-modal')?.addEventListener('click', () => {
      this.closeModal('modal-change-password');
    });
    document.getElementById('btn-cancel-change-pwd')?.addEventListener('click', () => {
      this.closeModal('modal-change-password');
    });

    document.querySelectorAll('#modal-change-password .btn-toggle-pwd-visibility').forEach(btn => {
      btn.addEventListener('click', () => {
        const targetId = btn.getAttribute('data-target');
        const input = document.getElementById(targetId);
        if (input) {
          const isPass = (input.type === 'password');
          input.type = isPass ? 'text' : 'password';
          const icon = btn.querySelector('i');
          if (icon) {
            icon.className = isPass ? 'fa-solid fa-eye-slash' : 'fa-solid fa-eye';
          }
        }
      });
    });

    const formChangePwd = document.getElementById('form-change-password');
    if (formChangePwd) {
      formChangePwd.addEventListener('submit', async (e) => {
        e.preventDefault();
        const currentPass = document.getElementById('change-pwd-current')?.value;
        const newPass = document.getElementById('change-pwd-new')?.value;
        const confirmPass = document.getElementById('change-pwd-confirm')?.value;
        const errBox = document.getElementById('change-pwd-error');
        const submitBtn = document.getElementById('btn-submit-change-pwd');
        const submitText = document.getElementById('btn-submit-change-pwd-text');

        const showErr = (msg) => {
          if (errBox) {
            errBox.textContent = msg;
            errBox.classList.remove('d-none');
            errBox.style.removeProperty('display');
          }
        };

        if (errBox) {
          errBox.textContent = '';
          errBox.classList.add('d-none');
          errBox.style.removeProperty('display');
        }

        if (!currentPass) {
          showErr('يرجى إدخال كلمة المرور الحالية.');
          document.getElementById('change-pwd-current')?.focus();
          return;
        }

        if (!newPass || newPass.length < 6) {
          showErr('كلمة المرور الجديدة يجب ألا تقل عن ٦ أحرف أو أرقام.');
          document.getElementById('change-pwd-new')?.focus();
          return;
        }

        if (newPass !== confirmPass) {
          showErr('كلمة المرور الجديدة غير متطابقة مع خانة التأكيد.');
          document.getElementById('change-pwd-confirm')?.focus();
          return;
        }

        if (currentPass === newPass) {
          showErr('كلمة المرور الجديدة مطابقة تماماً لكلمة المرور الحالية. يرجى اختيار كلمة مرور مختلفة.');
          document.getElementById('change-pwd-new')?.focus();
          return;
        }

        try {
          if (submitBtn) submitBtn.disabled = true;
          if (submitText) submitText.textContent = 'جاري التحديث...';

          await auth.changePassword(currentPass, newPass);

          this.closeModal('modal-change-password');
          this.showToast('تم تغيير كلمة المرور بنجاح!', 'success');
        } catch (err) {
          showErr(err.message || 'تعذر تغيير كلمة المرور، يرجى التأكد من البيانات.');
        } finally {
          if (submitBtn) submitBtn.disabled = false;
          if (submitText) submitText.textContent = 'تحديث كلمة المرور';
        }
      });
    }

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


  // ================= Input Eastern Arabic Digits Normalizer =================
  bindInputDigitNormalizer() {
    // Delegated listener to convert Eastern Arabic (٠-٩) and Persian (۰-۹) digits to English (0-9)
    // on phone, number, numeric inputs, and search fields to safeguard calculations and queries.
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

  // ================= Disable Pull-To-Refresh on Mobile =================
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

  disablePullToRefresh() {
    // منع سحب المتصفح عبر معايير CSS القياسية دون حظر لمسات iOS
    document.documentElement.style.overscrollBehaviorY = 'none';
    document.body.style.overscrollBehaviorY = 'none';
  }

  // ================= Hardware Back Button & Mobile Gestures =================
  bindHardwareBackButton() {
    // ضبط الحالة المبدئية للشاشة الرئيسية
    if (!history.state) {
      history.replaceState({ view: 'dashboard', depth: 0 }, '');
    }

    window.addEventListener('popstate', async (event) => {
      // 0. إذا كانت هناك عملية طباعة جارية، نتجاهل حدث popstate لمنع الخروج أو القفز للرئيسية
      if (window.__isPrintingNow) {
        return;
      }

      // 1. إذا كانت هناك أي نافذة منبثقة مفتوحة، نغلق النافذة العلوية الأخيرة فقط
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
        if (subModals.includes(topModal.id) && this.patientsManager?.openedFromDocs && this.patientsManager?.activeDocsPatientId) {
          const pid = this.patientsManager.activeDocsPatientId;
          this.patientsManager.openedFromDocs = false;
          this.closeModal(topModal.id, { isFromPopstate: true });
          // Restore sentinel so subsequent back gesture continues to close docs modal safely
          history.pushState({ isModal: true, modalId: 'modal-patient-docs', view: this.currentView }, '');
          this.patientsManager.openPatientDocsModal(pid, { noSlide: true, alreadyInHistory: true });
          return;
        }
        this.closeModal(topModal.id, { isFromPopstate: true });
        return;
      }

      // 2. إذا كانت هناك شاشة سابقة في سجل التنقل
      if (event.state && event.state.view) {
        if (event.state.view !== this.currentView) {
          this.switchView(event.state.view, true);
        }
      } else {
        // 3. وصل إلى الشاشة الرئيسية (Dashboard) ويريد الخروج من التطبيق
        if (this.currentView === 'dashboard') {
          const wantExit = await this.showConfirm(
            'هل ترغب في الخروج من تطبيق ' + (CLINIC_CONFIG.abbreviation || 'العيادة') + ' وإغلاقه؟',
            'تأكيد الخروج'
          );
          if (wantExit) {
            // الخروج الفعلي
            history.back();
          } else {
            // البقاء داخل التطبيق واستعادة الحالة
            history.pushState({ view: 'dashboard', depth: 0 }, '');
          }
        } else {
          // الرجوع الطبيعي بين الشاشات دون قفز مفاجئ للرئيسية
          if (this.currentView === 'patient-sheet') {
            this.switchView('patients', true);
          } else if (this.currentView === 'settings' || this.currentView === 'clinic-settings') {
            this.switchView('profile', true);
          } else {
            this.switchView('dashboard', true);
          }
        }
      }
    });
  }





  // ================= Custom Medical Calendar Picker =================
  openCalendarPicker(targetInputId) {
    this.calendarTargetInputId = targetInputId;
    const input = document.getElementById(targetInputId);
    let initDate = new Date();

    if (input && (input.value || input.dataset?.isoDate)) {
      const raw = toISODate(input.dataset?.isoDate || input.value);
      const parts = raw.split('-');
      if (parts.length === 3) {
        initDate = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
      }
    }

    this.calendarViewingYear = initDate.getFullYear();
    this.calendarViewingMonth = initDate.getMonth();
    this.calendarSelectedDate = toISODate(input?.dataset?.isoDate || input?.value) || getLocalDateStr(initDate);

    this.renderCalendar();
    this.openModal('modal-custom-calendar');
  }

  calendarNavigate(direction) {
    this.calendarViewingMonth += direction;
    if (this.calendarViewingMonth < 0) {
      this.calendarViewingMonth = 11;
      this.calendarViewingYear--;
    } else if (this.calendarViewingMonth > 11) {
      this.calendarViewingMonth = 0;
      this.calendarViewingYear++;
    }
    this.renderCalendar();
  }

  calendarSelectDay(y, m, d) {
    const mm = String(m + 1).padStart(2, '0');
    const dd = String(d).padStart(2, '0');
    this.calendarSelectedDate = `${y}-${mm}-${dd}`;
    this.renderCalendar();
  }

  calendarSelectQuick(type) {
    const today = new Date();
    if (type === 'today') {
      this.calendarSelectedDate = getLocalDateStr(today);
    } else if (type === 'yesterday') {
      const yest = new Date();
      yest.setDate(yest.getDate() - 1);
      this.calendarSelectedDate = getLocalDateStr(yest);
    } else if (type === 'firstOfMonth') {
      const mm = String(this.calendarViewingMonth + 1).padStart(2, '0');
      this.calendarSelectedDate = `${this.calendarViewingYear}-${mm}-01`;
    }
    this.calendarConfirmSelection();
  }

  calendarConfirmSelection() {
    if (this.calendarTargetInputId && this.calendarSelectedDate) {
      const input = document.getElementById(this.calendarTargetInputId);
      if (input) {
        input.value = toArabicDate(this.calendarSelectedDate);
        input.dataset.isoDate = this.calendarSelectedDate;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    this.closeModal('modal-custom-calendar');
  }

  renderCalendar() {
    const monthNames = [
      'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
      'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'
    ];

    const y = this.calendarViewingYear;
    const m = this.calendarViewingMonth;

    // Header Title
    const monthYearEl = document.getElementById('cal-month-year');
    if (monthYearEl) {
      monthYearEl.textContent = `${monthNames[m]} ${toArabicDigits(y)}`;
    }

    // Selected Subtitle
    const subEl = document.getElementById('cal-selected-sub');
    if (subEl && this.calendarSelectedDate) {
      const [sy, sm, sd] = this.calendarSelectedDate.split('-').map(Number);
      const selObj = new Date(sy, sm - 1, sd);
      subEl.textContent = toArabicDigits(selObj.toLocaleDateString('ar-EG-u-nu-latn', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric'
      }));
    }

    const container = document.getElementById('cal-days-container');
    if (!container) return;

    const firstDay = new Date(y, m, 1);
    const lastDate = new Date(y, m + 1, 0).getDate();
    const prevMonthLastDate = new Date(y, m, 0).getDate();

    // السبت = 0, الأحد = 1, ... الجمعة = 6
    const startDayIndex = (firstDay.getDay() + 1) % 7;

    const todayStr = getLocalDateStr();
    let cellsHtml = '';

    // أيام الشهر السابق للحشو
    for (let i = startDayIndex - 1; i >= 0; i--) {
      const pDate = prevMonthLastDate - i;
      cellsHtml += `<div class="cal-day-cell other-month">${toArabicDigits(pDate)}</div>`;
    }

    // أيام الشهر الحالي
    for (let d = 1; d <= lastDate; d++) {
      const mm = String(m + 1).padStart(2, '0');
      const dd = String(d).padStart(2, '0');
      const dateStr = `${y}-${mm}-${dd}`;

      const isSelected = dateStr === this.calendarSelectedDate;
      const isToday = dateStr === todayStr;

      let cls = 'cal-day-cell';
      if (isSelected) cls += ' selected';
      if (isToday) cls += ' today';

      cellsHtml += `
        <button type="button" class="${cls}" data-cal-y="${y}" data-cal-m="${m}" data-cal-d="${d}">
          ${toArabicDigits(d)}
        </button>
      `;
    }

    // إكمال الشبكة حتى 35 أو 42 خلية
    const totalCells = startDayIndex + lastDate;
    const remaining = (7 - (totalCells % 7)) % 7;
    for (let n = 1; n <= remaining; n++) {
      cellsHtml += `<div class="cal-day-cell other-month">${toArabicDigits(n)}</div>`;
    }

    container.innerHTML = cellsHtml;
  }

  // ================= Custom Month Picker =================
  openMonthPicker(targetInputId) {
    this.monthPickerTargetInputId = targetInputId;
    const input = document.getElementById(targetInputId);
    let initDate = new Date();

    if (input && input.value) {
      const raw = toISODate(input.dataset?.isoDate || input.value);
      const parts = raw.split('-');
      if (parts.length >= 2) {
        initDate = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, 1);
      }
    }

    this.monthPickerViewingYear = initDate.getFullYear();
    this.monthPickerSelectedMonth = initDate.getMonth();
    this.monthPickerSelectedYear = initDate.getFullYear();

    this.renderMonthPicker();
    this.openModal('modal-custom-month-picker');
  }

  monthPickerNavigateYear(direction) {
    this.monthPickerViewingYear += direction;
    this.renderMonthPicker();
  }

  monthPickerSelectMonth(m) {
    this.monthPickerSelectedMonth = m;
    this.monthPickerSelectedYear = this.monthPickerViewingYear;
    this.renderMonthPicker();
  }

  monthPickerSelectQuick(type) {
    const now = new Date();
    if (type === 'current') {
      this.monthPickerSelectedYear = now.getFullYear();
      this.monthPickerSelectedMonth = now.getMonth();
    } else if (type === 'last') {
      now.setMonth(now.getMonth() - 1);
      this.monthPickerSelectedYear = now.getFullYear();
      this.monthPickerSelectedMonth = now.getMonth();
    }
    this.monthPickerViewingYear = this.monthPickerSelectedYear;
    this.monthPickerConfirm();
  }

  monthPickerConfirm() {
    if (this.monthPickerTargetInputId) {
      const mm = String(this.monthPickerSelectedMonth + 1).padStart(2, '0');
      const val = `${this.monthPickerSelectedYear}-${mm}`;
      const input = document.getElementById(this.monthPickerTargetInputId);
      if (input) {
        input.value = toArabicDate(val);
        input.dataset.isoDate = val;
        const span = input.querySelector('span');
        if (span) {
          const monthNames = [
            'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
            'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'
          ];
          span.textContent = `${monthNames[this.monthPickerSelectedMonth]} ${toArabicDigits(this.monthPickerSelectedYear)}`;
        }
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    this.closeModal('modal-custom-month-picker');
  }

  renderMonthPicker() {
    const monthNames = [
      'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
      'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'
    ];

    const yearEl = document.getElementById('month-picker-year');
    if (yearEl) yearEl.textContent = toArabicDigits(this.monthPickerViewingYear);

    const subEl = document.getElementById('month-picker-sub');
    if (subEl) {
      subEl.textContent = `${monthNames[this.monthPickerSelectedMonth]} ${toArabicDigits(this.monthPickerSelectedYear)}`;
    }

    const container = document.getElementById('month-picker-months-container');
    if (!container) return;

    const now = new Date();
    const curY = now.getFullYear();
    const curM = now.getMonth();

    container.innerHTML = monthNames.map((name, idx) => {
      const isSelected = (idx === this.monthPickerSelectedMonth && this.monthPickerViewingYear === this.monthPickerSelectedYear);
      const isCurrent = (idx === curM && this.monthPickerViewingYear === curY);

      let cls = 'cal-month-cell';
      if (isSelected) cls += ' selected';
      if (isCurrent) cls += ' current-month';

      const numStr = toArabicDigits(String(idx + 1).padStart(2, '0'));
      return `
        <button type="button" class="${cls}" data-month-index="${idx}">
          <div style="font-size: 0.95rem;">${name}</div>
          <div style="font-size: 0.72rem; opacity: 0.75;">(${numStr})</div>
        </button>
      `;
    }).join('');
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

  openPatientClinicalSheet(patientId, patientName = null) {
    return this.patientsManager?.openPatientSheet(patientId, patientName);
  }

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

  openModal(modalId, options = {}) {
    const modal = document.getElementById(modalId);
    if (modal) {
      const toast = document.getElementById('toast-notification');
      if (toast) {
        toast.classList.remove('show');
        toast.style.removeProperty('display');
        if (this._toastTimer) clearTimeout(this._toastTimer);
      }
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
          history.pushState({ isModal: true, modalId: modalId, view: this.currentView }, '');
        }
      }
    }
  }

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
        return `<option value="${escapeHTML(fName)}" data-uid="${escapeHTML(d.uid)}">${escapeHTML(fName)}</option>`;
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
    }
  }

  // ================= Open Session Form Pre-filled for Finished Patient (v2.10.27) =================
  async openSessionForAppointment({ apptId, patientId, patientName, docUid: _docUid, docName }) {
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
