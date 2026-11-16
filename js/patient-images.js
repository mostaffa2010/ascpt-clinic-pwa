import { db } from './db.js';
import { auth } from './auth.js';
import { escapeHTML, toArabicDigits, formatDoctorName } from './utils.js';

// =========================================================================
// ASCPT Clinic PWA — Patient Medical Imaging & Lightbox Studio Module
// Dedicated Manager for Medical Imaging, Polish Studio & Fullscreen Lightbox
// =========================================================================

export class PatientImagingManager {
  constructor(patientsManager) {
    this.patientsManager = patientsManager;
    this.app = patientsManager?.app || window.app;

    // Medical Imaging & Polish Studio & Lightbox state (v1.4.78)
    this.currentPatientImages = [];
    this.polishQueue = [];
    this.currentPolishIndex = 0;
    this.polishRotation = 0;
    this.polishBrightness = 100;
    this.polishContrast = 100;
    this.polishPreset = 'normal';
    this.rawOriginalImageObj = null;
    this.currentPolishImageObj = null;
    this.isCropMode = false;
    this.cropBox = null;
    this.lightboxIndex = 0;
    this.lightboxZoom = 1;
    this.lightboxRotation = 0;
    this.targetImageIdForCategory = null;
  }

  get currentSheetPatient() {
    return this.patientsManager?.currentSheetPatient;
  }

