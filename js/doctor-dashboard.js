import { escapeHTML, getLocalDateStr, cleanDoctorName, formatDoctorName, isDoctorMatch, toArabicDigits, toArabicDate, toISODate, formatCurrencyArabic, isDoctorExamining, getCleanSessionNotes } from './utils.js';
import { CLINIC_CONFIG } from './clinic-config.js';
// ========================================================
// ASCPT - Doctor Personal Clinical Dashboard
// Phase 3.1: Decoupled Realtime Operational & Analytics Lifecycles
// ========================================================

import { db } from './db.js';
import { auth } from './auth.js';

export class DoctorDashboardManager {
  constructor(app) {
    this.app = app;
    this.currentFilter = 'today'; // 'today' | 'month' | 'lifetime' | 'home-visits'
    this._isRendering = false;
    this._hasLoadedOnce = false;
    this._analyticsLoaded = false;
    this._analyticsMonth = null;
    this.unsubscribeTodaySessions = null;
    this._subscribedDate = null;
    this.unsubscribeSessionsSync = null;
    this._syncSubscribedMonth = null;
    this.unsubscribePatientsSync = null;
    this.unsubscribeProgramsSync = null;

    // Realtime Operational Layer State
    this.todayDocSessions = [];

    // Historical / Analytics Layer State (Decoupled)
    this.docSessions = [];
    this.docPatients = [];
    this.monthDocSessions = [];
    this.docHomeVisits = [];
    this._homeVisitsAnalyticsLoaded = false;
    this._doctorsList = [];
    this._allPatients = [];
  }

  init() {
    ['today', 'month', 'lifetime', 'home-visits'].forEach((t) => {
      document.getElementById(`btn-doc-filter-${t}`)?.addEventListener('click', () => {
        this.setFilter(t);
      });
    });
  }

  destroy() {
    if (typeof this.unsubscribeTodaySessions === 'function') {
      try { this.unsubscribeTodaySessions(); } catch (_) {}
      this.unsubscribeTodaySessions = null;
      this._subscribedDate = null;
    }
    if (typeof this.unsubscribeSessionsSync === 'function') {
      try { this.unsubscribeSessionsSync(); } catch (_) {}
      this.unsubscribeSessionsSync = null;
      this._syncSubscribedMonth = null;
    }
    if (typeof this.unsubscribePatientsSync === 'function') {
      try { this.unsubscribePatientsSync(); } catch (_) {}
      this.unsubscribePatientsSync = null;
    }
    if (typeof this.unsubscribeProgramsSync === 'function') {
      try { this.unsubscribeProgramsSync(); } catch (_) {}
      this.unsubscribeProgramsSync = null;
    }
  }

  setFilter(filterType) {
    this.currentFilter = filterType;

    // Update active button state
    ['today', 'month', 'lifetime', 'home-visits'].forEach((t) => {
      const btn = document.getElementById(`btn-doc-filter-${t}`);
      if (btn) btn.classList.toggle('active', t === filterType);
    });

    const titles = {
      today: 'جلسات مرضاك اليوم بالمركز',
      month: 'حالات وجلسات هذا الشهر بالمركز',
      lifetime: 'سجل جميع مرضاك بالمركز',
      'home-visits': 'بيان الزيارات المنزلية قيد التسوية مع المركز'
    };
    const titleEl = document.getElementById('doc-table-title');
    if (titleEl) titleEl.textContent = titles[filterType] || 'جلسات مرضاك';

    // If switching to an analytics filter and analytics are not loaded, load them
    if (filterType !== 'today' && (!this._analyticsLoaded || (filterType === 'home-visits' && !this._homeVisitsAnalyticsLoaded))) {
      this.loadAnalytics().then(() => {
        this.renderTable();
      }).catch((e) => console.warn('Doctor dashboard analytics load notice:', e));
      return;
    }

    this.renderTable();
  }

  renderSkeleton() {
    const mobileCards = document.getElementById('doctor-personal-mobile-cards');
    const myApptsGrid = document.getElementById('my-appointments-grid');

    if (mobileCards && (!this.docSessions || this.docSessions.length === 0)) {
      mobileCards.innerHTML = Array.from({ length: 3 }).map(() => `
        <div class="hero-styled-card skeleton-card sk-card-hero">
          <div class="sk-card-top-row">
            <div class="sk-card-info-wrap">
              <div class="skeleton-shimmer skeleton-avatar sk-avatar-36"></div>
              <div class="sk-card-lines-wrap">
                <div class="skeleton-shimmer skeleton-line sk-w-130px sk-h-16"></div>
                <div class="skeleton-shimmer skeleton-line sk-w-80px sk-h-12"></div>
              </div>
            </div>
            <div class="skeleton-shimmer skeleton-badge sk-w-65px"></div>
          </div>
          <div class="sk-card-bottom-row">
            <div class="skeleton-shimmer skeleton-line sk-w-100px sk-h-12"></div>
            <div class="skeleton-shimmer skeleton-line sk-w-45px sk-h-12"></div>
          </div>
        </div>
      `).join('');
    }

    if (myApptsGrid && myApptsGrid.children.length === 0) {
      myApptsGrid.innerHTML = `
        <div class="sk-slot-group">
          <div class="skeleton-shimmer sk-h-48"></div>
          <div class="skeleton-shimmer sk-h-48"></div>
        </div>
      `;
    }
  }

  _isDocMatch(s, docUid, docName) {
    return isDoctorMatch(s, docUid, docName);
  }

  // ================= 1. Realtime Operational Layer =================
  initRealtimeSubscription(todayStr) {
    if (!db.subscribeToTodaySessions) return;

    if (this._subscribedDate === todayStr && typeof this.unsubscribeTodaySessions === 'function') {
      return;
    }

    if (typeof this.unsubscribeTodaySessions === 'function') {
      try { this.unsubscribeTodaySessions(); } catch (_) {}
    }

    this._subscribedDate = todayStr;
    this.unsubscribeTodaySessions = db.subscribeToTodaySessions(todayStr, (updatedSessions) => {
      this.updateOperationalQueue(updatedSessions);
    });
  }

  updateOperationalQueue(updatedSessions) {
    const user = auth.getCurrentUser();
    if (!user || user.role !== 'doctor') return;

    const docUid = user.uid || user.id;
    const docName = user.name;
    const todayStr = getLocalDateStr();

    // Filter today's sessions strictly for this doctor
    const todayDocSessions = (updatedSessions || []).filter(s => (toISODate(s.date) || s.date) === todayStr && this._isDocMatch(s, docUid, docName));
    this.todayDocSessions = todayDocSessions;

    // Synchronize today's sessions into docSessions in-memory without refetching historical data
    if (Array.isArray(this.docSessions)) {
      const nonToday = this.docSessions.filter(s => (toISODate(s.date) || s.date) !== todayStr);
      this.docSessions = [...nonToday, ...todayDocSessions];
    }

    // Update Operational KPI Card 1: Today's Sessions
    this.renderTodayKPIs();

    // Synchronously recalculate and render Month Analytics UI (Cards 2, 3, 4, 5) with zero cloud reads!
    const currentMonth = this._analyticsMonth || todayStr.substring(0, 7);
    this.renderAnalyticsUI(currentMonth);

    // Only update cards if the doctor is currently viewing 'today' operational queue
    if (this.currentFilter === 'today') {
      this.renderTodayTable(todayDocSessions);
    }
  }

  renderTodayKPIs() {
    const todayStr = getLocalDateStr();
    let sourceSessions = this.todayDocSessions;
    if ((!sourceSessions || sourceSessions.length === 0) && Array.isArray(this.monthDocSessions) && this.monthDocSessions.length > 0) {
      sourceSessions = this.monthDocSessions.filter((s) => (toISODate(s.date) || s.date) === todayStr);
      if (sourceSessions.length > 0) {
        this.todayDocSessions = sourceSessions;
      }
    } else if ((!sourceSessions || sourceSessions.length === 0) && Array.isArray(this.docSessions) && this.docSessions.length > 0) {
      sourceSessions = this.docSessions.filter((s) => (toISODate(s.date) || s.date) === todayStr);
      if (sourceSessions.length > 0) {
        this.todayDocSessions = sourceSessions;
      }
    }

    const todaySessions = (sourceSessions || []).filter((s) => (toISODate(s.date) || s.date) === todayStr && !s.isHomeVisit && s.visitType !== 'home' && s.status !== 'cancelled');
    const todayCredited = todaySessions.reduce((acc, s) => {
      if (s.entryType === 'examination') return acc + 1;
      return acc + (s.bodyPartsCount || (Array.isArray(s.bodyParts) && s.bodyParts.length) || 1);
    }, 0);

    const todayNumEl = document.getElementById('stat-doc-today-num');
    const todaySubEl = document.getElementById('stat-doc-today-sub');
    if (todayNumEl) todayNumEl.textContent = toArabicDigits(todayCredited);
    if (todaySubEl) {
      todaySubEl.textContent = todaySessions.length > 0 ? `من ${toArabicDigits(todaySessions.length)} زيارة مريض` : 'لا توجد زيارات اليوم';
    }
    const todayCountEl = document.getElementById('stat-doc-today-count');
    if (todayCountEl) todayCountEl.textContent = `${toArabicDigits(todaySessions.length)} زيارة • ${toArabicDigits(todayCredited)} جلسة`;
  }

