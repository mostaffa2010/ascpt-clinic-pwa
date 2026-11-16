// ========================================================
// ASCPT - Home Visits Module
// Clean Architecture Modularization
// ========================================================

import { db } from './db.js';
import { auth } from './auth.js';
import { RolesManager } from './roles.js';
import { escapeHTML, toArabicDigits, toArabicDate, toISODate, formatDoctorName, sanitizePatientCycles } from './utils.js';
import { withOfflineStallGuard } from './offline-queue.js';

export class HomeVisitsManager {
  constructor(sessionsManager) {
    this.sessionsManager = sessionsManager;
    this.app = sessionsManager.app;
  }

  get activeSessionsTab() {
    return this.sessionsManager.activeSessionsTab;
  }
  set activeSessionsTab(val) {
    this.sessionsManager.activeSessionsTab = val;
  }

  get allHomeVisits() {
    return this.sessionsManager.allHomeVisits;
  }
  set allHomeVisits(val) {
    this.sessionsManager.allHomeVisits = val;
  }

  get homeVisitsSearchQuery() {
    return this.sessionsManager.homeVisitsSearchQuery;
  }
  set homeVisitsSearchQuery(val) {
    this.sessionsManager.homeVisitsSearchQuery = val;
  }

  get activeHomeVisitsStatus() {
    return this.sessionsManager.activeHomeVisitsStatus;
  }
  set activeHomeVisitsStatus(val) {
    this.sessionsManager.activeHomeVisitsStatus = val;
  }

  get homeVisitsGroupsMap() {
    return this.sessionsManager.homeVisitsGroupsMap;
  }
  set homeVisitsGroupsMap(val) {
    this.sessionsManager.homeVisitsGroupsMap = val;
  }

  loadTodaySessions() {
    return this.sessionsManager.loadTodaySessions();
  }

  switchHomeVisitsStatusTab(status) {
    this.activeHomeVisitsStatus = status;
    const btnPending = document.getElementById("btn-hv-tab-pending");
    const btnSettled = document.getElementById("btn-hv-tab-settled");
    if (btnPending) btnPending.classList.toggle("active", status === "pending");
    if (btnSettled) btnSettled.classList.toggle("active", status === "settled");
    this.renderHomeVisitsList();
  }

  // ================= Sessions View Tabs & Home Visits Management (v2.7.5) =================
  switchSessionsTab(tab) {
    this.activeSessionsTab = tab;
    const card = document.getElementById('card-sessions-today');
    const btnClinic = document.getElementById('btn-tab-clinic-sessions');
    const btnHV = document.getElementById('btn-tab-home-visits');

    if (card) {
      card.setAttribute('data-active-tab', tab);
    }

    const todayCards = document.getElementById('sessions-today-mobile-cards');
    const hvView = document.getElementById('sessions-home-visits-view');

    if (tab === 'home_visits') {
      if (btnClinic) {
        btnClinic.classList.remove('active');
        btnClinic.style.removeProperty('background');
        btnClinic.style.removeProperty('color');
      }
      if (btnHV) {
        btnHV.classList.add('active');
        btnHV.style.removeProperty('background');
        btnHV.style.removeProperty('color');
      }

      if (todayCards) {
        todayCards.classList.add('d-none');
        todayCards.style.display = 'none';
      }
      if (hvView) {
        hvView.classList.remove('d-none');
        hvView.style.display = 'block';
      }

      this.renderHomeVisitsList();
    } else {
      if (btnClinic) {
        btnClinic.classList.add('active');
        btnClinic.style.removeProperty('background');
        btnClinic.style.removeProperty('color');
      }
      if (btnHV) {
        btnHV.classList.remove('active');
        btnHV.style.removeProperty('background');
        btnHV.style.removeProperty('color');
      }

      if (todayCards) {
        todayCards.classList.remove('d-none');
        todayCards.style.display = 'grid';
      }
      if (hvView) {
        hvView.classList.add('d-none');
        hvView.style.display = 'none';
      }

      this.loadTodaySessions();
    }
  }

