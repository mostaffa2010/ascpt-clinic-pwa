import { DEFAULT_APPT_SLOTS, formatRecurringDays } from './appointments.js';
import {
  escapeHTML,
  initStackDeck,
  getLocalDateStr,
  isDoctorOnDuty,
  getShiftLabel,
  toArabicDigits,
  formatDoctorName
} from './utils.js';

// =========================================================================
// ASCPT Clinic PWA — Doctor Schedule & 3D Stack Deck Module
// Dedicated Manager for Doctor-facing Daily Appointments, Interactive Filters,
// 3D Card Stacking, and Quick Clinical Completion Actions
// =========================================================================

export class AppointmentsDoctorManager {
  constructor(appointmentsManager) {
    this.appointmentsManager = appointmentsManager;
    this.app = appointmentsManager?.app || window.app;
  }

  get appointments() { return this.appointmentsManager?.appointments || []; }
  get doctors() { return this.appointmentsManager?.doctors || []; }
  get patients() { return this.appointmentsManager?.patients || []; }
  get slots() { return this.appointmentsManager?.slots || []; }
  get selectedDate() { return this.appointmentsManager?.selectedDate || getLocalDateStr(); }
  get shiftOverrides() { return this.appointmentsManager?.shiftOverrides || []; }
  get doctorApptFilter() { return this.appointmentsManager?.doctorApptFilter || 'active'; }
  set doctorApptFilter(v) { if (this.appointmentsManager) this.appointmentsManager.doctorApptFilter = v; }

  loadAll() { return this.appointmentsManager.loadAll(); }
  subscribeToUpdates() { return this.appointmentsManager.subscribeToUpdates(); }
  buildErrorHTML(err) { return this.appointmentsManager.buildErrorHTML(err); }
  getCellAppointments(docUid, slotKey, date) { return this.appointmentsManager.getCellAppointments(docUid, slotKey, date); }
  getCompletedAppts(docUid) { return this.appointmentsManager.getCompletedAppts(docUid); }
  findClosestSlotIndex(slots) { return this.appointmentsManager.findClosestSlotIndex(slots); }
  toggleApptCompleted(apptId, doctorUid, patientName) { return this.appointmentsManager.toggleApptCompleted(apptId, doctorUid, patientName); }

  async renderForDoctor(doctorUid) {
    this.subscribeToUpdates();
    const grid = document.getElementById('my-appointments-grid');
    if (!grid) return;
    try {
      await this.loadAll();
      const { html, initialIndex } = this.buildDoctorStackedScheduleHTML(doctorUid);
      grid.innerHTML = html;
      this.initDocStackDeck(initialIndex);
      this.bindDoctorScheduleEvents(doctorUid);
    } catch (err) {
      console.error('Appointments (doctor) render error:', err);
      grid.innerHTML = this.buildErrorHTML(err);
    }
  }

