import { db } from './db.js';
import { auth } from './auth.js';
import { DEFAULT_APPT_SLOTS, parseSlotKey } from './appointments.js';
import {
  escapeHTML,
  formatDoctorName,
  getLocalDateStr,
  toArabicDigits
} from './utils.js';

// =========================================================================
// ASCPT Clinic PWA — Appointments Reception Waiting List & Walk-in Module
// Dedicated Manager for Reception Live Queue, Patient Arrival Check-in,
// and Walk-in Emergency Attendance Lifecycle
// =========================================================================

export class AppointmentsWaitingManager {
  constructor(appointmentsManager) {
    this.appointmentsManager = appointmentsManager;
    this.app = appointmentsManager?.app || window.app;
  }

  get appointments() { return this.appointmentsManager?.appointments || []; }
  set appointments(v) { if (this.appointmentsManager) this.appointmentsManager.appointments = v; }
  get doctors() { return this.appointmentsManager?.doctors || []; }
  get patients() { return this.appointmentsManager?.patients || []; }
  get slots() { return this.appointmentsManager?.slots || []; }
  get selectedDate() { return this.appointmentsManager?.selectedDate || ''; }
  get receptionDocFilter() { return this.appointmentsManager?.receptionDocFilter || 'all'; }
  set receptionDocFilter(v) { if (this.appointmentsManager) this.appointmentsManager.receptionDocFilter = v; }
  get isReceptionListExpanded() { return this.appointmentsManager?.isReceptionListExpanded || false; }
  set isReceptionListExpanded(v) { if (this.appointmentsManager) this.appointmentsManager.isReceptionListExpanded = v; }

  loadAll() { return this.appointmentsManager.loadAll(); }
  getAppointmentsForDate(date) { return this.appointmentsManager.getAppointmentsForDate(date); }
  findClosestSlotIndex(slots) { return this.appointmentsManager.findClosestSlotIndex(slots); }
  render() { return this.appointmentsManager.render(); }

