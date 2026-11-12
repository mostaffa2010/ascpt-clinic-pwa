// ========================================================
// ASCPT - Today Sessions Feed & Management Module
// Clean Architecture Modularization
// ========================================================

import { db } from './db.js';
import { auth } from './auth.js';
import { RolesManager } from './roles.js';
import { escapeHTML, toArabicDigits, toISODate,
  toArabicDate, formatDoctorName, formatArabicNumber, getCleanSessionNotes } from './utils.js';
import { withOfflineStallGuard, isStallError } from './offline-queue.js';

export class TodaySessionsManager {
  constructor(sessionsManager) {
    this.sessionsManager = sessionsManager;
    this.app = sessionsManager.app;
  }

  get currentSessionDate() {
    return this.sessionsManager.currentSessionDate;
  }
  set currentSessionDate(val) {
    this.sessionsManager.currentSessionDate = val;
  }

  get todayDateStr() {
    return this.sessionsManager.todayDateStr;
  }

  get sessions() {
    return this.sessionsManager.sessions;
  }
  set sessions(val) {
    this.sessionsManager.sessions = val;
  }

  get _hasLoadedOnce() {
    return this.sessionsManager._hasLoadedOnce;
  }
  set _hasLoadedOnce(val) {
    this.sessionsManager._hasLoadedOnce = val;
  }

  get unsubscribeSessions() {
    return this.sessionsManager.unsubscribeSessions;
  }
  set unsubscribeSessions(val) {
    this.sessionsManager.unsubscribeSessions = val;
  }

  get _subscribedDate() {
    return this.sessionsManager._subscribedDate;
  }
  set _subscribedDate(val) {
    this.sessionsManager._subscribedDate = val;
  }

  get clinicSessionsSearchQuery() {
    return this.sessionsManager.clinicSessionsSearchQuery;
  }
  set clinicSessionsSearchQuery(val) {
    this.sessionsManager.clinicSessionsSearchQuery = val;
  }

  get currentPage() {
    return this.sessionsManager.currentPage;
  }
  set currentPage(val) {
    this.sessionsManager.currentPage = val;
  }

  get pageSize() {
    return this.sessionsManager.pageSize;
  }
  set pageSize(val) {
    this.sessionsManager.pageSize = val;
  }

  get viewMode() {
    return this.sessionsManager.viewMode;
  }
  set viewMode(val) {
    this.sessionsManager.viewMode = val;
  }

  get newlyAddedSessionId() {
    return this.sessionsManager.newlyAddedSessionId;
  }
  set newlyAddedSessionId(val) {
    this.sessionsManager.newlyAddedSessionId = val;
  }

  get activeSessionsTab() {
    return this.sessionsManager.activeSessionsTab;
  }
  set activeSessionsTab(val) {
    this.sessionsManager.activeSessionsTab = val;
  }

  syncQuickDateButtons(dateStr) {
    return this.sessionsManager?.syncQuickDateButtons?.(dateStr);
  }

  updateDateLabel() {
    return this.sessionsManager?.updateDateLabel?.();
  }

  clearClinicSearch() {
    this.clinicSessionsSearchQuery = "";
    const input = document.getElementById("input-search-clinic-sessions") || document.getElementById("search-clinic-sessions");
    const btnClear = document.getElementById("btn-clear-search-clinic") || document.getElementById("btn-clear-clinic-sessions-search");
    if (input) input.value = "";
    if (btnClear) btnClear.classList.add("d-none");
    this.currentPage = 1;
    this.renderFilteredTodaySessions();
  }