  bindDoctorScheduleEvents(doctorUid) {
    const grid = document.getElementById('my-appointments-grid');
    if (!grid) return;

    grid.querySelector('#btn-doc-appts-active')?.addEventListener('click', () => {
      this.doctorApptFilter = 'active';
      this.renderForDoctor(doctorUid);
    });

    grid.querySelector('#btn-doc-appts-completed')?.addEventListener('click', () => {
      this.doctorApptFilter = 'completed';
      this.renderForDoctor(doctorUid);
    });

    grid.querySelectorAll('.btn-complete-patient').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const apptId = btn.getAttribute('data-appt-id');
        const patientName = btn.getAttribute('data-patient-name');
        this.toggleApptCompleted(apptId, doctorUid, patientName);
      });
    });

    grid.querySelectorAll('.btn-undo-patient').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const apptId = btn.getAttribute('data-appt-id');
        const patientName = btn.getAttribute('data-patient-name');
        this.toggleApptCompleted(apptId, doctorUid, patientName);
      });
    });
  }

  buildDoctorStackedScheduleHTML(doctorUid) {
    const targetDate = getLocalDateStr();
    if (this.appointmentsManager) {
      this.appointmentsManager.selectedDate = targetDate;
    }
    const docObj = (this.doctors || []).find(d => d.uid === doctorUid);
    const doctorShift = docObj?.shift || 'sat_mon_wed';
    const shiftOverrides = this.shiftOverrides || [];
    const onDutyToday = isDoctorOnDuty(doctorShift, targetDate, shiftOverrides, doctorUid);

    if (!onDutyToday) {
      const shiftName = getShiftLabel(doctorShift);
      const dayName = new Intl.DateTimeFormat('ar-EG', { weekday: 'long' }).format(new Date(targetDate + 'T00:00:00'));
      return {
        html: `
          <div class="hero-styled-card doc-offduty-schedule-card">
            <div class="empty-state-icon-circle-lg">
              <i class="fa-solid fa-mug-hot"></i>
            </div>
            <div class="empty-state-title-lg">اليوم (${dayName}) ليس ضمن أيام عملك الرسمية</div>
            <div class="empty-state-desc-spacious">
              شفتك المسجل بالمركز هو: <strong class="text-primary">${escapeHTML(shiftName)}</strong>.<br>
              استمتع بيوم إجازتك! ☕ (في حالة النزول كشيفت تغطية استثنائي، يمكن للاستقبال تفعيل شيفتك لليوم).
            </div>
          </div>
        `,
        initialIndex: 0
      };
    }

    const slotsToRender = (this.slots && this.slots.length > 0) ? this.slots : DEFAULT_APPT_SLOTS;
    const completedApptIds = this.getCompletedAppts(doctorUid);

    const allSlots = slotsToRender.map((slot) => {
      const cellAppts = this.getCellAppointments(doctorUid, slot.key, targetDate);
      if (cellAppts.length === 0) return null;

      const uncompletedAppts = cellAppts.filter(a => a.effectiveStatus !== 'completed' && a.effectiveStatus !== 'completed_clinically' && a.effectiveStatus !== 'attended' && !completedApptIds.includes(a.id));
      const completedAppts = cellAppts.filter(a => a.effectiveStatus === 'completed' || a.effectiveStatus === 'completed_clinically' || a.effectiveStatus === 'attended' || completedApptIds.includes(a.id));
      const isSlotFullyDone = uncompletedAppts.length === 0;

      return {
        slot,
        cellAppts,
        uncompletedAppts,
        completedAppts,
        isSlotFullyDone
      };
    }).filter(Boolean);

    if (allSlots.length === 0) {
      return {
        html: `
          <div class="hero-styled-card doc-empty-schedule-card">
            <div class="empty-state-icon-circle empty-state-icon-circle-subtle">
              <i class="fa-solid fa-mug-hot"></i>
            </div>
            <div class="empty-state-title">لا توجد مواعيد محجوزة لك اليوم</div>
            <div class="empty-state-desc-inline">ستظهر مواعيدك وحالاتك هنا فور قيام الاستقبال بالحجز لك.</div>
          </div>
        `,
        initialIndex: 0
      };
    }

    const totalUncompletedPatients = allSlots.reduce((acc, curr) => acc + curr.uncompletedAppts.length, 0);
    const totalCompletedPatients = allSlots.reduce((acc, curr) => acc + curr.completedAppts.length, 0);
    const isShowingCompleted = this.doctorApptFilter === 'completed';

    const slotsToDisplay = isShowingCompleted 
      ? allSlots.filter(s => s.completedAppts.length > 0)
      : allSlots.filter(s => !s.isSlotFullyDone);

    const initialIndex = !isShowingCompleted ? this.findClosestSlotIndex(slotsToDisplay) : 0;

    let contentHTML = '';

    if (slotsToDisplay.length === 0) {
      if (isShowingCompleted) {
        contentHTML = `
          <div class="hero-styled-card doc-empty-schedule-card-compact">
            <div class="empty-state-title-sm">لا توجد حالات مكتملة بعد اليوم</div>
            <div class="empty-state-desc-sm">عند الضغط على "تم" لأي مريض ستظهر بياناته هنا.</div>
          </div>
        `;
      } else {
        contentHTML = `
          <div class="hero-styled-card doc-empty-schedule-card">
            <div class="empty-state-icon-circle empty-state-icon-circle-success">
              <i class="fa-solid fa-circle-check"></i>
            </div>
            <div class="empty-state-title-md">تم إنهاء جميع حالاتك لليوم بنجاح!</div>
            <div class="empty-state-desc-spacious">عاش يا دكتور، جميع المرضى والزيارات المجدولة أُكملت.</div>
          </div>
        `;
      }
    } else {
      contentHTML = `
        <div class="doc-stack-container" id="doc-stack-container">
          ${slotsToDisplay.map(({ slot, cellAppts, uncompletedAppts, completedAppts, isSlotFullyDone }, index) => {
            const listToShow = isShowingCompleted ? completedAppts : uncompletedAppts;
            return `
              <div class="hero-styled-card doc-stack-card doc-slot-card ${index === initialIndex ? 'is-active-card' : 'is-peeking-card'}" data-card-index="${index}">
                <div class="doc-stack-card-header">
                  <div class="doc-stack-time-badge">
                    <i class="fa-regular fa-clock"></i>
                    <span>${escapeHTML(toArabicDigits(slot.label))}</span>
                  </div>
                  <div class="doc-stack-patient-count ${isSlotFullyDone ? 'done' : ''}">
                    ${isSlotFullyDone ? '<i class="fa-solid fa-check-double"></i> <span>مكتملة بالكامل</span>' : `<i class="fa-solid fa-users"></i> <span><strong>${toArabicDigits(uncompletedAppts.length)}</strong> متبقي من ${toArabicDigits(cellAppts.length)}</span>`}
                  </div>
                </div>

                <div class="doc-stack-patients-list">
                  ${listToShow.map(a => {
                    const isDone = completedApptIds.includes(a.id) || a.effectiveStatus === 'completed' || a.effectiveStatus === 'completed_clinically' || a.effectiveStatus === 'attended';
                    const isWaiting = a.effectiveStatus === 'waiting';
                    const daysStr = formatRecurringDays(a.daysOfWeek);
                    const patientObj = (this.patients || []).find(p => p.id === a.patientId) ||
                                       (this.app?.patientsManager?.patients || []).find(p => p.id === a.patientId) ||
                                       (this.patients || []).find(p => p.name === a.patientName) ||
                                       (this.app?.patientsManager?.patients || []).find(p => p.name === a.patientName);

                    let bodyPartText = (a.bodyPart && a.bodyPart !== 'علاج طبيعي عام') ? a.bodyPart : '';
                    if (!bodyPartText && patientObj) {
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
                        bodyPartText = partsList.join(' • ');
                      }
                    }
                    const displayBodyPart = bodyPartText || a.bodyPart || 'علاج طبيعي عام';

                    const isFemale = patientObj?.gender === 'female' || patientObj?.gender === 'أنثى';
                    const genderIcon = isFemale ? 'fa-solid fa-venus' : (patientObj?.gender ? 'fa-solid fa-mars' : 'fa-solid fa-user');
                    const genderClass = isFemale ? 'female' : 'male';
                    const safePatientId = escapeHTML(a.patientId || patientObj?.id || '');
                    const safePatientName = escapeHTML(a.patientName || 'مريض');

                    return `
                      <div class="doc-stack-patient-row ${isDone ? 'completed-row' : ''}">
                        <div class="doc-appt-top-row">
                          <div class="doc-appt-patient-wrap">
                            <span class="pc-avatar-icon ${genderClass}">
                              <i class="${genderIcon}"></i>
                            </span>
                            <span class="pc-name-title doc-appt-name" onclick="patientsManager.openPatientSheet('${safePatientId}', '${safePatientName}')" title="اضغط لفتح الشيت الطبي">
                              ${safePatientName}
                            </span>
                          </div>
                          <div class="doc-stack-patient-actions">
                            ${isDone ? `
                              <button type="button" class="btn-undo-patient" data-appt-id="${escapeHTML(a.id)}" data-patient-name="${safePatientName}" title="تراجع عن الإكمال">
                                <i class="fa-solid fa-rotate-left"></i> <span>تراجع</span>
                              </button>
                            ` : `
                              <button type="button" class="btn-complete-patient" data-appt-id="${escapeHTML(a.id)}" data-patient-name="${safePatientName}" title="تم إنهاء الجلسة">
                                <i class="fa-solid fa-check"></i> <span>تم</span>
                              </button>
                            `}
                          </div>
                        </div>

                        <div class="doc-appt-sub-row">
                          <div class="doc-appt-meta-chips">
                            <span class="doc-appt-condition">
                              <i class="fa-solid fa-bone"></i>
                              <span>${escapeHTML(displayBodyPart)}</span>
                            </span>
                            ${daysStr ? `
                              <span class="doc-appt-days-badge">
                                <i class="fa-regular fa-calendar-days"></i>
                                <span>${escapeHTML(daysStr)}</span>
                              </span>
                            ` : ''}
                            ${isWaiting ? `
                              <span class="doc-appt-waiting-badge">
                                <i class="fa-solid fa-hourglass-half"></i>
                                <span>في الانتظار</span>
                              </span>
                            ` : ''}
                            ${a.notes ? `
                              <span class="doc-appt-notes" title="${escapeHTML(a.notes)}">
                                <i class="fa-regular fa-note-sticky"></i>
                                <span>${escapeHTML(a.notes)}</span>
                              </span>
                            ` : ''}
                          </div>
                        </div>
                      </div>
                    `;
                  }).join('')}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `;
    }

    const dotsHTML = slotsToDisplay.map((_, i) => `
      <span class="doc-dot ${i === initialIndex ? 'active' : ''}" data-dot-index="${i}"></span>
    `).join('');

    const navBarHTML = slotsToDisplay.length > 1 ? `
      <div class="doc-stack-nav-bar" id="doc-stack-nav-bar">
        <button type="button" class="doc-stack-nav-btn" id="btn-doc-stack-prev">
          <i class="fa-solid fa-chevron-right"></i> السابق
        </button>
        <div class="doc-stack-dots" id="doc-stack-dots">
          ${dotsHTML}
        </div>
        <button type="button" class="doc-stack-nav-btn" id="btn-doc-stack-next">
          التالي <i class="fa-solid fa-chevron-left"></i>
        </button>
      </div>
    ` : '';

    return {
      html: `
        <div class="doc-schedule-wrapper">
          <div class="doc-schedule-filter-bar">
            <div class="filter-tab-pill ${!isShowingCompleted ? 'active' : ''}" id="btn-doc-appts-active">
              <i class="fa-solid fa-hourglass-half"></i>
              <span>الحالات المتبقية</span>
              <span class="filter-count-badge">${toArabicDigits(totalUncompletedPatients)}</span>
            </div>
            <div class="filter-tab-pill ${isShowingCompleted ? 'active' : ''}" id="btn-doc-appts-completed">
              <i class="fa-solid fa-check-circle"></i>
              <span>الحالات المكتملة</span>
              <span class="filter-count-badge">${toArabicDigits(totalCompletedPatients)}</span>
            </div>
          </div>
          ${slotsToDisplay.length > 1 ? `
            <div class="doc-stack-header-bar" style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; padding: 0 4px;">
              <span style="font-size: 0.82rem; font-weight: 800; color: var(--text-main);">
                <i class="fa-solid fa-layer-group text-primary"></i> فترات المواعيد لليوم
              </span>
              <span id="doc-stack-counter" style="font-size: 0.78rem; font-weight: 800; color: var(--primary); background: rgba(2, 132, 199, 0.12); padding: 2px 10px; border-radius: 999px;">
                ${toArabicDigits(initialIndex + 1)} من ${toArabicDigits(slotsToDisplay.length)}
              </span>
            </div>
          ` : ''}
          ${contentHTML}
          ${navBarHTML}
        </div>
      `,
      initialIndex
    };
  }

  initDocStackDeck(initialIndex = 0) {
    initStackDeck({
      containerId: 'doc-stack-container',
      cardSelector: '.doc-stack-card',
      initialIndex: initialIndex || 0,
      prefix: 'doc-stack',
      dotsId: 'doc-stack-dots',
      counterId: 'doc-stack-counter',
      nextBtnId: 'btn-doc-stack-next',
      prevBtnId: 'btn-doc-stack-prev',
      activeOffsetPx: 28
    });
  }


}