  async updateHomeVisitsBadge() {
    try {
      const allHV = (typeof db.getHomeVisits === 'function') ? await db.getHomeVisits() : [];
      this.allHomeVisits = allHV;
      const hvBadge = document.getElementById('sessions-home-visits-count-badge');
      if (hvBadge) hvBadge.textContent = toArabicDigits(allHV.length);
      if (this.activeSessionsTab === 'home_visits') {
        await this.renderHomeVisitsList();
      }
    } catch (_) {}
  }

  async renderHomeVisitsList() {
    const mobileCards = document.getElementById('sessions-hv-mobile-cards');
    const countBadge = document.getElementById('sessions-home-visits-count-badge');
    const currentUser = auth.getCurrentUser();
    const canDelete = RolesManager.canDelete(currentUser);

    try {
      const allHV = (typeof db.getHomeVisits === 'function') ? await db.getHomeVisits() : [];
      this.allHomeVisits = allHV;

      if (countBadge) {
        countBadge.textContent = toArabicDigits(allHV.length);
      }

      let filteredHV = allHV;
      const q = (this.homeVisitsSearchQuery || '').toLowerCase();
      if (q) {
        filteredHV = allHV.filter(s =>
          (s.patientName && s.patientName.toLowerCase().includes(q)) ||
          (s.doctor && s.doctor.toLowerCase().includes(q)) ||
          (s.insuranceName && s.insuranceName.toLowerCase().includes(q)) ||
          (s.letterRef && s.letterRef.toLowerCase().includes(q))
        );
      }

      if (filteredHV.length === 0) {
        const emptyMsg = q
          ? 'لا توجد زيارات منزلية مطابقة للبحث.'
          : 'لا توجد زيارات منزلية مسجلة بالنظام حتى الآن.';
        if (mobileCards) {
          mobileCards.innerHTML = `
            <div class="hero-styled-card" style="text-align: center; padding: 32px 20px; grid-column: 1 / -1;">
              <i class="fa-solid fa-house-chimney-medical" style="font-size: 2rem; color: #cbd5e1; margin-bottom: 10px; display: block;"></i>
              <div style="font-weight: 800; font-size: 1rem; color: var(--text-main); margin-bottom: 4px;">${emptyMsg}</div>
              <div style="font-size: 0.82rem; color: var(--text-muted);">يتم تسجيل جوابات الزيارات المنزلية من شاشة المرضى &gt; المستندات &gt; تسجيل جواب زيارات منزلية</div>
            </div>
          `;
        }
        return;
      }

      // Group by patient & individual letter/cycle batch (كل جواب كارت منفصل)
      this.homeVisitsGroupsMap = new Map();
      const groupsList = [];

      // 1. Group all filtered home visits by patient
      const byPatient = new Map();
      filteredHV.forEach((s) => {
        const pKey = s.patientId ? `id_${s.patientId}` : `name_${s.patientName}`;
        if (!byPatient.has(pKey)) byPatient.set(pKey, []);
        byPatient.get(pKey).push(s);
      });

      const chunkAndAddGroups = (sList, baseKey) => {
        const rawApproved = parseInt(sList[0]?.approvedSessionsTotal, 10);
        const approvedTotal = (rawApproved > 0 && rawApproved <= 30) ? rawApproved : 12;
        if (sList.length <= approvedTotal) {
          addSingleGroupInternal(sList, baseKey, sList[0]?.cycleNumber || 1);
        } else {
          for (let i = 0; i < sList.length; i += approvedTotal) {
            const chunk = sList.slice(i, i + approvedTotal);
            const partNum = Math.floor(i / approvedTotal) + 1;
            addSingleGroupInternal(chunk, `${baseKey}_p${partNum}`, partNum);
          }
        }
      };

      const addSingleGroupInternal = (sList, subKey, cycleNumOverride = null) => {
        if (!sList || sList.length === 0) return;
        const first = sList[0];
        const cycleNum = cycleNumOverride || first.cycleNumber || 1;
        const safePId = first.patientId || first.patientName || 'p';
        const groupId = `grp_${safePId}_${subKey}_${first.id}`;

        const groupObj = {
          groupId,
          patientId: first.patientId,
          patientName: first.patientName,
          doctor: formatDoctorName(first.doctor),
          doctorUid: first.doctorUid || '',
          insuranceName: first.insuranceName || (first.payType === 'cash' ? 'نقدي' : 'تأمين'),
          contractType: first.contractType || 'direct',
          letterRef: first.letterRef || '',
          cycleNumber: cycleNum,
          sessions: sList
        };

        this.homeVisitsGroupsMap.set(groupId, groupObj);
        groupsList.push(groupObj);
      };

      const addSingleGroup = (sList, subKey, cycleNumOverride = null) => {
        if (!sList || sList.length === 0) return;
        const rawApproved = parseInt(sList[0]?.approvedSessionsTotal, 10);
        const approvedTotal = (rawApproved > 0 && rawApproved <= 30) ? rawApproved : 12;
        // Strictly guarantee that any group with more than approvedTotal is partitioned into cards of 12
        if (sList.length > approvedTotal) {
          chunkAndAddGroups(sList, subKey);
        } else {
          addSingleGroupInternal(sList, subKey, cycleNumOverride);
        }
      };

      // 2. Partition each patient's visits into distinct letter/cycle batches
      byPatient.forEach((patientSessions, _pKey) => {
        patientSessions.sort((a, b) => {
          const dateA = toISODate(a.date) || (a.date || '');
          const dateB = toISODate(b.date) || (b.date || '');
          const dComp = dateA.localeCompare(dateB);
          if (dComp !== 0) return dComp;
          const tA = a.createdAt || a.recordedAt || '';
          const tB = b.createdAt || b.recordedAt || '';
          if (tA && tB) return tA.localeCompare(tB);
          return (a.id || '').localeCompare(b.id || '');
        });

        const hasBatchId = patientSessions.some(s => s.batchId);
        const hasLetterRef = patientSessions.some(s => s.letterRef && s.letterRef.trim());
        const hasDistinctCycle = new Set(patientSessions.map(s => s.cycleNumber).filter(Boolean)).size > 1;

        if (hasBatchId) {
          const bMap = new Map();
          patientSessions.forEach(s => {
            const bKey = s.batchId || 'default';
            if (!bMap.has(bKey)) bMap.set(bKey, []);
            bMap.get(bKey).push(s);
          });
          bMap.forEach((sList, bKey) => {
            addSingleGroup(sList, bKey);
          });
        } else if (hasLetterRef) {
          const rMap = new Map();
          patientSessions.forEach(s => {
            const rKey = s.letterRef ? s.letterRef.trim() : 'no_ref';
            if (!rMap.has(rKey)) rMap.set(rKey, []);
            rMap.get(rKey).push(s);
          });
          rMap.forEach((sList, rKey) => {
            chunkAndAddGroups(sList, rKey);
          });
        } else if (hasDistinctCycle) {
          const cMap = new Map();
          patientSessions.forEach(s => {
            const cKey = s.cycleNumber || 1;
            if (!cMap.has(cKey)) cMap.set(cKey, []);
            cMap.get(cKey).push(s);
          });
          const sortedCycleKeys = Array.from(cMap.keys()).sort((a, b) => Number(a) - Number(b));
          sortedCycleKeys.forEach(cKey => {
            addSingleGroup(cMap.get(cKey), `cycle_${cKey}`, cKey);
          });
        } else {
          chunkAndAddGroups(patientSessions, 'pkg');
        }
      });

      // Separate into pending vs settled groups
      const pendingGroups = groupsList.filter(g => !g.sessions.every(s => Boolean(s.isPreSettled)));
      const settledGroups = groupsList.filter(g => g.sessions.every(s => Boolean(s.isPreSettled)));

      // Update badge counts on both tabs
      const badgePending = document.getElementById("badge-hv-pending-count");
      const badgeSettled = document.getElementById("badge-hv-settled-count");
      if (badgePending) badgePending.textContent = toArabicDigits(pendingGroups.length);
      if (badgeSettled) badgeSettled.textContent = toArabicDigits(settledGroups.length);

      // Filter groups by active sub-tab (default: pending)
      const activeStatus = this.activeHomeVisitsStatus || "pending";
      const btnPending = document.getElementById("btn-hv-tab-pending");
      const btnSettled = document.getElementById("btn-hv-tab-settled");
      if (btnPending) btnPending.classList.toggle("active", activeStatus === "pending");
      if (btnSettled) btnSettled.classList.toggle("active", activeStatus === "settled");

      const displayedGroups = (activeStatus === "settled") ? settledGroups : pendingGroups;

      if (displayedGroups.length === 0) {
        const emptyMsg = q
          ? (activeStatus === "settled" ? "لا توجد زيارات منزلية تمت تسويتها مطابقة للبحث." : "لا توجد زيارات منزلية قيد التسوية مطابقة للبحث.")
          : (activeStatus === "settled" ? "لا توجد جوابات زيارات منزلية تمت تسويتها حتى الآن." : "لا توجد جوابات زيارات منزلية قيد التسوية حالياً.");
        const emptySub = activeStatus === "settled"
          ? "الجوابات التي تم تسويتها مع الأطباء ستظهر هنا بأرشيف الحسابات."
          : "يتم تسجيل جوابات الزيارات المنزلية من شاشة المرضى > المستندات > تسجيل جواب زيارات منزلية";
        if (mobileCards) {
          mobileCards.innerHTML = `
            <div class="hero-styled-card" style="text-align: center; padding: 32px 20px; grid-column: 1 / -1;">
              <i class="fa-solid ${activeStatus === "settled" ? "fa-box-archive" : "fa-clock"}" style="font-size: 2rem; color: #cbd5e1; margin-bottom: 10px; display: block;"></i>
              <div style="font-weight: 800; font-size: 1rem; color: var(--text-main); margin-bottom: 4px;">${emptyMsg}</div>
              <div style="font-size: 0.82rem; color: var(--text-muted);">${emptySub}</div>
            </div>
          `;
        }
        return;
      }

      // Render Mobile / Responsive Cards
      if (mobileCards) {
        mobileCards.innerHTML = displayedGroups.map((group) => {
          const sList = group.sessions.sort((a, b) => {
            const dateA = toISODate(a.date) || (a.date || "");
            const dateB = toISODate(b.date) || (b.date || "");
            return dateA.localeCompare(dateB);
          });
          const firstDate = sList[0]?.date || "-";
          const lastDate = sList[sList.length - 1]?.date || "-";
          const dateRange = (firstDate === lastDate) ? toArabicDate(firstDate) : `من ${toArabicDate(firstDate)} إلى ${toArabicDate(lastDate)}`;
          const isPre = sList.every((s) => Boolean(s.isPreSettled));
          const statusBadge = isPre
            ? '<span class="badge" style="background: rgba(100, 116, 139, 0.15); color: #475569; border: 1px solid #cbd5e1; font-weight: 800; font-size: 0.72rem; padding: 2px 7px;"><i class="fa-solid fa-box-archive"></i> مسواة</span>'
            : '<span class="badge badge-warning" style="font-weight: 800; font-size: 0.72rem; padding: 2px 7px;"><i class="fa-solid fa-clock"></i> قيد التسوية</span>';

          const safePid = escapeHTML(group.patientId || "");
          const safeName = escapeHTML(group.patientName || "");
          const safeDoc = escapeHTML(formatDoctorName(group.doctor));
          const cTypeLabel = group.contractType === "indirect" ? "غير مباشر" : "مباشر";

          return `
            <div class="hero-styled-card hero-patient-card home-visit-group-card" data-group-id="${escapeHTML(group.groupId || "")}">
              <!-- 1. Header: Patient Name & Home Avatar on Right, Insurance Capsule on Left -->
              <div class="pc-row-name-company">
                <div class="pc-name-avatar-wrap">
                  <span class="pc-avatar-icon" style="background: rgba(5, 150, 105, 0.12); color: #059669; border: 1px solid rgba(5, 150, 105, 0.25);">
                    <i class="fa-solid fa-house-chimney-medical"></i>
                  </span>
                  <span class="pc-name-title" onclick="app.openPatientClinicalSheet('${safePid}')" title="اضغط لفتح الشيت الطبي">${safeName}</span>
                </div>
                <div class="pc-billing-wrap" style="display: flex; align-items: center; gap: 6px;">
                  <span class="badge" style="background: rgba(5, 150, 105, 0.12); color: #059669; border: 1px solid rgba(5, 150, 105, 0.3); font-weight: 800; font-size: 0.78rem;">${toArabicDigits(group.sessions.length)} زيارات</span>
                  <span class="pc-billing-tag pc-badge-direct" title="${escapeHTML(group.insuranceName)}"><i class="fa-solid fa-file-contract"></i> ${escapeHTML(group.insuranceName)} (${cTypeLabel})</span>
                </div>
              </div>

              <!-- 2. Demographics Line: Doctor, Cycle, Letter Reference & Status -->
              <div class="pc-demographics-line">
                <span class="pc-demo-item"><i class="fa-solid fa-user-doctor text-primary"></i> <span>${safeDoc}</span></span>
                <span class="pc-demo-sep">•</span>
                <span class="pc-demo-item"><i class="fa-solid fa-rotate-right"></i> <span>دورة ${group.cycleNumber || 1}</span></span>
                ${group.letterRef ? `<span class="pc-demo-sep">•</span><span class="pc-demo-item"><span>خطاب #${escapeHTML(group.letterRef)}</span></span>` : ""}
                <span class="pc-demo-sep">•</span>
                <span class="pc-demo-item">${statusBadge}</span>
              </div>

              <!-- 3. Date Range Strip: Clean Condition Box Style -->
              <div class="pc-condition-strip">
                <i class="fa-regular fa-calendar-days" style="color: var(--primary);"></i>
                <span class="pc-condition-text">${dateRange} (${toArabicDigits(group.sessions.length)} زيارات مسجلة)</span>
              </div>

              <!-- 4. Primary Actions (تسوية) if pending -->
              ${(!isPre && canDelete) ? `
                <div class="pc-pill-actions pc-primary-actions" style="margin-top: 2px;">
                  <button type="button" class="btn-pc-pill btn-pc-session btn-settle-hv" style="background: rgba(16, 185, 129, 0.15); border: 1px solid rgba(16, 185, 129, 0.35); color: #10b981; font-weight: 800;" onclick="sessionsManager.settleHomeVisitsGroup('${escapeHTML(group.groupId || "")}', '${safePid}', '${escapeHTML(group.letterRef || "")}', '${safeName}')" title="اعتماد تسوية هذا الجواب مع الطبيب">
                    <i class="fa-solid fa-handshake"></i> <span>اعتماد تسوية الجواب (${toArabicDigits(group.sessions.length)} زيارات)</span>
                  </button>
                </div>
              ` : ""}

              <!-- 5. Utility Actions Row: Sheet, Docs on Right, Delete on Left -->
              <div class="pc-footer-row pc-utility-row">
                <div class="pc-squircle-actions pc-utility-actions">
                  <button type="button" class="btn-pc-squircle btn-pc-sheet" onclick="app.openPatientClinicalSheet('${safePid}')" title="فتح الشيت الطبي وسجل الجلسات">
                    <i class="fa-solid fa-file-waveform"></i>
                  </button>
                  <button type="button" class="btn-pc-squircle btn-pc-docs" onclick="patientsManager.openPatientDocsModal('${safePid}')" title="مستندات وتقارير المريض">
                    <i class="fa-solid fa-file-invoice"></i>
                  </button>
                </div>

                ${canDelete ? `
                  <div class="pc-utility-danger">
                    <button type="button" class="btn-pc-squircle btn-pc-del btn-delete-hv" onclick="sessionsManager.deleteHomeVisitsGroup('${escapeHTML(group.groupId || "")}', '${safePid}', '${escapeHTML(group.letterRef || "")}', '${safeName}')" title="حذف جواب الزيارات بالكامل">
                      <i class="fa-solid fa-trash-can"></i>
                    </button>
                  </div>
                ` : ""}
              </div>
            </div>
          `;
        }).join('');
      }
    } catch (err) {
      console.error('renderHomeVisitsList error:', err);
      if (mobileCards) mobileCards.innerHTML = `<div class="hero-styled-card" style="text-align: center; color: var(--danger); padding: 20px;">تعذر تحميل الزيارات المنزلية: ${escapeHTML(err.message)}</div>`;
    }
  }


  async deleteHomeVisitsGroup(groupIdOrPatientId, patientIdOrRef, letterRefOrName, _patientNameParam) {
    const currentUser = auth.getCurrentUser();
    if (!RolesManager.canDelete(currentUser)) {
      this.app.showAlert('عفواً، حذف الجلسات متاح لإدارة المركز والاستقبال فقط.', 'صلاحية غير كافية', 'warning');
      return;
    }

    let matchingSessions = [];
    let pName = '';
    let refTxt = '';

    const group = this.homeVisitsGroupsMap?.get(groupIdOrPatientId);
    if (group) {
      matchingSessions = group.sessions || [];
      pName = group.patientName || 'المريض';
      const cycleTxt = group.cycleNumber ? ` (دورة ${group.cycleNumber})` : '';
      const lRef = group.letterRef ? ` برقم خطاب (${group.letterRef})` : '';
      refTxt = `${cycleTxt}${lRef}`;
    } else {
      const patientId = groupIdOrPatientId;
      const letterRef = patientIdOrRef;
      const patientName = letterRefOrName;
      matchingSessions = (this.allHomeVisits || []).filter(s => {
        const matchP = patientId ? (s.patientId === patientId) : (s.patientName === patientName);
        const matchRef = letterRef ? (s.letterRef === letterRef) : true;
        return matchP && matchRef;
      });
      pName = patientName || matchingSessions[0]?.patientName || 'المريض';
      refTxt = letterRef ? ` برقم خطاب (${letterRef})` : '';
    }

    if (matchingSessions.length === 0) {
      this.app.showToast('لم يتم العثور على الجلسات لحذفها', 'warning');
      return;
    }

    const count = matchingSessions.length;
    const confirmed = await this.app.showConfirm(
      `هل أنت متأكد من حذف جواب الزيارات المنزلية بالكامل للمريض (${pName})${refTxt}؟\n\nتنبيه: سيتم حذف عدد ${toArabicDigits(count)} زيارة مسجلة لهذا الجواب نهائياً من قاعدة البيانات وسجل الطبيب.`,
      'تأكيد حذف الزيارات المنزلية'
    );

    if (!confirmed) return;

    try {
      const sessionIds = matchingSessions.map(s => s.id);
      const targetPatientId = group?.patientId || matchingSessions[0]?.patientId || (typeof patientIdOrRef === 'string' && patientIdOrRef.length > 5 ? patientIdOrRef : null);

      const batchRes = await db.deleteBatchSessions(sessionIds);
      const batchQueued = Boolean(batchRes && batchRes._queuedOffline);

      await withOfflineStallGuard(db.logAudit('حذف زيارات منزلية', `حذف جواب زيارات منزلية (${toArabicDigits(count)} زيارة) للمريض ${pName}${refTxt}`, currentUser), 800).catch(() => {});
      this.app.showToast(batchQueued ? 'تم الحذف محليا — سيُرسل تلقائيا عند عودة الإنترنت' : `تم بنجاح حذف جواب الزيارات المنزلية (${toArabicDigits(count)} زيارة) للمريض ${pName}`, 'success');

      await this.updateHomeVisitsBadge();
      await this.renderHomeVisitsList();

      if (targetPatientId) {
        try {
          const patientObj = (this.app?.patientsManager?.patients || []).find(x => x.id === targetPatientId) || await db.getPatient(targetPatientId);
          if (patientObj) {
            const allRemaining = (await db.getSessionsForPatient(targetPatientId, false, patientObj?.name || pName)).filter(s => !sessionIds.includes(s.id));
            if (sanitizePatientCycles(patientObj, allRemaining)) {
              const { clinicalSheet: _omitHvSheet, ...patientObjWithoutSheet } = patientObj;
              await db.savePatient(patientObjWithoutSheet, currentUser);
            }
          }
        } catch (_) {}
      }

      if (this.app?.patientsManager && targetPatientId) {
        if (typeof this.app.patientsManager.handleBatchSessionsChange === 'function') {
          this.app.patientsManager.handleBatchSessionsChange('deleted', sessionIds, targetPatientId);
        } else if (this.app.patientsManager.currentSheetPatient?.id === targetPatientId) {
          const removedSet = new Set(sessionIds);
          this.app.patientsManager.currentPatientSessions = (this.app.patientsManager.currentPatientSessions || []).filter(s => !removedSet.has(s.id));
          if (typeof this.app.patientsManager.updatePatientSheetSessionState === 'function') {
            this.app.patientsManager.updatePatientSheetSessionState();
          } else {
            await this.app.patientsManager.openPatientClinicalSheet(targetPatientId);
          }
        }
      }

      if (this.app?.doctorDashboardManager && typeof this.app.doctorDashboardManager.render === 'function') {
        this.app.doctorDashboardManager.render().catch(() => {});
      }
    } catch (err) {
      console.error('deleteHomeVisitsGroup error:', err);
      this.app.showAlert('تعذر حذف الزيارات: ' + err.message, 'خطأ', 'danger');
    }
  }


  async settleHomeVisitsGroup(groupIdOrPatientId, patientIdOrRef, letterRefOrName, _patientNameParam) {
    const currentUser = auth.getCurrentUser();
    if (!RolesManager.canDelete(currentUser)) {
      this.app.showAlert('عفواً، تسوية الجلسات متاحة لإدارة المركز والاستقبال فقط.', 'صلاحية غير كافية', 'warning');
      return;
    }

    let matchingSessions = [];
    let pName = '';
    let refTxt = '';

    const group = this.homeVisitsGroupsMap?.get(groupIdOrPatientId);
    if (group) {
      matchingSessions = (group.sessions || []).filter(s => !s.isPreSettled);
      pName = group.patientName || 'المريض';
      const cycleTxt = group.cycleNumber ? ` (دورة ${group.cycleNumber})` : '';
      const lRef = group.letterRef ? ` برقم خطاب (${group.letterRef})` : '';
      refTxt = `${cycleTxt}${lRef}`;
    } else {
      const patientId = groupIdOrPatientId;
      const letterRef = patientIdOrRef;
      const patientName = letterRefOrName;
      matchingSessions = (this.allHomeVisits || []).filter(s => {
        const matchP = patientId ? (s.patientId === patientId) : (s.patientName === patientName);
        const matchRef = letterRef ? (s.letterRef === letterRef) : true;
        return matchP && matchRef && !s.isPreSettled;
      });
      pName = patientName || matchingSessions[0]?.patientName || 'المريض';
      refTxt = letterRef ? ` برقم خطاب (${letterRef})` : '';
    }

    if (matchingSessions.length === 0) {
      this.app.showToast('جميع زيارات هذا الجواب مسواة بالفعل', 'info');
      return;
    }

    const count = matchingSessions.length;
    const confirmed = await this.app.showConfirm(
      `هل أنت متأكد من اعتماد تسوية جواب الزيارات المنزلية للمريض (${pName})${refTxt}؟\n\nيشمل ذلك اعتماد تسوية عدد ${toArabicDigits(count)} زيارة منزلية لهذا الجواب مع الطبيب المعالج وتحويل حالتها إلى مسواة.`,
      'تأكيد تسوية الزيارات المنزلية'
    );

    if (!confirmed) return;

    try {
      const sessionIds = matchingSessions.map(s => s.id);
      const settleRes = await db.settleBatchSessions(sessionIds, currentUser);
      const settleQueued = Boolean(settleRes && settleRes._queuedOffline);

      await withOfflineStallGuard(db.logAudit('تسوية زيارات منزلية', `اعتماد تسوية جواب زيارات منزلية (${toArabicDigits(count)} زيارة) للمريض ${pName}${refTxt}`, currentUser), 800).catch(() => {});
      this.app.showToast(settleQueued ? 'تمت التسوية محليا — سيُرسل تلقائيا عند عودة الإنترنت' : `تمت تسوية جواب الزيارات المنزلية (${toArabicDigits(count)} زيارة) للمريض ${pName} بنجاح`, 'success');

      await this.updateHomeVisitsBadge();
      await this.renderHomeVisitsList();

      if (this.app?.doctorDashboardManager && typeof this.app.doctorDashboardManager.render === 'function') {
        this.app.doctorDashboardManager.render().catch(() => {});
      }
    } catch (err) {
      console.error('settleHomeVisitsGroup error:', err);
      this.app.showAlert('تعذر إتمام التسوية: ' + err.message, 'خطأ', 'danger');
    }
  }

}
