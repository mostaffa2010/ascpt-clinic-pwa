import {
  doc,
  collection,
  query,
  onSnapshot,
  type QueryConstraint,
} from 'firebase/firestore';
import { getFirestoreInstance } from './client';
import { normalizeError, type AppError } from '../errors/AppError';

export type Unsubscribe = () => void;

/**
 * Generic Realtime Infrastructure Adapter
 *
 * Provides generic subscription primitives over Firestore onSnapshot listeners.
 * Contains ZERO feature or domain logic. All callback errors are normalized to AppError.
 */

export function subscribeToDocument<T>(
  collectionName: string,
  id: string,
  onData: (data: T | null) => void,
  onError?: (error: AppError) => void
): Unsubscribe {
  try {
    const db = getFirestoreInstance();
    const docRef = doc(db, collectionName, id);

    return onSnapshot(
      docRef,
      (snapshot) => {
        if (!snapshot.exists()) {
          onData(null);
          return;
        }
        onData({ id: snapshot.id, ...(snapshot.data() as object) } as T);
      },
      (error) => {
        const normalized = normalizeError(error);
        if (onError) {
          onError(normalized);
        } else {
          console.error(`[realtimeAdapter] Error on document ${collectionName}/${id}:`, normalized);
        }
      }
    );
  } catch (error) {
    const normalized = normalizeError(error);
    if (onError) {
      onError(normalized);
    }
    return () => {};
  }
}

export function subscribeToQuery<T>(
  collectionName: string,
  constraints: QueryConstraint[],
  onData: (data: T[]) => void,
  onError?: (error: AppError) => void
): Unsubscribe {
  try {
    const db = getFirestoreInstance();
    const colRef = collection(db, collectionName);
    const q = query(colRef, ...constraints);

    return onSnapshot(
      q,
      (snapshot) => {
        const items = snapshot.docs.map(
          (d) => ({ id: d.id, ...(d.data() as object) } as T)
        );
        onData(items);
      },
      (error) => {
        const normalized = normalizeError(error);
        if (onError) {
          onError(normalized);
        } else {
          console.error(`[realtimeAdapter] Error on query ${collectionName}:`, normalized);
        }
      }
    );
  } catch (error) {
    const normalized = normalizeError(error);
    if (onError) {
      onError(normalized);
    }
    return () => {};
  }
}
