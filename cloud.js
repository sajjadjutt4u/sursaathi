// Cloud save on GitHub: every practice session and the progress (mastered lessons, Sa,
// range) go to a PRIVATE repository through the GitHub API, so the Mac and the iPhone
// share one progress and Claude can analyse all practice.
// The token is typed by the owner on each device and kept only in that device's storage.
// Use a fine-grained token limited to the one private repo, permission "Contents: read and write".

const LS_CFG = 'sursaathi.cloud';
const LS_PENDING = 'sursaathi.pending';
export const DEFAULT_REPO = 'sajjadjutt4u/sursaathi-progress';

export function cloudConfig() {
  try { return JSON.parse(localStorage.getItem(LS_CFG) || 'null'); } catch { return null; }
}
export function setCloudConfig(cfg) {
  if (cfg) localStorage.setItem(LS_CFG, JSON.stringify(cfg)); else localStorage.removeItem(LS_CFG);
}

const b64 = (str) => {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
const unb64 = (b) => new TextDecoder().decode(Uint8Array.from(atob(b.replace(/\s/g, '')), (c) => c.charCodeAt(0)));

function headers(cfg, json) {
  const h = { Authorization: `Bearer ${cfg.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  if (json) h['Content-Type'] = 'application/json';
  return h;
}
async function getFile(cfg, path) {
  const r = await fetch(`https://api.github.com/repos/${cfg.repo}/contents/${path}?t=${Date.now()}`, { headers: headers(cfg), cache: 'no-store' });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`GitHub ${r.status}`);
  const j = await r.json();
  return { sha: j.sha, text: unb64(j.content) };
}
async function putFile(cfg, path, text, message, sha) {
  const r = await fetch(`https://api.github.com/repos/${cfg.repo}/contents/${path}`, {
    method: 'PUT', headers: headers(cfg, true), body: JSON.stringify({ message, content: b64(text), ...(sha ? { sha } : {}) }),
  });
  return r;
}

// check that the repo exists, is private, and the token can write
export async function cloudTest(cfg) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(cfg.repo || '')) throw new Error('Repository must look like owner/name');
  if (!cfg.token || cfg.token.length < 20) throw new Error('Paste the whole token');
  let r;
  try { r = await fetch(`https://api.github.com/repos/${cfg.repo}`, { headers: headers(cfg), cache: 'no-store' }); }
  catch { throw new Error('No internet connection'); }
  if (r.status === 401) throw new Error('Token is wrong or expired');
  if (r.status === 404) throw new Error('Repository not found, or the token has no access to it');
  if (!r.ok) throw new Error(`GitHub error ${r.status}`);
  const j = await r.json();
  if (!j.private) throw new Error('This repository is public. Use the private progress repository.');
  if (j.permissions && j.permissions.push === false) throw new Error('Token cannot write: give it "Contents: Read and write"');
  return true;
}

// ---------- sessions ----------
const pending = () => { try { return JSON.parse(localStorage.getItem(LS_PENDING) || '[]'); } catch { return []; } };
const setPending = (ids) => localStorage.setItem(LS_PENDING, JSON.stringify([...new Set(ids)]));

export async function pushSession(session) {
  const cfg = cloudConfig();
  if (!cfg || session.demo) return false;
  const path = `sessions/${session.id.slice(0, 10)}/${session.id}.json`;
  try {
    const r = await putFile(cfg, path, JSON.stringify(session, null, 1), `practice ${session.id}`);
    if (r.ok || r.status === 422) { setPending(pending().filter((x) => x !== session.id)); return true; } // 422 = already there
    throw new Error(`GitHub ${r.status}`);
  } catch {
    setPending([...pending(), session.id]);
    return false;
  }
}
export async function flushPending(getSession) {
  const ids = pending();
  let sent = 0;
  for (const id of ids) {
    const s = await getSession(id);
    if (!s) { setPending(pending().filter((x) => x !== id)); continue; }
    if (await pushSession(s)) sent++; else break; // still offline
  }
  return { sent, left: pending().length };
}
export const pendingCount = () => pending().length;

// ---------- progress (merged, so two devices never lose each other's work) ----------
const later = (a, b) => ((a?.date || '') >= (b?.date || '') ? a : b);
export function mergeProgress(a = {}, b = {}) {
  const out = {};
  for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[id], y = b[id];
    if (!x || !y) { out[id] = { ...(x || y) }; continue; }
    const m = { ...later(x, y) };
    for (const k of ['best', 'testBest', 'runs', 'tests']) {
      if (x[k] != null || y[k] != null) m[k] = Math.max(x[k] ?? -Infinity, y[k] ?? -Infinity);
    }
    if (x.mastered || y.mastered) {
      m.mastered = true;
      m.masteredDate = [x.masteredDate, y.masteredDate].filter(Boolean).sort()[0];
    }
    if (id === 'range') {
      m.bestLow = Math.min(x.bestLow ?? Infinity, y.bestLow ?? Infinity);
      m.bestHigh = Math.max(x.bestHigh ?? -Infinity, y.bestHigh ?? -Infinity);
    }
    out[id] = m;
  }
  return out;
}

// pull remote progress, merge with local, push the merged result back
export async function syncProgress(local, settings) {
  const cfg = cloudConfig();
  if (!cfg) return null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const f = await getFile(cfg, 'progress.json');
    const remote = f ? JSON.parse(f.text) : { progress: {}, settings: {} };
    const progress = mergeProgress(local, remote.progress || {});
    const rs = remote.settings || {};
    const merged = {
      saMidi: settings.saMidi ?? rs.saMidi ?? null,
      rangeLow: progress.range?.lastLow ?? settings.rangeLow ?? rs.rangeLow ?? null,
      rangeHigh: progress.range?.lastHigh ?? settings.rangeHigh ?? rs.rangeHigh ?? null,
    };
    const body = { app: 'SurSaathi', updated: new Date().toISOString(), settings: merged, progress };
    const r = await putFile(cfg, 'progress.json', JSON.stringify(body, null, 1), 'progress update', f?.sha);
    if (r.ok) return { progress, settings: merged };
    if (r.status !== 409 && r.status !== 422) throw new Error(`GitHub ${r.status}`); // conflict: another device just saved; retry
  }
  throw new Error('GitHub busy, try again');
}
