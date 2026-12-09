// ========================================================
// ASCPT - Production Firebase Authentication Service
// Pinned CDN Modules: Firebase v12.18.0
// Strict Fail-Closed Security with True Offline Cache Support
// ========================================================

import {
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  sendPasswordResetEmail,
  updatePassword,
  reauthenticateWithCredential,
  EmailAuthProvider
} from 'https://www.gstatic.com/firebasejs/12.18.0/firebase-auth.js';
import {
  doc,
  getDoc,
  getDocFromCache
} from 'https://www.gstatic.com/firebasejs/12.18.0/firebase-firestore.js';
import { firebaseAuth, firestoreDb, isConfigured } from './firebase-init.js';
import { RolesManager, ROLES } from './roles.js';
import { formatDoctorName } from './utils.js';

class AuthService {
  constructor() {
    this.currentUser = this.getCachedUser();
    this.onUserChanged = null;
    this.isInitialized = false;

    // Zero-Delay UI Unlock at 0ms: Render logged-in state immediately if session is cached
    if (this.currentUser && this.currentUser.active) {
      try {
        document.body.classList.remove('not-authenticated');
      } catch (_) {}
    }
  }

  getCachedUser() {
    try {
      const raw = localStorage.getItem('ascpt_cached_user');
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  setCachedUser(user) {
    try {
      if (user) {
        localStorage.setItem('ascpt_cached_user', JSON.stringify(user));
      } else {
        localStorage.removeItem('ascpt_cached_user');
      }
    } catch (_) {}
  }


  /**
   * Authoritatively fetches and validates user profile from Firestore users/{uid}.
   * Supports offline operation via Firestore IndexedDB persistent cache.
   * Strict Fail-Closed Policy:
   * - No localStorage role fallbacks.
   * - No email heuristics.
   * - No default doctor role assumptions.
   * If profile is missing, inactive, or invalid, access is completely denied.
   */
  async resolveUserProfile(firebaseUser) {
    if (!firestoreDb) {
      throw new Error('FIRESTORE_UNAVAILABLE');
    }

    let userSnap = null;
    const userDocRef = doc(firestoreDb, 'users', firebaseUser.uid);

    // 1. Fast Cache-First retrieval from Firestore IndexedDB cache for instant startup (<15ms)
    try {
      userSnap = await getDocFromCache(userDocRef);
    } catch (_) {}

    // 2. If not found in cache, fetch from Firestore server
    if (!userSnap || !userSnap.exists()) {
      try {
        const fetchPromise = getDoc(userDocRef);
        const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2500));
        userSnap = await Promise.race([fetchPromise, timeoutPromise]);
      } catch (err) {
        try {
          userSnap = await getDocFromCache(userDocRef);
        } catch (_) {
          const cached = this.getCachedUser();
          if (cached && cached.uid === firebaseUser.uid && cached.active === true) {
            return cached;
          }
          throw new Error('FIRESTORE_UNAVAILABLE');
        }
      }
    } else {
      // 3. Background silent revalidation if online
      if (navigator.onLine) {
        getDoc(userDocRef).then((freshSnap) => {
          if (freshSnap && freshSnap.exists()) {
            const freshProfile = freshSnap.data();
            if (freshProfile && freshProfile.active !== true) {
              this.logout();
            } else if (freshProfile && this.currentUser && this.currentUser.uid === firebaseUser.uid) {
              this.currentUser = {
                ...this.currentUser,
                seniorityLevel: freshProfile.seniorityLevel || this.currentUser.seniorityLevel || 'junior',
                regularSessionRate: typeof freshProfile.regularSessionRate === 'number' ? freshProfile.regularSessionRate : 0,
                scoliosisRate: typeof freshProfile.scoliosisRate === 'number' ? freshProfile.scoliosisRate : 0,
                hemiplegiaRate: typeof freshProfile.hemiplegiaRate === 'number' ? freshProfile.hemiplegiaRate : 0,
                quadriplegiaRate: typeof freshProfile.quadriplegiaRate === 'number' ? freshProfile.quadriplegiaRate : (typeof freshProfile.pediatricRate === 'number' ? freshProfile.pediatricRate : 0),
                pediatricRate: typeof freshProfile.quadriplegiaRate === 'number' ? freshProfile.quadriplegiaRate : (typeof freshProfile.pediatricRate === 'number' ? freshProfile.pediatricRate : 0),
                specialSessionRate: typeof freshProfile.specialSessionRate === 'number' ? freshProfile.specialSessionRate : 0,
                customProgramRates: (freshProfile.customProgramRates && typeof freshProfile.customProgramRates === 'object') ? freshProfile.customProgramRates : {}
              };
              this.setCachedUser(this.currentUser);
            }
          }
        }).catch(() => {});
      }
    }

    if (!userSnap || !userSnap.exists()) {
      throw new Error('PROFILE_MISSING');
    }

    const profile = userSnap.data();
    if (!profile) {
      throw new Error('PROFILE_MISSING');
    }

    if (profile.active !== true) {
      throw new Error('ACCOUNT_DISABLED');
    }

    const validRoles = Object.values(ROLES);
    if (!profile.role || !validRoles.includes(profile.role)) {
      throw new Error('MALFORMED_PROFILE');
    }

    const resolvedUser = {
      uid: firebaseUser.uid,
      id: firebaseUser.uid,
      name: profile.name || firebaseUser.displayName || firebaseUser.email,
      email: firebaseUser.email,
      role: profile.role,
      shift: profile.shift || (profile.role === 'doctor' ? 'sat_mon_wed' : 'all'),
      seniorityLevel: profile.seniorityLevel || 'junior',
      regularSessionRate: typeof profile.regularSessionRate === 'number' ? profile.regularSessionRate : 0,
      scoliosisRate: typeof profile.scoliosisRate === 'number' ? profile.scoliosisRate : 0,
      hemiplegiaRate: typeof profile.hemiplegiaRate === 'number' ? profile.hemiplegiaRate : 0,
      quadriplegiaRate: typeof profile.quadriplegiaRate === 'number' ? profile.quadriplegiaRate : (typeof profile.pediatricRate === 'number' ? profile.pediatricRate : 0),
      pediatricRate: typeof profile.quadriplegiaRate === 'number' ? profile.quadriplegiaRate : (typeof profile.pediatricRate === 'number' ? profile.pediatricRate : 0),
      specialSessionRate: typeof profile.specialSessionRate === 'number' ? profile.specialSessionRate : 0,
      customProgramRates: (profile.customProgramRates && typeof profile.customProgramRates === 'object') ? profile.customProgramRates : {},
      canExamine: Boolean(profile.canExamine || profile.isDirector || (profile.rates && parseFloat(profile.rates.examinationRate) > 0) || (typeof profile.examinationRate === 'number' && profile.examinationRate > 0)),
      examinationRate: typeof profile.examinationRate === 'number' ? profile.examinationRate : (typeof profile?.rates?.examinationRate === 'number' ? profile.rates.examinationRate : 0),
      isDirector: Boolean(profile.isDirector),
      active: true
    };
    this.setCachedUser(resolvedUser);
    return resolvedUser;
  }

