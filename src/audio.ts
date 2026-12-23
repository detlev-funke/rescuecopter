import { Ev } from './sim';

/** Gesamtlautstärke. Handylautsprecher betonen 2 bis 6 kHz, dort ist das Ohr am empfindlichsten: Dauertöne gehören tiefer. */
const LEVEL = 0.7;

/** Regler der Einstellungen, je 0 bis 100. `all` regelt alles zusammen, die anderen je eine Gruppe. */
export type Bus = 'all' | 'engine' | 'weather' | 'fx' | 'radio' | 'music';
export type Volumes = Record<Bus, number>;
/** 80 ist die abgestimmte Lautstärke, darüber bleibt etwas Reserve. Musik nur auf Wunsch. */
export const VOLUMES: Volumes = { all: 80, engine: 80, weather: 80, fx: 80, radio: 80, music: 0 };
const GROUPS = ['engine', 'weather', 'fx', 'radio', 'music'] as const;
type Group = (typeof GROUPS)[number];
/** Quadratisch, weil das Ohr Lautstärke nicht linear hört */
const curve = (v: number) => (v / 80) ** 2;

/** Klänge der Spielereignisse: eine Zeile je Ereignis. v ist der Wert aus der Simulation, gap der Mindestabstand in Sekunden. */
const FX: Record<number, { gap?: number; play: (s: Sound, v: number) => void }> = {
  // Wert 0: Wrack ohne Explosion
  [Ev.Crash]: { play: (s, v) => { if (v) { s.burst(1500, 60, 1.7, 0.8); s.burst(180, 40, 2.2, 1.2); } else { s.burst(480, 60, 0.6, 0.7); s.tones([98], 0, 0.5, 0.25, 'sine'); } } },
  [Ev.Boom]: { play: (s) => { s.burst(1500, 50, 1.5, 0.8); s.burst(150, 35, 2, 1); } },
  [Ev.Grab]: { play: (s) => s.tones([392, 523], 0.07, 0.18, 0.16) },
  [Ev.Aboard]: { play: (s) => s.tones([523, 659], 0.08, 0.2, 0.16) },
  [Ev.Saved]: { play: (s) => s.tones([523, 659, 784], 0.09, 0.34, 0.18) },
  [Ev.Secure]: { play: (s) => s.tones([587, 880], 0.08, 0.25, 0.16) },
  [Ev.Near]: { play: (s) => s.tones([659, 880], 0.06, 0.16, 0.1) },
  [Ev.Soft]: { play: (s) => s.tones([659, 988], 0.09, 0.25, 0.1) },
  [Ev.Refuel]: { play: (s) => s.tones([659, 988], 0.09, 0.25, 0.1) },
  [Ev.Life]: { play: (s) => s.tones([523, 659, 784, 1047], 0.08, 0.3, 0.16) },
  [Ev.Clear]: { play: (s) => s.tones([392, 523, 659, 784, 1047], 0.12, 0.6, 0.18) },
  [Ev.Fell]: { play: (s) => s.tones([440, 330], 0.12, 0.3, 0.16) },
  [Ev.Shot]: { play: (s) => s.burst(1100, 200, 0.12, 0.24) },
  [Ev.Hit]: { play: (s) => { s.burst(1600, 150, 0.35, 0.6); s.tones([170], 0, 0.25, 0.3); } },
  [Ev.Jet]: { play: (s) => s.burst(250, 1500, 1.5, 0.45, 'bandpass') },
  [Ev.Touch]: { play: (s) => s.burst(420, 90, 0.16, 0.4) },
  [Ev.Jump]: { play: (s) => s.burst(900, 1500, 0.09, 0.12, 'bandpass') },
  [Ev.Drop]: { play: (s) => s.tones([330, 440], 0.06, 0.12, 0.12) },
  [Ev.Storm]: { play: (s) => s.tones([440, 440, 660], 0.13, 0.22, 0.14) },
  // Schäden: 21 Stoß, 22 Schrammen, 23 Blattberührung, 24 Warnung
  // Schleifen: Wert 0..1, alle Zehntelsekunde
  [Ev.Scrape]: { play: (s, v) => s.burst(760, 420, 0.14, 0.1 + 0.2 * Math.min(1, v), 'bandpass') },
  // Stoß: Wert in m/s
  [Ev.Bump]: { gap: 0.12, play: (s, v) => { const k = Math.min(1, 0.25 + v * 0.07); s.burst(520, 80, 0.22, 0.6 * k); s.tones([118], 0, 0.2, 0.26 * k, 'sine'); } },
  // Blattberührung: Wert 0..1, 2 = Rotor reißt ab
  [Ev.Blade]: { play: (s, v) => { if (v > 1.5) { s.burst(1300, 120, 0.7, 0.9); s.tones([147, 98], 0.06, 0.4, 0.3); } else { s.burst(1200, 240, 0.09, 0.2 + 0.3 * v); s.tones([196], 0, 0.1, 0.1 * v); } } },
  // Bauteil: v % 100 = Lage aus damage.rs
  [Ev.Part]: {
    gap: 0.25, play: (s, v) => {
      const k = v % 100;
      if (k === 13 || k === 16 || k === 17) s.tones([523, 659, 784], 0.09, 0.28, 0.13);
      else if (k === 12 || k === 14 || (k < 12 && k % 2)) s.tones([494, 392, 494, 392], 0.17, 0.24, 0.14, 'triangle', 'radio');
      else s.tones([392, 330], 0.14, 0.2, 0.1, 'triangle', 'radio');
    },
  },
  // Nachtsuche: falsche Fährten (ab 10) klingen dumpfer; der Peilton bleibt tief und leise, weil er sich oft wiederholt
  [Ev.Found]: { play: (s) => s.tones([440, 587, 740], 0.1, 0.4, 0.16) },
  [Ev.Clue]: { gap: 0.5, play: (s, v) => s.tones(v < 10 ? [330, 415] : [262, 220], 0.12, 0.3, v < 10 ? 0.12 : 0.08) },
  [Ev.Beep]: { gap: 0.25, play: (s, v) => s.tones([520 + 140 * v], 0, 0.09, 0.05, 'sine') },
  [Ev.Flare]: { gap: 0.5, play: (s) => { s.burst(300, 1100, 0.7, 0.22, 'bandpass'); s.burst(240, 70, 0.8, 0.3); } },
  // Dramaturgie: Frist läuft, geschafft, verpasst, Störung (13 = der Fels sackt ab)
  [Ev.Window]: { play: (s) => s.tones([392, 494], 0.14, 0.3, 0.12, 'triangle', 'radio') },
  [Ev.InTime]: { play: (s) => s.tones([523, 659, 880], 0.09, 0.36, 0.16) },
  [Ev.Late]: { play: (s, v) => { if (v < 0) s.tones([370, 294], 0.16, 0.36, 0.14); } },
  [Ev.Event]: { play: (s, v) => { if (v === 13) { s.burst(260, 45, 2.4, 0.8); s.burst(700, 120, 0.9, 0.25); } else s.tones([440, 370], 0.14, 0.26, 0.1, 'triangle', 'radio'); } },
};

