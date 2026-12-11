/**
 * ASCPT Clinic PWA - App User Profile & Security Subsystem
 * Encapsulates User Profile view management, avatar crop/compression & persistence,
 * and Password Change modal & validation.
 */

import { auth } from './auth.js';
import { cleanDoctorName, formatDoctorName } from './utils.js';
import { RolesManager } from './roles.js';

export class AppProfileManager {
  /**
   * @param {import('./app.js').App} app - Master application coordinator
   */
  constructor(app) {
    this.app = app;
  }

  /**
   * Compresses and crops avatar image to square 160x160 webp/jpeg data URL.
   * @param {File} file 
   * @returns {Promise<string>}
   */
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

  /**
   * Saves user avatar to local storage and memory cache, and triggers UI re-render.
   * @param {string} base64 
   */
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

  /**
   * Renders avatar image or initial letter across Hero, Bottom Nav, and Sidebar.
   * @param {string|null} photoUrl 
   * @param {Object} [user] 
   */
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

  /**
   * Opens profile view or redirects to login modal if unauthenticated.
   */
  openUserProfileModal() {
    const user = auth.getCurrentUser() || window.__ASCPT_INITIAL_USER;
    if (!user) {
      auth.showLoginModal();
      return;
    }
    this.app.switchView('profile');
  }

  /**
   * Updates push notifications permission badge on profile screen.
   */
  updateViewPushStatus() {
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
  }

  /**
   * Renders User Profile View cards, roles, badges, and permissions.
   */
  renderProfileView() {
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

    const claimsCard = document.getElementById('card-profile-claims');
    if (claimsCard) {
      const canAccessClaims = user && (user.role === 'admin' || user.role === 'receptionist');
      claimsCard.classList.toggle('d-none', !canAccessClaims);
    }

    this.renderAvatarPhoto(null, user);
    this.updateViewPushStatus();
  }

  /**
   * Synchronizes avatar photo across navigation bars.
   * @param {Object} [user] 
   */
  updateProfileNavAvatar(user) {
    const u = user || auth.getCurrentUser() || window.__ASCPT_INITIAL_USER;
    this.renderAvatarPhoto(null, u);
  }

  /**
   * Opens change password modal with reset inputs and masked passwords.
   */
  openChangePwdModal() {
    const user = auth.getCurrentUser();
    if (!user) {
      this.app.showAlert('يرجى تسجيل الدخول أولاً لتتمكن من تغيير كلمة المرور.', 'تنبيه', 'warning');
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

    this.app.openModal('modal-change-password');
    setTimeout(() => {
      document.getElementById('change-pwd-current')?.focus();
    }, 150);
  }

  /**
   * Binds event listeners for Profile View, Avatar upload, and Change Password form.
   */
  bindProfileEvents() {
    // Navigation inside profile
    document.getElementById('btn-profile-to-settings')?.addEventListener('click', () => {
      this.app.switchView('settings');
    });

    document.getElementById('btn-settings-back')?.addEventListener('click', () => {
      this.app.switchView('profile');
    });

    document.getElementById('btn-profile-to-clinic-settings')?.addEventListener('click', () => {
      this.app.switchView('clinic-settings');
    });

    document.getElementById('btn-clinic-settings-back')?.addEventListener('click', () => {
      this.app.switchView('profile');
    });

    // Avatar upload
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
        this.app.showToast('تم تحديث الصورة الشخصية بنجاح ✓');
      } catch (err) {
        console.error('Avatar upload failed:', err);
        this.app.showToast('تعذر معالجة الصورة، يرجى المحاولة مرة أخرى.');
      } finally {
        e.target.value = '';
      }
    });

    document.getElementById('btn-profile-to-accounts')?.addEventListener('click', () => {
      this.app.switchView('finance');
    });

    document.getElementById('btn-profile-to-claims')?.addEventListener('click', () => {
      this.app.switchView('finance');
      this.app.financeManager?.setReportMode?.('claims');
    });

    document.getElementById('btn-view-toggle-push')?.addEventListener('click', () => {
      this.app.notificationsManager?.openPrimerModal();
    });

    document.getElementById('btn-view-admin-panel')?.addEventListener('click', () => {
      this.app.switchView('admin');
    });

    document.getElementById('btn-view-change-pwd')?.addEventListener('click', (e) => {
      e.preventDefault();
      setTimeout(() => {
        this.openChangePwdModal();
      }, 50);
    });

    document.getElementById('btn-view-logout')?.addEventListener('click', async () => {
      const confirmed = await this.app.showConfirm('هل ترغب في تسجيل الخروج من نظام المركز؟', 'تأكيد تسجيل الخروج');
      if (confirmed) {
        await auth.logout();
        this.app.showToast('تم تسجيل الخروج بنجاح.');
      }
    });

    document.getElementById('sidebar-user-profile-trigger')?.addEventListener('click', (e) => {
      e.preventDefault();
      this.app.switchView('profile');
    });

    document.getElementById('btn-close-user-profile-modal')?.addEventListener('click', () => {
      this.app.closeModal('modal-user-profile');
    });
    document.getElementById('btn-close-profile-footer')?.addEventListener('click', () => {
      this.app.closeModal('modal-user-profile');
    });

    document.getElementById('btn-profile-admin-panel')?.addEventListener('click', () => {
      this.app.closeModal('modal-user-profile', { skipHistory: true });
      this.app.switchView('admin');
    });

    document.getElementById('btn-profile-logout')?.addEventListener('click', async () => {
      this.app.closeModal('modal-user-profile', { skipHistory: true });
      const confirmed = await this.app.showConfirm('هل ترغب في تسجيل الخروج من نظام المركز؟', 'تأكيد تسجيل الخروج');
      if (confirmed) {
        await auth.logout();
        this.app.showToast('تم تسجيل الخروج بنجاح.');
      }
    });

    document.getElementById('btn-profile-change-pwd')?.addEventListener('click', (e) => {
      e.preventDefault();
      this.app.closeModal('modal-user-profile', { skipHistory: true });
      setTimeout(() => {
        this.openChangePwdModal();
      }, 50);
    });

    // Change Password Trigger & Modals
    document.querySelectorAll('.btn-open-change-password').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        this.openChangePwdModal();
      });
    });

    document.getElementById('btn-close-change-pwd-modal')?.addEventListener('click', () => {
      this.app.closeModal('modal-change-password');
    });
    document.getElementById('btn-cancel-change-pwd')?.addEventListener('click', () => {
      this.app.closeModal('modal-change-password');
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
          showErr('كلمة المرور الجديدة يجب ألا تقل عن 6 أحرف أو أرقام.');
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

          this.app.closeModal('modal-change-password');
          this.app.showToast('تم تغيير كلمة المرور بنجاح!', 'success');
        } catch (err) {
          showErr(err.message || 'تعذر تغيير كلمة المرور، يرجى التأكد من البيانات.');
        } finally {
          if (submitBtn) submitBtn.disabled = false;
          if (submitText) submitText.textContent = 'تحديث كلمة المرور';
        }
      });
    }

    // Initial avatar renders
    this.updateProfileNavAvatar();
    this.renderAvatarPhoto();
  }
}
