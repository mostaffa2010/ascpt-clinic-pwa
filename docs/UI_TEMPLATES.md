# ASCPT Clinic PWA — دليل قوالب ومكونات الواجهة الجاهزة (UI Component Templates)

> **دليل هندسي مرجعي إلزامي لجميع المطورين ووكلاء الذكاء الاصطناعي:**
> عند إضافة شاشة جديدة، نافذة منبثقة (Modal)، أو كارت بيانات داخل عيادة ASCPT، **يُمنع ابتكار عناصر متصفح تقليدية**. انسخ والصق القوالب المعتمدة والمختبرة أدناه لضمان التوافق 100% مع تجربة الموبايل، وتفادي كسر الـ 38 جناح اختبار.

---

## القواعد الصارمة غير القابلة للتفاوض (Zero-Tolerance Rules)

1. **حظر تقويم المتصفح التقليدي نهائياً (`<input type="date">` is strictly forbidden):**
   * كسر للمظهر، ولا يدعم التقويم العربي السبت-الجمعة، ويتعارض مع نظام الـ RTL.
   * استخدم دائماً **القالب رقم 1 (محفز التقويم المخصص)**.
2. **حظر القوائم المنسدلة المكشوفة (`<select>` without wrapper is forbidden):**
   * تقطع الخطوط العربية رأسياً على متصفحات الهواتف (خاصة Android Chrome).
   * استخدم دائماً **القالب رقم 2 (غلاف القائمة المنسدلة المخصصة)**.
3. **تغذية قائمة الأطباء حصرياً عبر `db.getDoctorsList()`:**
   * ممنوع استدعاء `db.getDoctors()` لأنها ترجع أسماء مجردة وتسبب خلل `d.name -> undefined`.
   * استدعِ دائماً `db.getDoctorsList()` التي ترجع كائنات كاملة `{ uid, name, role, shift, ... }`.
4. **التصميم والأمان:**
   * صفر `!important` في ملفات الـ CSS.
   * صفر `style="..."` داخلي في HTML.
   * تعقيم كل النصوص المعروضة عبر `escapeHTML()`.
   * تشغيل `npm run check-dom <view>` للتأكد من تسجيل اليافطات في `docs/DOM_COUPLING_MAP.md`.

---

## 1. قالب حقل التاريخ والتقويم المخصص (Custom Arabic Date Picker)

### كود HTML الجاهز للنسخ:
```html
<div class="form-group form-group-modern">
  <label for="my-feature-date" class="modern-field-label">
    <i class="fa-solid fa-calendar-day text-primary"></i> تاريخ العملية <span class="required-star">*</span>
  </label>
  <div class="modern-input-wrapper">
    <input 
      type="text" 
      id="my-feature-date" 
      readonly 
      class="form-control modern-input date-picker-clickable" 
      required 
      data-open-calendar="my-feature-date" 
      placeholder="اختر التاريخ..."
    >
    <i class="fa-solid fa-calendar-days modern-input-icon"></i>
  </div>
</div>
```

### كود أزرار الاختيار السريع (اختياري أسفل الحقل):
```html
<div class="horizontal-date-strip">
  <button type="button" class="btn-quick-date active" data-date-shortcut="today">اليوم</button>
  <button type="button" class="btn-quick-date" data-date-shortcut="yesterday">أمس</button>
</div>
```

### كيف يعمل برمجياً في JavaScript؟
مدير التقويم `AppCalendarManager` يستمع تلقائياً لأي عنصر يحمل السمة `data-open-calendar="[id]"` ويفتح نافذة التقويم العربي المخصص السبت-الجمعة بدون أي كود إضافي.

---

## 2. قالب القائمة المنسدلة المخصصة (Custom Dropdown Picker)

### كود HTML الجاهز للنسخ:
```html
<div class="form-group form-group-modern">
  <label for="my-doctor-select" class="modern-field-label">
    <i class="fa-solid fa-user-doctor text-primary"></i> الطبيب المعالج <span class="required-star">*</span>
  </label>
  <div class="custom-select-wrapper">
    <!-- السيلكت الأصلي مخفي ومخصص لحفظ القيمة والتحقق -->
    <select id="my-doctor-select" class="form-control d-none" required></select>
    
    <!-- زر العرض المخصص الذي يظهر على الشاشة ويفتح النافذة السفلية -->
    <button 
      type="button" 
      class="custom-select-btn modern-select-btn" 
      id="btn-select-my-doctor-select" 
      data-open-picker="my-doctor-select" 
      data-picker-title="اختر الطبيب المعالج"
    >
      <span class="select-btn-val">
        <span class="btn-text">-- اختر الطبيب المعالج --</span>
      </span>
      <i class="fa-solid fa-chevron-down custom-select-arrow"></i>
    </button>
  </div>
</div>
```

### كود تغذية الأطباء الصحيح برمجياً في JavaScript:
```javascript
import { db } from './db.js';
import { escapeHTML } from './utils.js';

export async function populateDoctorsDropdown(selectElementId) {
  const select = document.getElementById(selectElementId);
  if (!select) return;

  // قاعدة صارمة: getDoctorsList() ترجع كائنات كاملة
  const doctors = await db.getDoctorsList();

  select.innerHTML = '<option value="">-- اختر الطبيب المعالج --</option>' + 
    doctors.map(d => `
      <option value="${escapeHTML(d.uid)}" data-name="${escapeHTML(d.name)}">
        ${escapeHTML(d.name)}
      </option>
    `).join('');

  // مزامنة نص الزر مع الخيار المحدد
  if (window.app && typeof window.app.updateCustomSelectDisplay === 'function') {
    window.app.updateCustomSelectDisplay(selectElementId);
  }
}
```

