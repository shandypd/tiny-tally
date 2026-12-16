// Minimal IndexedDB wrapper. All log entries live in one store.

const STORE = 'events';

function connect(name) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE, { keyPath: 'id' }).createIndex('start', 'start');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function openDb(name = 'tiny-tally') {
  let conn = await connect(name);

  // Phones can drop the connection while the app is in the background, so a failed
  // operation is tried once more on a new one. Repeating these operations is harmless.
  async function retrying(operation) {
    try {
      return await operation(conn);
    } catch {
      conn.close();
      conn = await connect(name);
      return operation(conn);
    }
  }

  return {
    /** Every entry, oldest first. */
    all: () => retrying((db) => new Promise((resolve, reject) => {
      const req = db.transaction(STORE).objectStore(STORE).index('start').getAll();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    })),
    /** Writes and deletes in one transaction: either all of it is saved or none. */
    apply: ({ put = [], del = [] }) => retrying((db) => new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error);
      const store = tx.objectStore(STORE);
      del.forEach((id) => store.delete(id));
      put.forEach((e) => store.put(e));
    })),
    close: () => conn.close(),
  };
}
