// ========================================================
// ASCPT -Database Backup, Restore & Patient Medical Imaging Module
// Clean Architecture Modularization
// ========================================================

import {
  collection,
  doc,
  getDocs,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  increment,
  arrayUnion
} from 'https://www.gstatic.com/firebasejs/12.18.0/firebase-firestore.js';

import { firestoreDb } from './firebase-init.js';
import { CLINIC_CONFIG } from './clinic-config.js';
import { idbCache } from './db.js';

export class DbBackupManager {
  constructor(dbService) {
    this.db = dbService;
  }

  async _notifyPatientImageSync(patientId, updatedFields = {}) {
    if (!patientId) return;
    const nowIso = new Date().toISOString();
    if (Array.isArray(this.db._patientsCache)) {
      const idx = this.db._patientsCache.findIndex(p => p.id === patientId);
      if (idx !== -1) {
        const existing = this.db._patientsCache[idx];
        const mergedSheet = updatedFields.clinicalSheet
          ? { ...(existing.clinicalSheet || {}), ...updatedFields.clinicalSheet }
          : existing.clinicalSheet;
        this.db._patientsCache[idx] = {
          ...existing,
          ...updatedFields,
          ...(mergedSheet ? { clinicalSheet: mergedSheet } : {}),
          lastUpdatedAt: updatedFields.lastUpdatedAt || nowIso,
          lastImageUpdatedAt: nowIso
        };
        try {
          await idbCache.set('ascpt_cached_patients', this.db._patientsCache);
          await idbCache.set('ascpt_patients_last_sync', nowIso);
        } catch (_) {}
      }
    }
    try {
      this.db._suppressNextOwnPatientsVersionEvent = true;
      await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
        patientsVersion: increment(1),
        lastChangedPatientId: patientId,
        lastChangedPatientAction: 'updated',
        recentChangedPatients: arrayUnion({
          id: patientId,
          action: 'updated',
          ts: Date.now()
        })
      }, { merge: true });
      if (typeof this.db._lastSeenPatientsVersion === 'number') {
        this.db._lastSeenPatientsVersion++;
        try { await idbCache.set('ascpt_patients_cached_version', this.db._lastSeenPatientsVersion); } catch (_) {}
      }
    } catch (verErr) {
      console.warn('Patient image syncVersion bump notice:', verErr.message);
    }
  }

  // ================= 8. Backup & Restore =================
  // NOTE: `users` and `audit_logs` are intentionally excluded from backups.
  // Staff accounts must only ever be created/changed through the vetted
  // admin API (api/admin/users.js), never by restoring arbitrary JSON, and
  // restoring old audit entries would corrupt the audit trail's true
  // chronological order.
  async createFullBackup() {
    this.db.ensureConnected();

    try {
      const [
        patientsSnap,
        sessionsSnap,
        expensesSnap,
        claimsSnap,
        settlementsSnap,
        lettersSnap,
        appointmentsSnap,
        shiftOverridesSnap,
        programsSnap,
        optionsSnap,
        insuranceSnap,
        settingsSnap,
        handoffsSnap
      ] = await Promise.all([
        getDocs(collection(firestoreDb, 'patients')),
        getDocs(collection(firestoreDb, 'sessions')),
        getDocs(collection(firestoreDb, 'expenses')),
        getDocs(collection(firestoreDb, 'insurance_claims')),
        getDocs(collection(firestoreDb, 'insurance_settlements')),
        getDocs(collection(firestoreDb, 'insurance_letters')),
        getDocs(collection(firestoreDb, 'appointments')),
        getDocs(collection(firestoreDb, 'shift_overrides')),
        getDocs(collection(firestoreDb, 'clinical_programs')),
        getDocs(collection(firestoreDb, 'clinical_options')),
        getDocs(collection(firestoreDb, 'insurance_companies')),
        getDocs(collection(firestoreDb, 'clinic_settings')),
        getDocs(collection(firestoreDb, 'cash_handoffs'))
      ]);

      return {
        version: '3.2-cloud-firestore',
        timestamp: new Date().toISOString(),
        clinic: CLINIC_CONFIG?.brandName || 'ASCPT',
        data: {
          patients: patientsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
          sessions: sessionsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
          expenses: expensesSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
          insurance_claims: claimsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
          insurance_settlements: settlementsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
          insurance_letters: lettersSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
          appointments: appointmentsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
          shift_overrides: shiftOverridesSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
          clinical_programs: programsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
          clinical_options: optionsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
          insurance_companies: insuranceSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
          clinic_settings: settingsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
          cash_handoffs: handoffsSnap.docs.map((d) => ({ id: d.id, ...d.data() }))
        }
      };
    } catch (err) {
      console.error('Firestore backup error:', err);
      throw new Error('فشل إنشاء النسخة الاحتياطية من قاعدة البيانات السحابية.');
    }
  }

  async restoreFromBackup(backupObj) {
    this.db.ensureConnected();

    if (!backupObj || !backupObj.data) {
      throw new Error('ملف النسخة الاحتياطية غير صالح أو تالف.');
    }

    const d = backupObj.data;
    const collectionsToRestore = [
      { name: 'patients', items: d.patients || [] },
      { name: 'sessions', items: d.sessions || [] },
      { name: 'expenses', items: d.expenses || [] },
      { name: 'insurance_claims', items: d.insurance_claims || [] },
      { name: 'insurance_settlements', items: d.insurance_settlements || [] },
      { name: 'insurance_letters', items: d.insurance_letters || [] },
      { name: 'appointments', items: d.appointments || [] },
      { name: 'shift_overrides', items: d.shift_overrides || [] },
      { name: 'clinical_programs', items: d.clinical_programs || [] },
      { name: 'clinical_options', items: d.clinical_options || [] },
      { name: 'insurance_companies', items: d.insurance_companies || [] },
      { name: 'clinic_settings', items: d.clinic_settings || [] },
      { name: 'cash_handoffs', items: d.cash_handoffs || [] }
    ];

    try {
      // Firestore writeBatch limit is 500 operations per batch
      let batch = writeBatch(firestoreDb);
      let opCount = 0;

      for (const col of collectionsToRestore) {
        for (const item of col.items) {
          const docId = item.id || doc(collection(firestoreDb, col.name)).id;
          const ref = doc(firestoreDb, col.name, String(docId));
          batch.set(ref, { ...item, id: String(docId) }, { merge: true });
          opCount++;

          if (opCount >= 450) {
            await batch.commit();
            batch = writeBatch(firestoreDb);
            opCount = 0;
          }
        }
      }

      if (opCount > 0) {
        await batch.commit();
      }

      this.db.invalidateAllCaches();
      return true;
    } catch (err) {
      console.error('Firestore restore error:', err);
      throw new Error('حدث خطأ أثناء استعادة البيانات إلى السحابة.');
    }
  }

  // ================= 11. Patient Medical Imaging & Lab Reports (v1.4.81) =================
  async getPatientImages(patientId) {
    this.db.ensureConnected();
    if (!patientId) return [];

    try {
      const imageMap = new Map();

      // 1. Primary: Read from subcollection 'patients/{patientId}/images'
      try {
        const subRef = collection(firestoreDb, 'patients', patientId, 'images');
        const snap = await getDocs(subRef);
        snap.docs.forEach((d) => {
          imageMap.set(d.id, { id: d.id, ...d.data() });
        });
      } catch (subErr) {
        console.warn('Subcollection images fetch notice:', subErr.message);
      }

      // 2. Legacy & Doctor-Fallback: Read from parent patient document (imagingFiles or clinicalSheet.images)
      try {
        let pData = null;
        const pSnap = await getDoc(doc(firestoreDb, 'patients', patientId));
        if (pSnap.exists()) {
          pData = pSnap.data();
        } else {
          pData = (this.db._patientsCache || []).find(p => p.id === patientId) || null;
        }
        if (pData) {
          if (Array.isArray(pData.imagingFiles)) {
            pData.imagingFiles.forEach((img) => {
              if (img && img.id && !imageMap.has(img.id)) {
                imageMap.set(img.id, img);
              }
            });
          }
          if (pData.clinicalSheet && Array.isArray(pData.clinicalSheet.images)) {
            pData.clinicalSheet.images.forEach((img) => {
              if (img && img.id && !imageMap.has(img.id)) {
                imageMap.set(img.id, img);
              }
            });
          }
        }
      } catch (docErr) {
        const cachedP = (this.db._patientsCache || []).find(p => p.id === patientId);
        if (cachedP) {
          if (Array.isArray(cachedP.imagingFiles)) {
            cachedP.imagingFiles.forEach((img) => {
              if (img && img.id && !imageMap.has(img.id)) imageMap.set(img.id, img);
            });
          }
          if (cachedP.clinicalSheet && Array.isArray(cachedP.clinicalSheet.images)) {
            cachedP.clinicalSheet.images.forEach((img) => {
              if (img && img.id && !imageMap.has(img.id)) imageMap.set(img.id, img);
            });
          }
        }
        console.warn('Patient document imagingFiles fetch notice:', docErr.message);
      }

      return Array.from(imageMap.values()).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    } catch (err) {
      console.error('getPatientImages error:', err);
      return [];
    }
  }

  async addPatientImage(patientId, imageData) {
    this.db.ensureConnected();
    if (!patientId) throw new Error('patientId is required');

    const imageId = 'img_' + Date.now() + '_' + Math.random().toString(36).substring(2, 8);
    const payload = {
      id: imageId,
      patientId,
      title: imageData.title || 'أشعة / تحليل',
      category: imageData.category || 'other',
      notes: imageData.notes || '',
      dataUrl: imageData.dataUrl,
      createdAt: new Date().toISOString(),
      createdBy: imageData.createdBy || '',
      createdByUid: imageData.createdByUid || ''
    };

    // 1. Primary: Save directly to subcollection 'patients/{patientId}/images/{imageId}'
    try {
      const imgDocRef = doc(firestoreDb, 'patients', patientId, 'images', imageId);
      await setDoc(imgDocRef, payload);
      await this._notifyPatientImageSync(patientId, { lastUpdatedAt: payload.createdAt });
      return payload;
    } catch (err) {
      console.warn('Subcollection image write notice, attempting fallback to patient document:', err.message);
      // 2. Fallback: If subcollection write fails (e.g. before firestore.rules deployment),
      // store inside clinicalSheet.images (allowed for Doctors & Admins) or imagingFiles (allowed for Admins & Receptionists)
      try {
        const pRef = doc(firestoreDb, 'patients', patientId);
        const pSnap = await getDoc(pRef);
        if (pSnap.exists()) {
          const pData = pSnap.data() || {};
          const nowIso = new Date().toISOString();
          const actorName = imageData.createdBy || 'الطبيب المعالج';

          // 2a. Try clinicalSheet.images first (permitted for isDoctor() and isAdmin() in firestore.rules)
          try {
            const existingSheet = (pData.clinicalSheet && typeof pData.clinicalSheet === 'object') ? pData.clinicalSheet : {};
            const currentSheetImgs = Array.isArray(existingSheet.images) ? existingSheet.images : [];
            const updatedSheetImgs = [payload, ...currentSheetImgs.filter(i => i && i.id !== imageId)].slice(0, 20);
            const updatedClinicalSheet = {
              ...existingSheet,
              images: updatedSheetImgs
            };
            await updateDoc(pRef, {
              clinicalSheet: updatedClinicalSheet,
              lastUpdatedAt: nowIso,
              lastUpdatedBy: actorName
            });
            await this._notifyPatientImageSync(patientId, {
              clinicalSheet: updatedClinicalSheet,
              lastUpdatedAt: nowIso,
              lastUpdatedBy: actorName
            });
            return payload;
          } catch (sheetFallbackErr) {
            // 2b. Try imagingFiles fallback (permitted for isReceptionist() and isAdmin())
            const currentList = Array.isArray(pData.imagingFiles) ? pData.imagingFiles : [];
            const updatedList = [payload, ...currentList.filter(i => i && i.id !== imageId)].slice(0, 20);
            await updateDoc(pRef, {
              imagingFiles: updatedList,
              lastUpdatedAt: nowIso,
              lastUpdatedBy: actorName
            });
            await this._notifyPatientImageSync(patientId, {
              imagingFiles: updatedList,
              lastUpdatedAt: nowIso,
              lastUpdatedBy: actorName
            });
            return payload;
          }
        }
      } catch (fallbackErr) {
        console.error('addPatientImage fallback error:', fallbackErr);
      }
      throw err;
    }
  }

  async updatePatientImage(patientId, imageId, updates) {
    this.db.ensureConnected();
    if (!patientId || !imageId || !updates) return false;

    let updated = false;
    const nowIso = new Date().toISOString();

    // 1. Try updating in subcollection 'patients/{patientId}/images/{imageId}'
    try {
      const imgRef = doc(firestoreDb, 'patients', patientId, 'images', imageId);
      const imgSnap = await getDoc(imgRef);
      if (imgSnap.exists()) {
        await updateDoc(imgRef, {
          ...updates,
          lastUpdatedAt: nowIso
        });
        updated = true;
      }
    } catch (subErr) {
      console.warn('Subcollection image update notice:', subErr.message);
    }

    // 2. Also check / update in parent patient document (clinicalSheet.images and imagingFiles)
    try {
      const pRef = doc(firestoreDb, 'patients', patientId);
      const pSnap = await getDoc(pRef);
      if (pSnap.exists()) {
        const pData = pSnap.data() || {};
        if (pData.clinicalSheet && Array.isArray(pData.clinicalSheet.images)) {
          const sheetImgs = [...pData.clinicalSheet.images];
          const sIdx = sheetImgs.findIndex((img) => img && img.id === imageId);
          if (sIdx !== -1) {
            sheetImgs[sIdx] = { ...sheetImgs[sIdx], ...updates, lastUpdatedAt: nowIso };
            const updatedClinicalSheet = { ...pData.clinicalSheet, images: sheetImgs };
            try {
              await updateDoc(pRef, {
                clinicalSheet: updatedClinicalSheet,
                lastUpdatedAt: nowIso
              });
              updated = true;
            } catch (_) {}
          }
        }
        if (Array.isArray(pData.imagingFiles)) {
          const list = [...pData.imagingFiles];
          const idx = list.findIndex((img) => img && img.id === imageId);
          if (idx !== -1) {
            list[idx] = { ...list[idx], ...updates, lastUpdatedAt: nowIso };
            try {
              await updateDoc(pRef, { imagingFiles: list, lastUpdatedAt: nowIso });
              updated = true;
            } catch (_) {}
          }
        }
      }
    } catch (docErr) {
      console.warn('Patient document image update notice:', docErr.message);
    }

    if (updated) {
      await this._notifyPatientImageSync(patientId, { lastUpdatedAt: nowIso });
    }

    return updated;
  }

  async deletePatientImage(patientId, imageId) {
    this.db.ensureConnected();
    if (!patientId || !imageId) return;

    const nowIso = new Date().toISOString();
    try {
      // 1. Delete from subcollection
      try {
        await deleteDoc(doc(firestoreDb, 'patients', patientId, 'images', imageId));
      } catch (subErr) {
        console.warn('Subcollection image delete notice:', subErr.message);
      }

      // 2. Also remove from patient document clinicalSheet.images or imagingFiles if saved there
      try {
        const pRef = doc(firestoreDb, 'patients', patientId);
        const pSnap = await getDoc(pRef);
        if (pSnap.exists()) {
          const pData = pSnap.data() || {};
          if (pData.clinicalSheet && Array.isArray(pData.clinicalSheet.images) && pData.clinicalSheet.images.some((img) => img && img.id === imageId)) {
            const updatedSheetImgs = pData.clinicalSheet.images.filter((img) => img && img.id !== imageId);
            const updatedClinicalSheet = { ...pData.clinicalSheet, images: updatedSheetImgs };
            try {
              await updateDoc(pRef, {
                clinicalSheet: updatedClinicalSheet,
                lastUpdatedAt: nowIso
              });
            } catch (_) {}
          }
          const currentList = Array.isArray(pData.imagingFiles) ? pData.imagingFiles : [];
          if (currentList.some((img) => img && img.id === imageId)) {
            const updatedList = currentList.filter((img) => img && img.id !== imageId);
            try {
              await updateDoc(pRef, {
                imagingFiles: updatedList,
                lastUpdatedAt: nowIso
              });
            } catch (_) {}
          }
        }
      } catch (docErr) {
        console.warn('Patient document imagingFiles delete notice:', docErr.message);
      }

      await this._notifyPatientImageSync(patientId, { lastUpdatedAt: nowIso });
    } catch (err) {
      console.error('deletePatientImage error:', err);
      throw err;
    }
  }
}
