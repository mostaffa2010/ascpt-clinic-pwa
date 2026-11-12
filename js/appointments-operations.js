import { db } from './db.js';
import { auth } from './auth.js';
import {
  DEFAULT_APPT_SLOTS,
  MAX_BEDS_PER_SLOT,
  DAYS_CONFIG,
  parseSlotKey,
  formatRecurringDays,
  formatTimeSlotLabel,
  buildSlotKey
} from './appointments.js';
import {
  escapeHTML,
  getLocalDateStr,
  getShiftLabel,
  formatDoctorName,
  toArabicDigits,
  toArabicDate,
  toISODate
} from './utils.js';

// =========================================================================
// ASCPT Clinic PWA — Appointments Scheduling Operations & Modals Module
// Dedicated Manager for Move Recurring Appointments, Custom Time Slots CRUD,
// Shift Coverage Overrides, and Cross-Shift Copy/Duplication Workflows
// =========================================================================

export class AppointmentsOperationsManager {
  constructor(appointmentsManager) {
    this.appointmentsManager = appointmentsManager;
    this.app = appointmentsManager?.app || window.app;
  }

  get appointments() { return this.appointmentsManager?.appointments || []; }
  set appointments(v) { if (this.appointmentsManager) this.appointmentsManager.appointments = v; }
  get doctors() { return this.appointmentsManager?.doctors || []; }
  get patients() { return this.appointmentsManager?.patients || []; }
  get slots() { return this.appointmentsManager?.slots || []; }
  set slots(v) { if (this.appointmentsManager) this.appointmentsManager.slots = v; }
  get selectedDate() { return this.appointmentsManager?.selectedDate || getLocalDateStr(); }
  get shiftOverrides() { return this.appointmentsManager?.shiftOverrides || []; }
  set shiftOverrides(v) { if (this.appointmentsManager) this.appointmentsManager.shiftOverrides = v; }

  get movingAppt() { return this.appointmentsManager?.movingAppt || null; }
  set movingAppt(v) { if (this.appointmentsManager) this.appointmentsManager.movingAppt = v; }
  get copyingAppt() { return this.appointmentsManager?.copyingAppt || null; }
  set copyingAppt(v) { if (this.appointmentsManager) this.appointmentsManager.copyingAppt = v; }
  get selectedApptForAction() { return this.appointmentsManager?.selectedApptForAction || null; }
  set selectedApptForAction(v) { if (this.appointmentsManager) this.appointmentsManager.selectedApptForAction = v; }
  get selectedDaysForMoveAppt() { return this.appointmentsManager?.selectedDaysForMoveAppt || [6, 1, 3]; }
  set selectedDaysForMoveAppt(v) { if (this.appointmentsManager) this.appointmentsManager.selectedDaysForMoveAppt = v; }
  get slotEditMode() { return this.appointmentsManager?.slotEditMode || 'edit'; }
  set slotEditMode(v) { if (this.appointmentsManager) this.appointmentsManager.slotEditMode = v; }
  get slotEditOldKey() { return this.appointmentsManager?.slotEditOldKey || null; }
  set slotEditOldKey(v) { if (this.appointmentsManager) this.appointmentsManager.slotEditOldKey = v; }

  getPatternFromDays(days) { return this.appointmentsManager.getPatternFromDays(days); }
  getSlotTotalCount(key) { return this.appointmentsManager.getSlotTotalCount(key); }
  setMoveApptDays(days) { return this.appointmentsManager.setMoveApptDays(days); }
  render() { return this.appointmentsManager.render(); }
  renderForDoctor(uid) { return this.appointmentsManager.renderForDoctor(uid); }

