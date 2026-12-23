// Flugschreiber: Die Simulation rechnet bei gleichen Startwerten und Eingaben immer dasselbe. Darum genügt es,
// die Eingaben mitzuschreiben (8 Byte je Schritt), um einen Flug später exakt nachzuspielen.
import type { PadInput, Sim } from './sim';

export const HZ = 60;
/** So viel zeigt der Fehlerbericht: die letzten 30 Sekunden */
export const WINDOW = 30 * HZ;

export interface FlightData {
  mission: number; stage: number; mode: number; seed: number;
  /** Zahl der Schritte, Prüfsumme danach und die gemeldete Stelle */
  ticks: number; sum: number; mark: number;
  /** Eingaben: gzip, Base64 */
  inputs: string;
}

export class Flight {
  n = 0;
  private buf = new Uint8Array(8 * HZ * 120);
  constructor(readonly mission: number, readonly stage: number, readonly mode: number, readonly seed: number) {}

  push(a: PadInput, b: PadInput) {
    const o = this.n * 8;
    if (o === this.buf.length) { const old = this.buf; this.buf = new Uint8Array(o * 2); this.buf.set(old); }
    let i = o;
    for (const p of [a, b]) { this.buf[i++] = p.col; this.buf[i++] = p.cyc; this.buf[i++] = p.aux; this.buf[i++] = p.btn; }
    this.n++;
  }
  at(t: number): [PadInput, PadInput] {
    const b = this.buf, s = (v: number) => (v << 24) >> 24;
    const p = (o: number): PadInput => ({ col: b[o], cyc: s(b[o + 1]), aux: s(b[o + 2]), btn: b[o + 3] });
    return [p(t * 8), p(t * 8 + 4)];
  }
  /** Kopie, damit ein weiterlaufender Zwei-Handy-Flug den Bericht nicht verändert */
  copy(): Flight {
    const f = new Flight(this.mission, this.stage, this.mode, this.seed);
    f.n = this.n; f.buf = this.buf.slice(); return f;
  }
  async pack(sum: number, mark: number): Promise<FlightData> {
    const { mission, stage, mode, seed } = this;
    const z = new Uint8Array(await through(this.buf.slice(0, this.n * 8), new CompressionStream('gzip')));
    let s = ''; for (let i = 0; i < z.length; i += 8192) s += String.fromCharCode(...z.subarray(i, i + 8192));
    return { mission, stage, mode, seed, ticks: this.n, sum, mark, inputs: btoa(s) };
  }
  static async unpack(d: FlightData): Promise<Flight> {
    const f = new Flight(d.mission, d.stage, d.mode, d.seed);
    f.buf = new Uint8Array(await through(Uint8Array.from(atob(d.inputs), (c) => c.charCodeAt(0)), new DecompressionStream('gzip')));
    f.n = d.ticks;
    if (f.buf.length !== f.n * 8) throw new Error('Flugdaten unvollständig');
    return f;
  }
}
const through = (b: Uint8Array<ArrayBuffer>, s: GenericTransformStream) => new Response(new Blob([b]).stream().pipeThrough(s as ReadableWritablePair)).arrayBuffer();

/** Spielt einen Flug in einer eigenen Simulation nach; beliebig vor- und zurückspulbar. */
export class Replay {
  t: number;
  readonly from: number;
  private start: Uint8Array;
  constructor(readonly sim: Sim, readonly flight: Flight, window = WINDOW) {
    sim.start(flight.mission, flight.stage, flight.mode, flight.seed);
    this.from = Math.max(0, flight.n - window);
    for (this.t = 0; this.t < this.from;) this.step();
    this.start = sim.save();
  }
  step() { this.sim.step(...this.flight.at(this.t++)); }
  seek(t: number) {
    t = Math.min(this.flight.n, Math.max(this.from, t));
    if (t < this.t) { this.sim.load(this.start); this.t = this.from; }
    while (this.t < t) this.step();
    this.sim.interpolate(1);
  }
}