  setupEventListeners() {
    if (this._listenersAttached) return;
    this._listenersAttached = true;
    // Medical Imaging Event Listeners (v1.4.78)
    document.getElementById('btn-trigger-add-imaging')?.addEventListener('click', () => {
      document.getElementById('imaging-file-input')?.click();
    });

    document.getElementById('imaging-file-input')?.addEventListener('change', (e) => {
      this.handleImagingFilesSelected(e);
    });

    // Polish Studio Controls & Cropper (v1.4.79)
    document.getElementById('btn-polish-crop')?.addEventListener('click', () => this.startCropMode());
    document.getElementById('btn-apply-crop')?.addEventListener('click', () => this.applyCrop());
    document.getElementById('btn-cancel-crop')?.addEventListener('click', () => this.endCropMode());
    document.getElementById('btn-polish-rotate-left')?.addEventListener('click', () => this.rotatePolish(-90));
    document.getElementById('btn-polish-rotate-right')?.addEventListener('click', () => this.rotatePolish(90));
    document.getElementById('btn-polish-reset')?.addEventListener('click', () => this.resetPolish());
    document.getElementById('btn-polish-save-current')?.addEventListener('click', () => this.saveCurrentPolishedImage());
    document.getElementById('btn-polish-skip-or-cancel')?.addEventListener('click', () => this.skipOrCancelPolish());

    this.setupCropBoxDrag();

    document.querySelectorAll('.polish-preset-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this.setPolishPreset(btn.dataset.preset);
      });
    });

    // Polish Category Chips (v1.4.82)
    const catContainer = document.getElementById('polish-category-chips');
    if (catContainer) {
      catContainer.addEventListener('click', (e) => {
        const btn = e.target.closest('.btn-cat-chip, button[data-cat]');
        if (btn && btn.dataset.cat) {
          e.preventDefault();
          this.setPolishCategory(btn.dataset.cat);
        }
      });
    }

    document.querySelectorAll('.btn-cat-chip, .polish-cat-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        this.setPolishCategory(btn.dataset.cat);
      });
    });

    // Smart Auto-detection while typing in Polish note / title
    document.getElementById('polish-title-input')?.addEventListener('input', (e) => {
      const detected = this.detectCategoryFromText(e.target.value);
      if (detected) {
        this.setPolishCategory(detected);
      }
    });

    // Change category modal selector
    document.querySelectorAll('.cat-choice-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this.handleChangeCategory(btn.dataset.cat);
      });
    });

    // Lightbox category badge click -> change category
    document.getElementById('lightbox-category-badge')?.addEventListener('click', () => {
      if (this.currentPatientImages && this.currentPatientImages[this.lightboxIndex]) {
        const curImg = this.currentPatientImages[this.lightboxIndex];
        this.openChangeCategoryModal(curImg.id, curImg.category || 'other');
      }
    });

    document.getElementById('polish-contrast-slider')?.addEventListener('input', (e) => {
      this.polishContrast = parseInt(e.target.value, 10);
      const valEl = document.getElementById('polish-contrast-val');
      if (valEl) valEl.textContent = `${this.polishContrast}%`;
      this.renderPolishCanvas();
    });

    document.getElementById('polish-brightness-slider')?.addEventListener('input', (e) => {
      this.polishBrightness = parseInt(e.target.value, 10);
      const valEl = document.getElementById('polish-brightness-val');
      if (valEl) valEl.textContent = `${this.polishBrightness}%`;
      this.renderPolishCanvas();
    });

    // Lightbox Controls
    document.getElementById('btn-lightbox-close')?.addEventListener('click', () => this.closeLightbox());
    document.getElementById('btn-lightbox-next')?.addEventListener('click', () => this.lightboxNext());
    document.getElementById('btn-lightbox-prev')?.addEventListener('click', () => this.lightboxPrev());
    document.getElementById('btn-lightbox-zoom-in')?.addEventListener('click', () => this.lightboxZoomIn());
    document.getElementById('btn-lightbox-zoom-out')?.addEventListener('click', () => this.lightboxZoomOut());
    document.getElementById('btn-lightbox-zoom-reset')?.addEventListener('click', () => this.lightboxZoomReset());
    document.getElementById('btn-lightbox-rotate')?.addEventListener('click', () => this.lightboxRotate());

    this.setupLightboxTouch();
  }
  async loadAndRenderPatientImages(patientId) {
    const grid = document.getElementById('sheet-imaging-gallery-grid');
    const badge = document.getElementById('sheet-imaging-count-badge');
    if (!grid) return;

    try {
      this.currentPatientImages = await db.getPatientImages(patientId);
      if (badge) {
        badge.textContent = `${toArabicDigits(this.currentPatientImages.length)} صورة`;
      }

      if (this.currentPatientImages.length === 0) {
        grid.innerHTML = `
          <div class="imaging-gallery-empty">
            <div class="empty-state-icon-circle-sm">
              <i class="fa-solid fa-images"></i>
            </div>
            <div class="empty-state-title-xs">لا توجد أشعات أو تحاليل مرفقة للمريض بعد</div>
            <div class="empty-state-desc-xs">اضغط على زر <strong>"إضافة أشعة / تحليل"</strong> لتصوير أو رفع مستندات وأشعات المريض مع خاصية التوضيح.</div>
          </div>
        `;
        return;
      }

      const CATEGORY_MAP = {
        mri: { label: 'رنين مغناطيسي (MRI)', short: 'رنين MRI', cls: 'badge-cat-mri' },
        xray: { label: 'أشعة عادية (X-Ray)', short: 'X-Ray عادية', cls: 'badge-cat-xray' },
        ct: { label: 'أشعة مقطعية (CT)', short: 'CT مقطعية', cls: 'badge-cat-ct' },
        sonar: { label: 'سونار / دوبلر', short: 'سونار', cls: 'badge-cat-sonar' },
        lab: { label: 'تحليل دم ومختبر', short: 'تحليل', cls: 'badge-cat-lab' },
        report: { label: 'تقرير طبي', short: 'تقرير', cls: 'badge-cat-report' },
        other: { label: 'مستند / أخرى', short: 'أخرى', cls: 'badge-cat-other' }
      };

      grid.innerHTML = this.currentPatientImages.map((img, idx) => {
        const catInfo = CATEGORY_MAP[img.category] || CATEGORY_MAP.other;
        const dateStr = img.createdAt ? toArabicDigits(new Date(img.createdAt).toLocaleDateString('ar-EG-u-nu-latn')) : '';
        const safeTitle = escapeHTML(img.title || catInfo.label);
        const safeId = escapeHTML(img.id || '');
        const safeCat = escapeHTML(img.category || 'other');
        const rawUrl = String(img.dataUrl || '');
        const safeDataUrl = /^(data:image\/|blob:|https?:\/\/)/i.test(rawUrl) ? escapeHTML(rawUrl) : '';

        return `
          <div class="imaging-card" data-index="${idx}" title="${safeTitle} - اضغط للعرض بالشاشة الكاملة">
            <div class="imaging-card-thumb-wrap">
              <span class="imaging-card-badge ${catInfo.cls}" data-image-id="${safeId}" data-current-cat="${safeCat}" title="اضغط لتعديل تصنيف الأشعة">${escapeHTML(catInfo.short || catInfo.label)} <i class="fa-solid fa-pen" style="font-size: 0.58rem; opacity: 0.8; margin-right: 2px;"></i></span>
              <button type="button" class="imaging-card-delete-btn" data-image-id="${safeId}" title="حذف الصورة">
                <i class="fa-solid fa-trash"></i>
              </button>
              <img src="${safeDataUrl}" alt="${safeTitle}" class="imaging-card-thumb" loading="lazy">
            </div>
            <div class="imaging-card-meta">
              <div class="imaging-card-title">${safeTitle}</div>
              <div class="imaging-card-date"><i class="fa-regular fa-calendar" style="opacity: 0.6;"></i> ${dateStr}</div>
            </div>
          </div>
        `;
      }).join('');

      // Attach click delegates
      if (!grid._hasDelegates) {
        grid._hasDelegates = true;
        grid.addEventListener('click', async (e) => {
          const badgeBtn = e.target.closest('.imaging-card-badge');
          if (badgeBtn) {
            e.preventDefault();
            e.stopPropagation();
            const imgId = badgeBtn.getAttribute('data-image-id');
            const currentCat = badgeBtn.getAttribute('data-current-cat');
            this.openChangeCategoryModal(imgId, currentCat);
            return;
          }

          const delBtn = e.target.closest('.imaging-card-delete-btn');
          if (delBtn) {
            e.preventDefault();
            e.stopPropagation();
            const imgId = delBtn.getAttribute('data-image-id');
            await this.handleDeletePatientImage(imgId);
            return;
          }

          const card = e.target.closest('.imaging-card');
          if (card) {
            const index = parseInt(card.getAttribute('data-index'), 10);
            this.openLightbox(index);
          }
        });
      }
    } catch (err) {
      console.error('loadAndRenderPatientImages error:', err);
    }
  }

  async handleDeletePatientImage(imageId) {
    if (!this.currentSheetPatient || !imageId) return;
    const confirmed = await this.app.showConfirm('هل أنت متأكد من رغبتك في حذف هذه الأشعة / الصورة من شيت المريض؟', 'تأكيد الحذف');
    if (!confirmed) return;

    try {
      await db.deletePatientImage(this.currentSheetPatient.id, imageId);
      this.app.showToast('تم حذف الصورة من شيت المريض');
      await this.loadAndRenderPatientImages(this.currentSheetPatient.id);
    } catch (err) {
      this.app.showAlert('تعذر حذف الصورة: ' + err.message, 'خطأ', 'danger');
    }
  }

  handleImagingFilesSelected(e) {
    const files = Array.from(e.target.files || []);
    e.target.value = ''; // Reset input to allow selecting same files if needed
    if (!files.length) return;

    this.polishQueue = files;
    this.currentPolishIndex = 0;
    this.loadPolishQueueItem();
  }

  loadPolishQueueItem() {
    if (this.currentPolishIndex >= this.polishQueue.length) {
      this.app.closeModal('modal-image-polish');
      this.app.showToast('تم الانتهاء من حفظ جميع الصور المختارة');
      if (this.currentSheetPatient) {
        this.loadAndRenderPatientImages(this.currentSheetPatient.id);
      }
      return;
    }

    const file = this.polishQueue[this.currentPolishIndex];
    const reader = new FileReader();

    reader.onload = (evt) => {
      const img = new Image();
      img.onload = () => {
        this.rawOriginalImageObj = img;
        this.currentPolishImageObj = img;
        this.polishRotation = 0;
        this.polishBrightness = 100;
        this.polishContrast = 100;
        this.polishPreset = 'normal';
        this.endCropMode();

        // Update UI
        const badge = document.getElementById('polish-queue-badge');
        if (badge) {
          badge.textContent = `صورة ${toArabicDigits(this.currentPolishIndex + 1)} من ${toArabicDigits(this.polishQueue.length)}`;
        }

        const titleInp = document.getElementById('polish-title-input');
        if (titleInp) titleInp.value = '';

        // Auto-detect category from file name or default to xray (v1.4.82)
        let initialCat = 'xray';
        if (file && file.name) {
          const detectedFromFileName = this.detectCategoryFromText(file.name);
          if (detectedFromFileName) initialCat = detectedFromFileName;
        }
        this.setPolishCategory(initialCat);

        const bSlider = document.getElementById('polish-brightness-slider');
        const cSlider = document.getElementById('polish-contrast-slider');
        if (bSlider) bSlider.value = '100';
        if (cSlider) cSlider.value = '100';
        const bVal = document.getElementById('polish-brightness-val');
        const cVal = document.getElementById('polish-contrast-val');
        if (bVal) bVal.textContent = '100%';
        if (cVal) cVal.textContent = '100%';

        document.querySelectorAll('.polish-preset-btn').forEach(btn => {
          btn.classList.toggle('active', btn.dataset.preset === 'normal');
        });

        const saveBtnText = document.getElementById('polish-save-btn-text');
        if (saveBtnText) {
          saveBtnText.textContent = (this.currentPolishIndex === this.polishQueue.length - 1)
            ? 'حفظ الصورة للشيت'
            : 'حفظ والتالي';
        }

        this.renderPolishCanvas();
        this.app.openModal('modal-image-polish');
      };
      img.src = evt.target.result;
    };

    reader.readAsDataURL(file);
  }

  renderPolishCanvas() {
    const canvas = document.getElementById('polish-canvas');
    if (!canvas || !this.currentPolishImageObj) return;

    const img = this.currentPolishImageObj;
    const ctx = canvas.getContext('2d');

    const rot = (this.polishRotation % 360 + 360) % 360;
    const isSideways = (rot === 90 || rot === 270);

    const origW = img.naturalWidth || img.width;
    const origH = img.naturalHeight || img.height;

    // Display max preview size: up to 700px for responsive rendering
    const maxPrev = 700;
    let scale = 1;
    if (Math.max(origW, origH) > maxPrev) {
      scale = maxPrev / Math.max(origW, origH);
    }
    const drawW = Math.round(origW * scale);
    const drawH = Math.round(origH * scale);

    canvas.width = isSideways ? drawH : drawW;
    canvas.height = isSideways ? drawW : drawH;

    ctx.save();
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Apply Filter string
    let filterStr = `brightness(${this.polishBrightness}%) contrast(${this.polishContrast}%)`;
    if (this.polishPreset === 'xray') {
      filterStr += ` grayscale(100%) contrast(155%) brightness(108%)`;
    } else if (this.polishPreset === 'scanner') {
      filterStr += ` grayscale(100%) contrast(220%) brightness(125%)`;
    } else if (this.polishPreset === 'invert') {
      filterStr += ` invert(100%) contrast(130%) grayscale(100%)`;
    }
    ctx.filter = filterStr;

    // Center and rotate
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((rot * Math.PI) / 180);
    ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();
  }

  setPolishCategory(cat) {
    const sel = document.getElementById('polish-category-select');
    if (sel) sel.value = cat;
    document.querySelectorAll('.btn-cat-chip').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.cat === cat);
    });

    const CATEGORY_MAP = {
      mri: { label: 'رنين مغناطيسي (MRI)', cls: 'badge-cat-mri' },
      xray: { label: 'أشعة عادية (X-Ray)', cls: 'badge-cat-xray' },
      ct: { label: 'أشعة مقطعية (CT)', cls: 'badge-cat-ct' },
      sonar: { label: 'سونار / دوبلر', cls: 'badge-cat-sonar' },
      lab: { label: 'تحليل دم ومختبر', cls: 'badge-cat-lab' },
      report: { label: 'تقرير طبي', cls: 'badge-cat-report' },
      other: { label: 'مستند / أخرى', cls: 'badge-cat-other' }
    };

    const catInfo = CATEGORY_MAP[cat] || CATEGORY_MAP.other;
    const topBadge = document.getElementById('polish-selected-cat-badge');
    if (topBadge) {
      topBadge.textContent = catInfo.label;
      topBadge.className = `badge ${catInfo.cls}`;
    }

    if (cat === 'xray' && this.polishPreset === 'normal') {
      this.setPolishPreset('xray');
    }
  }

  detectCategoryFromText(text) {
    if (!text) return null;
    const lower = text.toLowerCase();
    if (lower.includes('ct') || lower.includes('مقطعي') || lower.includes('اشعة مقطعية') || lower.includes('أشعة مقطعية')) return 'ct';
    if (lower.includes('mri') || lower.includes('رنين')) return 'mri';
    if (lower.includes('x-ray') || lower.includes('xray') || lower.includes('عادية') || lower.includes('اشعة عادية') || lower.includes('أشعة عادية')) return 'xray';
    if (lower.includes('sonar') || lower.includes('سونار') || lower.includes('دوبلر') || lower.includes('ultrasound')) return 'sonar';
    if (lower.includes('تحليل') || lower.includes('دم') || lower.includes('lab') || lower.includes('مختبر')) return 'lab';
    if (lower.includes('تقرير') || lower.includes('كشف') || lower.includes('report') || lower.includes('روشتة')) return 'report';
    return null;
  }

  openChangeCategoryModal(imageId, currentCat) {
    this.targetImageIdForCategory = imageId;
    document.querySelectorAll('.btn-change-cat-choice').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.cat === currentCat);
    });
    this.app.openModal('modal-change-image-category');
  }

  async handleChangeCategory(newCat) {
    if (!this.targetImageIdForCategory || !this.currentSheetPatient) return;
    try {
      this.app.showToast('جاري تحديث تصنيف الأشعة...');
      await db.updatePatientImage(this.currentSheetPatient.id, this.targetImageIdForCategory, { category: newCat });
      this.app.closeModal('modal-change-image-category');
      this.app.showToast('تم تحديث تصنيف الأشعة بنجاح');
      await this.loadAndRenderPatientImages(this.currentSheetPatient.id);
      if (this.currentPatientImages && this.lightboxIndex !== undefined && document.getElementById('modal-image-lightbox')?.style.display === 'flex') {
        this.updateLightboxDisplay();
      }
    } catch (err) {
      this.app.showAlert('تعذر تحديث تصنيف الأشعة: ' + err.message, 'خطأ', 'danger');
    }
  }

  setPolishPreset(preset) {
    this.polishPreset = preset;
    document.querySelectorAll('.polish-preset-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.preset === preset);
    });

    const bSlider = document.getElementById('polish-brightness-slider');
    const cSlider = document.getElementById('polish-contrast-slider');
    const bVal = document.getElementById('polish-brightness-val');
    const cVal = document.getElementById('polish-contrast-val');

    if (preset === 'xray') {
      this.polishContrast = 145;
      this.polishBrightness = 105;
    } else if (preset === 'scanner') {
      this.polishContrast = 190;
      this.polishBrightness = 120;
    } else if (preset === 'invert') {
      this.polishContrast = 130;
      this.polishBrightness = 100;
    } else {
      this.polishContrast = 100;
      this.polishBrightness = 100;
    }

    if (bSlider) bSlider.value = String(this.polishBrightness);
    if (cSlider) cSlider.value = String(this.polishContrast);
    if (bVal) bVal.textContent = `${this.polishBrightness}%`;
    if (cVal) cVal.textContent = `${this.polishContrast}%`;

    this.renderPolishCanvas();
  }

  rotatePolish(deg) {
    this.polishRotation = (this.polishRotation + deg + 360) % 360;
    this.renderPolishCanvas();
  }

  resetPolish() {
    if (this.rawOriginalImageObj) {
      this.currentPolishImageObj = this.rawOriginalImageObj;
    }
    this.polishRotation = 0;
    this.endCropMode();
    this.setPolishPreset('normal');
    this.renderPolishCanvas();
    this.app.showToast('تمت استعادة الصورة الأصلية');
  }

  // ================= Polish Studio Cropper (v1.4.79) =================
  startCropMode() {
    if (!this.currentPolishImageObj) return;
    this.isCropMode = true;

    const canvas = document.getElementById('polish-canvas');
    const cropBoxEl = document.getElementById('polish-crop-box');
    const stdToolbar = document.getElementById('polish-standard-toolbar');
    const cropToolbar = document.getElementById('polish-crop-toolbar');

    if (stdToolbar) stdToolbar.style.display = 'none';
    if (cropToolbar) cropToolbar.style.display = 'flex';
    if (cropBoxEl) cropBoxEl.style.display = 'block';

    const cW = canvas.clientWidth || canvas.width || 300;
    const cH = canvas.clientHeight || canvas.height || 200;
    const padX = Math.round(cW * 0.08);
    const padY = Math.round(cH * 0.08);

    this.cropBox = {
      x: padX,
      y: padY,
      w: Math.max(50, cW - padX * 2),
      h: Math.max(50, cH - padY * 2)
    };

    this.updateCropBoxDOM();
  }

  endCropMode() {
    this.isCropMode = false;
    const cropBoxEl = document.getElementById('polish-crop-box');
    const stdToolbar = document.getElementById('polish-standard-toolbar');
    const cropToolbar = document.getElementById('polish-crop-toolbar');

    if (cropBoxEl) cropBoxEl.style.display = 'none';
    if (cropToolbar) cropToolbar.style.display = 'none';
    if (stdToolbar) stdToolbar.style.display = 'flex';
  }

  updateCropBoxDOM() {
    const cropBoxEl = document.getElementById('polish-crop-box');
    if (!cropBoxEl || !this.cropBox) return;
    cropBoxEl.style.left = `${this.cropBox.x}px`;
    cropBoxEl.style.top = `${this.cropBox.y}px`;
    cropBoxEl.style.width = `${this.cropBox.w}px`;
    cropBoxEl.style.height = `${this.cropBox.h}px`;
  }

  setupCropBoxDrag() {
    const cropBoxEl = document.getElementById('polish-crop-box');
    const canvas = document.getElementById('polish-canvas');
    if (!cropBoxEl || !canvas || cropBoxEl._hasCropDrag) return;
    cropBoxEl._hasCropDrag = true;

    let isDragging = false;
    let dragType = 'move';
    let startX = 0, startY = 0;
    let startBox = { x: 0, y: 0, w: 0, h: 0 };

    const onStart = (clientX, clientY, target) => {
      isDragging = true;
      const handle = target.closest('.crop-handle');
      if (handle) {
        dragType = handle.dataset.handle; // 'tl', 'tr', 'bl', 'br'
      } else {
        dragType = 'move';
      }
      startX = clientX;
      startY = clientY;
      startBox = { ...this.cropBox };
    };

    const onMove = (clientX, clientY) => {
      if (!isDragging || !this.cropBox) return;
      const cW = canvas.clientWidth || canvas.width || 300;
      const cH = canvas.clientHeight || canvas.height || 200;
      const dx = clientX - startX;
      const dy = clientY - startY;
      const minSize = 35;

      if (dragType === 'move') {
        const newX = Math.max(0, Math.min(cW - startBox.w, startBox.x + dx));
        const newY = Math.max(0, Math.min(cH - startBox.h, startBox.y + dy));
        this.cropBox.x = Math.round(newX);
        this.cropBox.y = Math.round(newY);
      } else if (dragType === 'br') {
        const newW = Math.max(minSize, Math.min(cW - startBox.x, startBox.w + dx));
        const newH = Math.max(minSize, Math.min(cH - startBox.y, startBox.h + dy));
        this.cropBox.w = Math.round(newW);
        this.cropBox.h = Math.round(newH);
      } else if (dragType === 'bl') {
        const maxDx = startBox.w - minSize;
        const clampedDx = Math.max(-startBox.x, Math.min(maxDx, dx));
        this.cropBox.x = Math.round(startBox.x + clampedDx);
        this.cropBox.w = Math.round(startBox.w - clampedDx);
        this.cropBox.h = Math.round(Math.max(minSize, Math.min(cH - startBox.y, startBox.h + dy)));
      } else if (dragType === 'tr') {
        const maxDy = startBox.h - minSize;
        const clampedDy = Math.max(-startBox.y, Math.min(maxDy, dy));
        this.cropBox.y = Math.round(startBox.y + clampedDy);
        this.cropBox.h = Math.round(startBox.h - clampedDy);
        this.cropBox.w = Math.round(Math.max(minSize, Math.min(cW - startBox.x, startBox.w + dx)));
      } else if (dragType === 'tl') {
        const maxDx = startBox.w - minSize;
        const maxDy = startBox.h - minSize;
        const clampedDx = Math.max(-startBox.x, Math.min(maxDx, dx));
        const clampedDy = Math.max(-startBox.y, Math.min(maxDy, dy));
        this.cropBox.x = Math.round(startBox.x + clampedDx);
        this.cropBox.w = Math.round(startBox.w - clampedDx);
        this.cropBox.y = Math.round(startBox.y + clampedDy);
        this.cropBox.h = Math.round(startBox.h - clampedDy);
      }

      this.updateCropBoxDOM();
    };

    const onEnd = () => {
      isDragging = false;
    };

    // Mouse Listeners
    cropBoxEl.addEventListener('mousedown', (e) => {
      e.preventDefault();
      onStart(e.clientX, e.clientY, e.target);
    });
    window.addEventListener('mousemove', (e) => {
      if (isDragging) {
        e.preventDefault();
        onMove(e.clientX, e.clientY);
      }
    });
    window.addEventListener('mouseup', () => {
      if (isDragging) onEnd();
    });

    // Touch Listeners
    cropBoxEl.addEventListener('touchstart', (e) => {
      if (e.touches.length === 1) {
        e.preventDefault();
        onStart(e.touches[0].clientX, e.touches[0].clientY, e.target);
      }
    }, { passive: false });
    window.addEventListener('touchmove', (e) => {
      if (isDragging && e.touches.length === 1) {
        e.preventDefault();
        onMove(e.touches[0].clientX, e.touches[0].clientY);
      }
    }, { passive: false });
    window.addEventListener('touchend', () => {
      if (isDragging) onEnd();
    });
  }

  applyCrop() {
    const canvas = document.getElementById('polish-canvas');
    if (!canvas || !this.currentPolishImageObj || !this.cropBox) {
      this.endCropMode();
      return;
    }

    const dispW = canvas.clientWidth || canvas.width;
    const dispH = canvas.clientHeight || canvas.height;

    // Render un-filtered rotated canvas to extract clean cropped source
    const rot = (this.polishRotation % 360 + 360) % 360;
    const isSideways = (rot === 90 || rot === 270);
    const origW = this.currentPolishImageObj.naturalWidth || this.currentPolishImageObj.width;
    const origH = this.currentPolishImageObj.naturalHeight || this.currentPolishImageObj.height;

    const maxDim = 1600;
    let scale = 1;
    if (Math.max(origW, origH) > maxDim) {
      scale = maxDim / Math.max(origW, origH);
    }
    const drawW = Math.round(origW * scale);
    const drawH = Math.round(origH * scale);

    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = isSideways ? drawH : drawW;
    tempCanvas.height = isSideways ? drawW : drawH;
    const tempCtx = tempCanvas.getContext('2d');

    tempCtx.translate(tempCanvas.width / 2, tempCanvas.height / 2);
    tempCtx.rotate((rot * Math.PI) / 180);
    tempCtx.drawImage(this.currentPolishImageObj, -drawW / 2, -drawH / 2, drawW, drawH);

    // Map screen crop coordinates to temp canvas coordinates
    const scaleToTempX = tempCanvas.width / dispW;
    const scaleToTempY = tempCanvas.height / dispH;

    const cropX = Math.max(0, Math.round(this.cropBox.x * scaleToTempX));
    const cropY = Math.max(0, Math.round(this.cropBox.y * scaleToTempY));
    const cropW = Math.min(tempCanvas.width - cropX, Math.round(this.cropBox.w * scaleToTempX));
    const cropH = Math.min(tempCanvas.height - cropY, Math.round(this.cropBox.h * scaleToTempY));

    if (cropW <= 10 || cropH <= 10) {
      this.endCropMode();
      return;
    }

    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = cropW;
    cropCanvas.height = cropH;
    const cropCtx = cropCanvas.getContext('2d');
    cropCtx.drawImage(tempCanvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);

    const croppedDataUrl = cropCanvas.toDataURL('image/png');
    const croppedImg = new Image();
    croppedImg.onload = () => {
      this.currentPolishImageObj = croppedImg;
      this.polishRotation = 0; // Rotation is baked into cropped image
      this.endCropMode();
      this.renderPolishCanvas();
      this.app.showToast('تم قص الصورة بنجاح');
    };
    croppedImg.src = croppedDataUrl;
  }

  getPolishedExportDataUrl() {
    const img = this.currentPolishImageObj;
    if (!img) return null;

    const rot = (this.polishRotation % 360 + 360) % 360;
    const isSideways = (rot === 90 || rot === 270);

    const origW = img.naturalWidth || img.width;
    const origH = img.naturalHeight || img.height;

    // Scale to medical standard high-res: max 1500px
    const maxDim = 1200;
    let scale = 1;
    if (Math.max(origW, origH) > maxDim) {
      scale = maxDim / Math.max(origW, origH);
    }
    const fullW = Math.round(origW * scale);
    const fullH = Math.round(origH * scale);

    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = isSideways ? fullH : fullW;
    exportCanvas.height = isSideways ? fullW : fullH;

    const ctx = exportCanvas.getContext('2d');
    ctx.save();

    let filterStr = `brightness(${this.polishBrightness}%) contrast(${this.polishContrast}%)`;
    if (this.polishPreset === 'xray') {
      filterStr += ` grayscale(100%) contrast(155%) brightness(108%)`;
    } else if (this.polishPreset === 'scanner') {
      filterStr += ` grayscale(100%) contrast(220%) brightness(125%)`;
    } else if (this.polishPreset === 'invert') {
      filterStr += ` invert(100%) contrast(130%) grayscale(100%)`;
    }
    ctx.filter = filterStr;

    ctx.translate(exportCanvas.width / 2, exportCanvas.height / 2);
    ctx.rotate((rot * Math.PI) / 180);
    ctx.drawImage(img, -fullW / 2, -fullH / 2, fullW, fullH);
    ctx.restore();

    let dataUrl = exportCanvas.toDataURL('image/webp', 0.75);
    if (!dataUrl.startsWith('data:image/webp')) {
      dataUrl = exportCanvas.toDataURL('image/jpeg', 0.75);
    }
    return dataUrl;
  }

  async saveCurrentPolishedImage() {
    if (!this.currentSheetPatient) {
      this.app.showAlert('يرجى اختيار مريض أولاً.', 'تنبيه', 'warning');
      return;
    }

    const saveBtn = document.getElementById('btn-polish-save-current');
    if (saveBtn) saveBtn.disabled = true;

    try {
      const dataUrl = this.getPolishedExportDataUrl();
      if (!dataUrl) throw new Error('تعذر معالجة الصورة');

      const catVal = document.getElementById('polish-category-select')?.value || 'other';
      const titleVal = document.getElementById('polish-title-input')?.value.trim() || '';
      const currentUser = auth.getCurrentUser();

      await db.addPatientImage(this.currentSheetPatient.id, {
        category: catVal,
        title: titleVal,
        dataUrl,
        createdBy: (currentUser?.role === 'doctor' ? formatDoctorName(currentUser.name) : (currentUser?.name || 'الطبيب المعالج')),
        createdByUid: currentUser?.uid || ''
      });

      this.app.showToast('تم حفظ الصورة بنجاح');
      this.currentPolishIndex++;
      this.loadPolishQueueItem();
    } catch (err) {
      this.app.showAlert('تعذر حفظ الصورة: ' + err.message, 'خطأ', 'danger');
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  }

  skipOrCancelPolish() {
    this.currentPolishIndex++;
    if (this.currentPolishIndex >= this.polishQueue.length) {
      this.app.closeModal('modal-image-polish');
      if (this.currentSheetPatient) {
        this.loadAndRenderPatientImages(this.currentSheetPatient.id);
      }
    } else {
      this.loadPolishQueueItem();
    }
  }

  // ================= Lightbox Viewer Methods =================
  openLightbox(index) {
    if (!this.currentPatientImages || this.currentPatientImages.length === 0) return;
    this.lightboxIndex = Math.max(0, Math.min(index, this.currentPatientImages.length - 1));
    this.lightboxZoom = 1;
    this.lightboxRotation = 0;

    const overlay = document.getElementById('modal-image-lightbox');
    if (overlay) {
      overlay.style.display = 'flex';
      overlay.classList.remove('d-none');
      overlay.classList.add('active');
      this.updateLightboxDisplay();
      if (this.app && typeof this.app.openModal === 'function') {
        this.app.openModal('modal-image-lightbox', { noSlide: true });
      }
    }
  }

  closeLightbox() {
    const overlay = document.getElementById('modal-image-lightbox');
    if (overlay) {
      overlay.style.display = 'none';
      overlay.classList.add('d-none');
      overlay.classList.remove('active');
    }
    if (this.app && typeof this.app.closeModal === 'function') {
      this.app.closeModal('modal-image-lightbox');
    }
  }

  updateLightboxDisplay() {
    if (!this.currentPatientImages || !this.currentPatientImages[this.lightboxIndex]) return;

    const img = this.currentPatientImages[this.lightboxIndex];
    const CATEGORY_MAP = {
      mri: 'رنين مغناطيسي (MRI)',
      xray: 'أشعة عادية (X-Ray)',
      ct: 'أشعة مقطعية (CT)',
      sonar: 'سونار / دوبلر',
      lab: 'تحليل دم ومختبر',
      report: 'تقرير طبي',
      other: 'مستند / أخرى'
    };

    const catInfo = CATEGORY_MAP[img.category] || CATEGORY_MAP.other;
    const catBadge = document.getElementById('lightbox-category-badge');
    if (catBadge) {
      catBadge.textContent = catInfo.label || 'مستند / أخرى';
      catBadge.className = `badge ${catInfo.cls || 'badge-cat-other'}`;
    }

    const titleEl = document.getElementById('lightbox-patient-title');
    if (titleEl) {
      titleEl.textContent = this.currentSheetPatient ? this.currentSheetPatient.name : 'ملف المريض';
    }

    const notesEl = document.getElementById('lightbox-notes-text');
    if (notesEl) {
      const dateStr = img.createdAt ? toArabicDigits(new Date(img.createdAt).toLocaleDateString('ar-EG-u-nu-latn')) : '';
      const notes = img.title ? `${img.title} • ` : '';
      notesEl.textContent = `${notes}تاريخ الإضافة: ${dateStr}`;
    }

    const counter = document.getElementById('lightbox-counter-badge');
    if (counter) {
      counter.textContent = `${toArabicDigits(this.lightboxIndex + 1)} من ${toArabicDigits(this.currentPatientImages.length)}`;
    }

    const mainImg = document.getElementById('lightbox-img');
    if (mainImg) {
      mainImg.src = img.dataUrl;
      this.applyLightboxTransform();
    }

    const downloadLink = document.getElementById('btn-lightbox-download');
    if (downloadLink) {
      downloadLink.href = img.dataUrl;
      downloadLink.download = `${img.category || 'scan'}-${this.lightboxIndex + 1}.webp`;
    }

    this.renderLightboxFilmstrip();
  }

  applyLightboxTransform() {
    const mainImg = document.getElementById('lightbox-img');
    if (mainImg) {
      mainImg.style.transform = `scale(${this.lightboxZoom}) rotate(${this.lightboxRotation}deg)`;
    }
  }

  renderLightboxFilmstrip() {
    const strip = document.getElementById('lightbox-filmstrip-bar');
    if (!strip) return;

    strip.innerHTML = this.currentPatientImages.map((img, idx) => {
      const isAct = idx === this.lightboxIndex ? 'active' : '';
      return `
        <div class="lightbox-filmstrip-item ${isAct}" data-strip-index="${idx}">
          <img src="${/^(data:image\/|blob:|https?:\/\/)/i.test(String(img.dataUrl || '')) ? escapeHTML(img.dataUrl) : ''}" alt="Thumb ${idx + 1}">
        </div>
      `;
    }).join('');

    // Click handler for filmstrip items
    strip.querySelectorAll('.lightbox-filmstrip-item').forEach(item => {
      item.addEventListener('click', () => {
        const idx = parseInt(item.getAttribute('data-strip-index'), 10);
        this.lightboxIndex = idx;
        this.lightboxZoom = 1;
        this.lightboxRotation = 0;
        this.updateLightboxDisplay();
      });
    });

    // Scroll active thumbnail into view
    const activeItem = strip.querySelector('.lightbox-filmstrip-item.active');
    if (activeItem) {
      activeItem.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }

  lightboxNext() {
    if (!this.currentPatientImages || this.currentPatientImages.length <= 1) return;
    this.lightboxIndex = (this.lightboxIndex + 1) % this.currentPatientImages.length;
    this.lightboxZoom = 1;
    this.lightboxRotation = 0;
    this.updateLightboxDisplay();
  }

  lightboxPrev() {
    if (!this.currentPatientImages || this.currentPatientImages.length <= 1) return;
    this.lightboxIndex = (this.lightboxIndex - 1 + this.currentPatientImages.length) % this.currentPatientImages.length;
    this.lightboxZoom = 1;
    this.lightboxRotation = 0;
    this.updateLightboxDisplay();
  }

  lightboxZoomIn() {
    this.lightboxZoom = Math.min(this.lightboxZoom + 0.35, 4.0);
    this.applyLightboxTransform();
  }

  lightboxZoomOut() {
    this.lightboxZoom = Math.max(this.lightboxZoom - 0.35, 0.6);
    this.applyLightboxTransform();
  }

  lightboxZoomReset() {
    this.lightboxZoom = 1;
    this.lightboxRotation = 0;
    this.applyLightboxTransform();
  }

  lightboxRotate() {
    this.lightboxRotation = (this.lightboxRotation + 90) % 360;
    this.applyLightboxTransform();
  }

  setupLightboxTouch() {
    const stage = document.getElementById('lightbox-stage');
    if (!stage || stage._hasTouch) return;
    stage._hasTouch = true;

    let startX = 0;
    let startY = 0;
    let startTime = 0;

    stage.addEventListener('touchstart', (e) => {
      if (e.touches.length === 1) {
        startX = e.touches[0].screenX;
        startY = e.touches[0].screenY;
        startTime = Date.now();
      }
    }, { passive: true });

    stage.addEventListener('touchend', (e) => {
      if (e.changedTouches.length === 1) {
        const endX = e.changedTouches[0].screenX;
        const endY = e.changedTouches[0].screenY;
        const diffX = endX - startX;
        const diffY = endY - startY;
        const elapsed = Date.now() - startTime;

        // Check if horizontal swipe and not slow drag
        if (Math.abs(diffX) > 40 && Math.abs(diffY) < 70 && elapsed < 800) {
          if (diffX < 0) {
            // Swiped left
            this.lightboxNext();
          } else {
            // Swiped right
            this.lightboxPrev();
          }
        }
      }
    }, { passive: true });

    // Desktop mouse wheel zoom
    stage.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.deltaY < 0) {
        this.lightboxZoomIn();
      } else {
        this.lightboxZoomOut();
      }
    }, { passive: false });
  }


}
