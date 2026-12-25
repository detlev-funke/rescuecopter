// Brücke zur Rust-Simulation. Die Offsets müssen zu sim/src/lib.rs passen.

export const H = {
  phase: 0, time: 1, score: 2, lives: 3, stage: 4, mission: 5, mode: 6, level: 7, solids: 8,
  people: 9, remaining: 10, saved: 11, total: 12, wind: 13, chaser: 14, guns: 15, shots: 16,
  jets: 17, events: 18, jetsLeft: 19, ptime: 20, nSolids: 21, nPads: 22, x0: 23, x1: 24, water: 25,
  helis: 26, runner: 27, dist: 28, objKind: 29, objX: 30, objY: 31, troops: 32, storm: 33, top: 34, seed: 35,
  /** Dramaturgie: Person mit Frist (−1 niemand, −2 Heimflug), Restzeit, Gesamtzeit, Störung, Zielzeit, Ziele als Bits */
  dueWho: 44, dueLeft: 45, dueMax: 46, trouble: 47, par: 48, goals: 49,
  /** Nachtsuche: Gefundene, Sekunden bis zum Sturm, Peilung 0..1, Sturmfront 0..1. objKind 4: Suchgebiet, objY ist dann seine halbe Breite */
  found: 36, clock: 37, heat: 38, front: 39,
} as const;

export const C = {
  x: 0, y: 1, vx: 2, vy: 3, th: 4, yaw: 5, n: 6, n1: 7, col: 8, fuel: 9, health: 10, rope: 11,
  cabin: 12, hang: 13, landed: 14, alive: 15, hover: 16, rho: 17, agl: 18, thrust: 19, power: 20,
  engine: 21, vrs: 22, ropeOut: 23, dir: 24, contacts: 25, parts: 26, flags: 27, fire: 28,
  /** Scheinwerfer an, Richtung des Kegels in der Welt (0 rechts, -PI/2 unten) */
  light: 29, beam: 30,
} as const;

export const O_HELI = 64, HELI_STRIDE = 32, O_ROPE = 128, NODES = 14;
export const O_PEOPLE = O_ROPE + 2 * NODES * 2, PEOPLE_STRIDE = 8, MAX_PEOPLE = 32;
export const O_GUNS = O_PEOPLE + MAX_PEOPLE * PEOPLE_STRIDE, MAX_GUNS = 8;
export const O_SHOTS = O_GUNS + MAX_GUNS * 4, MAX_SHOTS = 96;
export const O_JETS = O_SHOTS + MAX_SHOTS * 4, MAX_JETS = 4;
export const O_EV = O_JETS + MAX_JETS * 5;
export const OUT_LEN = O_EV + 32 * 4;
const SOLID_STRIDE = 10, MAX_SOLIDS = 128;

export const enum Mission { School, City, Everest, Tunnel, Commando, Search }
export const enum Mode { Solo, Duo, Runner, Winch }
export const enum Phase { Fly = 1, Clear, Crash, Over }
export const enum K {
  Building, Hospital, CraneMast, CraneJib, Load, Antenna, Bridge, RoofBox, Pillar, Piston, Bunker, Scaffold, Rock, Ice,
  Overhang, Hut, Tree,
}
export const PAD_BASE = 1, PAD_FUEL = 2, PAD_LZ = 4;
export const enum St { Wait, Hang = 2, Aboard, Walk, Gone, Chute, Hurt = 8, Deploy, Hidden, Lost }
export const enum Kind { Civil, Troop, Runner }
export const enum Ev {
  Crash = 1, Grab, Aboard, Saved, Fell, Refuel, Near, Soft, Shot, Hit, Jet, Boom, Gun, Drop, Clear, Life, Touch, Jump, Secure, Storm,
  Scrape = 21, Bump, Blade, Part,
  Found = 25, Clue, Beep, Flare,
  Window = 29, InTime, Late, Event,
}
/** Zustand der Bauteile 0..1 (gepackt in C.parts, je vier Bit) */
export const enum Part { Front, Rear, Rotor, Tail, Engine, Cell }
export const partOf = (packed: number, p: Part) => ((packed >> (p * 4)) & 15) / 15;
/** Lagen in C.flags */
export const enum Flag { Spin = 1, Half = 2, RotorOff = 4, Repair = 8, Exploded = 16, Stranded = 32, Lying = 64, Wet = 128 }
/** Werte zu Ev.Window und Ev.Event, siehe sim/src/drama.rs */
export const enum Due { Medic = 1, Rock, Home }
export const enum Trouble { Call = 1, Gust, Rock, Pad, Fall = 13, Open }
/** Spuren der Nachtsuche; ab Deer führen sie in die Irre */
export const enum Q { None, Torch, Vest, Tent, Pack, Prints, Branch, Fire, Flare, Deer = 10, Crow, Camp }
export interface Clue { kind: Q; x: number; y: number; on: boolean; t: number; who: number; dir: number; seen: number }
const CLUE_STRIDE = 8, MAX_CLUES = 24;
export const BTN = { rope: 1, jets: 2, jump: 4, again: 8, light: 16,
  /** Keine Taste: Die Eingabe kommt von der Profi-Steuerung, aux ist dann das Pedal (sim/src/pro.rs) */
  pro: 32 } as const;

/** Eingaben eines Spielers, so wie sie auch übers Netz gehen. */
export interface PadInput { col: number; cyc: number; aux: number; btn: number }
export const idle = (): PadInput => ({ col: 0, cyc: 0, aux: 0, btn: 0 });

export interface Solid {
  kind: K; x0: number; y0: number; x1: number; y1: number; seed: number; moving: boolean; ox: number; oy: number;
}
export interface Pad { x0: number; x1: number; y: number; kind: number }