  // ================= Move / Edit Recurring Appointment Modal =================
  openMoveModal(apptId) {
    const appt = this.appointments.find((a) => a.id === apptId);
    if (!appt) return;

    this.movingAppt = appt;
    const nameEl = document.getElementById('move-appt-patient-name');
    if (nameEl) nameEl.textContent = appt.patientName;

    const currentSlotObj = (this.slots || []).find((s) => s.key === appt.timeSlot);
    const slotLabel = currentSlotObj ? currentSlotObj.label : appt.timeSlot;
    const daysStr = formatRecurringDays(appt.daysOfWeek);
    const infoEl = document.getElementById('move-appt-current-info');
    if (infoEl) {
      infoEl.textContent = `الموعد الحالي: ${formatDoctorName(appt.doctorName, '-')} — الساعة ${slotLabel}${daysStr ? ` (${daysStr})` : ''}`;
    }

    const docSel = document.getElementById('move-appt-doctor');
    if (docSel) {
      docSel.innerHTML = this.doctors.map((d) => `
        <option value="${escapeHTML(d.uid)}" data-name="${escapeHTML(formatDoctorName(d.name))}" ${d.uid === appt.doctorUid ? 'selected' : ''}>
          ${escapeHTML(formatDoctorName(d.name))}
        </option>
      `).join('');
    }

    const slotSel = document.getElementById('move-appt-slot');
    if (slotSel) {
      const slotsToUse = (this.slots && this.slots.length > 0) ? this.slots : DEFAULT_APPT_SLOTS;
      slotSel.innerHTML = slotsToUse.map((s) => {
        const count = this.getSlotTotalCount(s.key);
        return `
          <option value="${escapeHTML(s.key)}" ${s.key === appt.timeSlot ? 'selected' : ''}>
            ${toArabicDigits(escapeHTML(s.label))} (${toArabicDigits(count)}/${toArabicDigits(MAX_BEDS_PER_SLOT)} حالات)
          </option>
        `;
      }).join('');
    }

    // Set days for moving appt
    if (Array.isArray(appt.daysOfWeek) && appt.daysOfWeek.length > 0) {
      this.setMoveApptDays(appt.daysOfWeek);
    } else {
      this.setMoveApptDays([6, 1, 3]);
    }

    if (this.app?.updateCustomSelectDisplay) {
      this.app.updateCustomSelectDisplay('move-appt-doctor');
      this.app.updateCustomSelectDisplay('move-appt-slot');
    }

    this.app.openModal('modal-move-appointment');
  }

  async handleConfirmMoveAppointment() {
    if (!this.movingAppt) return;
    const apptId = this.movingAppt.id;
    const docSel = document.getElementById('move-appt-doctor');
    const slotSel = document.getElementById('move-appt-slot');

    const targetDoctorUid = docSel?.value;
    const targetDoctorName = docSel?.options[docSel.selectedIndex]?.getAttribute('data-name') || '';
    const targetSlotKey = slotSel?.value;
    const targetSlotLabel = (this.slots || []).find((s) => s.key === targetSlotKey)?.label || targetSlotKey;

    if (!targetDoctorUid || !targetSlotKey) {
      this.app.showAlert('من فضلك اختر الطبيب والميعاد المطلوب النقل إليه.', 'بيانات ناقصة', 'warning');
      return;
    }

    if (!Array.isArray(this.selectedDaysForMoveAppt) || this.selectedDaysForMoveAppt.length === 0) {
      this.app.showAlert('يجب اختيار يوم واحد على الأقل للموعد الدوري.', 'بيانات ناقصة', 'warning');
      return;
    }

    const daysPattern = this.getPatternFromDays(this.selectedDaysForMoveAppt);
    const daysText = formatRecurringDays(this.selectedDaysForMoveAppt);

    try {
      await db.updateAppointment(apptId, {
        doctorUid: targetDoctorUid,
        doctorName: formatDoctorName(targetDoctorName),
        timeSlot: targetSlotKey,
        daysOfWeek: [...this.selectedDaysForMoveAppt],
        daysPattern,
        updatedAt: new Date().toISOString()
      });
      this.app.closeModal('modal-move-appointment');
      this.app.showToast(`تم تعديل موعد ${this.movingAppt.patientName} (${daysText} - ${targetSlotLabel}) بنجاح`);
      this.movingAppt = null;
      await this.refreshVisibleGrids();
    } catch (err) {
      this.app.showAlert('تعذر تعديل الموعد: ' + err.message, 'خطأ', 'danger');
    }
  }


  renderSlotQuickChips() {
    const container = document.getElementById('slot-quick-chips');
    if (!container) return;
    container.innerHTML = '';
  }

  updateSlotPreview() {
    const hour = document.getElementById('slot-input-hour')?.value || '3';
    const minute = document.getElementById('slot-input-minute')?.value || '30';
    const period = document.getElementById('slot-input-period')?.value || 'PM';
    const label = formatTimeSlotLabel(hour, minute, period);
    const previewEl = document.getElementById('slot-preview-label');
    if (previewEl) previewEl.textContent = label;
  }

