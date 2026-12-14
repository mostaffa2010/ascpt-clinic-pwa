
import { db } from './db.js';
import { auth } from './auth.js';
import { RolesManager } from './roles.js';
import {
  escapeHTML,
  cleanDoctorName,
  formatDoctorName,
  initStackDeck,
  isDoctorOnDuty,
  toArabicDigits,
  toArabicDate,
  formatArabicNumber,
  formatCurrencyArabic,
  isDoctorExamining,
  isDoctorMatch,
  getCleanSessionNotes
} from './utils.js';

/**
 * Builds the rows of the daily sessions & examinations statement (one merged row per
 * patient). This is the single source of truth for both places that show the statement:
 * the A4 printed daily report (#finance-report-tbody) and the desktop-only copy under the
 * doctors cards (#finance-report-screen-tbody). Columns, merging rules and the ordering
 * must never be duplicated outside this function.
 * @param {Array<Object>} sessions Sessions of the report day, already filtered.
 * @returns {string} The <tr> rows HTML, or an empty string when there is nothing to show.
 */
export function buildDailyReportRowsHTML(sessions) {
  const list = Array.isArray(sessions) ? sessions : [];
  if (list.length === 0) return '';

  // Group sessions and examinations by patient to merge if patient had both on the same day
  const patientSessionsMap = new Map();
  list.forEach(s => {
    if (s.status === 'cancelled') return;
    const key = s.patientId ? ('id_' + String(s.patientId).trim()) : ('name_' + (s.patientName || '').trim());
    if (!patientSessionsMap.has(key)) {
      patientSessionsMap.set(key, []);
    }
    patientSessionsMap.get(key).push(s);
  });

  // Sort patients chronologically by arrival time (earliest arrival first)
  const sortedPatientEntries = Array.from(patientSessionsMap.values()).sort((itemsA, itemsB) => {
    const timeA = itemsA.reduce((min, s) => {
      const t = s.createdAt || s.recordedAt || s.time || '';
      return (!min || (t && t < min)) ? t : min;
    }, '');
    const timeB = itemsB.reduce((min, s) => {
      const t = s.createdAt || s.recordedAt || s.time || '';
      return (!min || (t && t < min)) ? t : min;
    }, '');
    return timeA.localeCompare(timeB);
  });

  const rowsHTML = [];
  let rowIdx = 1;

  sortedPatientEntries.forEach((items) => {
    const first = items[0];
    const patientName = first.patientName || 'مريض';

    // Doctors
    const docNames = Array.from(new Set(items.map(s => s.doctor).filter(Boolean)));
    const doctorText = docNames.join(' • ') || 'طبيب المركز';

    // Body parts treated
    const partsSet = new Set();
    items.forEach(s => {
      if (Array.isArray(s.bodyParts)) {
        s.bodyParts.forEach(p => { if (p) partsSet.add(p.trim()); });
      } else if (typeof s.bodyParts === 'string' && s.bodyParts.trim()) {
        s.bodyParts.split(/[,،]/).forEach(p => { if (p.trim()) partsSet.add(p.trim()); });
      } else if (s.affectedArea) {
        s.affectedArea.split(/[,،]/).forEach(p => { if (p.trim()) partsSet.add(p.trim()); });
      }
    });

    // Action Type: session, examination, or merged "جلسة وكشف"
    const hasExam = items.some(s => s.entryType === 'examination');
    const hasSession = items.some(s => s.entryType === 'session' || !s.entryType);
    let actionType = 'جلسة';
    if (hasSession && hasExam) {
      actionType = 'جلسة وكشف';
    } else if (hasExam) {
      actionType = 'كشف';
    } else if (items.length > 1) {
      actionType = 'جلسة (' + toArabicDigits(items.length) + ')';
    } else {
      actionType = 'جلسة';
    }

    const treatedBodyParts = partsSet.size > 0
      ? Array.from(partsSet).join('، ')
      : (hasExam && !hasSession ? 'فحص سريري' : 'عام');

    // Insurance Company (company name or "-" for cash)
    const isInsurance = items.some(s => s.payType === 'insurance' || s.contractType === 'direct' || s.contractType === 'indirect');
    let companyName = '-';
    if (isInsurance) {
      const matchedItem = items.find(s => s.insuranceName);
      companyName = (matchedItem && matchedItem.insuranceName) ? matchedItem.insuranceName : 'تأمين';
    }

    // Total Amount Paid (numeric only without "ج.م")
    const totalPaid = items.reduce((acc, curr) => acc + (parseFloat(curr.amountPaid) || 0), 0);
    const amountDisplay = totalPaid === 0 ? '0' : formatArabicNumber(totalPaid);

    rowsHTML.push(
      '<tr>' +
        '<td class="col-session-idx" style="text-align: center;">' + toArabicDigits(rowIdx++) + '</td>' +
        '<td class="col-session-patient">' + escapeHTML(patientName) + '</td>' +
        '<td class="col-session-treated">' + escapeHTML(treatedBodyParts) + '</td>' +
        '<td class="col-session-doctor">' + escapeHTML(doctorText) + '</td>' +
        '<td class="col-session-company" style="text-align: center;">' + escapeHTML(companyName) + '</td>' +
        '<td class="col-session-action" style="text-align: center;">' + escapeHTML(actionType) + '</td>' +
        '<td class="col-session-amount" style="text-align: center; font-weight: 900; font-size: 10.5pt;">' + amountDisplay + '</td>' +
      '</tr>'
    );
  });

  return rowsHTML.join('');
}

