// ========================================================
// ASCPT - Database Backup, Restore & Patient Media Module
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
  writeBatch
} from 'https://www.gstatic.com/firebasejs/12.18.0/firebase-firestore.js';

import { firestoreDb } from './firebase-init.js';
import { CLINIC_CONFIG } from './clinic-config.js';

export class DbBackupManager {
  constructor(dbService) {
    this.db = dbService;
  }

  // ================= 8. Backup & Restore =================
  // NOTE: `users` and `audit_logs` are intentionally excluded from backups.
  // Staff accounts must only ever be created/changed through the vetted
  // admin API (api/admin/users.js), never by restoring arbitrary JSON, and
  // restoring old audit entries would corrupt the audit trail's true
  // chronological order.
  async createFullBackup() {
    this.db.ensureConnected();

    // Full backup must not use the UI-scoped insurance getters because both
    // claims and settlements intentionally cap the default "all" query at 100.
    // Read the authoritative collections directly so every record is exported.
    const [
      patients,
      sessions,
      expenses,
      appointments,
      insuranceLetters,
      insuranceClaimsSnap,
      insuranceSettlementsSnap
    ] = await Promise.all([
      this.db.getPatients(),
      this.db.getSessions(),
      this.db.getExpenses(),
      this.db.getAppointments(),
      this.db.getInsuranceLetters(),
      getDocs(collection(firestoreDb, 'insurance_claims')),
      getDocs(collection(firestoreDb, 'insurance_settlements'))
    ]);

    const insuranceClaims = insuranceClaimsSnap.docs.map((d) => ({ ...d.data(), id: d.id }));
    insuranceClaims.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

    const insuranceSettlements = insuranceSettlementsSnap.docs.map((d) => ({ ...d.data(), id: d.id }));
    insuranceSettlements.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

    const clinicalOptionsSnap = await getDocs(collection(firestoreDb, 'clinical_options'));
    const clinicalOptions = {};
    clinicalOptionsSnap.forEach((d) => { clinicalOptions[d.id] = d.data(); });

    const insuranceSnap = await getDocs(collection(firestoreDb, 'insurance_companies'));
    const insuranceCompanies = {};
    insuranceSnap.forEach((d) => { insuranceCompanies[d.id] = d.data(); });

    return {
      backupVersion: 2,
      clinicName: CLINIC_CONFIG?.brandName || CLINIC_CONFIG?.abbreviation || 'عيادة',
      timestamp: new Date().toISOString(),
      counts: {
        patients: patients.length,
        sessions: sessions.length,
        expenses: expenses.length,
        appointments: appointments.length,
        insuranceLetters: insuranceLetters.length,
        insuranceClaims: insuranceClaims.length,
        insuranceSettlements: insuranceSettlements.length
      },
      patients,
      sessions,
      expenses,
      appointments,
      insuranceLetters,
      insuranceClaims,
      insuranceSettlements,
      clinicalOptions,
      insuranceCompanies
    };
  }

  async restoreFromBackup(data) {
    this.db.ensureConnected();
    if (!data || typeof data !== 'object') {
      throw new Error('ملف النسخة الاحتياطية غير صالح أو تالف.');
    }

    const restoreCollection = async (collectionName, items, { createOnly = false } = {}) => {
      if (!Array.isArray(items) || items.length === 0) return;

      // Some collections are intentionally immutable after creation.
      // For those collections, a restore must recreate missing documents but
      // must never turn an existing document into an update operation.
      let existingIds = null;
      if (createOnly) {
        const existingSnap = await getDocs(collection(firestoreDb, collectionName));
        existingIds = new Set(existingSnap.docs.map((d) => d.id));
      }

      let batch = writeBatch(firestoreDb);
      let opsInBatch = 0;
      try {
        for (const item of items) {
          if (!item || !item.id) continue; // skip malformed entries defensively

          if (createOnly && existingIds.has(item.id)) {
            continue;
          }

          batch.set(doc(firestoreDb, collectionName, item.id), item, { merge: true });
          opsInBatch++;

          if (opsInBatch >= 450) { // stay safely under Firestore's 500-op batch limit
            await batch.commit();
            batch = writeBatch(firestoreDb);
            opsInBatch = 0;
          }
        }

        if (opsInBatch > 0) {
          await batch.commit();
        }
      } catch (err) {
        console.error(`Restore failed for collection ${collectionName}:`, err);
        throw new Error(`فشل استعادة ${collectionName}: ${err?.message || err}`);
      }
    };

    await restoreCollection('patients', data.patients);
    await restoreCollection('sessions', data.sessions);
    await restoreCollection('expenses', data.expenses);
    await restoreCollection('appointments', data.appointments);
    await restoreCollection('insurance_letters', data.insuranceLetters, { createOnly: true });
    await restoreCollection('insurance_claims', data.insuranceClaims);
    await restoreCollection('insurance_settlements', data.insuranceSettlements);

    if (data.clinicalOptions && typeof data.clinicalOptions === 'object') {
      for (const [category, value] of Object.entries(data.clinicalOptions)) {
        await setDoc(doc(firestoreDb, 'clinical_options', category), value, { merge: true });
      }
    }

    if (data.insuranceCompanies && typeof data.insuranceCompanies === 'object') {
      for (const [type, value] of Object.entries(data.insuranceCompanies)) {
        await setDoc(doc(firestoreDb, 'insurance_companies', type), value, { merge: true });
      }
    }

    // Force a fresh read next time options/companies are needed, since the
    // in-memory caches may now be stale relative to what was just restored.
    this.db.invalidateAllCaches();
    this.db.clinicalOptionsCache = null;
    this.db.insuranceCompaniesCache = null;
    this.db._optionsLoaded = false;
    await this.db.syncAndSeedCloudOptions(true);
  }

