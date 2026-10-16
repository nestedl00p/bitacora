import { memoryStore, type QueuedReport, type ReportStore } from "./queue";

const DB_NAME = "bitacora-qr";
const STORE = "reports";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function run<T>(db: IDBDatabase, mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = op(tx.objectStore(STORE));
    // Resolve on commit, so a write is on disk before the report is sent.
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/**
 * The device's report queue in IndexedDB (photos are stored as Blobs). Falls back to memory
 * when IndexedDB can't be opened; `durable` says which one you got.
 */
export async function deviceStore(): Promise<{ store: ReportStore; durable: boolean }> {
  try {
    const db = await openDb();
    return {
      durable: true,
      store: {
        all: () => run<QueuedReport[]>(db, "readonly", (s) => s.getAll() as IDBRequest<QueuedReport[]>),
        put: async (r) => void (await run(db, "readwrite", (s) => s.put(r))),
        remove: async (id) => void (await run(db, "readwrite", (s) => s.delete(id))),
      },
    };
  } catch {
    return { store: memoryStore(), durable: false };
  }
}
