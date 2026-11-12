import { db } from './db.js';
import { CLINIC_CONFIG } from './clinic-config.js';
import { auth } from './auth.js';
import {
  DEFAULT_APPT_SLOTS,
  MAX_BEDS_PER_SLOT,
  DAYS_CONFIG,
  formatRecurringDays
} from './appointments.js';
import {
  escapeHTML,
  getDoctorColor,
  getLocalDateStr,
  formatDoctorName,
  toArabicDigits,
  toArabicDate
} from './utils.js';

// =========================================================================
// ASCPT Clinic PWA — Appointments Grid Rendering & Action Sheet Module
// Dedicated Manager for Weekly Master Timetable, Daily Operational Grid,
// Dynamic Multi-Bed Slot Matrix, and Interactive Appointment Action Sheet
// =========================================================================

export class AppointmentsGridManager {
  constructor(appointmentsManager) {
    this.appointmentsManager = appointmentsManager;
    this.app = appointmentsManager?.app || window.app;
  }

  get appointments() { return this.appointmentsManager?.appointments || []; }
  set appointments(v) { if (this.appointmentsManager) this.appointmentsManager.appointments = v; }
  get doctors() { return this.appointmentsManager?.doctors || []; }
  get patients() { return this.appointmentsManager?.patients || []; }
  get slots() { return this.appointmentsManager?.slots || []; }
  get selectedDate() { return this.appointmentsManager?.selectedDate || getLocalDateStr(); }
  get selectedApptForAction() { return this.appointmentsManager?.selectedApptForAction || null; }
  set selectedApptForAction(v) { if (this.appointmentsManager) this.appointmentsManager.selectedApptForAction = v; }
  get sessions() { return this.appointmentsManager?.sessions || []; }

  loadAll(targetDate, forceRefresh) { return this.appointmentsManager.loadAll(targetDate, forceRefresh); }
  getAppointmentsForDate(date) { return this.appointmentsManager.getAppointmentsForDate(date); }
  getCompletedAppts(docUid) { return this.appointmentsManager.getCompletedAppts(docUid); }
  openAddModal(docUid, docName, slot, dayIndex) { return this.appointmentsManager.openAddModal(docUid, docName, slot, dayIndex); }
  openEditSlotModal(slotKey, slotLabel) { return this.appointmentsManager.openEditSlotModal(slotKey, slotLabel); }
  openMoveModal(apptId) { return this.appointmentsManager.openMoveModal(apptId); }
  openCopyModal(apptId) { return this.appointmentsManager.openCopyModal(apptId); }
  render() { return this.appointmentsManager.render(); }
  deleteAppointment(apptId) { return this.appointmentsManager.deleteAppointment(apptId); }
  toggleApptCompleted(apptId, doctorUid, patientName) { return this.appointmentsManager.toggleApptCompleted(apptId, doctorUid, patientName); }

