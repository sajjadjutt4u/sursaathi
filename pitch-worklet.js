// AudioWorklet: runs YIN on a sliding 2048-sample window every 512 samples
// (~94 pitch readings per second at 48 kHz) and posts them to the page.
import { yin } from './pitch-core.js';

class PitchProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.N = 2048;
    this.hop = 512;
    this.buf = new Float32Array(this.N);
    this.fill = 0;
    this.since = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    const n = ch.length;
    this.buf.copyWithin(0, n);
    this.buf.set(ch, this.N - n);
    this.fill = Math.min(this.N, this.fill + n);
    this.since += n;
    if (this.fill >= this.N && this.since >= this.hop) {
      this.since = 0;
      const r = yin(this.buf, sampleRate);
      // time stamp = centre of the analysis window, on the AudioContext clock
      const t = currentTime + n / sampleRate - this.N / 2 / sampleRate;
      this.port.postMessage({ t, f0: r.f0, c: r.clarity, rms: r.rms });
    }
    return true;
  }
}
registerProcessor('pitch-processor', PitchProcessor);