  updatePeriodSegmentedDisplay(period) {
    const pmBtn = document.getElementById('btn-period-pm');
    const amBtn = document.getElementById('btn-period-am');
    if (!pmBtn || !amBtn) return;
    const activePeriod = period || document.getElementById('slot-input-period')?.value || 'PM';
    if (activePeriod === 'AM') {
      amBtn.classList.add('active', 'btn-slot-period-active');
      amBtn.classList.remove('btn-slot-period-inactive');
      amBtn.style.background = 'var(--primary)';
      amBtn.style.color = '#ffffff';
      pmBtn.classList.remove('active', 'btn-slot-period-active');
      pmBtn.classList.add('btn-slot-period-inactive');
      pmBtn.style.background = 'transparent';
      pmBtn.style.color = 'var(--text-muted)';
    } else {
      pmBtn.classList.add('active', 'btn-slot-period-active');
      pmBtn.classList.remove('btn-slot-period-inactive');
      pmBtn.style.background = 'var(--primary)';
      pmBtn.style.color = '#ffffff';
      amBtn.classList.remove('active', 'btn-slot-period-active');
      amBtn.classList.add('btn-slot-period-inactive');
      amBtn.style.background = 'transparent';
      amBtn.style.color = 'var(--text-muted)';
    }
  }

  openEditSlotModal(slotKey, _slotLabel) {
    this.slotEditMode = 'edit';
    this.slotEditOldKey = slotKey;

    const modalTitle = document.getElementById('modal-slot-title');
    if (modalTitle) modalTitle.innerHTML = '<i class="fa-solid fa-clock" style="color: var(--primary);"></i> تعديل موعد في الجدول';

    const oldKeyInput = document.getElementById('slot-edit-old-key');
    if (oldKeyInput) oldKeyInput.value = slotKey;

    const modeInput = document.getElementById('slot-edit-mode');
    if (modeInput) modeInput.value = 'edit';

    const btnDelete = document.getElementById('btn-delete-slot-row');
    if (btnDelete) btnDelete.style.display = 'inline-flex';

    const submitBtnText = document.querySelector('#btn-save-slot-time span');
    if (submitBtnText) submitBtnText.textContent = 'حفظ التعديل';

    const parsed = parseSlotKey(slotKey);
    const hSel = document.getElementById('slot-input-hour');
    const mSel = document.getElementById('slot-input-minute');
    const pSel = document.getElementById('slot-input-period');
    if (hSel) hSel.value = parsed.hour;
    if (mSel) mSel.value = parsed.minute;
    if (pSel) pSel.value = parsed.period;

    this.app.updateCustomSelectDisplay('slot-input-hour');
    this.app.updateCustomSelectDisplay('slot-input-minute');
    this.updatePeriodSegmentedDisplay(parsed.period);
    this.updateSlotPreview();
    this.app.openModal('modal-edit-appointment-slot');
  }

  openAddSlotModal() {
    this.slotEditMode = 'add';
    this.slotEditOldKey = null;

    const modalTitle = document.getElementById('modal-slot-title');
    if (modalTitle) modalTitle.innerHTML = '<i class="fa-solid fa-calendar-plus" style="color: var(--primary);"></i> إضافة موعد جديد للجدول';

    const oldKeyInput = document.getElementById('slot-edit-old-key');
    if (oldKeyInput) oldKeyInput.value = '';

    const modeInput = document.getElementById('slot-edit-mode');
    if (modeInput) modeInput.value = 'add';

    const btnDelete = document.getElementById('btn-delete-slot-row');
    if (btnDelete) btnDelete.style.display = 'none';

    const submitBtnText = document.querySelector('#btn-save-slot-time span');
    if (submitBtnText) submitBtnText.textContent = 'إضافة الموعد';

    const hSel = document.getElementById('slot-input-hour');
    const mSel = document.getElementById('slot-input-minute');
    const pSel = document.getElementById('slot-input-period');
    if (hSel) hSel.value = '8';
    if (mSel) mSel.value = '00';
    if (pSel) pSel.value = 'PM';

    this.app.updateCustomSelectDisplay('slot-input-hour');
    this.app.updateCustomSelectDisplay('slot-input-minute');
    this.updatePeriodSegmentedDisplay('PM');
    this.updateSlotPreview();
    this.app.openModal('modal-edit-appointment-slot');
  }