interface Exports {
  memory: WebAssembly.Memory;
  init(m: number, stage: number, mode: number, seed: number): void;
  step(...a: number[]): void;
  out_ptr(): number; solids_ptr(): number; pads_ptr(): number; clues_ptr(): number;
  ground(x: number): number; ceiling(x: number): number; ray(x: number, y: number, a: number, max: number): number; checksum(): number;
}

export class Sim {
  cur = new Float32Array(OUT_LEN);
  prev = new Float32Array(OUT_LEN);
  /** Zwischenbild für flüssige Darstellung auch bei 90/120 Hz */
  view = new Float32Array(OUT_LEN);

  private constructor(private x: Exports) {}

  static async load(bytes: BufferSource): Promise<Sim> {
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new Sim(instance.exports as unknown as Exports);
  }
  /** Zählt die Neustarts: Der Levelzähler der Simulation beginnt jedes Mal von vorn und verrät einen anderen Flug nicht */
  starts = 0;
  start(mission: number, stage: number, mode: number, seed: number) {
    this.starts++;
    this.x.init(mission, stage, mode, seed);
    this.pull();
    this.prev.set(this.cur);
    this.view.set(this.cur);
  }
  private pull() {
    this.cur.set(new Float32Array(this.x.memory.buffer, this.x.out_ptr(), OUT_LEN));
  }
  step(a: PadInput, b: PadInput) {
    this.prev.set(this.cur);
    this.x.step(a.col, a.cyc, a.aux, a.btn, b.col, b.cyc, b.aux, b.btn);
    this.pull();
    if (this.prev[H.level] !== this.cur[H.level]) this.prev.set(this.cur);
  }
  interpolate(t: number) {
    const { cur, prev, view } = this;
    view.set(cur);
    for (let i = O_HELI; i < O_HELI + 2 * HELI_STRIDE; i++) {
      const k = (i - O_HELI) % HELI_STRIDE;
      if (k <= C.col || k === C.rope || k === C.beam) view[i] = prev[i] + (cur[i] - prev[i]) * t;
    }
    for (let i = O_ROPE; i < O_PEOPLE; i++) view[i] = prev[i] + (cur[i] - prev[i]) * t;
    for (let p = 0; p < cur[H.people]; p++) {
      const o = O_PEOPLE + p * PEOPLE_STRIDE;
      if (Math.abs(cur[o] - prev[o]) > 3 || Math.abs(cur[o + 1] - prev[o + 1]) > 3) continue;
      view[o] = prev[o] + (cur[o] - prev[o]) * t;
      view[o + 1] = prev[o + 1] + (cur[o + 1] - prev[o + 1]) * t;
    }
    view[H.chaser] = prev[H.chaser] + (cur[H.chaser] - prev[H.chaser]) * t;
  }
  solids(): Solid[] {
    const a = new Float32Array(this.x.memory.buffer, this.x.solids_ptr(), MAX_SOLIDS * SOLID_STRIDE);
    const r: Solid[] = [];
    for (let i = 0; i < this.cur[H.nSolids]; i++) {
      const o = i * SOLID_STRIDE;
      r.push({
        kind: a[o], x0: a[o + 1], y0: a[o + 2], x1: a[o + 3], y1: a[o + 4], seed: a[o + 5],
        moving: a[o + 6] > 0, ox: a[o + 7], oy: a[o + 8],
      });
    }
    return r;
  }
  /** Verschiebung eines bewegten Hindernisses (Stelle in solids()), ohne die ganze Liste neu anzulegen */
  solidOffset(i: number, to: { x: number; y: number }) {
    if (this.solidBuf?.buffer !== this.x.memory.buffer) this.solidBuf = new Float32Array(this.x.memory.buffer, this.x.solids_ptr(), MAX_SOLIDS * SOLID_STRIDE);
    to.x = this.solidBuf[i * SOLID_STRIDE + 7]; to.y = this.solidBuf[i * SOLID_STRIDE + 8];
  }
  private solidBuf: Float32Array | null = null;
  pads(): Pad[] {
    const a = new Float32Array(this.x.memory.buffer, this.x.pads_ptr(), 32);
    return Array.from({ length: this.cur[H.nPads] }, (_, i) => ({
      x0: a[i * 4], x1: a[i * 4 + 1], y: a[i * 4 + 2], kind: a[i * 4 + 3],
    }));
  }
  clues(): Clue[] {
    const a = new Float32Array(this.x.memory.buffer, this.x.clues_ptr(), MAX_CLUES * CLUE_STRIDE), r: Clue[] = [];
    for (let o = 0; o < a.length && a[o] > 0; o += CLUE_STRIDE) r.push({ kind: a[o], x: a[o + 1], y: a[o + 2], on: a[o + 3] > 0, t: a[o + 4], who: a[o + 5], dir: a[o + 6], seen: a[o + 7] });
    return r;
  }
  /** Kompletter Zustand der Simulation, für das Zurückspulen */
  save() { return new Uint8Array(this.x.memory.buffer).slice(); }
  load(m: Uint8Array) {
    new Uint8Array(this.x.memory.buffer).set(m);
    this.pull(); this.prev.set(this.cur); this.view.set(this.cur);
  }
  ground(x: number) { return this.x.ground(x); }
  ceiling(x: number) { return this.x.ceiling(x); }
  /** Freie Sicht von (x, y) in Richtung a, höchstens max Meter */
  ray(x: number, y: number, a: number, max: number) { return this.x.ray(x, y, a, max); }
  checksum() { return this.x.checksum() >>> 0; }
  heli(i: number, f: number) { return this.view[O_HELI + i * HELI_STRIDE + f]; }
}