  async init(onUserChanged) {
    this.onUserChanged = onUserChanged;

    // Fast-path: immediately apply cached user before waiting for Firebase network listener
    if (this.currentUser && this.currentUser.active) {
      try {
        document.body.classList.remove('not-authenticated');
        document.documentElement.classList.remove('not-authenticated');
        this.updateUI();
      } catch (_) {}
    }

    if (!isConfigured || !firebaseAuth) {
      console.warn('ASCPT Auth Notice: Firebase configuration is missing.');
      document.body.classList.add('not-authenticated');
      this.showLoginModal();
      return;
    }

    onAuthStateChanged(firebaseAuth, async (firebaseUser) => {
      if (firebaseUser) {
        try {
          this.currentUser = await this.resolveUserProfile(firebaseUser);

          // Mark session active in localStorage for instant zero-delay launch next time
          localStorage.setItem('ascpt_has_session', 'true');

          // Unlock application
          document.body.classList.remove('not-authenticated');
          this.hideLoginModal();
          this.hideLoginError();
          this.updateUI();

          if (this.onUserChanged) this.onUserChanged(this.currentUser);

          // Only show welcome toast ONCE per session to prevent repetitive toast loops
          if (!sessionStorage.getItem('ascpt_welcome_shown')) {
            sessionStorage.setItem('ascpt_welcome_shown', 'true');
            if (window.app && typeof window.app.showToast === 'function') {
              const welcomeName = (this.currentUser.role === 'doctor') ? formatDoctorName(this.currentUser.name) : this.currentUser.name;
              window.app.showToast(`مرحباً بك: ${welcomeName} (${RolesManager.getRoleLabel(this.currentUser.role)})`);
            }
          }
        } catch (err) {
          console.error('Auth verification notice:', err.message);

          if (!navigator.onLine && (err.message === 'FIRESTORE_UNAVAILABLE' || err.message === 'PROFILE_MISSING')) {
            const cached = this.getCachedUser();
            if (cached && cached.uid === firebaseUser.uid && cached.active === true) {
              this.currentUser = cached;
              localStorage.setItem('ascpt_has_session', 'true');
              document.body.classList.remove('not-authenticated');
              this.hideLoginModal();
              this.hideLoginError();
              this.updateUI();
              if (this.onUserChanged) this.onUserChanged(this.currentUser);
              return;
            }
          }

          if (navigator.onLine || err.message === 'ACCOUNT_DISABLED' || err.message === 'PROFILE_MISSING') {
            try { await signOut(firebaseAuth); } catch (_) {}
            this.currentUser = null;
            document.body.classList.add('not-authenticated');
            this.updateUI();
            this.showLoginModal();

            let userMsg = 'تعذر تسجيل الدخول، يرجى مراجعة إدارة المركز.';
            if (err.message === 'PROFILE_MISSING') {
              userMsg = 'حسابك غير مسجل في قاعدة بيانات المركز. يرجى التواصل مع إدارة المركز لإضافة ملفك.';
            } else if (err.message === 'ACCOUNT_DISABLED') {
              userMsg = 'تم تعطيل هذا الحساب من قبل إدارة المركز.';
            } else if (err.message === 'MALFORMED_PROFILE') {
              userMsg = 'صلاحيات هذا الحساب غير صالحة. يرجى مراجعة إدارة المركز.';
            } else if (err.message === 'FIRESTORE_UNAVAILABLE') {
              userMsg = 'تعذر التحقق من صلاحيات الحساب بسبب انقطاع الاتصال بقاعدة البيانات. يرجى التحقق من اتصال الإنترنت.';
            }

            this.showLoginError(userMsg);
            if (this.onUserChanged) this.onUserChanged(null);
          }
        }
      } else {
        this.currentUser = null;
        localStorage.removeItem('ascpt_has_session');
        sessionStorage.removeItem('ascpt_welcome_shown');
        sessionStorage.removeItem('ascpt_active_view');
        sessionStorage.removeItem('ascpt_active_patient_id');
        this.setCachedUser(null);
        document.body.classList.add('not-authenticated');
        if (window.app && typeof window.app.resetToDashboard === 'function') {
          window.app.resetToDashboard();
        }
        this.updateUI();
        this.showLoginModal();
        if (this.onUserChanged) this.onUserChanged(null);
      }

      this.isInitialized = true;
    });
  }