  async handleSaveSlotTime() {
    const hour = document.getElementById('slot-input-hour')?.value || '3';
    const minute = document.getElementById('slot-input-minute')?.value || '30';
    const period = document.getElementById('slot-input-period')?.value || 'PM';
    const newKey = buildSlotKey(hour, minute, period);
    const newLabel = formatTimeSlotLabel(hour, minute, period);

    try {
      if (this.slotEditMode === 'add') {
        await db.addAppointmentSlot(newKey, newLabel);
        this.app.showToast(`تمت إضافة موعد (${newLabel}) إلى الجدول بنجاح`);
      } else {
        await db.updateAppointmentSlot(this.slotEditOldKey, newKey, newLabel);
        this.app.showToast(`تم تعديل الموعد إلى (${newLabel}) بنجاح`);
      }
      this.app.closeModal('modal-edit-appointment-slot');
      await this.refreshVisibleGrids();
    } catch (err) {
      this.app.showAlert('تعذر حفظ الموعد: ' + err.message, 'خطأ', 'danger');
    }
  }

  async handleDeleteSlotRow() {
    if (!this.slotEditOldKey) return;
    const keyToDelete = this.slotEditOldKey;
    const affected = this.appointments.filter(a => a.timeSlot === keyToDelete);

    let confirmMsg = 'هل أنت متأكد من حذف هذا الموعد وصفه بالكامل من الجدول؟';
    if (affected.length > 0) {
      confirmMsg = `تنبيه: هذا الموعد يحتوي على (${toArabicDigits(affected.length)}) حجوزات لمرضى مسجلين. حذفه سيؤدي لإلغاء هذه الحجوزات نهائياً. هل أنت متأكد من الحذف؟`;
    }

    const confirmed = await this.app.showConfirm(confirmMsg, 'تأكيد حذف الموعد');
    if (!confirmed) return;

    try {
      await db.deleteAppointmentSlot(keyToDelete);
      this.app.closeModal('modal-edit-appointment-slot');
      this.app.showToast('تم حذف الموعد من الجدول');
      await this.refreshVisibleGrids();
    } catch (err) {
      this.app.showAlert('تعذر حذف الموعد: ' + err.message, 'خطأ', 'danger');
    }
  }



    // ================= Shift Coverage Management (v1.4.76) =================
  async openShiftCoverageModal() {
    const today = this.selectedDate || getLocalDateStr();
    const dateInput = document.getElementById('coverage-date-input');
    if (dateInput) {
      dateInput.value = toArabicDate(today);
      dateInput.dataset.isoDate = today;
      if (!dateInput._coverageChangeBound) {
        dateInput._coverageChangeBound = true;
        dateInput.addEventListener('change', () => {
          this.renderCoverageActiveList();
        });
      }
    }

    // Populate Doctor Select
    const docSelect = document.getElementById('coverage-doc-select');
    if (docSelect) {
      docSelect.innerHTML = `<option value="">-- اضغط لاختيار الطبيب --</option>` + (this.doctors || []).map(d => {
        const docName = formatDoctorName(d.name || '');
        const shiftLabel = getShiftLabel(d.shift || 'sat_mon_wed');
        return `<option value="${escapeHTML(d.uid)}">${escapeHTML(docName)} (شفت: ${escapeHTML(shiftLabel)})</option>`;
      }).join('');
      if (this.app?.updateCustomSelectDisplay) {
        this.app.updateCustomSelectDisplay('coverage-doc-select');
      }
    }

    const notesInp = document.getElementById('coverage-notes-input');
    if (notesInp) notesInp.value = '';

    await this.renderCoverageActiveList();
    this.app.openModal('modal-shift-coverage');
  }

