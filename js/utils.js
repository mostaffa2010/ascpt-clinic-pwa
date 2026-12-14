// ========================================================
// ASCPT - Common Security & Formatting Utilities
// ========================================================

import { CLINIC_CONFIG } from './clinic-config.js';

/**
 * Escapes unsafe characters in a string before inserting into innerHTML
 * to prevent Cross-Site Scripting (XSS) injection.
 * @param {*} str - input string or value
 * @returns {string} escaped safe string
 */
export function escapeHTML(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Returns a date as a local YYYY-MM-DD string using the device's
 * local timezone (e.g. Africa/Cairo, UTC+2), NOT UTC.
 * @param {Date} [date=new Date()] - defaults to right now
 * @returns {string} local date in YYYY-MM-DD format
 */
export function getLocalDateStr(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Normalizes Arabic text by removing tashkeel, tatweel, and unifying alef, yaa, and taa marbuta.
 * @param {string} text
 * @returns {string} normalized string
 */
const EASTERN_ARABIC_REGEX = /[٠-٩]/g;
const PERSIAN_DIGITS_REGEX = /[۰-۹]/g;

/**
 * Legacy formatting shim kept for its 300+ call sites: it now returns the value as a plain
 * string with Western/Latin digits (0-9). The clinic displays Latin numerals everywhere, so
 * this is an identity conversion; use toEnglishDigits() to normalize Arabic input for parsing.
 * @param {string|number|null|undefined} val
 * @returns {string}
 */
export function toArabicDigits(val) {
  if (val === null || val === undefined) return '';
  return String(val);
}

/** Treated body parts of the case, from its clinical sheet (same priority the sheet uses). */
export function getInsuranceLetterBodyParts(patient) {
  const p = patient || {};
  const sheet = p.clinicalSheet || {};
  let parts = [];
  if (Array.isArray(sheet.bodyParts) && sheet.bodyParts.length > 0) parts = sheet.bodyParts;
  else if (Array.isArray(p.bodyParts) && p.bodyParts.length > 0) parts = p.bodyParts;
  else if (sheet.affectedArea) parts = String(sheet.affectedArea).split(/[,،]/);
  else if (p.affectedArea) parts = String(p.affectedArea).split(/[,،]/);
  return parts.map((s) => String(s).trim()).filter(Boolean);
}

/** Default sentence: gender-aware verb, an editable fixed session count, the case's body parts. */
export function buildInsuranceLetterSessionsText(patient, sessionCount = 12) {
  const gender = patient && patient.gender;
  const verb = gender === 'female' ? 'وتحتاج' : (gender === 'male' ? 'ويحتاج' : 'ويحتاج/وتحتاج');
  const parts = getInsuranceLetterBodyParts(patient);
  let organs = '';
  if (parts.length === 1) organs = parts[0];
  else if (parts.length === 2) organs = `${parts[0]} و${parts[1]}`;
  else if (parts.length > 2) organs = `${parts.slice(0, -1).join('، ')} و${parts[parts.length - 1]}`;
  return `${verb} إلى ${sessionCount} جلسة علاج طبيعي${organs ? ` على ${organs}` : ''}`;
}

/**
 * Picks the sentence to show when the letter form opens: the sentence the user customised
 * on this patient's latest saved letter, otherwise the default. Letters saved before this
 * feature carry no flag and are ignored so they never override the default.
 * @param {string} defaultText
 * @param {Array<object>} letters Saved letters of ONE patient.
 * @returns {string}
 */
export function resolveInsuranceLetterSessionsText(defaultText, letters) {
  const flagged = (Array.isArray(letters) ? letters : [])
    .filter((l) => l && typeof l.sessionsTextCustomized === 'boolean')
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const latest = flagged[0];
  if (latest && latest.sessionsTextCustomized && String(latest.sessionsText || '').trim()) {
    return String(latest.sessionsText);
  }
  return defaultText;
}

/**
 * Converts Eastern Arabic (٠-٩) and Persian (۰-۹) digits to standard ASCII digits (0-9).
 * Crucial for input sanitization before calculations or database queries.
 * @param {string|number|null|undefined} val
 * @returns {string}
 */
export function toEnglishDigits(val) {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(EASTERN_ARABIC_REGEX, d => String(d.charCodeAt(0) - 0x0660))
    .replace(PERSIAN_DIGITS_REGEX, d => String(d.charCodeAt(0) - 0x06F0));
}

/**
 * Formats a number with standard thousand grouping and optional decimal places,
 * rendered in Western/Latin numerals (0-9).
 * @param {number|string} val
 * @param {Object} [options]
 * @param {number} [options.minimumFractionDigits=0]
 * @param {number} [options.maximumFractionDigits=2]
 * @param {boolean} [options.useGrouping=true]
 * @returns {string}
 */
export function formatArabicNumber(val, options = {}) {
  const num = typeof val === 'number' ? val : parseFloat(toEnglishDigits(val));
  if (isNaN(num)) return '';
  const formatted = num.toLocaleString('en-US', {
    minimumFractionDigits: options.minimumFractionDigits ?? 0,
    maximumFractionDigits: options.maximumFractionDigits ?? 2,
    useGrouping: options.useGrouping ?? true
  });
  return formatted;
}

/**
 * Formats a currency amount in Egyptian Pounds with Western/Latin numerals (e.g. "1,500 ج.م").
 * @param {number|string} amount
 * @param {boolean} [showCurrency=true]
 * @returns {string}
 */
export function formatCurrencyArabic(amount, showCurrency = true) {
  const num = typeof amount === 'number' ? amount : parseFloat(toEnglishDigits(amount));
  const curr = CLINIC_CONFIG?.settings?.defaultCurrency || 'ج.م';
  if (isNaN(num)) return showCurrency ? `0 ${curr}` : '0';
  const formatted = num.toLocaleString('en-US');
  return showCurrency ? `${formatted} ${curr}` : formatted;
}

/**
 * Normalizes Arabic text by removing tashkeel, tatweel, and unifying alef, yaa, and taa marbuta.
 * Also standardizes any Eastern Arabic digits to English digits for consistent search matching.
 * @param {string} text
 * @returns {string} normalized string
 */
export function normalizeArabic(text) {
  if (!text) return '';
  return toEnglishDigits(text).trim().toLowerCase()
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[ً-ٰٟ]/g, '')
    .replace(/[ـ]/g, '');
}

/**
 * High-performance 60FPS 3D Stack Deck with horizontal swipe gestures:
 * - Left-peeking stack: under cards peek out from the left (RTL aesthetic).
 * - Drag/Swipe right: active card slides away to the right and reveals next card.
 * - Drag/Swipe left: previous card slides back in from the right to the front.
 * - Real-time touch drag tracking with requestAnimationFrame.
 * - Zero layout thrashing (avoids reflowing height during transitions).
 * - GPU layer culling (off-stack cards have visibility: hidden).
 * - touch-action: pan-y (vertical page scroll is completely smooth and unhindered).
 * 
 * @param {string|Object} config - String prefix (e.g. 'daily-doc-stack') or config object
 * @returns {Object|null} controller
 */
export function initStackDeck(config) {
  const prefix = typeof config === 'string' ? config : (config.prefix || 'doc-stack');
  const containerId = typeof config === 'object' && config.containerId ? config.containerId : `${prefix}-container`;
  const container = document.getElementById(containerId);
  if (!container) return null;

  const cards = Array.from(container.querySelectorAll('.doc-stack-card'));
  if (!cards.length) return null;

  // Large screens & laptops (>= 768px): do not run swipe stack deck, display as responsive grid
  if (typeof window !== 'undefined' && window.innerWidth >= 768) {
    cards.forEach(card => {
      card.style.transform = '';
      card.style.opacity = '';
      card.style.visibility = '';
      card.style.zIndex = '';
      card.style.pointerEvents = '';
      card.style.transition = '';
    });
    container.style.minHeight = '';
    return null;
  }

  const initialIndex = typeof config === 'object' && typeof config.initialIndex === 'number'
    ? Math.max(0, Math.min(config.initialIndex, cards.length - 1))
    : 0;
  let currentIndex = initialIndex;
  let isListMode = false;
  let isDragging = false;
  let isSwipeActive = false;
  let directionLocked = false;
  let startX = 0;
  let startY = 0;
  let deltaX = 0;
  let deltaY = 0;
  let startTime = 0;
  let rafId = null;

  // Resolve associated UI elements
  const dotsContainer = document.getElementById(typeof config === 'object' && config.dotsId ? config.dotsId : `${prefix}-dots`);
  const counterEl = document.getElementById(typeof config === 'object' && config.counterId ? config.counterId : `${prefix}-counter`);
  const nextBtn = document.getElementById(typeof config === 'object' && config.nextBtnId ? config.nextBtnId : `btn-${prefix}-next`);
  const prevBtn = document.getElementById(typeof config === 'object' && config.prevBtnId ? config.prevBtnId : `btn-${prefix}-prev`);
  const toggleBtn = document.getElementById(typeof config === 'object' && config.toggleBtnId ? config.toggleBtnId : `btn-toggle-${prefix}`) ||
                    document.getElementById(`btn-toggle-${prefix}-layout`);
  const toggleIcon = document.getElementById(typeof config === 'object' && config.toggleIconId ? config.toggleIconId : `icon-${prefix}-toggle`) ||
                     document.getElementById('icon-stack-toggle');

  // Measure initial maximum height once to avoid layout thrashing
  const updateContainerMinHeight = () => {
    if (isListMode) {
      container.style.minHeight = 'auto';
      container.style.height = 'auto';
      return;
    }
    let maxHeight = 180;
    cards.forEach((c) => {
      const h = c.scrollHeight || c.offsetHeight || 180;
      if (h > maxHeight) maxHeight = h;
    });
    container.style.minHeight = `${maxHeight}px`;
    container.style.height = `${maxHeight}px`;
  };
  requestAnimationFrame(updateContainerMinHeight);

  const springTransition = 'transform 0.28s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.24s ease';

  // Apply resting transforms to all cards
  const updatePositions = (newIndex = 0, animate = true) => {
    if (isListMode) return;
    currentIndex = Math.max(0, Math.min(newIndex, cards.length - 1));

    updateContainerMinHeight();

    for (let idx = 0; idx < cards.length; idx++) {
      const card = cards[idx];
      const diff = idx - currentIndex;

      card.style.transition = animate ? springTransition : 'none';
      card.style.transformOrigin = 'center center';

      if (diff === 0) {
        // Active front card: perfectly positioned, top z-index, interactive
        card.style.transform = 'translate3d(0, 0, 0) scale(1)';
        card.style.zIndex = '12';
        card.style.opacity = '1';
        card.style.visibility = 'visible';
        card.style.pointerEvents = 'auto';
        card.classList.add('is-active-card');
        card.classList.remove('is-peeking-card', 'is-passed-card', 'is-hidden-card');
      } else if (diff === 1) {
        // Next card peeking prominently from underneath on the left (RTL peek)
        card.style.transform = 'translate3d(-28px, 0, 0) scale(0.96)';
        card.style.zIndex = '8';
        card.style.opacity = '0.94';
        card.style.visibility = 'visible';
        card.style.pointerEvents = 'auto';
        card.classList.add('is-peeking-card');
        card.classList.remove('is-active-card', 'is-passed-card', 'is-hidden-card');
      } else if (diff === 2) {
        // Second next card (subtle peek further left)
        card.style.transform = 'translate3d(-36px, 0, 0) scale(0.92)';
        card.style.zIndex = '4';
        card.style.opacity = '0.55';
        card.style.visibility = 'visible';
        card.style.pointerEvents = 'auto';
        card.classList.add('is-peeking-card');
        card.classList.remove('is-active-card', 'is-passed-card', 'is-hidden-card');
      } else if (diff > 2) {
        // Inactive future cards: hidden
        card.style.transform = 'translate3d(-40px, 0, 0) scale(0.88)';
        card.style.zIndex = '2';
        card.style.opacity = '0';
        card.style.visibility = 'hidden';
        card.style.pointerEvents = 'none';
        card.classList.add('is-hidden-card');
        card.classList.remove('is-active-card', 'is-peeking-card');
      } else {
        // Passed cards: smoothly swiped away to the right
        card.style.transform = 'translate3d(120%, 0, 0) scale(0.96)';
        card.style.zIndex = '3';
        card.style.opacity = '0';
        card.style.visibility = 'hidden';
        card.style.pointerEvents = 'none';
        card.classList.add('is-passed-card');
        card.classList.remove('is-active-card', 'is-peeking-card', 'is-hidden-card');
      }
    }

    // Update dots
    if (dotsContainer) {
      const dots = dotsContainer.querySelectorAll('.doc-dot');
      dots.forEach((d, i) => {
        if (i === currentIndex) d.classList.add('active');
        else d.classList.remove('active');
      });
    }

    // Update counter
    if (counterEl) {
      counterEl.textContent = `${toArabicDigits(currentIndex + 1)} من ${toArabicDigits(cards.length)}`;

    }
  };

  // Initial layout
  updatePositions(initialIndex, false);

  // Click peeking card to bring to front
  cards.forEach((card, idx) => {
    card.addEventListener('click', (e) => {
      if (isListMode) return;
      if (e.target.closest('button, a, input, select, textarea, .btn')) return;
      if (idx !== currentIndex) {
        e.stopPropagation();
        updatePositions(idx, true);
      }
    });
  });

  // Next / Prev button navigation
  nextBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    if (currentIndex < cards.length - 1) {
      updatePositions(currentIndex + 1, true);
    }
  });

  prevBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    if (currentIndex > 0) {
      updatePositions(currentIndex - 1, true);
    }
  });

  // Dots click navigation
  dotsContainer?.addEventListener('click', (e) => {
    const dot = e.target.closest('.doc-dot');
    if (!dot) return;
    const idx = parseInt(dot.getAttribute('data-dot-index'), 10);
    if (!isNaN(idx)) updatePositions(idx, true);
  });

  // -------------------------------------------------------------
  // Real-Time 60FPS Touch & Mouse Gesture Engine
  // -------------------------------------------------------------
  let activeCard = null;
  let prevCard = null;
  let nextCard = null;

  const handleStart = (clientX, clientY) => {
    if (isListMode) return;
    startX = clientX;
    startY = clientY;
    deltaX = 0;
    deltaY = 0;
    startTime = Date.now();
    isDragging = true;
    directionLocked = false;
    isSwipeActive = false;

    activeCard = cards[currentIndex] || null;
    prevCard = currentIndex > 0 ? cards[currentIndex - 1] : null;
    nextCard = currentIndex < cards.length - 1 ? cards[currentIndex + 1] : null;
  };

  const handleMove = (clientX, clientY) => {
    if (!isDragging || isListMode) return;
    deltaX = clientX - startX;
    deltaY = clientY - startY;

    if (!directionLocked) {
      // If predominantly vertical movement, user is scrolling page -> leave alone
      if (Math.abs(deltaY) > 8 && Math.abs(deltaY) >= Math.abs(deltaX)) {
        directionLocked = true;
        isSwipeActive = false;
        return;
      }
      // If predominantly horizontal, user is swiping cards -> engage
      if (Math.abs(deltaX) > 8 && Math.abs(deltaX) > Math.abs(deltaY)) {
        directionLocked = true;
        isSwipeActive = true;

        if (activeCard) activeCard.style.transition = 'none';
        if (prevCard) {
          prevCard.style.transition = 'none';
          prevCard.style.visibility = 'visible';
        }
        if (nextCard) nextCard.style.transition = 'none';
      }
    }

    if (!isSwipeActive || !activeCard) return;

    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      const containerWidth = container.offsetWidth || 320;

      if (deltaX > 0) {
        // Dragging to the RIGHT -> moving towards NEXT card
        if (currentIndex >= cards.length - 1) {
          const dampX = deltaX * 0.25;
          activeCard.style.transform = `translate3d(${dampX}px, 0, 0) scale(1) rotate(${dampX * 0.02}deg)`;
        } else {
          const rot = Math.min(8, Math.max(-8, deltaX * 0.03));
          activeCard.style.transform = `translate3d(${deltaX}px, 0, 0) scale(1) rotate(${rot}deg)`;
          activeCard.style.opacity = `${Math.max(0.35, 1 - (deltaX / (containerWidth * 1.2)))}`;

          if (nextCard) {
            const progress = Math.min(1, Math.max(0, deltaX / (containerWidth * 0.65)));
            const nextX = -28 * (1 - progress);
            const nextScale = 0.96 + 0.04 * progress;
            const nextOpacity = 0.94 + 0.06 * progress;
            nextCard.style.transform = `translate3d(${nextX}px, 0, 0) scale(${nextScale})`;
            nextCard.style.opacity = `${nextOpacity}`;
          }
        }
      } else {
        // Dragging to the LEFT -> bringing back PREVIOUS card from right
        if (currentIndex === 0) {
          const dampX = deltaX * 0.25;
          activeCard.style.transform = `translate3d(${dampX}px, 0, 0) scale(1) rotate(${dampX * 0.02}deg)`;
        } else if (prevCard) {
          prevCard.style.zIndex = '15';
          prevCard.style.opacity = '1';
          const entryX = Math.max(0, containerWidth + deltaX);
          const rot = Math.min(8, entryX * 0.02);
          prevCard.style.transform = `translate3d(${entryX}px, 0, 0) scale(1) rotate(${rot}deg)`;

          const progress = Math.min(1, Math.abs(deltaX) / (containerWidth * 0.65));
          activeCard.style.transform = `translate3d(${deltaX * 0.15}px, 0, 0) scale(${1 - 0.04 * progress})`;
        }
      }
    });
  };

  const handleEnd = () => {
    if (!isDragging || isListMode) return;
    isDragging = false;

    if (rafId) cancelAnimationFrame(rafId);

    if (!isSwipeActive) return;
    isSwipeActive = false;

    const deltaTime = Math.max(1, Date.now() - startTime);
    const velocityX = deltaX / deltaTime;

    const threshold = 50;
    const flickThreshold = 0.35;

    const isFlickRight = deltaX > 20 && velocityX > flickThreshold;
    const isFlickLeft = deltaX < -20 && velocityX < -flickThreshold;
    const isSwipeRight = deltaX > threshold || isFlickRight;
    const isSwipeLeft = deltaX < -threshold || isFlickLeft;

    if (isSwipeRight && currentIndex < cards.length - 1) {
      if (activeCard) {
        activeCard.style.transition = springTransition;
        activeCard.style.transform = 'translate3d(120%, 0, 0) scale(0.96) rotate(6deg)';
        activeCard.style.opacity = '0';
        activeCard.style.pointerEvents = 'none';
      }
      updatePositions(currentIndex + 1, true);
    } else if (isSwipeLeft && currentIndex > 0) {
      if (prevCard) {
        prevCard.style.transition = springTransition;
        prevCard.style.transform = 'translate3d(0, 0, 0) scale(1) rotate(0deg)';
        prevCard.style.opacity = '1';
      }
      updatePositions(currentIndex - 1, true);
    } else {
      updatePositions(currentIndex, true);
    }
  };

  // Touch event listeners (passive for maximum scroll performance)
  container.addEventListener('touchstart', (e) => {
    if (e.touches.length === 1) handleStart(e.touches[0].clientX, e.touches[0].clientY);
  }, { passive: true });

  container.addEventListener('touchmove', (e) => {
    if (e.touches.length === 1) handleMove(e.touches[0].clientX, e.touches[0].clientY);
  }, { passive: true });

  container.addEventListener('touchend', handleEnd, { passive: true });
  container.addEventListener('touchcancel', handleEnd, { passive: true });

  // Mouse drag support for desktop testing
  let isMouseDown = false;
  container.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || isListMode) return;
    isMouseDown = true;
    handleStart(e.clientX, e.clientY);
  });

  const onMouseMove = (e) => {
    if (!isMouseDown) return;
    handleMove(e.clientX, e.clientY);
  };

  const onMouseUp = () => {
    if (!isMouseDown) return;
    isMouseDown = false;
    handleEnd();
  };

  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mouseup', onMouseUp);

  const navBar = document.getElementById(typeof config === 'object' && config.navBarId ? config.navBarId : `${prefix}-nav-bar`);

  // Toggle Stack vs List Mode
  toggleBtn?.addEventListener('click', () => {
    isListMode = !isListMode;
    if (isListMode) {
      container.classList.add('is-list-layout');
      if (toggleIcon) toggleIcon.className = 'fa-solid fa-layer-group';
      if (toggleBtn) toggleBtn.setAttribute('title', 'تبديل إلى نمط الكروت التراكمية');
      if (counterEl) counterEl.style.display = 'none';
      if (navBar) navBar.style.display = 'none';
      cards.forEach((card) => {
        card.style.transform = '';
        card.style.opacity = '1';
        card.style.visibility = 'visible';
        card.style.zIndex = '';
        card.style.pointerEvents = 'auto';
        card.style.transition = '';
        card.style.height = 'auto';
      });
      container.style.minHeight = 'auto';
      container.style.height = 'auto';
    } else {
      container.classList.remove('is-list-layout');
      if (toggleIcon) toggleIcon.className = 'fa-solid fa-list';
      if (toggleBtn) toggleBtn.setAttribute('title', 'تبديل إلى نمط القائمة المنسدلة');
      if (counterEl) counterEl.style.display = '';
      if (navBar) navBar.style.display = '';
      cards.forEach((card) => {
        card.style.height = '';
      });
      updateContainerMinHeight();
      updatePositions(currentIndex, true);
    }
  });

  const onResize = () => {
    if (typeof window !== 'undefined' && window.innerWidth >= 768) {
      cards.forEach(c => {
        c.style.transform = '';
        c.style.opacity = '';
        c.style.visibility = '';
        c.style.zIndex = '';
        c.style.pointerEvents = '';
        c.style.transition = '';
      });
      container.style.minHeight = '';
    } else {
      updatePositions(currentIndex, false);
    }
  };
  window.addEventListener('resize', onResize, { passive: true });

  return {
    updatePositions,
    next: () => updatePositions(currentIndex + 1, true),
    prev: () => updatePositions(currentIndex - 1, true),
    refreshHeight: updateContainerMinHeight
  };
}

