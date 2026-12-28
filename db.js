// IndexedDB wrapper. Stores: playlists, audio (blobs), kv (settings, position).
let dbp;
const open = () => dbp ||= new Promise((res, rej) => {
  const r = indexedDB.open('sada-player', 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore('playlists', { keyPath: 'id' });
    r.result.createObjectStore('audio', { keyPath: 'id' });
    r.result.createObjectStore('kv');
  };
  r.onsuccess = () => res(r.result);
  r.onerror = () => { dbp = null; rej(r.error); };
});
async function run(store, mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => res(req?.result);
    t.onabort = t.onerror = () => rej(t.error || new Error('Storage error'));
  });
}
export const get = (s, k) => run(s, 'readonly', o => o.get(k));
export const all = s => run(s, 'readonly', o => o.getAll());
export const keys = s => run(s, 'readonly', o => o.getAllKeys());
export const put = (s, v, k) => run(s, 'readwrite', o => o.put(v, k));
export const del = (s, k) => run(s, 'readwrite', o => o.delete(k));
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
