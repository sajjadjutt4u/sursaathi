// SurSaathi main app: audio setup, live meter, pitch graph, lesson runner.
import { midiToFreq, freqToMidi, westName, harmoniumName, swarHTML, swarText, swarParts, mod12, SHUDDH, parseNote, tokOf } from './swar.js';
import { Synth } from './synth.js';
import { LESSONS, PATH, layoutPhrase, practiceItems } from './lessons.js';
import { TOL, PASS, STAR, median, centsFromSa, gradeOf, scorePhrase, scoreHold, phraseTips, lessonSummary, markStretch } from './scoring.js';
import { detectServer, hasServer, saveSession, saveAudio, exportAll, getSession } from './store.js';
import { cloudConfig, setCloudConfig, cloudTest, syncProgress, flushPending, pendingCount, DEFAULT_REPO } from './cloud.js';
import { initHarmonium } from './harmonium.js';

const P = new URLSearchParams(location.search);
const DEMO = P.has('demo');   // a hidden synthetic "student" sings instead of the mic (for testing)
const MUTE = P.has('mute');   // no sound out (for testing)
const $ = (s) => document.querySelector(s);
const VERSION = 2;

// ---------------- settings & progress ----------------
const LS_SET = 'sursaathi.settings', LS_PROG = 'sursaathi.progress';
const settings = { saMidi: null, tol: 'beginner', headphones: true, droneVol: 0.5, voiceVol: 0.7, speed: 1,
  ...JSON.parse(localStorage.getItem(LS_SET) || '{}') };
const progress = JSON.parse(localStorage.getItem(LS_PROG) || '{}');
const saveSettings = () => localStorage.setItem(LS_SET, JSON.stringify(settings));
const saveProgress = () => { localStorage.setItem(LS_PROG, JSON.stringify(progress)); scheduleCloudSync(); };
const saHz = () => midiToFreq(settings.saMidi ?? 50);
// Test accuracy gets stricter every week, toward the professional ±7 cents.
const TEST_TOL = { 1: { g: 20, y: 40 }, 2: { g: 15, y: 30 }, 3: { g: 12, y: 25 }, 4: { g: 10, y: 20 } };
let activeTol = null; // set while a test runs
const tol = () => activeTol ?? TOL[settings.tol];
const testTolFor = (lessonId) => TEST_TOL[(LESSONS.find((x) => x.id === lessonId) || {}).week] || TEST_TOL[4];

// ---------------- audio ----------------
let ctx = null, synth = null, worklet = null, micStream = null, studentBus = null;
let recorder = null, recChunks = [];
const frames = [];
const MAXF = 94 * 180;
let recentMidi = [], lastVoicedT = -1, level = 0;
const GATE_RMS = 0.006, GATE_CLAR = 0.75;

async function initAudio() {
  if (ctx) { if (ctx.state !== 'running') await ctx.resume(); return; }
  ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
  await ctx.audioWorklet.addModule('pitch-worklet.js');
  synth = new Synth(ctx);
  synth.setMuted(MUTE);
  synth.setDroneVolume(settings.droneVol);
  synth.setVoiceVolume(settings.voiceVol);
  synth.setSa(saHz());
  worklet = new AudioWorkletNode(ctx, 'pitch-processor', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
  const sink = ctx.createGain();
  sink.gain.value = 0;
  worklet.connect(sink).connect(ctx.destination); // keeps the worklet running, silent
  worklet.port.onmessage = (e) => onFrame(e.data);
  if (DEMO) {
    studentBus = ctx.createGain();
    studentBus.connect(worklet);
  } else {
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
    });
    ctx.createMediaStreamSource(micStream).connect(worklet);
  }
  if (ctx.state !== 'running') await ctx.resume();
  const mic = $('#micStatus');
  mic.textContent = DEMO ? 'Demo voice' : 'Mic on';
  mic.className = 'mic on';
}

function onFrame(d) {
  const v = d.f0 > 0 && d.c >= GATE_CLAR && d.rms >= GATE_RMS;
  frames.push({ t: d.t, f0: d.f0, c: d.c, rms: d.rms, v });
  if (frames.length > MAXF + 2000) frames.splice(0, frames.length - MAXF);
  level = Math.max(level * 0.85, Math.min(1, d.rms * 8));
  if (v) {
    if (d.t - lastVoicedT > 0.2) recentMidi = [];
    recentMidi.push(freqToMidi(d.f0));
    if (recentMidi.length > 5) recentMidi.shift();
    lastVoicedT = d.t;
  }
}

function startRec() {
  if (DEMO || !micStream || !hasServer() || !window.MediaRecorder) return;
  try {
    recChunks = [];
    recorder = new MediaRecorder(micStream);
    recorder.ondataavailable = (e) => e.data.size && recChunks.push(e.data);
    recorder.start();
  } catch { recorder = null; }
}
function stopRec() {
  return new Promise((res) => {
    if (!recorder || recorder.state === 'inactive') return res(null);
    recorder.onstop = () => res(new Blob(recChunks, { type: recorder.mimeType }));
    recorder.stop();
  });
}

// demo student: sings the target with human-like errors into the detector only
function demoSing(notes, t0, bias = -6, spread = 18) {
  if (!DEMO) return;
  const cents = notes.map(() => bias + (Math.random() + Math.random() + Math.random() - 1.5) * spread);
  synth.playPhrase(notes, t0, saHz(), { dest: studentBus, cents, lag: 0.07 });
}

// ---------------- run control ----------------
class Cancelled extends Error {}
let run = null;          // {cancelled, onCancel}
let choiceResolve = null, autoTimer = null;

function waitUntil(t) {
  return new Promise((res, rej) => {
    const chk = () => {
      if (!run || run.cancelled) return rej(new Cancelled());
      if (ctx.currentTime >= t) return res();
      setTimeout(chk, 15);
    };
    chk();
  });
}
function askChoice(passed, strict = false) {
  $('#againBtn').disabled = strict; // tests: one try per question
  $('#nextBtn').disabled = false;
  return new Promise((res, rej) => {
    choiceResolve = res;
    run.onCancel = () => rej(new Cancelled());
    if (strict) {
      setStatus('Next question in 2…', 'result');
      autoTimer = setTimeout(() => choose('next'), 2200);
    } else if (passed) {
      let n = 3;
      const step = () => {
        if (!choiceResolve) return;
        if (n === 0) return choose('next');
        setStatus(`Good! Next in ${n}…  (R = again)`, 'result');
        n--;
        autoTimer = setTimeout(step, 1000);
      };
      step();
    } else {
      setStatus('Try again (R) or move on (Space)', 'result');
    }
  });
}
function choose(c) {
  if (!choiceResolve) return;
  clearTimeout(autoTimer);
  const r = choiceResolve;
  choiceResolve = null;
  $('#againBtn').disabled = true;
  $('#nextBtn').disabled = true;
  r(c);
}
function stopRun() {
  if (!run) return;
  run.cancelled = true;
  clearTimeout(autoTimer);
  choiceResolve = null;
  const cancel = run.onCancel; // waiting for a choice or a quiz answer
  run.onCancel = null;
  if (cancel) cancel();
}

// ---------------- UI helpers ----------------
let current = LESSONS[0];
let view = { kind: 'free' };
const UNLOCK_ALL = P.has('unlock'); // testing only