  renderTodayTable(sessionsList) {
    this._hasLoadedOnce = true;
    const mobileContainer = document.getElementById('doctor-personal-mobile-cards');
    if (!mobileContainer) return;

    const todayStr = getLocalDateStr();
    let sourceList = sessionsList || this.todayDocSessions;
    if ((!sourceList || sourceList.length === 0) && Array.isArray(this.monthDocSessions)) {
      sourceList = this.monthDocSessions.filter(s => (toISODate(s.date) || s.date) === todayStr);
    }
    const displayList = (sourceList || []).filter((s) => (toISODate(s.date) || s.date) === todayStr && !s.isHomeVisit && s.visitType !== 'home');

    if (displayList.length === 0) {
      mobileContainer.innerHTML = `
        <div class="empty-state-card empty-state-card-dashed">
          <i class="fa-solid fa-folder-open empty-state-card-dashed-icon"></i>
          لا توجد جلسات مسجلة لك في هذا النطاق.
        </div>
      `;
      return;
    }

    mobileContainer.innerHTML = displayList.map(s => {
      const isExam = (s.entryType === 'examination');
      const safePatientId = escapeHTML(s.patientId || '');
      const safeName = escapeHTML(s.patientName || 'مريض');
      const timeDisplay = s.recordedAt || '';

      const patientObj = (this.app.patientsManager?.patients || []).find(pt => pt.id === s.patientId) ||
                         (this.app.patientsManager?.patients || []).find(pt => pt.name === s.patientName);

      // This card represents a specific session, so session-level body parts are authoritative.
      // Patient-level body parts are only a fallback for legacy/incomplete session records.
      let bodyPartsList = [];
      if (Array.isArray(s.bodyParts) && s.bodyParts.length > 0) {
        bodyPartsList = s.bodyParts;
      } else if (s.bodyParts && typeof s.bodyParts === 'string') {
        bodyPartsList = [s.bodyParts];
      }
      if (bodyPartsList.length === 0 && patientObj) {
        bodyPartsList = this.app.patientsManager?.getPatientBodyParts(patientObj) || [];
      }
      if (bodyPartsList.length === 0 && patientObj?.affectedArea) {
        bodyPartsList = [patientObj.affectedArea];
      }
      if (bodyPartsList.length === 0 && patientObj?.clinicalSheet?.affectedArea) {
        bodyPartsList = [patientObj.clinicalSheet.affectedArea];
      }

      const displayParts = isExam ? 'فحص سريري / كشف' : (bodyPartsList.length > 0 ? bodyPartsList.join(' • ') : 'علاج طبيعي عام');
      const unitCount = s.bodyPartsCount || 1;
      const unitWord = unitCount === 1 ? 'جلسة' : unitCount === 2 ? 'جلستان' : 'جلسات';

      const isFemale = patientObj?.gender === 'female' || patientObj?.gender === 'أنثى';
      const genderIcon = isFemale ? 'fa-solid fa-venus' : (patientObj?.gender ? 'fa-solid fa-mars' : 'fa-solid fa-user');
      const genderClass = isFemale ? 'female' : 'male';
      const diagnosisIcon = isExam ? 'fa-solid fa-stethoscope' : 'fa-solid fa-bone';

      const amountBadge = isExam
        ? `<span class="doc-count-badge doc-badge-exam"><i class="fa-solid fa-stethoscope"></i> كشف</span>`
        : `<span class="doc-count-badge doc-badge-session">${toArabicDigits(unitCount)} ${unitWord}</span>`;

      return `
        <div class="hero-styled-card hero-patient-card doc-patient-card" data-session-id="${escapeHTML(s.id || '')}">
          <div class="pc-row-name-company">
            <div class="pc-name-avatar-wrap">
              <span class="pc-avatar-icon ${genderClass}">
                <i class="${genderIcon}"></i>
              </span>
              <span class="pc-name-title" onclick="patientsManager.openPatientSheet('${safePatientId}', '${safeName}')" title="اضغط لفتح الشيت الطبي">${safeName}</span>
            </div>
            <div class="pc-billing-wrap">
              ${amountBadge}
            </div>
          </div>

          <div class="pc-condition-strip">
            <i class="${diagnosisIcon}"></i>
            <span class="pc-condition-text">${escapeHTML(displayParts)}</span>
          </div>

          <div class="doc-card-footer">
            <span class="doc-time-tag">
              <i class="fa-regular fa-calendar-check"></i> <bdi dir="rtl">${escapeHTML(toArabicDate(s.date || '-'))}</bdi>${timeDisplay ? ` • ${escapeHTML(toArabicDigits(timeDisplay))}` : ''}
            </span>
            <button type="button" class="btn-doc-sheet" onclick="patientsManager.openPatientSheet('${safePatientId}', '${safeName}')" title="فتح الشيت الطبي" aria-label="فتح الشيت الطبي">
              <i class="fa-solid fa-file-lines"></i> <span>الشيت</span>
            </button>
          </div>
        </div>
      `;
    }).join('');
  }

  // ================= 1.أ. Realtime Version-Doc Sync Subscription =================
  initPatientsSyncSubscription() {
    if (!db.subscribeToPatients || typeof this.unsubscribePatientsSync === 'function') return;
    this.unsubscribePatientsSync = db.subscribeToPatients((patientsList) => {
      this.handlePatientsSyncChange(patientsList);
    });
  }

  handlePatientsSyncChange(patientsList) {
    const user = auth.getCurrentUser();
    if (!user || user.role !== 'doctor') return;
    const docUid = user.uid || user.id;
    const docName = user.name;
    const todayStr = getLocalDateStr();
    const currentMonth = this._analyticsMonth || todayStr.substring(0, 7);

    this._allPatients = Array.isArray(patientsList) ? patientsList : (this._allPatients || []);
    this.docPatients = (this._allPatients || []).filter(p => isDoctorMatch(p, docUid, docName));
    this.renderAnalyticsUI(currentMonth);
  }

  initProgramsSyncSubscription() {
    if (!db.subscribeToClinicalPrograms || typeof this.unsubscribeProgramsSync === 'function') return;
    this.unsubscribeProgramsSync = db.subscribeToClinicalPrograms(() => {
      const todayStr = getLocalDateStr();
      const currentMonth = this._analyticsMonth || todayStr.substring(0, 7);
      this.renderAnalyticsUI(currentMonth);
      if (this.currentFilter === 'month' || this.currentFilter === 'lifetime') {
        this.renderTable();
      }
    });
  }

  initSessionsSyncSubscription(docUid, docName, currentMonth) {
    if (!db.subscribeToDoctorSessionsSync) return;
    if (this._syncSubscribedMonth === currentMonth && typeof this.unsubscribeSessionsSync === 'function') {
      return;
    }
    if (typeof this.unsubscribeSessionsSync === 'function') {
      try { this.unsubscribeSessionsSync(); } catch (_) {}
    }
    this._syncSubscribedMonth = currentMonth;
    this.unsubscribeSessionsSync = db.subscribeToDoctorSessionsSync(docUid, docName, currentMonth, (change) => {
      this.handleSessionsSyncChange(change);
    });
  }

