import { escapeHTML, getLocalDateStr, toArabicDigits, formatCurrencyArabic } from './utils.js';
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

    // Realtime Operational Layer State
    this.todayDocSessions = [];

    // Historical / Analytics Layer State (Decoupled)
    this.docSessions = [];
    this.docPatients = [];
    this.monthDocSessions = [];
    this.docHomeVisits = [];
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
    if (filterType !== 'today' && !this._analyticsLoaded) {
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
    if (s.doctorUid && docUid && s.doctorUid === docUid) return true;
    if (s.doctor && docName && (s.doctor.trim() === docName || s.doctor.includes(docName) || docName.includes(s.doctor))) return true;
    return false;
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
    const todayDocSessions = (updatedSessions || []).filter(s => this._isDocMatch(s, docUid, docName));
    this.todayDocSessions = todayDocSessions;

    // Synchronize today's sessions into docSessions in-memory without refetching historical data
    if (Array.isArray(this.docSessions)) {
      const nonToday = this.docSessions.filter(s => s.date !== todayStr);
      this.docSessions = [...nonToday, ...todayDocSessions];
    }

    // Update Operational KPI Card 1: Today's Sessions
    const todaySessions = todayDocSessions.filter((s) => s.date === todayStr && !s.isHomeVisit && s.visitType !== 'home');
    const todayCredited = todaySessions.reduce((acc, s) => {
      if (s.entryType === 'examination') return acc + 1;
      return acc + (s.bodyPartsCount || 1);
    }, 0);

    const todayNumEl = document.getElementById('stat-doc-today-num');
    const todaySubEl = document.getElementById('stat-doc-today-sub');
    if (todayNumEl) todayNumEl.textContent = toArabicDigits(todayCredited);
    if (todaySubEl) {
      todaySubEl.textContent = todaySessions.length > 0 ? `من ${toArabicDigits(todaySessions.length)} زيارة مريض` : 'لا توجد زيارات اليوم';
    }
    const todayCountEl = document.getElementById('stat-doc-today-count');
    if (todayCountEl) todayCountEl.textContent = `${toArabicDigits(todaySessions.length)} زيارة • ${toArabicDigits(todayCredited)} جلسة`;

    // Only update cards if the doctor is currently viewing 'today' operational queue
    if (this.currentFilter === 'today') {
      this.renderTodayTable(todayDocSessions);
    }
  }

  renderTodayTable(sessionsList) {
    this._hasLoadedOnce = true;
    const mobileContainer = document.getElementById('doctor-personal-mobile-cards');
    if (!mobileContainer) return;

    const todayStr = getLocalDateStr();
    const displayList = (sessionsList || this.todayDocSessions || []).filter((s) => s.date === todayStr && !s.isHomeVisit && s.visitType !== 'home');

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

      let bodyPartsList = [];
      if (patientObj) {
        bodyPartsList = this.app.patientsManager?.getPatientBodyParts(patientObj) || [];
      }
      if (bodyPartsList.length === 0 && Array.isArray(s.bodyParts) && s.bodyParts.length > 0) {
        bodyPartsList = s.bodyParts;
      } else if (bodyPartsList.length === 0 && s.bodyParts && typeof s.bodyParts === 'string') {
        bodyPartsList = [s.bodyParts];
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

      const amountBadge = isExam
        ? `<span class="badge" style="background: rgba(245, 158, 11, 0.12); color: #d97706; border: 1px solid rgba(245, 158, 11, 0.3); font-weight: 800; font-size: 0.82rem; padding: 4px 10px;"><i class="fa-solid fa-stethoscope"></i> كشف</span>`
        : `<span class="badge" style="background: rgba(2, 132, 199, 0.1); color: var(--primary); border: 1px solid rgba(2, 132, 199, 0.25); font-weight: 800; font-size: 0.82rem; padding: 4px 10px;">${toArabicDigits(unitCount)} ${unitWord}</span>`;

      return `
        <div class="hero-styled-card" style="padding: 12px 14px; margin-bottom: 10px; border-radius: 14px; border-right: 4px solid var(--primary);">
          <div class="hsc-top" style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 8px;">
            <div class="hsc-patient-meta" style="display: flex; align-items: center; gap: 10px;">
              <div class="hsc-avatar" style="background: rgba(2, 132, 199, 0.12); color: var(--primary);"><i class="fa-solid fa-user"></i></div>
              <div class="hsc-name-box">
                <span class="hsc-patient-name" style="font-weight: 800; font-size: 0.96rem; cursor: pointer;" onclick="patientsManager.openPatientSheet('${safePatientId}', '${safeName}')">${safeName}</span>
                <div style="margin-top: 3px;">
                  <span class="badge" style="background: rgba(2, 132, 199, 0.08); color: var(--primary); border: 1px solid rgba(2, 132, 199, 0.22); font-size: 0.74rem; font-weight: 700; padding: 2px 8px; border-radius: 6px; display: inline-flex; align-items: center; gap: 5px;">
                    <i class="fa-solid fa-bone" style="font-size: 0.68rem;"></i>
                    <span>${escapeHTML(displayParts)}</span>
                  </span>
                </div>
              </div>
            </div>
            <div class="hsc-amount-box">
              ${amountBadge}
            </div>
          </div>

          <div class="hsc-divider" style="margin: 8px 0;"></div>

          <div class="hsc-bottom" style="display: flex; justify-content: space-between; align-items: center;">
            <span class="hsc-time-tag" style="font-size: 0.78rem; color: var(--text-muted);">
              <i class="fa-regular fa-calendar-check"></i> <bdi dir="ltr">${escapeHTML(toArabicDigits(s.date || '-'))}</bdi>${timeDisplay ? ` • ${escapeHTML(toArabicDigits(timeDisplay))}` : ''}
            </span>
            <button type="button" class="btn btn-outline btn-sm btn-icon-action" onclick="patientsManager.openPatientSheet('${safePatientId}', '${safeName}')" style="width: 32px; height: 32px; border-radius: 50%;" title="الشيت الطبي">
              <i class="fa-solid fa-file-waveform text-primary"></i>
            </button>
          </div>
        </div>
      `;
    }).join('');
  }

  // ================= 2. Historical & Analytics Layer (Decoupled) =================
  async loadAnalytics(targetMonth = null, forceRefresh = false) {
    const user = auth.getCurrentUser();
    if (!user || user.role !== 'doctor') return;

    const todayStr = getLocalDateStr();
    const month = targetMonth || todayStr.substring(0, 7);

    // Reuse loaded analytics if already present for this month and not force-refreshed
    if (!forceRefresh && this._analyticsLoaded && this._analyticsMonth === month && Array.isArray(this.docSessions) && this.docSessions.length > 0) {
      this.renderAnalyticsUI(month);
      return;
    }

    const docUid = user.uid || user.id;
    const docName = user.name;

    // Scoped query: fetch target month's sessions and all home visits (Zero-Cost Scoped)
    const [docList, allSessions, allHomeVisits, allPatients] = await Promise.all([
      db.getDoctorsList(),
      db.getSessions(month, forceRefresh),
      (typeof db.getHomeVisits === 'function') ? db.getHomeVisits(forceRefresh) : [],
      db.getPatients()
    ]);

    this._doctorsList = docList;
    this._allPatients = allPatients;

    const monthDocSessions = (allSessions || []).filter(s => this._isDocMatch(s, docUid, docName));
    const docHomeVisits = (allHomeVisits || []).filter(s => this._isDocMatch(s, docUid, docName));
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
        if (!existingIds.has(s.id) && s.date && s.date.startsWith(month)) {
          mergedSessions.push(s);
          existingIds.add(s.id);
        }
      });
    }

    this.docSessions = mergedSessions;

    this.docPatients = (allPatients || []).filter(p => {
      if (p.doctorUid) return p.doctorUid === docUid;
      return p.doctor && (p.doctor.includes(docName) || docName.includes(p.doctor));
    });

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

    // 2. This month's sessions
    const monthSessions = (this.docSessions || []).filter((s) => s.date && s.date.startsWith(currentMonth) && !s.isHomeVisit && s.visitType !== 'home');
    const monthCredited = monthSessions.reduce((acc, s) => {
      if (s.entryType === 'examination') return acc + 1;
      return acc + (s.bodyPartsCount || 1);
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
      const prog = (p.programType || p.clinicalSheet?.programType || '').toLowerCase();
      if (prog === 'scoliosis' || prog === 'hemiplegia' || prog === 'quadriplegia' || prog === 'pediatric') {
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
    const regRate = typeof docInfo.regularSessionRate === 'number' ? docInfo.regularSessionRate : 0;
    const scolRate = typeof docInfo.scoliosisRate === 'number' ? docInfo.scoliosisRate : 0;
    const hemiRate = typeof docInfo.hemiplegiaRate === 'number' ? docInfo.hemiplegiaRate : 0;
    const quadRate = typeof docInfo.quadriplegiaRate === 'number' ? docInfo.quadriplegiaRate : (typeof docInfo.pediatricRate === 'number' ? docInfo.pediatricRate : 0);
    const specRate = typeof docInfo.specialSessionRate === 'number' ? docInfo.specialSessionRate : 0;

    let monthRegularCount = 0;
    let monthScoliosisCount = 0;
    let monthHemiplegiaCount = 0;
    let monthQuadriplegiaCount = 0;
    let monthOtherCount = 0;

    const patientLookup = new Map();
    (allPatients || []).forEach(p => {
      if (p.id) patientLookup.set(p.id, p);
      if (p.name) patientLookup.set(p.name.trim(), p);
    });

    monthSessions.forEach((s) => {
      if (s.entryType === 'examination') return;
      if (s.isHomeVisit || s.visitType === 'home') return;
      if (s.isPreSettled || (s.date && s.date < '2026-09-01')) return;
      const count = s.bodyPartsCount || 1;

      const p = patientLookup.get(s.patientId) || patientLookup.get((s.patientName || '').trim());
      let pType = (s.sessionPricingType || s.programType || '').toLowerCase().trim();

      if (!pType || pType === 'regular') {
        if (p) {
          const pProg = (p.programType || p.clinicalSheet?.programType || '').toLowerCase().trim();
          if (pProg && pProg !== 'regular') pType = pProg;
        }
      }

      if (!pType || pType === 'regular') {
        const diag = ((p?.clinicalSheet?.diagnosis || '') + ' ' + (p?.affectedArea || '') + ' ' + (s.notes || '')).toLowerCase();
        if (diag.includes('scoliosis') || diag.includes('اعوجاج') || diag.includes('جنف')) pType = 'scoliosis';
        else if (diag.includes('hemiplegia') || diag.includes('شلل نصفي') || diag.includes('جلطة')) pType = 'hemiplegia';
        else if (diag.includes('quadriplegia') || diag.includes('pediatric') || diag.includes('شلل رباعي') || diag.includes('أطفال') || diag.includes('ضمور')) pType = 'quadriplegia';
      }

      if (pType === 'pediatric') pType = 'quadriplegia';
      if (!pType) pType = s.isSpecial ? 'special' : 'regular';

      if (pType === 'scoliosis') {
        monthScoliosisCount += count;
      } else if (pType === 'hemiplegia') {
        monthHemiplegiaCount += count;
      } else if (pType === 'quadriplegia' || pType === 'pediatric') {
        monthQuadriplegiaCount += count;
      } else if (pType === 'special' || pType === 'custom_special') {
        monthOtherCount += count;
      } else {
        monthRegularCount += count;
      }
    });

    const monthRegularDues = monthRegularCount * regRate;
    const monthScoliosisDues = monthScoliosisCount * scolRate;
    const monthHemiplegiaDues = monthHemiplegiaCount * hemiRate;
    const monthQuadriplegiaDues = monthQuadriplegiaCount * quadRate;
    const monthOtherDues = monthOtherCount * specRate;

    const totalMonthEarnings = monthRegularDues + monthScoliosisDues + monthHemiplegiaDues + monthQuadriplegiaDues + monthOtherDues;
    const totalMonthSessions = monthRegularCount + monthScoliosisCount + monthHemiplegiaCount + monthQuadriplegiaCount + monthOtherCount;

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
      const activePrograms = [];

      if (monthRegularCount > 0) {
        activePrograms.push(`
          <div class="doc-prog-chip chip-regular">
            <span class="doc-prog-icon"><i class="fa-solid fa-bone"></i></span>
            <span class="doc-prog-name">علاج طبيعي عام:</span>
            <strong class="doc-prog-count">${toArabicDigits(monthRegularCount)} جلسة</strong>
            ${monthRegularDues > 0 ? `<span class="doc-prog-dues">(${formatCurrencyArabic(monthRegularDues)})</span>` : ''}
          </div>
        `);
      }

      if (monthScoliosisCount > 0) {
        activePrograms.push(`
          <div class="doc-prog-chip chip-scoliosis">
            <span class="doc-prog-icon"><i class="fa-solid fa-arrows-split-up-and-left"></i></span>
            <span class="doc-prog-name">Scoliosis:</span>
            <strong class="doc-prog-count">${toArabicDigits(monthScoliosisCount)} جلسة</strong>
            ${monthScoliosisDues > 0 ? `<span class="doc-prog-dues">(${formatCurrencyArabic(monthScoliosisDues)})</span>` : ''}
          </div>
        `);
      }

      if (monthHemiplegiaCount > 0) {
        activePrograms.push(`
          <div class="doc-prog-chip chip-hemiplegia">
            <span class="doc-prog-icon"><i class="fa-solid fa-brain"></i></span>
            <span class="doc-prog-name">Hemiplegia:</span>
            <strong class="doc-prog-count">${toArabicDigits(monthHemiplegiaCount)} جلسة</strong>
            ${monthHemiplegiaDues > 0 ? `<span class="doc-prog-dues">(${formatCurrencyArabic(monthHemiplegiaDues)})</span>` : ''}
          </div>
        `);
      }

      if (monthQuadriplegiaCount > 0) {
        activePrograms.push(`
          <div class="doc-prog-chip chip-quadriplegia">
            <span class="doc-prog-icon"><i class="fa-solid fa-wheelchair"></i></span>
            <span class="doc-prog-name">Quadriplegia:</span>
            <strong class="doc-prog-count">${toArabicDigits(monthQuadriplegiaCount)} جلسة</strong>
            ${monthQuadriplegiaDues > 0 ? `<span class="doc-prog-dues">(${formatCurrencyArabic(monthQuadriplegiaDues)})</span>` : ''}
          </div>
        `);
      }

      if (monthOtherCount > 0) {
        activePrograms.push(`
          <div class="doc-prog-chip chip-other">
            <span class="doc-prog-icon"><i class="fa-solid fa-notes-medical"></i></span>
            <span class="doc-prog-name">برامج أخرى:</span>
            <strong class="doc-prog-count">${toArabicDigits(monthOtherCount)} جلسة</strong>
            ${monthOtherDues > 0 ? `<span class="doc-prog-dues">(${formatCurrencyArabic(monthOtherDues)})</span>` : ''}
          </div>
        `);
      }

      if (activePrograms.length > 0) {
        programsContainer.innerHTML = activePrograms.join('');
      } else {
        programsContainer.innerHTML = `
          <div class="doc-prog-chip chip-empty">
            <i class="fa-solid fa-folder-open" style="margin-left: 5px;"></i> لا توجد جلسات مسجلة لهذا الشهر حتى الآن
          </div>
        `;
      }
    }

    if (formulaHintEl) {
      const activeRates = [];
      if (regRate > 0) activeRates.push(`عام: ${formatCurrencyArabic(regRate)}`);
      if (scolRate > 0) activeRates.push(`Scoliosis: ${formatCurrencyArabic(scolRate)}`);
      if (hemiRate > 0) activeRates.push(`Hemiplegia: ${formatCurrencyArabic(hemiRate)}`);
      if (quadRate > 0) activeRates.push(`Quadriplegia: ${formatCurrencyArabic(quadRate)}`);

      if (activeRates.length > 0) {
        formulaHintEl.innerHTML = `<i class="fa-solid fa-tag text-primary"></i> تسعيرة الجلسات المعتمدة: ` + activeRates.join(' • ');
      } else {
        formulaHintEl.innerHTML = `<span class="text-muted"><i class="fa-solid fa-circle-info"></i> لم يتم تحديد أسعار الجلسات بعد من قِبل إدارة المركز</span>`;
      }
    }

    // Update Home Visits Counter Badge
    const activeHomeVisits = (this.docSessions || []).filter((s) => (s.isHomeVisit || s.visitType === 'home') && !s.isPreSettled);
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
    if (this._isRendering) return;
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
        subEl.innerHTML = `مرحباً بك يا <strong>${escapeHTML(docName)}</strong> • متابعة حالاتك الطبية وجلساتك السريرية`;
      }

      const todayStr = getLocalDateStr();
      const currentMonth = todayStr.substring(0, 7);
      const docUid = user.uid || user.id;

      // 1. Initialize Realtime Operational Layer
      this.initRealtimeSubscription(todayStr);

      if (this.app?.appointmentsManager) {
        this.app.appointmentsManager.renderForDoctor(docUid).catch((e) => console.warn('appointments schedule notice:', e));
      }

      // Seed operational queue from cache if already present
      const todayCached = db._sessionsByDateCache?.get(todayStr);
      if (todayCached && Array.isArray(todayCached.data) && (!this.todayDocSessions || this.todayDocSessions.length === 0)) {
        this.updateOperationalQueue(todayCached.data);
      }

      // 2. Load Historical / Monthly Analytics Layer (Decoupled)
      await this.loadAnalytics(currentMonth, forceRefresh);

      // 3. Render Table
      this.renderTable();
    } finally {
      this._isRendering = false;
      this._hasLoadedOnce = true;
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
      const hvSessions = (this.docSessions || []).filter((s) => s.isHomeVisit || s.visitType === 'home');
      if (hvSessions.length === 0) {
        const mobCont = document.getElementById('doctor-personal-mobile-cards');
        if (mobCont) {
          mobCont.innerHTML = `
            <div class="empty-state-card empty-state-card-dashed">
              <i class="fa-solid fa-house-chimney-medical empty-state-card-dashed-icon"></i>
              لا توجد زيارات منزلية مسجلة لك حالياً.
            </div>
          `;
        }
        return;
      }

      // Group by patient
      const patientGroups = new Map();
      hvSessions.forEach((s) => {
        const key = s.patientId || s.patientName;
        if (!patientGroups.has(key)) {
          patientGroups.set(key, {
            patientId: s.patientId,
            patientName: s.patientName,
            insuranceName: s.insuranceName || 'تأمين',
            sessions: []
          });
        }
        patientGroups.get(key).sessions.push(s);
      });

      // Render Mobile Cards (NO PRICES SHOWN)
      const mobileContainer = document.getElementById('doctor-personal-mobile-cards');
      if (mobileContainer) {
        mobileContainer.innerHTML = Array.from(patientGroups.values()).map((group) => {
          const sList = group.sessions.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
          const firstDate = sList[0]?.date || '-';
          const lastDate = sList[sList.length - 1]?.date || '-';
          const dateRange = (firstDate === lastDate) ? toArabicDigits(firstDate) : `من ${toArabicDigits(firstDate)} إلى ${toArabicDigits(lastDate)}`;
          const isPre = sList.every((s) => Boolean(s.isPreSettled));
          const statusBadge = isPre
            ? '<span class="badge" style="background: rgba(100, 116, 139, 0.15); color: #475569; border: 1px solid #cbd5e1; font-weight: 800; font-size: 0.72rem; padding: 2px 7px;"><i class="fa-solid fa-box-archive"></i> مسواة مسبقاً</span>'
            : '<span class="badge badge-warning" style="font-weight: 800; font-size: 0.72rem; padding: 2px 7px;"><i class="fa-solid fa-clock"></i> قيد التسوية</span>';

          const patientObj = (this.app.patientsManager?.patients || []).find(pt => pt.id === group.patientId) ||
                             (this.app.patientsManager?.patients || []).find(pt => pt.name === group.patientName);
          let bodyPartsList = [];
          if (patientObj) {
            bodyPartsList = this.app.patientsManager?.getPatientBodyParts(patientObj) || [];
          }
          if (bodyPartsList.length === 0) {
            group.sessions.forEach(s => {
              if (Array.isArray(s.bodyParts)) {
                s.bodyParts.forEach(bp => {
                  if (bp && !bodyPartsList.includes(bp)) bodyPartsList.push(bp);
                });
              }
            });
          }
          if (bodyPartsList.length === 0 && patientObj?.affectedArea) bodyPartsList = [patientObj.affectedArea];
          if (bodyPartsList.length === 0 && patientObj?.clinicalSheet?.affectedArea) bodyPartsList = [patientObj.clinicalSheet.affectedArea];
          const displayParts = bodyPartsList.length > 0 ? bodyPartsList.join(' • ') : 'علاج طبيعي عام';

          const safePatientId = escapeHTML(group.patientId || '');
          const safeName = escapeHTML(group.patientName || 'مريض');

          return `
            <div class="hero-styled-card" style="padding: 12px 14px; margin-bottom: 10px; border-radius: 14px; border-right: 4px solid var(--primary);">
              <div class="hsc-top" style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 8px;">
                <div class="hsc-patient-meta" style="display: flex; align-items: center; gap: 10px;">
                  <div class="hsc-avatar" style="background: rgba(2, 132, 199, 0.12); color: var(--primary);"><i class="fa-solid fa-user"></i></div>
                  <div class="hsc-name-box">
                    <span class="hsc-patient-name" style="font-weight: 800; font-size: 0.96rem; cursor: pointer;" onclick="patientsManager.openPatientSheet('${safePatientId}', '${safeName}')">${safeName}</span>
                    <div style="margin-top: 3px;">
                      <span class="badge" style="background: rgba(2, 132, 199, 0.08); color: var(--primary); border: 1px solid rgba(2, 132, 199, 0.22); font-size: 0.74rem; font-weight: 700; padding: 2px 8px; border-radius: 6px; display: inline-flex; align-items: center; gap: 5px;">
                        <i class="fa-solid fa-bone" style="font-size: 0.68rem;"></i>
                        <span>${escapeHTML(displayParts)}</span>
                      </span>
                    </div>
                  </div>
                </div>
                <div class="hsc-amount-box">
                  <span class="badge" style="background: rgba(2, 132, 199, 0.1); color: var(--primary); border: 1px solid rgba(2, 132, 199, 0.25); font-weight: 800; font-size: 0.82rem; padding: 4px 10px;">
                    ${toArabicDigits(group.sessions.length)} جلسات
                  </span>
                </div>
              </div>

              <div class="hsc-divider" style="margin: 8px 0;"></div>

              <div class="hsc-bottom" style="display: flex; justify-content: space-between; align-items: center; gap: 8px;">
                <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                  ${statusBadge}
                  <span class="hsc-time-tag" style="font-size: 0.78rem; color: var(--text-muted); direction: ltr;">
                    <i class="fa-regular fa-calendar"></i> ${dateRange}
                  </span>
                </div>
                <button type="button" class="btn btn-outline btn-sm btn-icon-action" onclick="patientsManager.openPatientSheet('${safePatientId}', '${safeName}')" style="width: 32px; height: 32px; border-radius: 50%; flex-shrink: 0;" title="الشيت الطبي">
                  <i class="fa-solid fa-file-waveform text-primary"></i>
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
            programType: p.programType || p.clinicalSheet?.programType || 'regular',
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
            programType: s.programType || s.sessionPricingType || 'regular',
            bodyParts: []
          });
        }
        const item = patientMap.get(key);
        item.sessionsCount++;
        if (s.date) {
          if (!item.firstDate || s.date < item.firstDate) item.firstDate = s.date;
          if (!item.lastDate || s.date > item.lastDate) item.lastDate = s.date;
        }
        if (s.programType && s.programType !== 'regular') item.programType = s.programType;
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

          return `
            <div class="hero-styled-card" style="padding: 12px 14px; margin-bottom: 10px; border-radius: 14px; border-right: 4px solid var(--primary);">
              <div class="hsc-top" style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 8px;">
                <div class="hsc-patient-meta" style="display: flex; align-items: center; gap: 10px;">
                  <div class="hsc-avatar" style="background: rgba(2, 132, 199, 0.12); color: var(--primary);"><i class="fa-solid fa-user"></i></div>
                  <div class="hsc-name-box">
                    <span class="hsc-patient-name" style="font-weight: 800; font-size: 0.96rem; cursor: pointer;" onclick="patientsManager.openPatientSheet('${safePatientId}', '${safeName}')">${safeName}</span>
                    <div style="margin-top: 3px;">
                      <span class="badge" style="background: rgba(2, 132, 199, 0.08); color: var(--primary); border: 1px solid rgba(2, 132, 199, 0.22); font-size: 0.74rem; font-weight: 700; padding: 2px 8px; border-radius: 6px; display: inline-flex; align-items: center; gap: 5px;">
                        <i class="fa-solid fa-bone" style="font-size: 0.68rem;"></i>
                        <span>${escapeHTML(displayParts)}</span>
                      </span>
                    </div>
                  </div>
                </div>
                <div class="hsc-amount-box">
                  <span class="badge" style="background: rgba(2, 132, 199, 0.1); color: var(--primary); border: 1px solid rgba(2, 132, 199, 0.25); font-weight: 800; font-size: 0.82rem; padding: 4px 10px;">
                    ${toArabicDigits(p.sessionsCount)} جلسات
                  </span>
                </div>
              </div>

              <div class="hsc-divider" style="margin: 8px 0;"></div>

              <div class="hsc-bottom" style="display: flex; justify-content: space-between; align-items: center;">
                <span class="hsc-time-tag" style="font-size: 0.78rem; color: var(--text-muted);">
                  <i class="fa-regular fa-calendar-check"></i> أحدث جلسة: <bdi dir="ltr">${escapeHTML(toArabicDigits(p.lastDate || '-'))}</bdi>
                </span>
                <button type="button" class="btn btn-outline btn-sm btn-icon-action" onclick="patientsManager.openPatientSheet('${safePatientId}', '${safeName}')" style="width: 32px; height: 32px; border-radius: 50%;" title="الشيت الطبي">
                  <i class="fa-solid fa-file-waveform text-primary"></i>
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
      const monthSessions = (this.docSessions || []).filter((s) => s.date && s.date.startsWith(currentMonth) && !s.isHomeVisit && s.visitType !== 'home');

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
            programType: s.programType || s.sessionPricingType || 'regular',
            bodyParts: new Set(),
            sessionNumber: s.sessionNumber || 1,
            approvedSessions: s.approvedSessionsTotal || 12,
            notes: s.notes || ''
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
        if (s.programType && s.programType !== 'regular') item.programType = s.programType;
        if (s.notes) item.notes = s.notes;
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
          return `<span class="doc-date-chip" style="display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; background: var(--bg-subtle); border: 1px solid var(--border-color); border-radius: 999px; font-size: 0.73rem; font-weight: 700; color: var(--text-main); margin: 1px;"><i class="fa-regular fa-calendar" style="font-size: 0.65rem; color: var(--primary);"></i> ${dayName} <bdi dir="ltr">${toArabicDigits(cleanD)}</bdi></span>`;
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

          let billingBadge = '';
          if (p.payType === 'cash') {
            billingBadge = `<span class="badge badge-cash"><i class="fa-solid fa-money-bill"></i> نقدي</span>`;
          } else if (p.contractType === 'direct') {
            billingBadge = `<span class="badge badge-direct"><i class="fa-solid fa-file-contract"></i> ${escapeHTML(p.insuranceName || 'شركة')}</span>`;
          } else {
            billingBadge = `<span class="badge badge-indirect"><i class="fa-solid fa-handshake"></i> ${escapeHTML(p.insuranceName || 'شركة')}</span>`;
          }

          let progTag = '';
          if (p.programType === 'scoliosis') {
            progTag = `<span class="badge" style="background:rgba(2, 132, 199, 0.15); color:#0284c7; border:1px solid rgba(2, 132, 199, 0.35); font-size:0.7rem; font-weight:800;">Scoliosis</span>`;
          } else if (p.programType === 'hemiplegia') {
            progTag = `<span class="badge" style="background:rgba(245, 158, 11, 0.15); color:#b45309; border:1px solid rgba(245, 158, 11, 0.35); font-size:0.7rem; font-weight:800;">Hemiplegia</span>`;
          } else if (p.programType === 'quadriplegia' || p.programType === 'pediatric') {
            progTag = `<span class="badge" style="background:rgba(225, 29, 72, 0.15); color:#e11d48; border:1px solid rgba(225, 29, 72, 0.35); font-size:0.7rem; font-weight:800;">Quadriplegia</span>`;
          }

          const isInsurance = p.payType === 'insurance' || p.contractType === 'direct' || p.contractType === 'indirect';
          const balanceBadge = isInsurance && p.sessionNumber && p.approvedSessions
            ? `<span class="badge" style="background: rgba(16, 185, 129, 0.12); color: var(--success); border: 1px solid rgba(16, 185, 129, 0.3); font-size: 0.72rem; font-weight: 800;"><i class="fa-solid fa-clipboard-check"></i> الجلسة ${toArabicDigits(p.sessionNumber)} من ${toArabicDigits(p.approvedSessions)}</span>`
            : '';

          return `
            <div class="hero-styled-card" style="margin-bottom: 12px; border-right: 4px solid var(--primary);">
              <div class="hsc-top" style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 8px;">
                <div class="hsc-patient-meta" style="display: flex; align-items: center; gap: 10px;">
                  <div class="hsc-avatar" style="background: rgba(2, 132, 199, 0.12); color: var(--primary); width: 38px; height: 38px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 1.1rem; flex-shrink: 0;">
                    <i class="fa-solid fa-user-injured"></i>
                  </div>
                  <div class="hsc-name-box">
                    <span class="hsc-patient-name" style="font-size: 0.98rem; font-weight: 800; color: var(--text-main); cursor: pointer;" onclick="patientsManager.openPatientSheet('${safePatientId}')">
                      ${safeName}
                    </span>
                    <span class="hsc-doc-sub" style="display: block; font-size: 0.8rem; color: var(--text-muted); font-weight: 600; margin-top: 2px;">
                      ${escapeHTML(displayParts)}
                    </span>
                  </div>
                </div>
                <div class="hsc-amount-box">
                  <span class="badge" style="background: rgba(2, 132, 199, 0.12); color: var(--primary); border: 1px solid rgba(2, 132, 199, 0.28); font-weight: 800; font-size: 0.82rem; padding: 4px 10px; border-radius: 999px;">
                    <i class="fa-solid fa-calendar-check"></i> ${toArabicDigits(p.monthSessionsCount)} جلسات
                  </span>
                </div>
              </div>

              <div class="hsc-badges-row" style="display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px;">
                ${billingBadge}
                ${progTag}
                ${balanceBadge}
              </div>

              <!-- Date Chips Row (جلسات هذا الشهر) -->
              <div style="background: var(--bg-subtle); border-radius: 10px; padding: 7px 10px; margin: 8px 0; border: 1px solid var(--border-color);">
                <div style="font-size: 0.72rem; color: var(--text-muted); font-weight: 700; margin-bottom: 4px;">
                  <i class="fa-regular fa-calendar-days" style="color: var(--primary);"></i> تواريخ الجلسات في هذا الشهر:
                </div>
                <div style="display: flex; flex-wrap: wrap; gap: 4px;">
                  ${renderDateChips(p.sessionDates)}
                </div>
              </div>

              <div class="hsc-divider" style="margin: 8px 0;"></div>

              <div class="hsc-bottom" style="display: flex; justify-content: space-between; align-items: center;">
                <span class="hsc-time-tag" style="font-size: 0.78rem; color: var(--text-muted);">
                  <i class="fa-regular fa-clock"></i> أحدث جلسة: <bdi dir="ltr">${escapeHTML(toArabicDigits(p.lastDate || '-'))}</bdi>
                </span>
                <button type="button" class="btn btn-outline btn-sm btn-icon-action" onclick="patientsManager.openPatientSheet('${safePatientId}', '${safeName}')" style="width: 32px; height: 32px; border-radius: 50%;" title="الشيت الطبي">
                  <i class="fa-solid fa-file-waveform text-primary"></i>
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