function setStatus(text, cls = 'idle') {
  const s = $('#status');
  s.textContent = text;
  s.className = 'status ' + cls;
}
function saLabel(m) { return `${westName(m)} (${harmoniumName(m)})`; }
function updateSaBadge() {
  $('#saBadge').textContent = settings.saMidi == null ? 'Sa: not set' : `Sa = ${saLabel(settings.saMidi)}`;
}
const mastered = (id) => !!progress[id]?.mastered;
function lockedBy(L) { // the lesson that must be mastered first, or null
  if (UNLOCK_ALL || L.week === 0) return null;
  const i = PATH.indexOf(L);
  for (let k = 0; k < i; k++) if (!mastered(PATH[k].id)) return PATH[k];
  return null;
}
const masteredWithTests = () => PATH.filter((L) => L.test && mastered(L.id));
const rangeRel = () => (settings.rangeLow != null && settings.rangeHigh != null && settings.saMidi != null
  ? { lo: settings.rangeLow - settings.saMidi, hi: settings.rangeHigh - settings.saMidi } : null);

function renderLessonList() {
  const nav = $('#lessonList');
  nav.innerHTML = '';
  const groups = { 0: 'Tools', 1: 'Week 1 — foundation', 2: 'Week 2 — full scale', 3: 'Week 3 — ear & komal swars', 4: 'Week 4 — expression & breath' };
  let wk = -1;
  for (const L of LESSONS) {
    if (L.week !== wk) {
      wk = L.week;
      const h = document.createElement('h4');
      h.textContent = groups[wk] || `Week ${wk}`;
      nav.appendChild(h);
    }
    const b = document.createElement('button');
    const lock = lockedBy(L);
    b.className = 'item' + (L === current ? ' active' : '') + (lock ? ' locked' : '');
    const p = progress[L.id] || {};
    let badge = '';
    if (lock) badge = '🔒';
    else if (p.mastered) badge = `⭐ ${p.testBest ?? ''}`;
    else if (p.testLast != null) badge = `test ${p.testLast}`;
    else if (p.best != null) badge = `${p.best}`;
    if (L.id === 'range' && progress.range) badge = `${progress.range.lastSpan} steps`;
    if (L.id === 'mix' && progress.mix) badge = `${progress.mix.last}`;
    b.innerHTML = `<span>${L.title}</span><span class="b ${p.mastered ? 'pass' : ''}">${badge}</span>`;
    b.onclick = () => { if (run) return; selectLesson(L); };
    nav.appendChild(b);
  }
}

function notationHTML(phrases) {
  return phrases.map((ph) => `<div class="row">${ph.split(/\s+/).map((t) => (t === '-' ? '<span style="opacity:.5">—</span>'
    : (t.startsWith('~') ? '<span style="opacity:.7">⌒</span>' : '') + swarHTML(parseNote(t.replace('~', ''))))).join(' ')}</div>`).join('');
}

function selectLesson(L) {
  current = L;
  $('#lTitle').textContent = L.title;
  $('#lWhy').textContent = L.why;
  $('#lHow').textContent = L.how;
  $('#lHow').style.display = L.how ? '' : 'none';
  $('#lExtra').innerHTML = '';
  $('#quizBox').innerHTML = '';
  $('#results').classList.add('hidden');
  $('#scoreBox').innerHTML = '';
  const lock = lockedBy(L);
  const sb = $('#startBtn'), tb = $('#testBtn');
  sb.style.display = ['setup', 'info'].includes(L.type) ? 'none' : '';
  tb.style.display = L.test ? '' : 'none';
  $('#stopBtn').style.display = L.type === 'info' ? 'none' : '';
  $('#againBtn').style.display = $('#nextBtn').style.display = ['setup', 'info', 'free'].includes(L.type) ? 'none' : '';
  sb.disabled = !!lock;
  tb.disabled = !!lock;
  $('.live').style.display = L.type === 'info' || L.type === 'quiz' ? 'none' : '';
  const p = progress[L.id] || {};
  let extra = '';
  if (lock) extra += `<div class="row lockmsg">🔒 Locked. First master <b>${lock.title}</b> (pass its test with ${STAR}+).</div>`;
  if (L.type === 'info') extra += `<div class="guide">${L.html}</div>`;
  if (L.type === 'call' || L.type === 'hold') extra += `<div class="row"><b>Practice notation:</b></div>` + notationHTML(L.type === 'call' ? L.phrases : [L.notes.join(' ')]);
  if (L.type === 'range') {
    const r = progress.range;
    extra += r ? `<div class="row">Last time: <b>${westName(r.lastLow)} – ${westName(r.lastHigh)}</b> (${r.lastSpan} half steps). Best ever: ${westName(r.bestLow)} – ${westName(r.bestHigh)}.</div>`
      : '<div class="row">Not measured yet.</div>';
  }
  if (L.type === 'mix') {
    const ms = masteredWithTests();
    extra += ms.length ? `<div class="row">Mixes questions from: ${ms.map((x) => x.title.replace(/^\d+\.\s*/, '')).join(', ')}</div>`
      : '<div class="row lockmsg">Master at least one lesson first (pass its test).</div>';
    sb.disabled = !ms.length;
  }
  if (L.test && !lock) {
    extra += `<div class="row testinfo">${p.mastered ? `⭐ Mastered (best test ${p.testBest}). You can still practise or retake the test.`
      : `When ready, press <b>Take test</b>. New questions every time. ${STAR}+ with at most 1 red swar in 10 = mastered, next lesson unlocks. Test accuracy: green within ±${(TEST_TOL[L.week] || TEST_TOL[4]).g} cents.${p.testLast != null ? ` Last test: ${p.testLast}.` : ''}`}</div>`;
  }
  $('#lExtra').innerHTML = extra;
  if (L.type === 'setup' && !lock) renderSetup();
  sb.innerHTML = L.type === 'mix' ? 'Start daily test' : L.type === 'range' ? 'Start range test' : 'Practice<span class="kb"> (Space)</span>';
  view = { kind: 'free' };
  setStatus(lock ? 'Locked' : 'Ready', 'idle');
  renderLessonList();
}

// ---------------- live meter ----------------
function updateMeter() {
  const big = $('#bigSwar'), sub = $('#subNote'), needle = $('#needle'), ct = $('#centsText');
  $('#levelBar').style.width = Math.round(level * 100) + '%';
  level *= 0.97;
  const voiced = ctx && recentMidi.length && ctx.currentTime - lastVoicedT < 0.15;
  if (!voiced) {
    big.className = 'big none';
    needle.style.opacity = 0;
    ct.innerHTML = '&nbsp;';
    return;
  }
  const m = median(recentMidi);
  const hz = midiToFreq(m).toFixed(1);
  if (settings.saMidi == null) {
    const k = Math.round(m), cents = Math.round((m - k) * 100);
    big.textContent = westName(m);
    big.className = 'big ' + gradeOf(Math.abs(cents), tol());
    sub.textContent = `${hz} Hz · ${harmoniumName(m)}`;
    needle.style.left = 50 + Math.max(-50, Math.min(50, cents)) + '%';
    needle.style.opacity = 1;
    ct.textContent = '';
    return;
  }
  const rel = m - settings.saMidi, k = Math.round(rel), cents = Math.round((rel - k) * 100);
  const g = gradeOf(Math.abs(cents), tol());
  big.innerHTML = `${swarHTML(k)}<span class="bigwest">${westName(m)}</span>`;
  big.className = 'big ' + g;
  sub.textContent = `${swarText(k)} · ${westName(m)} · ${hz} Hz`;
  needle.style.left = 50 + Math.max(-50, Math.min(50, cents)) + '%';
  needle.style.opacity = 1;
  ct.textContent = Math.abs(cents) <= 3 ? 'perfect sur' : `${Math.abs(cents)} cents ${cents < 0 ? 'low — go up ↑' : 'high — go down ↓'}`;
  ct.style.color = g === 'good' ? 'var(--good)' : g === 'ok' ? 'var(--ok)' : 'var(--bad)';
}

