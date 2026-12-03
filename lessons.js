// Course content. Method and road: ../COURSE.md
//
// Progress is by MASTERY, not by time: practise a lesson as much as you like; the next
// lesson unlocks only when you pass this lesson's TEST with 85+. Tests are generated
// fresh every time (random phrases in the same skill), so they cannot be memorised.
//
// Lesson types:
//   setup : find your Sa (voice range test)
//   hold  : teacher sings a swar, you hold it steady
//   call  : ustad-shagird call and response: teacher sings, you repeat
//   ear   : call with hidden notes (pehchaan)
//   quiz  : listen and choose the answer (chords, intervals) — no singing
//   free  : free riyaz with tanpura + meter
//   range : range builder (finds and grows your highest/lowest notes)
//   mix   : daily test mixing every lesson you have mastered
//   info  : a guide page
// Phrase notation: S R G m P D N, komal r g d n, tivra M, ".P" = low Pa, "S'" = high Sa,
// "-" = hold the previous note one more beat, "~G" = glide (meend) slowly into G.
// A test item: {kind:'call', phrase, beat, hide} | {kind:'hold', tok, sec} | {kind:'quiz', ...}.

import { parseNote } from './swar.js';
import { HOWTO_HTML, VOICECARE_HTML } from './guides.js';

const SAPTAK = ['S', 'R', 'G', 'm', 'P', 'D', 'N', "S'"];
const KAFI = ['S', 'R', 'g', 'm', 'P', 'D', 'n', "S'"];
const BHAIRAV = ['S', 'r', 'G', 'm', 'P', 'd', 'N', "S'"];
const YAMAN = ['S', 'R', 'G', 'M', 'P', 'D', 'N', "S'"];
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const shuffle = (arr) => arr.map((x) => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);

// random melodic walk inside a pool (steps of at most maxStep), starting on Sa,
// with a few random long notes, ending with a held note
function walk(pool, len, maxStep = 1, start = 'S') {
  let i = Math.max(0, pool.indexOf(start));
  const out = [pool[i]];
  while (out.length < len) {
    let s;
    do { s = rnd(-maxStep, maxStep); } while (s === 0 || i + s < 0 || i + s >= pool.length);
    i += s;
    out.push(pool[i]);
  }
  const toks = [];
  out.forEach((t, k) => { toks.push(t); if (k < out.length - 1 && Math.random() < 0.2) toks.push('-'); });
  toks.push('-');
  return toks.join(' ');
}
const walks = (n, pool, lenA, lenB, maxStep, beat) =>
  Array.from({ length: n }, () => ({ kind: 'call', phrase: walk(pool, rnd(lenA, lenB), maxStep), beat }));

// alankar pattern from a random start, up or down
function alankar(groupSize, scale = SAPTAK) {
  const s = Math.random() < 0.5 ? scale : [...scale].reverse();
  const steps = 3;
  const i = rnd(0, s.length - groupSize - steps + 1);
  const toks = [];
  for (let k = 0; k < steps; k++) for (let g = 0; g < groupSize; g++) toks.push(s[i + k + g]);
  toks.push('-');
  return toks.join(' ');
}

// meend: glide between two swars of a scale, both held
function meend(scale) {
  const a = rnd(0, scale.length - 3), b = Math.min(scale.length - 1, a + rnd(1, 3));
  const [x, y] = Math.random() < 0.5 ? [scale[a], scale[b]] : [scale[b], scale[a]];
  return `${x} - ~${y} - -`;
}

export function earItems(pool, count, beat) {
  const out = [];
  let last = null;
  for (let i = 0; i < count; i++) {
    let x;
    do { x = pick(pool); } while (x === last);
    last = x;
    out.push({ kind: 'call', phrase: `S - ${x} - -`, beat, hide: true });
  }
  return out;
}