/**
 * Triggers subtle native haptic vibration feedback on supported mobile devices.
 * @param {'light'|'medium'|'success'|'warning'} type
 */
export function triggerHaptic(type = 'light') {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      if (type === 'light') navigator.vibrate(12);
      else if (type === 'medium') navigator.vibrate(22);
      else if (type === 'success') navigator.vibrate([15, 30, 20]);
      else if (type === 'warning') navigator.vibrate([30, 40, 30]);
    } catch (_) {}
  }
}

/**
 * Dynamically computes a consistent, high-contrast, elegant theme color for any doctor
 * based on their name or UID, automatically supporting any future doctors without code changes.
 * @param {string} identifier - Doctor UID or Name
 * @returns {{color: string, bg: string, border: string}}
 */
export function getDoctorColor(identifier) {
  const isDark = typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark';
  const LIGHT_PALETTE = [
    { color: '#0284c7', bg: 'rgba(2, 132, 199, 0.12)', border: 'rgba(2, 132, 199, 0.3)' },
    { color: '#0d9488', bg: 'rgba(13, 148, 136, 0.12)', border: 'rgba(13, 148, 136, 0.3)' },
    { color: '#4f46e5', bg: 'rgba(79, 70, 229, 0.12)', border: 'rgba(79, 70, 229, 0.3)' },
    { color: '#7c3aed', bg: 'rgba(124, 58, 237, 0.12)', border: 'rgba(124, 58, 237, 0.3)' },
    { color: '#d97706', bg: 'rgba(217, 119, 6, 0.12)', border: 'rgba(217, 119, 6, 0.3)' },
    { color: '#e11d48', bg: 'rgba(225, 29, 72, 0.12)', border: 'rgba(225, 29, 72, 0.3)' },
    { color: '#0891b2', bg: 'rgba(8, 145, 178, 0.12)', border: 'rgba(8, 145, 178, 0.3)' },
    { color: '#16a34a', bg: 'rgba(22, 163, 74, 0.12)', border: 'rgba(22, 163, 74, 0.3)' }
  ];
  const DARK_PALETTE = [
    { color: '#38bdf8', bg: 'rgba(56, 189, 248, 0.16)', border: 'rgba(56, 189, 248, 0.35)' },
    { color: '#2dd4bf', bg: 'rgba(45, 212, 191, 0.16)', border: 'rgba(45, 212, 191, 0.35)' },
    { color: '#818cf8', bg: 'rgba(129, 140, 248, 0.16)', border: 'rgba(129, 140, 248, 0.35)' },
    { color: '#c084fc', bg: 'rgba(192, 132, 252, 0.16)', border: 'rgba(192, 132, 252, 0.35)' },
    { color: '#fbbf24', bg: 'rgba(251, 191, 36, 0.16)', border: 'rgba(251, 191, 36, 0.35)' },
    { color: '#fb7185', bg: 'rgba(251, 113, 133, 0.16)', border: 'rgba(251, 113, 133, 0.35)' },
    { color: '#22d3ee', bg: 'rgba(34, 211, 238, 0.16)', border: 'rgba(34, 211, 238, 0.35)' },
    { color: '#4ade80', bg: 'rgba(74, 222, 128, 0.16)', border: 'rgba(74, 222, 128, 0.35)' }
  ];
  const PALETTE = isDark ? DARK_PALETTE : LIGHT_PALETTE;

  if (!identifier) return PALETTE[0];
  let hash = 0;
  const str = String(identifier).trim();
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash) + str.charCodeAt(i);
    hash |= 0;
  }
  const index = Math.abs(hash) % PALETTE.length;
  return PALETTE[index];
}