  async renderCoverageActiveList() {
    const dateInput = document.getElementById('coverage-date-input');
    const today = toISODate(dateInput?.dataset?.isoDate || dateInput?.value) || this.selectedDate || getLocalDateStr();
    const listEl = document.getElementById('coverage-active-list');
    const badgeEl = document.getElementById('coverage-active-badge');
    if (!listEl) return;

    try {
      const overrides = await db.getShiftOverrides(today);
      this.shiftOverrides = overrides;
      if (badgeEl) badgeEl.textContent = `${toArabicDigits(overrides.length)} أطباء`;

      if (overrides.length === 0) {
        listEl.innerHTML = `<div class="empty-state-box-sm">لا توجد تغطيات استثنائية مسجلة لهذا اليوم حتى الآن.</div>`;
        return;
      }

      listEl.innerHTML = overrides.map(o => {
        const safeName = escapeHTML(formatDoctorName(o.doctorName));
        const safeBy = escapeHTML(o.createdBy || 'الإدارة');
        const safeNote = escapeHTML(o.notes || '');
        const safeId = escapeHTML(o.id);
        return `
          <div class="coverage-item" style="display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; border-radius: 8px; background: var(--bg-surface); border: 1px solid var(--border-color); font-size: 0.8rem;">
            <div style="display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1;">
              <div style="width: 28px; height: 28px; border-radius: 6px; background: rgba(16, 185, 129, 0.12); color: var(--success); display: flex; align-items: center; justify-content: center; font-size: 0.85rem; flex-shrink: 0;">
                <i class="fa-solid fa-user-check"></i>
              </div>
              <div style="min-width: 0;">
                <div style="font-weight: 800; color: var(--text-main); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${safeName}</div>
                <div style="font-size: 0.7rem; color: var(--text-muted);">${safeNote ? `${safeNote} • ` : ''}المسجل: ${safeBy}</div>
              </div>
            </div>
            <button type="button" class="btn btn-outline btn-sm btn-delete-coverage" data-override-id="${safeId}" style="color: var(--danger); border-color: rgba(239, 68, 68, 0.3); padding: 3px 8px; font-size: 0.72rem; border-radius: 6px; cursor: pointer;" title="إلغاء التغطية">
              <i class="fa-solid fa-trash"></i>
            </button>
          </div>
        `;
      }).join('');
    } catch (err) {
      listEl.innerHTML = `<div style="color: var(--danger); font-size: 0.76rem; padding: 6px;">تعذر تحميل قائمة التغطيات: ${escapeHTML(err.message)}</div>`;
    }
  }

  async handleSubmitShiftCoverage(e) {
    if (e) e.preventDefault();
    const docSelect = document.getElementById('coverage-doc-select');
    const docUid = docSelect?.value;
    const covDateInp = document.getElementById('coverage-date-input');
    const dateVal = toISODate(covDateInp?.dataset?.isoDate || covDateInp?.value) || this.selectedDate || getLocalDateStr();
    const notesVal = document.getElementById('coverage-notes-input')?.value.trim() || '';

    if (!docUid) {
      this.app.showAlert('من فضلك اختر الطبيب المعالج.', 'بيانات ناقصة', 'warning');
      return;
    }

    const matchedDoc = (this.doctors || []).find(d => d.uid === docUid);
    const docName = matchedDoc ? matchedDoc.name : 'طبيب';
    const currentUser = auth.getCurrentUser();

    try {
      await db.addShiftOverride({
        doctorUid: docUid,
        doctorName: formatDoctorName(docName),
        date: dateVal,
        notes: notesVal,
        type: 'coverage',
        createdBy: currentUser?.name || 'الاستقبال'
      });

      this.app.showToast(`تم تفعيل تغطية الشيفت لـ ${formatDoctorName(docName)} بتاريخ ${dateVal}`);
      await this.renderCoverageActiveList();
      await this.refreshVisibleGrids();
    } catch (err) {
      this.app.showAlert('تعذر حفظ التغطية: ' + err.message, 'خطأ', 'danger');
    }
  }

  async handleDeleteShiftCoverage(overrideId) {
    if (!overrideId) return;
    const confirmed = await this.app.showConfirm('هل تريد إلغاء تغطية الشيفت لهذا الطبيب؟', 'تأكيد الإلغاء');
    if (!confirmed) return;

    try {
      await db.deleteShiftOverride(overrideId);
      this.app.showToast('تم إلغاء التغطية بنجاح');
      await this.renderCoverageActiveList();
      await this.refreshVisibleGrids();
    } catch (err) {
      this.app.showAlert('تعذر إلغاء التغطية: ' + err.message, 'خطأ', 'danger');
    }
  }