// listening quizzes ------------------------------------------------------------
const CHORDS = [
  { key: 'major', label: 'Major (happy)', semis: [0, 4, 7] },
  { key: 'minor', label: 'Minor (sad)', semis: [0, 3, 7] },
  { key: 'fifth', label: 'Sa + Pa only (open)', semis: [0, 7] },
];
const ROOTS = ['.P', '.D', 'S', 'R', 'G', 'm', 'P'];
export function chordQuiz(n) {
  return Array.from({ length: n }, () => {
    const c = pick(CHORDS);
    const root = parseNote(pick(ROOTS));
    return {
      kind: 'quiz', prompt: 'Listen: which chord is it?', answer: c.key,
      choices: CHORDS.map((x) => ({ key: x.key, label: x.label })),
      play: [{ semis: c.semis.map((s) => root + s), dur: 1.6 }, { arp: c.semis.map((s) => root + s), dur: 0.45 }],
    };
  });
}
// all 12 notes from Sa (C3 = Sa: these are C, C#, D ... B)
const CHROMA = [['S', 'Sa'], ['r', 'komal Re'], ['R', 'Re'], ['g', 'komal Ga'], ['G', 'Ga'], ['m', 'Ma'], ['M', 'tivra Ma'],
  ['P', 'Pa'], ['d', 'komal Dha'], ['D', 'Dha'], ['n', 'komal Ni'], ['N', 'Ni']];
export function noteNameQuiz(n) {
  return Array.from({ length: n }, () => {
    const ans = pick(CHROMA.slice(1));
    const ai = CHROMA.indexOf(ans);
    // choices: the answer, its two neighbours (the hard C vs C# cases) and one random
    const near = [CHROMA[ai - 1], CHROMA[(ai + 1) % 12]].filter((x) => x && x[0] !== 'S');
    const pool = shuffle(CHROMA.slice(1).filter((x) => x !== ans && !near.includes(x)));
    const opts = shuffle([ans, ...near, ...pool].slice(0, 4));
    return {
      kind: 'quiz', prompt: 'You hear Sa, then another note. Which note is it?', answer: ans[0], showWest: true,
      choices: opts.map(([k, label]) => ({ key: k, label })),
      play: [{ arp: [0, parseNote(ans[0])], dur: 0.9 }],
    };
  });
}
const INTERVALS = [['R', 'Re'], ['g', 'komal Ga'], ['G', 'Ga'], ['m', 'Ma'], ['P', 'Pa'], ['D', 'Dha'], ['n', 'komal Ni'], ['N', 'Ni'], ["S'", "high Sa"]];
export function intervalQuiz(n) {
  return Array.from({ length: n }, () => {
    const opts = shuffle(INTERVALS).slice(0, 4);
    const ans = pick(opts);
    return {
      kind: 'quiz', prompt: 'You hear Sa, then a second swar. Which swar is it?', answer: ans[0],
      choices: opts.map(([k, label]) => ({ key: k, label })),
      play: [{ arp: [0, parseNote(ans[0])], dur: 0.8 }],
    };
  });
}