  handleSessionsSyncChange(change) {
    const user = auth.getCurrentUser();
    if (!user || user.role !== 'doctor') return;
    const docUid = user.uid || user.id;
    const docName = user.name;
    const todayStr = getLocalDateStr();
    const currentMonth = this._analyticsMonth || todayStr.substring(0, 7);

    if (!change || !change.action) return;

    // Ignore changes for unrelated months if month is explicitly specified
    if (change.month && change.month !== currentMonth && change.action !== 'deleted') {
      return;
    }

    // 1. Session Deletion Event (Immediate 0-read in-memory removal)
    if (change.action === 'deleted' && change.sessionId) {
      const removedId = change.sessionId;
      let changed = false;

      if (Array.isArray(this.docSessions) && this.docSessions.some(s => s.id === removedId)) {
        this.docSessions = this.docSessions.filter(s => s.id !== removedId);
        changed = true;
      }
      if (Array.isArray(this.monthDocSessions) && this.monthDocSessions.some(s => s.id === removedId)) {
        this.monthDocSessions = this.monthDocSessions.filter(s => s.id !== removedId);
        changed = true;
      }
      if (Array.isArray(this.todayDocSessions) && this.todayDocSessions.some(s => s.id === removedId)) {
        this.todayDocSessions = this.todayDocSessions.filter(s => s.id !== removedId);
        changed = true;
      }

      if (changed) {
        const cacheKey = `doc_${docUid || docName}_${currentMonth}`;
        if (typeof db.updateCachedDoctorSessions === 'function') {
          db.updateCachedDoctorSessions(cacheKey, this.monthDocSessions || []);
        }
        this.renderTodayKPIs();
        this.renderAnalyticsUI(currentMonth);
        if (this.currentFilter === 'today') {
          this.renderTodayTable(this.todayDocSessions);
        } else {
          this.renderTable();
        }
      } else {
        this._analyticsLoaded = false;
        if (typeof db.invalidateDoctorSessionsCache === 'function') {
          db.invalidateDoctorSessionsCache(docUid, docName, currentMonth);
        }
        this.renderTodayKPIs();
        this.renderAnalyticsUI(currentMonth);
      }
      return;
    }

    // 2. Session Created / Updated Event (Targeted 1-read delta fetch)
    if ((change.action === 'created' || change.action === 'updated') && change.sessionId) {
      const providedSession = change.session && change.session.id
        ? change.session
        : null;
      const isTargetDoctor = !change.doctorUid || change.doctorUid === docUid || (change.doctorName && isDoctorMatch(change.doctorName, null, docName));

      if (isTargetDoctor || (Array.isArray(this.docSessions) && this.docSessions.some(s => s.id === change.sessionId))) {
        Promise.resolve(providedSession || db.getSessionById(change.sessionId)).then(sDoc => {
          if (!sDoc) {
            if (Array.isArray(this.docSessions) && this.docSessions.some(s => s.id === change.sessionId)) {
              this.docSessions = this.docSessions.filter(s => s.id !== change.sessionId);
              this.todayDocSessions = (this.todayDocSessions || []).filter(s => s.id !== change.sessionId);
              this.renderTodayKPIs();
              this.renderAnalyticsUI(currentMonth);
              this.renderTable();
            }
            return;
          }

          const isMine = this._isDocMatch(sDoc, docUid, docName);
          const sDate = toISODate(sDoc.date) || sDoc.date || '';
          const inCurrentMonth = sDate && sDate.startsWith(currentMonth);
          const isToday = sDate === todayStr;
          let updated = false;

          if (isMine && inCurrentMonth) {
            if (!Array.isArray(this.docSessions)) this.docSessions = [];
            const idx = this.docSessions.findIndex(s => s.id === sDoc.id);
            if (idx !== -1) {
              this.docSessions[idx] = sDoc;
            } else {
              this.docSessions.push(sDoc);
            }

            if (!Array.isArray(this.monthDocSessions)) this.monthDocSessions = [];
            const mIdx = this.monthDocSessions.findIndex(s => s.id === sDoc.id);
            if (mIdx !== -1) {
              this.monthDocSessions[mIdx] = sDoc;
            } else {
              this.monthDocSessions.push(sDoc);
            }

            if (isToday) {
              if (!Array.isArray(this.todayDocSessions)) this.todayDocSessions = [];
              const tIdx = this.todayDocSessions.findIndex(s => s.id === sDoc.id);
              if (tIdx !== -1) {
                this.todayDocSessions[tIdx] = sDoc;
              } else {
                this.todayDocSessions.push(sDoc);
              }
            } else if (Array.isArray(this.todayDocSessions)) {
              this.todayDocSessions = this.todayDocSessions.filter(s => s.id !== sDoc.id);
            }
            updated = true;
          } else {
            // Reassigned to another doctor or changed date outside month
            if (Array.isArray(this.docSessions) && this.docSessions.some(s => s.id === sDoc.id)) {
              this.docSessions = this.docSessions.filter(s => s.id !== sDoc.id);
              updated = true;
            }
            if (Array.isArray(this.monthDocSessions) && this.monthDocSessions.some(s => s.id === sDoc.id)) {
              this.monthDocSessions = this.monthDocSessions.filter(s => s.id !== sDoc.id);
              updated = true;
            }
            if (Array.isArray(this.todayDocSessions) && this.todayDocSessions.some(s => s.id === sDoc.id)) {
              this.todayDocSessions = this.todayDocSessions.filter(s => s.id !== sDoc.id);
              updated = true;
            }
          }

          if (updated) {
            const cacheKey = `doc_${docUid || docName}_${currentMonth}`;
            if (typeof db.updateCachedDoctorSessions === 'function') {
              db.updateCachedDoctorSessions(cacheKey, this.monthDocSessions || []);
            }
            this.renderTodayKPIs();
            this.renderAnalyticsUI(currentMonth);
            if (this.currentFilter === 'today') {
              this.renderTodayTable(this.todayDocSessions);
            } else {
              this.renderTable();
            }
          }
        }).catch(err => {
          console.warn('handleSessionsSyncChange fetch notice:', err);
        });
      }
      return;
    }

    // 3. Home-visit-only batch: refresh only the home-visit dataset for affected doctors.
    // This avoids reloading the entire doctor dashboard when a home visit is added.
    if (change.action === 'batch_saved' && change.isHomeVisit && change.homeVisitOnly) {
      const affectedByUid = Array.isArray(change.doctorUids) && change.doctorUids.length > 0
        ? change.doctorUids.includes(docUid)
        : false;
      const affectedByName = Array.isArray(change.doctorNames) && change.doctorNames.length > 0
        ? change.doctorNames.some(name => isDoctorMatch({ doctor: name }, null, docName))
        : false;

      if (affectedByUid || affectedByName) {
        db.getHomeVisits(true).then(allHV => {
          const freshHomeVisits = (allHV || []).filter(s => this._isDocMatch(s, docUid, docName) && !(s.isPreSettled === true || s.isPreSettled === 'true' || s.isPreSettled === 1));
          this.docHomeVisits = freshHomeVisits;
          this._homeVisitsAnalyticsLoaded = true;

          const nonHomeSessions = (this.docSessions || []).filter(
            s => !(s.isHomeVisit || s.visitType === 'home')
          );
          this.docSessions = [...nonHomeSessions, ...freshHomeVisits];

          if (this.currentFilter === 'home-visits') {
            this.renderTable();
          }
        }).catch(err => {
          console.warn('Doctor home visits sync refresh notice:', err);
        });
      }
      return;
    }

    // 3. Batch change (batch_deleted, batch_settled, retroactive_refresh) or unknown action -> reload analytics, home visits, and today sessions
    this._analyticsLoaded = false;
    this._homeVisitsAnalyticsLoaded = false;
    if (change.isHomeVisit || change.action === 'batch_deleted' || change.action === 'batch_settled' || change.action === 'retroactive_refresh') {
      db.getHomeVisits(true).then(allHV => {
        const freshHomeVisits = (allHV || []).filter(s => this._isDocMatch(s, docUid, docName) && !(s.isPreSettled === true || s.isPreSettled === 'true' || s.isPreSettled === 1));
        this.docHomeVisits = freshHomeVisits;
        this._homeVisitsAnalyticsLoaded = true;
        const nonHomeSessions = (this.docSessions || []).filter(s => !(s.isHomeVisit || s.visitType === 'home'));
        this.docSessions = [...nonHomeSessions, ...freshHomeVisits];
        this.renderAnalyticsUI(currentMonth);
        if (this.currentFilter === 'home-visits') {
          this.renderTable();
        }
      }).catch(() => {});
    }
    db.getSessions(todayStr, true).then(freshToday => {
      this.updateOperationalQueue(freshToday);
    }).catch(() => {});
    this.loadAnalytics(currentMonth, true).catch(() => {});
  }

