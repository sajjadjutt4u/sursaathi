// The "teacher's ear": turns pitch frames into grades, scores and tips.
// A frame is {t, f0, c (clarity), rms, v (voiced?)}. Cents are measured from Sa.

import { swarText } from './swar.js';

export const TOL = {
  beginner: { g: 20, y: 40, label: 'Beginner (±20 cents = green)' },
  normal: { g: 12, y: 25, label: 'Normal (±12)' },
  pro: { g: 7, y: 15, label: 'Pro (±7)' },
};
export const PASS = 70, STAR = 85;

export const median = (a) => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const std = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
export const centsFromSa = (f, saHz) => 1200 * Math.log2(f / saHz);

export function gradeOf(absCents, tol) {
  return absCents <= tol.g ? 'good' : absCents <= tol.y ? 'ok' : 'bad';
}

// one note of a call-and-response phrase
export function scoreNote(frames, note, singStart, saHz, tol) {
  const a = singStart + note.start, b = a + note.dur;
  const skip = note.glide ? note.dur * 0.6 : Math.min(0.3, note.dur * 0.3); // ignore the attack / the glide
  const win = frames.filter((f) => f.t >= a + skip && f.t <= b - 0.04);
  const voiced = win.filter((f) => f.v);
  const vr = voiced.length / Math.max(1, win.length);
  let devs = voiced.map((f) => centsFromSa(f.f0, saHz) - note.semi * 100);
  let octave = 0;
  if (devs.length) {
    const m = median(devs);
    for (const k of [-1200, 1200, -2400, 2400]) {
      if (Math.abs(m - k) < 60) { octave = k / 1200; devs = devs.map((d) => d - k); break; }
    }
  }
  const med = devs.length ? median(devs) : null;
  const core = med === null ? [] : devs.filter((d) => Math.abs(d - med) < 150);
  const sd = core.length > 2 ? std(core) : 0;
  const near = frames.filter((f) => f.v && f.t >= a - 0.25 && f.t <= a + 0.6);
  const onset = near.length ? near[0].t - a : null;

  let grade, score;
  if (vr < 0.35 || med === null) { grade = 'miss'; score = 0; }
  else {
    const ad = Math.abs(med);
    grade = gradeOf(ad, tol);
    score = 100 - Math.max(0, ad - tol.g * 0.5) * (50 / tol.y);
    if (sd > 30) score -= 10; else if (sd > 20) score -= 5;
    score *= Math.min(1, vr / 0.75);
    if (octave) score *= 0.8;
    score = Math.max(0, Math.round(score));
  }
  return {
    semi: note.semi, tok: note.tok, start: +note.start.toFixed(3), dur: +note.dur.toFixed(3),
    median: med === null ? null : Math.round(med), sd: Math.round(sd), voiced: +vr.toFixed(2),
    octave, onset: onset === null ? null : +onset.toFixed(3), grade, score,
  };
}

// range = {lo, hi} in semitones from Sa: notes outside are "stretch" — a miss there
// does not count against you (never force notes you cannot reach yet)
const isBadGrade = (g) => g === 'miss' || g === 'bad';
export function markStretch(r, range) {
  if (range && (r.semi < range.lo || r.semi > range.hi)) r.stretch = true;
  return r;
}
export function scorePhrase(frames, notes, singStart, saHz, tol, range = null) {
  const res = notes.map((n) => markStretch(scoreNote(frames, n, singStart, saHz, tol), range));
  let tot = 0, acc = 0;
  res.forEach((r, i) => {
    if (r.stretch && isBadGrade(r.grade)) return;
    tot += notes[i].dur;
    acc += r.score * notes[i].dur;
  });
  const score = tot ? Math.round(acc / tot) : null; // null = only stretch notes, not counted
  const first = res.find((r) => !(r.stretch && isBadGrade(r.grade)));
  const late = !!first && first === res[0] && res[0].onset !== null && res[0].onset > 0.35;
  return { notes: res, score, late };
}

// a long held note (Sa sadhana etc.)
export function scoreHold(frames, note, singStart, saHz, tol) {
  const a = singStart + 0.4, b = singStart + note.dur;
  const win = frames.filter((f) => f.t >= a && f.t <= b);
  const n = Math.max(1, win.length);
  let devs = [], inTune = 0, streak = 0, best = 0;
  const step = win.length > 1 ? (win[win.length - 1].t - win[0].t) / (win.length - 1) : 0.0107;
  for (const f of win) {
    if (f.v) {
      const d = centsFromSa(f.f0, saHz) - note.semi * 100;
      devs.push(d);
      if (Math.abs(d) <= tol.g) { inTune++; streak++; best = Math.max(best, streak); continue; }
    }
    streak = 0;
  }
  const med = devs.length ? median(devs) : null;
  const core = med === null ? [] : devs.filter((d) => Math.abs(d - med) < 150);
  const sd = core.length > 2 ? std(core) : 0;
  const vr = devs.length / n;
  const inTuneFrac = inTune / n;
  // drift: second half median minus first half median
  const half = Math.floor(core.length / 2);
  const drift = core.length > 10 ? median(core.slice(half)) - median(core.slice(0, half)) : 0;
  const score = Math.min(100, Math.round((inTuneFrac * 100) / 0.8));
  return {
    semi: note.semi, tok: note.tok, start: 0, dur: note.dur,
    median: med === null ? null : Math.round(med), sd: Math.round(sd), voiced: +vr.toFixed(2),
    inTune: +inTuneFrac.toFixed(2), steadySec: +(best * step).toFixed(2), drift: Math.round(drift),
    octave: 0, onset: null,
    grade: vr < 0.35 || med === null ? 'miss' : gradeOf(Math.abs(med), tol), score,
  };
}

