import { db } from './db.js';
import { auth } from './auth.js';
import { RolesManager } from './roles.js';
import {
  escapeHTML,
  cleanDoctorName,
  formatDoctorName,
  initStackDeck,
  toArabicDigits,
  toArabicDate,
  formatArabicNumber,
  formatCurrencyArabic,
  isDoctorExamining,
  isDoctorMatch
} from './utils.js';

// =========================================================================
// ASCPT Clinic PWA — Finance Monthly Report & Doctor Settlements Module
// Dedicated Manager for Monthly Financial Summary, Doctor Dues Breakdown,
// Insurance Settlements Aggregation, and Expenses Distribution
// =========================================================================

export class FinanceMonthlyManager {
  constructor(financeManager) {
    this.financeManager = financeManager;
    this.app = financeManager?.app || window.app;
  }

  get currentMonth() {
    return this.financeManager?.currentMonth || '';
  }

  initStackDeck(prefix) {
    initStackDeck(prefix);
  }

  // ================= 2. MONTHLY REPORT =================
  renderMonthlySkeleton() {
    const docTbody = document.getElementById('monthly-doctors-tbody');
    const docMob = document.getElementById('monthly-doctors-mobile-cards');
    const summaryTbody = document.getElementById('monthly-financial-summary-tbody');
    const profitDisplay = document.getElementById('monthly-net-profit-display');

    if (profitDisplay) {
      profitDisplay.innerHTML = '<span class="skeleton-shimmer skeleton-line skeleton-profit-shimmer"></span>';
    }

    if (docTbody) {
      docTbody.innerHTML = Array.from({ length: 4 }).map(() => `
        <tr>
          <td class="skeleton-cell-pad"><div class="skeleton-shimmer skeleton-line sk-w-70 sk-h-14"></div></td>
          <td class="skeleton-cell-pad"><div class="skeleton-shimmer skeleton-line sk-w-50 sk-h-14 sk-mx-auto"></div></td>
          <td class="skeleton-cell-pad"><div class="skeleton-shimmer skeleton-line sk-w-50 sk-h-14 sk-mx-auto"></div></td>
          <td class="skeleton-cell-pad"><div class="skeleton-shimmer skeleton-line sk-w-60 sk-h-14 sk-mx-auto"></div></td>
          <td class="skeleton-cell-pad"><div class="skeleton-shimmer skeleton-line sk-w-40 sk-h-14 sk-mx-auto"></div></td>
        </tr>
      `).join('');
    }

    if (docMob) {
      docMob.innerHTML = Array.from({ length: 3 }).map(() => `
        <div class="hero-styled-card skeleton-card sk-cockpit-card mb-3">
          <div class="sk-doc-mob-top">
            <div class="skeleton-shimmer skeleton-line sk-w-130 sk-h-16"></div>
            <div class="skeleton-shimmer skeleton-badge sk-w-badge"></div>
          </div>
          <div class="sk-doc-mob-row">
            <div class="skeleton-shimmer skeleton-line sk-w-45 sk-h-12"></div>
            <div class="skeleton-shimmer skeleton-line sk-w-45 sk-h-12"></div>
          </div>
          <div class="skeleton-shimmer skeleton-line sk-w-100 sk-h-8"></div>
        </div>
      `).join('');
    }

    const summaryMob = document.getElementById('monthly-financial-summary-mobile');
    if (summaryTbody) {
      summaryTbody.innerHTML = Array.from({ length: 3 }).map(() => `
        <tr>
          <td class="skeleton-cell-pad"><div class="skeleton-shimmer skeleton-line sk-w-20 sk-h-14 sk-mx-auto"></div></td>
          <td class="skeleton-cell-pad"><div class="skeleton-shimmer skeleton-line sk-w-65 sk-h-14"></div></td>
          <td class="skeleton-cell-pad"><div class="skeleton-shimmer skeleton-line sk-w-50 sk-h-14 sk-mx-auto"></div></td>
          <td class="skeleton-cell-pad"><div class="skeleton-shimmer skeleton-line sk-w-40 sk-h-14 sk-mx-auto"></div></td>
          <td class="skeleton-cell-pad"><div class="skeleton-shimmer skeleton-line sk-w-30 sk-h-14 sk-mx-auto"></div></td>
        </tr>
      `).join('');
    }

    if (summaryMob) {
      summaryMob.innerHTML = `
        <div class="sk-summary-grid">
          <div class="hero-styled-card skeleton-card sk-cockpit-card sk-h-85"><div class="skeleton-shimmer skeleton-line sk-w-80 sk-h-20 sk-mx-auto"></div></div>
          <div class="hero-styled-card skeleton-card sk-cockpit-card sk-h-85"><div class="skeleton-shimmer skeleton-line sk-w-80 sk-h-20 sk-mx-auto"></div></div>
        </div>
        <div class="hero-styled-card skeleton-card sk-cockpit-card sk-h-110"><div class="skeleton-shimmer skeleton-line sk-w-90 sk-h-30 sk-mx-auto"></div></div>
      `;
    }
  }