  handleLocalSessionChange(action, sessionId, sessionData = null) {
    const todayStr = getLocalDateStr();
    const currentMonth = this._analyticsMonth || todayStr.substring(0, 7);
    const user = auth.getCurrentUser();
    if (!user) return;

    if (user.role !== 'doctor') {
      // Invalidate in-memory caches so when user switches to doctor view it loads fresh
      this._analyticsLoaded = false;
      this._hasLoadedOnce = false;
      this.todayDocSessions = [];
      this.docSessions = [];
      this.monthDocSessions = [];
      return;
    }

    if (action === 'deleted') {
      this.handleSessionsSyncChange({ action: 'deleted', sessionId, month: currentMonth });
    } else if (action === 'created' || action === 'updated') {
      const localSession = sessionData ? { ...sessionData, id: sessionData.id || sessionId } : null;
      this.handleSessionsSyncChange({ action, sessionId, month: currentMonth, session: localSession });
    } else {
      this._analyticsLoaded = false;
      this.render(true).catch(() => {});
    }
  }

  // ================= 2. Historical & Analytics Layer (Decoupled) =================
  async loadAnalytics(targetMonth = null, forceRefresh = false) {
    const user = auth.getCurrentUser();
    if (!user || user.role !== 'doctor') return;

    const todayStr = getLocalDateStr();
    const month = targetMonth || todayStr.substring(0, 7);

    // Reuse loaded analytics if already present for this month and not force-refreshed.
    // Home visits have their own dataset and must be loaded at least once when that filter is opened.
    const homeVisitsNeedLoad = this.currentFilter === 'home-visits' && !this._homeVisitsAnalyticsLoaded;
    if (!forceRefresh && !homeVisitsNeedLoad && this._analyticsLoaded && this._analyticsMonth === month && Array.isArray(this.docSessions) && this.docSessions.length > 0) {
      this.renderAnalyticsUI(month);
      return;
    }

    const docUid = user.uid || user.id;
    const docName = user.name;

    // Phase 3: Role-Scoped query - fetch target doctor's month sessions directly (avoids reading all clinic sessions)
    const [docList, doctorMonthSessions, allPatients] = await Promise.all([
      db.getDoctorsList(),
      (typeof db.getSessionsForDoctor === 'function')
        ? db.getSessionsForDoctor(docUid, docName, month, forceRefresh)
        : db.getSessions(month, forceRefresh),
      db.getPatients()
    ]);

    this._doctorsList = docList;
    this._allPatients = allPatients;

    let docHomeVisits = [];
    if (this.currentFilter === 'home-visits') {
      try {
        const allHV = (typeof db.getHomeVisits === 'function') ? await db.getHomeVisits(forceRefresh) : [];
        docHomeVisits = (allHV || []).filter(s => this._isDocMatch(s, docUid, docName) && !(s.isPreSettled === true || s.isPreSettled === 'true' || s.isPreSettled === 1));
        this._homeVisitsAnalyticsLoaded = true;
      } catch (_) {}
    }

    const monthDocSessions = (doctorMonthSessions || []).filter(s => this._isDocMatch(s, docUid, docName));
    this.monthDocSessions = monthDocSessions;
    this.docHomeVisits = docHomeVisits;

    const mergedSessions = [...monthDocSessions];
    const existingIds = new Set(monthDocSessions.map(s => s.id));
    docHomeVisits.forEach(s => {
      if (!existingIds.has(s.id)) {
        mergedSessions.push(s);
        existingIds.add(s.id);
      }
    });

    if (Array.isArray(this.todayDocSessions)) {
      this.todayDocSessions.forEach(s => {
        const sD = toISODate(s.date) || s.date || '';
        if (!existingIds.has(s.id) && sD && sD.startsWith(month)) {
          mergedSessions.push(s);
          existingIds.add(s.id);
        }
      });
    }

    this.docSessions = mergedSessions;

    // Reconcile today operational sessions from month sessions:
    const todayFromMonth = monthDocSessions.filter(s => (toISODate(s.date) || s.date) === todayStr && !s.isHomeVisit && s.visitType !== 'home');
    if ((!this.todayDocSessions || this.todayDocSessions.length === 0) && todayFromMonth.length > 0) {
      this.todayDocSessions = todayFromMonth;
    } else if (Array.isArray(this.todayDocSessions)) {
      const todayIds = new Set(this.todayDocSessions.map(s => s.id));
      todayFromMonth.forEach(s => {
        if (!todayIds.has(s.id)) {
          this.todayDocSessions.push(s);
          todayIds.add(s.id);
        }
      });
    }

    this.docPatients = (allPatients || []).filter(p => isDoctorMatch(p, docUid, docName));

    // Retroactive & Real-Time Guard: If clinical programs have not been verified from cloud yet
    // or any session/patient references a custom program ID not yet in local cache, fetch latest programs before rendering earnings!
    if (typeof db.fetchClinicalProgramsFromCloud === 'function') {
      const hasUnresolvedProgram = mergedSessions.some(s => {
        const pid = s.programId || s.programType || s.sessionPricingType;
        return pid && pid !== 'regular' && pid !== 'special' && !db.getClinicalProgramById(pid);
      }) || this.docPatients.some(p => {
        const pid = p.programId || p.programType || p.clinicalSheet?.programId || p.clinicalSheet?.programType;
        return pid && pid !== 'regular' && pid !== 'special' && !db.getClinicalProgramById(pid);
      });
      if (forceRefresh || !db._programsCloudVerified || hasUnresolvedProgram) {
        try {
          await db.fetchClinicalProgramsFromCloud();
        } catch (_) {}
      }
    }

    this._analyticsLoaded = true;
    this._analyticsMonth = month;

    this.renderAnalyticsUI(month);
  }