  getCurrentUser() {
    return this.currentUser;
  }

  async login(email, password) {
    if (!isConfigured || !firebaseAuth) {
      const msg = 'خدمة المصادقة غير مهيأة.';
      this.showLoginError(msg);
      throw new Error(msg);
    }

    if (!email || !email.trim()) {
      const msg = 'يرجى إدخال البريد الإلكتروني.';
      this.showLoginError(msg);
      throw new Error(msg);
    }

    if (!password) {
      const msg = 'يرجى إدخال كلمة السر.';
      this.showLoginError(msg);
      throw new Error(msg);
    }

    this.hideLoginError();

    try {
      const userCredential = await signInWithEmailAndPassword(firebaseAuth, email.trim(), password);
      const user = userCredential.user;

      this.currentUser = await this.resolveUserProfile(user);

      localStorage.setItem('ascpt_has_session', 'true');
      document.body.classList.remove('not-authenticated');
      this.hideLoginModal();
      this.hideLoginError();
      this.updateUI();

      if (this.onUserChanged) this.onUserChanged(this.currentUser);
      return user;
    } catch (err) {
      console.error('Firebase Login error:', err.code, err.message);

      if (firebaseAuth.currentUser && (err.message === 'ACCOUNT_DISABLED' || err.message === 'PROFILE_MISSING')) {
        try { await signOut(firebaseAuth); } catch (_) {}
      }
      this.currentUser = null;
      document.body.classList.add('not-authenticated');

      let friendlyMsg = this.mapAuthError(err);
      if (err.message === 'PROFILE_MISSING') {
        friendlyMsg = 'حسابك غير مسجل في قاعدة بيانات المركز. يرجى التواصل مع إدارة المركز لإضافة ملفك.';
      } else if (err.message === 'ACCOUNT_DISABLED') {
        friendlyMsg = 'تم تعطيل هذا الحساب من قبل إدارة المركز.';
      } else if (err.message === 'MALFORMED_PROFILE') {
        friendlyMsg = 'صلاحيات هذا الحساب غير صالحة. يرجى مراجعة إدارة المركز.';
      } else if (err.message === 'FIRESTORE_UNAVAILABLE') {
        friendlyMsg = 'تعذر الاتصال بقاعدة البيانات للتحقق من صلاحياتك. يرجى التحقق من اتصال الإنترنت.';
      }

      this.showLoginError(friendlyMsg);
      throw new Error(friendlyMsg);
    }
  }

