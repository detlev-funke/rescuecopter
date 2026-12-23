import { GRAD } from './noise';

/**
 * Feinrelief des Geländes: Rinnen und Grate, Buckel, Steine, an Steilwänden dazu Schichtstufen. Dieselbe Formel läuft
 * dreimal: im Vertexshader als echte Verschiebung, im Fragmentshader als Normale und hier auf der CPU für at() und das
 * vorberechnete Licht. Alle drei lesen die gemeinsame Rauschtextur, nur so passen Form und Schattierung zusammen.
 * Das Relief trägt nur ab (≤ 0): Die Grundform bleibt die Hülle, nichts wächst vor die Spielebene.
 */

/** a, b, c: Tiefe der drei Maßstäbe in Metern; s: Tiefe einer Schichtstufe quer zur Wand; k: s geteilt durch den Höhenabstand der Stufen */
export interface Relief { a: number; b: number; c: number; s: number; k: number }

/** Frequenz der Maßstäbe (Kacheln je Meter) und Stärke der Verwerfung durch den jeweils gröberen */
export const FA = 0.0037, FB = 0.021, FC = 0.19, WB = 0.2, WC = 0.1;
/** Ab der Spielebene (|z| = 4) setzt jeder Maßstab über diese Strecke ein; der grobe spät, damit kein Graben entsteht */
export const RAMP = [40, 12, 7];
/** Zwischen diesen Gefällen der Grundform setzen die Schichtstufen ein: Wiesen bleiben glatt, Wände werden kantig */
export const ROCK = [0.6, 1.2];
/** Stufenprofil: zwischen T0 und T1 der Stufe liegt die Kante; TOFF sorgt dafür, dass auch die Stufe nur abträgt */
const T0 = 0.4, T1 = 0.6, TOFF = 0.42;
/** So stark lenkt die Relieftiefe die Schichtfugen aus der Waagrechten: ganz ohne wirkten sie wie mit dem Lineal gezogen */
const ETA = 0.3;
/** Um so viele Stufen verbiegt das grobe Rauschen die Schichten: Bänke laufen aus, fallen ein, stoßen aneinander */
const BEND = 4;

const f = (n: number) => n.toFixed(5);

/** Vertexshader: Verschiebung in Metern an der Stelle P (Welt xz). cell = Maschenweite, wählt die Mip-Stufe; y, g: Höhe und Gefälle der Grundform */
export const reliefVert = (r: Relief) => /* glsl */`
float terrRelief(vec2 P, float cell, float y, float g) {
  float l = log2(cell * 256.0), az = abs(P.y);
  vec4 a = textureLod(uNoise, P * ${f(FA)}, l + ${f(Math.log2(FA))});
  vec4 b = textureLod(uNoise, P * ${f(FB)} + a.rg * ${f(WB)}, l + ${f(Math.log2(FB))});
  vec4 c = textureLod(uNoise, P * ${f(FC)} + b.gr * ${f(WC)}, l + ${f(Math.log2(FC))});
  float d = ${f(r.a)} * (1.0 - a.b) * smoothstep(4.0, ${f(RAMP[0])}, az) + ${f(r.b)} * (1.0 - b.b) * smoothstep(4.0, ${f(RAMP[1])}, az);
  // Schichtstufen nur, solange die Maschen fein genug sind, sie abzubilden; fern bleiben sie Sache der Schattierung
  float ft = fract((d * ${f(ETA)} + ${f(r.k)} * y) / ${f(r.s)} + a.r * ${f(BEND)});
  d += smoothstep(${f(ROCK[0])}, ${f(ROCK[1])}, g) * smoothstep(0.3, 0.6, a.g) * smoothstep(0.3, 0.55, b.r) * ${f(r.s)} * (${f(TOFF)} + (smoothstep(${f(T0)}, ${f(T1)}, ft) - ft) * clamp(1.6 - cell, 0.0, 1.0));
  return -(d + ${f(r.c)} * (1.0 - c.r) * smoothstep(4.0, ${f(RAMP[2])}, az));
}`;

/**
 * Fragmentshader: Gefälle des Reliefs (rel, in m/m) und Tiefe (cav 0..1) aus denselben Texturen.
 * Erwartet P (Welt xz der Grundform), Y (deren Höhe), sl (deren Gefälle), amp (Stärke 0..1) und TQ (Grafikstufe); liefert außerdem n0..n2
 * für die Farbgebung und ledge (0..1 an der Kante einer Schichtstufe).
 * In der Spielebene bleibt der feinste Maßstab als reine Schattierung stehen, dort ist die Form Sache der Simulation.
 */