// ---------------- pitch graph ----------------
const cv = $('#graph'), g2 = cv.getContext('2d');
let W = 0, H = 0;
function resize() {
  const r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  cv.width = Math.round(r.width * dpr);
  cv.height = Math.round(r.height * dpr);
  g2.setTransform(dpr, 0, 0, dpr, 0, 0);
  W = r.width; H = r.height;
}
window.addEventListener('resize', resize);
const COL = { good: '#22c55e', ok: '#eab308', bad: '#ef4444', miss: '#64748b', teach: '#60a5fa' };

function drawSwarLabel(semi, x, y, west) {
  g2.fillStyle = mod12(semi) === 0 ? '#f59e0b' : '#94a0b4';
  g2.font = '12px -apple-system, sans-serif';
  g2.textBaseline = 'middle';
  if (west) { g2.fillText(west, x, y); return; }
  const p = swarParts(semi);
  g2.fillText(p.name, x, y);
  const w = g2.measureText(p.name).width;
  if (p.komal) g2.fillRect(x, y + 7, w, 1.2);
  if (p.tivra) g2.fillRect(x + w / 2, y - 12, 1.2, 4);
  for (let i = 0; i < Math.abs(p.oct); i++) {
    g2.beginPath();
    g2.arc(x + w / 2 + (i - (Math.abs(p.oct) - 1) / 2) * 5, p.oct < 0 ? y + 10 : y - 10, 1.6, 0, 7);
    g2.fill();
  }
}

function draw() {
  if (!W) resize();
  g2.clearRect(0, 0, W, H);
  const west = settings.saMidi == null || view.western;
  const ref = settings.saMidi ?? 48;
  const lo = view.lo ?? -7, hi = view.hi ?? 14;
  const L = 64, R = 10, T = 12, B = 14;
  const ys = (s) => T + ((hi - s) / (hi - lo)) * (H - T - B);
  for (let s = Math.ceil(lo); s <= Math.floor(hi); s++) {
    const deg = mod12(s), y = ys(s), sh = SHUDDH.has(deg);
    g2.strokeStyle = deg === 0 ? '#5a4415' : sh ? '#2a3242' : '#1b212b';
    g2.setLineDash(sh ? [] : [3, 5]);
    g2.beginPath(); g2.moveTo(L, y); g2.lineTo(W - R, y); g2.stroke();
    if (west ? [0, 4, 7, 9].includes(mod12(ref + s)) : sh) {
      drawSwarLabel(s, 6, y, west ? westName(ref + s) : null);
      if (!west) { g2.fillStyle = '#5b6578'; g2.font = '10px -apple-system, sans-serif'; g2.fillText(westName(ref + s), 34, y); }
    }
  }
  g2.setLineDash([]);
  if (!ctx) return;
  const now = ctx.currentTime;

  let x0, x1;
  if (view.kind === 'lesson') { x0 = view.t0 - 0.4; x1 = view.t0 + view.total + 0.4; }
  else { x1 = now; x0 = now - 10; }
  const xs = (t) => L + ((t - x0) / (x1 - x0)) * (W - L - R);
  const tl = tol();

  if (view.kind === 'lesson') {
    const showTargets = !view.hideTargets || view.phase === 'result';
    view.notes.forEach((n, i) => {
      const xa = xs(view.t0 + n.start) + 1, xb = xs(view.t0 + n.start + n.dur) - 1;
      if (!showTargets) {
        g2.fillStyle = 'rgba(255,255,255,0.06)';
        g2.fillRect(xa, T, xb - xa, H - T - B);
        g2.fillStyle = '#64748b';
        g2.font = 'bold 18px sans-serif';
        g2.fillText('?', (xa + xb) / 2 - 5, H / 2);
        return;
      }
      const ya = ys(n.semi + tl.y / 100), yb = ys(n.semi - tl.y / 100);
      const gr = view.grades && view.grades[i];
      const c = view.phase === 'listen' ? COL.teach : gr ? COL[gr.grade] : '#cbd5e1';
      g2.globalAlpha = view.phase === 'listen' ? 0.28 : gr ? 0.3 : 0.12;
      g2.fillStyle = c;
      g2.fillRect(xa, ya, xb - xa, yb - ya);
      g2.globalAlpha = 0.9;
      g2.strokeStyle = c;
      g2.lineWidth = 2;
      g2.beginPath(); g2.moveTo(xa, ys(n.semi)); g2.lineTo(xb, ys(n.semi)); g2.stroke();
      g2.globalAlpha = 1;
      g2.fillStyle = c;
      // label: swar with komal/tivra/octave marks + real note name
      g2.font = 'bold 13px sans-serif';
      g2.textBaseline = 'middle';
      const p = swarParts(n.semi);
      const ly = ya - 9, lx = xa + 3, w = g2.measureText(p.name).width;
      g2.fillText(p.name, lx, ly);
      if (p.komal) g2.fillRect(lx, ly + 7, w, 1.5);
      if (p.tivra) g2.fillRect(lx + w / 2, ly - 12, 1.5, 5);
      if (p.oct) { g2.beginPath(); g2.arc(lx + w / 2, p.oct < 0 ? ly + 11 : ly - 11, 1.8, 0, 7); g2.fill(); }
      g2.font = '11px sans-serif';
      g2.globalAlpha = 0.75;
      g2.fillText(westName((settings.saMidi ?? 48) + n.semi), lx + w + 5, ly);
      g2.globalAlpha = 1;
    });
    if (view.phase !== 'result' && now >= x0 && now <= x1) {
      g2.strokeStyle = view.phase === 'listen' ? COL.teach : '#f59e0b';
      g2.lineWidth = 2;
      g2.beginPath(); g2.moveTo(xs(now), T); g2.lineTo(xs(now), H - B); g2.stroke();
    }
  }

  // the student's voice line
  const showVoice = view.kind !== 'lesson' || view.phase === 'sing' || view.phase === 'result';
  if (showVoice) {
    const fromT = view.kind === 'lesson' ? view.t0 - 0.3 : x0;
    const toT = view.kind === 'lesson' && view.phase === 'result' ? view.t0 + view.total + 0.4 : now;
    g2.lineWidth = 3;
    g2.lineCap = 'round';
    let prev = null;
    // binary search start
    let i = frames.length - 1;
    while (i > 0 && frames[i].t > fromT) i--;
    i = Math.max(0, i);
    for (; i < frames.length; i++) {
      const f = frames[i];
      if (f.t < fromT) continue;
      if (f.t > toT) break;
      if (!f.v) { prev = null; continue; }
      const s = freqToMidi(f.f0) - ref;
      let color = '#94a3b8';
      if (view.kind === 'lesson') {
        const rt = f.t - view.t0;
        const n = view.notes.find((q) => rt >= q.start && rt < q.start + q.dur);
        if (n) color = COL[gradeOf(Math.abs((s - n.semi) * 100), tl)];
      } else if (!west) {
        color = COL[gradeOf(Math.abs((s - Math.round(s)) * 100), tl)];
      }
      const p = [xs(f.t), ys(Math.max(lo - 0.5, Math.min(hi + 0.5, s)))];
      if (prev && f.t - prev.t < 0.06) {
        g2.strokeStyle = color;
        g2.beginPath(); g2.moveTo(prev.x, prev.y); g2.lineTo(p[0], p[1]); g2.stroke();
      }
      prev = { x: p[0], y: p[1], t: f.t };
    }
  }
}

