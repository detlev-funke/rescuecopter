import { Ev } from './sim';

/** Alle Klänge werden live erzeugt, es gibt keine Audiodateien. */
export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private chop!: AudioBufferSourceNode; private chopG!: GainNode; private chopF!: BiquadFilterNode;
  private whine!: OscillatorNode; private whine2!: OscillatorNode; private whineG!: GainNode;
  private air!: GainNode; private airF!: BiquadFilterNode;
  private roar!: GainNode;
  private warnT = 0;
  on = true;

  /** Muss aus einer Berührung heraus aufgerufen werden (Vorgabe der Browser). */
  unlock() {
    if (this.ctx) { void this.ctx.resume(); return; }
    try { this.ctx = new AudioContext(); } catch { return; }
    const c = this.ctx, sr = c.sampleRate;
    this.master = c.createGain(); this.master.gain.value = this.on ? 0.75 : 0;
    const comp = c.createDynamicsCompressor(); this.master.connect(comp).connect(c.destination);
    this.noise = c.createBuffer(1, sr * 2, sr);
    const n = this.noise.getChannelData(0); for (let i = 0; i < n.length; i++) n[i] = Math.random() * 2 - 1;
    // Rotorschlag: 20 Schläge pro Sekunde, Abspieltempo folgt der Drehzahl
    const b = c.createBuffer(1, sr, sr), d = b.getChannelData(0), per = sr / 20;
    let lp = 0;
    for (let i = 0; i < sr; i++) {
      const p = (i % per) / per, e = Math.exp(-p * 5) * Math.min(1, p * 30);
      lp += ((Math.random() * 2 - 1) - lp) * 0.16;
      d[i] = e * (Math.sin(2 * Math.PI * 62 * (p * per) / sr) * 0.65 + lp * 1.5) + lp * 0.22;
    }
    this.chop = c.createBufferSource(); this.chop.buffer = b; this.chop.loop = true; this.chop.playbackRate.value = 0.2;
    this.chopF = c.createBiquadFilter(); this.chopF.type = 'lowpass'; this.chopF.frequency.value = 500;
    this.chopG = c.createGain(); this.chopG.gain.value = 0;
    this.chop.connect(this.chopF).connect(this.chopG).connect(this.master); this.chop.start();
    this.whineG = c.createGain(); this.whineG.gain.value = 0;
    const wf = c.createBiquadFilter(); wf.type = 'lowpass'; wf.frequency.value = 5200;
    this.whine = c.createOscillator(); this.whine.type = 'triangle'; this.whine2 = c.createOscillator(); this.whine2.type = 'sine';
    this.whine.connect(wf); this.whine2.connect(wf); wf.connect(this.whineG).connect(this.master); this.whine.start(); this.whine2.start();
    const loop = (f: BiquadFilterNode) => { const s = c.createBufferSource(); s.buffer = this.noise; s.loop = true; const g = c.createGain(); g.gain.value = 0; s.connect(f).connect(g).connect(this.master); s.start(); return g; };
    this.airF = c.createBiquadFilter(); this.airF.type = 'bandpass'; this.airF.Q.value = 0.6; this.air = loop(this.airF);
    const rf = c.createBiquadFilter(); rf.type = 'lowpass'; rf.frequency.value = 190; this.roar = loop(rf);
  }
  set(on: boolean) { this.on = on; if (this.ctx) this.master.gain.setTargetAtTime(on ? 0.75 : 0, this.ctx.currentTime, 0.05); }
  suspend(s: boolean) { if (this.ctx) void (s ? this.ctx.suspend() : this.ctx.resume()); }

  engine(n: number, n1: number, load: number, speed: number, wind: number, fire: number, vol: number) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, s = (p: AudioParam, v: number) => p.setTargetAtTime(v, t, 0.06);
    s(this.chop.playbackRate, 0.08 + n * 0.92); s(this.chopG.gain, vol * Math.min(1, n * 1.4) * (0.2 + 0.34 * Math.min(1.6, load)));
    s(this.chopF.frequency, 260 + 900 * n * Math.min(1.5, load));
    s(this.whine.frequency, 240 + 2350 * n1); s(this.whine2.frequency, 390 + 3900 * n1 * (0.9 + 0.1 * n)); s(this.whineG.gain, vol * 0.03 * Math.min(1, n1 * 2));
    s(this.airF.frequency, 300 + speed * 26); s(this.air.gain, vol * Math.min(0.3, speed * 0.0055 + Math.abs(wind) * 0.006));
    s(this.roar.gain, vol * fire * 0.9);
  }
  private burst(f0: number, f1: number, len: number, vol: number, type: BiquadFilterType = 'lowpass') {
    const c = this.ctx!, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), t = c.currentTime;
    s.buffer = this.noise; s.loop = true; f.type = type; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + len);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0008, t + len);
    s.connect(f).connect(g).connect(this.master); s.start(t, Math.random()); s.stop(t + len);
  }
  private tones(notes: number[], step: number, len: number, vol: number, type: OscillatorType = 'triangle') {
    const c = this.ctx!;
    notes.forEach((n, i) => {
      const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + i * step;
      o.type = type; o.frequency.value = n; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0008, t + len);
      o.connect(g).connect(this.master); o.start(t); o.stop(t + len);
    });
  }
  event(k: number) {
    if (!this.ctx) return;
    switch (k) {
      case Ev.Crash: this.burst(2600, 60, 1.7, 1.1); this.burst(180, 40, 2.2, 1.2); break;
      case Ev.Boom: this.burst(1500, 50, 1.5, 0.8); this.burst(150, 35, 2, 1); break;
      case Ev.Grab: this.tones([392, 523], 0.07, 0.18, 0.16); break;
      case Ev.Aboard: this.tones([523, 659], 0.08, 0.2, 0.16); break;
      case Ev.Saved: this.tones([523, 659, 784], 0.09, 0.34, 0.18); break;
      case Ev.Secure: this.tones([587, 880], 0.08, 0.25, 0.16); break;
      case Ev.Near: this.tones([988, 1319], 0.05, 0.14, 0.09); break;
      case Ev.Soft: case Ev.Refuel: this.tones([659, 988], 0.09, 0.25, 0.1); break;
      case Ev.Life: this.tones([523, 659, 784, 1047], 0.08, 0.3, 0.16); break;
      case Ev.Clear: this.tones([392, 523, 659, 784, 1047], 0.12, 0.6, 0.18); break;
      case Ev.Fell: this.tones([440, 330], 0.12, 0.3, 0.14, 'sawtooth'); break;
      case Ev.Shot: this.burst(1900, 300, 0.12, 0.24); break;
      case Ev.Hit: this.burst(3000, 200, 0.35, 0.7); this.tones([170], 0, 0.25, 0.3, 'square'); break;
      case Ev.Jet: this.burst(300, 2600, 1.5, 0.5, 'bandpass'); break;
      case Ev.Touch: this.burst(420, 90, 0.16, 0.4); break;
      case Ev.Jump: this.burst(900, 1500, 0.09, 0.12, 'bandpass'); break;
      case Ev.Drop: this.tones([330, 440], 0.06, 0.12, 0.12); break;
      case Ev.Storm: this.tones([440, 440, 660], 0.13, 0.22, 0.14); break;
    }
  }
  /** Warnton bei niedriger Drehzahl oder leerem Tank */
  warn(on: boolean, t: number) {
    if (!on || !this.ctx || t < this.warnT) return;
    this.warnT = t + 0.55; this.tones([830, 830], 0.13, 0.09, 0.09, 'square');
  }
}
