import { Ev } from './sim';

/** Gesamtlautstärke. Handylautsprecher betonen 2 bis 6 kHz, dort ist das Ohr am empfindlichsten: Dauertöne gehören tiefer. */
const LEVEL = 0.7;

/** Alle Klänge werden live erzeugt, es gibt keine Audiodateien. */
export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private chop!: AudioBufferSourceNode; private chopG!: GainNode; private chopF!: BiquadFilterNode;
  private spool!: OscillatorNode; private spoolG!: GainNode; private hiss!: GainNode; private hissF!: BiquadFilterNode;
  private air!: GainNode; private airF!: BiquadFilterNode;
  private roar!: GainNode;
  private rainG!: GainNode; private rainF!: BiquadFilterNode;
  private warnT = 0; private warned = 0;
  on = true;

  /** Muss aus einer Berührung heraus aufgerufen werden (Vorgabe der Browser). */
  unlock() {
    if (this.ctx) { void this.ctx.resume(); return; }
    try { this.ctx = new AudioContext(); } catch { return; }
    const c = this.ctx, sr = c.sampleRate;
    this.master = c.createGain(); this.master.gain.value = this.on ? LEVEL : 0;
    const comp = c.createDynamicsCompressor(); this.master.connect(comp).connect(c.destination);
    this.noise = c.createBuffer(1, sr * 2, sr);
    const n = this.noise.getChannelData(0); for (let i = 0; i < n.length; i++) n[i] = Math.random() * 2 - 1;
    // Rotorschlag: 20 Schläge pro Sekunde, Abspieltempo folgt der Drehzahl
    const b = c.createBuffer(1, sr, sr), d = b.getChannelData(0), per = sr / 20;
    let lp = 0;
    for (let i = 0; i < sr; i++) {
      const p = (i % per) / per, e = Math.exp(-p * 5) * Math.min(1, p * 9);
      lp += ((Math.random() * 2 - 1) - lp) * 0.16;
      d[i] = e * (Math.sin(2 * Math.PI * 62 * (p * per) / sr) * 0.65 + lp * 1.5) + lp * 0.22;
    }
    this.chop = c.createBufferSource(); this.chop.buffer = b; this.chop.loop = true; this.chop.playbackRate.value = 0.2;
    this.chopF = c.createBiquadFilter(); this.chopF.type = 'lowpass'; this.chopF.frequency.value = 500;
    this.chopG = c.createGain(); this.chopG.gain.value = 0;
    const soft = c.createBiquadFilter(); soft.type = 'lowpass'; soft.frequency.value = 900;
    this.chop.connect(this.chopF).connect(soft).connect(this.chopG).connect(this.master); this.chop.start();
    // Turbine: Ton nur beim Hochlaufen, im Flug bleibt ein leises Rauschen
    this.spool = c.createOscillator(); this.spool.type = 'sine'; this.spoolG = c.createGain(); this.spoolG.gain.value = 0;
    this.spool.connect(this.spoolG).connect(this.master); this.spool.start();
    const loop = (f: BiquadFilterNode) => { const s = c.createBufferSource(); s.buffer = this.noise; s.loop = true; const g = c.createGain(); g.gain.value = 0; s.connect(f).connect(g).connect(this.master); s.start(); return g; };
    this.hissF = c.createBiquadFilter(); this.hissF.type = 'bandpass'; this.hissF.Q.value = 2.5; this.hiss = loop(this.hissF);
    this.airF = c.createBiquadFilter(); this.airF.type = 'lowpass'; this.air = loop(this.airF);
    const rf = c.createBiquadFilter(); rf.type = 'lowpass'; rf.frequency.value = 190; this.roar = loop(rf);
    // Regen: weiches Rauschen unterhalb des empfindlichen Bereichs
    this.rainF = c.createBiquadFilter(); this.rainF.type = 'bandpass'; this.rainF.frequency.value = 900; this.rainF.Q.value = 0.35; this.rainG = loop(this.rainF);
  }
  set(on: boolean) { this.on = on; if (this.ctx) this.master.gain.setTargetAtTime(on ? LEVEL : 0, this.ctx.currentTime, 0.05); }
  suspend(s: boolean) { if (this.ctx) void (s ? this.ctx.suspend() : this.ctx.resume()); }

  engine(n: number, n1: number, load: number, speed: number, wind: number, fire: number, vol: number) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, s = (p: AudioParam, v: number) => p.setTargetAtTime(v, t, 0.06);
    s(this.chop.playbackRate, 0.08 + n * 0.92); s(this.chopG.gain, vol * Math.min(1, n * 1.4) * (0.3 + 0.45 * Math.min(1.6, load)));
    s(this.chopF.frequency, 240 + 420 * n * Math.min(1.5, load));
    s(this.spool.frequency, 140 + 620 * n1); s(this.spoolG.gain, vol * 0.05 * 4 * n1 * Math.max(0, 1 - n) * Math.min(1, 0.3 + n1));
    s(this.hissF.frequency, 350 + 650 * n1); s(this.hiss.gain, vol * 0.035 * Math.min(1, n1 * 2));
    s(this.airF.frequency, 260 + speed * 11); s(this.air.gain, vol * Math.min(0.28, speed * 0.005 + Math.abs(wind) * 0.006));
    s(this.roar.gain, vol * fire * 0.9);
  }
  /** Regenrauschen, bei Wind etwas heller */
  weather(rain: number, wind: number, vol: number) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.rainG.gain.setTargetAtTime(vol * 0.11 * Math.min(1, rain * 1.4), t, 0.4); this.rainF.frequency.setTargetAtTime(750 + 350 * rain + Math.abs(wind) * 25, t, 0.4);
  }
  /** Donner: Schlag und langes, tiefes Grollen */
  thunder(vol: number, delay: number) {
    if (!this.ctx || !this.on) return;
    setTimeout(() => {
      if (!this.ctx || this.ctx.state !== 'running') return;
      this.burst(420, 70, 0.5, 0.5 * vol); this.burst(160, 38, 3.2 + Math.random() * 1.5, 0.75 * vol); this.burst(90, 30, 5, 0.4 * vol);
    }, delay * 1000);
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
  event(k: number, v = 0) {
    if (!this.ctx) return;
    switch (k) {
      case Ev.Crash: this.burst(1500, 60, 1.7, 0.8); this.burst(180, 40, 2.2, 1.2); break;
      case Ev.Boom: this.burst(1500, 50, 1.5, 0.8); this.burst(150, 35, 2, 1); break;
      case Ev.Grab: this.tones([392, 523], 0.07, 0.18, 0.16); break;
      case Ev.Aboard: this.tones([523, 659], 0.08, 0.2, 0.16); break;
      case Ev.Saved: this.tones([523, 659, 784], 0.09, 0.34, 0.18); break;
      case Ev.Secure: this.tones([587, 880], 0.08, 0.25, 0.16); break;
      case Ev.Near: this.tones([659, 880], 0.06, 0.16, 0.1); break;
      case Ev.Soft: case Ev.Refuel: this.tones([659, 988], 0.09, 0.25, 0.1); break;
      case Ev.Life: this.tones([523, 659, 784, 1047], 0.08, 0.3, 0.16); break;
      case Ev.Clear: this.tones([392, 523, 659, 784, 1047], 0.12, 0.6, 0.18); break;
      case Ev.Fell: this.tones([440, 330], 0.12, 0.3, 0.16); break;
      case Ev.Shot: this.burst(1100, 200, 0.12, 0.24); break;
      case Ev.Hit: this.burst(1600, 150, 0.35, 0.6); this.tones([170], 0, 0.25, 0.3); break;
      case Ev.Jet: this.burst(250, 1500, 1.5, 0.45, 'bandpass'); break;
      case Ev.Touch: this.burst(420, 90, 0.16, 0.4); break;
      // Vorläufig, bis die richtigen Klänge da sind
      case Ev.Scrape: this.burst(1300, 500, 0.12, 0.12 + 0.2 * Math.min(1, v), 'bandpass'); break;
      case Ev.Bump: this.burst(500, 70, 0.22, Math.min(0.9, 0.25 + v * 0.07)); break;
      case Ev.Blade: this.burst(1900, 300, v > 1.5 ? 0.7 : 0.09, 0.3 + 0.35 * Math.min(1, v), 'bandpass'); break;
      case Ev.Part: if (v < 100000 && v % 100 !== 13 && v % 100 !== 16) this.tones([587, 440], 0.14, 0.2, 0.12); else this.tones([523, 659, 880], 0.08, 0.25, 0.12); break;
      case Ev.Jump: this.burst(900, 1500, 0.09, 0.12, 'bandpass'); break;
      case Ev.Drop: this.tones([330, 440], 0.06, 0.12, 0.12); break;
      case Ev.Storm: this.tones([440, 440, 660], 0.13, 0.22, 0.14); break;
    }
  }
  /** Warnton bei niedriger Drehzahl oder leerem Tank: dreimal sanft, danach reicht die rote Anzeige */
  warn(on: boolean, t: number) {
    if (!on) { if (t > this.warnT + 2) this.warned = 0; return; }
    if (!this.ctx || t < this.warnT || this.warned >= 3) return;
    this.warned++; this.warnT = t + 1.6; this.tones([523, 440], 0.16, 0.24, 0.12);
  }
}