  async renderReceptionWaitingList() {
    const mobileCards = document.getElementById('dashboard-waiting-mobile-cards');
    const badgeCounter = document.getElementById('badge-waiting-count');
    const filterBar = document.getElementById('reception-doc-filter-bar');

    if (!mobileCards) return;

    try {
      const today = getLocalDateStr();
      if (!this.appointments || this.appointments.length === 0) {
        await this.loadAll();
      } else if (this.appointmentsManager) {
        try {
          if (typeof db.getSessions === 'function') {
            this.appointmentsManager.sessions = await db.getSessions(today);
          }
          if ((!this.doctors || this.doctors.length === 0) && typeof db.getDoctorsList === 'function') {
            this.appointmentsManager.doctors = await db.getDoctorsList();
          }
          if ((!this.patients || this.patients.length === 0) && typeof db.getPatients === 'function') {
            this.appointmentsManager.patients = await db.getPatients();
          }
        } catch (_) {}
      }

      const allTodayAppts = this.getAppointmentsForDate(today).filter(a => a.effectiveStatus !== 'cancelled');

      // Populate doctor filter dropdown
      const filterSelect = document.getElementById('reception-doc-filter-select');
      const activeDoctors = (this.doctors || []).filter(d =>
        allTodayAppts.some(a => a.doctorUid === d.uid || (a.doctorName && a.doctorName.includes(d.name)))
      );
      const currentFilter = this.receptionDocFilter || 'all';

      if (filterSelect) {
        let optionsHtml = `<option value="all" ${currentFilter === 'all' ? 'selected' : ''}>كل الأطباء (${toArabicDigits(allTodayAppts.length)})</option>`;
        activeDoctors.forEach(d => {
          const docCount = allTodayAppts.filter(a => a.doctorUid === d.uid || (a.doctorName && a.doctorName.includes(d.name))).length;
          const isSel = currentFilter === d.uid;
          optionsHtml += `<option value="${escapeHTML(d.uid)}" ${isSel ? 'selected' : ''}>${escapeHTML(formatDoctorName(d.name))} (${toArabicDigits(docCount)})</option>`;
        });
        filterSelect.innerHTML = optionsHtml;
        if (this.app?.updateCustomSelectDisplay) {
          this.app.updateCustomSelectDisplay('reception-doc-filter-select');
        }
      }

      // Filter by doctor if selected
      let apptsToRender = allTodayAppts;
      if (this.receptionDocFilter && this.receptionDocFilter !== 'all') {
        const docUid = this.receptionDocFilter;
        const docObj = (this.doctors || []).find(d => d.uid === docUid);
        const docName = docObj?.name || '';
        apptsToRender = apptsToRender.filter(a =>
          a.doctorUid === docUid || (docName && a.doctorName && (a.doctorName === docName || a.doctorName.includes(docName)))
        );
      }

      // Chronological sort
      apptsToRender.sort((a, b) => {
        const { h24: ha, minute: ma } = parseSlotKey(a.timeSlot || a.time || '12:00');
        const { h24: hb, minute: mb } = parseSlotKey(b.timeSlot || b.time || '12:00');
        const minA = ha * 60 + parseInt(ma, 10);
        const minB = hb * 60 + parseInt(mb, 10);
        return minA - minB;
      });

      // Update badge counter with compact numeric indicator
      const waitingCount = allTodayAppts.filter(a => a.effectiveStatus === 'waiting').length;
      const completedClinicallyCount = allTodayAppts.filter(a => a.effectiveStatus === 'completed_clinically').length;
      if (badgeCounter) {
        if (completedClinicallyCount > 0) {
          badgeCounter.textContent = `${toArabicDigits(completedClinicallyCount)}`;
          badgeCounter.title = `${toArabicDigits(completedClinicallyCount)} أنهى الجلسة وبانتظار التسجيل`;
          badgeCounter.style.background = 'var(--success)';
          badgeCounter.style.color = '#fff';
        } else if (waitingCount > 0) {
          badgeCounter.textContent = `${toArabicDigits(waitingCount)}`;
          badgeCounter.title = `${toArabicDigits(waitingCount)} في الانتظار`;
          badgeCounter.style.background = '#d97706';
          badgeCounter.style.color = '#fff';
        } else {
          badgeCounter.textContent = `${toArabicDigits(allTodayAppts.length)}`;
          badgeCounter.title = 'إجمالي مواعيد اليوم';
          badgeCounter.style.background = 'var(--primary)';
          badgeCounter.style.color = '#fff';
        }
      }

      if (apptsToRender.length === 0) {
        const emptyMsg = 'لا توجد مواعيد أو حالات مسجلة في جدول اليوم.';
        if (mobileCards) {
          mobileCards.innerHTML = `<div class="empty-state-card empty-state-box-compact"><i class="fa-regular fa-calendar-check empty-state-card-icon"></i><div class="empty-state-card-title">${emptyMsg}</div></div>`;
        }
        return;
      }

      // Smart Preview Window: Default to first 5 appointments to keep home screen clean
      const PREVIEW_LIMIT = 5;
      const isExpanded = !!this.isReceptionListExpanded;
      const totalCount = apptsToRender.length;
      const visibleAppts = (!isExpanded && totalCount > PREVIEW_LIMIT)
        ? apptsToRender.slice(0, PREVIEW_LIMIT)
        : apptsToRender;

      // Render Dedicated Compact Mobile Cards
      if (mobileCards) {
        let cardsHtml = visibleAppts.map(a => {
          const slotObj = (this.slots || []).find(s => s.key === a.timeSlot);
          const timeDisplay = slotObj ? slotObj.label : (a.time || a.timeSlot || 'موعد اليوم');
          const docName = formatDoctorName(a.doctorName || (this.doctors.find(d => d.uid === a.doctorUid)?.name));

          let statusBadge = '';
          let actionBtn = '';

          if (a.effectiveStatus === 'completed_clinically') {
            statusBadge = `<span class="badge-status-completed"><i class="fa-solid fa-circle-check"></i> أنهى الجلسة</span>`;
            actionBtn = `
              <button type="button" class="btn btn-success btn-sm btn-record-session-now btn-compact-record" data-appt-id="${escapeHTML(a.id)}" data-patient-id="${escapeHTML(a.patientId || '')}" data-patient-name="${escapeHTML(a.patientName)}" data-doc-uid="${escapeHTML(a.doctorUid || '')}" data-doc-name="${escapeHTML(docName)}">
                <i class="fa-solid fa-file-invoice-dollar"></i> <span>تسجيل</span>
              </button>
            `;
          } else if (a.effectiveStatus === 'waiting') {
            statusBadge = `<span class="badge-status-waiting"><i class="fa-solid fa-hourglass-half"></i> بالانتظار</span>`;
            actionBtn = `
              <span class="badge-compact-notified">
                <i class="fa-solid fa-bell"></i> أُخطر الطبيب
              </span>
            `;
          } else if (a.effectiveStatus === 'attended' || a.effectiveStatus === 'completed') {
            statusBadge = `<span class="badge-status-attended"><i class="fa-solid fa-check-double"></i> سُجلت</span>`;
            actionBtn = `
              <button type="button" class="btn btn-outline btn-sm btn-compact-sheet" onclick="window.app?.patientsManager?.openPatientSheet('${escapeHTML(a.patientId || '')}')">
                <i class="fa-solid fa-file-waveform"></i> الشيت
              </button>
            `;
          } else {
            statusBadge = `<span class="badge-status-scheduled"><i class="fa-regular fa-clock"></i> مجدول</span>`;
            actionBtn = `
              <button type="button" class="btn btn-primary btn-sm btn-mark-arrived btn-compact-arrived" data-appt-id="${escapeHTML(a.id)}" data-patient-name="${escapeHTML(a.patientName)}" data-doc-uid="${escapeHTML(a.doctorUid || '')}" data-doc-name="${escapeHTML(docName)}">
                <i class="fa-solid fa-user-check"></i> <span>حضر</span>
              </button>
            `;
          }

          const isCompletedClinically = a.effectiveStatus === 'completed_clinically';

          return `
            <div class="compact-waiting-card ${isCompletedClinically ? 'is-completed-clinically' : ''}">
              <div class="waiting-card-main">
                <div class="waiting-card-row1">
                  <span class="waiting-card-name">${escapeHTML(a.patientName)}</span>
                  ${a.isWalkIn ? '<span class="waiting-card-badge-walkin">مباشر</span>' : ''}
                  ${statusBadge}
                </div>
                <div class="waiting-card-row2">
                  <span><i class="fa-solid fa-user-doctor"></i> ${escapeHTML(docName)}</span>
                  <span class="waiting-card-dot">•</span>
                  <span><i class="fa-regular fa-clock"></i> ${escapeHTML(toArabicDigits(timeDisplay))}</span>
                  ${a.notes ? `<span class="waiting-card-dot">•</span> <span class="waiting-card-notes"><i class="fa-regular fa-comment-dots"></i> ${escapeHTML(a.notes)}</span>` : ''}
                </div>
              </div>
              <div class="waiting-card-action">
                ${actionBtn}
              </div>
            </div>
          `;
        }).join('');

        if (totalCount > PREVIEW_LIMIT) {
          cardsHtml += `
            <div class="expand-appts-wrapper" style="text-align: center; margin-top: 6px;">
              <button type="button" class="btn btn-outline btn-sm w-100 btn-toggle-expand-appts" style="padding: 8px 12px; font-weight: 800; font-size: 0.82rem; border-radius: 10px; display: inline-flex; align-items: center; justify-content: center; gap: 6px; border: 1.5px dashed var(--border-color); background: var(--bg-surface); color: ${isExpanded ? 'var(--text-muted)' : 'var(--primary)'}; cursor: pointer;">
                <i class="fa-solid ${isExpanded ? 'fa-chevron-up' : 'fa-chevron-down'}"></i>
                <span>${isExpanded ? `عرض أقل (إظهار أول ${toArabicDigits(PREVIEW_LIMIT)} مواعيد فقط)` : `عرض باقي مواعيد اليوم (متبقي ${toArabicDigits(totalCount - PREVIEW_LIMIT)} مواعيد)`}</span>
              </button>
            </div>
          `;
        }

        mobileCards.innerHTML = cardsHtml;
      }

      // Bind Action Button Listeners
      const container = document.getElementById('card-dashboard-recent');
      if (container) {
        container.querySelectorAll('.btn-mark-arrived').forEach(btn => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const apptId = btn.getAttribute('data-appt-id');
            this.markPatientArrived(apptId);
          });
        });

