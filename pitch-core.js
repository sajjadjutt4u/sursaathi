// YIN pitch detector (de Cheveigné & Kawahara 2002) with parabolic interpolation.
// Pure function: used by the AudioWorklet (live) and by Node tests.
// buf: Float32Array window (2048 samples works well at 44.1/48 kHz).
// Returns { f0 (Hz, 0 = no pitch), clarity (0..1, 1 = perfectly periodic), rms }.

export function yin(buf, sr, fmin = 65, fmax = 1100, thresh = 0.12) {
  const N = buf.length;
  let rms = 0;
  for (let i = 0; i < N; i++) rms += buf[i] * buf[i];
  rms = Math.sqrt(rms / N);
  if (rms < 1e-4) return { f0: 0, clarity: 0, rms };

  const tauMin = Math.max(2, Math.floor(sr / fmax));
  const tauMax = Math.min(Math.floor(sr / fmin), Math.floor(N / 2) - 1);
  const W = N - tauMax - 1; // so buf[i + tau] stays inside for tau <= tauMax + 1
  const d = new Float32Array(tauMax + 2);

  // difference function
  for (let tau = 1; tau <= tauMax + 1; tau++) {
    let s = 0;
    for (let i = 0; i < W; i++) {
      const x = buf[i] - buf[i + tau];
      s += x * x;
    }
    d[tau] = s;
  }
  // cumulative mean normalised difference
  d[0] = 1;
  let run = 0;
  for (let tau = 1; tau <= tauMax + 1; tau++) {
    run += d[tau];
    d[tau] = run > 0 ? (d[tau] * tau) / run : 1;
  }

  // first dip under the threshold, then walk to its local minimum
  let tau = -1;
  for (let t = tauMin; t <= tauMax; t++) {
    if (d[t] < thresh) {
      while (t + 1 <= tauMax && d[t + 1] < d[t]) t++;
      tau = t;
      break;
    }
  }
  if (tau < 0) {
    let best = tauMin;
    for (let t = tauMin; t <= tauMax; t++) if (d[t] < d[best]) best = t;
    if (d[best] > 0.3) return { f0: 0, clarity: 1 - d[best], rms };
    tau = best;
  }

  let better = tau;
  if (tau > 1 && tau < tauMax) {
    const a = d[tau - 1], b = d[tau], c = d[tau + 1];
    const den = a + c - 2 * b;
    if (den > 0) better = tau + (a - c) / (2 * den);
  }
  return { f0: sr / better, clarity: Math.max(0, 1 - d[tau]), rms };
}