  renderAnalyticsUI(currentMonth) {
    const user = auth.getCurrentUser();
    if (!user) return;
    const docUid = user.uid || user.id;
    const docList = this._doctorsList || [];
    const allPatients = this._allPatients || [];
    const patientLookup = new Map();
    allPatients.forEach(p => {
      if (p?.id) patientLookup.set(p.id, p);
      if (p?.name) patientLookup.set(p.name.trim(), p);
    });

    // 1. Synchronously update Today's KPI Card 1
    this.renderTodayKPIs();

    // 2. This month's sessions (excluding home visits and cancelled sessions)
    const monthSessions = (this.docSessions || []).filter((s) => (toISODate(s.date) || s.date || '').startsWith(currentMonth) && !s.isHomeVisit && s.visitType !== 'home' && s.status !== 'cancelled');
    const monthCredited = monthSessions.reduce((acc, s) => {
      if (s.entryType === 'examination') return acc + 1;
      return acc + (s.bodyPartsCount || (Array.isArray(s.bodyParts) && s.bodyParts.length) || 1);
    }, 0);

    const monthNumEl = document.getElementById('stat-doc-month-num');
    const monthSubEl = document.getElementById('stat-doc-month-sub');
    if (monthNumEl) monthNumEl.textContent = toArabicDigits(monthCredited);
    if (monthSubEl) {
      monthSubEl.textContent = monthSessions.length > 0 ? `من ${toArabicDigits(monthSessions.length)} زيارة مريض` : 'لا توجد جلسات هذا الشهر';
    }
    const monthCountEl = document.getElementById('stat-doc-month-count');
    if (monthCountEl) monthCountEl.textContent = `${toArabicDigits(monthSessions.length)} زيارة • ${toArabicDigits(monthCredited)} جلسة`;

    // 3. Lifetime patients treated by this doctor
    const treatedPatientIds = new Set((this.docSessions || []).map(s => s.patientId));
    (this.docPatients || []).forEach(p => treatedPatientIds.add(p.id));

    const patientsNumEl = document.getElementById('stat-doc-patients-num');
    const patientsSubEl = document.getElementById('stat-doc-patients-sub');
    if (patientsNumEl) patientsNumEl.textContent = toArabicDigits(treatedPatientIds.size);
    if (patientsSubEl) patientsSubEl.textContent = 'ملفات مسجلة باسمك';

    const lifetimeCountEl = document.getElementById('stat-doc-lifetime-count');
    if (lifetimeCountEl) lifetimeCountEl.textContent = `${toArabicDigits(treatedPatientIds.size)} مريض`;

    // 4. Active Patients under care for this doctor (Replaced Cash vs Insurance with Active Caseload in v2.2.3)
    const activePatients = (this.docPatients || []).filter(p => {
      if (p.status === 'discharged' || p.status === 'completed' || p.status === 'inactive') return false;
      return true;
    });

    let activeGeneralCount = 0;
    let activeSpecializedCount = 0;

    activePatients.forEach(p => {
      const progId = p.programType || p.clinicalSheet?.programType || p.programId || p.clinicalSheet?.programId || '';
      const program = db.getClinicalProgramById(progId);
      if (program && program.id !== 'regular') {
        activeSpecializedCount++;
      } else {
        activeGeneralCount++;
      }
    });

    const activeNumEl = document.getElementById('stat-doc-active-num');
    const activeBreakdownEl = document.getElementById('stat-doc-active-breakdown');
    if (activeNumEl) {
      activeNumEl.textContent = toArabicDigits(activePatients.length);
    }
    if (activeBreakdownEl) {
      if (activePatients.length > 0) {
        activeBreakdownEl.innerHTML = `${toArabicDigits(activeGeneralCount)} عام • ${toArabicDigits(activeSpecializedCount)} تخصصي`;
      } else {
        activeBreakdownEl.textContent = 'لا توجد حالات نشطة حالياً';
      }
    }

    // Backward compatibility for legacy cash/ins values
    let cashCount = 0;
    let insCount = 0;
    monthSessions.forEach(s => {
      if (s.payType === 'cash') cashCount++;
      else insCount++;
    });
    const cashValEl = document.getElementById('stat-doc-cash-val');
    const insValEl = document.getElementById('stat-doc-ins-val');
    if (cashValEl) cashValEl.textContent = toArabicDigits(cashCount);
    if (insValEl) insValEl.textContent = toArabicDigits(insCount);
    const ratioEl = document.getElementById('stat-doc-types-ratio');
    if (ratioEl) ratioEl.textContent = `${toArabicDigits(cashCount)} نقدي • ${toArabicDigits(insCount)} تأمين`;

    // 5. Monthly Earnings Calculation (KPI Card 5 - Cumulative for this month)
    const docInfo = (Array.isArray(docList) ? docList : []).find(d => d.uid === docUid || (d.name && user.name && d.name.trim() === user.name.trim())) || user;
    const isExaminingDoc = isDoctorExamining(user.name, docInfo);
    const programStats = new Map();

    monthSessions.forEach((s) => {
      if (s.isHomeVisit || s.visitType === 'home') return;
      if (s.isPreSettled || (s.date && s.date < '2026-09-01')) return;

      if (s.entryType === 'examination') {
        if (isExaminingDoc) {
          const examRate = (docInfo && typeof docInfo.examinationRate === 'number')
            ? docInfo.examinationRate
            : (docInfo?.rates && typeof docInfo.rates.examinationRate === 'number' ? docInfo.rates.examinationRate : 0);
          const current = programStats.get('examination') || { count: 0, dues: 0 };
          current.count += 1;
          current.dues += examRate;
          programStats.set('examination', current);
        }
        return;
      }

      const p = patientLookup.get(s.patientId) || patientLookup.get((s.patientName || '').trim());
      const programId = db.resolveSessionProgram(s, p);
      const count = s.bodyPartsCount || (Array.isArray(s.bodyParts) && s.bodyParts.length) || 1;
      const dues = db.calculateDoctorSessionDues(docInfo, s, p);

      const current = programStats.get(programId) || { count: 0, dues: 0 };
      current.count += count;
      current.dues += dues;
      programStats.set(programId, current);
    });

    const totalMonthEarnings = Array.from(programStats.values()).reduce((sum, item) => sum + item.dues, 0);
    const totalMonthSessions = Array.from(programStats.values()).reduce((sum, item) => sum + item.count, 0);

    const earningsTotalEl = document.getElementById('stat-doc-earnings-total');
    const monthTotalSessionsEl = document.getElementById('stat-doc-month-total-sessions');
    const programsContainer = document.getElementById('stat-doc-programs-container');
    const formulaHintEl = document.getElementById('stat-doc-earnings-formula-hint');

    if (earningsTotalEl) {
      earningsTotalEl.textContent = formatCurrencyArabic(totalMonthEarnings);
    }

    if (monthTotalSessionsEl) {
      monthTotalSessionsEl.innerHTML = `<i class="fa-solid fa-clipboard-check text-primary"></i> <span>إجمالي: <strong>${toArabicDigits(totalMonthSessions)}</strong> جلسة منجزة هذا الشهر</span>`;
    }

    if (programsContainer) {
      const activePrograms = Array.from(programStats.entries()).map(([programId, stats]) => {
        if (programId === 'examination') {
          return `
            <div class="doc-prog-chip chip-other">
              <span class="doc-prog-icon"><i class="fa-solid fa-stethoscope"></i></span>
              <span class="doc-prog-name">كشف سريري:</span>
              <strong class="doc-prog-count">${toArabicDigits(stats.count)} كشف</strong>
              ${stats.dues > 0 ? `<span class="doc-prog-dues">(${formatCurrencyArabic(stats.dues)})</span>` : ''}
            </div>
          `;
        }
        const program = db.getClinicalProgramById(programId);
        const fallbackLabel = (typeof programId === 'string' && programId.startsWith('prog_')) ? 'برنامج علاجي مخصص' : programId;
        const label = program?.name || program?.shortName || fallbackLabel;
        const icon = program?.icon || 'fa-solid fa-notes-medical';
        return `
          <div class="doc-prog-chip chip-other">
            <span class="doc-prog-icon"><i class="${escapeHTML(icon)}"></i></span>
            <span class="doc-prog-name">${escapeHTML(label)}:</span>
            <strong class="doc-prog-count">${toArabicDigits(stats.count)} جلسة</strong>
            ${stats.dues > 0 ? `<span class="doc-prog-dues">(${formatCurrencyArabic(stats.dues)})</span>` : ''}
          </div>
        `;
      });

      programsContainer.innerHTML = activePrograms.length > 0
        ? activePrograms.join('')
        : `
          <div class="doc-prog-chip chip-empty">
            <i class="fa-solid fa-folder-open" style="margin-left: 5px;"></i> لا توجد جلسات مسجلة لهذا الشهر حتى الآن
          </div>
        `;
    }

    if (formulaHintEl) {
      const activeRates = Array.from(programStats.keys()).map((programId) => {
        if (programId === 'examination') {
          const examRate = (docInfo && typeof docInfo.examinationRate === 'number')
            ? docInfo.examinationRate
            : (docInfo?.rates && typeof docInfo.rates.examinationRate === 'number' ? docInfo.rates.examinationRate : 0);
          return examRate > 0 ? `كشف سريري: ${formatCurrencyArabic(examRate)}` : '';
        }
        const program = db.getClinicalProgramById(programId);
        const rate = db.resolveDoctorRate(docInfo, programId);
        if (!program || rate <= 0) return '';
        return `${escapeHTML(program.shortName || program.name || programId)}: ${formatCurrencyArabic(rate)}`;
      }).filter(Boolean);

      formulaHintEl.innerHTML = activeRates.length > 0
        ? `<i class="fa-solid fa-tag text-primary"></i> تسعيرة البرامج الحالية: ${activeRates.join(' • ')}`
        : `<span class="text-muted"><i class="fa-solid fa-circle-info"></i> لم يتم تحديد أسعار الجلسات بعد من قِبل إدارة المركز</span>`;
    }

    // Update Home Visits Counter Badge
    const activeHomeVisits = (this.docSessions || []).filter((s) => (s.isHomeVisit || s.visitType === 'home') && !(s.isPreSettled === true || s.isPreSettled === 'true' || s.isPreSettled === 1));
    const hvBadge = document.getElementById('badge-doc-home-visits');
    if (hvBadge) {
      if (activeHomeVisits.length > 0) {
        hvBadge.style.display = 'inline-block';
        hvBadge.textContent = toArabicDigits(activeHomeVisits.length);
      } else {
        hvBadge.style.display = 'none';
      }
    }
  }