  buildWeeklyMasterHTML(doctorsToShow, isDoctorReadOnly = false) {
    const slotsToRender = (this.slots && this.slots.length > 0) ? this.slots : DEFAULT_APPT_SLOTS;
    const workingDays = DAYS_CONFIG;

    return `
      <div style="margin-bottom: 12px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
        <div style="font-size: 0.88rem; font-weight: 800; color: var(--text-main);">
          <i class="fa-solid fa-table-cells text-primary"></i> الجدول الأسبوعي العام (خريطة المواعيد والحصص الدورية لكافة أيام الأسبوع)
        </div>
        <div style="font-size: 0.78rem; color: var(--text-muted);">
          اضغط على أي مريض لفتح خيارات الموعد، أو اضغط زر "+ حجز" لتسكين مريض جديد في نفس الفترة واليوم.
        </div>
      </div>

      <div class="appt-weekly-master-grid">
        <div class="weekly-header-cell" style="background: var(--primary); color: #fff;">
          <i class="fa-regular fa-clock"></i> الفترة
        </div>
        ${workingDays.map(d => `
          <div class="weekly-header-cell">
            <div style="font-size: 0.92rem; font-weight: 800;">${escapeHTML(d.name)}</div>
            <div style="font-size: 0.72rem; opacity: 0.8;">${d.dayIndex === 6 || d.dayIndex === 1 || d.dayIndex === 3 ? 'شفت سبت/إثنين/أربع' : 'شفت أحد/ثلاثاء/خميس'}</div>
          </div>
        `).join('')}

        ${slotsToRender.map(slot => `
          <div class="weekly-slot-time-cell">
            <span style="font-weight: 800; color: var(--primary); font-size: 0.95rem;">${escapeHTML(toArabicDigits(slot.label))}</span>
            <span style="font-size: 0.7rem; color: var(--text-muted);">${escapeHTML(toArabicDigits(slot.key))}</span>
          </div>

          ${workingDays.map(day => {
            const cellAppts = (this.appointments || []).filter(a => {
              if (a.status === 'cancelled' || a.status === 'discharged' || a.courseFinished || (a.status === 'completed' && a.endDate)) return false;
              if (a.timeSlot !== slot.key) return false;
              if (Array.isArray(a.daysOfWeek) && a.daysOfWeek.includes(day.dayIndex)) return true;
              return false;
            });

            const total = cellAppts.length;
            const isFull = total >= MAX_BEDS_PER_SLOT;

            return `
              <div class="weekly-data-cell">
                <div class="weekly-cell-header">
                  <span>${day.short}</span>
                  <span class="badge ${isFull ? 'badge-cash' : 'badge-subtle'}" style="font-size: 0.68rem; padding: 1px 5px;">
                    ${toArabicDigits(total)}/${toArabicDigits(MAX_BEDS_PER_SLOT)}
                  </span>
                </div>
                <div class="weekly-cell-appts" style="display: flex; flex-direction: column; gap: 4px; flex: 1;">
                  ${cellAppts.map(a => {
                    const docObj = (this.doctors || []).find(d => d.uid === a.doctorUid);
                    const formattedDoc = formatDoctorName(a.doctorName || docObj?.name);
                    const docColor = getDoctorColor(a.doctorUid || a.doctorName || 'default');
                    return `
                      <div class="weekly-appt-chip" data-appt-action-id="${escapeHTML(a.id)}" title="المريض: ${escapeHTML(a.patientName)} • الطبيب: ${escapeHTML(formattedDoc)}">
                        <span style="width: 7px; height: 7px; border-radius: 50%; background: ${docColor.color}; flex-shrink: 0;"></span>
                        <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1;">${escapeHTML(a.patientName)}</span>
                      </div>
                    `;
                  }).join('')}
                </div>
                ${!isDoctorReadOnly ? `
                  <button type="button" class="btn btn-outline btn-sm btn-add-appt" data-add-slot="${escapeHTML(slot.key)}" data-add-day="${day.dayIndex}" style="font-size: 0.68rem; padding: 2px 4px; border-radius: 5px; border-style: dashed; color: var(--primary); margin-top: auto; cursor: pointer;">
                    <i class="fa-solid fa-plus"></i> حجز
                  </button>
                ` : ''}
              </div>
            `;
          }).join('')}
        `).join('')}
      </div>
    `;
  }

