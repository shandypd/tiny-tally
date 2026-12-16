// Minimal IndexedDB wrapper. All log entries live in one store.

const STORE = 'events';

export function openDb(name = 'tiny-tally') {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE, { keyPath: 'id' }).createIndex('start', 'start');
    };
    req.onsuccess = () => resolve(wrap(req.result));
    req.onerror = () => reject(req.error);
  });
}

function wrap(db) {
  return {
    /** Every entry, oldest first. */
    all() {
      return new Promise((resolve, reject) => {
        const req = db.transaction(STORE).objectStore(STORE).index('start').getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    },
    /** Writes and deletes in one transaction: either all of it is saved or none. */
    apply({ put = [], del = [] }) {
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.oncomplete = () => resolve();
        tx.onerror = tx.onabort = () => reject(tx.error);
        const store = tx.objectStore(STORE);
        del.forEach((id) => store.delete(id));
        put.forEach((e) => store.put(e));
      });
    },
    close: () => db.close(),
  };
}