function loop() {
  try { updateMeter(); draw(); } catch (e) { console.error(e); }
  requestAnimationFrame(loop);
}

// ---------------- results UI ----------------
function chipHTML(n, kind) {
  const val = n.grade === 'miss' ? 'no sound'
    : kind === 'hold' ? `${Math.round(n.inTune * 100)}% in sur`
    : n.octave ? 'octave off' : n.median === 0 ? 'exact' : `${n.median > 0 ? '+' : ''}${n.median}¢ ${n.median < 0 ? 'low' : 'high'}`;
  const stretch = n.stretch && (n.grade === 'miss' || n.grade === 'bad');
  return `<div class="chip ${stretch ? 'miss' : n.grade}">${swarHTML(n.semi)}<small>${stretch ? 'stretch' : val}</small></div>`;
}
function showResult(score, notes, tips, kind) {
  $('#results').classList.remove('hidden');
  const c = score == null ? 'var(--muted)' : score >= STAR ? 'var(--good)' : score >= PASS ? 'var(--ok)' : 'var(--bad)';
  $('#scoreBox').innerHTML = `<span style="color:${c}">${score ?? '—'}</span><small>${score == null ? 'stretch only' : 'score'}</small>`;
  $('#chips').innerHTML = notes.map((n) => chipHTML(n, kind)).join('');
  $('#tips').innerHTML = tips.map((t) => `<li>${t}</li>`).join('');
  $('#summary').innerHTML = '';
}

