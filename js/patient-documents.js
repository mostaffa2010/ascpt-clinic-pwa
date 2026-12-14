import { db } from './db.js';
import { auth } from './auth.js';
import { RolesManager } from './roles.js';
import {
  escapeHTML,
  getLocalDateStr,
  sequencePatientSessionsChronologically,
  toArabicDigits,
  toArabicDate,
  toISODate,
  formatCurrencyArabic,
  formatDoctorName,
  buildInsuranceLetterSessionsText,
  resolveInsuranceLetterSessionsText
} from './utils.js';

// =========================================================================
// ASCPT Clinic PWA — Patient Documents & Statements Manager Module
// Dedicated Manager for Insurance Letters, Receipts, Medical Statements,
// Documents Hub, and Batch Home Visits / Clinic Sessions
// =========================================================================

export class PatientDocumentsManager {
  constructor(patientsManager) {
    this.patientsManager = patientsManager;
    this.app = patientsManager?.app || window.app;

    // Documents & Batch Visits state
    this.batchHvDates = [];
    this.batchHvSelectedPattern = 'sat_mon_wed';
    this.activeBatchPatient = null;
    this.batchSessionType = 'clinic_batch';
    this.openedFromDocs = false;
    this.activeDocsPatientId = null;
    this.activeReceiptPatient = null;
    this.activeStatementPatient = null;
    this._isPrinting = false;
    this._listenersAttached = false;
  }

  get patients() {
    return this.patientsManager?.patients || [];
  }

  get currentSheetPatient() {
    return this.patientsManager?.currentSheetPatient || this._localCurrentSheetPatient || null;
  }

  set currentSheetPatient(val) {
    this._localCurrentSheetPatient = val;
    if (this.patientsManager) {
      this.patientsManager.currentSheetPatient = val;
    }
  }

  openPatientClinicalSheet(id) {
    return this.patientsManager?.openPatientClinicalSheet(id);
  }