// ---------- tips in simple words ----------
export function phraseTips(sc, kind, tol) {
  const tips = [];
  const stretch = sc.notes.filter((n) => n.stretch && isBadGrade(n.grade));
  const ns = sc.notes.filter((n) => !stretch.includes(n));
  if (stretch.length) tips.push(`${stretch.map((n) => swarText(n.semi)).join(', ')}: outside your range for now (stretch, not counted). Do not push; the Range builder grows it.`);
  if (!ns.length) return tips;
  const sung = ns.filter((n) => n.grade !== 'miss');
  const missed = ns.filter((n) => n.grade === 'miss');
  if (!sung.length) {
    tips.push('I could not hear you. Sing louder and keep the sound going, or move closer to the mic.');
    return tips;
  }
  if (missed.length) tips.push(`No clear sound on ${missed.map((n) => swarText(n.semi)).join(', ')}. Keep singing for the full bar.`);
  const oct = sung.filter((n) => n.octave);
  if (oct.length) tips.push(`Right swar but wrong octave on ${oct.map((n) => swarText(n.semi)).join(', ')}. Sing it near your Sa, not an octave away.`);

  const signed = sung.map((n) => n.median);
  const avg = mean(signed);
  const flatCount = signed.filter((d) => d < -tol.g).length;
  const sharpCount = signed.filter((d) => d > tol.g).length;
  if (avg < -tol.g * 0.75 && flatCount >= Math.ceil(sung.length / 2)) {
    tips.push('Overall you are a bit LOW (flat). Think the note slightly higher before you sing, keep a light smile, and give more breath.');
  } else if (avg > tol.g * 0.75 && sharpCount >= Math.ceil(sung.length / 2)) {
    tips.push('Overall you are a bit HIGH (sharp). Relax your throat and jaw; do not push the sound.');
  } else {
    const worst = [...sung].sort((x, y) => Math.abs(y.median) - Math.abs(x.median))[0];
    if (Math.abs(worst.median) > tol.g) {
      tips.push(`${swarText(worst.semi)} was ${Math.abs(worst.median)} cents ${worst.median < 0 ? 'low' : 'high'}. Listen to it again and aim ${worst.median < 0 ? 'a little higher' : 'a little lower'}.`);
    }
  }
  const shaky = sung.filter((n) => n.sd > 25);
  if (shaky.length >= Math.max(1, Math.ceil(sung.length / 2))) {
    tips.push('Your voice is shaking. Breathe from the stomach, sing a little softer, and keep the air flowing steadily.');
  }
  if (kind === 'hold') {
    const h = ns[0];
    if (h.drift < -15) tips.push(`Your note slowly dropped (${h.drift} cents) as your breath ran out. Take a bigger breath and keep support till the end.`);
    if (h.drift > 15) tips.push(`Your note slowly rose (+${h.drift} cents). Stay relaxed while holding.`);
  }
  if (sc.late) tips.push('You started late. Start right after the second tick.');
  if (sc.score != null && (tips.length === stretch.length || sc.score >= 85)) tips.unshift(sc.score >= 85 ? 'Very good, close to perfect sur! 👏' : 'Good. Repeat it once more to make it solid.');
  return tips;
}

// whole lesson: which swars are weak?
export function lessonSummary(attempts, tol) {
  const per = {};
  for (const at of attempts) for (const n of at.notes) {
    if (n.grade === 'miss' || n.median === null || (n.stretch && n.grade === 'bad')) continue;
    (per[n.semi] ||= []).push(n.median);
  }
  const rows = Object.entries(per).map(([semi, arr]) => ({
    semi: +semi, n: arr.length, mean: Math.round(mean(arr)), abs: Math.round(mean(arr.map(Math.abs))),
  })).sort((a, b) => a.semi - b.semi);
  const weak = rows.filter((r) => r.abs > tol.g).sort((a, b) => b.abs - a.abs);
  const sc = attempts.map((a) => a.score).filter((x) => x != null);
  const avg = sc.length ? Math.round(mean(sc)) : 0;
  return { avg, rows, weak };
}