  // ================= 11. Patient Medical Imaging & Lab Reports (v1.4.81) =================
  async getPatientImages(patientId) {
    this.db.ensureConnected();
    if (!patientId) return [];
    try {
      const imageMap = new Map();

      // 1. Primary: Fetch from dedicated Subcollection 'patients/{patientId}/images'
      try {
        const snap = await getDocs(collection(firestoreDb, 'patients', patientId, 'images'));
        snap.docs.forEach((d) => {
          imageMap.set(d.id, { id: d.id, ...d.data() });
        });
      } catch (subErr) {
        console.warn('Subcollection images fetch notice:', subErr.message);
      }

      // 2. Legacy fallback: Read from parent patient document (imagingFiles or clinicalSheet.images)
      try {
        const cachedP = (this.db._patientsCache || []).find(p => p.id === patientId);
        let pData = cachedP;
        if (!pData) {
          const pSnap = await getDoc(doc(firestoreDb, 'patients', patientId));
          if (pSnap.exists()) pData = pSnap.data();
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
    // This perfectly matches Firestore Security Rule: match /images/{imageId} { allow read, write: if isUserActive(); }
    // and completely prevents hitting the 1MB Firestore document limit on the main patient record!
    try {
      const imgDocRef = doc(firestoreDb, 'patients', patientId, 'images', imageId);
      await setDoc(imgDocRef, payload);
      return payload;
    } catch (err) {
      console.warn('Subcollection image write notice, attempting fallback to document array:', err.message);
      // 2. Fallback: If subcollection write fails, try updating patient document directly
      try {
        const pRef = doc(firestoreDb, 'patients', patientId);
        const pSnap = await getDoc(pRef);
        if (pSnap.exists()) {
          const currentList = Array.isArray(pSnap.data().imagingFiles) ? pSnap.data().imagingFiles : [];
          const updatedList = [payload, ...currentList].slice(0, 20);
          await updateDoc(pRef, {
            imagingFiles: updatedList,
            lastUpdatedAt: new Date().toISOString(),
            lastUpdatedBy: imageData.createdBy || 'طاقم المركز'
          });
          return payload;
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

    // 1. Try updating in subcollection 'patients/{patientId}/images/{imageId}'
    try {
      const imgRef = doc(firestoreDb, 'patients', patientId, 'images', imageId);
      const imgSnap = await getDoc(imgRef);
      if (imgSnap.exists()) {
        await updateDoc(imgRef, {
          ...updates,
          lastUpdatedAt: new Date().toISOString()
        });
        updated = true;
      }
    } catch (subErr) {
      console.warn('Subcollection image update notice:', subErr.message);
    }

    // 2. Also check / update in parent patient document imagingFiles (for legacy records)
    try {
      const pRef = doc(firestoreDb, 'patients', patientId);
      const pSnap = await getDoc(pRef);
      if (pSnap.exists()) {
        const pData = pSnap.data();
        if (Array.isArray(pData.imagingFiles)) {
          const list = [...pData.imagingFiles];
          const idx = list.findIndex((img) => img.id === imageId);
          if (idx !== -1) {
            list[idx] = { ...list[idx], ...updates, lastUpdatedAt: new Date().toISOString() };
            await updateDoc(pRef, { imagingFiles: list, lastUpdatedAt: new Date().toISOString() });
            updated = true;
          }
        }
      }
    } catch (docErr) {
      console.warn('Patient document imagingFiles update notice:', docErr.message);
    }

    return updated;
  }

  async deletePatientImage(patientId, imageId) {
    this.db.ensureConnected();
    if (!patientId || !imageId) return;

    try {
      // 1. Delete from subcollection
      try {
        await deleteDoc(doc(firestoreDb, 'patients', patientId, 'images', imageId));
      } catch (subErr) {
        console.warn('Subcollection image delete notice:', subErr.message);
      }

      // 2. Also remove from patient document imagingFiles if it was saved there (legacy cleanup)
      try {
        const pRef = doc(firestoreDb, 'patients', patientId);
        const pSnap = await getDoc(pRef);
        if (pSnap.exists()) {
          const currentList = Array.isArray(pSnap.data().imagingFiles) ? pSnap.data().imagingFiles : [];
          if (currentList.some((img) => img.id === imageId)) {
            const updatedList = currentList.filter((img) => img.id !== imageId);
            await updateDoc(pRef, {
              imagingFiles: updatedList,
              lastUpdatedAt: new Date().toISOString()
            });
          }
        }
      } catch (docErr) {
        console.warn('Patient document imagingFiles delete notice:', docErr.message);
      }
    } catch (err) {
      console.error('deletePatientImage error:', err);
      throw err;
    }
  }
}