function compactTrack(seg, t0, hz) {
  const out = [];
  for (let i = 0; i < seg.length; i += 2) {
    const f = seg[i];
    out.push([+(f.t - t0).toFixed(3), f.v ? +centsFromSa(f.f0, hz).toFixed(1) : null, +f.c.toFixed(2), +f.rms.toFixed(4)]);
  }
  return out;
}
const pad = (n) => String(n).padStart(2, '0');
function stamp() {
  const d = new Date();
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`, iso: d.toISOString() };
}

// ---------------- one sung item (phrase or hold) ----------------
// item = {kind:'call'|'hold', notes, hide, demoCents, noRange}
async function doPhrase(item, label, attemptNo, sessionId) {
  const { kind, notes } = item;
  const beat = notes.length ? Math.min(...notes.map((n) => n.dur)) : 1;
  const total = notes[notes.length - 1].start + notes[notes.length - 1].dur;
  const semis = notes.map((n) => n.semi);
  const lo = Math.min(-3, Math.min(...semis) - 3), hi = Math.max(9, Math.max(...semis) + 3);
  $('#results').classList.add('hidden');

  // 1. listen
  const teach = kind === 'hold' ? [{ semi: notes[0].semi, start: 0, dur: 2, tok: notes[0].tok }] : notes;
  const teachTotal = teach[teach.length - 1].start + teach[teach.length - 1].dur;
  const tA = ctx.currentTime + 0.35;
  view = { kind: 'lesson', notes: teach, t0: tA, total: teachTotal, phase: 'listen', hideTargets: !!item.hide, lo, hi, grades: null };
  setStatus(`${label} — Listen 👂`, 'listen');
  synth.playPhrase(teach, tA, saHz());
  await waitUntil(tA + teachTotal + 0.25);

  // 2. count-in: two ticks
  const cb = Math.max(0.5, Math.min(0.9, beat));
  const t1 = ctx.currentTime + 0.1;
  synth.tick(t1, true);
  synth.tick(t1 + cb, false);
  const singStart = t1 + 2 * cb;
  view = { ...view, notes, t0: singStart, total, phase: 'count' };
  setStatus('Get ready… 2 · 1', 'count');
  if (!settings.headphones) synth.duckDrone(singStart - 0.1, singStart + total + 0.3);
  startRec();
  if (item.demoCents != null) demoSing(notes, singStart, item.demoCents, 5);
  else demoSing(notes, singStart, kind === 'hold' ? -4 : -6, kind === 'hold' ? 8 : 18);
  await waitUntil(singStart);

  // 3. sing
  view.phase = 'sing';
  setStatus('Your turn — sing! 🎤', 'sing');
  await waitUntil(singStart + total + 0.35);
  const blob = await stopRec();

  // 4. score
  const seg = frames.filter((f) => f.t >= singStart - 0.3 && f.t <= singStart + total + 0.35);
  const hz = saHz();
  const range = item.noRange ? null : rangeRel();
  let sc;
  if (kind === 'hold') {
    const r = markStretch(scoreHold(seg, notes[0], singStart, hz, tol()), range);
    sc = { notes: [r], score: r.stretch && (r.grade === 'miss' || r.grade === 'bad') ? null : r.score, late: false };
  } else sc = scorePhrase(seg, notes, singStart, hz, tol(), range);
  const tips = phraseTips(sc, kind, tol());
  view.phase = 'result';
  view.grades = sc.notes;
  view.hideTargets = false;
  showResult(sc.score, sc.notes, tips, kind);

  const id = `${sessionId}_${pad(attemptNo)}`;
  if (blob) saveAudio(blob, id);
  return {
    id, n: attemptNo, label, kind, beat: +beat.toFixed(3), score: sc.score, late: sc.late,
    phrase: notes.map((n) => (n.glide ? '~' : '') + n.tok).join(' '), notes: sc.notes, tips, track: compactTrack(seg, singStart, hz),
  };
}

// ---------------- one listening question ----------------
function quizTones(item) {
  const tones = [];
  let t = 0;
  for (const p of item.play) {
    if (p.semis) { p.semis.forEach((s) => tones.push({ semi: s, start: t, dur: p.dur, vol: 0.12 })); t += p.dur + 0.35; }
    if (p.arp) { p.arp.forEach((s) => { tones.push({ semi: s, start: t, dur: p.dur * 0.9, vol: 0.16 }); t += p.dur; }); t += 0.3; }
  }
  return tones;
}
async function doQuiz(item, label, attemptNo, sessionId) {
  $('#results').classList.add('hidden');
  view = { kind: 'free' };
  const box = $('#quizBox');
  const play = () => synth.playTones(quizTones(item), ctx.currentTime + 0.1, saHz());
  box.innerHTML = `<div class="q">${label}: ${item.prompt}</div><div class="qa">${item.choices.map((c) => `<button data-k="${c.key}">${c.label}${item.showWest ? ` · ${westName((settings.saMidi ?? 48) + parseNote(c.key))}` : ''}</button>`).join('')}<button class="replay">▶ Replay</button></div><div class="qres"></div>`;
  setStatus(`${label} — Listen and choose 👂`, 'listen');
  play();
  const chosen = await new Promise((res, rej) => {
    run.onCancel = () => rej(new Cancelled());
    box.querySelector('.replay').onclick = play;
    box.querySelectorAll('[data-k]').forEach((b) => { b.onclick = () => res(b.dataset.k); });
    if (DEMO) setTimeout(() => res(Math.random() < 0.85 ? item.answer : item.choices.find((c) => c.key !== item.answer).key), 1500);
  });
  run.onCancel = null;
  const ok = chosen === item.answer;
  const ans = item.choices.find((c) => c.key === item.answer).label + (item.showWest ? ` (${westName((settings.saMidi ?? 48) + parseNote(item.answer))})` : '');
  box.querySelectorAll('[data-k]').forEach((b) => {
    b.disabled = true;
    if (b.dataset.k === item.answer) b.classList.add('right');
    else if (b.dataset.k === chosen) b.classList.add('wrong');
  });
  box.querySelector('.qres').innerHTML = ok ? '✅ Correct!' : `❌ It was <b>${ans}</b>. Press ▶ Replay and listen again.`;
  return { id: `${sessionId}_${pad(attemptNo)}`, n: attemptNo, label, kind: 'quiz', score: ok ? 100 : 0, answer: item.answer, chosen, notes: [] };
}

// ---------------- lesson runners ----------------
function toRunItem(it, lessonId) {
  if (it.kind === 'quiz') return { ...it, lessonId };
  if (it.kind === 'hold') return { kind: 'hold', notes: layoutPhrase(it.tok, it.sec), lessonId };
  return { kind: 'call', notes: layoutPhrase(it.phrase, it.beat), hide: !!it.hide, lessonId };
}
const shuffleArr = (arr) => arr.map((x) => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);

async function runLesson(L, mode) {
  if (L.type === 'free') return runFree(L);
  if (L.type === 'range') return runRange(L);
  if (['setup', 'info'].includes(L.type)) return;
  if (settings.saMidi == null) {
    alert('First set your Sa (lesson 1). It takes one minute.');
    selectLesson(LESSONS.find((x) => x.type === 'setup'));
    return;
  }
  if (L.type === 'mix') mode = 'mix';
  const st = stamp();
  const sessionId = `${st.date}_${st.time}_${L.id}${mode === 'test' ? '_test' : ''}`;
  let items;
  if (mode === 'mix') {
    const pool = shuffleArr(masteredWithTests()).slice(0, 6);
    items = shuffleArr(pool.flatMap((x) => shuffleArr(x.test()).slice(0, pool.length < 4 ? 2 : 1).map((it) => toRunItem(it, x.id))));
  } else {
    items = (mode === 'test' ? L.test() : practiceItems(L, settings.speed)).map((it) => toRunItem(it, L.id));
  }
  const strict = mode !== 'practice';
  const attempts = [];
  const last = [];
  const t0 = performance.now();
  const name = mode === 'test' ? 'Test' : mode === 'mix' ? 'Daily test' : (L.type === 'hold' ? 'Swar' : L.type === 'quiz' ? 'Question' : 'Phrase');
  try {
    for (let i = 0; i < items.length; i++) {
      for (;;) {
        const label = `${name} ${i + 1}/${items.length}`;
        const it = items[i];
        activeTol = strict ? testTolFor(it.lessonId) : null;
        $('.live').style.display = it.kind === 'quiz' ? 'none' : '';
        const a = it.kind === 'quiz' ? await doQuiz(it, label, attempts.length + 1, sessionId) : await doPhrase(it, label, attempts.length + 1, sessionId);
        a.lessonId = it.lessonId;
        attempts.push(a);
        last[i] = a;
        const c = await askChoice(a.score == null || a.score >= PASS, strict);
        if (c === 'next') break;
      }
    }
  } catch (e) {
    if (!(e instanceof Cancelled)) throw e;
  }
  activeTol = null;
  $('#quizBox').innerHTML = '';
  $('.live').style.display = L.type === 'quiz' ? 'none' : '';
  if (!attempts.length) { view = { kind: 'free' }; setStatus('Stopped', 'idle'); return; }
  const done = last.filter(Boolean);
  const finished = done.length === items.length;
  const scored = done.map((a) => a.score).filter((x) => x != null);
  const score = scored.length ? Math.round(scored.reduce((a, b) => a + b, 0) / scored.length) : 0;
  const sum = lessonSummary(attempts.filter((a) => a.kind !== 'quiz'), strict ? (L.id === 'mix' ? TEST_TOL[Math.max(1, ...masteredWithTests().map((x) => x.week))] : testTolFor(L.id)) : tol());
  let verdict = '';
  const p = progress[L.id] || {};
  if (mode === 'practice' && finished) {
    p.best = Math.max(p.best ?? 0, score); p.last = score; p.runs = (p.runs || 0) + 1; p.date = st.date;
    verdict = score >= STAR ? 'Great practice. Now press <b>Take test</b>.' : score >= PASS ? 'Good. Practise once or twice more, then take the test.' : 'Keep practising this lesson (Slow speed helps). No hurry.';
  }
  // mastery = score 85+ AND at most 10% wrong notes (a high average must not hide wrong swars)
  const sungNotes = done.flatMap((a) => a.notes || []).filter((n) => !(n.stretch && (n.grade === 'bad' || n.grade === 'miss')));
  const wrong = sungNotes.filter((n) => n.grade === 'bad' || n.grade === 'miss').length;
  const wrongFrac = sungNotes.length ? wrong / sungNotes.length : 0;
  if (mode === 'test' && finished) {
    p.testLast = score; p.testBest = Math.max(p.testBest ?? 0, score); p.tests = (p.tests || 0) + 1; p.date = st.date;
    const pass = score >= STAR && wrongFrac <= 0.1;
    if (pass && !p.mastered) { p.mastered = true; p.masteredDate = st.date; verdict = '🎉 <b>Mastered!</b> The next lesson is unlocked 🔓.'; }
    else if (pass) verdict = '⭐ Passed again. Mastery confirmed.';
    else if (score >= STAR) verdict = `Almost! Score ${score}, but ${wrong} of ${sungNotes.length} swars were clearly wrong (red). Mastery needs at most 1 in 10. Practise the red swars, then try again.`;
    else verdict = `Not yet: you need ${STAR}. Practise the weak swars below, then try again. The test will be different next time.`;
  }
  let revise = [];
  if (mode === 'mix') {
    const by = {};
    done.forEach((a) => { if (a.score != null) (by[a.lessonId] ||= []).push(a.score); });
    revise = Object.entries(by).filter(([, s]) => s.reduce((x, y) => x + y, 0) / s.length < PASS).map(([id]) => LESSONS.find((x) => x.id === id));
    if (finished) {
      const m = progress.mix || { best: 0, runs: 0 };
      m.last = score; m.best = Math.max(m.best, score); m.runs++; m.date = st.date;
      progress.mix = m;
    }
    verdict = revise.length ? `Revise: ${revise.map((x) => `<b>${x.title}</b>`).join(', ')} (practise it again today).` : 'Everything you learned is still strong. 👏';
  }
  if (mode !== 'mix') progress[L.id] = p;
  saveProgress();
  const session = {
    id: sessionId, app: 'SurSaathi', version: VERSION, started: st.iso, seconds: Math.round((performance.now() - t0) / 1000),
    lesson: { id: L.id, title: L.title, type: L.type }, mode, finished, score, wrongNotes: wrong, totalNotes: sungNotes.length, mastered: !!p.mastered,
    revise: revise.map((x) => x.id),
    sa: { midi: settings.saMidi, hz: +saHz().toFixed(2), name: saLabel(settings.saMidi) },
    range: rangeRel(), level: settings.tol, speed: settings.speed, headphones: settings.headphones, demo: DEMO,
    summary: sum, attempts,
  };
  const saved = await saveSession(session);
  showLessonSummary(L, mode, score, sum, finished, verdict);
  $('#saveStatus').textContent = saveText(saved, sessionId);
  renderLessonList();
}

function showLessonSummary(L, mode, score, sum, finished, verdict) {
  const what = mode === 'test' ? 'Test' : mode === 'mix' ? 'Daily test' : 'Practice';
  setStatus(finished ? `${what} done — score ${score}` : `Stopped — score so far ${score}`, 'result');
  const rows = sum.rows.map((r) => `<tr><td>${swarHTML(r.semi)}</td><td>${westName((settings.saMidi ?? 48) + r.semi)}</td><td>${r.n}</td><td style="color:${COL[gradeOf(r.abs, tol())]}">${r.mean > 0 ? '+' : ''}${r.mean}¢</td></tr>`).join('');
  const weak = !sum.rows.length ? '' : sum.weak.length
    ? `Work on: ${sum.weak.slice(0, 3).map((r) => `<b>${swarText(r.semi)} (${westName((settings.saMidi ?? 48) + r.semi)})</b> ${r.mean < 0 ? 'low' : 'high'}`).join(', ')}`
    : 'No weak swars. 👏';
  $('#results').classList.remove('hidden');
  const c = score >= STAR ? 'var(--good)' : score >= PASS ? 'var(--ok)' : 'var(--bad)';
  $('#scoreBox').innerHTML = `<span style="color:${c}">${score}</span><small>${what.toLowerCase()} total</small>`;
  $('#chips').innerHTML = '';
  $('#tips').innerHTML = '';
  $('#summary').innerHTML = `<p class="verdict"><b>${L.title} — ${what}: ${score}</b>${finished ? '' : ' (stopped early, not counted)'}<br>${verdict}<br>${weak}</p>` +
    (rows ? `<table><tr><th>Swar</th><th>Note</th><th>times</th><th>average</th></tr>${rows}</table>` : '');
  $('#results').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

// ---------------- range builder ----------------
async function runRange(L) {
  if (settings.saMidi == null) { alert('First set your Sa (lesson 1).'); return; }
  const st = stamp();
  const sessionId = `${st.date}_${st.time}_range`;
  const attempts = [];
  const t0 = performance.now();
  const tryNote = async (semi, label) => {
    const notes = [{ semi, start: 0, dur: 2, tok: tokOf(semi) }];
    const demoCents = DEMO ? (semi > 14 || semi < -9 ? 90 : -3) : null;
    const a = await doPhrase({ kind: 'hold', notes, noRange: true, demoCents }, label, attempts.length + 1, sessionId);
    attempts.push(a);
    const n = a.notes[0];
    await waitUntil(ctx.currentTime + 0.5);
    return n.grade !== 'miss' && n.inTune >= 0.5;
  };
  let hi = 0, lo = 0, finished = false;
  try {
    for (let s = 0, fails = 0; s <= 24 && fails < 2;) {
      if (await tryNote(s, `Going up: ${swarText(s)} (${westName(settings.saMidi + s)})`)) { hi = s; s++; fails = 0; } else fails++;
    }
    for (let s = -1, fails = 0; s >= -19 && fails < 2;) {
      if (await tryNote(s, `Going down: ${swarText(s)} (${westName(settings.saMidi + s)})`)) { lo = s; s--; fails = 0; } else fails++;
    }
    finished = true;
  } catch (e) { if (!(e instanceof Cancelled)) throw e; }
  if (!finished) { setStatus('Range test stopped (not saved)', 'result'); return; }
  const low = settings.saMidi + lo, high = settings.saMidi + hi, span = hi - lo;
  settings.rangeLow = low; settings.rangeHigh = high; saveSettings();
  const r = progress.range || { bestLow: low, bestHigh: high, runs: 0 };
  r.lastLow = low; r.lastHigh = high; r.lastSpan = span; r.runs++; r.date = st.date;
  r.bestLow = Math.min(r.bestLow, low); r.bestHigh = Math.max(r.bestHigh, high);
  progress.range = r; saveProgress();
  const oct = Math.floor(span / 12), rest = span % 12;
  const tips = [];
  if (lo > -5) tips.push('Low Pa is not clean yet: do the Kharaj lesson daily, soft and relaxed.');
  if (hi < 12) tips.push('High Sa is not reachable yet: lip trills and "ng" sirens every day, never push. If even middle notes feel high, move your Sa one step lower (lesson 1).');
  if (lo <= -5 && hi >= 12) tips.push('Your range covers the whole course (low Pa to high Sa). Keep growing it slowly.');
  await saveSession({
    id: sessionId, app: 'SurSaathi', version: VERSION, started: st.iso, seconds: Math.round((performance.now() - t0) / 1000),
    lesson: { id: 'range', title: L.title, type: 'range' }, mode: 'range', finished: true,
    sa: { midi: settings.saMidi, hz: +saHz().toFixed(2), name: saLabel(settings.saMidi) },
    rangeResult: { low, high, lowName: westName(low), highName: westName(high), span }, demo: DEMO, attempts,
  });
  selectLesson(L);
  $('#results').classList.remove('hidden');
  $('#scoreBox').innerHTML = `<span style="color:var(--accent)">${span}</span><small>half steps</small>`;
  $('#chips').innerHTML = `<div class="chip good">${westName(low)}<small>lowest clean</small></div><div class="chip good">${westName(high)}<small>highest clean</small></div>`;
  $('#tips').innerHTML = tips.map((t) => `<li>${t}</li>`).join('');
  $('#summary').innerHTML = `<p class="verdict"><b>Your range today: ${westName(low)} – ${westName(high)}</b> = ${oct} octave${oct === 1 ? '' : 's'} + ${rest} half steps (${swarText(lo)} to ${swarText(hi)}).<br>Best ever: ${westName(r.bestLow)} – ${westName(r.bestHigh)}. Notes outside today's range are marked "stretch" in lessons.</p>`;
  setStatus(`Range: ${westName(low)} – ${westName(high)}`, 'result');
}