/**
 * Returns human-readable label for a doctor shift identifier.
 * @param {string} shiftKey - 'sat_mon_wed' | 'sun_tue_thu' | 'all'
 * @returns {string} Human-readable shift description
 */
export function getShiftLabel(shiftKey) {
  switch (shiftKey) {
    case 'sat_mon_wed':
      return 'السبت / الاثنين / الأربعاء';
    case 'sun_tue_thu':
      return 'الأحد / الثلاثاء / الخميس';
    case 'all':
      return 'طوال أيام الأسبوع';
    default:
      return 'السبت / الاثنين / الأربعاء';
  }
}

/**
 * Determines the clinical shift key for a given YYYY-MM-DD date string based on day of week.
 * Saturday (6), Monday (1), Wednesday (3) -> 'sat_mon_wed'
 * Sunday (0), Tuesday (2), Thursday (4) -> 'sun_tue_thu'
 * Friday (5) -> 'friday'
 * @param {string} dateStr - 'YYYY-MM-DD'
 * @returns {string|null}
 */
export function getDayShiftKey(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const parts = dateStr.split('-').map(Number);
  if (parts.length < 3) return null;
  const [year, month, day] = parts;
  const d = new Date(year, month - 1, day);
  const dayOfWeek = d.getDay(); // 0: Sun, 1: Mon, 2: Tue, 3: Wed, 4: Thu, 5: Fri, 6: Sat
  if (dayOfWeek === 6 || dayOfWeek === 1 || dayOfWeek === 3) {
    return 'sat_mon_wed';
  } else if (dayOfWeek === 0 || dayOfWeek === 2 || dayOfWeek === 4) {
    return 'sun_tue_thu';
  } else {
    return 'friday';
  }
}