// -----------------------------------------------------------------------------
export const LESSONS = [
  // ---------------- TOOLS (always open) ----------------
  { id: 'howto', week: 0, type: 'info', title: '📖 How to use SurSaathi', html: HOWTO_HTML, why: 'Read this once before your first lesson.', how: '' },
  { id: 'voicecare', week: 0, type: 'info', title: '🍯 Voice care (food, throat)', html: VOICECARE_HTML, why: "A singer's voice is an instrument made of muscle. Look after it every day.", how: '' },
  {
    id: 'free', week: 0, type: 'free', title: '🎶 Free riyaz (tanpura + meter)',
    why: 'Sing anything with the tanpura and watch your sur live. Warm up and explore.',
    how: 'Press Practice. Sing slowly on "aa". The line turns green when you sit exactly on a swar.',
  },
  {
    id: 'range', week: 0, type: 'range', title: '📈 Range builder',
    why: 'Finds your real highest and lowest clean notes today, and grows them slowly week by week.',
    how: 'The teacher sings one note at a time, going up one step each time; hold each for 2 seconds. When you cannot hold a note cleanly twice, it goes back to Sa and goes down. NEVER push or strain. At most once a day, after warming up.',
  },
  {
    id: 'mix', week: 0, type: 'mix', title: '🎯 Daily test (mix)',
    why: 'Random questions from every lesson you have mastered, so nothing is forgotten. Different every day.',
    how: 'Do it once a day before new work. If one lesson scores low, the app tells you to revise it.',
  },

  // ---------------- WEEK 1: foundation ----------------
  {
    id: 'w1-sa', week: 1, type: 'setup', title: '1. Find your Sa',
    why: 'Sa is your home note: every other swar is measured from it. We use the professional standard: Sa = exactly C3 (safed 1, tuned to A = 440 Hz), so sargam matches the keyboard and you learn real note names from day one.',
    how: 'Press ▶ Hear Sa, then Save. Optional: sing your lowest and highest comfortable notes to check that C3 fits your voice. Saving your Sa unlocks lesson 2.',
  },
  {
    id: 'w1-hold-sa', week: 1, type: 'hold', title: '2. Sa sadhana: hold Sa', notes: ['S', 'S', 'S'], holdSec: 5,
    test: () => [{ kind: 'hold', tok: 'S', sec: 6 }, { kind: 'hold', tok: 'S', sec: rnd(6, 8) }],
    why: 'Sa sadhana is the first riyaz in every gharana. A steady Sa is the base of all good singing.',
    how: 'Listen to Sa, then hold "aa" on Sa. Keep it straight like a line: no shaking, no sliding. Test: hold Sa 6–8 seconds.',
  },
  {
    id: 'w1-sa-pa', week: 1, type: 'call', title: '3. Sa and Pa', beat: 0.9,
    phrases: ['S - - -', 'P - - -', 'S - P -', 'P - S -', '.P - S -'],
    test: () => walks(5, ['.P', 'S', 'P'], 2, 3, 2, 0.9),
    why: 'Sa and Pa are the two fixed pillars of music (the tanpura plays them). Hit them well and the rest becomes easy.',
    how: 'Listen to the phrase, wait for the two ticks, then sing the same thing on "aa" (or say the swar names).',
  },
  {
    id: 'w1-steps', week: 1, type: 'call', title: '4. Small steps: Sa Re Ga', beat: 0.8,
    phrases: ['S R S -', 'S R G -', 'G R S -', 'S R G R S -'],
    test: () => walks(5, ['S', 'R', 'G'], 4, 5, 1, 0.8),
    why: 'Close swars train your ear to hear small differences. Many beginners sing Ga too low: watch it.',
    how: 'Repeat each phrase after the teacher. Each swar gets one beat.',
  },
  {
    id: 'w1-five', week: 1, type: 'call', title: '5. Up to Pa and back', beat: 0.8,
    phrases: ['S R G m P -', 'P m G R S -', 'S R G m P m G R S -'],
    test: () => walks(5, ['S', 'R', 'G', 'm', 'P'], 5, 7, 2, 0.8),
    why: 'The first half of the saptak (scale). Going up (aroh) and coming down (avroh) cleanly is the core skill.',
    how: 'Sing every swar clearly; do not slide between them.',
  },
  {
    id: 'w1-hold-each', week: 1, type: 'hold', title: '6. Hold each swar', notes: ['S', 'R', 'G', 'm', 'P'], holdSec: 3,
    test: () => shuffle(['R', 'G', 'm', 'P']).slice(0, 3).concat(['S']).map((tok) => ({ kind: 'hold', tok, sec: 4 })),
    why: 'Holding a swar shows whether you really sit on it or only pass through it.',
    how: 'Listen, then hold each swar. Keep the needle in the middle. Test: random swars, 4 seconds each.',
  },
  {
    id: 'w1-twelve', week: 1, type: 'hold', title: 'All 12 notes (C to B)', notes: ['S', 'r', 'R', 'g', 'G', 'm', 'M', 'P', 'd', 'D', 'n', 'N'], holdSec: 3,
    test: () => shuffle(['r', 'R', 'g', 'G', 'm', 'M', 'P', 'd', 'D', 'n', 'N']).slice(0, 6).map((tok) => ({ kind: 'hold', tok, sec: 4 })),
    why: 'Music has 12 notes, not 7: the black keys (C#, D#, F#, G#, A#) are the komal and tivra swars. A professional sings each one exactly, so we start on day one.',
    how: 'Listen, then hold each note 3 seconds, from Sa (C) up through every black and white key to Ni (B). Watch the big note name: C# must not drift to C or D. Test: 6 random notes, 4 seconds each.',
  },
  {
    id: 'w1-names', week: 1, type: 'quiz', title: 'Hear the 12 notes (C vs C#)', count: 10,
    make: () => noteNameQuiz(10), test: () => noteNameQuiz(12),
    why: 'Your ear must know every note by name, both ways: Sa Re Ga and C D E. Then you can write down any song you hear.',
    how: 'You hear Sa (C), then a second note. Choose its name. The choices include the notes right next to it (like C# vs D), because that is the hard part. Replay as much as you like; check on the harmonium.',
  },
  {
    id: 'w1-kharaj', week: 1, type: 'call', title: '7. Low notes (kharaj)', beat: 0.9,
    phrases: ['S - .N - .D - .P -', '.P - .D - .N - S -', '.P - S -'],
    test: () => walks(4, ['.P', '.D', '.N', 'S'], 4, 5, 1, 0.9),
    why: 'Kharaj riyaz (low notes) makes the voice deep, strong and stable. Qawwals and classical singers do it every morning.',
    how: 'Sing soft and relaxed. Notes outside your range are marked "stretch" and do not lower your score.',
  },
  {
    id: 'w1-geet', week: 1, type: 'call', title: '8. Slow geet 1 (Sa to Pa)', beat: 0.7,
    phrases: ['S - R G - - R -', 'G - m P - - - -', 'P m G - R G R -', 'R - G R S - - -'],
    test: () => ['S - R G - - R -', 'G - m P - - - -', 'P m G - R G R -', 'R - G R S - - -'].map((phrase) => ({ kind: 'call', phrase, beat: 0.7, hide: true })),
    why: 'Your first song: a slow original melody with long notes, like a real song line. Long notes must stay steady.',
    how: 'Practice with the notes visible, singing the swar names, then on "aa". Test: sing it from memory (notes hidden).',
  },

  // ---------------- WEEK 2: full scale ----------------
  {
    id: 'w2-saptak', week: 2, type: 'call', title: '9. Full saptak (scale)', beat: 0.75,
    phrases: ["S R G m P D N S' -", "S' N D P m G R S -"],
    test: () => walks(4, SAPTAK, 6, 8, 2, 0.75),
    why: 'The full scale up to high Sa and back. Ni (just under high Sa) is usually sung too low: keep it bright.',
    how: 'Take a full breath before each phrase.',
  },
  {
    id: 'w2-alankar-1', week: 2, type: 'call', title: '10. Alankar 1 (pairs)', beat: 0.6,
    phrases: ['S R R G G m m P -', "P D D N N S' -", "S' N N D D P -", 'P m m G G R R S -'],
    test: () => Array.from({ length: 4 }, () => ({ kind: 'call', phrase: alankar(2), beat: 0.6 })),
    why: 'Alankars are pattern exercises. They build control, speed and memory of the swars. Every teacher uses them.',
    how: 'Pattern: Sa Re, Re Ga, Ga Ma... Keep every swar the same length. Test: starts on a random swar, up or down.',
  },
  {
    id: 'w2-alankar-2', week: 2, type: 'call', title: '11. Alankar 2 (threes)', beat: 0.55,
    phrases: ['S R G R G m G m P -', "m P D P D N D N S' -", "S' N D N D P D P m -", 'P m G m G R G R S -'],
    test: () => Array.from({ length: 4 }, () => ({ kind: 'call', phrase: alankar(3), beat: 0.55 })),
    why: 'Groups of three: Sa Re Ga, Re Ga Ma, Ga Ma Pa... the most famous beginner alankar.',
    how: 'Slow and clean is better than fast and messy. Use the Speed setting in practice (the test uses normal speed).',
  },
  {
    id: 'w2-ear', week: 2, type: 'ear', title: '12. Ear test (pehchaan)', beat: 0.9, count: 8,
    pool: ['R', 'G', 'm', 'P', 'D', 'N', "S'"], hideTargets: true,
    test: () => earItems(['R', 'G', 'm', 'P', 'D', 'N', "S'"], 10, 0.9),
    why: 'A real musician can hear a swar and sing it back without seeing it. This builds that ear.',
    how: 'The teacher sings Sa and then one hidden swar. Sing both back. The answer is shown after you sing. Tip: play swars on the harmonium and name them.',
  },
  {
    id: 'w2-hold-scale', week: 2, type: 'hold', title: '13. Hold the whole saptak', notes: SAPTAK, holdSec: 3,
    test: () => shuffle(SAPTAK).slice(0, 5).map((tok) => ({ kind: 'hold', tok, sec: 4 })),
    why: 'Steady sur on every swar = a voice people trust.',
    how: 'Hold each swar 3 seconds. Breathe between swars. Test: 5 random swars, 4 seconds each.',
  },
  {
    id: 'w2-geet', week: 2, type: 'call', title: '14. Slow geet 2 (full saptak)', beat: 0.5,
    phrases: ['S - R G m - G R', 'G - m P - - - -', 'D P m G R - G m', 'G R S - - - - -'],
    test: () => ['S - R G m - G R', 'G - m P - - - -', 'D P m G R - G m', 'G R S - - - - -'].map((phrase) => ({ kind: 'call', phrase, beat: 0.5, hide: true })),
    why: 'A melody with rhythm and long notes across the scale.',
    how: 'Sing it with the sargam names first, then on "aa". Test: from memory (notes hidden).',
  },

  // ---------------- WEEK 3: ear for harmony + komal swars ----------------
  {
    id: 'w3-chords', week: 3, type: 'quiz', title: '15. Chord ear quiz', count: 10,
    make: () => chordQuiz(10), test: () => chordQuiz(12),
    why: 'Songs are built on chords. Hearing major (bright) vs minor (sad) is the base for composing and for singing with music.',
    how: 'Listen to the chord (played together, then one by one) and choose. Use ▶ Replay as many times as you want. Play chords yourself on the harmonium (Play: Major / Minor).',
  },
  {
    id: 'w3-kafi', week: 3, type: 'call', title: '16. Komal Ga and komal Ni (Kafi)', beat: 0.8,
    phrases: ['S R g - R S -', 'g m P - m g R -', "P D n S' - n D P -", "S R g m P D n S' -", "S' n D P m g R S -"],
    test: () => walks(5, KAFI, 5, 7, 2, 0.8),
    why: 'Komal (soft) Ga and Ni give the folk, Sufi and sad-song colour heard in kafis and many qawwalis. They sit a half step below Ga and Ni.',
    how: 'Listen closely: komal Ga is lower than Ga. Check it on the harmonium (black key between Re and Ga).',
  },
  {
    id: 'w3-intervals', week: 3, type: 'quiz', title: '17. Interval ear quiz', count: 10,
    make: () => intervalQuiz(10), test: () => intervalQuiz(12),
    why: 'Knowing every swar by its distance from Sa lets you write down any melody you hear: the key skill for composing.',
    how: 'You hear Sa, then another swar. Choose its name. Replay is allowed.',
  },
  {
    id: 'w3-bhairav', week: 3, type: 'call', title: '18. Komal Re and komal Dha (Bhairav)', beat: 0.85,
    phrases: ['S r - S -', 'S r G m -', "P d - P -", "m P d N S' -", "S' N d P m G r S -"],
    test: () => walks(5, BHAIRAV, 4, 6, 2, 0.85),
    why: 'Komal Re and Dha make the serious, devotional morning colour (Bhairav). Hard for beginners: they want to slip to normal Re/Dha.',
    how: 'Keep komal Re very close to Sa. Slow speed helps.',
  },
  {
    id: 'w3-yaman', week: 3, type: 'call', title: '19. Tivra Ma (Yaman)', beat: 0.8,
    phrases: ['G M P -', 'N R G M P -', "M D N S' -", "S' N D P M G R S -"],
    test: () => walks(5, YAMAN, 5, 7, 2, 0.8),
    why: 'Tivra (sharp) Ma is the bright evening colour of Yaman, used in countless romantic songs.',
    how: 'Tivra Ma is a half step above Ma: keep it bright, close to Pa.',
  },

  // ---------------- WEEK 4: expression and breath ----------------
  {
    id: 'w4-meend', week: 4, type: 'call', title: '20. Meend (slow glide)', beat: 0.8,
    phrases: ['S - ~G - -', 'G - ~S - -', 'P - ~m - -', "P - ~S' - -", 'm - ~R - -'],
    test: () => Array.from({ length: 5 }, () => ({ kind: 'call', phrase: meend(SAPTAK), beat: 0.8 })),
    why: 'Meend is the slow, smooth glide between swars: the soul of ghazal, Sufi and Bollywood singing.',
    how: 'Hold the first swar, then glide slowly and evenly (no jump) and land exactly on the second swar. Only the landing is scored.',
  },
  {
    id: 'w4-breath', week: 4, type: 'hold', title: '21. Long breath: 10-second Sa and Pa', notes: ['S', 'P', 'S'], holdSec: 10,
    test: () => [{ kind: 'hold', tok: 'S', sec: 10 }, { kind: 'hold', tok: pick(['P', 'G', 'm']), sec: 10 }],
    why: 'Long, steady notes need breath control. Qawwals hold lines for 10–20 seconds; this is the first step.',
    how: 'Big breath from the stomach (not shoulders), then hold. Do not let the note drop at the end.',
  },
  {
    id: 'w4-geet', week: 4, type: 'call', title: '22. Slow geet 3 (Kafi colour)', beat: 0.55,
    phrases: ['S - R g - - R S', 'R g m P - - - -', 'P - D n D P m g', 'R - g R S - - -'],
    test: () => ['S - R g - - R S', 'R g m P - - - -', 'P - D n D P m g', 'R - g R S - - -'].map((phrase) => ({ kind: 'call', phrase, beat: 0.55, hide: true })),
    why: 'An original Sufi-style melody with komal Ga and Ni: your first "real song" colour.',
    how: 'Sing with feeling but stay on sur. Test: from memory.',
  },
];

// lessons that are part of the locked path, in order; numbered automatically
export const PATH = LESSONS.filter((L) => L.week >= 1);
PATH.forEach((L, i) => { L.title = `${i + 1}. ${L.title.replace(/^\d+\.\s*/, '')}`; });

export function layoutPhrase(str, beat) {
  const notes = [];
  for (let tk of str.trim().split(/\s+/)) {
    if (tk === '-') {
      notes[notes.length - 1].dur += beat;
    } else {
      const glide = tk.startsWith('~');
      if (glide) tk = tk.slice(1);
      const prev = notes[notes.length - 1];
      notes.push({ semi: parseNote(tk), start: prev ? prev.start + prev.dur : 0, dur: beat, tok: tk, glide });
    }
  }
  return notes;
}

// practice items (fixed, with notation visible)
export function practiceItems(L, speed = 1) {
  if (L.type === 'hold') return L.notes.map((tok) => ({ kind: 'hold', tok, sec: L.holdSec }));
  if (L.type === 'ear') return earItems(L.pool, L.count, L.beat / speed);
  if (L.type === 'quiz') return L.make();
  return (L.phrases || []).map((phrase) => ({ kind: 'call', phrase, beat: L.beat / speed, hide: !!L.hideTargets }));
}
