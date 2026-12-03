// On-screen harmonium: 2 octaves from low Pa to high Pa, labelled in sargam
// (relative to YOUR Sa) and Western names. With the standard Sa = C3 this is exactly a
// real keyboard: shuddh swars = white keys, komal/tivra = black keys.
// Number keys pick the REAL octave (Sa = C3: 2 = C2, 3 = C3 home, 4 = C4, 5 = C5).
import { midiToFreq, westName, swarHTML, swarText, SHUDDH, mod12 } from './swar.js';

const LOW = -5, HIGH = 17;
const KEYMAP = {
  z: -5, x: -3, c: -1,
  a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14, p: 15, ';': 16,
};
const CHORDS = { single: [0], major: [0, 4, 7], minor: [0, 3, 7], fifth: [0, 7] };
const LETTER = Object.fromEntries(Object.entries(KEYMAP).map(([k, v]) => [v, k.toUpperCase()]));
// octave choices relative to your Sa; shown with REAL keyboard octave numbers (Sa = C3 -> 2, 3, 4, 5)
const OCT_OFFS = [[-12, 'low (mandra)'], [0, 'your home (madhya)'], [12, 'high (taar)'], [24, 'very high']];
const realOct = (midi) => Math.floor(midi / 12) - 1;

export function initHarmonium({ getSynth, getSaMidi }) {
  const box = document.getElementById('keys');
  const info = document.getElementById('harmInfo');
  const mode = document.getElementById('chordMode');
  const octBox = document.getElementById('octBtns');
  let off = 0;
  let whites = [], ww = 1;
  let els = {};

  function setOffset(o) {
    if (!OCT_OFFS.some(([x]) => x === o)) return;
    off = o;
    build();
  }

  function build() {
    box.innerHTML = '';
    els = {};
    whites = [];
    for (let s = LOW + off; s <= HIGH + off; s++) if (SHUDDH.has(mod12(s))) whites.push(s);
    ww = 100 / whites.length;
    const sa = getSaMidi() ?? 48;
    octBox.innerHTML = OCT_OFFS.map(([o, name]) => {
      const n = realOct(sa + o);
      return `<button data-off="${o}" class="${o === off ? 'on' : ''}" title="${westName(sa + o)}: ${name} — press ${n}">${westName(sa + o)}</button>`;
    }).join('') + `<span class="octname">${OCT_OFFS.find(([o]) => o === off)[1]}</span>`;
    for (let s = LOW + off; s <= HIGH + off; s++) {
      const white = SHUDDH.has(mod12(s));
      const el = document.createElement('div');
      el.className = 'key ' + (white ? 'white' : 'black') + (mod12(s) === 0 ? ' sa' : '');
      if (white) {
        const i = whites.indexOf(s);
        el.style.left = i * ww + '%';
        el.style.width = ww + '%';
      } else {
        const i = whites.indexOf(s - 1);
        el.style.left = (i + 1) * ww - ww * 0.3 + '%';
        el.style.width = ww * 0.6 + '%';
      }
      const letter = LETTER[s - off];
      el.innerHTML = `${letter ? `<span class="kl">${letter}</span>` : ''}${swarHTML(s)}<span class="w">${westName(sa + s)}</span>`;
      el.dataset.semi = s;
      box.appendChild(el);
      els[s] = el;
    }
  }

  const held = new Map(); // id -> [handles, semis]
  async function press(id, semi) {
    if (held.has(id)) return;
    const synth = await getSynth();
    const sa = getSaMidi() ?? 48;
    const semis = CHORDS[mode.value].map((d) => semi + d);
    const vol = semis.length > 1 ? 0.14 : 0.22;
    held.set(id, [semis.map((s) => synth.noteOn(midiToFreq(sa + s), vol)), semis, synth]);
    semis.forEach((s) => els[s] && els[s].classList.add('down'));
    const names = semis.map((s) => swarText(s)).join(' + ');
    const west = semis.map((s) => westName(sa + s)).join(' ');
    info.textContent = semis.length > 1
      ? `${mode.options[mode.selectedIndex].text.split(' (')[0]} on ${swarText(semi)}: ${names}  (${west})`
      : `${swarText(semi)} · ${west} · ${midiToFreq(sa + semi).toFixed(1)} Hz`;
  }
  function release(id) {
    const h = held.get(id);
    if (!h) return;
    held.delete(id);
    h[0].forEach((x) => h[2].noteOff(x));
    h[1].forEach((s) => {
      const still = [...held.values()].some((v) => v[1].includes(s));
      if (!still && els[s]) els[s].classList.remove('down');
    });
  }

  box.addEventListener('pointerdown', (e) => {
    const k = e.target.closest('.key');
    if (!k) return;
    e.preventDefault();
    press('p' + e.pointerId, +k.dataset.semi);
    try { box.setPointerCapture(e.pointerId); } catch { /* release still works via pointerup/leave */ }
  });
  const up = (e) => release('p' + e.pointerId);
  box.addEventListener('pointerup', up);
  box.addEventListener('pointercancel', up);
  box.addEventListener('pointerleave', up);

  window.addEventListener('keydown', (e) => {
    if (e.repeat || e.metaKey || e.ctrlKey || ['SELECT', 'INPUT', 'TEXTAREA'].includes(document.activeElement.tagName) || document.querySelector('dialog[open]')) return;
    if (/^[0-9]$/.test(e.key) && !e.shiftKey) { // number = real octave: 3 -> Sa in octave 3 (C3)
      setOffset((+e.key - realOct(getSaMidi() ?? 48)) * 12);
      return;
    }
    const s = KEYMAP[e.key.toLowerCase()];
    if (s !== undefined) press('k' + e.key.toLowerCase(), s + off);
  });
  window.addEventListener('keyup', (e) => release('k' + e.key.toLowerCase()));
  window.addEventListener('blur', () => [...held.keys()].forEach(release));

  octBox.addEventListener('click', (e) => { const b = e.target.closest('[data-off]'); if (b) setOffset(+b.dataset.off); });
  build();
  return { rebuild: build };
}