  async loadTodaySessions() {
    const nowToday = this.todayDateStr;
    if (this.sessionsManager && this.sessionsManager._sessionDateInitializedOnDay && this.sessionsManager._sessionDateInitializedOnDay !== nowToday && !this.sessionsManager.editingSessionId) {
      this.sessionsManager._sessionDateInitializedOnDay = nowToday;
      this.currentSessionDate = nowToday;
      const dateInput = document.getElementById('session-date');
      if (dateInput) {
        dateInput.value = toArabicDate(nowToday);
        dateInput.dataset.isoDate = nowToday;
      }
      this.syncQuickDateButtons(nowToday);
      this.updateDateLabel();
    } else {
      this.currentSessionDate = toISODate(this.currentSessionDate) || nowToday;
    }
    if (!this._hasLoadedOnce && (!this.sessions || this.sessions.length === 0)) {
      this.renderSkeleton();
    }
    // Real-time zero-cost listener: subscribe to changes for the selected session date
    if (db.subscribeToTodaySessions && (!this._subscribedDate || this._subscribedDate !== this.currentSessionDate)) {
      if (this.unsubscribeSessions) {
        try { this.unsubscribeSessions(); } catch (_) {}
      }
      this._subscribedDate = this.currentSessionDate;
      try {
        this.unsubscribeSessions = db.subscribeToTodaySessions(this.currentSessionDate, async (updatedSessions) => {
          await this.renderTodaySessionsList(updatedSessions);
        });
      } catch (subErr) {
        console.warn('subscribeToTodaySessions attach notice:', subErr);
      }
    }

    try {
      const sessions = await db.getSessions(this.currentSessionDate);
      await this.renderTodaySessionsList(sessions);
    } catch (err) {
      console.warn('loadTodaySessions fetch notice:', err);
      await this.renderTodaySessionsList(this.sessions || []);
    }
    if (this.sessionsManager && typeof this.sessionsManager.updateHomeVisitsBadge === 'function') {
      this.sessionsManager.updateHomeVisitsBadge().catch(() => {});
    }
  }

  renderSkeleton() {
    const mobileCardsContainer = document.getElementById('sessions-today-mobile-cards');
    if (mobileCardsContainer && (!this.sessions || this.sessions.length === 0)) {
      mobileCardsContainer.innerHTML = Array.from({ length: 4 }).map(() => `
        <div class="hero-styled-card skeleton-card" style="padding: 12px 14px; margin-bottom: 10px; border-radius: 14px;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
            <div style="display: flex; align-items: center; gap: 10px;">
              <div class="skeleton-shimmer skeleton-avatar" style="width: 36px; height: 36px;"></div>
              <div style="display: flex; flex-direction: column; gap: 5px;">
                <div class="skeleton-shimmer skeleton-line" style="width: 120px; height: 16px;"></div>
                <div class="skeleton-shimmer skeleton-line" style="width: 80px; height: 12px;"></div>
              </div>
            </div>
            <div class="skeleton-shimmer skeleton-badge" style="width: 60px;"></div>
          </div>
          <div style="display: flex; justify-content: space-between; align-items: center; padding-top: 8px; border-top: 1px dashed var(--border-color, #e2e8f0);">
            <div class="skeleton-shimmer skeleton-line" style="width: 90px; height: 12px;"></div>
            <div class="skeleton-shimmer skeleton-line" style="width: 50px; height: 12px;"></div>
          </div>
        </div>
      `).join('');
    }
  }

  async renderTodaySessionsList(sessionsList) {
    this._hasLoadedOnce = true;
    const rawSessions = Array.isArray(sessionsList) ? [...sessionsList] : [];
    // Strict isolation: Home visits must NOT appear in clinic daily sessions log
    const sessions = rawSessions.filter(s => !s.isHomeVisit && s.visitType !== 'home');
    sessions.sort((a, b) => {
      const timeA = a.createdAt || a.recordedAt || '';
      const timeB = b.createdAt || b.recordedAt || '';
      return timeB.localeCompare(timeA);
    });
    this.sessions = sessions;

    // Legacy doctor auto-registration notifications removed; clinical completion now flows through appointments/reception.
    const badge = document.getElementById("sessions-today-count-badge");
    const examsCount = sessions.filter(s => s.entryType === "examination").length;
    const sessCount = sessions.length - examsCount;
    if (badge) {
      if (examsCount > 0 && sessCount > 0) {
        badge.textContent = `${toArabicDigits(sessions.length)} حركات (${toArabicDigits(sessCount)} جلسة • ${toArabicDigits(examsCount)} كشف)`;
      } else if (examsCount > 0) {
        badge.textContent = `${toArabicDigits(examsCount)} كشف`;
      } else {
        badge.textContent = `${toArabicDigits(sessions.length)} جلسة`;
      }
    }

    await this.renderFilteredTodaySessions();
  }

