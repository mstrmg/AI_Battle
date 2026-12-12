// All sound is synthesised with WebAudio: the shot and its echo in the barn,
// the bolt, turret clicks, impacts arriving late at the speed of sound, wind in
// the boards (driven by the real wind at the barn), the truck's engine and the
// far-off fighting.

const SOUND = 343;

export class Audio {
  constructor() {
    this.ctx = null;
    this.engineFor = null;
  }

  init() {
    if (this.ctx) return;
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);
    // Barn reverb.
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this._impulse(1.6, 2.6);
    this.reverbGain = ctx.createGain();
    this.reverbGain.gain.value = 0.5;
    this.reverb.connect(this.reverbGain).connect(this.master);
    // Long outdoor tail for distant sounds.
    this.farVerb = ctx.createConvolver();
    this.farVerb.buffer = this._impulse(3.5, 1.8);
    this.farGain = ctx.createGain();
    this.farGain.gain.value = 0.7;
    this.farVerb.connect(this.farGain).connect(this.master);
    this.noise = this._noiseBuffer(4);
    this._startWind();
  }

  _impulse(seconds, decay) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  }

  _noiseBuffer(seconds) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      // Pinkish noise.
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
    }
    return buf;
  }

  _noise(at, dur, { type = 'lowpass', freq = 1000, q = 0.7, gain = 1, attack = 0.002, decay = dur, dest = this.master, send = null, sendGain = 0 }) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(gain, at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
    src.connect(f).connect(g).connect(dest);
    if (send) {
      const sg = ctx.createGain();
      sg.gain.value = sendGain;
      g.connect(sg).connect(send);
    }
    src.start(at, Math.random() * 2);
    src.stop(at + attack + decay + 0.1);
    return f;
  }

  _tone(at, freq, dur, gain, type = 'sine', dest = this.master, glide = 0) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, at);
    if (glide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * glide), at + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g).connect(dest);
    o.start(at);
    o.stop(at + dur + 0.05);
  }

  shot() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this._noise(t, 0.35, { type: 'highpass', freq: 600, gain: 1.4, decay: 0.3, send: this.reverb, sendGain: 1.2 });
    this._noise(t, 0.6, { type: 'lowpass', freq: 380, gain: 1.6, decay: 0.55, send: this.reverb, sendGain: 0.8 });
    this._tone(t, 75, 0.45, 0.9, 'sine', this.master, 0.5);
    // Echo off the far tree line (~950 m, there and back).
    const echo = t + (2 * 950) / SOUND;
    this._noise(echo, 1.2, { type: 'lowpass', freq: 500, gain: 0.08, attack: 0.05, decay: 1.1, dest: this.farVerb });
    // Dust shaken off the loft beams.
    this._noise(t + 0.15, 0.9, { type: 'bandpass', freq: 5000, gain: 0.025, attack: 0.1, decay: 0.8 });
  }

  bolt(delay = 0.35) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay;
    const click = (dt, f, g) => this._noise(t + dt, 0.05, { type: 'bandpass', freq: f, q: 4, gain: g, decay: 0.05, send: this.reverb, sendGain: 0.3 });
    click(0, 2200, 0.35);
    click(0.18, 1600, 0.4);
    click(0.38, 1900, 0.35);
    click(0.55, 2600, 0.45);
  }

  turretClick() {
    if (!this.ctx) return;
    this._noise(this.ctx.currentTime, 0.02, { type: 'bandpass', freq: 4200, q: 6, gain: 0.22, decay: 0.02 });
  }

  tool() {
    if (!this.ctx) return;
    this._noise(this.ctx.currentTime, 0.25, { type: 'lowpass', freq: 900, gain: 0.15, attack: 0.05, decay: 0.2 });
  }

  laser() {
    if (!this.ctx) return;
    this._tone(this.ctx.currentTime, 3100, 0.06, 0.05, 'square');
  }

  reload() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    [0.2, 0.9, 1.6, 2.3].forEach((d, i) => this._noise(t + d, 0.06, { type: 'bandpass', freq: 1400 + i * 300, q: 3, gain: 0.3, decay: 0.06 }));
  }

  breathIn() {
    if (!this.ctx) return;
    this._noise(this.ctx.currentTime, 0.5, { type: 'bandpass', freq: 1200, q: 0.8, gain: 0.05, attack: 0.25, decay: 0.3 });
  }

  breathOut() {
    if (!this.ctx) return;
    this._noise(this.ctx.currentTime, 0.7, { type: 'bandpass', freq: 800, q: 0.8, gain: 0.07, attack: 0.05, decay: 0.6 });
  }

  heartbeat() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this._tone(t, 52, 0.12, 0.25);
    this._tone(t + 0.18, 48, 0.12, 0.16);
  }

  /** A bullet landing `dist` metres away: the sound reaches the barn later. */
  impact(dist, surface, delay) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay + dist / SOUND;
    const g = Math.min(0.5, 40 / dist);
    if (surface === 'metal') {
      this._tone(t, 1900 + Math.random() * 600, 0.5, g * 0.5, 'sine', this.farVerb);
      this._tone(t, 3300, 0.3, g * 0.2, 'sine', this.farVerb);
    } else if (surface === 'flesh') {
      this._noise(t, 0.12, { type: 'lowpass', freq: 400, gain: g * 0.9, decay: 0.12, dest: this.farVerb });
    } else {
      this._noise(t, 0.2, { type: 'lowpass', freq: 700, gain: g * 0.6, decay: 0.2, dest: this.farVerb });
    }
  }

  farBoom(dist) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + dist / SOUND;
    this._noise(t, 2.5, { type: 'lowpass', freq: 160, gain: 0.35, attack: 0.02, decay: 2.4, dest: this.farVerb });
  }

  farGunfire() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const n = 2 + Math.floor(Math.random() * 8);
    const rate = 0.08 + Math.random() * 0.1;
    for (let i = 0; i < n; i++) {
      this._noise(t + i * rate * (0.8 + Math.random() * 0.4), 0.15, { type: 'bandpass', freq: 500 + Math.random() * 300, q: 1, gain: 0.05, decay: 0.12, dest: this.farVerb });
    }
  }

  _startWind() {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 400;
    this.windFilter.Q.value = 0.6;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    src.connect(this.windFilter).connect(this.windGain).connect(this.master);
    // A thin whistle through gaps in the boards that only sings in gusts.
    const src2 = ctx.createBufferSource();
    src2.buffer = this.noise;
    src2.loop = true;
    this.whistle = ctx.createBiquadFilter();
    this.whistle.type = 'bandpass';
    this.whistle.frequency.value = 900;
    this.whistle.Q.value = 18;
    this.whistleGain = ctx.createGain();
    this.whistleGain.gain.value = 0;
    src2.connect(this.whistle).connect(this.whistleGain).connect(this.master);
    // Leaves and grass hiss.
    const src3 = ctx.createBufferSource();
    src3.buffer = this.noise;
    src3.loop = true;
    this.hiss = ctx.createBiquadFilter();
    this.hiss.type = 'highpass';
    this.hiss.frequency.value = 3000;
    this.hissGain = ctx.createGain();
    this.hissGain.gain.value = 0;
    src3.connect(this.hiss).connect(this.hissGain).connect(this.master);
    src.start();
    src2.start(0, 1.3);
    src3.start(0, 2.1);
  }

  /** Wind loudness and colour follow the wind at the barn. */
  updateWind(speed, gust) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const s = Math.max(0, speed);
    this.windGain.gain.setTargetAtTime(Math.min(0.5, 0.012 * s * s + 0.02), t, 0.3);
    this.windFilter.frequency.setTargetAtTime(220 + s * 70, t, 0.4);
    const g = Math.max(0, gust - 1.05);
    this.whistleGain.gain.setTargetAtTime(Math.min(0.12, g * 0.35 * (s / 5)), t, 0.25);
    this.whistle.frequency.setTargetAtTime(700 + s * 60, t, 0.5);
    this.hissGain.gain.setTargetAtTime(Math.min(0.05, 0.0018 * s * s), t, 0.4);
  }

  startEngine(truck) {
    if (!this.ctx || this.engine) return;
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = 38;
    const o2 = ctx.createOscillator();
    o2.type = 'square';
    o2.frequency.value = 19;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 220;
    const g = ctx.createGain();
    g.gain.value = 0;
    o.connect(f);
    o2.connect(f);
    f.connect(g).connect(this.master);
    o.start();
    o2.start();
    this.engine = { o, o2, f, g };
    this.engineFor = truck;
  }

  updateEngine(truck, speed) {
    if (!this.ctx || !this.engine || this.engineFor !== truck) return;
    const t = this.ctx.currentTime;
    const d = Math.max(50, truck.root.position.length());
    const rpm = 0.6 + speed / 11;
    this.engine.o.frequency.setTargetAtTime(32 * rpm + 8, t, 0.3);
    this.engine.o2.frequency.setTargetAtTime(16 * rpm + 4, t, 0.3);
    const idle = truck.state === 'stopped' ? (truck.stoppedAt && performance.now() / 1000 > 0 ? 0.5 : 1) : 1;
    this.engine.g.gain.setTargetAtTime(Math.min(0.08, (14 / d) * idle), t, 0.4);
  }
}