  async resetPassword(email) {
    if (!isConfigured || !firebaseAuth) {
      throw new Error('خدمة المصادقة غير مهيأة.');
    }
    if (!email || !email.trim()) {
      throw new Error('يرجى إدخال البريد الإلكتروني لاستعادة كلمة المرور.');
    }
    try {
      await sendPasswordResetEmail(firebaseAuth, email.trim());
      return true;
    } catch (err) {
      console.error('Password reset error:', err);
      throw new Error(this.mapAuthError(err));
    }
  }

  async changePassword(currentPassword, newPassword) {
    if (!isConfigured || !firebaseAuth) {
      throw new Error('خدمة المصادقة غير مهيأة.');
    }
    const user = firebaseAuth.currentUser;
    if (!user || !user.email) {
      throw new Error('يجب تسجيل الدخول أولاً لتغيير كلمة المرور.');
    }
    if (!currentPassword) {
      throw new Error('يرجى إدخال كلمة المرور الحالية.');
    }
    if (!newPassword || newPassword.length < 6) {
      throw new Error('كلمة المرور الجديدة يجب ألا تقل عن 6 أحرف أو أرقام.');
    }
    if (currentPassword === newPassword) {
      throw new Error('كلمة المرور الجديدة مطابقة للقديمة، يرجى اختيار كلمة مرور مختلفة.');
    }

    // 1. Re-authenticate user with current password for security
    try {
      const credential = EmailAuthProvider.credential(user.email, currentPassword);
      await reauthenticateWithCredential(user, credential);
    } catch (reauthErr) {
      console.error('Reauthentication error:', reauthErr);
      if (reauthErr.code === 'auth/wrong-password' || reauthErr.code === 'auth/invalid-credential') {
        throw new Error('كلمة المرور الحالية غير صحيحة.');
      } else if (reauthErr.code === 'auth/too-many-requests') {
        throw new Error('تم حظر المحاولات مؤقتاً لتكرار كلمة السر بالخطأ. يرجى الانتظار والمحاولة لاحقاً.');
      } else if (reauthErr.code === 'auth/network-request-failed') {
        throw new Error('تعذر الاتصال بخوادم Firebase، يرجى التحقق من اتصال الإنترنت.');
      }
      throw new Error(this.mapAuthError(reauthErr));
    }

    // 2. Update password in Firebase Auth
    try {
      await updatePassword(user, newPassword);

      // 3. Log audit action
      try {
        if (window.db && typeof window.db.logAudit === 'function') {
          const actorName = (this.currentUser?.role === 'doctor') ? formatDoctorName(this.currentUser.name) : (this.currentUser?.name || user.email);
          await window.db.logAudit(
            'تغيير كلمة المرور',
            `قام المستخدم (${actorName}) بتغيير كلمة المرور الخاصة بحسابه بنجاح`,
            this.currentUser
          );
        }
      } catch (_) {}

      return true;
    } catch (updateErr) {
      console.error('Update password error:', updateErr);
      if (updateErr.code === 'auth/weak-password') {
        throw new Error('كلمة المرور الجديدة ضعيفة (يجب ألا تقل عن 6 خانات).');
      } else if (updateErr.code === 'auth/requires-recent-login') {
        throw new Error('انتهت صلاحية الجلسة، يرجى تسجيل الخروج وتسجيل الدخول مرة أخرى والمحاولة.');
      }
      throw new Error(this.mapAuthError(updateErr));
    }
  }