  async refreshVisibleGrids() {
    this.appointments = await db.getAppointments(false);
    if (document.getElementById('appointments-grid')) await this.render();
    await this.appointmentsManager?.renderReceptionWaitingList?.();
    const myGrid = document.getElementById('my-appointments-grid');
    if (myGrid) {
      const uid = auth.getCurrentUser()?.uid;
      if (uid) await this.renderForDoctor(uid);
    }
    if (this.app?.patientsManager?.renderPatients) {
      this.app.patientsManager.renderPatients();
    }
  }



  // ================= Copy / Duplicate Appointment Modal =================
  openCopyModal(apptId) {
    const appt = (this.appointments || []).find(a => a.id === apptId) || this.selectedApptForAction;
    if (!appt) return;

    this.copyingAppt = appt;
    const nameEl = document.getElementById('copy-appt-patient-name');
    if (nameEl) nameEl.textContent = appt.patientName || 'مريض';

    const currentSlotObj = (this.slots || []).find(s => s.key === appt.timeSlot);
    const slotLabel = currentSlotObj ? currentSlotObj.label : appt.timeSlot;
    const origDate = appt.date || this.selectedDate || getLocalDateStr();

    const infoEl = document.getElementById('copy-appt-current-info');
    if (infoEl) {
      infoEl.textContent = `الموعد الأصلي: ${formatDoctorName(appt.doctorName, '-')} • الساعة ${slotLabel} (${origDate})`;
    }

    // Populate Doctors Dropdown
    const docSel = document.getElementById('copy-appt-doctor');
    if (docSel) {
      docSel.innerHTML = (this.doctors || []).map(d => `
        <option value="${escapeHTML(d.uid)}" data-name="${escapeHTML(formatDoctorName(d.name))}" ${d.uid === appt.doctorUid ? 'selected' : ''}>
          ${escapeHTML(formatDoctorName(d.name))}
        </option>
      `).join('');
    }

    // Populate Slots Dropdown
    const slotSel = document.getElementById('copy-appt-slot');
    if (slotSel) {
      const slotsToUse = (this.slots && this.slots.length > 0) ? this.slots : DEFAULT_APPT_SLOTS;
      slotSel.innerHTML = slotsToUse.map(s => `
        <option value="${escapeHTML(s.key)}" ${s.key === appt.timeSlot ? 'selected' : ''}>
          ${escapeHTML(s.label)}
        </option>
      `).join('');
    }

    // Render 6 working days of the week (Saturday to Thursday)
    const cur = new Date(origDate + 'T00:00:00');
    const dayOfWeek = cur.getDay(); // 0: Sun, 1: Mon, ... 6: Sat
    const diffToSat = (dayOfWeek + 1) % 7;
    const sat = new Date(cur);
    sat.setDate(cur.getDate() - diffToSat);

    const arabicDays = ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس'];
    const gridEl = document.getElementById('copy-appt-days-grid');
    if (gridEl) {
      gridEl.innerHTML = '';
      for (let i = 0; i < 6; i++) {
        const d = new Date(sat);
        d.setDate(sat.getDate() + i);
        const dateStr = getLocalDateStr(d);
        const isCurrent = (dateStr === origDate);

        const pill = document.createElement('div');
        pill.className = `copy-day-pill ${isCurrent ? 'is-current' : ''}`;
        pill.dataset.date = dateStr;
        pill.dataset.dayIndex = String(i);
        pill.innerHTML = `
          <span class="cdp-name">${arabicDays[i]}</span>
          <span class="cdp-date">${d.getDate()}/${d.getMonth() + 1}</span>
          ${isCurrent 
            ? '<span class="badge badge-sm cdp-tag" style="background: var(--border-color); color: var(--text-muted);">الموعد الأصلي</span>'
            : '<span class="badge badge-sm cdp-tag cdp-status-badge" style="display: none; background: var(--primary); color: #fff;"><i class="fa-solid fa-check"></i> تم التحديد</span>'
          }
        `;

        if (!isCurrent) {
          pill.addEventListener('click', () => {
            pill.classList.toggle('active');
            const statusBadge = pill.querySelector('.cdp-status-badge');
            if (statusBadge) {
              statusBadge.style.display = pill.classList.contains('active') ? 'inline-flex' : 'none';
            }
          });
        }

        gridEl.appendChild(pill);
      }
    }

    this.app.openModal('modal-copy-appointment');
  }