// free riyaz: tanpura + meter, saves a short summary
async function runFree(L) {
  if (!synth.droneOn) toggleDrone(true);
  view = { kind: 'free' };
  setStatus('Free riyaz — sing anything 🎶', 'sing');
  const st = stamp();
  const tStart = ctx.currentTime;
  let demoT = tStart + 0.5;
  try {
    for (;;) {
      if (DEMO && ctx.currentTime > demoT - 0.5) {
        const notes = layoutPhrase("S R G m P D N S' N D P m G R S", 0.6);
        demoSing(notes, demoT, -5, 15);
        demoT += 9.5;
      }
      await waitUntil(ctx.currentTime + 0.25);
    }
  } catch (e) { if (!(e instanceof Cancelled)) throw e; }
  const seg = frames.filter((f) => f.t >= tStart);
  const per = {};
  let voiced = 0;
  for (const f of seg) {
    if (!f.v) continue;
    voiced++;
    const s = freqToMidi(f.f0) - (settings.saMidi ?? 48);
    const k = Math.round(s);
    (per[k] ||= []).push((s - k) * 100);
  }
  const step = 512 / ctx.sampleRate;
  const rows = Object.entries(per).filter(([, a]) => a.length * step > 0.4)
    .map(([k, a]) => ({ semi: +k, sec: +(a.length * step).toFixed(1), mean: Math.round(a.reduce((x, y) => x + y, 0) / a.length) }))
    .sort((a, b) => a.semi - b.semi);
  const secs = Math.round(ctx.currentTime - tStart);
  if (secs < 5) return;
  await saveSession({
    id: `${st.date}_${st.time}_free`, app: 'SurSaathi', version: VERSION, started: st.iso, seconds: secs,
    lesson: { id: 'free', title: L.title, type: 'free' }, finished: true,
    sa: settings.saMidi == null ? null : { midi: settings.saMidi, hz: +saHz().toFixed(2), name: saLabel(settings.saMidi) },
    level: settings.tol, demo: DEMO, free: { voicedSec: +(voiced * step).toFixed(1), swars: rows },
  });
  setStatus(`Free riyaz saved — ${Math.floor(secs / 60)} min ${secs % 60} s`, 'result');
}