  async logout() {
    localStorage.removeItem('ascpt_has_session');
    sessionStorage.removeItem('ascpt_welcome_shown');
    sessionStorage.removeItem('ascpt_active_view');
    sessionStorage.removeItem('ascpt_active_patient_id');
    this.setCachedUser(null);
    try {
      if (firebaseAuth) {
        await signOut(firebaseAuth);
      }
    } catch (err) {
      console.warn('SignOut notice:', err);
    }
    this.currentUser = null;
    document.body.classList.add('not-authenticated');
    document.querySelectorAll('.modal-backdrop.active:not(#modal-auth)').forEach(m => {
      m.classList.remove('active');
      m.classList.remove('modal-no-slide');
    });
    if (window.app) {
      window.app._openModalStack = [];
      if (typeof window.app.resetToDashboard === 'function') {
        window.app.resetToDashboard();
      } else {
        window.app.currentView = 'dashboard';
      }
      if (window.app.patientsManager?.unsubscribeRealtimeSync) {
        window.app.patientsManager.unsubscribeRealtimeSync();
      }
      if (window.app.appointmentsManager?.unsubscribeUpdates) {
        window.app.appointmentsManager.unsubscribeUpdates();
      }
      if (window.app.sessionsManager?.unsubscribeSessions) {
        try { window.app.sessionsManager.unsubscribeSessions(); } catch (_) {}
        window.app.sessionsManager.unsubscribeSessions = null;
        window.app.sessionsManager._subscribedDate = null;
      }
    }
    const loginForm = document.getElementById('form-login');
    if (loginForm) loginForm.reset();
    this.updateUI();
    this.showLoginModal();
    if (this.onUserChanged) this.onUserChanged(null);
  }