/**
 * Checks whether a doctor is officially scheduled on duty for a given date.
 * @param {string} doctorShift - Doctor's assigned shift
 * @param {string} dateStr - Target date 'YYYY-MM-DD'
 * @returns {boolean}
 */
export function isDoctorOnDuty(doctorShift, dateStr, overrides = [], doctorUid = null) {
  if (doctorUid && Array.isArray(overrides)) {
    const hasOverride = overrides.some(o => o.doctorUid === doctorUid && o.date === dateStr);
    if (hasOverride) return true;
  }
  if (!doctorShift || doctorShift === 'all') return true;
  const dayShift = getDayShiftKey(dateStr);
  if (!dayShift || dayShift === 'friday') return true;
  return doctorShift === dayShift;
}

/**
 * Extracts the latest physical therapy session from a list of patient sessions,
 * ignoring examinations.
 * @param {Array} sessions - List of session records for the patient
 * @returns {Object|null} The latest physical therapy session object or null
 */
export function getLatestTherapySession(sessions) {
  if (!Array.isArray(sessions) || sessions.length === 0) return null;
  const therapySessions = sessions.filter(s => s.entryType === 'session' || !s.entryType);
  return therapySessions.length > 0 ? therapySessions[0] : null;
}

/**
 * Sequences a patient's physical therapy sessions chronologically (ascending by date)
 * and assigns each session its relative number in the approval cycle (Option A).
 * @param {Array} sessions - Array of patient session objects
 * @param {number} approvedTotal - Approved sessions per cycle (defaults to 12)
 * @returns {Map<string, {sessionNumber: number, cycleNumber: number, overallNumber: number, displayLabel: string}>}
 */