// ---------------- Find your Sa ----------------
let rangeLow = null, rangeHigh = null;
const STANDARD_SA = 48; // C3 = safed 1: sargam lines up with the keyboard (Sa=C, Re=D, Ga=E...)
function renderSetup() {
  const opts = [];
  for (let m = 38; m <= 67; m++) opts.push(`<option value="${m}" ${m === settings.saMidi ? 'selected' : ''}>${saLabel(m)}</option>`);
  $('#lExtra').innerHTML = `
    <div class="row"><b>Recommended: Sa = C3 (safed 1, 130.8 Hz).</b> Then sargam and the keyboard match exactly:
      Sa = C, Re = D, Ga = E, Ma = F, Pa = G, Dha = A, Ni = B (komal / tivra = black keys).</div>
    <div class="row" id="saRes"></div>
    <div class="row" style="color:var(--muted)">Optional voice check (does C3 fit your voice?):</div>
    <div class="row"><b>Step 1.</b> <button id="lowBtn">🎤 Sing my LOWEST comfortable note</button> <span id="lowRes"></span></div>
    <div class="row"><b>Step 2.</b> <button id="highBtn">🎤 Sing my HIGHEST comfortable note</button> <span id="highRes"></span></div>
    <div class="row" id="fitRes"></div>
    <div class="row"><span style="color:var(--muted)">Other Sa (only if a teacher tells you):</span>
      <select id="saPick"><option value="">—</option>${opts.join('')}</select></div>`;
  $('#lowBtn').onclick = () => captureRange('low');
  $('#highBtn').onclick = () => captureRange('high');
  $('#saPick').onchange = (e) => { if (e.target.value) proposeSa(+e.target.value, 'chosen by you'); };
  proposeSa(settings.saMidi ?? STANDARD_SA, settings.saMidi != null ? 'saved' : 'standard');
}

// does this Sa fit the measured voice? (low Pa and high Sa should be reachable)
function fitMessage(sa) {
  if (rangeLow == null || rangeHigh == null) return '';
  const low = Math.round(rangeLow), high = Math.round(rangeHigh);
  if (high - low < 7) return '⚠️ Low and high are too close. Try again: go lower for step 1 and higher for step 2 (no straining).';
  const msgs = [`Your comfortable range: <b>${westName(low)} – ${westName(high)}</b>.`];
  const lowPa = sa - 5, highSa = sa + 12;
  if (low <= lowPa + 1 && high >= highSa - 1) msgs.push(`✅ Sa = ${westName(sa)} fits your voice well: low Pa (${westName(lowPa)}) to high Sa (${westName(highSa)}) are inside your range.`);
  if (low > lowPa + 1) msgs.push(`Low Pa (${westName(lowPa)}) is below your range for now. That is OK: low notes are marked "stretch" and grow with Kharaj practice.`);
  if (high < highSa - 1) msgs.push(`High Sa (${westName(highSa)}) is above your range for now. That is OK: it is "stretch" until the Range builder grows it.`);
  if (sa < low - 2 || sa > high - 5) msgs.push(`⚠️ Sa = ${westName(sa)} is outside your comfortable middle. Consider choosing another Sa below.`);
  return msgs.join('<br>');
}

async function captureRange(which) {
  if (run) return;
  await initAudio();
  run = { cancelled: false };
  setButtons(true);
  const out = $(which === 'low' ? '#lowRes' : '#highRes');
  try {
    view = { kind: 'free', western: true, lo: -14, hi: 22 };
    setStatus(`Take a breath… then hold "aa" on your ${which.toUpperCase()} comfortable note`, 'count');
    const t0 = ctx.currentTime + 1.0;
    synth.tick(ctx.currentTime + 0.1, true);
    synth.tick(t0 - 0.45, false);
    if (DEMO) {
      const target = which === 'low' ? 45 : 64; // A2, E4 relative to ref 48
      synth.playPhrase([{ semi: target - 48, start: 0, dur: 3.6 }], t0, midiToFreq(48), { dest: studentBus, cents: [12], lag: 0.05 });
    }
    await waitUntil(t0);
    setStatus('Sing now — hold it 🎤', 'sing');
    await waitUntil(t0 + 3.5);
    const mids = frames.filter((f) => f.v && f.t >= t0 + 0.5 && f.t <= t0 + 3.5).map((f) => freqToMidi(f.f0));
    if (mids.length < 40) {
      out.textContent = '❌ I could not hear a clear note. Sing louder, closer to the mic, and hold it.';
    } else {
      const m = median(mids);
      if (which === 'low') rangeLow = m; else rangeHigh = m;
      out.textContent = `✓ ${westName(m)} (${midiToFreq(m).toFixed(0)} Hz)`;
      if (rangeLow != null && rangeHigh != null) $('#fitRes').innerHTML = fitMessage(proposedSa);
    }
  } catch (e) { if (!(e instanceof Cancelled)) throw e; }
  run = null;
  setButtons(false);
  setStatus('Ready', 'idle');
}

let proposedSa = STANDARD_SA;
function proposeSa(m, why) {
  proposedSa = m;
  if ($('#fitRes')) $('#fitRes').innerHTML = fitMessage(m);
  $('#saRes').innerHTML = `<b>Your Sa = ${saLabel(m)}</b>&nbsp;<span style="color:var(--muted)">(${why})</span>
    <button id="saDown">− lower</button><button id="saUp">+ higher</button><button id="saHear">▶ Hear Sa</button><button id="saSave" class="primary">Save my Sa</button>`;
  $('#saDown').onclick = () => proposeSa(m - 1, 'adjusted');
  $('#saUp').onclick = () => proposeSa(m + 1, 'adjusted');
  $('#saHear').onclick = async () => {
    await initAudio();
    const t = ctx.currentTime + 0.1;
    synth.playPhrase([{ semi: 0, start: 0, dur: 1.2 }, { semi: 7, start: 1.2, dur: 1.2 }, { semi: 12, start: 2.4, dur: 1.4 }], t, midiToFreq(m));
  };
  $('#saSave').onclick = () => {
    settings.saMidi = m;
    if (rangeLow != null && rangeHigh != null) { settings.rangeLow = Math.round(rangeLow); settings.rangeHigh = Math.round(rangeHigh); }
    saveSettings();
    if (synth) synth.setSa(saHz());
    updateSaBadge();
    harmonium.rebuild();
    progress['w1-sa'] = { best: 100, last: 100, runs: 1, date: stamp().date, mastered: true, testBest: 100 };
    saveProgress();
    renderLessonList();
    $('#saRes').innerHTML = `✅ Saved: Sa = ${saLabel(m)}. It stays fixed for all lessons. Lesson 2 is unlocked 🔓 — open it from the list.`;
  };
}