  buildGridHTML(doctorsToShow, isDoctorReadOnly = false) {
    const isFridayHoliday = new Date(this.selectedDate + 'T00:00:00').getDay() === 5;
    if (isFridayHoliday) {
      return `
        <div class="hero-styled-card" style="text-align: center; padding: 48px 20px; margin: 18px 0; border: 2px dashed rgba(56, 189, 248, 0.35); background: var(--bg-surface); border-radius: 18px;">
          <div style="width: 68px; height: 68px; border-radius: 50%; background: rgba(56, 189, 248, 0.12); color: var(--primary); display: inline-flex; align-items: center; justify-content: center; font-size: 2rem; margin-bottom: 16px;">
            <i class="fa-solid fa-mug-hot"></i>
          </div>
          <h3 style="font-weight: 800; font-size: 1.3rem; color: var(--text-main); margin: 0 0 8px 0;">يوم الجمعة عطلة أسبوعية للمركز</h3>
          <p style="font-size: 0.92rem; color: var(--text-muted); max-width: 440px; margin: 0 auto 16px auto; line-height: 1.6;">
            ${CLINIC_CONFIG.shortName || CLINIC_CONFIG.brandName || 'المركز'} مغلق يوم الجمعة، ولا توجد مواعيد أو جلسات علاجية مجدولة في هذا اليوم.
          </p>
          <div style="display: flex; justify-content: center; gap: 8px;">
            <span class="badge" style="background: rgba(239, 68, 68, 0.1); color: var(--danger); border: 1px solid rgba(239, 68, 68, 0.3); font-weight: 800; padding: 6px 18px; border-radius: 999px; font-size: 0.85rem;">
              <i class="fa-solid fa-ban"></i> الحجز مغلق
            </span>
          </div>
        </div>
      `;
    }

    if (!doctorsToShow || doctorsToShow.length === 0) {
      return `<div class="empty-state-box-compact">لا يوجد دكاترة مسجلين حالياً في طاقم العمل.</div>`;
    }

    const slotsToRender = (this.slots && this.slots.length > 0) ? this.slots : DEFAULT_APPT_SLOTS;

    return `
      <div class="appt-timeline-grid-container">
        ${slotsToRender.map((slot) => {
          const currentUser = auth.getCurrentUser();
          const rawSlotAppts = this.getAppointmentsForDate(this.selectedDate).filter(a => a.timeSlot === slot.key);
          const slotAppts = (isDoctorReadOnly && currentUser)
            ? rawSlotAppts.filter(a =>
                (a.doctorUid && (a.doctorUid === currentUser.uid || a.doctorUid === currentUser.id)) ||
                (currentUser.name && a.doctorName && (a.doctorName === currentUser.name || a.doctorName.includes(currentUser.name) || currentUser.name.includes(a.doctorName)))
              )
            : rawSlotAppts;

          const totalActiveInSlot = slotAppts.filter(a => a.effectiveStatus !== 'cancelled').length;
          const isFull = totalActiveInSlot >= MAX_BEDS_PER_SLOT;
          const overCapacity = totalActiveInSlot > MAX_BEDS_PER_SLOT;

          const occupancyBadge = overCapacity
            ? `<span class="badge" style="background: rgba(239, 68, 68, 0.2); color: #f87171; border: 1px solid rgba(239, 68, 68, 0.4); font-weight: 800;"><i class="fa-solid fa-triangle-exclamation"></i> ممتلئ (${toArabicDigits(totalActiveInSlot)}/${toArabicDigits(MAX_BEDS_PER_SLOT)})</span>`
            : (isFull
              ? `<span class="badge badge-cash" style="font-weight: 800;"><i class="fa-solid fa-bed"></i> مكتمل (${toArabicDigits(totalActiveInSlot)}/${toArabicDigits(MAX_BEDS_PER_SLOT)})</span>`
              : `<span class="badge badge-direct" style="font-weight: 800;"><i class="fa-solid fa-bed"></i> ${toArabicDigits(totalActiveInSlot)} من ${toArabicDigits(MAX_BEDS_PER_SLOT)} أسرة</span>`);

          const docGroupsMap = new Map();
          slotAppts.forEach(a => {
            const docKey = a.doctorUid || a.doctorName || 'general';
            if (!docGroupsMap.has(docKey)) {
              const docObj = (this.doctors || []).find(d =>
                (a.doctorUid && (d.uid === a.doctorUid || d.id === a.doctorUid)) ||
                (a.doctorName && (d.name === a.doctorName || a.doctorName.includes(d.name) || d.name.includes(a.doctorName)))
              );
              const docName = a.doctorName || docObj?.name || 'طبيب المركز';
              const formattedDoc = formatDoctorName(docName);
              const docColor = getDoctorColor(a.doctorUid || docName);
              docGroupsMap.set(docKey, {
                doc: docObj,
                formattedDoc,
                docColor,
                cellAppts: []
              });
            }
            docGroupsMap.get(docKey).cellAppts.push(a);
          });
          const activeDocAppts = Array.from(docGroupsMap.values());

          return `
            <div class="hero-styled-card appt-slot-card">
              <div class="appt-slot-header">
                <div class="appt-slot-time-pill" ${!isDoctorReadOnly ? `data-edit-slot="${escapeHTML(slot.key)}" data-slot-label="${escapeHTML(slot.label)}"` : 'style="cursor: default;"'} title="${!isDoctorReadOnly ? 'اضغط لتعديل وقت الموعد' : ''}">
                  <i class="fa-regular fa-clock" style="color: var(--primary);"></i>
                  <span style="font-weight: 800; font-size: 0.95rem;">${escapeHTML(toArabicDigits(slot.label))}</span>
                  ${!isDoctorReadOnly ? '<i class="fa-solid fa-pen-to-square" style="font-size: 0.72rem; color: var(--text-muted); margin-right: 4px;"></i>' : ''}
                </div>
                ${occupancyBadge}
              </div>

              <div class="hsc-divider" style="margin: 8px 0 10px 0;"></div>

              <div class="appt-slot-body">
                ${activeDocAppts.length > 0 ? `
                  <div class="appt-chips-wrap">
                    ${activeDocAppts.map(({ formattedDoc, cellAppts, docColor }) => `
                      <div class="appt-active-doc-group">
                        <div class="appt-slot-doc-name" style="color: ${docColor.color}; font-weight: 800; font-size: 0.82rem; margin-bottom: 5px;">
                          <span style="width: 8px; height: 8px; border-radius: 50%; background: ${docColor.color}; display: inline-block; margin-left: 5px;"></span>
                          ${escapeHTML(formattedDoc)}:
                        </div>
                        <div class="appt-doc-chips-list">
                          ${cellAppts.map((a) => {
                            let statusBadge = '';
                            if (a.effectiveStatus === 'attended') {
                              statusBadge = `<span class="badge badge-appt-attended" style="font-size: 0.68rem; padding: 1px 6px; border-radius: 4px;"><i class="fa-solid fa-check-double"></i> حضر وسجل جلسة</span>`;
                            } else if (a.effectiveStatus === 'completed' || a.effectiveStatus === 'completed_clinically') {
                              statusBadge = `<span class="badge badge-appt-completed" style="font-size: 0.68rem; padding: 1px 6px; border-radius: 4px;"><i class="fa-solid fa-check"></i> تم إنهاء الجلسة</span>`;
                            } else if (a.effectiveStatus === 'cancelled') {
                              statusBadge = `<span class="badge" style="background: rgba(245, 158, 11, 0.15); color: #d97706; border: 1px solid rgba(245, 158, 11, 0.35); font-size: 0.68rem; padding: 1px 6px; border-radius: 4px;"><i class="fa-solid fa-user-slash"></i> معتذر اليوم</span>`;
                            } else if (a.effectiveStatus === 'no-show') {
                              statusBadge = `<span class="badge badge-appt-noshow" style="font-size: 0.68rem; padding: 1px 6px; border-radius: 4px;"><i class="fa-solid fa-user-xmark"></i> لم يحضر</span>`;
                            } else {
                              statusBadge = `<span class="badge badge-primary" style="font-size: 0.68rem; padding: 1px 6px; border-radius: 4px;"><i class="fa-regular fa-clock"></i> في الانتظار</span>`;
                            }

                            const daysStr = formatRecurringDays(a.daysOfWeek);

                            return `
                              <div class="appt-chip clickable" data-appt-action-id="${escapeHTML(a.id)}" title="اضغط لعرض خيارات وإجراءات الموعد">
                                <span class="appt-chip-patient">${escapeHTML(a.patientName)}</span>
                                ${statusBadge}
                                ${!isDoctorReadOnly ? `
                                <div class="appt-chip-actions">
                                  <button type="button" class="appt-chip-move" data-move-appt="${escapeHTML(a.id)}" title="تعديل الموعد والأيام">
                                    <i class="fa-solid fa-pen-to-square"></i>
                                  </button>
                                  <button type="button" class="appt-chip-remove" data-remove-appt="${escapeHTML(a.id)}" title="حذف">&times;</button>
                                </div>` : ''}
                              </div>
                            `;
                          }).join('')}
                        </div>
                      </div>
                    `).join('')}
                  </div>
                ` : `
                  <div class="appt-slot-empty-clean">
                    <i class="fa-regular fa-calendar-check" style="opacity: 0.4;"></i>
                    <span>${isDoctorReadOnly ? 'لا توجد مواعيد محجوزة لك' : `لا توجد حجوزات مسجلة (الأسرة الـ ${toArabicDigits(MAX_BEDS_PER_SLOT)} شاغرة)`}</span>
                  </div>
                `}

                ${!isDoctorReadOnly ? `
                <div class="appt-quick-booking-container" style="margin-top: 10px;">
                  <button type="button" class="btn btn-outline btn-sm appt-single-book-btn btn-add-appt" data-add-slot="${escapeHTML(slot.key)}">
                    <i class="fa-solid fa-plus-circle"></i> حجز سرير في هذه الساعة
                  </button>
                </div>` : ''}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  openApptActionSheet(apptId) {
    const a = (this.appointments || []).find(x => x.id === apptId);
    if (!a) return;
    this.selectedApptForAction = a;

    const patientObj = (this.patients || []).find(p => p.id === a.patientId);
    const docObj = (this.doctors || []).find(d => d.uid === a.doctorUid);

    const nameEl = document.getElementById('appt-sheet-patient-name');
    const subEl = document.getElementById('appt-sheet-sub-info');
    const docEl = document.getElementById('appt-sheet-doc-val');
    const timeEl = document.getElementById('appt-sheet-time-val');
    const dateEl = document.getElementById('appt-sheet-date-val');
    const areaEl = document.getElementById('appt-sheet-area-val');
    const statusBadgeEl = document.getElementById('appt-sheet-status-badge');
    const callBtn = document.getElementById('btn-appt-sheet-call');
    const waBtn = document.getElementById('btn-appt-sheet-whatsapp');

    if (nameEl) nameEl.textContent = a.patientName || 'مريض';
    if (subEl) {
      const pPhone = patientObj?.phone || '';
      const pBilling = patientObj?.billing === 'insurance' ? `تأمين (${patientObj.insuranceCompany || ''})` : 'نقدي';
      const daysStr = formatRecurringDays(a.daysOfWeek);
      subEl.textContent = `${pBilling}${daysStr ? ` • أيام: ${daysStr}` : ''}${pPhone ? ` • هاتف: ${toArabicDigits(pPhone)}` : ''}`;
    }

    if (docEl) docEl.textContent = formatDoctorName(a.doctorName || docObj?.name, '-');
    if (timeEl) {
      const slotObj = (this.slots || []).find(s => s.key === a.timeSlot);
      timeEl.textContent = toArabicDigits(slotObj?.label || a.timeSlot || '-');
    }
    if (dateEl) {
      dateEl.textContent = toArabicDate(this.selectedDate || a.date || getLocalDateStr());
    }
    if (areaEl) {
      let areaText = (a.bodyPart && a.bodyPart !== 'علاج طبيعي عام') ? a.bodyPart : '';
      if (!areaText && patientObj) {
        let partsList = [];
        if (this.app?.patientsManager?.getPatientBodyParts) {
          partsList = this.app.patientsManager.getPatientBodyParts(patientObj) || [];
        }
        if (partsList.length === 0 && Array.isArray(patientObj.bodyParts) && patientObj.bodyParts.length > 0) {
          partsList = patientObj.bodyParts;
        }
        if (partsList.length === 0 && patientObj.affectedArea) {
          partsList = [patientObj.affectedArea];
        }
        if (partsList.length === 0 && patientObj.clinicalSheet?.affectedArea) {
          partsList = [patientObj.clinicalSheet.affectedArea];
        }
        if (partsList.length > 0) {
          areaText = partsList.join(' • ');
        }
      }
      areaEl.textContent = areaText || a.bodyPart || 'علاج طبيعي عام';
    }

    // Determine current effective status for selected date
    const isApologizedToday = Array.isArray(a.cancelledDates) && a.cancelledDates.includes(this.selectedDate);
    const hasSessionToday = (this.sessions || []).some(s =>
      s.patientId === a.patientId &&
      (s.date === this.selectedDate || s.createdAt?.startsWith(this.selectedDate)) &&
      s.status !== 'cancelled'
    );

    if (statusBadgeEl) {
      if (isApologizedToday) {
        statusBadgeEl.className = 'badge';
        statusBadgeEl.style.background = 'rgba(245, 158, 11, 0.15)';
        statusBadgeEl.style.color = '#d97706';
        statusBadgeEl.innerHTML = '<i class="fa-solid fa-user-slash"></i> معتذر عن جلسة اليوم';
      } else if (hasSessionToday) {
        statusBadgeEl.className = 'badge badge-appt-attended';
        statusBadgeEl.innerHTML = '<i class="fa-solid fa-check-double"></i> حضر وأجرى الجلسة اليوم';
      } else if (a.effectiveStatus === 'completed' || a.effectiveStatus === 'completed_clinically' || a.status === 'completed') {
        statusBadgeEl.className = 'badge badge-appt-completed';
        statusBadgeEl.innerHTML = '<i class="fa-solid fa-check"></i> مكتمل';
      } else if (a.status === 'no-show') {
        statusBadgeEl.className = 'badge badge-appt-noshow';
        statusBadgeEl.innerHTML = '<i class="fa-solid fa-user-xmark"></i> لم يحضر';
      } else {
        statusBadgeEl.className = 'badge badge-primary';
        statusBadgeEl.innerHTML = '<i class="fa-regular fa-clock"></i> محجوز (في الانتظار)';
      }
    }

    // Toggle Apologize button label
    const textApologize = document.getElementById('text-appt-sheet-apologize');
    if (textApologize) {
      textApologize.textContent = isApologizedToday ? 'إلغاء الاعتذار وإعادة الموعد لليوم' : 'اعتذار عن جلسة اليوم فقط';
    }

    const phone = patientObj?.phone || '';
    if (callBtn) {
      if (phone) {
        callBtn.href = `tel:${phone}`;
        callBtn.style.display = 'inline-flex';
      } else {
        callBtn.style.display = 'none';
      }
    }
    if (waBtn) {
      if (phone) {
        const cleanWa = phone.replace(/[^0-9]/g, '').replace(/^0/, '20');
        waBtn.href = `https://wa.me/${cleanWa}`;
        waBtn.style.display = 'inline-flex';
      } else {
        waBtn.style.display = 'none';
      }
    }

    this.app.openModal('modal-appt-actions');
  }

  async toggleApologyForToday(appt) {
    if (!appt) return;
    const targetDate = this.selectedDate || getLocalDateStr();
    let cancelledDates = Array.isArray(appt.cancelledDates) ? [...appt.cancelledDates] : [];
    const isCurrentlyCancelled = cancelledDates.includes(targetDate);

    if (isCurrentlyCancelled) {
      cancelledDates = cancelledDates.filter(d => d !== targetDate);
    } else {
      cancelledDates.push(targetDate);
    }

    try {
      await db.updateAppointment(appt.id, {
        cancelledDates,
        statusUpdatedAt: new Date().toISOString()
      });
      this.app.closeModal('modal-appt-actions');
      this.app.showToast(isCurrentlyCancelled ? 'تم إلغاء الاعتذار وإعادة الموعد لليوم' : 'تم تسجيل اعتذار المريض عن جلسة اليوم', 'info');
      this.appointments = await db.getAppointments(false);
      await this.render();
      await this.appointmentsManager?.renderReceptionWaitingList?.();
    } catch (e) {
      console.error('Error toggling apology:', e);
      this.app.showAlert('حدث خطأ أثناء حفظ حالة الاعتذار.', 'خطأ', 'danger');
    }
  }

  async handleFinishCourse(appt) {
    if (!appt) return;
    const msg = `هل ترغب في إنهاء الحجز الدوري للمريض (${appt.patientName})؟\nسيتم تفريغ مكانه في جدول المواعيد لكافة الأسابيع القادمة.`;
    const confirmed = await (this.app?.showConfirm ? this.app.showConfirm(msg, 'إنهاء الحجز الدوري') : confirm(msg));
    if (!confirmed) return;

    try {
      await db.updateAppointment(appt.id, {
        status: 'discharged',
        courseFinished: true,
        endDate: this.selectedDate || getLocalDateStr(),
        completedAt: new Date().toISOString(),
        completedBy: auth.getCurrentUser()?.name || 'الاستقبال'
      });
      this.app.closeModal('modal-appt-actions');
      this.app.showToast(`تم إنهاء الحجز الدوري للمريض ${appt.patientName} وتفريغ المكان بنجاح`, 'success');
      this.appointments = await db.getAppointments(false);
      await this.render();
      await this.appointmentsManager?.renderReceptionWaitingList?.();
    } catch (e) {
      console.error('Error finishing course:', e);
      this.app.showAlert('حدث خطأ أثناء إنهاء الحجز.', 'خطأ', 'danger');
    }
  }

  async handleCheckinFromAppt(appt) {
    if (!appt) return;
    this.app.closeModal('modal-appt-actions');

    try {
      const targetDate = this.selectedDate || getLocalDateStr();
      const isRecurring = Array.isArray(appt.daysOfWeek) && appt.daysOfWeek.length > 0;
      const dailyStatuses = { ...(appt.dailyStatuses || {}), [targetDate]: 'attended' };
      const updates = {
        dailyStatuses,
        attendedAt: new Date().toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }),
        statusUpdatedAt: new Date().toISOString()
      };
      if (!isRecurring) updates.status = 'attended';
      await db.updateAppointment(appt.id, updates);
      appt.dailyStatuses = dailyStatuses;
      if (!isRecurring) appt.status = 'attended';
    } catch (e) {
      console.warn('Update attended status notice:', e);
    }