export function sequencePatientSessionsChronologically(sessions = [], approvedTotal = 12, cycleOptions = null) {
  const therapySessions = (sessions || []).filter(s =>
    (s.entryType === 'session' || !s.entryType) && s.status !== 'cancelled'
  );

  therapySessions.sort((a, b) => {
    const dateA = toISODate(a.date) || (a.date || '');
    const dateB = toISODate(b.date) || (b.date || '');
    const dComp = dateA.localeCompare(dateB);
    if (dComp !== 0) return dComp;
    const tA = a.createdAt || a.recordedAt || '';
    const tB = b.createdAt || b.recordedAt || '';
    if (tA && tB) return tA.localeCompare(tB);
    return (a.id || '').localeCompare(b.id || '');
  });

  const total = parseInt(approvedTotal, 10) > 0 ? parseInt(approvedTotal, 10) : 12;
  const map = new Map();

  let cycles = [];
  if (cycleOptions && Array.isArray(cycleOptions.approvalCycles) && cycleOptions.approvalCycles.length > 0) {
    cycles = [...cycleOptions.approvalCycles]
      .filter(c => c && c.startDate)
      .sort((a, b) => (toISODate(a.startDate) || '').localeCompare(toISODate(b.startDate) || ''));
  } else if (cycleOptions && cycleOptions.currentApprovalStartDate) {
    cycles = [
      { cycleNumber: 1, startDate: '1970-01-01', approvedSessions: total, _isSynthetic: true },
      { cycleNumber: 2, startDate: toISODate(cycleOptions.currentApprovalStartDate) || cycleOptions.currentApprovalStartDate, approvedSessions: total, _isSynthetic: true }
    ];
  }

  if (cycles.length > 0) {
    // Map each session to its corresponding cycle bucket based on date >= cycle.startDate
    const cycleBuckets = cycles.map(() => []);

    therapySessions.forEach(s => {
      const sDate = toISODate(s.date) || (s.date || '');
      let matchedCycleIdx = 0;
      for (let i = cycles.length - 1; i >= 0; i--) {
        const cStart = toISODate(cycles[i].startDate) || (cycles[i].startDate || '');
        if (!cStart || sDate.localeCompare(cStart) >= 0) {
          matchedCycleIdx = i;
          break;
        }
      }
      cycleBuckets[matchedCycleIdx].push(s);
    });

    // If earlier cycle buckets are empty (e.g. earlier sessions were deleted or approval was renewed with zero pre-sessions),
    // normalize cycle numbers so the first populated cycle starts at Cycle 1 rather than shifting forward artificially.
    if (cycleBuckets.length >= 2 && cycleBuckets[0].length === 0) {
      const firstPopulatedIdx = cycleBuckets.findIndex(b => b.length > 0);
      if (firstPopulatedIdx > 0) {
        const shift = firstPopulatedIdx;
        cycles.forEach((c, idx) => {
          c.cycleNumber = Math.max(1, (idx - shift) + 1);
        });
      }
    }

    let globalOverall = 0;
    cycles.forEach((c, cIdx) => {
      const cSessions = cycleBuckets[cIdx] || [];
      const cTotal = parseInt(c.approvedSessions, 10) || total;
      const baseCycleNum = c.cycleNumber || (cIdx + 1);

      cSessions.forEach((s, idxInCycle) => {
        globalOverall++;
        const numInCycle = (idxInCycle % cTotal) + 1;
        const subCycleRollover = Math.floor(idxInCycle / cTotal);
        const effectiveCycleNum = baseCycleNum + subCycleRollover;
        const isHome = s.isHomeVisit || s.visitType === 'home';
        const label = isHome ? 'زيارة' : 'جلسة';
        const cycleSuffix = effectiveCycleNum > 1 ? ` (دورة ${effectiveCycleNum})` : '';

        map.set(s.id, {
          sessionNumber: numInCycle,
          cycleNumber: effectiveCycleNum,
          overallNumber: globalOverall,
          displayLabel: `${label} ${numInCycle} من ${cTotal}${cycleSuffix}`,
          shortLabel: `${label} ${numInCycle}${cycleSuffix}`
        });
      });
    });
  } else {
    // Default fallback: pure chronological modulo rollover (100% backwards compatible)
    therapySessions.forEach((s, idx) => {
      const numInCycle = (idx % total) + 1;
      const cycleNum = Math.floor(idx / total) + 1;
      const isHome = s.isHomeVisit || s.visitType === 'home';
      const label = isHome ? 'زيارة' : 'جلسة';
      const cycleSuffix = cycleNum > 1 ? ` (دورة ${toArabicDigits(cycleNum)})` : '';

      map.set(s.id, {
        sessionNumber: numInCycle,
        cycleNumber: cycleNum,
        overallNumber: idx + 1,
        displayLabel: `${label} ${toArabicDigits(numInCycle)} من ${toArabicDigits(total)}${cycleSuffix}`,
        shortLabel: `${label} ${toArabicDigits(numInCycle)}${cycleSuffix}`
      });
    });
  }

  return map;
}

/**
 * Strips all common variations of the doctor title prefix (د., د/, دكتور, دكتورة, د)
 * repeatedly to yield the pure physician name without title prefixes.
 * @param {string} name
 * @returns {string}
 */