/** Alle Klänge werden live erzeugt, es gibt keine Audiodateien. */
export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private bus = {} as Record<Group, GainNode>;
  private noise!: AudioBuffer;
  private chop!: AudioBufferSourceNode; private chopG!: GainNode; private chopF!: BiquadFilterNode;
  private spool!: OscillatorNode; private spoolG!: GainNode; private hiss!: GainNode; private hissF!: BiquadFilterNode;
  private air!: GainNode; private airF!: BiquadFilterNode;
  private roar!: GainNode;
  private rainG!: GainNode; private rainF!: BiquadFilterNode;
  private pulse!: GainNode;
  private warnT = 0; private warned = 0;
  private lastFx = new Map<number, number>();
  private noteT = 0; private noteI = 0; private sampleT = 0;
  on = true;
  /** Reglerstände; nach einer Änderung `mix()` rufen */
  vol: Volumes = { ...VOLUMES };

  /** Muss aus einer Berührung heraus aufgerufen werden (Vorgabe der Browser). */
  unlock() {
    if (this.ctx) { void this.ctx.resume(); return; }
    try { this.ctx = new AudioContext(); } catch { return; }
    const c = this.ctx, sr = c.sampleRate;
    this.master = c.createGain(); this.master.gain.value = this.level();
    const comp = c.createDynamicsCompressor(); this.master.connect(comp).connect(c.destination);
    for (const k of GROUPS) { const g = (this.bus[k] = c.createGain()); g.gain.value = curve(this.vol[k]); g.connect(this.master); }
    // Fahrtwind und Regen rauschen sonst hörbar in den empfindlichen Bereich hinein
    const dull = c.createBiquadFilter(); dull.type = 'highshelf'; dull.frequency.value = 1800; dull.gain.value = -9;
    this.bus.weather.disconnect(); this.bus.weather.connect(dull).connect(this.master);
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
    this.chop.connect(this.chopF).connect(soft).connect(this.chopG).connect(this.bus.engine); this.chop.start();
    // Turbine: Ton nur beim Hochlaufen, im Flug bleibt ein leises Rauschen
    this.spool = c.createOscillator(); this.spool.type = 'sine'; this.spoolG = c.createGain(); this.spoolG.gain.value = 0;
    this.spool.connect(this.spoolG).connect(this.bus.engine); this.spool.start();
    const loop = (f: BiquadFilterNode, to: Group) => { const s = c.createBufferSource(); s.buffer = this.noise; s.loop = true; const g = c.createGain(); g.gain.value = 0; s.connect(f).connect(g).connect(this.bus[to]); s.start(); return g; };
    this.hissF = c.createBiquadFilter(); this.hissF.type = 'bandpass'; this.hissF.Q.value = 2.5; this.hiss = loop(this.hissF, 'engine');
    this.airF = c.createBiquadFilter(); this.airF.type = 'lowpass'; this.air = loop(this.airF, 'weather');
    const rf = c.createBiquadFilter(); rf.type = 'lowpass'; rf.frequency.value = 190; this.roar = loop(rf, 'fx');
    // Regen: weiches Rauschen unterhalb des empfindlichen Bereichs
    this.rainF = c.createBiquadFilter(); this.rainF.type = 'bandpass'; this.rainF.frequency.value = 900; this.rainF.Q.value = 0.35; this.rainG = loop(this.rainF, 'weather');
    // Untergrund der Musik: ein leiser, tiefer Puls, der nur bei Gefahr hörbar wird
    this.pulse = c.createGain(); this.pulse.gain.value = 0;
    const beat = c.createGain(), lfo = c.createOscillator(), sub = c.createOscillator(); beat.gain.value = 0.5; lfo.frequency.value = 0.85; sub.type = 'sine'; sub.frequency.value = 110;
    const depth = c.createGain(); depth.gain.value = 0.5; lfo.connect(depth).connect(beat.gain); sub.connect(beat).connect(this.pulse).connect(this.bus.music); lfo.start(); sub.start();
  }
  private level() { return this.on ? LEVEL * curve(this.vol.all) : 0; }
  set(on: boolean) { this.on = on; this.mix(); }
  /** Reglerstände übernehmen, sofort hörbar */
  mix() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.level(), t, 0.04);
    for (const k of GROUPS) this.bus[k].gain.setTargetAtTime(curve(this.vol[k]), t, 0.04);
  }
  /** Kurze Hörprobe zu einem Regler, solange kein Flug läuft */
  preview(b: Bus) {
    this.unlock();
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    if (b === 'engine' || b === 'weather' || b === 'all') {
      for (const p of [this.chop.playbackRate, this.chopG.gain, this.chopF.frequency, this.spoolG.gain, this.hiss.gain, this.air.gain, this.rainG.gain]) p.cancelScheduledValues(t);
      this.drive(t, b === 'weather' ? 0 : 1, b === 'weather' ? 0 : 1, 1, b === 'engine' ? 0 : 24, b === 'engine' ? 0 : 7, 0, 1);
      this.drive(t + 1.4, 0, 0, 0, 0, 0, 0, 0);
      if (b === 'weather') { this.rainG.gain.setTargetAtTime(0.1, t, 0.1); this.rainG.gain.setTargetAtTime(0, t + 1.4, 0.2); }
    }
    if (t < this.sampleT) return;
    this.sampleT = t + 0.45;
    if (b === 'fx' || b === 'all') this.tones([523, 659, 784], 0.09, 0.34, 0.18);
    if (b === 'radio') { this.squelch(); this.tones([523, 440], 0.16, 0.24, 0.12, 'triangle', 'radio'); }
    if (b === 'music') this.pad(this.noteI++, 0.5);
  }
  suspend(s: boolean) { if (this.ctx) void (s ? this.ctx.suspend() : this.ctx.resume()); }

  engine(n: number, n1: number, load: number, speed: number, wind: number, fire: number, vol: number) {
    if (this.ctx) this.drive(this.ctx.currentTime, n, n1, load, speed, wind, fire, vol);
  }
  private drive(t: number, n: number, n1: number, load: number, speed: number, wind: number, fire: number, vol: number) {
    const s = (p: AudioParam, v: number) => p.setTargetAtTime(v, t, 0.06);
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
      this.burst(420, 70, 0.5, 0.5 * vol, 'lowpass', 'weather'); this.burst(160, 38, 3.2 + Math.random() * 1.5, 0.75 * vol, 'lowpass', 'weather'); this.burst(90, 30, 5, 0.4 * vol, 'lowpass', 'weather');
    }, delay * 1000);
  }
  /** Rauschstoß, dessen Filter von f0 nach f1 gleitet */
  burst(f0: number, f1: number, len: number, vol: number, type: BiquadFilterType = 'lowpass', to: Group = 'fx') {
    const c = this.ctx!, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), t = c.currentTime;
    s.buffer = this.noise; s.loop = true; f.type = type; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + len);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0008, t + len);
    s.connect(f).connect(g).connect(this.bus[to]); s.start(t, Math.random()); s.stop(t + len);
  }
  /** Kurze Tonfolge */
  tones(notes: number[], step: number, len: number, vol: number, type: OscillatorType = 'triangle', to: Group = 'fx') {
    const c = this.ctx!;
    notes.forEach((n, i) => {
      const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + i * step;
      o.type = type; o.frequency.value = n; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0008, t + len);
      o.connect(g).connect(this.bus[to]); o.start(t); o.stop(t + len);
    });
  }
  event(k: number, v = 0) {
    const f = FX[k];
    if (!this.ctx || !f) return;
    const t = this.ctx.currentTime;
    if (f.gap && t < (this.lastFx.get(k) ?? -99) + f.gap) return;
    this.lastFx.set(k, t); f.play(this, v);
  }
  /** Sprechtaste: ein kurzes, weiches Knacken vor einem Funkspruch */
  squelch() { if (this.ctx) this.burst(900, 600, 0.05, 0.12, 'bandpass', 'radio'); }
  /** Musikschicht: einzelne weiche Töne, bei Gefahr (0..1) dichter. Nur wenn der Regler offen ist. */
  mood(danger: number, vol: number) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, on = this.vol.music > 0 && vol > 0;
    this.pulse.gain.setTargetAtTime(on ? vol * 0.1 * Math.max(0, danger - 0.4) : 0, t, 1.5);
    if (!on || t < this.noteT) return;
    this.noteT = t + 7.5 - 4.5 * danger + Math.random() * 2; this.pad(this.noteI++, vol * (0.7 + 0.3 * danger));
  }
  private pad(i: number, vol: number) {
    const c = this.ctx!, t = c.currentTime, f = [220, 329.6, 261.6, 196, 293.7, 246.9, 174.6][i % 7];
    const o = c.createOscillator(), o2 = c.createOscillator(), lp = c.createBiquadFilter(), g = c.createGain();
    o.type = 'triangle'; o.frequency.value = f; o2.type = 'sine'; o2.frequency.value = f * 1.004; lp.type = 'lowpass'; lp.frequency.value = 620;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.09 * vol, t + 1.4); g.gain.setTargetAtTime(0, t + 1.8, 1.3);
    o.connect(lp); o2.connect(lp); lp.connect(g).connect(this.bus.music); for (const q of [o, o2]) { q.start(t); q.stop(t + 8); }
  }
  /** Warnton bei niedriger Drehzahl oder leerem Tank: dreimal sanft, danach reicht die rote Anzeige */
  warn(on: boolean, t: number) {
    if (!on) { if (t > this.warnT + 2) this.warned = 0; return; }
    if (!this.ctx || t < this.warnT || this.warned >= 3) return;
    this.warned++; this.warnT = t + 1.6; this.tones([523, 440], 0.16, 0.24, 0.12, 'triangle', 'radio');
  }
}
