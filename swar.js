// Swar (sargam) helpers. Internally a note is a semitone number relative to Sa:
// 0 = Sa, 7 = Pa, 12 = taar (high) Sa, -5 = mandra (low) Pa.
// Phrase codes (Bhatkhande style letters):
//   S r R g G m M P d D n N   (small r g d n = komal, m = shuddh Ma, M = tivra Ma)
//   ".P" = mandra (low) Pa, "S'" = taar (high) Sa, "-" = hold the previous note one more beat.

export const CODES = ['S', 'r', 'R', 'g', 'G', 'm', 'M', 'P', 'd', 'D', 'n', 'N'];
export const SWAR = [
  { name: 'Sa', full: 'Sa' },
  { name: 'Re', full: 'komal Re', komal: true },
  { name: 'Re', full: 'Re' },
  { name: 'Ga', full: 'komal Ga', komal: true },
  { name: 'Ga', full: 'Ga' },
  { name: 'Ma', full: 'Ma' },
  { name: 'Ma', full: 'tivra Ma', tivra: true },
  { name: 'Pa', full: 'Pa' },
  { name: 'Dha', full: 'komal Dha', komal: true },
  { name: 'Dha', full: 'Dha' },
  { name: 'Ni', full: 'komal Ni', komal: true },
  { name: 'Ni', full: 'Ni' },
];
export const SHUDDH = new Set([0, 2, 4, 5, 7, 9, 11]);
export const WEST = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
// Harmonium key names used by teachers in Pakistan/India
export const HARMONIUM = {
  C: 'safed 1', 'C#': 'kaali 1', D: 'safed 2', 'D#': 'kaali 2', E: 'safed 3', F: 'safed 4',
  'F#': 'kaali 3', G: 'safed 5', 'G#': 'kaali 4', A: 'safed 6', 'A#': 'kaali 5', B: 'safed 7',
};

export const midiToFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);
export const freqToMidi = (f) => 69 + 12 * Math.log2(f / 440);
export const mod12 = (n) => ((n % 12) + 12) % 12;

export function westName(midi) {
  const m = Math.round(midi);
  return WEST[mod12(m)] + (Math.floor(m / 12) - 1);
}
export function harmoniumName(midi) {
  return HARMONIUM[WEST[mod12(Math.round(midi))]];
}

export function parseNote(tok) {
  let s = tok, oct = 0;
  while (s.startsWith('.')) { oct--; s = s.slice(1); }
  while (s.endsWith("'")) { oct++; s = s.slice(0, -1); }
  const i = CODES.indexOf(s);
  if (i < 0) throw new Error('Unknown swar code: ' + tok);
  return i + 12 * oct;
}

export function swarParts(semi) {
  const deg = mod12(semi);
  return { deg, oct: Math.floor(semi / 12), ...SWAR[deg] };
}

// HTML with Bhatkhande marks: komal = underline, tivra = tick on top,
// mandra (low) = dot below, taar (high) = dot above.
export function swarHTML(semi) {
  const p = swarParts(semi);
  const cls = ['sw'];
  if (p.komal) cls.push('komal');
  if (p.tivra) cls.push('tivra');
  if (p.oct < 0) cls.push('mandra');
  if (p.oct > 0) cls.push('taar');
  return `<span class="${cls.join(' ')}">${p.name}</span>`;
}

// Plain text for tips: "komal Ga", "Pa (low)", "Sa (high)"
export function swarText(semi) {
  const p = swarParts(semi);
  const o = p.oct < 0 ? ' (low)' : p.oct > 0 ? ' (high)' : '';
  return p.full + o;
}

// semitone -> phrase code, e.g. -5 -> ".P", 12 -> "S'", 3 -> "g"
export function tokOf(semi) {
  const p = swarParts(semi);
  return (p.oct < 0 ? '.'.repeat(-p.oct) : '') + CODES[p.deg] + (p.oct > 0 ? "'".repeat(p.oct) : '');
}
