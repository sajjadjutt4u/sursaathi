// Practice history. Always kept on the device (IndexedDB), so it works offline.
// With cloud save on (cloud.js) every session also goes to the private GitHub repo.
// When the app is opened from the Mac's server.py, sessions are also written to disk.
import { pushSession } from './cloud.js';

let server = false;
let dbp = null;

export async function detectServer() {
  if (!['localhost', '127.0.0.1'].includes(location.hostname)) return (server = false); // only the Mac server
  try {
    const r = await fetch('api/ping', { cache: 'no-store' });
    server = r.ok && (await r.text()).includes('sursaathi');
  } catch { server = false; }
  return server;
}
export const hasServer = () => server;

function db() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const rq = indexedDB.open('sursaathi', 1);
    rq.onupgradeneeded = () => rq.result.createObjectStore('sessions', { keyPath: 'id' });
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
  return dbp;
}
async function idbPut(obj) {
  const d = await db();
  return new Promise((res, rej) => {
    const tx = d.transaction('sessions', 'readwrite');
    tx.objectStore('sessions').put(obj);
    tx.oncomplete = res;
    tx.onerror = () => rej(tx.error);
  });
}
export async function getSession(id) {
  const d = await db();
  return new Promise((res) => {
    const rq = d.transaction('sessions').objectStore('sessions').get(id);
    rq.onsuccess = () => res(rq.result || null);
    rq.onerror = () => res(null);
  });
}
export async function allSessions() {
  const d = await db();
  return new Promise((res, rej) => {
    const rq = d.transaction('sessions').objectStore('sessions').getAll();
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
}

export async function saveSession(s) {
  let local = false, disk = false, cloud = false;
  try { await idbPut(s); local = true; } catch (e) { console.warn('IndexedDB save failed', e); }
  try { cloud = await pushSession(s); } catch { cloud = false; }
  if (server) {
    try {
      const r = await fetch('api/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(s) });
      disk = r.ok;
    } catch { disk = false; }
  }
  return { local, disk, cloud };
}

export async function saveAudio(blob, name) {
  if (!server || !blob || !blob.size) return false;
  try {
    const r = await fetch('api/audio?name=' + encodeURIComponent(name), { method: 'POST', headers: { 'Content-Type': blob.type || 'application/octet-stream' }, body: blob });
    return r.ok;
  } catch { return false; }
}

// one JSON file with every session: send this to Claude from the phone
export async function exportAll() {
  const all = await allSessions();
  const blob = new Blob([JSON.stringify({ app: 'SurSaathi', exported: new Date().toISOString(), sessions: all })], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `sursaathi-practice-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  return all.length;
}