export const reliefFrag = (r: Relief) => /* glsl */`
  const vec2 E = vec2(1.5 / 256.0, 0.0);
  // Mip-Stufe einmal für alle: Mittel aus beiden Bildrichtungen, ohne gerichtete Filterung
  float lp = 8.0 + 0.25 * log2(dot(dFdx(P), dFdx(P)) * dot(dFdy(P), dFdy(P)) + 1e-12);
  vec2 ua = P * ${f(FA)}; vec4 n0 = textureLod(uNoise, ua, lp + ${f(Math.log2(FA))});
  vec2 ub = P * ${f(FB)} + n0.rg * ${f(WB)}; vec4 n1 = textureLod(uNoise, ub, lp + ${f(Math.log2(FB))});
  vec2 uc = P * ${f(FC)} + n1.gr * ${f(WC)}; float lc = lp + ${f(Math.log2(FC))}; vec4 n2 = textureLod(uNoise, uc, lc);
  vec2 gA = (textureLod(uGrad, ua, lp + ${f(Math.log2(FA))}).rg - 0.5) * ${f(GRAD)}, gB = (textureLod(uGrad, ub, lp + ${f(Math.log2(FB))}).rg - 0.5) * ${f(GRAD)};
  // Das Gefälle des feinsten Maßstabs nur, solange ein Bildpunkt es auflöst, und nicht auf der sparsamen Stufe (TQ = 0)
  vec2 gC = vec2(0.0);
  if (TQ > 0.5 && lc < 5.0) gC = (textureLod(uGrad, uc, lc).ba - 0.5) * ${f(GRAD)};
  float az = abs(P.y);
  const vec3 RL = vec3(${f(RAMP[0] - 4)}, ${f(RAMP[1] - 4)}, ${f(RAMP[2] - 4)});
  vec3 rt = clamp((az - 4.0) / RL, 0.0, 1.0), rw = rt * rt * (3.0 - 2.0 * rt);
  vec3 dep = vec3(${f(r.a)} * (1.0 - n0.b), ${f(r.b)} * (1.0 - n1.b), ${f(r.c)} * (1.0 - n2.r));
  // Rampe an der Spielebene: Dort kippt die Fläche um das, was das Relief schon abgetragen hat
  vec3 dz = dep * 6.0 * rt * (1.0 - rt) / RL * sign(P.y);
  vec2 rab = (gA * (${f(FA * r.a)} * rw.x) + gB * (${f(FB * r.b)} * rw.y)) / E.x - vec2(0.0, dz.x + dz.y);
  // Schichtstufen: Bänder und Kanten entlang der Höhenlinien von Tiefe plus Höhe. Kanten unter Pixelgröße würden flimmern.
  float rk = smoothstep(${f(ROCK[0])}, ${f(ROCK[1])}, length(sl)) * smoothstep(0.3, 0.6, n0.g) * smoothstep(0.3, 0.55, n1.r);
  float tu = (dot(dep.xy, rw.xy) * ${f(ETA)} + ${f(r.k)} * Y) / ${f(r.s)} + n0.r * ${f(BEND)}, tf = fract(tu), tt = clamp((tf - ${f(T0)}) / ${f(T1 - T0)}, 0.0, 1.0);
  float tfade = rk * (1.0 - smoothstep(0.25, 0.7, fwidth(tu))), ledge = 6.0 * tt * (1.0 - tt) * tfade;
  vec2 rel = rab + (ledge / ${f(T1 - T0)} - tfade) * (rab * ${f(ETA)} - ${f(r.k)} * sl);
  rel = rel * amp + gC * (${f(FC * r.c)} / E.x) * max(rw.z * amp, max(amp, 0.45)) - vec2(0.0, dz.z * amp);
  float cav = dot(dep, rw) * amp / ${f(r.a + r.b + r.c)};`;

/** Rauschtextur auf der CPU, mit Mip-Stufen wie auf der Grafikkarte */
export class ReliefCPU {
  /** je Stufe r, g, b als 0..1 */
  private mip: Float32Array[] = [];
  private o = new Float32Array(3);
  /** größte Abtragung in Metern */
  readonly depth: number;