    if (this.app?.sessionsManager?.syncSessionDateToToday) {
      this.app.sessionsManager.syncSessionDateToToday();
    }
    this.app.switchView('sessions');

    if (this.app?.sessionsManager?.selectPatient) {
      await this.app.sessionsManager.selectPatient(appt.patientId);

      if (appt.doctorName) {
        const docSelect = document.getElementById('session-doctor-select');
        if (docSelect) {
          docSelect.value = formatDoctorName(appt.doctorName);
          this.app.updateCustomSelectDisplay('session-doctor-select');
        }
      }
    }

    if (this.app?.showToast) {
      this.app.showToast(`تم فتح تسجيل الجلسة للمريض: ${appt.patientName}`, 'success');
    }
  }

  async handleStatusUpdateFromSheet(newStatus) {
    const a = this.selectedApptForAction;
    if (!a) return;
    this.app.closeModal('modal-appt-actions');
    if (newStatus === 'completed') {
      const docUid = a.doctorUid || auth.getCurrentUser()?.uid || '';
      await this.toggleApptCompleted(a.id, docUid, a.patientName);
      return;
    }
    const targetDate = this.selectedDate || getLocalDateStr();
    const isRecurring = Array.isArray(a.daysOfWeek) && a.daysOfWeek.length > 0;
    try {
      if (isRecurring) {
        const dailyStatuses = { ...(a.dailyStatuses || {}) };
        if (newStatus === 'scheduled') {
          delete dailyStatuses[targetDate];
        } else {
          dailyStatuses[targetDate] = newStatus;
        }
        const updates = {
          dailyStatuses,
          statusUpdatedAt: new Date().toISOString()
        };
        if (a.status === 'completed') {
          updates.status = 'scheduled';
          a.status = 'scheduled';
        }
        await db.updateAppointment(a.id, updates);
        a.dailyStatuses = dailyStatuses;

        if (a.doctorUid) {
          const completedApptIds = this.getCompletedAppts(a.doctorUid);
          let updated;
          if (newStatus === 'completed') {
            updated = completedApptIds.includes(a.id) ? completedApptIds : [...completedApptIds, a.id];
          } else {
            updated = completedApptIds.filter(id => id !== a.id);
          }
          try {
            localStorage.setItem(`ascpt_completed_appts_${a.doctorUid}_${targetDate}`, JSON.stringify(updated));
          } catch (_) {}
        }
      } else {
        await db.updateAppointmentStatus(a.id, newStatus);
        a.status = newStatus;
      }
      const statusLabels = {
        completed: 'تم إنهاء الجلسة لليوم',
        'no-show': 'تم تسجيل عدم الحضور (No-Show)',
        scheduled: 'تمت إعادة الحالة إلى مجدول'
      };
      this.app.showToast(statusLabels[newStatus] || 'تم تحديث حالة الموعد', 'info');
      await this.render();
    } catch (err) {
      this.app.showAlert('تعذر تحديث الحالة: ' + err.message, 'خطأ', 'danger');
    }
  }

  handleGridClick(e) {
    const currentUser = auth.getCurrentUser();
    if (currentUser && currentUser.role === 'doctor') {
      return;
    }
    const editSlotTrigger = e.target.closest('[data-edit-slot]');
    if (editSlotTrigger) {
      const slotKey = editSlotTrigger.getAttribute('data-edit-slot');
      const slotLabel = editSlotTrigger.getAttribute('data-slot-label');
      this.openEditSlotModal(slotKey, slotLabel);
      return;
    }

    const removeBtn = e.target.closest('[data-remove-appt]');
    if (removeBtn) {
      e.stopPropagation();
      this.deleteAppointment(removeBtn.getAttribute('data-remove-appt'));
      return;
    }

    const moveBtn = e.target.closest('[data-move-appt]');
    if (moveBtn) {
      e.stopPropagation();
      this.openMoveModal(moveBtn.getAttribute('data-move-appt'));
      return;
    }

    const copyBtn = e.target.closest('[data-copy-appt]');
    if (copyBtn) {
      e.stopPropagation();
      this.openCopyModal(copyBtn.getAttribute('data-copy-appt'));
      return;
    }

    const apptActionTrigger = e.target.closest('[data-appt-action-id]');
    if (apptActionTrigger) {
      const apptId = apptActionTrigger.getAttribute('data-appt-action-id');
      if (apptId) {
        this.openApptActionSheet(apptId);
        return;
      }
    }

    const addBtn = e.target.closest('.btn-add-appt');
    if (addBtn) {
      const dayAttr = addBtn.getAttribute('data-add-day');
      const dayIndex = dayAttr !== null ? parseInt(dayAttr, 10) : null;
      this.openAddModal(
        addBtn.getAttribute('data-add-doctor'),
        addBtn.getAttribute('data-add-doctor-name'),
        addBtn.getAttribute('data-add-slot'),
        dayIndex
      );
    }
  }

}