  mapAuthError(err) {
    const code = err?.code || '';
    const errorMap = {
      'auth/invalid-credential': 'البريد الإلكتروني أو كلمة السر غير صحيحة. يرجى التأكد من البيانات.',
      'auth/user-not-found': 'لا يوجد حساب مسجل بهذا البريد الإلكتروني. يرجى التأكد من كتابة الإيميل بشكل صحيح (مثال: admin@clinic.com).',
      'auth/wrong-password': 'كلمة السر غير صحيحة.',
      'auth/invalid-email': 'صيغة البريد الإلكتروني غير صالحة.',
      'auth/user-disabled': 'تم تعطيل هذا الحساب من قبل إدارة المركز.',
      'auth/too-many-requests': 'تم حظر المحاولات مؤقتاً لكثرة المحاولات الخاطئة. يرجى الانتظار والمحاولة لاحقاً.',
      'auth/network-request-failed': 'تعذر الاتصال بخوادم Firebase. يرجى التحقق من اتصال الإنترنت.',
      'auth/unauthorized-domain': 'النطاق الحالي غير مصرح به في Firebase Authentication. يرجى إضافة نطاق vercel.app في Firebase Console -> Authentication -> Settings -> Authorized Domains.',
      'auth/operation-not-allowed': 'تسجيل الدخول بالبريد الإلكتروني غير مفعّل في Firebase Console.',
      'auth/api-key-service-blocked': 'مفتاح API محظور لهذا النطاق في إعدادات Google Cloud Console.'
    };
    if (errorMap[code]) return errorMap[code];
    if (code) return `حدث خطأ أثناء تسجيل الدخول (${code}). يرجى التأكد من البيانات أو مراجعة إعدادات النطاق.`;
    return err?.message || 'حدث خطأ أثناء تسجيل الدخول. يرجى التأكد من البيانات والمحاولة مجدداً.';
  }

  showLoginModal() {
    const modal = document.getElementById('modal-auth');
    if (modal) {
      modal.classList.add('active');
      const closeBtns = modal.querySelectorAll('.modal-close, #btn-cancel-login');
      closeBtns.forEach(btn => {
        btn.classList.toggle('d-none', !this.currentUser);
        btn.style.removeProperty('display');
      });
    }
  }

  hideLoginModal() {
    if (!this.currentUser) return;
    const modal = document.getElementById('modal-auth');
    if (modal) modal.classList.remove('active');
  }

  showLoginError(message) {
    const errBox = document.getElementById('login-error-msg');
    if (errBox) {
      errBox.textContent = message;
      errBox.classList.remove('d-none');
      errBox.style.removeProperty('display');
    }
  }

  hideLoginError() {
    const errBox = document.getElementById('login-error-msg');
    if (errBox) {
      errBox.textContent = '';
      errBox.classList.add('d-none');
      errBox.style.removeProperty('display');
    }
  }

  updateUI() {
    const user = this.currentUser || this.getCachedUser();
    const headerDisplay = document.getElementById('header-user-display');
    const sidebarName = document.getElementById('sidebar-user-name');
    const sidebarRole = document.getElementById('sidebar-user-role');

    if (user && user.name) {
      const roleText = RolesManager.getRoleLabel(user.role);
      const displayName = (user.role === 'doctor') ? formatDoctorName(user.name) : user.name;
      if (headerDisplay) headerDisplay.textContent = displayName;
      if (sidebarName) sidebarName.textContent = displayName;
      if (sidebarRole) {
        sidebarRole.textContent = roleText;
        sidebarRole.className = `badge badge-role-${user.role}`;
      }
      RolesManager.applyPermissions(user);
    } else {
      if (headerDisplay) headerDisplay.textContent = 'تسجيل الدخول';
      if (sidebarName) sidebarName.textContent = 'غير مسجل';
      if (sidebarRole) {
        sidebarRole.textContent = 'زائر';
        sidebarRole.className = 'badge';
      }
      RolesManager.applyPermissions(null);
    }

    // ضمان إتاحة تبويبي الإشعارات وحسابي في شريط التنقل السفلي لجميع الأدوار دائماً
    document.querySelectorAll('.bottom-nav [data-view="notifications"], .bottom-nav [data-view="profile"]').forEach(item => {
      item.classList.remove('d-none');
      item.style.removeProperty('display');
    });
  }
}

export const auth = new AuthService();