  constructor(data: Uint8Array, readonly rel: Relief) {
    this.depth = rel.a + rel.b + rel.c + rel.s * (TOFF + 0.5);
    let n = 256, d = new Float32Array(n * n * 3);
    for (let i = 0; i < n * n; i++) for (let c = 0; c < 3; c++) d[i * 3 + c] = data[i * 4 + c] / 255;
    this.mip.push(d);
    while (n > 1) {
      const h = n >> 1, e = new Float32Array(h * h * 3);
      for (let y = 0; y < h; y++) for (let x = 0; x < h; x++) for (let c = 0; c < 3; c++) {
        const o = (y * 2 * n + x * 2) * 3 + c;
        e[(y * h + x) * 3 + c] = (d[o] + d[o + 3] + d[o + n * 3] + d[o + n * 3 + 3]) / 4;
      }
      this.mip.push(e); d = e; n = h;
    }
  }
  /** Bilinear wie die Grafikkarte: Texelmitten bei +0.5, Rand wiederholt */
  private tap(u: number, v: number, l: number) {
    const d = this.mip[l], n = 256 >> l, m = n - 1, fx = u * n - 0.5, fy = v * n - 0.5, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
    const r0 = (iy & m) * n, r1 = ((iy + 1) & m) * n, c0 = ix & m, c1 = (ix + 1) & m;
    const a = (r0 + c0) * 3, b = (r0 + c1) * 3, c = (r1 + c0) * 3, e = (r1 + c1) * 3, w0 = (1 - tx) * (1 - ty), w1 = tx * (1 - ty), w2 = (1 - tx) * ty, w3 = tx * ty, o = this.o;
    o[0] = d[a] * w0 + d[b] * w1 + d[c] * w2 + d[e] * w3;
    o[1] = d[a + 1] * w0 + d[b + 1] * w1 + d[c + 1] * w2 + d[e + 1] * w3;
    o[2] = d[a + 2] * w0 + d[b + 2] * w1 + d[c + 2] * w2 + d[e + 2] * w3;
  }
  /**
   * Verschiebung in Metern (≤ 0) bei voller Stärke. y, g: Höhe und Gefälle der Grundform (für die Schichtstufen).
   * lod: Mip-Stufe des groben Maßstabs, die feineren folgen; ab 1 ohne Stufen, so sieht es das grobe Raster.
   * Der feinste Maßstab (Steine, ±c/2) geht nur als Mittel ein: at() wird hunderttausendfach gerufen.
   */
  at(x: number, z: number, y: number, g: number, lod = 0) {
    const az = Math.abs(z), { rel, o } = this;
    if (az <= 4) return 0;
    let t = Math.min(1, (az - 4) / (RAMP[0] - 4));
    this.tap(x * FA, z * FA, lod);
    let d = rel.a * (1 - o[2]) * t * t * (3 - 2 * t);
    const bed = Math.min(1, Math.max(0, (o[1] - 0.3) / 0.3)), bend = o[0] * BEND;
    this.tap(x * FB + o[0] * WB, z * FB + o[1] * WB, lod ? Math.min(8, lod + 2) : 0);
    t = Math.min(1, (az - 4) / (RAMP[1] - 4));
    d += rel.b * (1 - o[2]) * t * t * (3 - 2 * t);
    t = Math.min(1, (az - 4) / (RAMP[2] - 4));
    d += rel.c * 0.5 * t * t * (3 - 2 * t);
    if (g <= ROCK[0]) return -d;
    const rq = Math.min(1, (g - ROCK[0]) / (ROCK[1] - ROCK[0])), seg = Math.min(1, Math.max(0, (o[0] - 0.3) / 0.25)), rk = rq * rq * (3 - 2 * rq) * bed * bed * (3 - 2 * bed) * seg * seg * (3 - 2 * seg);
    if (lod || rk <= 0) return -(d + rk * rel.s * TOFF);
    const u = ((d - rel.c * 0.5 * t * t * (3 - 2 * t)) * ETA + rel.k * y) / rel.s + bend, ft = u - Math.floor(u), q = Math.min(1, Math.max(0, (ft - T0) / (T1 - T0)));
    return -(d + rk * rel.s * (TOFF + q * q * (3 - 2 * q) - ft));
  }
}