  // ================= 3. Main View Render Orchestration =================
  async render(forceRefresh = false) {
    if (this._isRendering) {
      if (forceRefresh) {
        this._pendingRender = true;
        this._pendingForceRefresh = true;
      }
      return;
    }
    this._isRendering = true;
    try {
      const user = auth.getCurrentUser();
      if (!user || user.role !== 'doctor') return;

      if (!this._hasLoadedOnce && (!this.docSessions || this.docSessions.length === 0)) {
        this.renderSkeleton();
      }

      const docName = user.name;
      const subEl = document.getElementById('doctor-dashboard-sub');
      if (subEl) {
        subEl.innerHTML = `مرحباً بك يا <strong>${escapeHTML(formatDoctorName(docName))}</strong> • متابعة حالاتك الطبية وجلساتك السريرية`;
      }

      const todayStr = getLocalDateStr();
      const currentMonth = todayStr.substring(0, 7);
      const docUid = user.uid || user.id;

      // 1. Initialize Realtime Operational Layer & Centralized Sync Bus Subscriptions
      this.initRealtimeSubscription(todayStr);
      this.initSessionsSyncSubscription(docUid, docName, currentMonth);
      this.initPatientsSyncSubscription();
      this.initProgramsSyncSubscription();

      if (this.app?.appointmentsManager) {
        this.app.appointmentsManager.renderForDoctor(docUid).catch((e) => console.warn('appointments schedule notice:', e));
      }

      if (forceRefresh) {
        this._analyticsLoaded = false;
        if (typeof db.invalidateDoctorSessionsCache === 'function') {
          db.invalidateDoctorSessionsCache(docUid, docName, currentMonth);
        }
      }

      // Always synchronize operational queue from latest memory cache if present
      const todayCached = db._sessionsByDateCache?.get(todayStr);
      if (todayCached && Array.isArray(todayCached.data)) {
        this.updateOperationalQueue(todayCached.data);
      }

      // 2. Load Historical / Monthly Analytics Layer (Decoupled)
      try {
        await this.loadAnalytics(currentMonth, forceRefresh);
      } catch (err) {
        console.warn('Doctor dashboard loadAnalytics notice:', err);
      }

      // 3. Render Table
      this.renderTable();
    } finally {
      this._isRendering = false;
      this._hasLoadedOnce = true;
      if (this._pendingRender) {
        const nextForce = Boolean(this._pendingForceRefresh);
        this._pendingRender = false;
        this._pendingForceRefresh = false;
        this.render(nextForce).catch(() => {});
      }
    }
  }