// ---------------- cloud save (GitHub) ----------------
function saveText(saved, id) {
  const where = [saved.local && 'this device', saved.disk && 'the Mac', saved.cloud && 'GitHub ☁️'].filter(Boolean).join(' + ');
  const warn = cloudConfig() && !saved.cloud ? ' (GitHub offline: will upload later)' : '';
  return `Saved on ${where || 'nothing!'}${warn} · ${id}`;
}
let syncTimer = null, syncing = false;
function scheduleCloudSync() {
  if (!cloudConfig()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => cloudSync(false), 1500);
}
async function cloudSync(verbose) {
  const cfg = cloudConfig();
  if (!cfg || syncing) return false;
  syncing = true;
  try {
    const f = await flushPending(getSession);
    const r = await syncProgress(progress, settings);
    // apply merged progress (other device's work included)
    for (const k of Object.keys(progress)) delete progress[k];
    Object.assign(progress, r.progress);
    localStorage.setItem(LS_PROG, JSON.stringify(progress));
    let changedSa = false;
    for (const k of ['saMidi', 'rangeLow', 'rangeHigh']) {
      if (r.settings[k] != null && settings[k] !== r.settings[k]) { settings[k] = r.settings[k]; if (k === 'saMidi') changedSa = true; }
    }
    saveSettings();
    if (changedSa) { synth && synth.setSa(saHz()); updateSaBadge(); harmonium.rebuild(); }
    if (!run) { renderLessonList(); }
    const left = pendingCount();
    $('#cloudBtn').classList.add('on');
    if (verbose || f.sent) $('#saveStatus').textContent = `☁️ Synced with GitHub${f.sent ? ` (${f.sent} waiting sessions uploaded)` : ''}${left ? ` · ${left} still waiting` : ''}`;
    return true;
  } catch (e) {
    if (verbose) $('#saveStatus').textContent = `☁️ GitHub sync failed: ${e.message}. Your practice is safe on this device; it will upload later.`;
    return false;
  } finally { syncing = false; }
}
function bindCloud() {
  const dlg = $('#cloudDlg'), msg = $('#cloudMsg');
  const refresh = () => {
    const c = cloudConfig();
    $('#cloudBtn').classList.toggle('on', !!c);
    $('#cloudRepo').value = c?.repo || DEFAULT_REPO;
    $('#cloudToken').value = '';
    $('#cloudToken').placeholder = c ? 'connected (token saved on this device)' : 'github_pat_...';
    msg.innerHTML = c ? `✅ Connected to <b>${c.repo}</b>. ${pendingCount() ? `${pendingCount()} sessions waiting to upload.` : 'Everything uploaded.'}` : 'Not connected.';
  };
  $('#cloudBtn').onclick = () => { refresh(); dlg.showModal(); };
  $('#cloudClose').onclick = () => dlg.close();
  $('#cloudOff').onclick = () => { setCloudConfig(null); refresh(); msg.textContent = 'Disconnected. The token was removed from this device.'; };
  $('#cloudSyncNow').onclick = async () => { msg.textContent = 'Syncing…'; msg.textContent = (await cloudSync(true)) ? '✅ Synced.' : $('#saveStatus').textContent; };
  $('#cloudConnect').onclick = async () => {
    const repo = $('#cloudRepo').value.trim();
    const token = $('#cloudToken').value.trim() || cloudConfig()?.token;
    msg.textContent = 'Checking…';
    try {
      await cloudTest({ repo, token });
      setCloudConfig({ repo, token });
      msg.textContent = 'Connected. Syncing…';
      const ok = await cloudSync(true);
      refresh();
      if (!ok) msg.textContent = $('#saveStatus').textContent;
    } catch (e) { msg.textContent = '❌ ' + e.message; }
  };
  $('#cloudBtn').classList.toggle('on', !!cloudConfig());
}

// ---------------- controls ----------------
function setButtons(running) {
  const lock = !!lockedBy(current);
  $('#startBtn').disabled = running || lock || (current.type === 'mix' && !masteredWithTests().length);
  $('#testBtn').disabled = running || lock;
  $('#stopBtn').disabled = !running;
  document.querySelectorAll('#lessonList .item').forEach((b) => { b.disabled = running; });
}
async function start(mode = 'practice') {
  if (run || ['setup', 'info'].includes(current.type) || lockedBy(current)) return;
  if (mode === 'test' && !current.test) return;
  try { await initAudio(); } catch (e) {
    alert('Microphone not available: ' + e.message + '\nOn iPhone, open the app over https and allow the microphone.');
    return;
  }
  run = { cancelled: false };
  setButtons(true);
  if (window.innerWidth <= 900) document.querySelector('.live').scrollIntoView({ behavior: 'smooth' });
  try { await runLesson(current, mode); }
  catch (e) { console.error(e); setStatus('Something went wrong: ' + e.message, 'result'); activeTol = null; }
  finally {
    run = null;
    setButtons(false);
    $('#againBtn').disabled = true;
    $('#nextBtn').disabled = true;
  }
}
function toggleDrone(on) {
  if (!synth) return;
  const want = on ?? !synth.droneOn;
  if (want) synth.startDrone(); else synth.stopDrone();
  const b = $('#droneBtn');
  b.textContent = want ? 'Tanpura ■' : 'Tanpura ▶';
  b.classList.toggle('on', want);
}

function bindControls() {
  $('#startBtn').onclick = () => start('practice');
  $('#testBtn').onclick = () => start('test');
  // never leave a button focused: Space must not re-click it
  document.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) b.blur(); });
  $('#stopBtn').onclick = stopRun;
  $('#againBtn').onclick = () => choose('again');
  $('#nextBtn').onclick = () => choose('next');
  $('#droneBtn').onclick = async () => { await initAudio(); toggleDrone(); };
  const dv = $('#droneVol'), vv = $('#voiceVol'), sp = $('#speed'), tl = $('#tol'), hp = $('#headphones');
  dv.value = settings.droneVol; vv.value = settings.voiceVol; sp.value = String(settings.speed); hp.checked = settings.headphones;
  tl.innerHTML = Object.entries(TOL).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');
  tl.value = settings.tol;
  dv.oninput = () => { settings.droneVol = +dv.value; synth && synth.setDroneVolume(settings.droneVol); saveSettings(); };
  vv.oninput = () => { settings.voiceVol = +vv.value; synth && synth.setVoiceVolume(settings.voiceVol); saveSettings(); };
  sp.onchange = () => { settings.speed = +sp.value; saveSettings(); };
  tl.onchange = () => { settings.tol = tl.value; saveSettings(); };
  hp.onchange = () => { settings.headphones = hp.checked; saveSettings(); };
  window.addEventListener('keydown', (e) => {
    if (['SELECT', 'INPUT', 'TEXTAREA'].includes(document.activeElement.tagName) || $('#cloudDlg').open) return;
    if (e.code === 'Space') { e.preventDefault(); if (choiceResolve) choose('next'); else if (!run) start('practice'); }
    else if ((e.key === 'r' || e.key === 'R') && !$('#againBtn').disabled) choose('again');
    else if (e.key === 'Escape') stopRun();
  });
  const ex = document.createElement('button');
  ex.textContent = '⬇ Export practice for teacher';
  ex.onclick = async () => { const n = await exportAll(); $('#saveStatus').textContent = `Exported ${n} sessions`; };
  document.querySelector('footer').prepend(ex);
}

// ---------------- boot ----------------
if (window.innerWidth > 900) $('#settings').open = true;
const harmonium = initHarmonium({ getSynth: async () => { await initAudio(); return synth; }, getSaMidi: () => settings.saMidi });
bindControls();
bindCloud();
updateSaBadge();
const firstVisit = !Object.keys(progress).length && settings.saMidi == null;
selectLesson(firstVisit ? LESSONS[0] : PATH.find((L) => !mastered(L.id)) || LESSONS.find((L) => L.id === 'mix'));
detectServer().then((s) => {
  if (s) $('#saveStatus').textContent = 'Connected to Mac: practice + recordings are saved to sessions/';
  else if (!cloudConfig()) $('#saveStatus').textContent = 'Practice is saved on this device. Turn on ☁️ Cloud save (⚙ Settings) so your teacher sees it.';
});
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
requestAnimationFrame(loop);
if (cloudConfig()) cloudSync(false).then((ok) => { if (ok && !run) selectLesson(current); });
window.addEventListener('online', () => scheduleCloudSync());
window.__sursaathi = { frames, settings, progress, get view() { return view; } }; // for debugging