export function cleanDoctorName(name) {
  if (name && typeof name === "object" && name.name) name = name.name;
  if (!name || typeof name !== "string") return "";
  let s = name.trim();
  if (s === "-" || s === "غير محدد") return s;
  const prefixRegex = /^((أستاذة|أستاذه|استاذة|استاذه)\s+(دكتورة|دكتوره|دكتور)[\.\/]?|أستاذ\s+دكتور[\.\/]?|استاذ\s+دكتور[\.\/]?|أ\.?\s*د[\.\/]?|ا\.?\s*د[\.\/]?|الدكتورة[\.\/]?|الدكتوره[\.\/]?|الدكتور[\.\/]?|دكتورة[\.\/]?|دكتوره[\.\/]?|دكتور[\.\/]?|الطبيبة[\.\/]?|الطبيبه[\.\/]?|الطبيب[\.\/]?|طبيبة[\.\/]?|طبيبه[\.\/]?|طبيب[\.\/]?|د\s*[\.\/]|د\s+)\s*/i;
  while (prefixRegex.test(s)) {
    if (/^(طبيب المركز|طبيب|طبيبة|طبيبه|الطبيب المعالج|الطبيب)$/.test(s)) {
      break;
    }
    s = s.replace(prefixRegex, "").trim();
  }
  if (s !== "-") {
    s = s.replace(/^[\.\/\-:]\s*/, "").trim();
  }
  return s;
}

/**
 * Safely compares two doctors or matches a session to a target doctor,
 * supporting doctorUid, title prefixes, Arabic letter normalization (ة/ه, أ/إ/آ/ا, ى/ي),
 * and personal first-name token matching while strictly preventing cross-doctor
 * collisions (e.g. Dr. Ahmed never matches Dr. Hosny Ahmed El-Gewely).
 * 
 * @param {Object|string} doctorOrSession - Session object, patient object, doctor object or name string
 * @param {string|null} [targetUid=null] - Target doctor UID
 * @param {string|null} [targetName=null] - Target doctor name
 * @returns {boolean}
 */
export function isDoctorMatch(doctorOrSession, targetUid = null, targetName = null) {
  if (!doctorOrSession) return false;
  let sDocUid = '';
  let sDocName = '';

  let sExamUid = '';
  if (typeof doctorOrSession === 'object') {
    sDocUid = doctorOrSession.doctorUid || doctorOrSession.uid || '';
    sDocName = doctorOrSession.doctor || doctorOrSession.name || doctorOrSession.examiningDoctor || doctorOrSession.lastTreatingDoctor || '';
    sExamUid = doctorOrSession.examiningDoctorUid || '';
  } else if (typeof doctorOrSession === 'string') {
    sDocName = doctorOrSession;
  }

  // 1. UID is authoritative whenever both sides have one.
  // A populated but different UID must never fall back to a name match.
  // This prevents two doctors with similar names from sharing sessions.
  const sourceUid = String(sDocUid || '').trim();
  const sourceExamUid = String(sExamUid || '').trim();
  const requestedUid = String(targetUid || '').trim();

  if (requestedUid) {
    if (sourceUid && sourceUid === requestedUid) return true;
    if (sourceExamUid && sourceExamUid === requestedUid) return true;
    if (sourceUid && sourceUid !== requestedUid && (!sourceExamUid || sourceExamUid !== requestedUid)) {
      return false;
    }
  }

  // Legacy compatibility:
  // If either side has no UID, keep the existing name-based fallback so
  // historical sessions without doctorUid remain visible.
  if (!sDocName || !targetName) return false;
  if (sDocName.trim() === targetName.trim()) return true;

  // 2. Clean prefixes and normalize Arabic characters
  const normA = normalizeArabic(cleanDoctorName(sDocName));
  const normB = normalizeArabic(cleanDoctorName(targetName));

  if (!normA || !normB) return false;
  if (normA === normB) return true;

  // 3. Word token matching for first-name parity
  const tokensA = normA.split(/\s+/).filter(Boolean);
  const tokensB = normB.split(/\s+/).filter(Boolean);

  if (!tokensA.length || !tokensB.length) return false;

  // Personal first names must be identical
  if (tokensA[0] !== tokensB[0]) return false;

  // If both have multi-word names, second tokens must not conflict
  if (tokensA.length > 1 && tokensB.length > 1) {
    return tokensA[1] === tokensB[1];
  }

  return true;
}

/**
 * Formats a physician name with a single, consistent "د." prefix by default.
 * @param {string|Object} name
 * @param {string} [fallback="طبيب المركز"]
 * @returns {string}
 */
export function formatDoctorName(name, fallback = "طبيب المركز") {
  if (name && typeof name === "object" && name.name) name = name.name;
  if (!name || typeof name !== "string") return fallback;
  const raw = name.trim();
  if (raw === "-" || raw === "غير محدد") return raw;
  if (raw === "كل الأطباء" || raw === "جميع الأطباء" || raw === "الكل") return raw;

  const cleaned = cleanDoctorName(raw);
  if (!cleaned || cleaned === "-" || cleaned === "غير محدد") {
    return cleaned || fallback;
  }
  if (cleaned === "طبيب المركز" || cleaned === "طبيب" || cleaned === "طبيبة" || cleaned === "طبيبه" || cleaned === "الطبيب المعالج" || cleaned === "الطبيب") {
    return fallback;
  }
  if (cleaned === "كل الأطباء" || cleaned === "جميع الأطباء" || cleaned === "الكل") {
    return cleaned;
  }
  return `د. ${cleaned}`;
}


/**
 * Formats a date string (YYYY-MM-DD or YYYY-MM) to natural Arabic calendar order:
 * Day-Month-Year (DD-MM-YYYY) or Month-Year (MM-YYYY) in Western/Latin digits (0-9).
 * @param {string} str
 * @returns {string}
 */
export function toArabicDate(str) {
  if (!str) return '';
  const eng = toEnglishDigits(String(str)).trim();
  const ymdMatch = eng.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})$/);
  if (ymdMatch) {
    const y = ymdMatch[1];
    const m = ymdMatch[2].padStart(2, '0');
    const d = ymdMatch[3].padStart(2, '0');
    return toArabicDigits(`${d}-${m}-${y}`);
  }
  const dmyMatch = eng.match(/^(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})$/);
  if (dmyMatch) {
    const d = dmyMatch[1].padStart(2, '0');
    const m = dmyMatch[2].padStart(2, '0');
    const y = dmyMatch[3];
    return toArabicDigits(`${d}-${m}-${y}`);
  }
  const ymMatch = eng.match(/^(\d{4})[-\/](\d{1,2})$/);
  if (ymMatch) {
    const y = ymMatch[1];
    const m = ymMatch[2].padStart(2, '0');
    return toArabicDigits(`${m}-${y}`);
  }
  const myMatch = eng.match(/^(\d{1,2})[-\/](\d{4})$/);
  if (myMatch) {
    const m = myMatch[1].padStart(2, '0');
    const y = myMatch[2];
    return toArabicDigits(`${m}-${y}`);
  }
  return toArabicDigits(str);
}