  setupEventListeners() {
    if (this._listenersAttached) return;
    this._listenersAttached = true;

    // Batch Home Visits Modal Event Bindings
    // Session Type Selection: Home Visits vs Clinic Batch
    document.querySelectorAll('input[name="batch-session-type"]').forEach((radio) => {
      radio.addEventListener('change', (e) => {
        this.setBatchSessionType(e.target.value);
      });
    });
    document.getElementById('btn-type-home-visit')?.addEventListener('click', () => {
      this.setBatchSessionType('home_visit');
    });
    document.getElementById('btn-type-clinic-batch')?.addEventListener('click', () => {
      this.setBatchSessionType('clinic_batch');
    });

    document.querySelectorAll('.btn-batch-pattern').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const pat = e.currentTarget.getAttribute('data-pattern') || 'sat_mon_wed';
        this.setBatchPattern(pat);
      });
    });

    document.getElementById('btn-generate-batch-hv-dates')?.addEventListener('click', () => {
      this.generateBatchHomeVisitDates();
    });

    document.getElementById('btn-add-batch-hv-single-date')?.addEventListener('click', () => {
      this.addBatchHvSingleDate();
    });

    document.getElementById('form-batch-home-visits')?.addEventListener('submit', (e) => {
      this.handleSaveBatchHomeVisits(e);
    });

    // Insurance Renewal Letter
    document.getElementById('btn-print-insurance-letter')?.addEventListener('click', () => this.openInsuranceLetterModal());
    document.getElementById('form-insurance-letter')?.addEventListener('submit', (e) => {
      e.preventDefault();
      this.submitInsuranceLetter();
    });

    // Cash Receipt Form Submit
    document.getElementById('form-cash-receipt')?.addEventListener('submit', (e) => {
      e.preventDefault();
      this.printCashReceipt();
    });

    // Medical Statement Form Submit
    document.getElementById('form-medical-statement')?.addEventListener('submit', (e) => {
      e.preventDefault();
      this.printMedicalStatement();
    });
  }

  // ================= Insurance Renewal Letter (A5) =================
  openInsuranceLetterModalForPatient(patientId, noSlide = false, fromDocs = false) {
    const p = this.patients.find((item) => item.id === patientId);
    if (!p) return;
    this.openedFromDocs = fromDocs;
    this.activeDocsPatientId = patientId;
    this.currentSheetPatient = p;
    this.openInsuranceLetterModal(noSlide, fromDocs);
  }

  openInsuranceLetterModal(noSlide = false, fromDocs = false) {
    const p = this.currentSheetPatient || (this.activeDocsPatientId ? this.patients.find((x) => x.id === this.activeDocsPatientId) : null);
    if (!p) return;
    const sheet = p.clinicalSheet || {};

    const rawComp = (p.insuranceCompany || p.insuranceName || '').trim();
    let defaultRecipient = '';
    if (rawComp) {
      if (/^السادة\s+/i.test(rawComp)) {
        defaultRecipient = rawComp;
      } else {
        defaultRecipient = `السادة شركة / ${rawComp}`;
      }
    } else {
      defaultRecipient = 'السادة شركة / ';
    }
    const companyInp = document.getElementById('ins-letter-company');
    if (companyInp) companyInp.value = defaultRecipient;
    document.getElementById('ins-letter-diagnosis').value = sheet.diagnosis || p.diagnosis || '';
    const defaultSessionsText = buildInsuranceLetterSessionsText(p);
    this._insLetterDefaultSessionsText = defaultSessionsText;
    const sessionsInp = document.getElementById('ins-letter-sessions');
    if (sessionsInp) sessionsInp.value = defaultSessionsText;
    const notesInp = document.getElementById('ins-letter-notes');
    if (notesInp) notesInp.value = '';

    this.app.openModal('modal-insurance-letter', { noSlide, alreadyInHistory: fromDocs });

    // Show the sentence this case's user customised last time (if any) instead of the default.
    this._restoreCustomSessionsText(p, defaultSessionsText);
  }

  async _restoreCustomSessionsText(p, defaultSessionsText) {
    const sessionsInp = document.getElementById('ins-letter-sessions');
    if (!sessionsInp || !p || !p.id) return;
    try {
      const letters = await Promise.race([
        db.getInsuranceLetters(p.id),
        new Promise((resolve) => setTimeout(() => resolve([]), 2500))
      ]);
      const active = this.currentSheetPatient || (this.activeDocsPatientId ? this.patients.find((x) => x.id === this.activeDocsPatientId) : null);
      // Never overwrite what the user already typed, or a different patient's form.
      if (!active || active.id !== p.id || sessionsInp.value !== defaultSessionsText) return;
      sessionsInp.value = resolveInsuranceLetterSessionsText(defaultSessionsText, letters);
    } catch (err) {
      // Falls back silently to the default sentence already shown.
    }
  }

  async submitInsuranceLetter() {
    if (this._isPrinting) return;

    const p = this.currentSheetPatient || (this.activeDocsPatientId ? this.patients.find((x) => x.id === this.activeDocsPatientId) : null);
    if (!p) return;

    const recipientTitle = document.getElementById('ins-letter-company')?.value.trim() || (p.insuranceCompany ? `السادة شركة / ${p.insuranceCompany}` : 'السادة شركة / -');
    const diagnosis = document.getElementById('ins-letter-diagnosis')?.value.trim();
    const sessionsText = document.getElementById('ins-letter-sessions')?.value.trim() || '';
    const normalizedDigits = sessionsText.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
    const countMatch = normalizedDigits.match(/\d+/);
    const sessionCount = countMatch ? parseInt(countMatch[0], 10) : null;
    const notes = document.getElementById('ins-letter-notes')?.value.trim() || '';

    if (!recipientTitle) {
      this.app.showAlert('يرجى كتابة عنوان الخطاب / جهة التوجيه.', 'بيانات مطلوبة', 'warning');
      return;
    }
    if (!diagnosis) {
      this.app.showAlert('يرجى كتابة التشخيص.', 'بيانات مطلوبة', 'warning');
      return;
    }
    if (!sessionsText) {
      this.app.showAlert('يرجى كتابة نص الجلسات المطلوبة في الجواب.', 'بيانات مطلوبة', 'warning');
      return;
    }

    this._isPrinting = true;
    setTimeout(() => { this._isPrinting = false; }, 800);

    const currentUser = auth.getCurrentUser();
    const todayLabel = toArabicDigits(new Date().toLocaleDateString('ar-EG-u-nu-latn', { year: 'numeric', month: 'long', day: 'numeric' }));

    try {
      // 1. Save a copy of the letter in the database first
      await db.addInsuranceLetter({
        patientId: p.id,
        patientName: p.name,
        insuranceCompany: p.insuranceCompany || '',
        diagnosis,
        sessionsText,
        sessionsTextCustomized: sessionsText !== (this._insLetterDefaultSessionsText || ''),
        sessionCount,
        notes,
        issuedBy: currentUser?.name || '',
        createdByUid: currentUser?.uid || ''
      });

      // 2. Fill the printable A5 template
      document.getElementById('ins-print-company').textContent = recipientTitle;
      document.getElementById('ins-print-patient-name').textContent = p.name || '';
      document.getElementById('ins-print-diagnosis').textContent = diagnosis || '-';
      document.getElementById('ins-print-sessions').textContent = toArabicDigits(sessionsText);
      document.getElementById('ins-print-date').textContent = `تحريراً في: ${toArabicDigits(todayLabel)}`;

      const notesContainer = document.getElementById('ins-print-notes-container');
      const notesEl = document.getElementById('ins-print-notes');
      if (notesContainer && notesEl) {
        if (notes) {
          notesEl.textContent = notes;
          notesContainer.style.display = 'block';
        } else {
          notesEl.textContent = '';
          notesContainer.style.display = 'none';
        }
      }

      // Gender-correct wording when known; falls back to the neutral
      // slash form for older patient records saved before this field existed.
      const honorificEl = document.getElementById('ins-print-honorific');
      const sufferVerbEl = document.getElementById('ins-print-verb-suffer');
      if (p.gender === 'male') {
        honorificEl.textContent = 'السيد';
        sufferVerbEl.textContent = 'يعاني';
      } else if (p.gender === 'female') {
        honorificEl.textContent = 'السيدة';
        sufferVerbEl.textContent = 'تعاني';
      } else {
        honorificEl.textContent = 'السيد/ة';
        sufferVerbEl.textContent = 'يعاني/تعاني';
      }

      this.app.closeModal('modal-insurance-letter');
      this.app.closeModal('modal-patient-docs');

      const printEl = document.getElementById('printable-insurance-letter');
      if (printEl) printEl.style.display = 'block';
      document.body.classList.add('printing-insurance-letter');

      setTimeout(() => {
        window.print();
        const cleanPrintClass = () => {
          document.body.classList.remove('printing-insurance-letter');
          if (printEl) printEl.style.display = 'none';
          window.removeEventListener('afterprint', cleanPrintClass);
        };
        window.addEventListener('afterprint', cleanPrintClass, { once: true });
        setTimeout(cleanPrintClass, 3000);
      }, 150);
    } catch (err) {
      this.app.showAlert('تعذر حفظ/طباعة الخطاب: ' + err.message, 'خطأ', 'danger');
    }
  }

  // ================= Patient Documents Hub (نافذة المستندات والطباعة) =================
  openPatientDocsModal(patientId, options = {}) {
    const p = this.patients.find(item => item.id === patientId);
    if (!p) return;

    this.activeDocsPatientId = patientId;
    this.openedFromDocs = false;
    document.getElementById('p-docs-modal-name').textContent = p.name;
    const isIns = p.billing === 'insurance';
    const cType = p.contractType === 'indirect' ? 'غير مباشر' : 'مباشر';
    document.getElementById('p-docs-modal-info').textContent = isIns
      ? `${p.insuranceCompany || 'شركة التأمين'} (${cType}) • السن: ${toArabicDigits(p.age)} سنة`
      : `مريض نقدي • كود: ${toArabicDigits(p.id.slice(-5))} • السن: ${toArabicDigits(p.age)} سنة`;

    const badge = document.getElementById('p-docs-modal-badge');
    if (badge) {
      badge.className = `badge ${isIns ? 'badge-direct' : 'badge-cash'}`;
      badge.textContent = isIns ? 'تأمين' : 'نقدي';
    }

    const container = document.getElementById('p-docs-actions-container');
    if (!container) return;

    // Prevent ghost clicks (touch bleed-through) when opening or returning from sub-modals
    container.style.pointerEvents = 'none';
    setTimeout(() => {
      if (container) container.style.pointerEvents = 'auto';
    }, 280);

    if (!isIns) {
      // Cash Patient Actions
      container.innerHTML = `
        <button type="button" class="btn btn-outline" onclick="patientsManager.openPatientSessionsModal('${p.id}')" style="justify-content: flex-start; padding: 12px 16px; border-radius: 10px; font-weight: 800; font-size: 0.95rem; gap: 12px; border-color: rgba(3, 105, 161, 0.4); background: rgba(3, 105, 161, 0.05);">
          <i class="fa-solid fa-clock-rotate-left" style="font-size: 1.3rem; color: var(--primary);"></i>
          <div style="text-align: right;">
            <div style="color: var(--primary);">عرض سجل الجلسات والكشوفات</div>
            <small style="color: var(--text-muted); font-weight: 600; font-size: 0.74rem;">سجل الجلسات الكامل، التواريخ، الأطباء المعالجون، وحالة الدفع</small>
          </div>
        </button>
        <button type="button" class="btn btn-outline" onclick="patientsManager.openCashReceiptModal('${p.id}')" style="justify-content: flex-start; padding: 12px 16px; border-radius: 10px; font-weight: 800; font-size: 0.95rem; gap: 12px; border-color: var(--border-color); background: var(--bg-surface);">
          <i class="fa-solid fa-receipt" style="font-size: 1.3rem; color: var(--success);"></i>
          <div style="text-align: right;">
            <div>طباعة إيصال استلام نقدية</div>
            <small style="color: var(--text-muted); font-weight: 600; font-size: 0.74rem;">إيصال معتمد بالمبلغ والبيان لجلسات المريض</small>
          </div>
        </button>
        <button type="button" class="btn btn-outline" onclick="patientsManager.openMedicalStatementModal('${p.id}')" style="justify-content: flex-start; padding: 12px 16px; border-radius: 10px; font-weight: 800; font-size: 0.95rem; gap: 12px; border-color: var(--border-color); background: var(--bg-surface);">
          <i class="fa-solid fa-file-lines" style="font-size: 1.3rem; color: var(--primary);"></i>
          <div style="text-align: right;">
            <div>إصدار إفادة طبية (إلى من يهمه الأمر)</div>
            <small style="color: var(--text-muted); font-weight: 600; font-size: 0.74rem;">تقرير بالتشخيص ونسبة التحسن وملاحظات الجلسات</small>
          </div>
        </button>
      `;
    } else {
      // Insurance Patient Actions
      const hasExplicitRenewal = Boolean(
        (Array.isArray(p.approvalCycles) && p.approvalCycles.length > 1) ||
        p.lastRenewalDate
      );
      container.innerHTML = `
        <button type="button" class="btn btn-outline" onclick="patientsManager.openPatientSessionsModal('${p.id}')" style="justify-content: flex-start; padding: 12px 16px; border-radius: 10px; font-weight: 800; font-size: 0.95rem; gap: 12px; border-color: rgba(3, 105, 161, 0.4); background: rgba(3, 105, 161, 0.05);">
          <i class="fa-solid fa-clock-rotate-left" style="font-size: 1.3rem; color: var(--primary);"></i>
          <div style="text-align: right;">
            <div style="color: var(--primary);">عرض سجل الجلسات والكشوفات</div>
            <small style="color: var(--text-muted); font-weight: 600; font-size: 0.74rem;">سجل الجلسات بالجواب والدورة الحالية، التواريخ، والأطباء المعالجون</small>
          </div>
        </button>
        <button type="button" class="btn btn-outline" onclick="patientsManager.openMedicalStatementModal('${p.id}')" style="justify-content: flex-start; padding: 12px 16px; border-radius: 10px; font-weight: 800; font-size: 0.95rem; gap: 12px; border-color: var(--border-color); background: var(--bg-surface);">
          <i class="fa-solid fa-file-lines" style="font-size: 1.3rem; color: var(--primary);"></i>
          <div style="text-align: right;">
            <div>إصدار إفادة طبية (إلى من يهمه الأمر)</div>
            <small style="color: var(--text-muted); font-weight: 600; font-size: 0.74rem;">تقرير بالتشخيص ونسبة التحسن وملاحظات الجلسات</small>
          </div>
        </button>
        <button type="button" class="btn btn-outline" onclick="patientsManager.openRenewApprovalModal('${p.id}')" style="justify-content: flex-start; padding: 12px 16px; border-radius: 10px; font-weight: 800; font-size: 0.95rem; gap: 12px; border-color: var(--border-color); background: var(--bg-surface);">
          <i class="fa-solid fa-rotate-right" style="font-size: 1.3rem; color: #0284c7;"></i>
          <div style="text-align: right;">
            <div>تجديد جواب الموافقة (وبدء دورة جديدة)</div>
            <small style="color: var(--text-muted); font-weight: 600; font-size: 0.74rem;">اعتماد جواب جديد وتصفير العداد للبدء من الجلسة 1</small>
          </div>
        </button>
        ${hasExplicitRenewal ? `
        <button type="button" class="btn btn-outline" onclick="patientsManager.promptRollbackLastApprovalCycle('${p.id}')" style="justify-content: flex-start; padding: 12px 16px; border-radius: 10px; font-weight: 800; font-size: 0.95rem; gap: 12px; border-color: rgba(234, 88, 12, 0.4); background: rgba(254, 242, 242, 0.4);">
          <i class="fa-solid fa-arrow-rotate-left" style="font-size: 1.3rem; color: #ea580c;"></i>
          <div style="text-align: right;">
            <div style="color: #ea580c;">التراجع عن تجديد الموافقة (إلغاء الدورة الحالية)</div>
            <small style="color: var(--text-muted); font-weight: 600; font-size: 0.74rem;">إلغاء آخر تجديد واستعادة الدورة السابقة وإعادة ترقيم الجلسات تلقائياً</small>
          </div>
        </button>
        ` : ''}
        <button type="button" class="btn btn-outline" onclick="patientsManager.openInsuranceLetterFromRow('${p.id}')" style="justify-content: flex-start; padding: 12px 16px; border-radius: 10px; font-weight: 800; font-size: 0.95rem; gap: 12px; border-color: var(--border-color); background: var(--bg-surface);">
          <i class="fa-solid fa-file-shield" style="font-size: 1.3rem; color: #2563eb;"></i>
          <div style="text-align: right;">
            <div>طباعة خطاب تجديد تأمين (A5)</div>
            <small style="color: var(--text-muted); font-weight: 600; font-size: 0.74rem;">خطاب رسمي لشركة التأمين بطلب تجديد الجلسات</small>
          </div>
        </button>
        <button type="button" class="btn btn-outline" onclick="patientsManager.openBatchHomeVisitsModal('${p.id}')" style="justify-content: flex-start; padding: 12px 16px; border-radius: 10px; font-weight: 800; font-size: 0.95rem; gap: 12px; border-color: var(--border-color); background: var(--bg-surface);">
          <i class="fa-solid fa-calendar-check" style="font-size: 1.3rem; color: #0284c7;"></i>
          <div style="text-align: right;">
            <div>تسجيل جوابات الجلسات (مجمعة / منزلية)</div>
            <small style="color: var(--text-muted); font-weight: 600; font-size: 0.74rem;">تسجيل حزمة جلسات حضور بالمركز أو زيارات منزلية لجواب التأمين</small>
          </div>
        </button>
      `;
    }

    this.app.openModal('modal-patient-docs', options);
  }

  openInsuranceLetterFromRow(patientId) {
    this.app.closeModal('modal-patient-docs', { skipHistory: true });
    this.openInsuranceLetterModalForPatient(patientId, true, true);
  }

  // ================= Cash Receipt Methods =================
  openCashReceiptModal(patientId) {
    this.openedFromDocs = true;
    this.activeDocsPatientId = patientId;
    this.app.closeModal('modal-patient-docs', { skipHistory: true });
    const p = this.patients.find(item => item.id === patientId);
    if (!p) return;

    this.activeReceiptPatient = p;
    document.getElementById('receipt-patient-id').value = p.id;
    document.getElementById('receipt-patient-name').value = p.name;
    document.getElementById('receipt-amount').value = '400';
    document.getElementById('receipt-item-desc').value = 'جلسة علاج طبيعي';
    document.getElementById('receipt-date').value = toArabicDate(getLocalDateStr());

    this.app.openModal('modal-cash-receipt', { noSlide: true, alreadyInHistory: true });
  }

  printCashReceipt() {
    if (this._isPrinting) return;
    this._isPrinting = true;
    setTimeout(() => { this._isPrinting = false; }, 800);

    const p = this.activeReceiptPatient;
    if (!p) return;

    const amount = document.getElementById('receipt-amount')?.value || '400';
    const itemDesc = document.getElementById('receipt-item-desc')?.value.trim() || 'جلسة علاج طبيعي';
    const dateVal = toISODate(document.getElementById('receipt-date')?.value) || getLocalDateStr();

    const isFemaleReceipt = (p.gender === 'female');
    const isMaleReceipt = (p.gender === 'male');
    const receiptHonorificEl = document.getElementById('receipt-print-honorific');
    if (receiptHonorificEl) {
      receiptHonorificEl.textContent = isFemaleReceipt ? 'السيدة' : (isMaleReceipt ? 'السيد' : 'السيد / السيدة');
    }

    document.getElementById('receipt-print-patient-name').textContent = p.name;
    document.getElementById('receipt-print-amount-text').textContent = formatCurrencyArabic(amount);
    document.getElementById('receipt-print-item-desc').textContent = itemDesc;
    const receiptDateValEl = document.getElementById('receipt-print-date-val');
    if (receiptDateValEl) {
      receiptDateValEl.textContent = toArabicDate(dateVal);
    } else {
      const receiptDateContainer = document.getElementById('receipt-print-date');
      if (receiptDateContainer) {
        receiptDateContainer.innerHTML = `تحريراً في: <bdi dir="rtl">${escapeHTML(toArabicDate(dateVal))}</bdi>`;
      }
    }

    this.app.closeModal('modal-cash-receipt');
    this.app.closeModal('modal-patient-docs');

    const printEl = document.getElementById('printable-cash-receipt');
    if (printEl) printEl.style.display = 'block';
    document.body.classList.add('printing-receipt');

    setTimeout(() => {
      window.print();
      const cleanup = () => {
        document.body.classList.remove('printing-receipt');
        if (printEl) printEl.style.display = 'none';
        window.removeEventListener('afterprint', cleanup);
      };
      window.addEventListener('afterprint', cleanup, { once: true });
      setTimeout(cleanup, 3000);
    }, 150);
  }

  // ================= Medical Statement Methods =================
  openMedicalStatementModal(patientId) {
    this.openedFromDocs = true;
    this.activeDocsPatientId = patientId;
    this.app.closeModal('modal-patient-docs', { skipHistory: true });
    const p = this.patients.find(item => item.id === patientId);
    if (!p) return;

    this.activeStatementPatient = p;
    document.getElementById('statement-patient-id').value = p.id;
    document.getElementById('statement-patient-name').value = p.name;
    
    // Fetch diagnosis directly from the patient's clinical sheet (or patient record) without hardcoded fallback
    const sheetDiag = (p.clinicalSheet && p.clinicalSheet.diagnosis)
      ? p.clinicalSheet.diagnosis.trim()
      : (p.diagnosis ? p.diagnosis.trim() : '');
    document.getElementById('statement-diagnosis').value = sheetDiag;

    // Clear body text so it relies cleanly on the placeholder without forcing the user to erase
    document.getElementById('statement-body-text').value = '';
    document.getElementById('statement-date').value = toArabicDate(getLocalDateStr());

    this.app.openModal('modal-medical-statement', { noSlide: true, alreadyInHistory: true });
  }

  printMedicalStatement() {
    if (this._isPrinting) return;
    this._isPrinting = true;
    setTimeout(() => { this._isPrinting = false; }, 800);

    const p = this.activeStatementPatient;
    if (!p) return;

    const diag = document.getElementById('statement-diagnosis')?.value.trim() || '-';
    const bodyText = document.getElementById('statement-body-text')?.value.trim() || '';
    const dateVal = toISODate(document.getElementById('statement-date')?.value) || getLocalDateStr();

    const isFemaleStmt = (p.gender === 'female');
    const isMaleStmt = (p.gender === 'male');
    const stmtHonorificEl = document.getElementById('statement-print-honorific');
    const stmtRelVerbEl = document.getElementById('statement-print-rel-verb');

    if (stmtHonorificEl) {
      stmtHonorificEl.textContent = isFemaleStmt ? 'السيدة' : (isMaleStmt ? 'السيد' : 'السيد / السيدة');
    }
    if (stmtRelVerbEl) {
      stmtRelVerbEl.textContent = isFemaleStmt ? 'والتي تعاني من:' : (isMaleStmt ? 'والذي يعاني من:' : 'والذي / والتي تعاني من:');
    }

    document.getElementById('statement-print-patient-name').textContent = p.name;
    document.getElementById('statement-print-diagnosis').textContent = diag;
    document.getElementById('statement-print-custom-body').textContent = toArabicDigits(bodyText);
    document.getElementById('statement-print-date').textContent = `تحريراً في: ${toArabicDate(dateVal)}`;

    this.app.closeModal('modal-medical-statement');
    this.app.closeModal('modal-patient-docs');

    const printEl = document.getElementById('printable-medical-statement');
    if (printEl) printEl.style.display = 'block';
    document.body.classList.add('printing-statement');

    setTimeout(() => {
      window.print();
      const cleanup = () => {
        document.body.classList.remove('printing-statement');
        if (printEl) printEl.style.display = 'none';
        window.removeEventListener('afterprint', cleanup);
      };
      window.addEventListener('afterprint', cleanup, { once: true });
      setTimeout(cleanup, 3000);
    }, 150);
  }


    // ================= Batch Home Visits Methods (جوابات التأمين والزيارات المنزلية) =================
  setBatchSessionType(type) {
    this.batchSessionType = type; // 'home_visit' | 'clinic_batch'
    const isHome = (type === 'home_visit');

    const radioHome = document.querySelector('input[name="batch-session-type"][value="home_visit"]');
    const radioClinic = document.querySelector('input[name="batch-session-type"][value="clinic_batch"]');
    if (radioHome && isHome) radioHome.checked = true;
    if (radioClinic && !isHome) radioClinic.checked = true;

    const btnHome = document.getElementById('btn-type-home-visit');
    const btnClinic = document.getElementById('btn-type-clinic-batch');

    if (btnHome && btnClinic) {
      if (isHome) {
        btnHome.style.border = '1.5px solid #059669';
        btnHome.style.background = 'rgba(5, 150, 105, 0.12)';
        btnHome.style.color = '#059669';

        btnClinic.style.border = '1.5px solid var(--border-color)';
        btnClinic.style.background = 'var(--bg-surface)';
        btnClinic.style.color = 'var(--text-muted)';
      } else {
        btnClinic.style.border = '1.5px solid var(--primary)';
        btnClinic.style.background = 'rgba(2, 132, 199, 0.12)';
        btnClinic.style.color = 'var(--primary)';

        btnHome.style.border = '1.5px solid var(--border-color)';
        btnHome.style.background = 'var(--bg-surface)';
        btnHome.style.color = 'var(--text-muted)';
      }
    }

    const titleEl = document.getElementById('modal-batch-title-text');
    if (titleEl) {
      titleEl.innerHTML = isHome
        ? '<i class="fa-solid fa-house-chimney-medical" style="color: #059669;"></i> <span>تسجيل جواب زيارات منزلية</span>'
        : '<i class="fa-solid fa-hospital-user text-primary"></i> <span>تسجيل جلسات مجمعة بالمركز</span>';
    }

    const docLabel = document.getElementById('batch-hv-doc-label');
    if (docLabel) {
      docLabel.innerHTML = isHome
        ? '<i class="fa-solid fa-user-doctor text-primary"></i> الطبيب المعالج (الذي أجرى الزيارات) <span class="required-star">*</span>'
        : '<i class="fa-solid fa-user-doctor text-primary"></i> الطبيب المعالج بالمركز <span class="required-star">*</span>';
    }

    const preLabel = document.getElementById('batch-hv-presettled-label');
    if (preLabel) {
      preLabel.textContent = isHome
        ? 'زيارات سابقة تم تسويتها مسبقاً مع الطبيب (أرشيف مسوّى - لا تظهر قيد التسوية)'
        : 'جلسات سابقة مسواة مسبقاً (أرشيف مسوّى - لا تظهر قيد التسوية)';
    }
  }

  setBatchPattern(pattern) {
    this.batchHvSelectedPattern = pattern || 'sat_mon_wed';
    const patterns = ['sat_mon_wed', 'sun_tue_thu', 'both'];

    patterns.forEach((p) => {
      const btn = document.querySelector(`.btn-batch-pattern[data-pattern="${p}"]`);
      if (!btn) return;
      const isActive = p === this.batchHvSelectedPattern;
      btn.classList.toggle('active', isActive);

      if (isActive) {
        btn.style.setProperty('background', 'var(--primary)', 'important');
        btn.style.setProperty('color', '#ffffff', 'important');
        btn.style.setProperty('border', '1.5px solid var(--primary)', 'important');
        btn.style.setProperty('box-shadow', '0 2px 8px rgba(2, 132, 199, 0.35)', 'important');
      } else {
        btn.style.setProperty('background', 'transparent', 'important');
        btn.style.setProperty('color', 'var(--text-main)', 'important');
        btn.style.setProperty('border', '1.5px solid var(--border-color)', 'important');
        btn.style.removeProperty('box-shadow');
      }
    });
  }

  async openBatchHomeVisitsModal(patientId, defaultType = 'clinic_batch') {
    const p = this.patients.find((item) => item.id === patientId);
    if (!p) return;

    this.openedFromDocs = true;
    this.activeDocsPatientId = patientId;
    this.activeBatchPatient = p;
    this.batchHvDates = [];
    this.batchHvSelectedPattern = 'sat_mon_wed';
    this.batchSessionType = defaultType;

    const nameEl = document.getElementById('batch-hv-patient-name');
    if (nameEl) nameEl.textContent = p.name;

    const infoEl = document.getElementById('batch-hv-patient-info');
    const isIns = p.billing === 'insurance';
    const cType = p.contractType === 'indirect' ? 'غير مباشر' : 'مباشر';
    if (infoEl) {
      infoEl.textContent = isIns
        ? `${p.insuranceCompany || 'شركة التأمين'} (${cType}) • السن: ${toArabicDigits(p.age || '-')} سنة`
        : `مريض نقدي • كود: ${toArabicDigits(p.id.slice(-5))} • السن: ${toArabicDigits(p.age || '-')} سنة`;
    }

    const badge = document.getElementById('batch-hv-patient-badge');
    if (badge) {
      badge.className = `badge ${isIns ? 'badge-direct' : 'badge-cash'}`;
      badge.textContent = isIns ? 'تأمين' : 'نقدي';
    }

    // Set and sync batch session type (Home vs Clinic)
    this.setBatchSessionType(defaultType);

    // Populate Doctor Dropdown with full doctor objects
    const docSelect = document.getElementById('batch-hv-doctor');
    if (docSelect) {
      const doctorObjects = await db.getDoctorsList();
      docSelect.innerHTML = '<option value="">-- اضغط لاختيار الطبيب المعالج --</option>' + (doctorObjects || []).map((d) => {
        const cleanName = formatDoctorName(d.name || '');
        const isSel = (p.doctorId && d.uid === p.doctorId) ? 'selected' : '';
        return `<option value="${escapeHTML(d.uid)}" data-name="${escapeHTML(cleanName)}" ${isSel}>${escapeHTML(cleanName)}</option>`;
      }).join('');

      if (p.doctorId && doctorObjects.some((d) => d.uid === p.doctorId)) {
        docSelect.value = p.doctorId;
      } else {
        docSelect.value = '';
      }

      if (this.app?.updateCustomSelectDisplay) {
        this.app.updateCustomSelectDisplay('batch-hv-doctor');
      }
    }

    // Default start date = today
    const startDateInput = document.getElementById('batch-hv-start-date');
    if (startDateInput) startDateInput.value = toArabicDate(getLocalDateStr());

    // Default count
    const countInput = document.getElementById('batch-hv-count');
    if (countInput) countInput.value = p.approvedSessions || 12;

    // Reset and visually apply default pattern selection
    this.setBatchPattern('sat_mon_wed');

    // Ensure pattern click listeners are actively wired
    document.querySelectorAll('.btn-batch-pattern').forEach((btn) => {
      if (!btn._hasPatternListener) {
        btn._hasPatternListener = true;
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          const pat = e.currentTarget.getAttribute('data-pattern') || 'sat_mon_wed';
          this.setBatchPattern(pat);
        });
      }
    });

    // Reset presettled checkbox
    const preChk = document.getElementById('batch-hv-presettled');
    if (preChk) preChk.checked = false;

    const refInput = document.getElementById('batch-hv-letter-ref');
    if (refInput) refInput.value = '';

    this.renderBatchHvDates();
    this.app.closeModal('modal-patient-docs', { skipHistory: true });
    this.app.openModal('modal-batch-home-visits', { noSlide: true, alreadyInHistory: true });
  }

  generateBatchHomeVisitDates() {
    const countInput = document.getElementById('batch-hv-count');
    const startDateInput = document.getElementById('batch-hv-start-date');

    const totalCount = Math.min(50, Math.max(1, parseInt(countInput?.value, 10) || 12));
    const rawStart = startDateInput?.dataset?.isoDate || startDateInput?.value || '';
    const startStr = toISODate(rawStart) || getLocalDateStr();

    const pattern = this.batchHvSelectedPattern || 'sat_mon_wed';
    let allowedDays;
    if (pattern === 'sun_tue_thu') {
      allowedDays = [0, 2, 4];
    } else if (pattern === 'both' || pattern === 'sat_to_thu' || pattern === 'all_week') {
      allowedDays = [0, 1, 2, 3, 4, 6];
    } else {
      allowedDays = [6, 1, 3];
    }

    const generated = [];
    const curDate = new Date(startStr + 'T00:00:00');

    let safetyCounter = 0;
    while (generated.length < totalCount && safetyCounter < 150) {
      safetyCounter++;
      const dayOfWeek = curDate.getDay();

      if (dayOfWeek !== 5 && allowedDays.includes(dayOfWeek)) {
        const y = curDate.getFullYear();
        const m = String(curDate.getMonth() + 1).padStart(2, '0');
        const d = String(curDate.getDate()).padStart(2, '0');
        generated.push(`${y}-${m}-${d}`);
      }
      curDate.setDate(curDate.getDate() + 1);
    }

    this.batchHvDates = generated;
    this.renderBatchHvDates();
  }

  renderBatchHvDates() {
    const container = document.getElementById('batch-hv-dates-chips');
    const countEl = document.getElementById('batch-hv-dates-count');
    if (countEl) countEl.textContent = this.batchHvDates.length;

    if (!container) return;

    if (!this.batchHvDates || this.batchHvDates.length === 0) {
      container.innerHTML = '<span style="color: var(--text-muted); font-size: 0.8rem; margin: auto;">اضغط على "توليد قائمة التواريخ" أو أضف تواريخ يدوياً أدناه</span>';
      return;
    }

    const dayNames = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

    container.innerHTML = this.batchHvDates.map((dateStr, idx) => {
      const dObj = new Date(dateStr + 'T00:00:00');
      const dName = dayNames[dObj.getDay()] || '';
      return `
        <span class="badge" style="background: rgba(2, 132, 199, 0.12); color: #0284c7; border: 1px solid rgba(2, 132, 199, 0.3); padding: 4px 8px; font-size: 0.78rem; font-weight: 700; border-radius: 6px; display: inline-flex; align-items: center; gap: 6px;">
          <span>${idx + 1}. ${dateStr} (${dName})</span>
          <button type="button" class="btn-remove-batch-date" data-index="${idx}" style="background: transparent; border: none; color: #ef4444; font-weight: 800; cursor: pointer; padding: 0 2px; font-size: 0.85rem;" title="حذف هذا التاريخ">&times;</button>
        </span>
      `;
    }).join('');

    container.querySelectorAll('.btn-remove-batch-date').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const idx = parseInt(e.currentTarget.getAttribute('data-index'), 10);
        if (!isNaN(idx)) {
          this.removeBatchHvDate(idx);
        }
      });
    });
  }

  removeBatchHvDate(idx) {
    if (idx >= 0 && idx < this.batchHvDates.length) {
      this.batchHvDates.splice(idx, 1);
      this.renderBatchHvDates();
    }
  }

  addBatchHvSingleDate() {
    const input = document.getElementById('batch-hv-manual-date');
    const rawVal = input?.dataset?.isoDate || input?.value?.trim() || '';
    const val = toISODate(rawVal);
    if (!val) {
      this.app.showToast('من فضلك حدد تاريخاً لإضافته', 'warning');
      return;
    }

    const dObj = new Date(val + 'T00:00:00');
    if (dObj.getDay() === 5) {
      this.app.showAlert('يوم الجمعة عطلة رسمية بالمركز ولا يمكن تسجيل جلسات فيه.', 'تنبيه عطلة', 'warning');
      return;
    }

    if (!this.batchHvDates.includes(val)) {
      this.batchHvDates.push(val);
      this.batchHvDates.sort();
      this.renderBatchHvDates();
      if (input) {
        input.value = '';
        delete input.dataset.isoDate;
      }
    } else {
      this.app.showToast('هذا التاريخ مضاف بالفعل في القائمة', 'info');
    }
  }

  async handleSaveBatchHomeVisits(e) {
    if (e && e.preventDefault) e.preventDefault();

    if (!this.activeBatchPatient) {
      this.app.showAlert('بيانات المريض غير متوفرة', 'خطأ', 'danger');
      return;
    }

    const docSelect = document.getElementById('batch-hv-doctor');
    const doctorUid = docSelect?.value;
    const selectedOpt = docSelect && docSelect.selectedIndex >= 0 ? docSelect.options[docSelect.selectedIndex] : null;
    const doctorName = selectedOpt ? formatDoctorName(selectedOpt.getAttribute('data-name') || selectedOpt.text || '') : '';

    if (!doctorUid) {
      this.app.showAlert('من فضلك اختر الطبيب المعالج الذي أجرى الزيارات.', 'بيانات ناقصة', 'warning');
      return;
    }

    if (!this.batchHvDates || this.batchHvDates.length === 0) {
      this.app.showAlert('يجب توليد أو إضافة تاريخ جلسة واحدة على الأقل.', 'بيانات ناقصة', 'warning');
      return;
    }

    const isPreSettled = Boolean(document.getElementById('batch-hv-presettled')?.checked);
    const letterRef = document.getElementById('batch-hv-letter-ref')?.value?.trim() || '';

    const p = this.activeBatchPatient;
    const saveBtn = document.getElementById('btn-submit-batch-hv');
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> جاري تسجيل الجلسات...';
    }

    const isHome = (this.batchSessionType === 'home_visit');
    const labelType = isHome ? 'زيارة منزلية' : 'جلسات مجمعة بالمركز';
    const preSettledFlag = isPreSettled;
    const approvedTotal = parseInt(p.approvedSessions, 10) || 12;

    // 1. Fetch existing sessions for this patient to compute correct chronological sequence
    const existingPatientSessions = (await db.getSessionsForPatient(p.id, false, p.name)) || [];
    const nonExamsExisting = existingPatientSessions.filter(s =>
      (s.entryType === 'session' || !s.entryType) && s.status !== 'cancelled'
    );

    // 2. Draft new batch sessions with unique IDs (ensuring insurance parity and active status)
    const isInsurance = (p.billing === 'insurance') || Boolean(p.insuranceCompany && String(p.insuranceCompany).trim().length > 0) || (p.payType === 'insurance');
    const insCompany = p.insuranceCompany || p.insuranceName || '';

    const batchPackageId = 'pkg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
    const newSessionDrafts = this.batchHvDates.map((dateStr) => {
      const sessionId = 'batch_' + Date.now() + '_' + Math.random().toString(36).substring(2, 9);
      const isoDate = toISODate(dateStr) || dateStr;
      return {
        id: sessionId,
        batchId: batchPackageId,
        entryType: 'session',
        status: 'active',
        patientId: p.id,
        patientName: p.name,
        doctor: formatDoctorName(doctorName),
        doctorUid: doctorUid,
        date: isoDate,
        payType: isInsurance ? 'insurance' : (p.billing || 'cash'),
        billing: isInsurance ? 'insurance' : (p.billing || 'cash'),
        contractType: p.contractType || 'direct',
        insuranceName: isInsurance ? (insCompany || 'تأمين') : 'نقدي',
        programType: p.programType || p.clinicalSheet?.programType || 'regular',
        sessionPricingType: p.programType || 'regular',
        bodyParts: p.treatedParts || p.clinicalSheet?.treatedParts || [],
        bodyPartsCount: (p.treatedParts && p.treatedParts.length) || p.approvedBodyParts || 1,
        amountPaid: 0,
        isHomeVisit: isHome,
        visitType: isHome ? 'home' : 'clinic',
        isPreSettled: preSettledFlag,
        letterRef: letterRef,
        notes: `${labelType} - جواب تأمين${letterRef ? ` (${letterRef})` : ''}${preSettledFlag ? ' • مسواة مسبقاً' : ''}`
      };
    });

    // 3. Combine existing + new drafts and sequence chronologically (Option A)
    const combined = [...nonExamsExisting, ...newSessionDrafts];
    combined.sort((a, b) => {
      const dateA = toISODate(a.date) || (a.date || '');
      const dateB = toISODate(b.date) || (b.date || '');
      const dComp = dateA.localeCompare(dateB);
      if (dComp !== 0) return dComp;
      const tA = a.createdAt || a.recordedAt || '';
      const tB = b.createdAt || b.recordedAt || '';
      if (tA && tB) return tA.localeCompare(tB);
      return (a.id || '').localeCompare(b.id || '');
    });

    // 4. Assign sessionNumber and cycleNumber to all sessions in the sequence using cycle start dates
    const newIds = new Set(newSessionDrafts.map(n => n.id));
    const sessionsToCreate = [];

    const hasExplicitRenewal = Boolean(p.lastRenewalDate || (Array.isArray(p.approvalCycles) && p.approvalCycles.length > 1));
    const seqMap = sequencePatientSessionsChronologically(combined, approvedTotal, {
      currentApprovalStartDate: hasExplicitRenewal ? p.currentApprovalStartDate : '',
      approvalCycles: hasExplicitRenewal ? p.approvalCycles : null
    });

    combined.forEach((s, idx) => {
      const seqInfo = seqMap.get(s.id);
      const numInCycle = seqInfo ? seqInfo.sessionNumber : ((idx % approvedTotal) + 1);
      const cycleNum = seqInfo ? seqInfo.cycleNumber : (Math.floor(idx / approvedTotal) + 1);

      if (newIds.has(s.id)) {
        s.sessionNumber = numInCycle;
        s.cycleNumber = cycleNum;
        s.approvedSessionsTotal = approvedTotal;
        sessionsToCreate.push(s);
      } else if (s.sessionNumber !== numInCycle || s.cycleNumber !== cycleNum) {
        // Existing session whose sequence shifted chronologically due to retroactive past sessions
        s.sessionNumber = numInCycle;
        s.cycleNumber = cycleNum;
        s.approvedSessionsTotal = approvedTotal;
        sessionsToCreate.push(s);
      }
    });

    try {
      const currentUser = (typeof window !== 'undefined' && window.auth?.getCurrentUser) ? window.auth.getCurrentUser() : null;
      await db.saveBatchSessions(sessionsToCreate, currentUser);

      this.app.closeModal('modal-batch-home-visits');
      this.app.showToast(isHome
        ? `تم بنجاح تسجيل جواب الزيارات المنزلية (${toArabicDigits(sessionsToCreate.length)} زيارة) للمريض ${p.name}`
        : `تم بنجاح تسجيل الجلسات المجمعة بالمركز (${toArabicDigits(sessionsToCreate.length)} جلسة) للمريض ${p.name}`
      );

      if (this.currentSheetPatient?.id === p.id) {
        await this.openPatientClinicalSheet(p.id);
      }

      if (this.app?.doctorDashboardManager && typeof this.app.doctorDashboardManager.render === 'function') {
        this.app.doctorDashboardManager.render().catch(() => {});
      }
      if (this.app?.sessionsManager && typeof this.app.sessionsManager.updateHomeVisitsBadge === 'function') {
        this.app.sessionsManager.updateHomeVisitsBadge().catch(() => {});
      }
      this.activeBatchPatient = null;
      this.batchHvDates = [];
    } catch (err) {
      this.app.showAlert('تعذر تسجيل حزمة الجلسات: ' + err.message, 'خطأ', 'danger');
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.innerHTML = '<i class="fa-solid fa-check-double"></i> تأكيد وحفظ الجواب بالكامل';
      }
    }
  }


}