---

## 3. قالب النافذة المنبثقة القياسية (Standard Responsive Modal)

يحتوي على الأمان الهيكلي لهواتف الموبايل، وخاصية التمرير الآمن مع هامش سفلي لمنع حجب الأزرار بلوحة المفاتيح أو شريط التنقل السفلي.

### كود HTML الجاهز للنسخ:
```html
<div class="modal-backdrop" id="modal-my-feature">
  <div class="modal-content modal-content-560 modal-content-r14">
    <!-- 1. ترويسة المودال مع زر الإغلاق الدائري -->
    <div class="modal-header modal-header-gradient">
      <div class="flex-align-10">
        <div class="icon-box-36-white-sm">
          <i class="fa-solid fa-stethoscope"></i>
        </div>
        <div>
          <h3 class="modal-title-gradient">عنوان النافذة المنبثقة</h3>
          <p class="modal-sub-gradient">وصف توضيحي مختصر للعملية الجارية</p>
        </div>
      </div>
      <button type="button" class="modal-close-btn" data-action="close" aria-label="إغلاق">
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>

    <!-- 2. جسم المودال القابل للتمرير بأمان على الهواتف -->
    <div class="modal-body modal-scrollable-body" style="touch-action: pan-y; -webkit-overflow-scrolling: touch;">
      <form id="form-my-feature">
        <!-- حقول الإدخال توضع هنا -->
      </form>
      <!-- هامش أمان سفلي 100 بكسل لمنع الحجب -->
      <div class="modal-bottom-clearance-100"></div>
    </div>

    <!-- 3. ذيل المودال وأزرار الإجراءات -->
    <div class="modal-footer modal-footer-end-surface">
      <button type="button" class="btn btn-outline" data-action="close">إلغاء</button>
      <button type="submit" form="form-my-feature" class="btn btn-primary" id="btn-save-my-feature">
        <i class="fa-solid fa-check"></i> <span>حفظ وتأكيد</span>
      </button>
    </div>
  </div>
</div>
```

### التعامل البرمجي مع المودال في JavaScript:
```javascript
// فتح المودال بأمان عبر مدير الحوارات
window.app.openModal('modal-my-feature');

// إغلاق المودال
window.app.closeModal('modal-my-feature');

// قراءة بيانات النموذج بدون استدعاء كل ID بمفرده:
const form = document.getElementById('form-my-feature');
form.addEventListener('submit', (e) => {
  e.preventDefault();
  const formData = new FormData(form);
  const data = Object.fromEntries(formData.entries());
  console.log('بيانات الحفظ:', data);
});
```

---

## 4. قالب كروت البيانات ومؤشرات الأداء (Clinic Cards & Hero Surfaces)

### أ) كارت المحتوى التفاعلي المرفوع (Hero-Styled Card):
```html
<div class="hero-styled-card" id="card-my-feature-details">
  <div class="hero-card-header">
    <div class="hero-card-title-box">
      <i class="fa-solid fa-notes-medical text-primary"></i>
      <h4 class="hero-card-title">بيانات الجلسة العلاجية</h4>
    </div>
    <span class="badge badge-success">مكتملة</span>
  </div>
  <div class="hero-card-body">
    <p class="hero-card-text">المحتوى النصي أو الجداول توضع هنا داخل الكارت النظيف.</p>
  </div>
</div>
```

### ب) كارت المؤشرات الرقمية والإحصائيات (KPI Stat Card):
```html
<div class="stat-card-clean">
  <div class="stat-card-icon-box bg-primary-light">
    <i class="fa-solid fa-users text-primary"></i>
  </div>
  <div class="stat-card-content">
    <span class="stat-card-label">إجمالي المرضى اليوم</span>
    <h3 class="stat-card-value" id="stat-patients-today-val">0</h3>
    <span class="stat-card-hint text-muted">محدث لحظياً</span>
  </div>
</div>
```

---

## 5. قالب حالة القائمة الفارغة (Empty State Hero Card)

يُستخدم لإظهار رسالة واضحة للمستخدم عندما لا توجد بيانات مسجلة بدلاً من ترك الشاشة بيضاء:

```html
<div class="hero-styled-card empty-state-card text-center">
  <div class="empty-state-icon-box">
    <i class="fa-solid fa-folder-open text-muted"></i>
  </div>
  <h4 class="empty-state-title">لا توجد سجلات مسجلة حالياً</h4>
  <p class="empty-state-desc">اضغط على الزر أدناه لبدء إضافة أول سجل جديد.</p>
  <button type="button" class="btn btn-primary" id="btn-empty-state-add">
    <i class="fa-solid fa-plus"></i> إضافة جديد
  </button>
</div>
```

---

## خطوات التحقق بعد إضافة أي واجهة جديدة (Post-Implementation Checklist)

1. **فحص اليافطات المضافة:** شغل الأمر للتحقق:
   ```bash
   npm run check-dom <view>
   ```
2. **فحص الاختبارات القياسية:** تأكد أن جميع أجنحة الاختبار خضراء:
   ```bash
   npm test
   ```
3. **فحص عدم وجود أخطاء صامتة:** تحقق من عمل ميزات الموبايل دون اختفاء أي زر أسفل الشاشة.