  setCopyShiftSelection(dayIndices) {
    const gridEl = document.getElementById('copy-appt-days-grid');
    if (!gridEl) return;
    const pills = gridEl.querySelectorAll('.copy-day-pill');
    pills.forEach(p => {
      if (p.classList.contains('is-current')) return;
      const idx = parseInt(p.dataset.dayIndex, 10);
      const shouldSelect = dayIndices.includes(idx);
      p.classList.toggle('active', shouldSelect);
      const statusBadge = p.querySelector('.cdp-status-badge');
      if (statusBadge) {
        statusBadge.style.display = shouldSelect ? 'inline-flex' : 'none';
      }
    });
  }

  async handleConfirmCopyAppointment() {
    if (!this.copyingAppt) return;
    const gridEl = document.getElementById('copy-appt-days-grid');
    const selectedPills = gridEl ? gridEl.querySelectorAll('.copy-day-pill.active') : [];

    const targetDates = Array.from(selectedPills).map(p => p.dataset.date).filter(Boolean);

    if (targetDates.length === 0) {
      this.app.showAlert('من فضلك اختر يوماً واحداً على الأقل لنسخ الموعد إليه.', 'تحديد الأيام', 'warning');
      return;
    }

    const docSel = document.getElementById('copy-appt-doctor');
    const slotSel = document.getElementById('copy-appt-slot');
    const chosenDocUid = docSel ? docSel.value : this.copyingAppt.doctorUid;
    const chosenDocName = docSel?.options[docSel.selectedIndex]?.getAttribute('data-name') || this.copyingAppt.doctorName;
    const chosenSlot = slotSel ? slotSel.value : this.copyingAppt.timeSlot;

    const btnSubmit = document.getElementById('btn-submit-copy-appt');
    if (btnSubmit) btnSubmit.disabled = true;

    let createdCount = 0;
    let queuedCopyCount = 0;
    try {
      for (const targetDate of targetDates) {
        // Double check Friday
        if (new Date(targetDate + 'T00:00:00').getDay() === 5) continue;

        // Avoid exact duplicate
        const alreadyExists = (this.appointments || []).some(a =>
          a.patientId === this.copyingAppt.patientId &&
          a.date === targetDate &&
          a.timeSlot === chosenSlot &&
          a.status !== 'cancelled'
        );
        if (alreadyExists) continue;

        const createdRes = await db.addAppointment({
          doctorUid: chosenDocUid,
          doctorName: formatDoctorName(chosenDocName),
          timeSlot: chosenSlot,
          patientId: this.copyingAppt.patientId,
          patientName: this.copyingAppt.patientName,
          date: targetDate,
          bodyPart: this.copyingAppt.bodyPart || '',
          status: 'scheduled',
          copiedFromId: this.copyingAppt.id,
          createdBy: auth.getCurrentUser()?.name || 'الاستقبال'
        });
        if (createdRes && createdRes._queuedOffline) queuedCopyCount++;
        createdCount++;
      }

      this.app.closeModal('modal-copy-appointment');
      if (createdCount > 0) {
        this.app.showToast(queuedCopyCount > 0 ? 'تم الحفظ محليا — سيُرسل تلقائيا عند عودة الإنترنت' : `تم نسخ موعد ${this.copyingAppt.patientName} بنجاح إلى (${createdCount} أيام)!`);

        if (chosenDocUid && window.app?.notificationsManager) {
          try {
            window.app.notificationsManager.sendNotification({
              type: 'appointment_booked',
              title: `تكرار موعد: ${this.copyingAppt.patientName}`,
              body: `تم نسخ الموعد إلى (${createdCount} أيام) مع ${formatDoctorName(chosenDocName)}`,
              target: { doctorUid: chosenDocUid, doctorName: formatDoctorName(chosenDocName) },
              data: { screen: 'appointments' }
            });
          } catch (notifErr) {
            console.warn('Copy appointment notification notice:', notifErr);
          }
        }
      } else {
        this.app.showToast(`الموعد مسجل بالفعل في الأيام المختارة.`);
      }
      this.copyingAppt = null;
      await this.refreshVisibleGrids();
    } catch (err) {
      console.error('Error copying appointment:', err);
      this.app.showAlert('تعذر نسخ الموعد: ' + err.message, 'خطأ', 'danger');
    } finally {
      if (btnSubmit) btnSubmit.disabled = false;
    }
  }


  // ================= Reception Waiting List & Walk-in Engine (Delegated to js/appointments-waiting.js) =================

}
