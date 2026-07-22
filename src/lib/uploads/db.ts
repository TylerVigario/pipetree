/**
 * IndexedDB persistence layer for the upload queue.
 *
 * One database (`pipetree-uploads`) with one object store (`uploadQueue`)
 * keyed by `localId`. Each row carries the file Blob inline so a page
 * reload can resume an in-flight upload without re-prompting the user
 * for the file. Chrome / Safari / Firefox all persist Blob values in
 * IDB across reloads on mobile.
 *
 * See docs/platform/resumable-uploads.md "Queue (IndexedDB)".
 */

import type { UploadQueueItem } from "./types";

const DB_NAME = "pipetree-uploads";
const DB_VERSION = 1;
const STORE = "uploadQueue";

let dbPromise: Promise<IDBDatabase> | null = null;

function getDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB unavailable"));
  }
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: "localId" });
        store.createIndex("status", "status", { unique: false });
        store.createIndex("submissionId", "submissionId", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
  });
  return dbPromise;
}

function tx<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T> | Promise<T>,
): Promise<T> {
  return getDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(STORE, mode);
        const store = transaction.objectStore(STORE);
        const result = fn(store);
        if (result instanceof IDBRequest) {
          result.onsuccess = () => resolve(result.result);
          result.onerror = () => reject(result.error ?? new Error("IndexedDB request failed"));
        } else {
          // Promise-returning callbacks settle independently; the tx
          // commits when its outermost request finishes.
          result.then(resolve, reject);
        }
      }),
  );
}

export async function putItem(item: UploadQueueItem): Promise<void> {
  await tx<IDBValidKey>("readwrite", (s) => s.put(item));
}

export async function getItem(localId: string): Promise<UploadQueueItem | null> {
  const r = await tx<UploadQueueItem | undefined>("readonly", (s) => s.get(localId));
  return r ?? null;
}

export async function deleteItem(localId: string): Promise<void> {
  await tx<undefined>("readwrite", (s) => s.delete(localId));
}

export async function listItems(): Promise<UploadQueueItem[]> {
  const r = await tx<UploadQueueItem[]>("readonly", (s) => s.getAll());
  return r ?? [];
}

export async function listBySubmission(submissionId: number): Promise<UploadQueueItem[]> {
  return getDb().then(
    (db) =>
      new Promise<UploadQueueItem[]>((resolve, reject) => {
        const t = db.transaction(STORE, "readonly");
        const idx = t.objectStore(STORE).index("submissionId");
        const req = idx.getAll(IDBKeyRange.only(submissionId));
        req.onsuccess = () => resolve((req.result as UploadQueueItem[]) ?? []);
        req.onerror = () => reject(req.error ?? new Error("IndexedDB index lookup failed"));
      }),
  );
}
