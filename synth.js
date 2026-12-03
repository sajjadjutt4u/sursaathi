// Sound makers, all synthesized offline with Web Audio (no samples, no internet):
//  - tanpura drone (Pa - Sa - Sa - low Sa pluck cycle)
//  - "teacher" voice: sawtooth through 'aa' vowel formants, with soft vibrato
//  - metronome tick
// Every sound goes through master -> speakers. A separate 'student' path (demo mode)
// feeds the pitch detector only and is never heard.

export class Synth {
  constructor(ctx) {
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.connect(ctx.destination);

    this.droneBus = ctx.createGain();
    this.droneDuck = ctx.createGain();
    this.droneBus.connect(this.droneDuck).connect(this.master);
    this.voiceBus = ctx.createGain();
    this.voiceBus.connect(this.master);
    this.tickBus = ctx.createGain();
    this.tickBus.gain.value = 0.5;
    this.tickBus.connect(this.master);

    // tanpura tone: rich harmonics, the 'jawari' buzz is approximated by
    // strong upper partials that a lowpass slowly closes.
    const H = 40, re = new Float32Array(H), im = new Float32Array(H);
    for (let n = 1; n < H; n++) im[n] = (n === 1 ? 0.6 : 1) / Math.pow(n, 0.85) * (n % 2 ? 1 : 0.85);
    this.tanpuraWave = ctx.createPeriodicWave(re, im);

    this.droneOn = false;
    this.droneTimer = null;
    this.nextCycle = 0;
    this.saHz = 146.83;
  }

  setMuted(m) { this.master.gain.value = m ? 0 : 1; }
  setDroneVolume(v) {
    this.droneVol = v * 0.6;
    if (this.droneOn) this.droneBus.gain.value = this.droneVol;
  }
  setVoiceVolume(v) { this.voiceBus.gain.value = v; }
  setSa(hz) { this.saHz = hz; }

  // ---------- tanpura ----------
  pluck(freq, when, vol = 1) {
    const ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(0.16 * vol, when + 0.015);
    g.gain.setTargetAtTime(0, when + 0.05, 1.5);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(7000, when);
    lp.frequency.setTargetAtTime(1500, when, 1.2);
    const o1 = ctx.createOscillator(), o2 = ctx.createOscillator();
    o1.setPeriodicWave(this.tanpuraWave);
    o2.setPeriodicWave(this.tanpuraWave);
    o1.frequency.value = freq;
    o2.frequency.value = freq * 1.0011; // slight detune = string shimmer
    o1.connect(g); o2.connect(g);
    g.connect(lp).connect(this.droneBus);
    o1.start(when); o2.start(when);
    o1.stop(when + 6); o2.stop(when + 6);
  }

