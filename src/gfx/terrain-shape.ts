import { Mission, type Pad, type Sim } from '../sim';
import { erosionQ as erosion, fbmQ as fbm2, noiseQ as noise2 } from './noise';

export const ZF = 4; // vordere Kante der Spielebene

const sstep = (x: number, a: number, b: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/**
 * Wandstufen: bildet eine Höhe so ab, dass sich Steilwände und Bänder abwechseln, wie bei geschichtetem Kalk.
 * b: Paare aus Höhe und Steigung ab dort; darunter bleibt alles, wie es ist.
 */
function bands(h: number, b: number[]) {
  let y = Math.min(h, b[0]);
  for (let i = 0; i < b.length; i += 2) {
    const top = i + 2 < b.length ? b[i + 2] : Infinity;
    if (h > b[i]) y += (Math.min(h, top) - b[i]) * b[i + 1];
  }
  return y;
}

/**
 * Grundform des Geländes einer Mission, ohne Feinrelief. In der Spielebene (z von -4 bis 4) ist sie exakt der Boden
 * der Simulation, dahinter und davor frei gestaltet.
 */
export class Shape {
  /** Mittel des Spielbodens über ±60 m je Spalte: Weit hinten folgt das Gelände nur noch dem groben Verlauf */
  private mean = new Map<number, number>();

  constructor(private sim: Sim, private m: number, private pads: Pad[]) {}

  /** Höhe der Grundform; hinter Landeplätzen eben, damit keine Böschung die Markierung verdeckt */
  height(x: number, z: number) {
    let y = this.raw(x, z);
    if (z < -4 && z > -28) for (const p of this.pads) {
      const k = sstep(Math.max(p.x0 - x, x - p.x1), 1, 10), q = sstep(-z, 15, 28);
      y += (p.y - y) * (1 - k) * (1 - q);
    }
    return y;
  }
  private raw(x: number, z: number) {
    const { sim, m } = this, g = sim.ground(x);
    if (z >= ZF) return g - Math.pow(z - ZF, 1.12) * 0.62 + (noise2(x * 0.14, z * 0.2, 3) - 0.5) * Math.min(3, (z - ZF) * 0.3);
    if (z > -4 || m === Mission.City || m === Mission.Tunnel) return g;
    const d = -z - 4, k = sstep(d, 0, 90);
    let s = k < 1 ? NaN : this.mean.get(x) ?? NaN;
    if (s !== s) {
      s = (sim.ground(x - 60 * k) + sim.ground(x - 30 * k) + g + sim.ground(x + 30 * k) + sim.ground(x + 60 * k)) / 5;
      if (k === 1) this.mean.set(x, s);
    }
    // Hinter der Spielebene fällt das Gelände ab: So hebt sich die Kante, an der man
    // hängen bleiben kann, klar vom dunstigen Hintergrund ab. An Landeplätzen bleibt es eben.
    let flat = 0;
    if (d < 70) for (const p of this.pads) flat = Math.max(flat, 1 - sstep(Math.max(p.x0 - x, x - p.x1), 14, 50));
    const drop = sstep(d, 1, 62) * [20, 0, 85, 0, 55, 24][m] * (1 - flat * (1 - sstep(d, 34, 70)));
    const local = (fbm2(x * 0.045, z * 0.045, 11, 4) - 0.5) * Math.min(18, d * 0.32);
    if (m === Mission.School) {
      const lake = sstep(16 - s, 0, 14) * (1 - sstep(d, 190, 330));
      let y = s + local * (1 - lake) - drop * (1 - lake) * (1 - sstep(14 - s, 0, 6));
      const far = sstep(d, 100, 430);
      if (far > 0) {
        // Kalkmassiv hinter dem See: erodierte Flanken, darüber Wandfluchten mit Bändern, deren Höhe wie Gesteinsschichten kippt und wandert
        const e = erosion(x * 0.0029 + 7, z * 0.0029, 31, 5);
        y += far * (Math.pow(e * 2.05, 1.5) * 185 + (erosion(x * 0.011, z * 0.011 + 3, 47, 3) - 0.25) * 36 - 22);
        const w = (noise2(x * 0.006 + 9, z * 0.006, 77) - 0.5) * 44 + (x - 300) * 0.035;
        y += sstep(d, 110, 250) * (bands(y + w, [58, 0.55, 78, 2.5, 128, 0.4, 146, 2.0, 190, 0.8]) - y - w);
        // Gipfel laufen nicht in Nadeln aus, sondern in breite Köpfe wie bei den Türmen der Dolomiten
        if (y > 200) y = 200 + 70 * (1 - Math.exp((200 - y) / 70));
      }
      return y;
    }
    if (m === Mission.Search) {
      // Bewaldetes Tal: Klamm und See ziehen sich in die Tiefe, die Klamm in Windungen und immer schmaler.
      // Dahinter runde Waldrücken, darüber einzelne höhere Köpfe.
      const g2 = sim.ground(x + Math.sin(d * 0.034 + 0.4) * 17 * sstep(d, 2, 50)), low = sstep(33 - g2, 0, 18), wide = sstep(9 - s, 0, 6);
      const open = low * (1 - sstep(d, 70 + wide * 60, 190 + wide * 130)), side = s + local * 1.3 - drop * (1 - 0.6 * low);
      const far = sstep(d, 80, 400), back = 1 - 0.7 * wide * (1 - sstep(d, 170, 330));
      let y = side + (Math.min(g2 + local * 0.25 * (1 - wide), side) - side) * open;
      if (far > 0) y += far * back * (fbm2(x * 0.0046 + 11, z * 0.0062, 61, 4) * 120 - 22 + erosion(x * 0.0035 + 3, z * 0.0035, 67, 5) * 105 * sstep(d, 200, 470));
      return y;
    }
    if (m === Mission.Everest) {
      // Hochgebirge: schroffe Grate, dazwischen erodierte Flanken
      const far = sstep(d, 40, 460);
      let y = s * (1 - far * 0.45) + local * 1.2 - drop;
      if (far > 0) {
        const e = erosion(x * 0.0034 + 3, z * 0.0034, 53, 6), ridge = 1 - Math.abs(fbm2(x * 0.0036 + 3, z * 0.0036, 51, 4) * 2 - 1);
        y += far * (Math.pow(ridge, 2.2) * 190 * (0.55 + 1.3 * e) + e * 150 - 70);
      }
      return y;
    }
    // Wüste: weite Ebene mit flachen Wellen, daraus Tafelberge mit senkrechten Wänden, einer Stufe auf halber Höhe und
    // Schutthalden am Fuß. Ganz hinten schließt eine durchgehende Abbruchkante das Tal ab.
    const far = sstep(d, 50, 210);
    let y = s + local * 0.7 - drop;
    if (far > 0) {
      const wx = (noise2(x * 0.011, z * 0.011, 73) - 0.5) * 60, wz = (noise2(x * 0.011 + 40, z * 0.011, 74) - 0.5) * 60;
      const n = fbm2((x + wx) * 0.0042, (z + wz) * 0.0056, 71, 3) - 0.54 + (1 - Math.abs(noise2(x * 0.028, z * 0.028, 79) * 2 - 1)) * 0.03 + sstep(d, 470, 620) * 0.3;
      const top = noise2(x * 0.004 + 5, z * 0.004, 83);
      y += far * ((fbm2(x * 0.007, z * 0.007, 95, 3) - 0.5) * 16 - 4
        + Math.pow(sstep(n, -0.13, 0), 1.7) * 22 + sstep(n, 0, 0.022) * (26 + 34 * top) + sstep(n, 0.05, 0.068) * (12 + 26 * top) + sstep(n, 0.08, 0.3) * 8);
    }
    return y;
  }
}
