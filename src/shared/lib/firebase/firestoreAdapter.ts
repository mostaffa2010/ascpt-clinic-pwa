import {
  doc,
  getDoc,
  collection,
  query,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  runTransaction,
  where,
  orderBy,
  limit,
  startAfter,
  type QueryConstraint,
  type UpdateData,
  type DocumentData,
} from 'firebase/firestore';
import { getFirestoreInstance } from './client';
import { normalizeError } from '../errors/AppError';

export {
  where,
  orderBy,
  limit,
  startAfter,
  type QueryConstraint,
  type DocumentData,
};

/**
 * Generic Firestore Infrastructure Adapter
 *
 * Exclusively provides generic data-access primitives.
 * Contains ZERO feature or business logic. All errors are normalized to AppError.
 */

export async function getDocument<T>(collectionName: string, id: string): Promise<T | null> {
  try {
    const db = getFirestoreInstance();
    const docRef = doc(db, collectionName, id);
    const snap = await getDoc(docRef);

    if (!snap.exists()) {
      return null;
    }

    return { id: snap.id, ...(snap.data() as object) } as T;
  } catch (error) {
    throw normalizeError(error);
  }
}

export async function queryDocuments<T>(
  collectionName: string,
  constraints: QueryConstraint[] = []
): Promise<T[]> {
  try {
    const db = getFirestoreInstance();
    const colRef = collection(db, collectionName);
    const q = query(colRef, ...constraints);
    const snap = await getDocs(q);

    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as object) } as T));
  } catch (error) {
    throw normalizeError(error);
  }
}

export async function queryDocumentsWithCursor<T>(
  collectionName: string,
  constraints: QueryConstraint[] = []
): Promise<{ docs: T[]; lastDoc: DocumentData | null }> {
  try {
    const db = getFirestoreInstance();
    const colRef = collection(db, collectionName);
    const q = query(colRef, ...constraints);
    const snap = await getDocs(q);

    const docs = snap.docs.map((d) => ({ id: d.id, ...(d.data() as object) } as T));
    const lastDoc = snap.docs.length > 0 ? (snap.docs[snap.docs.length - 1] ?? null) : null;

    return { docs, lastDoc };
  } catch (error) {
    throw normalizeError(error);
  }
}

export async function createDocument<T extends DocumentData>(
  collectionName: string,
  data: T,
  customId?: string
): Promise<string> {
  try {
    const db = getFirestoreInstance();
    if (customId) {
      const docRef = doc(db, collectionName, customId);
      await setDoc(docRef, data);
      return customId;
    } else {
      const colRef = collection(db, collectionName);
      const docRef = await addDoc(colRef, data);
      return docRef.id;
    }
  } catch (error) {
    throw normalizeError(error);
  }
}

export async function updateDocument<T extends DocumentData>(
  collectionName: string,
  id: string,
  data: Partial<T>
): Promise<void> {
  try {
    const db = getFirestoreInstance();
    const docRef = doc(db, collectionName, id);
    await updateDoc(docRef, data as UpdateData<T>);
  } catch (error) {
    throw normalizeError(error);
  }
}

export async function deleteDocument(collectionName: string, id: string): Promise<void> {
  try {
    const db = getFirestoreInstance();
    const docRef = doc(db, collectionName, id);
    await deleteDoc(docRef);
  } catch (error) {
    throw normalizeError(error);
  }
}

export interface TransactionHandler {
  get: <T>(collectionName: string, id: string) => Promise<T | null>;
  set: <T extends DocumentData>(collectionName: string, id: string, data: T, merge?: boolean) => void | Promise<void>;
  update: <T extends DocumentData>(collectionName: string, id: string, data: Partial<T>) => void | Promise<void>;
  delete: (collectionName: string, id: string) => void | Promise<void>;
}

export async function runInTransaction<T>(
  updateFunction: (transaction: TransactionHandler) => Promise<T>
): Promise<T> {
  try {
    const db = getFirestoreInstance();
    return await runTransaction(db, async (transaction) => {
      const handler: TransactionHandler = {
        get: async <D>(collectionName: string, id: string): Promise<D | null> => {
          const docRef = doc(db, collectionName, id);
          const snap = await transaction.get(docRef);
          if (!snap.exists()) return null;
          return { id: snap.id, ...(snap.data() as object) } as D;
        },
        set: <D extends DocumentData>(collectionName: string, id: string, data: D, merge = true) => {
          const docRef = doc(db, collectionName, id);
          transaction.set(docRef, data, { merge });
        },
        update: <D extends DocumentData>(collectionName: string, id: string, data: Partial<D>) => {
          const docRef = doc(db, collectionName, id);
          transaction.update(docRef, data as UpdateData<D>);
        },
        delete: (collectionName: string, id: string) => {
          const docRef = doc(db, collectionName, id);
          transaction.delete(docRef);
        },
      };

      return await updateFunction(handler);
    });
  } catch (error) {
    throw normalizeError(error);
  }
}