  startDrone() {
    if (this.droneOn) return;
    this.droneOn = true;
    const g = this.droneBus.gain;
    g.cancelScheduledValues(this.ctx.currentTime);
    g.setValueAtTime(this.droneVol ?? 0.3, this.ctx.currentTime);
    this.nextCycle = this.ctx.currentTime + 0.1;
    const cycle = 4.2;
    const schedule = () => {
      while (this.nextCycle < this.ctx.currentTime + 0.6) {
        const sa = this.saHz, t = this.nextCycle;
        this.pluck(sa * Math.pow(2, -5 / 12), t, 0.9); // mandra Pa
        this.pluck(sa, t + 1.05, 0.8);                  // Sa
        this.pluck(sa, t + 2.1, 0.8);                   // Sa
        this.pluck(sa / 2, t + 3.15, 1.0);              // kharaj (low) Sa
        this.nextCycle += cycle;
      }
    };
    schedule();
    this.droneTimer = setInterval(schedule, 150);
  }
  stopDrone() {
    this.droneOn = false;
    clearInterval(this.droneTimer);
    const t = this.ctx.currentTime;
    const g = this.droneBus.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0, t + 0.3);
  }
  // without headphones the drone leaks into the mic: dip it while the student sings
  duckDrone(from, to) {
    const g = this.droneDuck.gain;
    g.setTargetAtTime(0.0, from, 0.05);
    g.setTargetAtTime(1.0, to, 0.2);
  }

  // ---------- voice ----------
  // notes: [{semi, start, dur}] (seconds, relative to t0). opts.dest: node to play into,
  // opts.cents: per-note pitch error (demo student), opts.lag: late start (s)
  playPhrase(notes, t0, saHz, opts = {}) {
    const ctx = this.ctx;
    const dest = opts.dest || this.voiceBus;
    const lag = opts.lag || 0;
    const cents = opts.cents || [];
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    const vib = ctx.createOscillator();
    vib.frequency.value = 5.3;
    const vibG = ctx.createGain();
    vibG.gain.value = 0;
    vib.connect(vibG).connect(o.detune);

    const pre = ctx.createBiquadFilter();
    pre.type = 'lowpass';
    pre.frequency.value = 3800;
    const sum = ctx.createGain();
    sum.gain.value = 2.2;
    // 'aa' vowel formants
    for (const [f, q, g] of [[750, 6, 1], [1150, 8, 0.55], [2500, 10, 0.25], [3300, 12, 0.1]]) {
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = f;
      bp.Q.value = q;
      const gg = ctx.createGain();
      gg.gain.value = g;
      pre.connect(bp).connect(gg).connect(sum);
    }
    const dry = ctx.createGain(); // a little dry signal keeps the fundamental clear
    dry.gain.value = 0.25;
    pre.connect(dry).connect(sum);
    const env = ctx.createGain();
    env.gain.value = 0;
    o.connect(pre);
    sum.connect(env).connect(dest);

    env.gain.setValueAtTime(0, t0);
    let prevF = null;
    notes.forEach((n, i) => {
      const a = t0 + n.start + lag, b = a + n.dur;
      const f = saHz * Math.pow(2, (n.semi + (cents[i] || 0) / 100) / 12);
      const next = notes[i + 1];
      if (i === 0) o.frequency.setValueAtTime(f, a);
      else if (n.glide) { // meend: slow even glide over 60% of the note
        o.frequency.setValueAtTime(prevF, a);
        o.frequency.exponentialRampToValueAtTime(f, a + n.dur * 0.6);
      } else o.frequency.setTargetAtTime(f, a - 0.02, 0.03); // quick natural glide
      env.gain.setTargetAtTime(0.8, a, 0.03);
      if (!(next && next.glide)) env.gain.setTargetAtTime(0.45, b - 0.07, 0.02); // small dip = new syllable
      if (!n.glide) {
        vibG.gain.setValueAtTime(0, a);
        vibG.gain.linearRampToValueAtTime(n.dur > 0.7 ? 14 : 5, a + Math.min(0.6, n.dur * 0.7));
      }
      prevF = f;
    });
    const last = notes[notes.length - 1];
    const end = t0 + last.start + last.dur + lag;
    env.gain.setTargetAtTime(0, end - 0.04, 0.04);
    o.start(t0); vib.start(t0);
    o.stop(end + 0.5); vib.stop(end + 0.5);
    return end;
  }

  // ---------- harmonium (reed organ) ----------
  // noteOn returns a handle; call noteOff(handle) to release.
  noteOn(freq, vol = 0.22, at = null) {
    const ctx = this.ctx, t = at ?? ctx.currentTime;
    if (!this.harmBus) {
      this.harmBus = ctx.createGain();
      this.harmBus.gain.value = 0.8;
      const lfo = ctx.createOscillator(), lg = ctx.createGain(); // gentle bellows tremolo
      lfo.frequency.value = 4.2;
      lg.gain.value = 0.06;
      lfo.connect(lg).connect(this.harmBus.gain);
      lfo.start();
      this.harmBus.connect(this.master);
    }
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.04);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2600;
    const oscs = [[1, 'sawtooth', 1], [1.0025, 'square', 0.5], [2, 'sawtooth', 0.25]].map(([m, type, a]) => {
      const o = ctx.createOscillator(), og = ctx.createGain();
      o.type = type;
      o.frequency.value = freq * m;
      og.gain.value = a * 0.4;
      o.connect(og).connect(lp);
      o.start(t);
      return o;
    });
    lp.connect(g).connect(this.harmBus);
    return { g, oscs };
  }
  // scheduled harmonium notes (for quizzes): tones = [{semi, start, dur}] relative to `when`
  playTones(tones, when, saHz) {
    for (const tn of tones) {
      const h = this.noteOn(saHz * Math.pow(2, tn.semi / 12), tn.vol ?? 0.16, when + tn.start);
      this.noteOff(h, when + tn.start + tn.dur);
    }
    const end = Math.max(...tones.map((t) => t.start + t.dur));
    return when + end;
  }

  noteOff(h, at = null) {
    if (!h) return;
    const t = at ?? this.ctx.currentTime;
    if (at == null) {
      h.g.gain.cancelScheduledValues(t);
      h.g.gain.setValueAtTime(h.g.gain.value, t);
    }
    h.g.gain.setTargetAtTime(0, t, 0.06);
    h.oscs.forEach((o) => o.stop(t + 0.5));
  }

  tick(when, accent = false) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = accent ? 1600 : 1100;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(0.5, when + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.06);
    o.connect(g).connect(this.tickBus);
    o.start(when);
    o.stop(when + 0.08);
  }
}