  renderTable() {
    if (!this.app.patientsManager?.patients || this.app.patientsManager.patients.length === 0) {
      this.app.patientsManager?.loadPatients().catch(() => {});
    }
    this._hasLoadedOnce = true;
    let mobileContainer = document.getElementById('doctor-personal-mobile-cards');
    if (!mobileContainer) return;

    if (this.currentFilter === 'today') {
      this.renderTodayTable(this.todayDocSessions);
      return;
    }

    const todayStr = getLocalDateStr();
    const currentMonth = todayStr.substring(0, 7);

    let displayList = [];

    if (this.currentFilter === 'home-visits') {
      // Show only unsettled home-visit sessions for the doctor.
      // docHomeVisits is the dedicated source for this filter; do not re-filter it
      // by home-visit flags or fall back to the month-scoped docSessions dataset.
      const hvSource = Array.isArray(this.docHomeVisits) ? this.docHomeVisits : (this.docSessions || []);
      const hvSessions = hvSource.filter(
        s => !(s.isPreSettled === true || s.isPreSettled === 'true' || s.isPreSettled === 1)
      );

      if (hvSessions.length === 0) {
        const mobCont = document.getElementById('doctor-personal-mobile-cards');
        if (mobCont) {
          mobCont.innerHTML = `
            <div class="empty-state-card empty-state-card-dashed">
              <i class="fa-solid fa-house-chimney-medical empty-state-card-dashed-icon"></i>
              لا توجد زيارات منزلية قيد التسوية لك حالياً.
            </div>
          `;
        }
        return;
      }

      // Match the Sessions > Home Visits grouping:
      // one card per letter/batch/cycle, normally 12 sessions per card.
      const groups = [];
      const byPatient = new Map();
      hvSessions.forEach((s) => {
        const key = s.patientId ? `id_${s.patientId}` : `name_${s.patientName}`;
        if (!byPatient.has(key)) byPatient.set(key, []);
        byPatient.get(key).push(s);
      });

      const addGroup = (sList, subKey, cycleNum = null) => {
        if (!sList?.length) return;
        const first = sList[0];
        groups.push({
          patientId: first.patientId,
          patientName: first.patientName,
          insuranceName: first.insuranceName || (first.payType === 'cash' ? 'نقدي' : 'تأمين'),
          contractType: first.contractType || 'direct',
          letterRef: first.letterRef || '',
          cycleNumber: cycleNum || first.cycleNumber || 1,
          sessions: sList
        });
      };

      const chunkGroups = (sList, baseKey, cycleNum = null) => {
        const approvedTotalRaw = parseInt(sList[0]?.approvedSessionsTotal, 10);
        const approvedTotal = (approvedTotalRaw > 0 && approvedTotalRaw <= 30) ? approvedTotalRaw : 12;
        for (let i = 0; i < sList.length; i += approvedTotal) {
          addGroup(sList.slice(i, i + approvedTotal), `${baseKey}_p${Math.floor(i / approvedTotal) + 1}`, cycleNum || Math.floor(i / approvedTotal) + 1);
        }
      };

      byPatient.forEach((patientSessions) => {
        patientSessions.sort((a, b) => {
          const dateA = toISODate(a.date) || a.date || '';
          const dateB = toISODate(b.date) || b.date || '';
          if (dateA !== dateB) return dateA.localeCompare(dateB);
          return (a.createdAt || a.recordedAt || a.id || '').localeCompare(b.createdAt || b.recordedAt || b.id || '');
        });

        const hasBatchId = patientSessions.some(s => s.batchId);
        const hasLetterRef = patientSessions.some(s => s.letterRef && String(s.letterRef).trim());
        const cycles = new Set(patientSessions.map(s => s.cycleNumber).filter(Boolean));

        if (hasBatchId) {
          const map = new Map();
          patientSessions.forEach(s => {
            const key = s.batchId || 'default';
            if (!map.has(key)) map.set(key, []);
            map.get(key).push(s);
          });
          map.forEach((list, key) => chunkGroups(list, key));
        } else if (hasLetterRef) {
          const map = new Map();
          patientSessions.forEach(s => {
            const key = String(s.letterRef || 'no_ref').trim();
            if (!map.has(key)) map.set(key, []);
            map.get(key).push(s);
          });
          map.forEach((list, key) => chunkGroups(list, key));
        } else if (cycles.size > 1) {
          const map = new Map();
          patientSessions.forEach(s => {
            const key = s.cycleNumber || 1;
            if (!map.has(key)) map.set(key, []);
            map.get(key).push(s);
          });
          Array.from(map.keys()).sort((a, b) => Number(a) - Number(b)).forEach(key => {
            chunkGroups(map.get(key), `cycle_${key}`, key);
          });
        } else {
          chunkGroups(patientSessions, 'pkg');
        }
      });

      const mobileContainer = document.getElementById('doctor-personal-mobile-cards');
      if (mobileContainer) {
        mobileContainer.innerHTML = groups.map((group) => {
          const sList = group.sessions;
          const firstDate = sList[0]?.date || '-';
          const lastDate = sList[sList.length - 1]?.date || '-';
          const dateRange = firstDate === lastDate
            ? toArabicDate(firstDate)
            : `من ${toArabicDate(firstDate)} إلى ${toArabicDate(lastDate)}`;

          const patientObj = (this.app.patientsManager?.patients || []).find(pt => pt.id === group.patientId) ||
                             (this.app.patientsManager?.patients || []).find(pt => pt.name === group.patientName);
          let bodyPartsList = patientObj ? (this.app.patientsManager?.getPatientBodyParts(patientObj) || []) : [];
          if (bodyPartsList.length === 0) {
            sList.forEach(s => (Array.isArray(s.bodyParts) ? s.bodyParts : []).forEach(bp => {
              if (bp && !bodyPartsList.includes(bp)) bodyPartsList.push(bp);
            }));
          }
          if (bodyPartsList.length === 0 && patientObj?.affectedArea) bodyPartsList = [patientObj.affectedArea];
          if (bodyPartsList.length === 0 && patientObj?.clinicalSheet?.affectedArea) bodyPartsList = [patientObj.clinicalSheet.affectedArea];
          const displayParts = bodyPartsList.length ? bodyPartsList.join(' • ') : 'علاج طبيعي عام';

          const safePatientId = escapeHTML(group.patientId || '');
          const safeName = escapeHTML(group.patientName || 'مريض');
          const isFemale = patientObj?.gender === 'female' || patientObj?.gender === 'أنثى';
          const genderIcon = isFemale ? 'fa-solid fa-venus' : (patientObj?.gender ? 'fa-solid fa-mars' : 'fa-solid fa-user');
          const genderClass = isFemale ? 'female' : 'male';

          return `
            <div class="hero-styled-card hero-patient-card doc-patient-card" data-group-id="${safePatientId}_${escapeHTML(group.letterRef || group.cycleNumber || '')}">
              <div class="pc-row-name-company">
                <div class="pc-name-avatar-wrap">
                  <span class="pc-avatar-icon ${genderClass}">
                    <i class="${genderIcon}"></i>
                  </span>
                  <span class="pc-name-title" onclick="patientsManager.openPatientSheet('${safePatientId}', '${safeName}')" title="اضغط لفتح الشيت الطبي">${safeName}</span>
                </div>
                <div class="pc-billing-wrap">
                  <span class="doc-count-badge doc-badge-session">${toArabicDigits(sList.length)} جلسات</span>
                  <span class="pc-billing-tag pc-badge-direct" title="${escapeHTML(group.insuranceName)}"><i class="fa-solid fa-file-contract"></i> ${escapeHTML(group.insuranceName)}</span>
                </div>
              </div>

              <div class="pc-demographics-line">
                <span class="pc-demo-item"><i class="fa-solid fa-rotate-right"></i> <span>دورة ${toArabicDigits(group.cycleNumber || 1)}</span></span>
                ${group.letterRef ? `<span class="pc-demo-sep">•</span><span class="pc-demo-item">جواب #${escapeHTML(group.letterRef)}</span>` : ''}
                <span class="pc-demo-sep">•</span>
                <span class="pc-demo-item doc-status-tag doc-status-pending"><i class="fa-solid fa-clock"></i> قيد التسوية</span>
              </div>

              <div class="pc-condition-strip">
                <i class="fa-solid fa-bone"></i>
                <span class="pc-condition-text">${escapeHTML(displayParts)}</span>
              </div>

              <div class="doc-card-footer">
                <span class="doc-time-tag"><i class="fa-regular fa-calendar"></i> ${dateRange}</span>
                <button type="button" class="btn-doc-sheet" onclick="patientsManager.openPatientSheet('${safePatientId}', '${safeName}')" title="فتح الشيت الطبي" aria-label="فتح الشيت الطبي">
                  <i class="fa-solid fa-file-lines"></i> <span>الشيت</span>
                </button>
              </div>
            </div>
          `;
        }).join('');
      }
      return;
    }

    if (this.currentFilter === 'lifetime') {
      // Lifetime: Unique Patients treated by this doctor
      const patientMap = new Map();
      const rawSessions = (this.docSessions || []).filter((s) => !s.isHomeVisit && s.visitType !== 'home');

      // 1. Collect from doctor's assigned patient profiles
      (this.docPatients || []).forEach(p => {
        if (!patientMap.has(p.id)) {
          patientMap.set(p.id, {
            patientId: p.id,
            patientName: p.name || 'مريض',
            sessionsCount: 0,
            firstDate: p.createdAt ? p.createdAt.slice(0, 10) : '',
            lastDate: p.createdAt ? p.createdAt.slice(0, 10) : '',
            programType: p.programId || p.programType || p.clinicalSheet?.programId || p.clinicalSheet?.programType || 'regular',
            bodyParts: []
          });
        }
      });

      // 2. Collect from all sessions conducted by this doctor
      rawSessions.forEach((s) => {
        const key = s.patientId || s.patientName;
        if (!patientMap.has(key)) {
          patientMap.set(key, {
            patientId: s.patientId || '',
            patientName: s.patientName || 'مريض',
            sessionsCount: 0,
            firstDate: s.date || '',
            lastDate: s.date || '',
            programType: s.programId || s.programType || s.sessionPricingType || 'regular',
            bodyParts: []
          });
        }
        const item = patientMap.get(key);
        item.sessionsCount++;
        if (s.date) {
          if (!item.firstDate || s.date < item.firstDate) item.firstDate = s.date;
          if (!item.lastDate || s.date > item.lastDate) item.lastDate = s.date;
        }
        const sessionProgramId = s.programId || s.programType || s.sessionPricingType;
        if (sessionProgramId && sessionProgramId !== 'regular') item.programType = sessionProgramId;
      });

      const uniquePatients = Array.from(patientMap.values()).sort((a, b) => (b.lastDate || '').localeCompare(a.lastDate || ''));

      const titleEl = document.getElementById('doc-table-title');
      if (titleEl) titleEl.textContent = `سجل جميع مرضاك بالمركز (${toArabicDigits(uniquePatients.length)} مريض)`;

      if (uniquePatients.length === 0) {
        const mobCont = document.getElementById('doctor-personal-mobile-cards');
        if (mobCont) {
          mobCont.innerHTML = `
            <div class="empty-state-card empty-state-card-dashed">
              <i class="fa-solid fa-users-slash empty-state-card-dashed-icon"></i>
              لا يوجد مرضى مسجلين لك حالياً.
            </div>
          `;
        }
        return;
      }

      // Render Mobile Cards for Lifetime (Unique Patients)
      const mobileContainer = document.getElementById('doctor-personal-mobile-cards');
      if (mobileContainer) {
        mobileContainer.innerHTML = uniquePatients.map((p) => {
          const patientObj = (this.app.patientsManager?.patients || []).find(pt => pt.id === p.patientId) ||
                             (this.app.patientsManager?.patients || []).find(pt => pt.name === p.patientName);

          let bodyPartsList = [];
          if (patientObj) {
            bodyPartsList = this.app.patientsManager?.getPatientBodyParts(patientObj) || [];
          }
          if (bodyPartsList.length === 0 && p.bodyParts && p.bodyParts.length > 0) {
            bodyPartsList = p.bodyParts;
          }
          if (bodyPartsList.length === 0 && patientObj?.affectedArea) {
            bodyPartsList = [patientObj.affectedArea];
          }
          if (bodyPartsList.length === 0 && patientObj?.clinicalSheet?.affectedArea) {
            bodyPartsList = [patientObj.clinicalSheet.affectedArea];
          }

          const displayParts = bodyPartsList.length > 0 ? bodyPartsList.join(' • ') : 'علاج طبيعي عام';
          const safePatientId = escapeHTML(p.patientId);
          const safeName = escapeHTML(p.patientName);

          const isFemale = patientObj?.gender === 'female' || patientObj?.gender === 'أنثى';
          const genderIcon = isFemale ? 'fa-solid fa-venus' : (patientObj?.gender ? 'fa-solid fa-mars' : 'fa-solid fa-user');
          const genderClass = isFemale ? 'female' : 'male';

          const countBadge = `<span class="doc-count-badge doc-badge-session">${toArabicDigits(p.sessionsCount)} جلسات</span>`;

          return `
            <div class="hero-styled-card hero-patient-card doc-patient-card" data-patient-id="${safePatientId}">
              <div class="pc-row-name-company">
                <div class="pc-name-avatar-wrap">
                  <span class="pc-avatar-icon ${genderClass}">
                    <i class="${genderIcon}"></i>
                  </span>
                  <span class="pc-name-title" onclick="patientsManager.openPatientSheet('${safePatientId}', '${safeName}')" title="اضغط لفتح الشيت الطبي">${safeName}</span>
                </div>
                <div class="pc-billing-wrap">
                  ${countBadge}
                </div>
              </div>

              <div class="pc-condition-strip">
                <i class="fa-solid fa-bone"></i>
                <span class="pc-condition-text">${escapeHTML(displayParts)}</span>
              </div>

              <div class="doc-card-footer">
                <span class="doc-time-tag">
                  <i class="fa-regular fa-calendar-check"></i> أحدث جلسة: <bdi dir="rtl">${escapeHTML(toArabicDate(p.lastDate || '-'))}</bdi>
                </span>
                <button type="button" class="btn-doc-sheet" onclick="patientsManager.openPatientSheet('${safePatientId}', '${safeName}')" title="فتح الشيت الطبي" aria-label="فتح الشيت الطبي">
                  <i class="fa-solid fa-file-lines"></i> <span>الشيت</span>
                </button>
              </div>
            </div>
          `;
        }).join('');
      }
      return;
    }

    if (this.currentFilter === 'month') {
      // Month: Unique Patients treated by this doctor in current month
      const patientMap = new Map();
      const monthSessions = (this.docSessions || []).filter((s) => (toISODate(s.date) || s.date || '').startsWith(currentMonth) && !s.isHomeVisit && s.visitType !== 'home');

      monthSessions.forEach((s) => {
        const key = s.patientId || s.patientName;
        if (!patientMap.has(key)) {
          patientMap.set(key, {
            patientId: s.patientId || '',
            patientName: s.patientName || 'مريض',
            payType: s.payType || 'cash',
            insuranceName: s.insuranceName || '',
            contractType: s.contractType || 'direct',
            monthSessionsCount: 0,
            firstDate: s.date || '',
            lastDate: s.date || '',
            sessionDates: [],
            programType: s.programId || s.programType || s.sessionPricingType || 'regular',
            bodyParts: new Set(),
            sessionNumber: s.sessionNumber || 1,
            approvedSessions: s.approvedSessionsTotal || 12,
            notes: getCleanSessionNotes(s.notes)
          });
        }
        const item = patientMap.get(key);
        item.monthSessionsCount++;
        if (s.date) {
          if (!item.firstDate || s.date < item.firstDate) item.firstDate = s.date;
          if (!item.lastDate || s.date > item.lastDate) item.lastDate = s.date;
          if (!item.sessionDates.includes(s.date)) item.sessionDates.push(s.date);
        }
        if (s.sessionNumber && s.sessionNumber > (item.sessionNumber || 0)) {
          item.sessionNumber = s.sessionNumber;
        }
        if (s.approvedSessionsTotal) {
          item.approvedSessions = s.approvedSessionsTotal;
        }
        if (Array.isArray(s.bodyParts)) {
          s.bodyParts.forEach(p => { if (p) item.bodyParts.add(p.trim()); });
        } else if (typeof s.bodyParts === 'string' && s.bodyParts.trim()) {
          s.bodyParts.split(/[,،]/).forEach(p => { if (p.trim()) item.bodyParts.add(p.trim()); });
        }
        const sessionProgId = s.programId || s.programType || s.sessionPricingType;
        if (sessionProgId && sessionProgId !== 'regular') item.programType = sessionProgId;
        if (getCleanSessionNotes(s.notes)) item.notes = getCleanSessionNotes(s.notes);
      });

      const uniquePatients = Array.from(patientMap.values()).sort((a, b) => (b.lastDate || '').localeCompare(a.lastDate || ''));

      const titleEl = document.getElementById('doc-table-title');
      if (titleEl) titleEl.textContent = `حالات هذا الشهر بالمركز (${toArabicDigits(uniquePatients.length)} مريض)`;

      if (uniquePatients.length === 0) {
        const mobCont = document.getElementById('doctor-personal-mobile-cards');
        if (mobCont) {
          mobCont.innerHTML = `
            <div class="empty-state-card empty-state-card-dashed">
              <i class="fa-solid fa-folder-open empty-state-card-dashed-icon"></i>
              لا توجد حالات مسجلة لك خلال هذا الشهر حتى الآن.
            </div>
          `;
        }
        return;
      }

      // Helper function to build date chips
      const renderDateChips = (dates) => {
        const sorted = [...dates].sort();
        return sorted.map(d => {
          const dateObj = new Date(d + 'T00:00:00');
          const dayName = !isNaN(dateObj) ? dateObj.toLocaleDateString('ar-EG', { weekday: 'short' }) : '';
          const cleanD = d.slice(5);
          return `<span class="doc-date-chip"><i class="fa-regular fa-calendar"></i> ${dayName} <bdi dir="ltr">${toArabicDigits(cleanD)}</bdi></span>`;
        }).join(' ');
      };

      // Render Mobile Cards for Month (Unique Patients + Date Chips)
      const mobileContainer = document.getElementById('doctor-personal-mobile-cards');
      if (mobileContainer) {
        mobileContainer.innerHTML = uniquePatients.map((p) => {
          const patientObj = (this.app.patientsManager?.patients || []).find(pt => pt.id === p.patientId) ||
                             (this.app.patientsManager?.patients || []).find(pt => pt.name === p.patientName);

          let bodyPartsList = [];
          if (patientObj) {
            bodyPartsList = this.app.patientsManager?.getPatientBodyParts(patientObj) || [];
          }
          if (bodyPartsList.length === 0 && p.bodyParts.size > 0) {
            bodyPartsList = Array.from(p.bodyParts);
          }
          if (bodyPartsList.length === 0 && patientObj?.affectedArea) {
            bodyPartsList = [patientObj.affectedArea];
          }
          if (bodyPartsList.length === 0 && patientObj?.clinicalSheet?.affectedArea) {
            bodyPartsList = [patientObj.clinicalSheet.affectedArea];
          }

          const displayParts = bodyPartsList.length > 0 ? bodyPartsList.join(' • ') : 'علاج طبيعي عام';
          const safePatientId = escapeHTML(p.patientId);
          const safeName = escapeHTML(p.patientName);

          const isFemale = patientObj?.gender === 'female' || patientObj?.gender === 'أنثى';
          const genderIcon = isFemale ? 'fa-solid fa-venus' : (patientObj?.gender ? 'fa-solid fa-mars' : 'fa-solid fa-user');
          const genderClass = isFemale ? 'female' : 'male';

          let billingBadge = '';
          const safeInsName = escapeHTML(p.insuranceName || 'شركة');
          if (p.payType === 'cash') {
            billingBadge = `<span class="pc-billing-tag pc-badge-cash"><i class="fa-solid fa-money-bill"></i> نقدي</span>`;
          } else if (p.contractType === 'direct') {
            billingBadge = `<span class="pc-billing-tag pc-badge-direct" title="${safeInsName}"><i class="fa-solid fa-file-contract"></i> ${safeInsName}</span>`;
          } else {
            billingBadge = `<span class="pc-billing-tag pc-badge-indirect" title="${safeInsName}"><i class="fa-solid fa-handshake"></i> ${safeInsName}</span>`;
          }

          let progTag = '';
          const programObj = db.getClinicalProgramById(p.programType);
          if (programObj && programObj.id !== 'regular') {
            const label = escapeHTML(programObj.shortName || programObj.name || programObj.id);
            progTag = `<span class="doc-tag-badge">${label}</span>`;
          }

          const isInsurance = p.payType === 'insurance' || p.contractType === 'direct' || p.contractType === 'indirect';
          const balanceBadge = isInsurance && p.sessionNumber && p.approvedSessions
            ? `<span class="doc-tag-badge doc-tag-balance"><i class="fa-solid fa-clipboard-check"></i> الجلسة ${toArabicDigits(p.sessionNumber)} من ${toArabicDigits(p.approvedSessions)}</span>`
            : '';

          const countBadge = `<span class="doc-count-badge doc-badge-session"><i class="fa-solid fa-calendar-check"></i> ${toArabicDigits(p.monthSessionsCount)} جلسات</span>`;

          return `
            <div class="hero-styled-card hero-patient-card doc-patient-card" data-patient-id="${safePatientId}">
              <div class="pc-row-name-company">
                <div class="pc-name-avatar-wrap">
                  <span class="pc-avatar-icon ${genderClass}">
                    <i class="${genderIcon}"></i>
                  </span>
                  <span class="pc-name-title" onclick="patientsManager.openPatientSheet('${safePatientId}', '${safeName}')" title="اضغط لفتح الشيت الطبي">${safeName}</span>
                </div>
                <div class="pc-billing-wrap">
                  ${countBadge}
                </div>
              </div>

              <div class="pc-condition-strip">
                <i class="fa-solid fa-bone"></i>
                <span class="pc-condition-text">${escapeHTML(displayParts)}</span>
              </div>

              <div class="doc-badges-row">
                ${billingBadge}
                ${progTag}
                ${balanceBadge}
              </div>

              <div class="doc-month-dates-box">
                <div class="doc-month-dates-title">
                  <i class="fa-regular fa-calendar-days"></i> تواريخ الجلسات في هذا الشهر:
                </div>
                <div class="doc-month-dates-chips">
                  ${renderDateChips(p.sessionDates)}
                </div>
              </div>

              <div class="doc-card-footer">
                <span class="doc-time-tag">
                  <i class="fa-regular fa-clock"></i> أحدث جلسة: <bdi dir="rtl">${escapeHTML(toArabicDate(p.lastDate || '-'))}</bdi>
                </span>
                <button type="button" class="btn-doc-sheet" onclick="patientsManager.openPatientSheet('${safePatientId}', '${safeName}')" title="فتح الشيت الطبي" aria-label="فتح الشيت الطبي">
                  <i class="fa-solid fa-file-lines"></i> <span>الشيت</span>
                </button>
              </div>
            </div>
          `;
        }).join('');
      }
      return;
    }

    // Default fallback to today's table
    this.renderTodayTable(this.todayDocSessions);
  }
}