/**
 * Normalizes an Arabic or English date string (DD-MM-YYYY, DD/MM/YYYY, YYYY-MM-DD, YYYY/MM/DD, MM-YYYY, MM/YYYY, YYYY-MM, YYYY/MM)
 * back to standard ISO 8601 (YYYY-MM-DD or YYYY-MM) with ASCII digits.
 * @param {string} str
 * @returns {string}
 */
export function toISODate(str) {
  if (!str) return '';
  const eng = toEnglishDigits(String(str)).trim();
  const dmyMatch = eng.match(/^(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})$/);
  if (dmyMatch) {
    const d = dmyMatch[1].padStart(2, '0');
    const m = dmyMatch[2].padStart(2, '0');
    const y = dmyMatch[3];
    return `${y}-${m}-${d}`;
  }
  const ymdMatch = eng.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})$/);
  if (ymdMatch) {
    const y = ymdMatch[1];
    const m = ymdMatch[2].padStart(2, '0');
    const d = ymdMatch[3].padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const myMatch = eng.match(/^(\d{1,2})[-\/](\d{4})$/);
  if (myMatch) {
    const m = myMatch[1].padStart(2, '0');
    const y = myMatch[2];
    return `${y}-${m}`;
  }
  const ymMatch = eng.match(/^(\d{4})[-\/](\d{1,2})$/);
  if (ymMatch) {
    const y = ymMatch[1];
    const m = ymMatch[2].padStart(2, '0');
    return `${y}-${m}`;
  }
  return eng;
}

/**
 * Determines whether a doctor conducts clinical examinations (e.g. clinic consultant/director)
 * or strictly physical therapy sessions.
 * @param {string} doctorName
 * @param {Object} [docObj]
 * @returns {boolean}
 */
export function isDoctorExamining(doctorName, docObj = null) {
  const cleanTarget = cleanDoctorName(doctorName || "").trim();
  if (!cleanTarget) return false;

  // 1. Direct explicit permissions on the doctor profile
  if (docObj?.canExamine === true || docObj?.isDirector === true) return true;
  if (docObj?.rates && parseFloat(docObj.rates.examinationRate) > 0) return true;
  if (typeof docObj?.examinationRate === 'number' && docObj.examinationRate > 0) return true;

  // 2. Lookup cached users if doctorName string was passed without docObj
  try {
    const cachedUsers = JSON.parse(localStorage.getItem('ascpt_cached_users') || '[]');
    if (Array.isArray(cachedUsers)) {
      const found = cachedUsers.find(u => {
        const uClean = cleanDoctorName(u.name || '').trim();
        return uClean === cleanTarget || u.uid === doctorName || u.id === doctorName;
      });
      if (found) {
        if (found.canExamine === true || found.isDirector === true) return true;
        if (typeof found.examinationRate === 'number' && found.examinationRate > 0) return true;
        if (found.rates && parseFloat(found.rates.examinationRate) > 0) return true;
      }
    }
  } catch (_) {}

  // 3. Dynamic match with the configured clinic director
  const directorName = CLINIC_CONFIG?.director?.name ? cleanDoctorName(CLINIC_CONFIG.director.name).trim() : '';
  if (directorName) {
    if (cleanTarget === directorName || cleanTarget.includes(directorName)) {
      return true;
    }
    const directorParts = directorName.split(/\s+/).filter(Boolean);
    const firstName = directorParts[0];
    const lastName = directorParts.length > 1 ? directorParts[directorParts.length - 1] : '';
    if (firstName && cleanTarget === firstName) {
      return true;
    }
    if (firstName && lastName && cleanTarget.includes(firstName) && cleanTarget.includes(lastName)) {
      return true;
    }
  }

  // 4. Return false if no match with configured director
  return false;
}

/**
 * Automatically sanitizes and rolls back patient approval cycles based on actual remaining sessions.
 * Prevents orphaned/sticky renewal cycles when earlier or later sessions are deleted.
 * @param {Object} patient - The patient document object
 * @param {Array} sessions - The patient's actual sessions from database
 * @returns {boolean} Whether the patient object was modified and needs to be persisted
 */
export function sanitizePatientCycles(patient, sessions = []) {
  if (!patient || typeof patient !== 'object') return false;

  const therapySessions = (sessions || []).filter(s =>
    (s.entryType === 'session' || !s.entryType) && s.status !== 'cancelled'
  );

  let modified = false;

  // Case 1: Zero therapy sessions exist for this patient (e.g. all sessions were deleted)
  if (therapySessions.length === 0) {
    if (Array.isArray(patient.approvalCycles) && patient.approvalCycles.length > 0) {
      patient.approvalCycles = [];
      modified = true;
    }
    if (patient.lastRenewalDate) {
      delete patient.lastRenewalDate;
      modified = true;
    }
    if (patient.lastRenewedBy) {
      delete patient.lastRenewedBy;
      modified = true;
    }
    return modified;
  }

  // Case 2: Patient has sessions and explicit renewal cycles
  const approvedTotal = parseInt(patient.approvedSessions, 10) || 12;
  const hasExplicitRenewal = Boolean(patient.lastRenewalDate || (Array.isArray(patient.approvalCycles) && patient.approvalCycles.length > 1));

  if (hasExplicitRenewal && Array.isArray(patient.approvalCycles) && patient.approvalCycles.length > 1) {
    const seqMap = sequencePatientSessionsChronologically(therapySessions, approvedTotal, {
      currentApprovalStartDate: patient.currentApprovalStartDate,
      approvalCycles: patient.approvalCycles
    });

    const activeCycleNumbers = new Set();
    therapySessions.forEach(s => {
      const seq = seqMap.get(s.id);
      if (seq && seq.cycleNumber) activeCycleNumbers.add(seq.cycleNumber);
      else if (s.cycleNumber) activeCycleNumbers.add(s.cycleNumber);
    });

    const maxActiveCycle = activeCycleNumbers.size > 0 ? Math.max(...activeCycleNumbers) : 1;

    // If maxActiveCycle is 1, all remaining sessions belong cleanly to Cycle 1,
    // so any multi-cycle renewal structure is orphaned and must be sanitized.
    if (maxActiveCycle === 1 && patient.approvalCycles.length > 1) {
      patient.approvalCycles = [];
      delete patient.lastRenewalDate;
      delete patient.lastRenewedBy;
      patient.currentApprovalStartDate = patient.createdAt?.substring(0, 10) || therapySessions[0]?.date || getLocalDateStr();
      modified = true;
    } else if (maxActiveCycle < patient.approvalCycles.length) {
      // Prune trailing cycles that have zero sessions
      patient.approvalCycles = patient.approvalCycles.filter(c => (c.cycleNumber || 1) <= maxActiveCycle);
      const lastRemainingCycle = patient.approvalCycles[patient.approvalCycles.length - 1];
      if (lastRemainingCycle) {
        patient.currentApprovalStartDate = lastRemainingCycle.startDate || patient.currentApprovalStartDate;
        patient.lastRenewalDate = lastRemainingCycle.startDate || patient.lastRenewalDate;
      }
      modified = true;
    }
  }

  return modified;
}

