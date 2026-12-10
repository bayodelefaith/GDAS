/**
 * The phone's own storage for field mode (D37): IndexedDB, which keeps photos as they are and survives the browser
 * being closed. Two stores: `outbox` (entries waiting to be sent, keyed by id) and `kv` (the saved profile and the
 * saved copy of the pages' data). Where IndexedDB is missing (tests, a private window that refuses it) everything is
 * kept in memory instead, so the app still works, only without surviving a reload.
 */

const DB_NAME = 'gdas-field';
const DB_VERSION = 1;
export type StoreName = 'outbox' | 'kv';

export interface FieldStore {
  get<T>(store: StoreName, key: string): Promise<T | undefined>;
  all<T>(store: StoreName): Promise<T[]>;
  put(store: StoreName, key: string, value: unknown): Promise<void>;
  delete(store: StoreName, key: string): Promise<void>;
  clear(store: StoreName): Promise<void>;
}

function memoryStore(): FieldStore {
  const data: Record<StoreName, Map<string, unknown>> = { outbox: new Map(), kv: new Map() };
  return {
    get: async <T>(s: StoreName, k: string) => data[s].get(k) as T | undefined,
    all: async <T>(s: StoreName) => [...data[s].values()] as T[],
    put: async (s, k, v) => void data[s].set(k, v),
    delete: async (s, k) => void data[s].delete(k),
    clear: async (s) => data[s].clear(),
  };
}

function idbStore(idb: IDBFactory): FieldStore {
  let opening: Promise<IDBDatabase> | null = null;
  const open = () =>
    (opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = idb.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox');
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        opening = null;
        reject(req.error ?? new Error('The phone storage could not be opened.'));
      };
    }));
  const run = async <T>(
    s: StoreName,
    mode: IDBTransactionMode,
    fn: (os: IDBObjectStore) => IDBRequest,
  ): Promise<T> => {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(s, mode);
      const req = fn(tx.objectStore(s));
      tx.oncomplete = () => resolve(req.result as T);
      tx.onerror = () => reject(tx.error ?? new Error('The phone storage refused the change.'));
      tx.onabort = () => reject(tx.error ?? new Error('The phone storage is full.'));
    });
  };
  return {
    get: (s, k) => run(s, 'readonly', (os) => os.get(k)),
    all: (s) => run(s, 'readonly', (os) => os.getAll()),
    put: (s, k, v) => run(s, 'readwrite', (os) => os.put(v, k)),
    delete: (s, k) => run(s, 'readwrite', (os) => os.delete(k)),
    clear: (s) => run(s, 'readwrite', (os) => os.clear()),
  };
}

let store: FieldStore | null = null;

/** The store in use. IndexedDB when the browser has it, memory otherwise. */
export function fieldStore(): FieldStore {
  if (!store)
    store =
      typeof indexedDB !== 'undefined' && indexedDB !== null
        ? withFallback(idbStore(indexedDB))
        : memoryStore();
  return store;
}

/** For tests: start from empty. */
export function resetFieldStore(next?: FieldStore): void {
  store = next ?? memoryStore();
}

/** If IndexedDB fails on first use (some private windows), carry on in memory rather than lose the work. */
function withFallback(primary: FieldStore): FieldStore {
  let active: FieldStore = primary;
  let checked = false;
  const guard =
    <A extends unknown[], R>(fn: (s: FieldStore) => (...a: A) => Promise<R>) =>
    async (...a: A): Promise<R> => {
      try {
        const r = await fn(active)(...a);
        checked = true;
        return r;
      } catch (e) {
        if (checked) throw e;
        checked = true;
        active = memoryStore();
        return fn(active)(...a);
      }
    };
  return {
    get: guard((s) => s.get.bind(s)) as FieldStore['get'],
    all: guard((s) => s.all.bind(s)) as FieldStore['all'],
    put: guard((s) => s.put.bind(s)),
    delete: guard((s) => s.delete.bind(s)),
    clear: guard((s) => s.clear.bind(s)),
  };
}