  async loadMonthlyReport() {
    this.renderMonthlySkeleton();
    const rawSessions = await db.getSessions(this.currentMonth);
    // Exclude home visits strictly from monthly clinic report as requested
    const allSessions = (rawSessions || []).filter(s =>
      s.status !== 'cancelled' &&
      !s.isHomeVisit &&
      s.visitType !== 'home'
    );
    const allExpenses = await db.getExpenses(this.currentMonth);
    const rawDoctors = await db.getDoctors();
    const doctors = Array.from(new Set(rawDoctors.map(d => (d || '').trim().replace(/\s+/g, ' ')))).filter(Boolean);
    const docList = (typeof db.getDoctorsList === 'function') ? await db.getDoctorsList(false) : [];
    const allPatients = (typeof db.getPatients === 'function') ? await db.getPatients() : [];
    const patientMap = new Map();
    allPatients.forEach(p => {
      if (p.id) patientMap.set(p.id, p);
      if (p.name) patientMap.set(p.name.trim(), p);
    });

    const monthSettlements = await db.getInsuranceSettlements(null, this.currentMonth);
    const totalPatients = allSessions.length;
    const _totalClinicSessions = allSessions.reduce((acc, s) => {
      if (s.entryType === 'examination') return acc + 1;
      return acc + (s.bodyPartsCount || 1);
    }, 0);
    const totalSessionsIncome = allSessions.reduce((acc, curr) => acc + (parseFloat(curr.amountPaid) || 0), 0);
    const totalSettlementsNet = monthSettlements.reduce((acc, s) => acc + (parseFloat(s.netAmount) || 0), 0);
    const totalSettlementsDeductions = monthSettlements.reduce((acc, s) => acc + (parseFloat(s.deductions) || 0), 0);
    // Calculate Doctor Performance & Salaries upfront so it is available for tables, expenses & summary
    let totalAllDoctorsSalaries = 0;
    const doctorStats = doctors.map(doc => {
      const docObj = (docList || []).find(d => isDoctorMatch(d, null, doc));
      const docSessions = allSessions.filter(s => isDoctorMatch(s, docObj?.uid, doc));

      const isExaminingDoc = isDoctorExamining(doc, docObj);

      const sessionsCount = docSessions.filter(s => {
        if (s.entryType === 'examination') return !isExaminingDoc;
        return true;
      }).reduce((acc, s) => acc + (s.bodyPartsCount || (Array.isArray(s.bodyParts) && s.bodyParts.length) || 1), 0);

      const examsCount = isExaminingDoc
        ? docSessions.filter(s => s.entryType === 'examination').length
        : 0;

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

      let totalSalary = 0;
      docSessions.forEach(s => {
        if (s.entryType === 'examination') {
          if (isExaminingDoc) {
            const examRate = (docObj && typeof docObj.examinationRate === 'number')
              ? docObj.examinationRate
              : (docObj?.rates && typeof docObj.rates.examinationRate === 'number' ? docObj.rates.examinationRate : 0);
            totalSalary += examRate;
          }
          return;
        }
        const patient = patientMap.get(s.patientId) || patientMap.get((s.patientName || '').trim());
        totalSalary += db.calculateDoctorSessionDues(docObj, s, patient);
      });

      totalAllDoctorsSalaries += totalSalary;

      return {
        doc,
        docObj,
        sessionsCount,
        examsCount,
        cashPatients,
        insPatients,
        programSummary,
        totalSalary
      };
    });

    const totalIncome = totalSessionsIncome + totalSettlementsNet;
    const recordedExpenses = allExpenses.reduce((acc, curr) => acc + (parseFloat(curr.amount) || 0), 0);
    const totalExpenses = recordedExpenses + totalAllDoctorsSalaries;
    const netProfit = totalIncome - totalExpenses;

    // Update KPI UI
    const repPatients = document.getElementById('rep-total-patients');
    if (repPatients) repPatients.textContent = toArabicDigits(totalPatients);
    const repCash = document.getElementById('rep-total-cash');
    if (repCash) repCash.textContent = formatCurrencyArabic(totalIncome);
    const repExp = document.getElementById('rep-total-expenses');
    if (repExp) repExp.textContent = formatCurrencyArabic(totalExpenses);
    
    const netCashEl = document.getElementById('rep-net-cash');
    if (netCashEl) {
      netCashEl.textContent = formatCurrencyArabic(netProfit);
      netCashEl.style.color = netProfit >= 0 ? 'var(--success)' : 'var(--danger)';
    }

    // Update Monthly Operating Profit Glance Cockpit (v1.4.48)
    const marginPct = totalIncome > 0 ? ((netProfit / totalIncome) * 100).toFixed(1) : 0;
    const mProfitEl = document.getElementById('monthly-net-profit-display');
    const mCalcEl = document.getElementById('monthly-calc-breakdown');
    const mMarginPct = document.getElementById('monthly-margin-pct');
    const mCashVal = document.getElementById('monthly-cash-income-val');
    const mSetVal = document.getElementById('monthly-settlements-income-val');
    const mExpVal = document.getElementById('monthly-total-expenses-val');
    const mPill = document.getElementById('monthly-margin-status-pill');

    if (mProfitEl) {
      mProfitEl.textContent = formatCurrencyArabic(netProfit);
      mProfitEl.style.color = netProfit >= 0 ? 'var(--success)' : 'var(--danger)';
    }
    if (mCalcEl) {
      mCalcEl.textContent = `المقبوضات والتحصيلات (${formatCurrencyArabic(totalIncome)}) − المصروفات (${formatCurrencyArabic(totalExpenses)})`;
    }
    if (mMarginPct) {
      mMarginPct.textContent = `هامش التشغيل: ${toArabicDigits(marginPct)}%`;
    }
    if (mPill) {
      if (netProfit >= 0) {
        mPill.style.background = 'rgba(16, 185, 129, 0.12)';
        mPill.style.color = 'var(--success)';
        mPill.style.borderColor = 'rgba(16, 185, 129, 0.25)';
      } else {
        mPill.style.background = 'rgba(239, 68, 68, 0.12)';
        mPill.style.color = 'var(--danger)';
        mPill.style.borderColor = 'rgba(239, 68, 68, 0.25)';
      }
    }
    if (mCashVal) mCashVal.textContent = formatCurrencyArabic(totalSessionsIncome);
    if (mSetVal) mSetVal.textContent = formatCurrencyArabic(totalSettlementsNet);
    if (mExpVal) mExpVal.textContent = formatCurrencyArabic(totalExpenses);

    // Render Monthly Settlements Table
    const mSetTbody = document.getElementById('monthly-settlements-tbody');
    const mSetBadge = document.getElementById('monthly-settlements-total-badge');
    const mSetCard = document.getElementById('card-monthly-settlements');
    if (mSetCard) {
      if (monthSettlements.length === 0) {
        mSetCard.style.display = 'none';
        mSetCard.classList.add('no-print');
      } else {
        mSetCard.style.display = 'block';
        mSetCard.classList.remove('no-print');
      }
    }
    if (mSetBadge) {
      mSetBadge.textContent = `صافي: ${formatCurrencyArabic(totalSettlementsNet)} ${totalSettlementsDeductions > 0 ? `(استقطاعات: ${formatCurrencyArabic(totalSettlementsDeductions)})` : ''}`;
    }

    const mSetMob = document.getElementById('monthly-settlements-mobile-cards');
    if (mSetTbody) {
      if (monthSettlements.length === 0) {
        mSetTbody.innerHTML = `<tr><td colspan="9" class="expenses-table-empty-cell">لا توجد تحصيلات مطالبات مسجلة لهذا الشهر حتى الآن.</td></tr>`;
        if (mSetMob) mSetMob.innerHTML = `<div class="expenses-compact-empty">لا توجد تحصيلات مطالبات مسجلة لهذا الشهر حتى الآن.</div>`;
      } else {
        const canDel = RolesManager.canDeleteFinance(auth.getCurrentUser());
        mSetTbody.innerHTML = monthSettlements.map(s => `
          <tr>
            <td class="col-center-bold" style="text-align: center;">${escapeHTML(toArabicDate(s.settlementDate || '-'))}</td>
            <td class="col-session-patient">${escapeHTML(s.companyName)}</td>
            <td class="col-center-meta" style="text-align: center;">${escapeHTML(toArabicDigits(s.claimPeriod || '-'))}</td>
            <td class="col-center-bold" style="text-align: center;">${formatCurrencyArabic(parseFloat(s.grossAmount) || 0)}</td>
            <td class="col-center-meta" style="text-align: center;">
              ${(parseFloat(s.deductions) || 0) > 0 ? `${formatCurrencyArabic(parseFloat(s.deductions) || 0)} (${escapeHTML(s.deductionReason || '')})` : '-'}
            </td>
            <td class="col-center-bold" style="text-align: center;">${formatCurrencyArabic(parseFloat(s.netAmount) || 0)}</td>
            <td class="text-center">
              <span class="badge ${s.paymentMethod === 'cash' ? 'badge-cash' : 'badge-direct'}">
                <i class="fa-solid ${s.paymentMethod === 'cash' ? 'fa-money-bill-wave' : 'fa-building-columns'}"></i>
                ${s.paymentMethod === 'cash' ? 'نقداً بالدرج' : 'تحويل بنكي / شيك'}
              </span>
            </td>
            <td class="no-print col-expense-meta text-center">${escapeHTML(s.recordedBy || '-')}</td>
            <td class="no-print text-center">
              ${canDel ? `
                <button type="button" class="btn btn-outline btn-sm btn-delete-record btn-delete-settlement" data-settlement-id="${s.id}" title="حذف حركة التحصيل">
                  <i class="fa-solid fa-trash"></i>
                </button>
              ` : '-'}
            </td>
          </tr>
        `).join('');

        if (mSetMob) {
          mSetMob.innerHTML = monthSettlements.map(s => {
            const safeComp = escapeHTML(s.companyName);
            const safePeriod = escapeHTML(toArabicDigits(s.claimPeriod || '-'));
            const gross = formatCurrencyArabic(parseFloat(s.grossAmount) || 0);
            const ded = parseFloat(s.deductions) || 0;
            const net = formatCurrencyArabic(parseFloat(s.netAmount) || 0);
            const isCash = s.paymentMethod === 'cash';
            const payBadge = isCash
              ? `<span class="badge badge-cash"><i class="fa-solid fa-money-bill-wave"></i> نقداً بالدرج</span>`
              : `<span class="badge badge-direct"><i class="fa-solid fa-building-columns"></i> تحويل بنكي</span>`;

            return `
              <div class="hero-styled-card fin-settlement-card">
                <div class="hsc-top">
                  <div class="hsc-patient-meta">
                    <div class="hsc-avatar fin-settlement-avatar">
                      <i class="fa-solid fa-receipt"></i>
                    </div>
                    <div class="hsc-name-box">
                      <span class="hsc-patient-name">${safeComp}</span>
                      <span class="hsc-doc-sub"><i class="fa-solid fa-calendar-day"></i> ${escapeHTML(toArabicDate(s.settlementDate || ''))} • ${safePeriod}</span>
                    </div>
                  </div>
                  <div class="hsc-amount-box">
                    <span class="hsc-amount-val fin-settlement-amount-val">${net}</span>
                  </div>
                </div>

                <div class="hsc-badges-row">
                  ${payBadge}
                  ${ded > 0 ? `<span class="badge badge-danger"><i class="fa-solid fa-tag"></i> خصم: ${formatCurrencyArabic(ded)}</span>` : ''}
                </div>

                <div class="hsc-divider"></div>

                <div class="fin-settlement-meta-row">
                  <div>الأصلي: <strong>${gross}</strong> • المسجل: ${escapeHTML(s.recordedBy || '-')}</div>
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
      }
    }

    const monthlyProgramsHeader = document.getElementById('monthly-report-programs-header');
    if (monthlyProgramsHeader) monthlyProgramsHeader.textContent = `البرنامج`;

    // A. Doctors Breakdown Table (Monthly)
    const docTbody = document.getElementById('monthly-doctors-tbody');
    const docMob = document.getElementById('monthly-doctors-mobile-cards');

    if (docTbody) {
      if (doctors.length === 0 || totalPatients === 0) {
        docTbody.innerHTML = '<tr><td colspan="5" class="expenses-table-empty-cell">لا توجد بيانات جلسات مسجلة لهذا الشهر.</td></tr>';
      } else {
        const rowsHTML = doctorStats.map(stat => {
          const safeDoc = escapeHTML(formatDoctorName(stat.doc));
          return `
            <tr>
              <td class="col-session-doctor"><i class="fa-solid fa-user-doctor text-primary ms-1"></i> ${safeDoc}</td>
              <td class="col-center-bold" style="text-align: center;"><bdi dir="rtl">${toArabicDigits(stat.sessionsCount)} / ${toArabicDigits(stat.examsCount)}</bdi></td>
              <td class="col-center-bold" style="text-align: center;"><bdi dir="rtl">${toArabicDigits(stat.cashPatients)} / ${toArabicDigits(stat.insPatients)}</bdi></td>
              <td class="col-center-bold" style="text-align: center;"><bdi dir="rtl">${stat.programSummary || '-'}</bdi></td>
              <td class="col-center-bold text-success" style="text-align: center; font-weight: 800; font-size: 10pt;">${formatArabicNumber(stat.totalSalary)}</td>
            </tr>
          `;
        }).join('');

        const totalRowHTML = `
          <tr class="total-row fin-doc-total-row">
            <td colspan="4" class="fin-doc-total-label" style="text-align: right; font-weight: 800;">مجموع رواتب الاطباء</td>
            <td class="fin-doc-total-val text-success" style="text-align: center; font-weight: 900; font-size: 10.5pt;">${formatArabicNumber(totalAllDoctorsSalaries)}</td>
          </tr>
        `;

        docTbody.innerHTML = rowsHTML + totalRowHTML;
      }
    }

    if (docMob) {
      if (doctors.length === 0 || totalPatients === 0) {
        docMob.innerHTML = `
          <div class="expenses-mobile-empty-card">
            <i class="fa-solid fa-user-doctor expenses-empty-icon text-primary"></i>
            <div class="expenses-empty-title">لا توجد جلسات مسجلة للأطباء في هذا الشهر حتى الآن</div>
            <div class="expenses-empty-hint">ستظهر إحصائية ورواتب الأطباء فور تسجيل أول جلسة بالشهر</div>
          </div>
        `;
      } else {
        const cardsHTML = doctors.map((doc, index) => {
          const cleanDoc = cleanDoctorName(doc);
          const docObj = (docList || []).find(d => isDoctorMatch(d, null, doc));
          const docSessions = allSessions.filter(s => isDoctorMatch(s, docObj?.uid, doc));
          const isExaminingDoc = isDoctorExamining(doc, docObj);

          const sessionsCount = docSessions.filter(s => {
            if (s.entryType === 'examination') return !isExaminingDoc;
            return true;
          }).reduce((acc, s) => acc + (s.bodyPartsCount || (Array.isArray(s.bodyParts) && s.bodyParts.length) || 1), 0);

          const examsCount = isExaminingDoc
            ? docSessions.filter(s => s.entryType === 'examination').length
            : 0;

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
          const safeDoc = escapeHTML(cleanDoc);

          return `
            <div class="hero-styled-card doc-stack-card ${index === 0 ? 'is-active-card' : 'is-peeking-card'}" data-stack-index="${index}">
              <div class="doc-stack-top-row">
                <div class="doc-stack-doc-info">
                  <div class="hsc-avatar doc-stack-avatar">
                    <i class="fa-solid fa-user-doctor"></i>
                  </div>
                  <div>
                    <div class="doc-stack-doc-name">د. ${safeDoc}</div>
                    <div class="doc-stack-doc-sub">إحصائية وراتب الشهر</div>
                  </div>
                </div>
                <span class="badge badge-success doc-stack-badge-pill">
                  ${formatCurrencyArabic(doctorStats[index]?.totalSalary || 0)}
                </span>
              </div>
              <div class="hsc-divider"></div>
              <div class="doc-stack-stats-grid">
                <div class="doc-stack-stat-box">
                  <div class="doc-stack-stat-label">جلسات / كشوفات</div>
                  <div class="doc-stack-stat-val">
                    <span class="doc-stat-flex-val"><span>${toArabicDigits(sessionsCount)}</span><span>/</span><span>${toArabicDigits(examsCount)}</span></span>
                  </div>
                </div>
                <div class="doc-stack-stat-box">
                  <div class="doc-stack-stat-label">نوع الجلسات</div>
                  <div class="doc-stack-stat-val">
                    <span class="doc-stat-flex-val"><span class="text-primary">${programSummary || '-'}</span></span>
                  </div>
                </div>
              </div>
              <div class="doc-special-details-pill">
                <span class="fw-bold">تفاصيل البرامج:</span> ${programSummary || '-'}
              </div>
            </div>
          `;
        }).join('');

        const dotsHTML = doctors.map((_, i) => `<span class="doc-dot ${i === 0 ? 'active' : ''}" data-dot-index="${i}"></span>`).join('');

        docMob.innerHTML = `
          <div class="doc-stack-wrapper">
            <div class="doc-stack-header-bar">
              <span class="doc-stack-header-title">
                <i class="fa-solid fa-chart-pie text-primary ms-1"></i> ${toArabicDigits(doctors.length)} أطباء بالمركز
              </span>
              <div class="doc-stack-header-actions">
                ${doctors.length > 1 ? `
                  <span id="monthly-doc-stack-counter" class="doc-stack-counter">${toArabicDigits(1)} من ${toArabicDigits(doctors.length)}</span>
                  <button type="button" class="btn btn-outline btn-sm btn-doc-stack-toggle" id="btn-toggle-monthly-doc-stack" title="تبديل بين التراكم والقائمة">
                    <i class="fa-solid fa-list" id="icon-monthly-doc-stack-toggle"></i>
                  </button>
                ` : ''}
              </div>
            </div>
            <div class="doc-stack-container" id="monthly-doc-stack-container">
              ${cardsHTML}
            </div>
            ${doctors.length > 1 ? `
              <div class="doc-stack-nav-bar" id="monthly-doc-stack-nav-bar">
                <button type="button" class="doc-stack-nav-btn" id="btn-monthly-doc-stack-prev">
                  <i class="fa-solid fa-chevron-right"></i> السابق
                </button>
                <div class="doc-stack-dots" id="monthly-doc-stack-dots">
                  ${dotsHTML}
                </div>
                <button type="button" class="doc-stack-nav-btn" id="btn-monthly-doc-stack-next">
                  التالي <i class="fa-solid fa-chevron-left"></i>
                </button>
              </div>
            ` : ''}
          </div>
        `;

        this.initStackDeck('monthly-doc-stack');
      }
    }

    // B. Insurance & Cash Sessions Distribution Table
    const insTbody = document.getElementById('monthly-insurance-tbody');
    const insMob = document.getElementById('monthly-insurance-mobile-cards');

    let totalCashSessions = 0;
    let totalInsSessions = 0;

    allSessions.forEach(s => {
      const count = (s.entryType === 'examination') ? 1 : (s.bodyPartsCount || 1);
      if (s.payType === 'cash') {
        totalCashSessions += count;
      } else {
        totalInsSessions += count;
      }
    });

    if (insTbody) {
      insTbody.innerHTML = `
        <tr>
          <td class="ins-summary-td-cash" style="text-align: center; font-weight: 900; font-size: 1.15rem;">${toArabicDigits(totalCashSessions)}</td>
          <td class="ins-summary-td-ins" style="text-align: center; font-weight: 900; font-size: 1.15rem;">${toArabicDigits(totalInsSessions)}</td>
        </tr>
      `;
    }

    if (insMob) {
      insMob.innerHTML = `
        <div class="hero-styled-card fin-kpi-split-card">
          <div class="fin-kpi-sub-card cash">
            <div class="fin-kpi-sub-label"><i class="fa-solid fa-money-bill-wave text-success"></i> جلسات النقدي</div>
            <div class="fin-kpi-sub-val cash">${toArabicDigits(totalCashSessions)}</div>
          </div>
          <div class="fin-kpi-sub-card insurance">
            <div class="fin-kpi-sub-label"><i class="fa-solid fa-shield-halved text-primary"></i> جلسات التأمين</div>
            <div class="fin-kpi-sub-val insurance">${toArabicDigits(totalInsSessions)}</div>
          </div>
        </div>
      `;
    }

    // Render Monthly Expenses Breakdown by Category (v1.4.48)
    const mExpCatTbody = document.getElementById('monthly-expenses-categories-tbody');
    const mExpCatMob = document.getElementById('monthly-expenses-categories-mobile');
    const mExpCatBadge = document.getElementById('monthly-expense-categories-count-badge');

    const expCategories = {};
    allExpenses.forEach(e => {
      const cat = (e.title || 'مصروفات عامة').trim();
      if (!expCategories[cat]) {
        expCategories[cat] = { name: cat, count: 0, total: 0 };
      }
      expCategories[cat].count++;
      expCategories[cat].total += (parseFloat(e.amount) || 0);
    });

    if (totalAllDoctorsSalaries > 0) {
      const docsWithSal = doctorStats.filter(d => d.totalSalary > 0).length || doctors.length;
      expCategories['إجمالي راتب الاطباء'] = {
        name: 'إجمالي راتب الاطباء',
        count: docsWithSal,
        total: (expCategories['إجمالي راتب الاطباء']?.total || 0) + totalAllDoctorsSalaries
      };
    }

    const sortedCats = Object.values(expCategories).sort((a, b) => b.total - a.total);

    if (mExpCatBadge) {
      mExpCatBadge.textContent = `${toArabicDigits(sortedCats.length)} بنود • ${formatCurrencyArabic(totalExpenses)}`;
    }

    if (mExpCatTbody) {
      if (sortedCats.length === 0) {
        mExpCatTbody.innerHTML = `<tr><td colspan="5" class="expenses-table-empty-cell">لا توجد مصروفات مسجلة لهذا الشهر.</td></tr>`;
      } else {
        let expCatIdx = 1;
        mExpCatTbody.innerHTML = sortedCats.map(cat => {
          const pct = totalExpenses > 0 ? ((cat.total / totalExpenses) * 100).toFixed(1) : 0;
          return `
            <tr>
              <td class="col-center-bold" style="text-align: center;">${toArabicDigits(expCatIdx++)}</td>
              <td class="col-session-patient">${escapeHTML(cat.name)}</td>
              <td class="col-center-bold" style="text-align: center;">${toArabicDigits(cat.count)} حركات</td>
              <td class="col-center-bold text-danger" style="text-align: center; font-weight: 800;">${formatCurrencyArabic(cat.total)}</td>
              <td class="col-center-bold" style="text-align: center; font-weight: 800;">${toArabicDigits(pct)}%</td>
            </tr>
          `;
        }).join('');
      }
    }

    if (mExpCatMob) {
      if (sortedCats.length === 0) {
        mExpCatMob.innerHTML = `
          <div class="expenses-mobile-empty-card">
            <i class="fa-solid fa-receipt expenses-empty-icon text-danger"></i>
            <div class="expenses-empty-title">لا توجد مصروفات مسجلة لهذا الشهر حتى الآن</div>
          </div>
        `;
      } else {
        mExpCatMob.innerHTML = sortedCats.map(cat => {
          const pct = totalExpenses > 0 ? ((cat.total / totalExpenses) * 100).toFixed(1) : 0;
          return `
            <div class="hero-styled-card m-exp-cat-card">
              <div class="m-exp-cat-top">
                <div class="m-exp-cat-meta">
                  <div class="hsc-avatar m-exp-cat-avatar">
                    <i class="fa-solid fa-tag"></i>
                  </div>
                  <div class="m-exp-cat-title">${escapeHTML(cat.name)}</div>
                </div>
                <span class="badge badge-m-exp-amount">
                  ${formatCurrencyArabic(cat.total)}
                </span>
              </div>
              <div class="hsc-divider"></div>
              <div class="m-exp-cat-stats-row">
                <span class="text-muted">${toArabicDigits(cat.count)} حركات صرف مسجلة</span>
                <span class="fw-bold">${toArabicDigits(pct)}% من المصروفات</span>
              </div>
              <div class="m-exp-cat-progress-track">
                <div class="m-exp-cat-progress-bar" style="width: ${pct}%;"></div>
              </div>
            </div>
          `;
        }).join('');
      }
    }

    // D. Monthly Financial Summary Table (المقبوضات وصافي الدخل)
    const finSummaryTbody = document.getElementById('monthly-financial-summary-tbody');
    const finSummaryTfoot = document.getElementById('monthly-financial-summary-tfoot');
    if (finSummaryTbody) {
      const cashPct = totalIncome > 0 ? ((totalSessionsIncome / totalIncome) * 100).toFixed(1) : 0;
      const settlePct = totalIncome > 0 ? ((totalSettlementsNet / totalIncome) * 100).toFixed(1) : 0;

      const expPctVal = totalIncome > 0 ? ((totalExpenses / totalIncome) * 100).toFixed(1) : 0;
      finSummaryTbody.innerHTML = `
        <tr>
          <td class="col-session-idx" style="text-align: center;">${toArabicDigits(1)}</td>
          <td class="col-session-patient">إيرادات الجلسات والكشوفات</td>
          <td class="text-center" style="text-align: center;"><span class="badge badge-cash">نقداً بالخزينة (الدرج)</span></td>
          <td class="col-center-bold text-success" style="text-align: center; font-weight: 800;">${formatCurrencyArabic(totalSessionsIncome)}</td>
          <td class="col-center-bold" style="text-align: center; font-weight: 800;">${toArabicDigits(cashPct)}%</td>
        </tr>
        <tr>
          <td class="col-session-idx" style="text-align: center;">${toArabicDigits(2)}</td>
          <td class="col-session-patient">تحصيلات ومطالبات شركات التأمين</td>
          <td class="text-center" style="text-align: center;"><span class="badge badge-direct">تحويل بنكي / شيكات / درج</span></td>
          <td class="col-center-bold text-primary" style="text-align: center; font-weight: 800;">${formatCurrencyArabic(totalSettlementsNet)}</td>
          <td class="col-center-bold" style="text-align: center; font-weight: 800;">${toArabicDigits(settlePct)}%</td>
        </tr>
      `;

      if (finSummaryTfoot) {
        finSummaryTfoot.innerHTML = `
          <tr class="fin-summary-row-income">
            <td colspan="3" class="fin-summary-td-label" style="text-align: right; font-weight: 800;">إجمالي مقبوضات وتحصيلات المركز (الدخل العام)</td>
            <td class="fin-summary-td-amount text-success" style="text-align: center; font-weight: 900;">${formatCurrencyArabic(totalIncome)}</td>
            <td class="fin-summary-td-pct" style="text-align: center; font-weight: 800;">١٠٠%</td>
          </tr>
          <tr class="fin-summary-row-expense">
            <td colspan="3" class="fin-summary-td-label text-danger" style="text-align: right; font-weight: 800;">إجمالي المصروفات التشغيلية للشهر</td>
            <td class="fin-summary-td-amount text-danger" style="text-align: center; font-weight: 900;">-${formatCurrencyArabic(totalExpenses)}</td>
            <td class="fin-summary-td-pct text-danger" style="text-align: center; font-weight: 800;">${toArabicDigits(expPctVal)}%</td>
          </tr>
          <tr class="fin-summary-row-profit">
            <td colspan="3" class="fin-summary-td-label text-profit" style="text-align: right; font-weight: 900;">صافي الدخل التشغيلي للمركز (الأرباح)</td>
            <td class="fin-summary-td-amount text-profit" style="text-align: center; font-weight: 900;">${formatCurrencyArabic(netProfit)}</td>
            <td class="fin-summary-td-pct text-profit" style="text-align: center; font-weight: 800;">هامش: ${toArabicDigits(marginPct)}%</td>
          </tr>
        `;
      }

      const finSummaryMob = document.getElementById('monthly-financial-summary-mobile');
      if (finSummaryMob) {
        finSummaryMob.innerHTML = `
          <div class="fin-summary-mob-grid">
            <!-- 1. Cash Sessions Receipts -->
            <div class="hero-styled-card fin-kpi-sub-card cash text-center">
              <div class="fin-kpi-sub-label">
                <i class="fa-solid fa-money-bill-wave text-success"></i> إيرادات الجلسات
              </div>
              <div class="fin-kpi-sub-val cash">
                ${formatCurrencyArabic(totalSessionsIncome)}
              </div>
              <div class="fin-doc-shift-sub">
                <span class="badge badge-cash badge-sm">نقداً بالخزينة</span> • ${toArabicDigits(cashPct)}%
              </div>
            </div>

            <!-- 2. Insurance Claims Collections -->
            <div class="hero-styled-card fin-kpi-sub-card insurance text-center">
              <div class="fin-kpi-sub-label">
                <i class="fa-solid fa-file-invoice-dollar text-primary"></i> تحصيلات التأمين
              </div>
              <div class="fin-kpi-sub-val insurance">
                ${formatCurrencyArabic(totalSettlementsNet)}
              </div>
              <div class="fin-doc-shift-sub">
                <span class="badge badge-direct badge-sm">تحويلات/شيكات</span> • ${toArabicDigits(settlePct)}%
              </div>
            </div>
          </div>

          <!-- 3. Total Income, Expenses & Net Profit Summary Card -->
          <div class="hero-styled-card fin-summary-cockpit-card">
            <div class="fin-cockpit-row">
              <span class="fin-doc-breakdown-title text-main">إجمالي دخل وتحصيلات المركز:</span>
              <span class="fin-doc-breakdown-sub text-success">${formatCurrencyArabic(totalIncome)}</span>
            </div>
            <div class="fin-cockpit-row">
              <span class="fin-doc-breakdown-title text-danger">إجمالي المصروفات التشغيلية:</span>
              <span class="fin-doc-breakdown-sub text-danger">-${formatCurrencyArabic(totalExpenses)}</span>
            </div>

            <div class="hsc-divider"></div>

            <div class="fin-cockpit-profit-box">
              <div>
                <div class="fin-cockpit-profit-title">
                  <i class="fa-solid fa-chart-line"></i> صافي الدخل التشغيلي (الأرباح)
                </div>
                <div class="fin-cockpit-profit-sub">
                  هامش الربح التشغيلي: <strong>${toArabicDigits(marginPct)}%</strong>
                </div>
              </div>
              <div class="fin-cockpit-profit-val">
                ${formatCurrencyArabic(netProfit)}
              </div>
            </div>
          </div>
        `;
      }
    }

    const canDelFinance = RolesManager.canDeleteFinance(auth.getCurrentUser());

    // Monthly Expenses Mobile Cards (Compact List)
    const mExpCard = document.getElementById('card-monthly-expenses');
    if (mExpCard) {
      mExpCard.style.display = 'block';
    }
    const totalMExp = allExpenses.reduce((acc, curr) => acc + (parseFloat(curr.amount) || 0), 0);
    const mExpBadge = document.getElementById('monthly-expenses-count-badge');
    if (mExpBadge) {
      mExpBadge.textContent = allExpenses.length > 0
        ? `${toArabicDigits(allExpenses.length)} مصروفات • ${formatCurrencyArabic(totalMExp)}`
        : '٠ مصروفات';
    }

    const mExpMob = document.getElementById('monthly-expenses-mobile-cards');
    if (mExpMob) {
      if (allExpenses.length === 0) {
        mExpMob.innerHTML = `
          <div class="expenses-compact-list expenses-compact-empty">
            <i class="fa-solid fa-receipt expenses-empty-icon"></i>
            لا توجد مصروفات مسجلة لهذا الشهر.
          </div>
        `;
      } else {
        const hasMoreMExp = allExpenses.length > 5;
        mExpMob.innerHTML = `
          <div class="expenses-compact-list">
            <div class="expenses-header-summary">
              <span><i class="fa-solid fa-receipt"></i> ${toArabicDigits(allExpenses.length)} مصروفات مسجلة</span>
              <span class="expenses-total-amount">إجمالي: ${formatCurrencyArabic(totalMExp)}</span>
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
                        <span><i class="fa-regular fa-calendar"></i> ${escapeHTML(toArabicDate(e.date || ''))}</span>
                        <span>•</span>
                        <span><i class="fa-regular fa-user"></i> ${escapeHTML(e.recordedBy || 'المسؤول')}</span>
                      </div>
                    </div>
                  </div>
                  <div class="expense-row-left">
                    <div class="expense-amount-badge">
                      -${formatArabicNumber(parseFloat(e.amount) || 0)} <small>ج.م</small>
                    </div>
                    ${canDelFinance ? `
                      <button type="button" class="btn-delete-expense-compact btn-delete-expense" data-expense-id="${e.id}" title="حذف المصروف">
                        <i class="fa-solid fa-trash"></i>
                      </button>
                    ` : ''}
                  </div>
                </div>
              `).join('')}
            </div>
            ${hasMoreMExp ? `
              <button type="button" class="btn-toggle-monthly-expenses-more" data-expanded="false">
                <span>عرض باقي المصروفات (${toArabicDigits(allExpenses.length - 5)}+)</span>
                <i class="fa-solid fa-chevron-down"></i>
              </button>
            ` : ''}
          </div>
        `;

        if (hasMoreMExp) {
          mExpMob.querySelector('.btn-toggle-monthly-expenses-more')?.addEventListener('click', (ev) => {
            const btn = ev.currentTarget;
            const isExp = btn.getAttribute('data-expanded') === 'true';
            const hiddenRows = mExpMob.querySelectorAll('.expense-item-collapsed');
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
  }



}