/**
 * Resolves a timestamp in milliseconds from a date string, number, or Firestore Timestamp object.
 * @param {*} val
 * @returns {number}
 */
export function getTimestampMs(val) {
  if (!val) return 0;
  if (typeof val === 'number') return val;
  if (typeof val.toMillis === 'function') return val.toMillis();
  if (typeof val.toDate === 'function') return val.toDate().getTime();
  if (typeof val === 'object' && typeof val.seconds === 'number') {
    return val.seconds * 1000 + ((val.nanoseconds || 0) / 1e6);
  }
  if (typeof val === 'string') {
    const t = Date.parse(val);
    if (!isNaN(t)) return t;
  }
  return 0;
}

/**
 * Returns rank order numeric weight for a doctor:
 * 1 = Manager/Director (مدير المركز / admin)
 * 2 = Specialist (أخصائي / senior)
 * 3 = General Practitioner (ممارس / junior)
 * 4 = Other / unknown
 * @param {Object} doc - Doctor object or profile
 * @returns {number}
 */
export function getDoctorRankWeight(doc) {
  if (!doc) return 4;
  const role = doc.role || '';
  const seniority = (doc.seniorityLevel || doc.seniority || '').toLowerCase().trim();
  const cleanName = cleanDoctorName(doc.name || '');

  // 1. Manager / Director: admin role, director uid/flag, or clinic director name match
  const directorName = CLINIC_CONFIG?.director?.name ? cleanDoctorName(CLINIC_CONFIG.director.name).trim() : '';
  const isDirectorByName = directorName && (cleanName === directorName || cleanName.includes(directorName) || directorName.includes(cleanName));

  if (role === 'admin' || role === 'director' || doc.uid === 'director' || doc.isDirector || isDirectorByName) {
    return 1;
  }

  // 2. Specialist: seniorityLevel === 'senior' or Arabic 'أخصائي'
  if (seniority === 'senior' || seniority === 'أخصائي' || seniority === 'اخصائي') {
    return 2;
  }

  // 3. Practitioner: seniorityLevel === 'junior' or standard doctor
  return 3;
}

/**
 * Sorts a list of doctor objects by clinical rank:
 * 1. Manager/Director (المدير)
 * 2. Specialist (الأخصائي)
 * 3. Practitioner (الممارس)
 * Tie-breaker for identical rank: creation date ascending (earliest added to system first).
 * @param {Array<Object>} doctorObjects
 * @returns {Array<Object>}
 */
export function sortDoctorsByRank(doctorObjects = []) {
  if (!Array.isArray(doctorObjects) || doctorObjects.length <= 1) return doctorObjects;

  return [...doctorObjects].sort((a, b) => {
    const rankA = getDoctorRankWeight(a);
    const rankB = getDoctorRankWeight(b);
    if (rankA !== rankB) return rankA - rankB;

    // Tie-breaker: creation date ascending (oldest added first)
    const timeA = getTimestampMs(a.createdAt || a.createdAtRaw || a.recordedAt);
    const timeB = getTimestampMs(b.createdAt || b.createdAtRaw || b.recordedAt);
    if (timeA && timeB && timeA !== timeB) {
      return timeA - timeB;
    }
    if (timeA && !timeB) return -1;
    if (!timeA && timeB) return 1;

    // Secondary fallback: stable name compare
    return (a.name || '').localeCompare(b.name || '', 'ar');
  });
}

/**
 * Sorts an array of doctor name strings by clinical rank and creation date using docList / doctorObjects.
 * @param {Array<string>} doctorNames
 * @param {Array<Object>} [doctorObjects=[]]
 * @returns {Array<string>}
 */
export function sortDoctorNamesByRank(doctorNames = [], doctorObjects = []) {
  if (!Array.isArray(doctorNames) || doctorNames.length <= 1) return doctorNames;

  const docMap = new Map();
  (doctorObjects || []).forEach(d => {
    if (d && d.name) {
      docMap.set(d.name.trim(), d);
      docMap.set(cleanDoctorName(d.name), d);
    }
  });

  return [...doctorNames].sort((nameA, nameB) => {
    const cleanA = cleanDoctorName(nameA);
    const cleanB = cleanDoctorName(nameB);
    const objA = docMap.get(nameA.trim()) || docMap.get(cleanA) || { name: nameA };
    const objB = docMap.get(nameB.trim()) || docMap.get(cleanB) || { name: nameB };

    const rankA = getDoctorRankWeight(objA);
    const rankB = getDoctorRankWeight(objB);
    if (rankA !== rankB) return rankA - rankB;

    const timeA = getTimestampMs(objA.createdAt || objA.createdAtRaw || objA.recordedAt);
    const timeB = getTimestampMs(objB.createdAt || objB.createdAtRaw || objB.recordedAt);
    if (timeA && timeB && timeA !== timeB) {
      return timeA - timeB;
    }
    if (timeA && !timeB) return -1;
    if (!timeA && timeB) return 1;

    return (nameA || '').localeCompare(nameB || '', 'ar');
  });
}

/**
 * Compresses and scales a clinic logo image for storage in Firestore.
 * Preserves transparency and caps max dimensions to 320px.
 * @param {File} file
 * @returns {Promise<string>} base64 dataUrl
 */
/**
 * Returns empty text for legacy notes generated by the removed doctor auto-registration flow.
 * Historical records may still contain this note; it must never be surfaced as a clinical note.
 */
export function getCleanSessionNotes(note) {
  const raw = typeof note === 'string' ? note.trim() : '';
  if (!raw) return '';
  const normalized = raw
    .replace(/[ًٌٍَُِّْـ]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/s+/g, ' ')
    .trim()
    .toLowerCase();

  const isLegacyAutoRegistration =
    normalized.includes('تم الاتمام والتسجيل') &&
    normalized.includes('تلقائيا') &&
    normalized.includes('بواسطه الطبيب');

  return isLegacyAutoRegistration ? '' : raw;
}

export function compressClinicLogo(file) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      return reject(new Error('الملف المحدد ليس صورة صالحة'));
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('خطأ في قراءة ملف الصورة'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('تعذر تحميل بيانات الصورة'));
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          let width = img.width;
          let height = img.height;
          const maxDim = 320;
          if (width > maxDim || height > maxDim) {
            if (width > height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);

          let dataUrl = canvas.toDataURL('image/webp', 0.85);
          if (!dataUrl.startsWith('data:image/webp')) {
            dataUrl = canvas.toDataURL('image/png');
          }
          resolve(dataUrl);
        } catch (err) {
          reject(err);
        }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