        container.querySelectorAll('.btn-record-session-now').forEach(btn => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const apptId = btn.getAttribute('data-appt-id');
            const patientId = btn.getAttribute('data-patient-id');
            const patientName = btn.getAttribute('data-patient-name');
            const docUid = btn.getAttribute('data-doc-uid');
            const docName = btn.getAttribute('data-doc-name');
            if (window.app?.openSessionForAppointment) {
              window.app.openSessionForAppointment({ apptId, patientId, patientName, docUid, docName });
            }
          });
        });

        container.querySelectorAll('.btn-toggle-expand-appts').forEach(btn => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.isReceptionListExpanded = !this.isReceptionListExpanded;
            this.renderReceptionWaitingList();
          });
        });
      }
    } catch (err) {
      console.error('Error rendering reception waiting list:', err);
    }
  }

  async markPatientArrived(apptId) {
    const today = getLocalDateStr();
    const appt = (this.appointments || []).find(a => a.id === apptId);
    if (!appt) return;

    try {
      const dailyStatuses = { ...(appt.dailyStatuses || {}) };
      dailyStatuses[today] = 'waiting';

      const updates = {
        dailyStatuses,
        statusUpdatedAt: new Date().toISOString(),
        arrivedAt: new Date().toISOString()
      };
      const isRecurring = Array.isArray(appt.daysOfWeek) && appt.daysOfWeek.length > 0;
      if (!isRecurring) {
        updates.status = 'waiting';
      }
      await db.updateAppointment(apptId, updates);
      appt.dailyStatuses = dailyStatuses;
      if (!isRecurring) appt.status = 'waiting';

      const docName = formatDoctorName(appt.doctorName || (this.doctors.find(d => d.uid === appt.doctorUid)?.name));
      // Dispatch Push Notification to the doctor
      if (window.app?.notificationsManager) {
        try {
          window.app.notificationsManager.sendNotification({
            type: 'patient_checkin',
            title: `حضور مريض: ${appt.patientName}`,
            body: `المريض ${appt.patientName} وصل الاستقبال وفي انتظار جلسته معك (${docName}).`,
            target: { doctorUid: appt.doctorUid || '', doctorName: docName },
            data: { screen: 'dashboard', patientId: appt.patientId }
          });
        } catch (notifErr) {
          console.warn('Patient arrival notification notice:', notifErr);
        }
      }

      if (this.app?.showToast) {
        this.app.showToast(`تم تأكيد حضور المريض (${appt.patientName}) وإرسال إشعار فوري للطبيب! ✓`, 'success');
      }

      await this.renderReceptionWaitingList();
    } catch (err) {
      console.error('Error marking patient arrived:', err);
      if (this.app?.showAlert) {
        this.app.showAlert('تعذر تسجيل حضور المريض: ' + err.message, 'خطأ', 'danger');
      }
    }
  }

  async openWalkInModal() {
    if ((!this.doctors || this.doctors.length === 0) && this.appointmentsManager && typeof db.getDoctorsList === 'function') {
      try { this.appointmentsManager.doctors = await db.getDoctorsList(); } catch (_) {}
    }
    if ((!this.patients || this.patients.length === 0) && this.appointmentsManager && typeof db.getPatients === 'function') {
      try { this.appointmentsManager.patients = await db.getPatients(); } catch (_) {}
    }
    const pIdInput = document.getElementById('walkin-patient-id');
    const pNameInput = document.getElementById('walkin-patient-name');
    const trigger = document.getElementById('walkin-patient-picker-trigger');
    const notesInput = document.getElementById('walkin-notes');

    if (pIdInput) pIdInput.value = '';
    if (pNameInput) pNameInput.value = '';
    if (trigger) trigger.querySelector('.btn-text').textContent = '-- اضغط للبحث واختيار المريض --';
    if (notesInput) notesInput.value = '';

    // Populate Doctors Dropdown
    const docSel = document.getElementById('walkin-doctor-select');
    if (docSel) {
      docSel.innerHTML = `<option value="">-- اضغط لاختيار الطبيب المعالج --</option>` + (this.doctors || []).map(d =>
        `<option value="${escapeHTML(d.uid)}" data-name="${escapeHTML(formatDoctorName(d.name))}">${escapeHTML(formatDoctorName(d.name))}</option>`
      ).join('');
      this.app?.updateCustomSelectDisplay('walkin-doctor-select');
    }

    // Populate Slots Dropdown
    const slotSel = document.getElementById('walkin-slot-select');
    if (slotSel) {
      const slotsToUse = (this.slots && this.slots.length > 0) ? this.slots : DEFAULT_APPT_SLOTS;
      const bestIdx = this.findClosestSlotIndex(slotsToUse.map(s => ({ slot: s })));
      const defaultSlotKey = slotsToUse[bestIdx]?.key || '15:30';

      slotSel.innerHTML = slotsToUse.map(s =>
        `<option value="${escapeHTML(s.key)}" ${s.key === defaultSlotKey ? 'selected' : ''}>${escapeHTML(s.label)}</option>`
      ).join('');
      this.app?.updateCustomSelectDisplay('walkin-slot-select');
    }

    this.app?.openModal('modal-walkin-attendance');
  }

  selectWalkInPatient(patientId) {
    const patient = (this.patients || []).find(p => p.id === patientId);
    if (!patient) return;

    const pIdInput = document.getElementById('walkin-patient-id');
    const pNameInput = document.getElementById('walkin-patient-name');
    const trigger = document.getElementById('walkin-patient-picker-trigger');

    if (pIdInput) pIdInput.value = patient.id;
    if (pNameInput) pNameInput.value = patient.name;
    if (trigger) trigger.querySelector('.btn-text').textContent = patient.name;

    // Pre-select patient's attending doctor if set
    if (patient.doctor) {
      const docSel = document.getElementById('walkin-doctor-select');
      if (docSel) {
        const matchingOpt = Array.from(docSel.options).find(o =>
          o.getAttribute('data-name') === patient.doctor || o.textContent.includes(patient.doctor) || patient.doctor.includes(o.textContent)
        );
        if (matchingOpt) {
          docSel.value = matchingOpt.value;
          this.app?.updateCustomSelectDisplay('walkin-doctor-select');
        }
      }
    }

    this.app?.closeModal('modal-appt-patient-picker');
  }

  async handleWalkInSubmit(e) {
    if (e) e.preventDefault();
    const patientId = document.getElementById('walkin-patient-id')?.value;
    const patientName = document.getElementById('walkin-patient-name')?.value;
    const docSel = document.getElementById('walkin-doctor-select');
    const doctorUid = docSel?.value;
    const doctorName = docSel?.selectedOptions[0]?.getAttribute('data-name') || docSel?.selectedOptions[0]?.textContent || '';
    const slotKey = document.getElementById('walkin-slot-select')?.value || '15:30';
    const notes = document.getElementById('walkin-notes')?.value || '';

    if (!patientId || !patientName) {
      this.app?.showAlert('يرجى اختيار المريض أولاً من السجل الطبي.', 'تنبيه', 'warning');
      return;
    }
    if (!doctorUid) {
      this.app?.showAlert('يرجى اختيار الطبيب المعالج.', 'تنبيه', 'warning');
      return;
    }

    try {
      const today = getLocalDateStr();
      const patientObj = (this.patients || []).find(p => p.id === patientId);

      const formattedDocName = formatDoctorName(doctorName);
      const walkInAppt = {
        patientId,
        patientName,
        phone: patientObj?.phone || '',
        doctor: formattedDocName,
        doctorName: formattedDocName,
        doctorUid,
        date: today,
        timeSlot: slotKey,
        time: new Date().toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }),
        status: 'waiting',
        dailyStatuses: { [today]: 'waiting' },
        isWalkIn: true,
        arrivedAt: new Date().toISOString(),
        notes: notes ? `حضور مباشر: ${notes}` : 'حضور مباشر (بدون موعد مسبق)',
        createdAt: new Date().toISOString()
      };

      const savedAppt = await db.addAppointment(walkInAppt);
      if (savedAppt && !this.appointments.some(a => a.id === savedAppt.id)) {
        this.appointments.push(savedAppt);
      }

      // Dispatch Push Notification to the doctor
      if (window.app?.notificationsManager) {
        try {
          window.app.notificationsManager.sendNotification({
            type: 'patient_checkin',
            title: `حضور مباشر: ${patientName}`,
            body: `المريض ${patientName} حضر في الاستقبال بدون حجز مسبق وفي انتظارك.`,
            target: { doctorUid, doctorName: formattedDocName },
            data: { screen: 'dashboard', patientId }
          });
        } catch (notifErr) {
          console.warn('Walk-in arrival notification notice:', notifErr);
        }
      }

      this.app?.closeModal('modal-walkin-attendance');
      if (this.app?.showToast) {
        this.app.showToast(savedAppt && savedAppt._queuedOffline ? 'تم الحفظ محليا — سيُرسل تلقائيا عند عودة الإنترنت' : `تم تأكيد حضور المريض (${patientName}) وإرسال إشعار فوري للطبيب! ✓`, 'success');
      }

      await this.renderReceptionWaitingList();
      if (this.selectedDate === today) {
        await this.render();
      }
    } catch (err) {
      console.error('Error submitting walk-in attendance:', err);
      this.app?.showAlert('تعذر تسجيل الحضور المباشر: ' + err.message, 'خطأ', 'danger');
    }
  }


}
