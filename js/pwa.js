// ========================================================
// ASCPT - PWA Network Status & Context-Aware Force-Reload
// ========================================================

import { triggerHaptic } from './utils.js';
import { CLINIC_CONFIG } from './clinic-config.js';
import { peekOfflineQueue, getOfflineQueueCount, readReplayResult } from './offline-queue.js';

export class PWAManager {
  static init() {
    this.initOnlineStatus();
    this.initInstallPrompt();
    this.initPullToReload();
    this.initOfflineDiagnostics();
    this.initUpdateChecker();
  }

  // On-device diagnostics: tap the version label 5 times quickly to see
  // version, connectivity, pending queue and last replay outcome.
  static initOfflineDiagnostics() {
    try {
      const label = document.getElementById('admin-system-version-label');
      if (!label) return;
      let taps = 0;
      let timer = null;
      label.addEventListener('click', () => {
        taps++;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => { taps = 0; }, 2500);
        if (taps >= 5) {
          taps = 0;
          try {
            const ops = peekOfflineQueue(null);
            const replay = readReplayResult();
            let lastToast = null;
            try {
              const rawT = localStorage.getItem('ascpt_last_toast');
              lastToast = rawT ? JSON.parse(rawT) : null;
            } catch (_) {}
            const lines = [
              'النسخة: ' + (label.textContent || '').trim(),
              'المتصفح شايف نت: ' + (navigator.onLine ? 'أيوه' : 'لأ'),
              'عمليات معلقة: ' + ops.length + (ops.length ? ' (' + ops.map((o) => (o && o.kind) || '?').join('، ') + ')' : ''),
              'آخر إرسال: ' + (replay ? ('أُرسل ' + replay.sent + '، متبقي ' + replay.pending + ' — ' + replay.at) : 'مفيش'),
              'آخر تنبيه: ' + (lastToast ? (lastToast.msg + ' — ' + lastToast.at) : 'مفيش')
            ];
            window.alert(lines.join('\n'));
          } catch (_) {}
        }
      });
    } catch (_) {}
  }

  static initOnlineStatus() {
    let previousState = navigator.onLine;
    // Replays locally queued writes. Runs on boot, periodically, and on reconnect
    // because the 'online' event may never fire if the outage went unnoticed.
    // Auth-gated: never replay before sign-in, or failures would burn retry
    // attempts and poison-drop ops that only need credentials.
    const tryReplayQueue = () => {
      try {
        let signedIn = false;
        try {
          signedIn = Boolean(window.auth && typeof window.auth.getCurrentUser === 'function' && window.auth.getCurrentUser());
        } catch (_) {}
        if (!signedIn) return;
        if (window.db && typeof window.db.getOfflineSessionQueueCount === 'function'
          && window.db.getOfflineSessionQueueCount() > 0
          && typeof window.db.replayOfflineSessionQueue === 'function') {
          window.db.replayOfflineSessionQueue().then((res) => {
            if (res && res.sent > 0 && window.app && typeof window.app.showToast === 'function') {
              window.app.showToast(`تم إرسال ${res.sent} عملية محفوظة إلى السيرفر`, 'success');
            }
          }).catch(() => {});
        }
      } catch (_) {}
    };
    const updateOnlineStatus = () => {
      const isOnline = navigator.onLine;
      const dot = document.getElementById('net-status-dot');
      if (dot) {
        dot.className = isOnline ? 'status-dot' : 'status-dot offline';
        dot.title = isOnline ? 'متصل بالإنترنت' : 'وضع غير متصل (البيانات تحفظ محلياً)';
      }
      if (previousState !== isOnline) {
        previousState = isOnline;
        if (!isOnline) {
          if (window.app && typeof window.app.showToast === 'function') {
            window.app.showToast('وضع غير متصل بالإنترنت — البيانات تُحفظ محلياً بأمان', 'warning');
          }
        } else {
          if (window.app && typeof window.app.showToast === 'function') {
            window.app.showToast('تم استعادة الاتصال بالإنترنت بنجاح', 'success');
          }
          // Replay locally queued writes (offline safety net), then report.
          try { if (typeof tryReplayQueue === 'function') tryReplayQueue(); } catch (_) {}
        }
      }
    };

    window.addEventListener('online', updateOnlineStatus);
    window.addEventListener('offline', updateOnlineStatus);
    updateOnlineStatus();

    // Boot + periodic replay (see note above).
    try { setTimeout(tryReplayQueue, 8000); } catch (_) {}
    try { setInterval(() => {
      try {
        if (window.db && typeof window.db.getOfflineSessionQueueCount === 'function'
          && window.db.getOfflineSessionQueueCount() > 0) tryReplayQueue();
      } catch (_) {}
    }, 60000); } catch (_) {}
  }

  static initInstallPrompt() {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
    });
  }

  static initPullToReload() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const indicator = document.getElementById('pull-to-reload-indicator');
    const icon = document.getElementById('pull-to-reload-icon');
    const progressCircle = document.getElementById('pull-progress-circle');
    if (!indicator || !icon || !progressCircle) return;

    const CIRCLE_CIRCUMFERENCE = 119.38;

    const getViewIcon = () => {
      const activeNav = document.querySelector('.bottom-nav .b-nav-item.active, .sidebar .nav-link.active');
      const view = activeNav?.getAttribute('data-view') || window.app?.currentView || 'dashboard';
      const iconMap = {
        'dashboard': 'fa-solid fa-chart-pie',
        'patients': 'fa-solid fa-users',
        'sessions': 'fa-solid fa-calendar-check',
        'finance': 'fa-solid fa-file-invoice-dollar',
        'appointments': 'fa-solid fa-calendar-week',
        'claims': 'fa-solid fa-file-shield',
        'doctor-dashboard': 'fa-solid fa-user-doctor'
      };
      return iconMap[view] || 'fa-solid fa-rotate';
    };

    let startY = 0;
    let startX = 0;
    let isPulling = false;
    let isReady = false;
    let isExecuting = false;
    const PULL_THRESHOLD = 85;

    const canPull = (targetEl = null) => {
      if (isExecuting) return false;
      const scrollY = window.scrollY || document.documentElement.scrollTop || 0;
      if (scrollY > 5) return false;

      // 1. Strict Modal Guard: Never pull-to-reload if ANY modal or dialog is currently open (.active / .show / stack)
      const hasOpenModal = document.querySelector(
        '.modal-backdrop.active, .modal-backdrop.show, .modal-backdrop[style*="display: block"], .modal-backdrop[style*="display: flex"], [role="dialog"].active'
      );
      if (hasOpenModal) return false;

      if (window.app?._openModalStack && window.app._openModalStack.length > 0) return false;

      // 2. Strict Target Guard: Never pull-to-reload if touch originates inside any form or modal element
      if (targetEl && typeof targetEl.closest === 'function') {
        if (targetEl.closest('.modal-backdrop, .modal-content, .modal-body, .custom-picker-content, [role="dialog"], form, .drawer')) {
          return false;
        }
      }

      return true;
    };

    window.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      if (!canPull(e.target)) return;
      startY = e.touches[0].clientY;
      startX = e.touches[0].clientX;
      isPulling = false;
      isReady = false;

      // Dynamically display the icon of the current active screen
      const viewIconClass = getViewIcon();
      icon.className = `${viewIconClass} pull-to-reload-icon`;
      progressCircle.style.strokeDashoffset = CIRCLE_CIRCUMFERENCE;
    }, { passive: true });

    window.addEventListener('touchmove', (e) => {
      if (!startY || isExecuting) return;
      if (e.touches.length !== 1) return;

      const currentY = e.touches[0].clientY;
      const currentX = e.touches[0].clientX;
      const deltaY = currentY - startY;
      const deltaX = Math.abs(currentX - startX);

      // Fast-path: When scrolling down (dragging finger up), cancel pull immediately for 60fps scrolling
      if (deltaY < 0) {
        startY = 0;
        isPulling = false;
        indicator.classList.remove('active', 'ready');
        indicator.style.transform = 'translate(-50%, -150%)';
        return;
      }

      if (!canPull(e.target)) {
        startY = 0;
        isPulling = false;
        indicator.classList.remove('active', 'ready');
        indicator.style.transform = 'translate(-50%, -150%)';
        return;
      }

      if (deltaY > 8 && deltaY > deltaX && canPull(e.target)) {
        isPulling = true;
        indicator.classList.add('active');
        indicator.style.transition = 'none';

        const damped = Math.min(deltaY * 0.42, 80);
        indicator.style.transform = `translate(-50%, ${damped}px)`;

        const ratio = Math.min(Math.max(deltaY / PULL_THRESHOLD, 0), 1);
        const offset = CIRCLE_CIRCUMFERENCE * (1 - ratio);
        progressCircle.style.strokeDashoffset = offset;

        if (deltaY >= PULL_THRESHOLD) {
          if (!isReady) {
            isReady = true;
            indicator.classList.add('ready');
            triggerHaptic('medium');
          }
        } else {
          if (isReady) {
            isReady = false;
            indicator.classList.remove('ready');
          }
        }
      }
    }, { passive: true });

    const handleRelease = async () => {
      if (!isPulling || isExecuting) {
        startY = 0;
        return;
      }

      if (isReady) {
        // Cancel pull-to-refresh when offline, smooth spring-back, and show toast
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          indicator.style.transition = 'transform 0.25s ease, opacity 0.25s ease';
          indicator.style.transform = 'translate(-50%, -150%)';
          indicator.classList.remove('active', 'ready', 'loading');
          startY = 0;
          isPulling = false;
          isReady = false;
          isExecuting = false;
          triggerHaptic('warning');
          if (window.app && typeof window.app.showToast === 'function') {
            window.app.showToast('أنت غير متصل بالإنترنت حالياً', 'warning');
          }
          return;
        }

        isExecuting = true;
        indicator.classList.remove('ready');
        indicator.classList.add('loading');
        indicator.style.transition = 'transform 0.2s cubic-bezier(0.16, 1, 0.3, 1)';
        indicator.style.transform = 'translate(-50%, 55px)';
        triggerHaptic('success');

        await PWAManager.forceReload();
      } else {
        indicator.style.transition = 'transform 0.25s ease, opacity 0.25s ease';
        indicator.style.transform = 'translate(-50%, -150%)';
        indicator.classList.remove('active', 'ready');
      }

      startY = 0;
      isPulling = false;
      isReady = false;
    };

    window.addEventListener('touchend', handleRelease, { passive: true });
    window.addEventListener('touchcancel', handleRelease, { passive: true });
  }

  static async forceReload() {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      if (window.app && typeof window.app.showToast === 'function') {
        window.app.showToast('أنت غير متصل بالإنترنت حالياً', 'warning');
      }
      return;
    }

    try {
      if ('serviceWorker' in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        for (const reg of registrations) {
          await reg.update().catch(() => {});
        }
      }
    } catch (_) {}

    // Preserve active screen state across reload
    const activeView = window.app?.currentView || 'dashboard';
    let patientParam = '';
    if (activeView === 'patient-sheet' && window.app?.patientsManager?.currentSheetPatient?.id) {
      patientParam = `&patientId=${encodeURIComponent(window.app.patientsManager.currentSheetPatient.id)}`;
    }

    try {
      sessionStorage.setItem('ascpt_active_view', activeView);
      if (patientParam) {
        sessionStorage.setItem('ascpt_active_patient_id', window.app.patientsManager.currentSheetPatient.id);
      }
    } catch (_) {}

    const cleanUrl = window.location.href.split('#')[0].split('?')[0];
    window.location.replace(`${cleanUrl}?view=${encodeURIComponent(activeView)}${patientParam}&reload=${Date.now()}`);
  }

  static initUpdateChecker() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const btnNow = document.getElementById('btn-pwa-update-now');
    const btnDismiss = document.getElementById('btn-pwa-update-dismiss');
    const banner = document.getElementById('pwa-update-banner');

    if (btnNow) {
      btnNow.addEventListener('click', (e) => {
        e.preventDefault();
        this.applyUpdate();
      });
    }

    if (btnDismiss) {
      btnDismiss.addEventListener('click', (e) => {
        e.preventDefault();
        if (banner) {
          banner.classList.remove('active');
          // Keep the banner out of the accessibility tree once it is hidden again.
          banner.setAttribute('aria-hidden', 'true');
          try { sessionStorage.setItem('ascpt_update_dismissed', String(Date.now())); } catch (_) {}
        }
      });
    }

    setTimeout(() => {
      this.checkAppUpdate(false);
    }, 3500);

    setInterval(() => {
      if (typeof navigator !== 'undefined' && navigator.onLine) {
        this.checkAppUpdate(false);
      }
    }, 15 * 60 * 1000);
  }

  static compareVersions(vA, vB) {
    const cleanA = String(vA || '').replace(/^v/i, '').trim().split('-')[0].split('.').map(n => parseInt(n, 10) || 0);
    const cleanB = String(vB || '').replace(/^v/i, '').trim().split('-')[0].split('.').map(n => parseInt(n, 10) || 0);
    const len = Math.max(cleanA.length, cleanB.length);
    for (let i = 0; i < len; i++) {
      const a = cleanA[i] || 0;
      const b = cleanB[i] || 0;
      if (a > b) return 1;
      if (a < b) return -1;
    }
    return 0;
  }

  static async checkAppUpdate(isManual = false) {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      if (isManual && window.app && typeof window.app.showToast === 'function') {
        window.app.showToast('أنت غير متصل بالإنترنت حالياً للتحقق من التحديثات', 'warning');
      }
      return;
    }

    try {
      const res = await fetch(`./version.json?_t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        const localVersion = CLINIC_CONFIG?.version || '1.1.23';
        const localBuild = CLINIC_CONFIG?.buildTime || '';
        const remoteVersion = data.version;
        const remoteBuild = data.buildTime || '';

        const isNewer = (remoteVersion && this.compareVersions(remoteVersion, localVersion) > 0) ||
                        (remoteVersion === localVersion && remoteBuild && localBuild && remoteBuild > localBuild);

        if (isNewer) {
          this.showUpdateBanner(data);
          if (isManual && window.app && typeof window.app.showToast === 'function') {
            window.app.showToast(`تم العثور على تحديث جديد للنظام: v${remoteVersion || ''}`, 'info');
          }
        } else if (isManual && window.app && typeof window.app.showToast === 'function') {
          window.app.showToast(`أنت تعمل على أحدث إصدار بالفعل (v${localVersion})`, 'success');
        }
      }
    } catch (_) {
      if (isManual && window.app && typeof window.app.showToast === 'function') {
        window.app.showToast('تعذر فحص التحديثات حالياً، يرجى المحاولة لاحقاً', 'info');
      }
    }
  }

  static showUpdateBanner(data = null) {
    if (typeof document === 'undefined') return;
    const banner = document.getElementById('pwa-update-banner');
    if (!banner) return;

    try {
      const dismissed = sessionStorage.getItem('ascpt_update_dismissed');
      if (dismissed && Date.now() - Number(dismissed) < 15 * 60 * 1000 && !data?.force) {
        return;
      }
    } catch (_) {}

    const titleEl = document.getElementById('pwa-update-title');
    const descEl = document.getElementById('pwa-update-desc');

    if (titleEl && data?.version) {
      titleEl.textContent = `تحديث جديد متوفر للنظام (v${data.version})`;
    }
    if (descEl && data?.notes) {
      descEl.textContent = data.notes;
    }

    banner.classList.add('active');
    // The markup ships with aria-hidden="true"; without clearing it the banner is visible
    // but still hidden from screen readers.
    banner.setAttribute('aria-hidden', 'false');
    triggerHaptic('success');
  }

  static async applyUpdate() {
    const btn = document.getElementById('btn-pwa-update-now');
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> <span>جاري التحديث...</span>';
    }

    try {
      if (window.db && typeof window.db.invalidateDoctorSessionsCache === 'function') {
        window.db.invalidateDoctorSessionsCache();
      }
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg?.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
        await reg?.update().catch(() => {});
      }
    } catch (_) {}

    await this.forceReload();
  }
}

if (typeof window !== 'undefined') {
  window.PWAManager = PWAManager;
}