export class FinanceDailyManager {
  constructor(financeManager) {
    this.financeManager = financeManager;
    this.app = financeManager?.app || window.app;
  }

  get currentDate() { return this.financeManager?.currentDate || ''; }
  get selectedDoctor() { return this.financeManager?.selectedDoctor || 'all'; }
  initStackDeck(p) { initStackDeck(p); }
  loadAdminDashboardAnalytics() { return this.financeManager.loadAdminDashboardAnalytics(); }
  async loadDailyReport() {
    const rawSessions = await db.getSessions(this.currentDate);
    // Exclude home visits and cancelled sessions strictly so Daily Report & Dashboard match Sessions & Monthly Report
    const allSessions = (rawSessions || []).filter(s =>
      s.status !== 'cancelled' &&
      !s.isHomeVisit &&
      s.visitType !== 'home'
    );
    const allExpenses = await db.getExpenses(this.currentDate);
    const doctorObjects = await db.getDoctorsList();

        const allPatients = (db._patientsCache && Array.isArray(db._patientsCache) && db._patientsCache.length > 0)
          ? db._patientsCache
          : ((typeof db.getPatients === 'function') ? await db.getPatients() : []);

    // All active doctors & clinic director who conducted sessions or are on duty today
    const sessionDocNames = allSessions.map(s => s.doctor).filter(Boolean);
    const activeDailyDoctorObjects = doctorObjects.filter(d => {
      const hasSessionsToday = allSessions.some(s =>
        (s.doctor && (s.doctor.trim() === d.name.trim() || cleanDoctorName(s.doctor) === cleanDoctorName(d.name))) ||
        (s.doctorUid && s.doctorUid === d.uid)
      );
      const onDuty = isDoctorOnDuty(d.shift, this.currentDate);
      return hasSessionsToday || onDuty;
    });

    const doctorNamesSet = new Set(activeDailyDoctorObjects.map(d => d.name));
    sessionDocNames.forEach(name => {
      const trimmed = name.trim().replace(/\s+/g, ' ');
      const alreadyHas = Array.from(doctorNamesSet).some(d =>
        d === trimmed || cleanDoctorName(d) === cleanDoctorName(trimmed)
      );
      if (!alreadyHas) {
        doctorNamesSet.add(trimmed);
      }
    });

    const doctors = Array.from(doctorNamesSet);

    let filteredSessions = allSessions;
    if (this.selectedDoctor !== 'all') {
      filteredSessions = allSessions.filter(s => s.doctor === this.selectedDoctor);
    }

    const todaySettlements = await db.getInsuranceSettlements(this.currentDate, null);
    const totalPatients = filteredSessions.length;
    const totalSessionsCash = filteredSessions.reduce((acc, curr) => acc + (parseFloat(curr.amountPaid) || 0), 0);
    const totalClinicSessionsCash = allSessions.reduce((acc, curr) => acc + (parseFloat(curr.amountPaid) || 0), 0);
    const cashSettlements = todaySettlements.filter(s => s.paymentMethod === 'cash').reduce((acc, s) => acc + (parseFloat(s.netAmount) || 0), 0);
    const bankSettlements = todaySettlements.filter(s => s.paymentMethod !== 'cash').reduce((acc, s) => acc + (parseFloat(s.netAmount) || 0), 0);
    const totalDrawerCash = totalSessionsCash + cashSettlements;
    const totalClinicDrawerCash = totalClinicSessionsCash + cashSettlements;
    const totalExpenses = allExpenses.reduce((acc, curr) => acc + (parseFloat(curr.amount) || 0), 0);
    const netCash = totalDrawerCash - totalExpenses;

    // Print-only totals (v1.1.32): a total row under the expenses table and a totals line
    // above the signature block. Both are hidden on screen (index.html) and appear only in
    // the daily printed report, so nothing else on the page moves.
    const expTfoot = document.getElementById('finance-expenses-tfoot');
    if (expTfoot) {
      expTfoot.innerHTML = allExpenses.length > 0 ? `
        <tr>
          <td class="col-expense-title">إجمالي المصروفات</td>
          <td class="col-expense-amount">${formatArabicNumber(totalExpenses)}</td>
          <td class="col-expense-meta"></td>
          <td class="col-expense-meta"></td>
          <td class="no-print"></td>
        </tr>
      ` : '';
    }
    const setPrintTotal = (id, value) => {
      const el = document.getElementById(id);
      if (el) el.textContent = `${formatArabicNumber(value)} ج.م`;
    };
    setPrintTotal('print-daily-totals-income', totalDrawerCash);
    setPrintTotal('print-daily-totals-expenses', totalExpenses);
    setPrintTotal('print-daily-totals-net', netCash);

    const docCounts = {};
    allSessions.forEach(s => { docCounts[s.doctor] = (docCounts[s.doctor] || 0) + 1; });

    // Update KPI UI
    document.getElementById('rep-total-patients').textContent = toArabicDigits(totalPatients);
    document.getElementById('rep-total-cash').textContent = `${formatCurrencyArabic(totalDrawerCash)}`;
    document.getElementById('rep-total-expenses').textContent = `${formatCurrencyArabic(totalExpenses)}`;

    // Render Today Insurance Settlements
    const dailySetCard = document.getElementById('finance-daily-settlements-card');
    const dailySetBadge = document.getElementById('daily-settlements-total-badge');

    if (dailySetCard) {
      if (todaySettlements.length > 0) {
        dailySetCard.style.display = 'block';
        const totalNet = todaySettlements.reduce((acc, s) => acc + (parseFloat(s.netAmount) || 0), 0);
        if (dailySetBadge) {
          dailySetBadge.textContent = `صافي: ${formatCurrencyArabic(totalNet)} ${bankSettlements > 0 ? `(بنكي: ${formatCurrencyArabic(bankSettlements)})` : ''}`;
        }
        const canDel = RolesManager.canDeleteFinance(auth.getCurrentUser());

        const dailySetMob = document.getElementById('daily-settlements-mobile-cards');
        if (dailySetMob) {
          dailySetMob.innerHTML = todaySettlements.map(s => {
            const safeComp = escapeHTML(s.companyName);
            const safePeriod = escapeHTML(s.claimPeriod || '-');
            const gross = formatArabicNumber(s.grossAmount || 0);
            const ded = parseFloat(s.deductions) || 0;
            const net = formatArabicNumber(s.netAmount || 0);
            const isCash = s.paymentMethod === 'cash';
            const payBadge = isCash
              ? `<span class="badge badge-cash"><i class="fa-solid fa-money-bill-wave"></i> نقداً بالدرج</span>`
              : `<span class="badge badge-direct"><i class="fa-solid fa-building-columns"></i> تحويل بنكي</span>`;

            return `
              <div class="hero-styled-card fin-settlement-card">
                <div class="hsc-top">
                  <div class="hsc-patient-meta">
                    <div class="hsc-avatar fin-settlement-avatar">
                      <i class="fa-solid fa-file-invoice-dollar"></i>
                    </div>
                    <div class="hsc-name-box">
                      <span class="hsc-patient-name">${safeComp}</span>
                      <span class="hsc-doc-sub"><i class="fa-regular fa-calendar"></i> ${safePeriod}</span>
                    </div>
                  </div>
                  <div class="hsc-amount-box">
                    <span class="hsc-amount-val fin-settlement-amount-val">${net} <small>ج.م</small></span>
                  </div>
                </div>

                <div class="hsc-badges-row">
                  ${payBadge}
                  ${ded > 0 ? `<span class="badge badge-danger"><i class="fa-solid fa-tag"></i> خصم: ${formatArabicNumber(ded)} ج.م</span>` : ''}
                </div>

                <div class="hsc-divider"></div>

                <div class="fin-settlement-meta-row">
                  <div>الأصلي: <strong>${gross} ج.م</strong> • المسجل: ${escapeHTML(s.recordedBy || '-')}</div>
                  ${canDel ? `
                    <button type="button" class="btn btn-outline btn-sm btn-delete-record btn-delete-settlement" data-settlement-id="${s.id}">
                      <i class="fa-solid fa-trash"></i> حذف
                    </button>
                  ` : ''}
                </div>
              </div>
            `;
          }).join('');
        }
      } else {
        dailySetCard.style.display = 'none';
      }
    }
    
    const netCashEl = document.getElementById('rep-net-cash');
    if (netCashEl) {
      netCashEl.textContent = `${formatCurrencyArabic(netCash)}`;
      netCashEl.style.color = netCash >= 0 ? 'var(--success)' : 'var(--danger)';
    }

    // Cash Safe Drawer Glance Card Update
    const drawerCashEl = document.getElementById('drawer-net-cash-display');
    const drawerBreakdownEl = document.getElementById('drawer-calc-breakdown');
    if (drawerCashEl) {
      drawerCashEl.textContent = `${formatCurrencyArabic(netCash)}`;
      drawerCashEl.style.color = netCash >= 0 ? 'var(--success)' : 'var(--danger)';
    }
    if (drawerBreakdownEl) {
      drawerBreakdownEl.textContent = `المقبوضات النقدية (${formatCurrencyArabic(totalDrawerCash)}) − المصروفات (${formatCurrencyArabic(totalExpenses)})`;
    // Check & Render Cash Handoff Status
    try {
      const handoff = await db.getCashHandoff(this.currentDate);
      const statusEl = document.getElementById('drawer-handoff-status');
      const btnHandoff = document.getElementById('btn-confirm-cash-handoff');
      if (statusEl) {
        if (handoff) {
          const displayNet = handoff.netCash || netCash;
          const displayBy = escapeHTML(handoff.handedBy || 'الاستقبال');
          statusEl.innerHTML = '<span class="badge badge-success badge-drawer-status"><i class="fa-solid fa-circle-check"></i><span>تم تسليم العهدة: ' + displayNet + ' ج.م بواسطة ' + displayBy + ' (' + escapeHTML(handoff.time || '') + ')</span></span>';
          if (btnHandoff) {
            btnHandoff.innerHTML = '<i class="fa-solid fa-check-double"></i> <span>تم التسليم (تحديث)</span>';
          }
        } else {
          statusEl.innerHTML = '<span class="drawer-status-open-text"><i class="fa-regular fa-clock"></i><span>لم يتم تسليم نقدية اليوم بعد</span></span>';
          if (btnHandoff) {
            btnHandoff.innerHTML = '<i class="fa-solid fa-hand-holding-dollar"></i> <span>تأكيد تسليم النقدية</span>';
          }
        }
      }
    } catch (_) {}
    }

    // Dynamic Doctor Filter
    const docFilter = document.getElementById('finance-doctor-filter');
    if (docFilter) {
      const currentVal = docFilter.value;
      docFilter.innerHTML = '<option value="all">كل الأطباء</option>' + 
        doctors.map(d => `<option value="${escapeHTML(d)}">${escapeHTML(formatDoctorName(d))}</option>`).join('');
      if (doctors.includes(currentVal) || currentVal === 'all') {
        docFilter.value = currentVal;
      }
    }

    const dailyProgramsHeader = document.getElementById('daily-report-programs-header');
    if (dailyProgramsHeader) dailyProgramsHeader.textContent = `البرنامج`;

    // Doctors Breakdown Table (Daily Desktop & Print - Unified with Monthly Table)
    const patientMap = new Map();
    allPatients.forEach(p => {
      if (p.id) patientMap.set(p.id, p);
      if (p.name) patientMap.set(p.name.trim(), p);
    });
    const docDailyTbody = document.getElementById('daily-doctors-tbody');
    if (docDailyTbody) {
      if (doctors.length === 0) {
        docDailyTbody.innerHTML = '<tr><td colspan="4" class="expenses-table-empty-cell">لا توجد جلسات أو أطباء مسجلين لهذا اليوم.</td></tr>';
      } else {
        const doctorStats = doctors.map(doc => {
          const docObj = (doctorObjects || []).find(d => isDoctorMatch(d, null, doc));
          const docSessions = allSessions.filter(s => isDoctorMatch(s, docObj?.uid, doc));

          const isExaminingDoc = isDoctorExamining(doc, docObj);

          const sessionsCount = docSessions.filter(s => {
            if (s.entryType === 'examination') return !isExaminingDoc;
            return true;
          }).reduce((acc, s) => acc + (s.bodyPartsCount || (Array.isArray(s.bodyParts) && s.bodyParts.length) || 1), 0);
          const examsCount = isExaminingDoc ? docSessions.filter(s => s.entryType === 'examination').length : 0;

          const cashPatientIds = new Set(docSessions.filter(s => s.payType === 'cash').map(s => s.patientId || s.patientName));
          const insPatientIds = new Set(docSessions.filter(s => s.payType !== 'cash').map(s => s.patientId || s.patientName));
          const cashPatients = cashPatientIds.size;
          const insPatients = insPatientIds.size;

          const programCounts = new Map();
          docSessions.forEach(s => {
            if (s.entryType === 'examination' && isExaminingDoc) return;
            const count = s.bodyPartsCount || (Array.isArray(s.bodyParts) && s.bodyParts.length) || 1;
            const patient = patientMap.get(s.patientId) || patientMap.get((s.patientName || '').trim());
            const programId = db.resolveSessionProgram(s, patient);
            programCounts.set(programId, (programCounts.get(programId) || 0) + count);
          });
          const programSummary = Array.from(programCounts.entries()).map(([programId, count]) => {
            const program = db.getClinicalProgramById(programId);
            const label = program?.name || program?.shortName || programId;
            return `${escapeHTML(label)}: ${toArabicDigits(count)}`;
          }).join(' • ');

          return {
            doc,
            formattedDoc: formatDoctorName(doc),
            sessionsCount,
            examsCount,
            cashPatients,
            insPatients,
            programSummary
          };
        });

        docDailyTbody.innerHTML = doctorStats.map(stat => `
          <tr>
            <td class="col-session-doctor" style="border: 1px solid #333333 !important; padding: 4.5px 6px !important; line-height: 1.25 !important; vertical-align: middle !important; word-break: break-word !important; color: #000000 !important; font-weight: 700 !important; font-size: 8.5pt !important; text-align: right !important;">
              <i class="fa-solid fa-user-doctor text-primary ms-1"></i> ${escapeHTML(stat.formattedDoc)}
            </td>
            <td class="col-center-bold" style="border: 1px solid #333333 !important; padding: 4.5px 4px !important; line-height: 1.25 !important; vertical-align: middle !important; word-break: break-word !important; color: #000000 !important; font-weight: 700 !important; font-size: 8.5pt !important; text-align: center !important;">
              <bdi dir="rtl">${toArabicDigits(stat.sessionsCount)} / ${toArabicDigits(stat.examsCount)}</bdi>
            </td>
            <td class="col-center-bold" style="border: 1px solid #333333 !important; padding: 4.5px 4px !important; line-height: 1.25 !important; vertical-align: middle !important; word-break: break-word !important; color: #000000 !important; font-weight: 700 !important; font-size: 8.5pt !important; text-align: center !important;">
              <bdi dir="rtl">${toArabicDigits(stat.cashPatients)} / ${toArabicDigits(stat.insPatients)}</bdi>
            </td>
            <td class="col-center-bold" style="border: 1px solid #333333 !important; padding: 4.5px 4px !important; line-height: 1.25 !important; vertical-align: middle !important; word-break: break-word !important; color: #000000 !important; font-weight: 700 !important; font-size: 8.5pt !important; text-align: center !important;">
              <bdi dir="rtl">${stat.programSummary || '-'}</bdi>
            </td>
          </tr>
        `).join('');
      }
    }

    // Doctors Breakdown Stack Deck (Mobile)
    const dailyDocDeck = document.getElementById('daily-doctors-mobile-deck');
    if (dailyDocDeck) {
      if (doctors.length === 0) {
        dailyDocDeck.innerHTML = `<div class="fin-doc-deck-empty">لا توجد بيانات أطباء مسجلة لهذا اليوم.</div>`;
      } else {
        dailyDocDeck.style.display = 'block';
        dailyDocDeck.style.display = 'block';
        const cardsHTML = doctors.map((doc, index) => {
          const cleanDoc = cleanDoctorName(doc);
          const docObj = (doctorObjects || []).find(d => isDoctorMatch(d, null, doc));
          const docSessions = allSessions.filter(s => isDoctorMatch(s, docObj?.uid, doc));
          const patientCount = docSessions.length;
          const creditedSessions = docSessions.reduce((acc, s) => {
            if (s.entryType === 'examination') return acc + 1;
            return acc + (s.bodyPartsCount || 1);
          }, 0);

          let programCounts = new Map();
          let examCount = 0;

          docSessions.forEach(s => {
            if (s.entryType === 'examination') {
              examCount++;
              return;
            }
            const count = s.bodyPartsCount || 1;
            const patient = patientMap.get(s.patientId) || patientMap.get((s.patientName || '').trim());
            const programId = db.resolveSessionProgram(s, patient);
            programCounts.set(programId, (programCounts.get(programId) || 0) + count);
          });

          const programSummary = Array.from(programCounts.entries()).map(([programId, count]) => {
            const program = db.getClinicalProgramById(programId);
            const label = program?.name || program?.shortName || programId;
            return `${escapeHTML(label)}: ${toArabicDigits(count)}`;
          }).join(' • ');
          const safeDoc = escapeHTML(cleanDoc);
          const totalDailyPatients = allSessions.length;
          const pct = totalDailyPatients > 0 ? ((patientCount / totalDailyPatients) * 100).toFixed(1) : 0;

          return `
            <div class="hero-styled-card doc-stack-card ${index === 0 ? 'is-active-card' : 'is-peeking-card'}" data-stack-index="${index}">
              <div class="doc-stack-top-row">
                <div class="doc-stack-doc-info">
                  <div class="hsc-avatar doc-stack-avatar">
                    <i class="fa-solid fa-user-doctor"></i>
                  </div>
                  <div>
                    <div class="doc-stack-doc-name">د. ${safeDoc}</div>
                    <div class="doc-stack-doc-sub">إحصائية اليوم</div>
                  </div>
                </div>
                <span class="badge badge-primary doc-stack-badge-pill">
                  ${toArabicDigits(patientCount)} مريض
                </span>
              </div>
              <div class="hsc-divider"></div>
              <div class="doc-stack-stats-grid">
                <div class="doc-stack-stat-box">
                  <div class="doc-stack-stat-label">الجلسات المحتسبة</div>
                  <div class="doc-stack-stat-val">${toArabicDigits(creditedSessions)} جلسة</div>
                </div>
                <div class="doc-stack-stat-box">
                  <div class="doc-stack-stat-label">نوع الجلسات</div>
                  <div class="doc-stack-types-val">
                    <span class="text-primary">${programSummary || '-'}</span>${examCount > 0 ? ` • <span class="text-muted">كشف: ${toArabicDigits(examCount)}</span>` : ''}
                  </div>
                </div>
              </div>
              <div class="doc-stack-progress-track">
                <div class="doc-stack-progress-bar" style="width: ${pct}%;"></div>
              </div>
            </div>
          `;
        }).join('');

        const dotsHTML = doctors.map((_, i) => `<span class="doc-dot ${i === 0 ? 'active' : ''}" data-dot-index="${i}"></span>`).join('');

        dailyDocDeck.innerHTML = `
          <div class="doc-stack-wrapper">
            <div class="doc-stack-header-bar">
              <span class="doc-stack-header-title">
                <i class="fa-solid fa-user-doctor text-primary ms-1"></i> ${toArabicDigits(doctors.length)} أطباء بالمركز
              </span>
              <div class="doc-stack-header-actions">
                ${doctors.length > 1 ? `
                  <span id="daily-doc-stack-counter" class="doc-stack-counter">1 من ${toArabicDigits(doctors.length)}</span>
                  <button type="button" class="btn btn-outline btn-sm btn-doc-stack-toggle" id="btn-toggle-daily-doc-stack" title="تبديل بين التراكم والقائمة">
                    <i class="fa-solid fa-list" id="icon-daily-doc-stack-toggle"></i>
                  </button>
                ` : ''}
              </div>
            </div>
            <div class="doc-stack-container" id="daily-doc-stack-container">
              ${cardsHTML}
            </div>
            ${doctors.length > 1 ? `
              <div class="doc-stack-nav-bar" id="daily-doc-stack-nav-bar">
                <button type="button" class="doc-stack-nav-btn" id="btn-daily-doc-stack-prev">
                  <i class="fa-solid fa-chevron-right"></i> السابق
                </button>
                <div class="doc-stack-dots" id="daily-doc-stack-dots">
                  ${dotsHTML}
                </div>
                <button type="button" class="doc-stack-nav-btn" id="btn-daily-doc-stack-next">
                  التالي <i class="fa-solid fa-chevron-left"></i>
                </button>
              </div>
            ` : ''}
          </div>
        `;

        this.initStackDeck('daily-doc-stack');
      }
    }

    // Render Daily Sessions & Examinations Table for Print Sheet (Single-Row Merged per Patient)
    const reportTbody = document.getElementById('finance-report-tbody');
    if (reportTbody) {
      if (allSessions.length === 0) {
        reportTbody.innerHTML = '<tr><td colspan="7" class="daily-sessions-empty-cell">لا توجد جلسات أو كشوفات مسجلة لهذا اليوم.</td></tr>';
      } else {
        reportTbody.innerHTML = buildDailyReportRowsHTML(allSessions);
      }
    }

    // Same statement on the desktop screen (css/views/finance.css shows it from 992px up).
    // Built by the same function, but from the doctor-filtered sessions so it follows the
    // daily report filters. Hidden whenever the day has no rows.
    const reportScreenCard = document.getElementById('card-finance-report-sessions-screen');
    const reportScreenTbody = document.getElementById('finance-report-screen-tbody');
    if (reportScreenCard && reportScreenTbody) {
      const screenRowsHTML = buildDailyReportRowsHTML(filteredSessions);
      reportScreenTbody.innerHTML = screenRowsHTML;
      reportScreenCard.classList.toggle('is-visible', screenRowsHTML !== '');
    }

    // Daily Expenses Table (Desktop & Print)
    const expCard = document.getElementById('card-finance-daily-expenses');
    if (expCard) {
      if (allExpenses.length === 0) {
        expCard.style.setProperty('display', 'none', 'important');
      } else {
        expCard.style.removeProperty('display');
      }
    }
    const expTbody = document.getElementById('finance-expenses-tbody');
    if (expTbody) {
      if (allExpenses.length === 0) {
        expTbody.innerHTML = `
          <tr>
            <td colspan="4" class="expenses-table-empty-cell">
              <i class="fa-solid fa-receipt expenses-empty-icon"></i>
              <div class="expenses-empty-title">لا توجد مصروفات مسجلة لهذا اليوم</div>
              <div class="expenses-empty-subtitle">جميع بنود الصرف والخزينة اليومية مستقرة</div>
            </td>
          </tr>
        `;
      } else {
        expTbody.innerHTML = allExpenses.map(e => `
          <tr>
            <td class="col-expense-title">${escapeHTML(e.title)}</td>
            <td class="col-expense-amount">${formatArabicNumber(parseFloat(e.amount) || 0)}</td>
            <td class="col-expense-meta">${escapeHTML(e.recordedBy)}</td>
            <td class="col-expense-meta">${toArabicDigits(e.time)}</td>
            <td class="no-print">
              ${RolesManager.canDelete(auth.getCurrentUser()) ? `
                <button type="button" class="btn btn-outline btn-sm btn-delete-record btn-delete-expense" data-expense-id="${e.id}" title="حذف">
                  <i class="fa-solid fa-trash"></i>
                </button>
              ` : '-'}
            </td>
          </tr>
        `).join('');
      }
    }

    // Daily Expenses Mobile Cards (Compact List)
    const expensesMob = document.getElementById('finance-expenses-mobile-cards');
    if (expensesMob) {
      if (allExpenses.length === 0) {
        expensesMob.innerHTML = `
          <div class="expenses-mobile-empty-card">
            <i class="fa-solid fa-receipt expenses-empty-icon"></i>
            <div class="expenses-empty-title">لا توجد مصروفات مسجلة لهذا اليوم</div>
            <div class="expenses-empty-hint">يمكنك تسجيل مصروف جديد بالضغط على زر "تسجيل مصروف" بالأعلى</div>
          </div>
        `;
      } else {
        const canDel = RolesManager.canDelete(auth.getCurrentUser());
        const hasMoreExp = allExpenses.length > 5;
        expensesMob.innerHTML = `
          <div class="expenses-compact-list">
            <div class="expenses-header-summary">
              <span><i class="fa-solid fa-receipt"></i> ${toArabicDigits(allExpenses.length)} مصروفات</span>
              <span class="expenses-total-amount">${formatCurrencyArabic(totalExpenses)}</span>
            </div>
            <div class="expenses-scroll-wrapper">
              ${allExpenses.map((e, idx) => `
                <div class="expense-row-item ${idx >= 5 ? 'expense-item-collapsed d-none' : ''}">
                  <div class="expense-row-right">
                    <div class="expense-avatar-icon">
                      <i class="fa-solid fa-receipt"></i>
                    </div>
                    <div class="expense-text-meta">
                      <div class="expense-title-text">${escapeHTML(e.title)}</div>
                      <div class="expense-sub-text">
                        <span><i class="fa-regular fa-clock"></i> ${escapeHTML(toArabicDigits(e.time || ''))}</span>
                        <span>•</span>
                        <span><i class="fa-regular fa-user"></i> ${escapeHTML(e.recordedBy || 'المسؤول')}</span>
                      </div>
                    </div>
                  </div>
                  <div class="expense-row-left">
                    <div class="expense-amount-badge">
                      -${formatArabicNumber(parseFloat(e.amount) || 0)} <small>ج.م</small>
                    </div>
                    ${canDel ? `
                      <button type="button" class="btn-delete-expense-compact btn-delete-expense" data-expense-id="${e.id}" title="حذف المصروف">
                        <i class="fa-solid fa-trash"></i>
                      </button>
                    ` : ''}
                  </div>
                </div>
              `).join('')}
            </div>
            ${hasMoreExp ? `
              <button type="button" class="btn-toggle-expenses-more" data-expanded="false">
                <span>عرض باقي المصروفات (${toArabicDigits(allExpenses.length - 5)}+)</span>
                <i class="fa-solid fa-chevron-down"></i>
              </button>
            ` : ''}
          </div>
        `;

        if (hasMoreExp) {
          expensesMob.querySelector('.btn-toggle-expenses-more')?.addEventListener('click', (ev) => {
            const btn = ev.currentTarget;
            const isExp = btn.getAttribute('data-expanded') === 'true';
            const hiddenRows = expensesMob.querySelectorAll('.expense-item-collapsed');
            if (isExp) {
              hiddenRows.forEach(r => r.classList.add('d-none'));
              btn.setAttribute('data-expanded', 'false');
              btn.innerHTML = `<span>عرض باقي المصروفات (${toArabicDigits(allExpenses.length - 5)}+)</span> <i class="fa-solid fa-chevron-down"></i>`;
            } else {
              hiddenRows.forEach(r => r.classList.remove('d-none'));
              btn.setAttribute('data-expanded', 'true');
              btn.innerHTML = `<span>عرض أقل</span> <i class="fa-solid fa-chevron-up"></i>`;
            }
          });
        }
      }
    }

    // Dashboard Stats update
    const dashPatients = document.getElementById('stat-patients-today');
    const dashCash = document.getElementById('stat-cash-today');
    const dashInsurance = document.getElementById('stat-insurance-count');
    const dashExpenses = document.getElementById('stat-expenses-today');

    if (dashPatients) dashPatients.textContent = toArabicDigits(allSessions.length);
    if (dashCash) dashCash.textContent = formatCurrencyArabic(totalClinicDrawerCash);
    if (dashInsurance) dashInsurance.textContent = `${toArabicDigits(allSessions.filter(s => s.payType === 'insurance').length)} حالات`;
    if (dashExpenses) dashExpenses.textContent = formatCurrencyArabic(totalExpenses);

    const dashMobileCards = document.getElementById('dashboard-recent-mobile-cards');
    if (dashMobileCards) {
      // Sort newest recorded sessions first
      const sortedSessions = [...allSessions].sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
      const recent = sortedSessions.slice(0, 5);
      if (recent.length === 0) {
        dashMobileCards.innerHTML = `<div class="empty-state-card"><i class="fa-regular fa-calendar-xmark"></i> لا توجد جلسات مسجلة اليوم.</div>`;
      } else {
        const patientsList = window.patientsManager?.patients || [];
        const patientsMap = new Map(patientsList.map(p => [p.id, p]));

        dashMobileCards.innerHTML = recent.map(s => {
          const safeId = escapeHTML(s.id);
          const safePid = escapeHTML(s.patientId || '');
          const safePatient = escapeHTML(s.patientName);
          const safeDoc = escapeHTML((s.doctor || '').replace(/^د\.\s*/, ''));
          const safeIns = escapeHTML(s.insuranceName || 'تعاقد');
          const safeAmount = formatArabicNumber(s.amountPaid);
          const safeRecAt = escapeHTML(toArabicDigits(s.recordedAt || ''));
          const isExam = (s.entryType === 'examination');

          const pObj = patientsMap.get(s.patientId);
          const isFemale = pObj?.gender === 'female';
          const genderIcon = isFemale ? 'fa-solid fa-venus' : (pObj?.gender === 'male' ? 'fa-solid fa-mars' : 'fa-solid fa-user-injured');
          const avatarClass = isFemale ? 'female' : (pObj?.gender === 'male' ? 'male' : '');

          let billingBadge = '';
          if (isExam) {
            const isCashExam = (s.examType === 'cash' || s.payType === 'cash');
            billingBadge = isCashExam
              ? `<span class="pc-billing-tag pc-badge-cash"><i class="fa-solid fa-money-bill-wave"></i> نقدي</span>`
              : `<span class="pc-billing-tag pc-badge-direct" title="${safeIns}"><i class="fa-solid fa-file-contract"></i> كشف ${safeIns}</span>`;
          } else {
            if (s.payType === 'cash') {
              billingBadge = `<span class="pc-billing-tag pc-badge-cash"><i class="fa-solid fa-money-bill-wave"></i> نقدي</span>`;
            } else if (s.contractType === 'direct') {
              billingBadge = `<span class="pc-billing-tag pc-badge-direct" title="${safeIns}"><i class="fa-solid fa-file-contract"></i> ${safeIns}</span>`;
            } else {
              billingBadge = `<span class="pc-billing-tag pc-badge-indirect" title="${safeIns}"><i class="fa-solid fa-handshake"></i> ${safeIns}</span>`;
            }
          }

          const partsCount = s.bodyPartsCount || (Array.isArray(s.bodyParts) ? s.bodyParts.length : 1);
          const safeCount = isExam
            ? '<span style="color: var(--primary); font-weight: 700;"><i class="fa-solid fa-stethoscope"></i> كشف</span>'
            : `<span><i class="fa-solid fa-bone text-primary"></i> ${toArabicDigits(partsCount)} أعضاء</span>`;

          const safeParts = Array.isArray(s.bodyParts)
            ? s.bodyParts.map(b => escapeHTML(b)).join(' ▪ ')
            : escapeHTML((s.bodyParts || '').replace(/ • /g, ' ▪ ').replace(/، /g, ' ▪ '));

          return `
            <div class="hero-styled-card hero-patient-card session-card" data-session-id="${safeId}">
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

              <!-- 2. Demographics Line: Doctor, Time, Session Count -->
              <div class="pc-demographics-line">
                <span class="pc-demo-item"><i class="fa-solid fa-user-doctor text-primary"></i> <span>د. ${safeDoc}</span></span>
                <span class="pc-demo-sep">•</span>
                <span class="pc-demo-item"><i class="fa-regular fa-clock"></i> <span>${safeRecAt}</span></span>
                <span class="pc-demo-sep">•</span>
                <span class="pc-demo-item">${safeCount}</span>
              </div>

              <!-- 3. Notes or Treated Area if present -->
              ${(!isExam && safeParts) ? `
                <div class="pc-condition-strip">
                  <i class="fa-solid fa-bone" style="color: var(--primary);"></i>
                  <span class="pc-condition-text">${safeParts}</span>
                </div>
              ` : ''}

              ${getCleanSessionNotes(s.notes) ? `
                <div class="pc-condition-strip" style="background: rgba(255, 255, 255, 0.02); font-size: 0.78rem;">
                  <i class="fa-regular fa-comment-dots" style="color: var(--text-muted);"></i>
                  <span class="pc-condition-text" style="color: var(--text-muted);">${escapeHTML(getCleanSessionNotes(s.notes))}</span>
                </div>
              ` : ''}

              <!-- 4. Footer Quick Action -->
              <div class="pc-footer-row pc-utility-row" style="margin-top: 6px; padding-top: 6px; border-top: 1px dashed var(--border-color); display: flex; justify-content: space-between; align-items: center;">
                <button type="button" class="btn btn-outline btn-sm" onclick="app.openPatientClinicalSheet('${safePid}')" style="border-radius: 8px; font-size: 0.76rem; padding: 4px 10px; font-weight: 700; display: inline-flex; align-items: center; gap: 5px;">
                  <i class="fa-solid fa-file-waveform"></i> <span>الشيت الطبي</span>
                </button>
                <button type="button" class="btn btn-outline btn-sm" onclick="app.switchView('sessions')" style="border-radius: 8px; font-size: 0.76rem; padding: 4px 10px; font-weight: 700; display: inline-flex; align-items: center; gap: 5px;">
                  <i class="fa-solid fa-arrow-left"></i> <span>شاشة الجلسات</span>
                </button>
              </div>
            </div>
          `;
        }).join('');
      }
    }
    // Render Admin Analytics Cockpit (if user is admin)
    if (auth.getCurrentUser()?.role === 'admin') {
      this.loadAdminDashboardAnalytics().catch(err => console.warn('Admin analytics notice:', err.message));
    }
  }

}