  async renderFilteredTodaySessions() {
    const mobileCardsContainer = document.getElementById("sessions-today-mobile-cards");
    if (!mobileCardsContainer) return;
    const sessions = this.sessions || [];
    const q = (this.clinicSessionsSearchQuery || "").trim().toLowerCase();

    const filtered = q ? sessions.filter(s => {
      const safeP = (s.patientName || "").toLowerCase();
      const safeD = (s.doctor || "").toLowerCase();
      const safeI = (s.insuranceName || "").toLowerCase();
      const safeN = (s.notes || "").toLowerCase();
      const safeB = Array.isArray(s.bodyParts) ? s.bodyParts.join(" ").toLowerCase() : (s.bodyParts || "").toLowerCase();
      return safeP.includes(q) || safeD.includes(q) || safeI.includes(q) || safeN.includes(q) || safeB.includes(q);
    }) : sessions;

    if (sessions.length === 0) {
      mobileCardsContainer.innerHTML = `
        <div class="hero-styled-card" style="text-align: center; padding: 36px 20px; grid-column: 1 / -1;">
          <div style="width: 56px; height: 56px; border-radius: 50%; background: var(--primary-light); color: var(--primary); display: inline-flex; align-items: center; justify-content: center; font-size: 1.4rem; margin-bottom: 12px;">
            <i class="fa-solid fa-calendar-check"></i>
          </div>
          <div style="font-weight: 800; font-size: 1.05rem; color: var(--text-main);">لا توجد جلسات مسجلة اليوم</div>
          <div style="font-size: 0.84rem; color: var(--text-muted); margin-top: 5px; margin-bottom: 16px;">لم يتم تسجيل أي حضور لجلسات أو كشوفات في هذا التاريخ حتى الآن.</div>
          <button type="button" class="btn btn-primary btn-sm" onclick="app.switchView('patients')" style="display: inline-flex; align-items: center; gap: 8px; border-radius: 999px; padding: 8px 20px; font-weight: 700;">
            <i class="fa-solid fa-user-check"></i> <span>تسجيل جلسة من قائمة المرضى</span>
          </button>
        </div>
      `;
      this.applyViewModeUI();
      return;
    }

    if (filtered.length === 0 && q) {
      mobileCardsContainer.innerHTML = `
        <div class="hero-styled-card" style="text-align: center; padding: 32px 20px; grid-column: 1 / -1;">
          <div style="width: 48px; height: 48px; border-radius: 50%; background: rgba(239, 68, 68, 0.1); color: var(--danger); display: inline-flex; align-items: center; justify-content: center; font-size: 1.3rem; margin-bottom: 10px;">
            <i class="fa-solid fa-magnifying-glass"></i>
          </div>
          <div style="font-weight: 800; font-size: 0.98rem; color: var(--text-main); margin-bottom: 4px;">لا توجد حركات مطابقة لبحثك في جلسات اليوم</div>
          <div style="font-size: 0.82rem; color: var(--text-muted); margin-bottom: 12px;">لم يتم العثور على أي جلسة مطابقة لكلمة: "<strong>${escapeHTML(q)}</strong>"</div>
          <button type="button" class="btn btn-outline btn-sm" onclick="sessionsManager.clearClinicSearch()" style="border-radius: 999px; padding: 6px 16px; font-weight: 700;">
            <i class="fa-solid fa-xmark"></i> مسح كلمة البحث
          </button>
        </div>
      `;
      this.applyViewModeUI();
      return;
    }

    const currentUser = auth.getCurrentUser();
    const canDelete = RolesManager.canDelete(currentUser);
    const patientsList = await db.getPatients();
    const patientsMap = new Map(patientsList.map(p => [p.id, p]));

    const pageLimit = this.pageSize || 10;
    const totalPages = Math.ceil(filtered.length / pageLimit) || 1;
    if (this.currentPage > totalPages) this.currentPage = totalPages;
    if (this.currentPage < 1) this.currentPage = 1;

    const startIdx = (this.currentPage - 1) * pageLimit;
    const visibleSessions = filtered.slice(startIdx, startIdx + pageLimit);

    mobileCardsContainer.innerHTML = visibleSessions.map(s => {
      const isNewlyAdded = Boolean(s.id && s.id === this.newlyAddedSessionId);
      const rowHighlightClass = isNewlyAdded ? "session-row-newly-added" : "";
      const safeId = escapeHTML(s.id);
      const safePid = escapeHTML(s.patientId || "");
      const safePatient = escapeHTML(s.patientName);
      const safeDoc = escapeHTML(formatDoctorName(s.doctor));
      const safeIns = escapeHTML(s.insuranceName || "تعاقد");
      const safeAmount = formatArabicNumber(s.amountPaid);
      const safeRecAt = escapeHTML(toArabicDigits(s.recordedAt));
      const cleanNotes = getCleanSessionNotes(s.notes);
      const isExam = (s.entryType === "examination");

      const pObj = patientsMap.get(s.patientId);
      const isFemale = pObj?.gender === "female";
      const genderIcon = isFemale ? "fa-solid fa-venus" : (pObj?.gender === "male" ? "fa-solid fa-mars" : "fa-solid fa-user");
      const avatarClass = isFemale ? "female" : (pObj?.gender === "male" ? "male" : "");

      let billingBadge = "";
      if (isExam) {
        const isCashExam = (s.examType === "cash" || s.payType === "cash");
        billingBadge = isCashExam
          ? `<span class="pc-billing-tag pc-badge-cash"><i class="fa-solid fa-money-bill-wave"></i> نقدي</span>`
          : `<span class="pc-billing-tag pc-badge-direct" title="${safeIns}"><i class="fa-solid fa-file-contract"></i> كشف ${safeIns}</span>`;
      } else {
        if (s.payType === "cash") {
          billingBadge = `<span class="pc-billing-tag pc-badge-cash"><i class="fa-solid fa-money-bill-wave"></i> نقدي</span>`;
        } else if (s.contractType === "direct") {
          billingBadge = `<span class="pc-billing-tag pc-badge-direct" title="${safeIns}"><i class="fa-solid fa-file-contract"></i> ${safeIns}</span>`;
        } else {
          billingBadge = `<span class="pc-billing-tag pc-badge-indirect" title="${safeIns}"><i class="fa-solid fa-handshake"></i> ${safeIns}</span>`;
        }
      }

      let sessionNumText = "";
      if (isExam) {
        sessionNumText = `<span style="color: var(--warning); font-weight: 700;"><i class="fa-solid fa-stethoscope"></i> كشف</span>`;
      } else {
        const approvedTotal = parseInt(s.approvedSessionsTotal) || parseInt(pObj?.approvedSessions) || 12;
        const sessNum = s.sessionNumber || 1;
        const cycleNum = s.cycleNumber || Math.floor(((s.sessionNumber || 1) - 1) / approvedTotal) + 1;
        const cycleSuffix = cycleNum > 1 ? ` (دورة ${toArabicDigits(cycleNum)})` : "";

        if (s.payType === "insurance") {
          const isLastVisit = sessNum >= approvedTotal || sessNum >= 12;
          const isNearEndVisit = !isLastVisit && (sessNum === 11 || (approvedTotal > 1 && sessNum === approvedTotal - 1));

          if (isLastVisit) {
            sessionNumText = `<span style="color: var(--danger); font-weight: 700;"><i class="fa-solid fa-calendar-check"></i> زيارة ${toArabicDigits(sessNum)} من ${toArabicDigits(approvedTotal)}${cycleSuffix}</span>`;
          } else if (isNearEndVisit) {
            sessionNumText = `<span style="color: var(--warning); font-weight: 700;"><i class="fa-solid fa-calendar-check"></i> زيارة ${toArabicDigits(sessNum)} من ${toArabicDigits(approvedTotal)}${cycleSuffix}</span>`;
          } else {
            sessionNumText = `<span><i class="fa-solid fa-calendar-check text-primary"></i> زيارة ${toArabicDigits(sessNum)} من ${toArabicDigits(approvedTotal)}${cycleSuffix}</span>`;
          }
        } else {
          sessionNumText = `<span><i class="fa-solid fa-calendar-check text-primary"></i> الجلسة ${toArabicDigits(sessNum)}${cycleSuffix}</span>`;
        }
      }

      const safeParts = Array.isArray(s.bodyParts)
        ? s.bodyParts.map(b => escapeHTML(b)).join(" ▪ ")
        : escapeHTML((s.bodyParts || "").replace(/ • /g, " ▪ ").replace(/، /g, " ▪ "));

      return `
        <div class="hero-styled-card hero-patient-card session-card ${rowHighlightClass}" data-session-id="${safeId}">
          <!-- 1. Header: Patient Name & Avatar on Right, Amount & Billing Capsule on Left -->
          <div class="pc-row-name-company">
            <div class="pc-name-avatar-wrap">
              <span class="pc-avatar-icon ${avatarClass}">
                <i class="${genderIcon}"></i>
              </span>
              <span class="pc-name-title" onclick="app.openPatientClinicalSheet('${safePid}')" title="اضغط لفتح الشيت الطبي">${safePatient}</span>
            </div>
            <div class="pc-billing-wrap" style="display: flex; align-items: center; gap: 8px;">
              <span class="session-amount-pill">${safeAmount} <small>ج.م</small></span>
              ${billingBadge}
            </div>
          </div>

          <!-- 2. Demographics Line: Doctor, Time, Session Number & Special indicator -->
          <div class="pc-demographics-line">
            <span class="pc-demo-item"><i class="fa-solid fa-user-doctor text-primary"></i> <span>${safeDoc}</span></span>
            <span class="pc-demo-sep">•</span>
            <span class="pc-demo-item"><i class="fa-regular fa-clock"></i> <span>${safeRecAt}</span></span>
            <span class="pc-demo-sep">•</span>
            <span class="pc-demo-item">${sessionNumText}</span>
            ${(!isExam && (s.isSpecial || s.sessionPricingType === "special")) ? `<span class="pc-demo-sep">•</span><span class="pc-demo-item" style="color: #f59e0b; font-weight: 800;"><i class="fa-solid fa-star"></i> <span>خاصة</span></span>` : ""}
          </div>

          <!-- 3. Diagnosis / Treated Area Presentation: Clean Condition Strip -->
          ${safeParts ? `
            <div class="pc-condition-strip">
              <i class="fa-solid fa-bone" style="color: var(--primary);"></i>
              <span class="pc-condition-text">${safeParts}</span>
            </div>
          ` : ""}

          ${cleanNotes ? `
            <div class="pc-condition-strip" style="background: rgba(255, 255, 255, 0.02); font-size: 0.78rem;">
              <i class="fa-regular fa-comment-dots" style="color: var(--text-muted);"></i>
              <span class="pc-condition-text" style="color: var(--text-muted);">${escapeHTML(cleanNotes)}</span>
            </div>
          ` : ""}

          <!-- 4. Utility Actions Row: Edit, Sheet, WhatsApp on Right, Safe Delete on Left -->
          <div class="pc-footer-row pc-utility-row">
            <div class="pc-squircle-actions pc-utility-actions">
              <button type="button" class="btn-pc-squircle btn-pc-edit btn-edit-session" data-session-id="${safeId}" onclick="sessionsManager.scrollToFormTop(); sessionsManager.editSession('${safeId}')" title="${isExam ? "تعديل بيانات الكشف" : "تعديل بيانات الجلسة"}">
                <i class="fa-solid fa-pen-to-square"></i>
              </button>
              <button type="button" class="btn-pc-squircle btn-pc-sheet" onclick="app.openPatientClinicalSheet('${safePid}')" title="فتح الشيت الطبي">
                <i class="fa-solid fa-file-waveform"></i>
              </button>
              ${pObj?.phone ? `
                <button type="button" class="btn-pc-squircle btn-pc-wa" onclick="patientsManager.openWhatsAppTemplates('${escapeHTML(pObj.phone)}', '${safePatient}', '${safeDoc}')" title="مراسلة واتساب">
                  <i class="fa-brands fa-whatsapp"></i>
                </button>
              ` : ""}
            </div>

            ${canDelete ? `
              <div class="pc-utility-danger">
                <button type="button" class="btn-pc-squircle btn-pc-del btn-delete-session" data-session-id="${safeId}" onclick="sessionsManager.deleteSession('${safeId}')" title="${isExam ? "حذف الكشف" : "حذف الجلسة"}">
                  <i class="fa-solid fa-trash-can"></i>
                </button>
              </div>
            ` : ""}
          </div>
        </div>
      `;
    }).join('') + (totalPages > 1 ? `
      <div class="mobile-pagination-bar no-print">
        <button type="button" class="btn btn-outline btn-sm btn-page-nav" id="btn-sessions-prev-page" ${this.currentPage <= 1 ? 'disabled style="opacity: 0.4; pointer-events: none;"' : ''}>
          <i class="fa-solid fa-chevron-right"></i> <span>السابق</span>
        </button>
        <div class="page-indicator">
          <span class="page-num-pill">صفحة ${toArabicDigits(this.currentPage)} من ${toArabicDigits(totalPages)}</span>
          <small class="page-range-sub">(${toArabicDigits(startIdx + 1)} - ${toArabicDigits(Math.min(startIdx + pageLimit, filtered.length))} من ${toArabicDigits(filtered.length)})</small>
        </div>
        <button type="button" class="btn btn-outline btn-sm btn-page-nav" id="btn-sessions-next-page" ${this.currentPage >= totalPages ? 'disabled style="opacity: 0.4; pointer-events: none;"' : ''}>
          <span>التالي</span> <i class="fa-solid fa-chevron-left"></i>
        </button>
      </div>
    ` : '');

    if (totalPages > 1) {
      mobileCardsContainer.querySelector('#btn-sessions-prev-page')?.addEventListener('click', () => {
        if (this.currentPage > 1) {
          this.currentPage--;
          this.renderFilteredTodaySessions();
          document.getElementById('card-sessions-today')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
      mobileCardsContainer.querySelector('#btn-sessions-next-page')?.addEventListener('click', () => {
        if (this.currentPage < totalPages) {
          this.currentPage++;
          this.renderFilteredTodaySessions();
          document.getElementById('card-sessions-today')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    }
    this.applyViewModeUI();
  }

  setViewMode(mode) {
    this.viewMode = mode;
    try { localStorage.setItem('ascpt_sessions_view_mode', mode); } catch (_) {}
    this.applyViewModeUI();
  }

  applyViewModeUI() {
    this.viewMode = 'cards';
    const cardsContainer = document.getElementById('sessions-today-mobile-cards');
    const tableContainer = document.getElementById('sessions-today-table-container');
    const toggleGroup = document.getElementById('sessions-view-mode-toggle');

    if (tableContainer) {
      tableContainer.classList.add('d-none');
      tableContainer.style.display = 'none';
    }
    if (cardsContainer) {
      if (this.activeSessionsTab === 'home_visits') {
        cardsContainer.classList.add('d-none');
        cardsContainer.style.display = 'none';
      } else {
        cardsContainer.classList.remove('d-none');
        cardsContainer.style.display = 'grid';
      }
    }
    if (toggleGroup) {
      toggleGroup.classList.add('d-none');
      toggleGroup.style.display = 'none';
    }
  }

  async deleteSession(sessionId) {
    const s = await db.getSessionById(sessionId);
    const itemLabel = s?.entryType === 'examination' ? 'الكشف' : 'الجلسة';
    const confirmed = await this.app.showConfirm(`هل أنت متأكد من حذف ${itemLabel} من سجلات اليوم؟`, `تأكيد حذف ${itemLabel}`);
    if (confirmed) {
      const currentUser = auth.getCurrentUser();
      const delRes = await db.deleteSession(sessionId);
      const wasQueued = Boolean(delRes && delRes._queuedOffline);
      const auditAction = s?.entryType === 'examination' ? 'حذف كشف' : 'حذف جلسة';
      await withOfflineStallGuard(db.logAudit(auditAction, `حذف حركة ${itemLabel} برقم ${sessionId}`, currentUser), 800).catch(() => {});
      this.app.showToast(wasQueued ? 'تم الحذف محليا — سيُرسل تلقائيا عند عودة الإنترنت' : `تم حذف ${itemLabel}`);
      this.sessionsManager.renderAllInsuranceChips();
      this.sessionsManager.renderBodyPartsChips();
      try {
        await withOfflineStallGuard(this.loadTodaySessions(), 800);
      } catch (e) { if (!isStallError(e)) throw e; }
      try {
        await withOfflineStallGuard(this.app.financeManager.loadDailyReport(), 800);
      } catch (e) { if (!isStallError(e)) throw e; }
      if (this.app?.doctorDashboardManager && typeof this.app.doctorDashboardManager.handleLocalSessionChange === 'function') {
        this.app.doctorDashboardManager.handleLocalSessionChange('deleted', sessionId, s);
      }
      if (this.app?.patientsManager && typeof this.app.patientsManager.handleLocalSessionChange === 'function') {
        this.app.patientsManager.handleLocalSessionChange('deleted', sessionId, s);
      }
    }
  }
}
