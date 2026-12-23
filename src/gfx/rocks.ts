import * as THREE from 'three';
import type { Solid } from '../sim';
import { fbm2, noise2 } from './noise';
import { casterDepth } from './shadow';
import { tier } from './tier';
import { FL, fieldAt, rockField, type FieldKind } from './rocks-field';

/**
 * Felsnadeln, Eistürme und Tunnelpfeiler. Die Form ist eine Funktion (Hülle + Relieffeld), kein festes Netz:
 * Je nachdem, wie groß ein Fels gerade im Bild ist, wird sie mit einer anderen Fehlertoleranz abgetastet.
 * Dreiecke gehen dorthin, wo man sie sieht: Zeilen an die Stufen des Umrisses, Spalten an die Flanken.
 * Die Kamera schaut immer von vorn, deshalb bleibt die Rückseite grob.
 */

/** Zulässiger Fehler des Umrisses in Bildpunkten je Grafikstufe */
const ERR = [1.8, 1.4, 1.15];
/** Toleranzen der Detailstufen in Metern, jeweils um Wurzel zwei gröber */
const TOL = [0.05, 0.07, 0.1, 0.14, 0.2, 0.28, 0.4, 0.56];
let quality = 2;
/** Grafikstufe 0..2: bestimmt, wie fein die Felsen im Verhältnis zur Bildgröße aufgelöst werden */
export function setRockQuality(q: number) { quality = Math.min(2, Math.max(0, Math.round(q))); }

const sstep = (x: number, a: number, b: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export interface RockOpts {
  field: FieldKind;
  /** hinten und vorn am freien Ende; in der Tiefe ist die Form frei, die Kollision kennt nur x und y */
  z0: number; z1: number;
  /** um so viel reicht der Fuß vorn weiter als das freie Ende */
  foot: number;
  /** Relieftiefe an den Flanken (zählt zur Kollision, deshalb klein) und nach vorn und hinten */
  ax: number; az: number;
  /** Rundung der Kante am freien Ende */
  round: number;
  /** 1 steht auf dem Boden, -1 hängt von der Decke */
  dir?: 1 | -1;
  /** Höhe des Bodens (oder der Decke), aus dem der Fels wächst; darunter wird nichts gebaut */
  ground: (x: number, z: number) => number;
  /** Wasserspiegel, falls der Fels im See steht */
  water?: number;
  /** Bereich in der Tiefe, über den die Flanken mindestens die volle Breite haben; Standard ist die Spielebene */
  flank?: [number, number];
}

/** Wandfläche der Hülle: Normale, Abstand vom Mittelpunkt am freien Ende, Anteil am breiteren Fuß, Lage ihrer Absätze */
interface Face { nx: number; nz: number; d: number; gain: number; ph: number }
interface Col { a: number; S: number; C: number; nx: number; nz: number; u: number; g: number; cs: Float32Array }

/**
 * Die Form eines Felsens: billig anzulegen, liefert Netze beliebiger Feinheit. Der Grundriss ist ein Vieleck aus
 * ebenen Wänden mit scharfen Kanten dazwischen (runde Türme sehen gemauert aus). Die beiden Flanken liegen genau
 * auf den Seiten des Kollisionsquaders, nach vorn läuft der Fels in zwei oder drei Flächen zu, die in Absätzen
 * zurückspringen.
 */
class Shape {
  readonly cx: number; readonly hw: number; readonly H: number; readonly yb: number; readonly dir: number;
  readonly zc: number; readonly t0: number;
  private h: Float32Array; private uOff: number; private rx: number; private ns: number;
  private faces: Face[] = []; private dd: Float32Array;
  /** Bogenlänge über dem Winkel, für gleichmäßige Texel rund um den Fels */
  private arc = new Float32Array(257);

  constructor(readonly s: Solid, readonly o: RockOpts) {
    this.h = rockField(o.field).h;
    this.dir = o.dir ?? 1;
    const hw = (this.hw = (s.x1 - s.x0) / 2);
    this.cx = (s.x0 + s.x1) / 2; this.H = s.y1 - s.y0; this.yb = this.dir > 0 ? s.y0 : s.y1;
    this.rx = Math.min(0.32, o.round); this.uOff = s.seed * 977;
    let q = Math.floor(s.seed * 2147483000) % 2147483647 || 1;
    const rnd = () => { q = (q * 16807) % 2147483647; return q / 2147483647; };
    for (let i = 0; i < 4; i++) rnd();
    // Grundriss: Die Flanken haben dort die volle Breite, wo der Hubschrauber fliegt
    const [f0, f1] = o.flank ?? [-2.2, 0.9], zc = (this.zc = (f0 + f1) / 2 + 0.25), za = f1 + rnd() * 1.2, zb = f1 + rnd() * 1.2, zm = f0 - rnd(), zn = f0 - rnd();
    // Ecken im Umlauf; vorn und hinten immer jenseits der Flankenenden, sonst wäre das Vieleck nicht konvex
    const front: number[][] = [[hw, za]], three = hw > 3 && rnd() < 0.65, zf = Math.max(za, zb) + 0.5, zr = Math.min(zm, zn) - 0.5;
    if (three) front.push([hw * (0.25 + rnd() * 0.4), Math.max(zf, o.z1 - rnd() * 0.5)], [-hw * (0.25 + rnd() * 0.4), Math.max(zf, o.z1 - rnd() * 0.5)]);
    else front.push([hw * (rnd() - 0.5) * 0.9, Math.max(zf, o.z1)]);
    front.push([-hw, zb], [-hw, zn], [-hw * (0.2 + rnd() * 0.5), Math.min(zr, o.z0 + rnd())], [hw * (0.2 + rnd() * 0.5), Math.min(zr, o.z0 + rnd())], [hw, zm], [hw, za]);
    for (let i = 0; i < front.length - 1; i++) {
      const [x0, z0] = front[i], [x1, z1] = front[i + 1], l = Math.hypot(x1 - x0, z1 - z0), nx = (z1 - z0) / l, nz = -(x1 - x0) / l;
      this.faces.push({ nx, nz, d: nx * x0 + nz * (z0 - zc), gain: Math.max(0, nz) * (0.75 + rnd() * 0.5), ph: rnd() });
    }
    this.dd = new Float32Array(this.faces.length);
    // Nur bauen, was aus Boden oder Wasser ragt
    let g = this.dir * 1e9;
    for (const [x, z] of [[-1, 0], [1, 0], [0, o.z1 + o.foot + 2.5], [-0.8, o.z1 + o.foot + 1.5], [0.8, o.z1 + o.foot + 1.5], [0, o.z0]]) {
      const v = o.ground(this.cx + x * hw, z);
      g = this.dir > 0 ? Math.min(g, v) : Math.max(g, v);
    }
    if (o.water !== undefined && g < o.water) g = o.water - 2.5;
    this.t0 = Math.min(this.H - 2, Math.max(0, this.dir * (g - this.yb) - 1.5));
    this.ns = Math.max(1.5, (this.H - this.t0) / 7);
    this.level((this.t0 + this.H) / 2, 0);
    let px = 0, pz = 0, len = 0;
    for (let i = 0; i <= 256; i++) {
      const a = -Math.PI + (i / 256) * 2 * Math.PI, r = this.radius(Math.sin(a), Math.cos(a)), x = r * Math.sin(a), z = r * Math.cos(a);
      if (i) len += Math.hypot(x - px, z - pz);
      this.arc[i] = len; px = x; pz = z;
    }
  }
  /** Abstände der Wandflächen in der Höhe t; k: Rundung der Kante am freien Ende (0 Wand .. 1 Deckfläche) */
  private level(t: number, k: number) {
    const lin = Math.min(1, Math.max(0, (t - this.t0) / (this.H - this.t0))), o = this.o;
    for (let i = 0; i < this.faces.length; i++) {
      const f = this.faces[i], q = lin * this.ns + f.ph, st = Math.min(1, Math.max(0, (Math.floor(q) + sstep(q - Math.floor(q), 0.8, 1) - f.ph) / this.ns));
      this.dd[i] = f.d + f.gain * o.foot * (1 - 0.65 * st - 0.35 * lin) - (f.nz === 0 ? this.rx : o.round) * k;
    }
  }
  /** Abstand der Hülle vom Mittelpunkt in Richtung (S, C); vorher level() aufrufen */
  private radius(S: number, C: number) {
    let r = 1e9;
    for (let i = 0; i < this.faces.length; i++) { const f = this.faces[i], c = f.nx * S + f.nz * C; if (c > 1e-4) { const v = this.dd[i] / c; if (v < r) r = v; } }
    return r;
  }
  private rad(c: Col) {
    let r = 1e9;
    for (let i = 0; i < c.cs.length; i++) if (c.cs[i] > 1e-4) { const v = this.dd[i] / c.cs[i]; if (v < r) r = v; }
    return r;
  }
  /** Kante am freien Ende: 0 an der Wand, 1 auf der Deckfläche */
  private rim(t: number) { const k = (t - (this.H - this.o.round)) / this.o.round; return k <= 0 ? 0 : 1 - Math.sqrt(Math.max(0, 1 - k * k)); }
  /** Relief wird zum freien Ende hin flacher, damit die Deckfläche bis an den Rand trägt */
  private fade(t: number, k: number) { return (1 - 0.6 * sstep(t, this.H - this.o.round - 1.4, this.H - this.o.round)) * (1 - k); }

  private columns(e: number) {
    const P = this.arc[256], ss: number[] = [0], o = this.o, F = this.faces;
    this.level((this.t0 + this.H) / 2, 0);
    // Spalten zuerst auf die Kanten des Grundrisses (sonst werden sie rund), dazwischen gleichmäßig:
    // an den Flanken dicht, vorn etwas weiter, hinten grob
    const cut: number[] = [];
    for (let j = 0; j < F.length; j++) {
      const f = F[j], g = F[(j + 1) % F.length], det = f.nx * g.nz - f.nz * g.nx;
      if (Math.abs(det) < 0.02) continue;
      const x = (this.dd[j] * g.nz - this.dd[(j + 1) % F.length] * f.nz) / det, z = (f.nx * this.dd[(j + 1) % F.length] - g.nx * this.dd[j]) / det, fi = ((Math.atan2(x, z) + Math.PI) / (2 * Math.PI)) * 256, i0 = Math.min(255, Math.floor(fi));
      cut.push(this.arc[i0] + (this.arc[i0 + 1] - this.arc[i0]) * (fi - i0));
    }
    cut.push(P); cut.sort((a, b) => a - b);
    let i = 0;
    for (const s1 of cut) {
      const s0 = ss[ss.length - 1];
      if (s1 - s0 < 0.05) continue;
      while (i < 255 && this.arc[i + 1] < (s0 + s1) / 2) i++;
      const c = Math.cos(-Math.PI + ((i + 0.5) / 256) * 2 * Math.PI), n = Math.max(1, Math.round((s1 - s0) / (e * (c < 0 ? 1 + 5 * sstep(-c, 0.3, 0.9) : 1 + 0.8 * sstep(c, 0.55, 0.95)))));
      for (let j = 1; j <= n; j++) ss.push(s0 + ((s1 - s0) * j) / n);
    }
    const cols: Col[] = [];
    i = 0;
    for (const s of ss) {
      while (i < 255 && this.arc[i + 1] < s) i++;
      const a = -Math.PI + ((i + Math.min(1, Math.max(0, (s - this.arc[i]) / (this.arc[i + 1] - this.arc[i] + 1e-9)))) / 256) * 2 * Math.PI;
      const S = Math.sin(a), C = Math.cos(a), cs = new Float32Array(F.length);
      for (let j = 0; j < F.length; j++) cs[j] = F[j].nx * S + F[j].nz * C;
      const c: Col = { a, S, C, nx: 0, nz: 0, u: this.uOff + s, g: 0, cs }, r = this.rad(c);
      // Das Relief wirkt senkrecht zur Wand; an Kanten gemittelt, sonst klafft dort das Netz auseinander
      for (let j = 0; j < F.length; j++) if (cs[j] > 1e-4) { const w = Math.max(0, 1 - (this.dd[j] / cs[j] - r) / 0.45); c.nx += F[j].nx * w; c.nz += F[j].nz * w; }
      const l = Math.hypot(c.nx, c.nz); c.nx /= l; c.nz /= l;
      const g = o.ground(this.cx + r * S, this.zc + r * C + Math.max(0, c.nz) * o.foot);
      c.g = o.water !== undefined && g < o.water ? o.water - 1 : g;
      cols.push(c);
    }
    return cols;
  }

  /**
   * Zeilen dort, wo der Umriss es verlangt: Die Flanken (was man als Kante gegen den Himmel sieht) und die Mitte
   * der Vorderseite werden fein abgetastet und so weit ausgedünnt, dass der Fehler unter tol bleibt.
   */
  private rows(cols: Col[], tol: number) {
    const o = this.o, tw = this.H - o.round, dy = Math.max(FL / 512, tol * 0.8), n = Math.max(2, Math.ceil((tw - this.t0) / dy) + 1), st = (tw - this.t0) / (n - 1);
    const R = new Float32Array(n), L = new Float32Array(n), F = [0, 0, 0].map(() => new Float32Array(n));
    // Flanken: nur Spalten, die ganz auf der Seitenwand liegen (dort ist x ohne Relief genau die Quaderseite)
    const fl = cols.filter((c) => Math.abs(c.nx) > 0.97), stp = Math.max(1, Math.floor(fl.length / 16));
    const fc = [-0.5, 0, 0.5].map((a) => cols.reduce((b, c) => (Math.abs(c.a - a) < Math.abs(b.a - a) ? c : b)));
    for (let i = 0; i < n; i++) {
      const t = this.t0 + i * st, y = this.yb + this.dir * t, fa = this.fade(t, 0) * o.ax;
      let r = -1, l = -1;
      for (let j = 0; j < fl.length; j += stp) { const c = fl[j], h = fieldAt(this.h, c.u, y); if (c.nx > 0) { if (h > r) r = h; } else if (h > l) l = h; }
      R[i] = r * fa; L[i] = l * fa;
      this.level(t, 0);
      for (let k = 0; k < 3; k++) { const c = fc[k]; F[k][i] = (this.rad(c) * c.C + c.nz * o.az * fieldAt(this.h, c.u, y) * this.fade(t, 0)) * 0.3; }
    }
    const P = [R, L, ...F], keep = new Uint8Array(n), gap = Math.min(2.4, Math.max(0.7, tol * 22)), stack = [0, n - 1];
    keep[0] = keep[n - 1] = 1;
    while (stack.length) {
      const b = stack.pop()!, a = stack.pop()!;
      if (b - a < 2) continue;
      let worst = 0, at = -1;
      for (const p of P) {
        const pa = p[a], k = (p[b] - pa) / (b - a);
        for (let i = a + 1; i < b; i++) { const d = Math.abs(p[i] - pa - k * (i - a)); if (d > worst) { worst = d; at = i; } }
      }
      if (worst <= tol) { if ((b - a) * st <= gap) continue; at = (a + b) >> 1; }
      keep[at] = 1; stack.push(a, at, at, b);
    }
    const ts: number[] = [];
    for (let i = 0; i < n; i++) if (keep[i]) ts.push(this.t0 + i * st);
    return ts;
  }

  /** Netz mit höchstens tol Metern Abweichung am Umriss */
  geometry(tol: number) {
    const o = this.o, dir = this.dir, e = Math.max(0.14, tol * 6), cols = this.columns(e), nc = cols.length;
    const ts = this.rows(cols, tol), fs = ts.map(() => 1), nr0 = tol < 0.08 ? 4 : tol < 0.25 ? 3 : 2;
    for (let j = 1; j <= nr0; j++) { ts.push(this.H - o.round + o.round * Math.sin((j / nr0) * Math.PI / 2)); fs.push(1); }
    for (const f of tol < 0.15 ? [0.86, 0.6, 0.3, 0] : [0.6, 0]) { ts.push(this.H); fs.push(f); }
    const nr = ts.length, nv = nr * nc, S = new Float32Array(nv * 3), pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), rk = new Float32Array(nv * 4);
    for (let r = 0; r < nr; r++) {
      const t = ts[r], f = fs[r], k = this.rim(t), y = this.yb + dir * t, fa = this.fade(t, k), top = f < 1;
      this.level(t, k);
      for (let c = 0; c < nc; c++) {
        const q = cols[c], i = r * nc + c, rr = this.rad(q) * f, x = this.cx + rr * q.S, z = this.zc + rr * q.C;
        S[i * 3] = x; S[i * 3 + 1] = y; S[i * 3 + 2] = z;
        const h = top ? 0 : fieldAt(this.h, q.u, y) * fa, ax = q.nx * o.ax, az = q.nz * o.az;
        pos[i * 3] = x + ax * h; pos[i * 3 + 2] = z + az * h;
        // Die Deckfläche ist fast eben: Dort wird gelandet und gerettet
        pos[i * 3 + 1] = top ? y - dir * (0.015 + 0.07 * noise2(x * 0.8, z * 0.8, 5)) : y;
        rk[i * 4] = q.u; rk[i * 4 + 1] = top ? 0 : fa * Math.sqrt(ax * ax + az * az); rk[i * 4 + 2] = 1 - sstep(dir * (y - q.g), 0, 2.4); rk[i * 4 + 3] = 1;
      }
    }
    // Normalen der glatten Hülle; das Relief selbst beleuchtet der Shader aus dem Feld
    for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) {
      const i = (r * nc + c) * 3;
      if (fs[r] < 1) { nor[i + 1] = dir; continue; }
      const a = (r * nc + (c === nc - 1 ? 1 : c + 1)) * 3, b = (r * nc + (c === 0 ? nc - 2 : c - 1)) * 3, u = (Math.min(nr - 1, r + 1) * nc + c) * 3, d = (Math.max(0, r - 1) * nc + c) * 3;
      const ax = S[a] - S[b], ay = S[a + 1] - S[b + 1], az = S[a + 2] - S[b + 2], bx = S[u] - S[d], by = S[u + 1] - S[d + 1], bz = S[u + 2] - S[d + 2];
      const x = (ay * bz - az * by) * dir, y = (az * bx - ax * bz) * dir, z = (ax * by - ay * bx) * dir, l = Math.sqrt(x * x + y * y + z * z) || 1;
      nor[i] = x / l; nor[i + 1] = y / l; nor[i + 2] = z / l;
    }
    const idx = new (nv > 65535 ? Uint32Array : Uint16Array)((nr - 1) * (nc - 1) * 6);
    let n = 0;
    for (let r = 0; r < nr - 1; r++) for (let c = 0; c < nc - 1; c++) {
      const a = r * nc + c, b = a + 1, u = a + nc, v = u + 1;
      if (dir > 0) { idx[n++] = a; idx[n++] = b; idx[n++] = v; if (fs[r + 1] > 0) { idx[n++] = a; idx[n++] = v; idx[n++] = u; } }
      else { idx[n++] = a; idx[n++] = v; idx[n++] = b; if (fs[r + 1] > 0) { idx[n++] = a; idx[n++] = u; idx[n++] = v; } }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('aRk', new THREE.BufferAttribute(rk, 4));
    g.setIndex(new THREE.BufferAttribute(idx.subarray(0, n), 1));
    g.computeBoundingSphere();
    return g;
  }
  /** Punkt auf der Hülle in der Höhe y, für Geröll */
  foot(a: number, y: number): [number, number] {
    this.level(Math.max(this.t0, this.dir * (y - this.yb)), 0);
    const r = this.radius(Math.sin(a), Math.cos(a));
    return [this.cx + r * Math.sin(a), this.zc + r * Math.cos(a)];
  }
}

const v2 = new THREE.Vector2(), v3 = new THREE.Vector3();
let lastEnd = 0, spent = 0;
/** Bildhöhe für die Wahl der Detailstufe; ohne Schatten läuft die niedrigste Grafikstufe, auch wenn sie niemand gemeldet hat */

/**
 * Ein Fels mit seinen Detailstufen. Der Renderer ruft update() vor jedem Bild auf: Dort wird aus Abstand und
 * Bildgröße die nötige Feinheit bestimmt und das passende Netz gebaut, sobald der Fels ins Bild kommt.
 */
/** Passende Detailstufe (gebrochen), wenn das halbe Bild half Meter hoch ist */
const level = (half: number) => Math.min(TOL.length - 1, Math.max(0, 2 * Math.log2((ERR[quality] * 2 * half) / tier.px / TOL[0])));
class RockLOD extends THREE.LOD {
  private built: (THREE.Mesh | null)[] = TOL.map(() => null);
  private cur = -1; private born = performance.now();
  /** Beiwerk (Geröll, Gras) fein und grob; grob, sobald der Fels selbst nur noch grob gezeigt wird */
  constructor(private shape: Shape, private mat: THREE.Material, private extra: THREE.Mesh[] = []) {
    super();
    for (const m of extra) { m.castShadow = m.receiveShadow = true; this.add(m); }
    // Alle Stufen, die der normale Flug durchläuft (Bildausschnitt 41 bis 50 m hoch), schon beim Laden bauen: im Flug ruckte jede
    for (let i = Math.round(level(20)); i <= Math.round(level(25)); i++) { this.show(i); this.built[i]!.visible = false; }
    this.show(TOL.length - 1);
  }
  private show(i: number) {
    let m = this.built[i];
    if (!m) {
      m = this.built[i] = new THREE.Mesh(this.shape.geometry(TOL[i]), this.mat);
      m.castShadow = m.receiveShadow = true; m.customDepthMaterial = casterDepth(false, false);
      this.add(m);
    }
    if (this.cur >= 0 && this.cur !== i) this.built[this.cur]!.visible = false;
    m.visible = true; this.cur = i;
    this.extra.forEach((x, k) => (x.visible = (k === 1) === i >= 3));
  }
  override update(cam: THREE.Camera) {
    const c = cam as THREE.PerspectiveCamera, sh = this.shape, ox = this.matrixWorld.elements[12], oy = this.matrixWorld.elements[13];
    const d = Math.max(1, c.position.z - sh.o.z1), half = (Math.tan((c.fov * Math.PI) / 360) * d) / (c.zoom || 1);
    const want = level(half);
    const dirv = c.getWorldDirection(v3), k = d / Math.max(0.2, -dirv.z), mx = c.position.x + dirv.x * k, my = c.position.y + dirv.y * k;
    const s = sh.s, inView = Math.abs((s.x0 + s.x1) / 2 + ox - mx) < half * c.aspect * 1.2 + sh.hw + 4 && s.y0 + oy < my + half * 1.2 + 4 && s.y1 + oy > my - half * 1.2 - 4;
    const now = performance.now();
    if (now - lastEnd > 3) spent = 0;
    if (inView && Math.abs(want - this.cur) > 0.75) {
      const i = Math.round(want);
      // Beim Laden der Mission sofort; im Flug höchstens ein neues Netz je Bild, der Rest wartet in der bisherigen Stufe
      if (this.built[i] || now - this.born < 400 || spent < 0.5) { this.show(i); spent += performance.now() - now; }
    }
    lastEnd = performance.now();
  }
}

function rock(s: Solid, mat: THREE.Material, o: RockOpts, rubble = 0, grass = 0, apron = false) {
  const sh = new Shape(s, o), g = new THREE.Group();
  g.add(new RockLOD(sh, mat, rubble > 0 || grass > 0 ? [false, true].map((low) => new THREE.Mesh(extras(sh, rubble, grass, apron, low), mat)) : []));
  return g;
}
type Ground = (x: number, z: number) => number;

/**
 * Felsnadel für einen Kollisionsquader: an Land mit Schuttfuß, im See (water über dem Grund) als Insel mit Wasserlinie.
 * Vor dem Hauptkörper stehen niedrigere Vorbauten. Sie bleiben in x innerhalb des Quaders und geben der Nadel Tiefe
 * und eine gegliederte Gestalt, ohne dass sich ihr Umriss in der Spielebene ändert.
 */
export function rockNeedle(s: Solid, mat: THREE.Material, ground: Ground, water = -999) {
  const w = s.x1 - s.x0, g0 = ground((s.x0 + s.x1) / 2, 0), wet = water > -900 && g0 < water, base = wet ? water : g0, g = new THREE.Group();
  const o: RockOpts = { field: 'lime', z0: wet ? -6 : -5, z1: wet ? 3 : 3.4, foot: wet ? 3 : 2.6, ax: 0.45, az: 1.35, round: 0.35, ground, water: wet ? water : undefined };
  if (wet) (mat.userData.env as THREE.IUniform<THREE.Vector4> | undefined)?.value.setX(water);
  g.add(rock(s, mat, o, wet ? 14 : 22, Math.round(w * 14), !wet));
  let q = Math.floor(s.seed * 99991) + 7;
  const rnd = () => { q = (q * 16807) % 2147483647; return q / 2147483647; };
  const n = wet ? 1 : 1 + (rnd() < 0.6 ? 1 : 0), left = rnd() < 0.5;
  for (let i = 0; i < n; i++) {
    // Seitlich eingerückt: Was näher an der Kamera steht, rückt in der Perspektive nach außen
    const bw = w * (wet ? 0.45 + rnd() * 0.25 : i ? 0.3 + rnd() * 0.12 : 0.42 + rnd() * 0.16), x0 = (left ? i === 0 : i === 1) ? s.x0 + 1.1 + rnd() * 0.5 : s.x1 - 1.1 - rnd() * 0.5 - bw;
    const top = wet ? base + 0.7 + rnd() * 1.6 : base + (s.y1 - base) * (i ? 0.16 + rnd() * 0.2 : 0.4 + rnd() * 0.32), z1 = (wet ? 7 : 5.4) + rnd() - i * 0.6;
    g.add(rock({ ...s, x0, x1: x0 + bw, y1: top, seed: (s.seed * 7.31 + i * 0.37) % 1 }, mat, { ...o, z0: 0.5, z1, foot: 1.3, ax: 0.45, az: 1.1, flank: [1.6, z1 - 2.6] }, 0, top - base > 1.3 ? Math.round(bw * 9) : 0));
  }
  return g;
}
/** Eisturm: schmaler Serac mit Schneehaube, vorn ein abgebrochener Block */
export function iceTower(s: Solid, mat: THREE.Material, ground: Ground) {
  const g = new THREE.Group(), o: RockOpts = { field: 'ice', z0: -3.6, z1: 2.6, foot: 1.8, ax: 0.45, az: 1.3, round: 0.7, ground }, w = s.x1 - s.x0, base = ground((s.x0 + s.x1) / 2, 0);
  g.add(rock(s, mat, o));
  const left = s.seed > 0.5, bw = w * (0.45 + s.seed * 0.15), x0 = left ? s.x0 + 0.5 : s.x1 - 0.5 - bw;
  g.add(rock({ ...s, x0, x1: x0 + bw, y1: base + (s.y1 - base) * (0.3 + ((s.seed * 13) % 1) * 0.3), seed: (s.seed * 5.7) % 1 }, mat, { ...o, z0: 0.2, z1: 4.6, foot: 1, flank: [1.4, 2.4] }));
  return g;
}
/** Tunnelpfeiler: aus Sohle (y0 < floor) oder Firste gewachsene Rippe; nach hinten reicht sie bis an die Tunnelwand */
export function tunnelPillar(s: Solid, mat: THREE.Material, floor: number, ceiling: number) {
  const low = s.y0 < floor;
  return rock({ ...s, y0: low ? floor - 4 : s.y0, y1: low ? s.y1 : ceiling + 4 }, mat, { field: 'blast', z0: -11, z1: 2.6, foot: 0.5, ax: 0.32, az: 0.9, round: 0.45, dir: low ? 1 : -1, ground: () => (low ? floor : ceiling) });
}

/**
 * Beiwerk in einem Netz. Geröll: abgebrochene Blöcke am Wandfuß, im See knapp aus dem Wasser ragend; seitlich der
 * Kollisionsform nur kleine, flache Steine, damit dort nichts im Weg zu stehen scheint. Grasbüschel auf dem Kopf
 * brechen die schnurgerade Oberkante, ohne dass der Fels selbst uneben würde.
 */
function extras(sh: Shape, n: number, tufts: number, apron: boolean, low: boolean) {
  const o = sh.o, wet = o.water !== undefined && o.ground(sh.cx, sh.zc) < o.water, parts: THREE.BufferGeometry[] = [], m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  let r = Math.floor(sh.s.seed * 1e6) + 1;
  const rnd = () => { r = (r * 16807) % 2147483647; return r / 2147483647; };
  for (let i = 0; i < n; i++) {
    const a = (rnd() - 0.5) * 1.25 * Math.PI, side = Math.abs(Math.sin(a)), out = rnd() * rnd() * (wet ? 2.4 : 3.6);
    const y0 = wet ? o.water! : o.ground(sh.cx + Math.sin(a) * sh.hw, Math.cos(a) * o.z1), [hx, hz] = sh.foot(a, y0 + 0.3);
    const x = hx + Math.sin(a) * out, z = hz + Math.cos(a) * out * 0.8 + (side > 0.8 ? rnd() * 2.5 : 0);
    const big = (0.4 + rnd() * rnd() * 1.7) * (1 - 0.65 * side) * (1 - out * 0.15), y = wet ? o.water! - big * (0.1 + rnd() * 0.3) : o.ground(x, z) + big * 0.12;
    e.set((rnd() - 0.5) * 0.8, rnd() * 6.3, (rnd() - 0.5) * 0.8);
    m.compose(v3.set(x, y, z), q.setFromEuler(e), new THREE.Vector3(big * (0.8 + rnd() * 0.8), big * (0.6 + rnd() * 0.5), big * (0.8 + rnd() * 0.8)));
    const kind = Math.floor(rnd() * BOULDERS);
    // In der groben Fassung nur die Blöcke, die man aus der Ferne noch sieht
    if (!low || big > 0.75) parts.push(boulderGeometry(kind, big > 0.9 && !low ? 1 : 0).clone().applyMatrix4(m));
  }
  if (apron) parts.push(talus(sh));
  if (low) tufts = Math.round(tufts / 3);
  const total = parts.reduce((a, p) => a + p.attributes.position.count, 0) + tufts * 9, pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), rk = new Float32Array(total * 4);
  let k = 0;
  for (const p of parts) {
    pos.set(p.attributes.position.array, k * 3); nor.set(p.attributes.normal.array, k * 3);
    for (let i = 0; i < p.attributes.position.count; i++) rk[(k + i) * 4 + 3] = apron && p === parts[parts.length - 1] ? 3 : 1;
    k += p.attributes.position.count; p.dispose();
  }
  const y1 = sh.s.y1;
  for (let i = 0; i < tufts; i++) {
    // Büschel aus drei Halmgruppen; am Rand dichter, weil man die Kante gegen den Himmel sieht
    const a = rnd() * 6.283, [hx, hz] = sh.foot(a, y1 - 1), f = 1 - rnd() * rnd() * 0.9, x = sh.cx + (hx - sh.cx) * f * 0.93, z = sh.zc + (hz - sh.zc) * f * 0.93, hgt = (0.14 + rnd() * rnd() * 0.3) * (low ? 1.3 : 1), w = (0.1 + rnd() * 0.14) * (low ? 1.8 : 1);
    for (let b = 0; b < 3; b++) {
      const t = a + b * 2.1 + rnd(), dx = Math.cos(t) * w, dz = Math.sin(t) * w, lx = (rnd() - 0.5) * 0.25, lz = (rnd() - 0.5) * 0.25;
      pos.set([x - dx, y1 - 0.08, z - dz, x + dx, y1 - 0.08, z + dz, x + lx, y1 + hgt * (0.7 + rnd() * 0.5), z + lz], k * 3);
      for (let v = 0; v < 3; v++) { nor[(k + v) * 3 + 1] = 1; rk[(k + v) * 4 + 2] = v < 2 ? 1 : 0; rk[(k + v) * 4 + 3] = 2; }
      k += 3;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('aRk', new THREE.BufferAttribute(rk, 4));
  return g;
}

/** Schuttkegel am Wandfuß, überwachsen: Der Fels steht dann im Hang statt auf ihm. Seitlich niedrig, vorn höher. */
function talus(sh: Shape) {
  const o = sh.o, N = 26, pos: number[] = [], sd = sh.s.seed * 40;
  for (let i = 0; i <= N; i++) {
    const a = (i / N - 0.5) * 1.5 * Math.PI, S = Math.sin(a), C = Math.cos(a), side = Math.abs(S);
    const hgt = (0.5 + 1.9 * fbm2(i * 0.45 + sd, 3, 9, 2)) * (1 - 0.7 * side * side), reach = 1.6 + 2.2 * fbm2(i * 0.3 + sd, 7, 9, 2);
    const [hx, hz] = sh.foot(a, o.ground(sh.cx + S * sh.hw, C * o.z1) + hgt);
    for (const [k, f] of [[-0.5, 1.15], [0.12, 0.72], [0.5, 0.3], [1, -0.12]]) {
      const x = hx + S * reach * k, z = hz + C * reach * k;
      pos.push(x, o.ground(x, z) + hgt * f + (k > 0 && k < 1 ? (noise2(x * 0.9, z * 0.9, 3) - 0.5) * 0.35 : 0), z);
    }
  }
  const idx: number[] = [];
  for (let i = 0; i < N; i++) for (let k = 0; k < 3; k++) { const p = i * 4 + k; idx.push(p, p + 1, p + 4, p + 1, p + 5, p + 4); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  const flat = g.toNonIndexed(); g.dispose();
  return flat;
}

/** Zahl der verschiedenen Felsbrocken */
export const BOULDERS = 6;
const stones = new Map<number, THREE.BufferGeometry>();
/**
 * Loser Felsbrocken, etwa Radius 1 um den Ursprung, unten abgeflacht. Kantig wie gebrochenes Gestein: Eine Kugel
 * wird von zufälligen Ebenen angeschnitten. detail 0: 80 Dreiecke (zum Streuen), 1: 180, 2: 320 (nah an der Kamera).
 * Die Geometrie wird geteilt: nicht verändern, für eigene Zwecke clone() aufrufen.
 */
export function boulderGeometry(variant = 0, detail = 0): THREE.BufferGeometry {
  const key = (variant % BOULDERS) * 4 + detail, hit = stones.get(key);
  if (hit) return hit;
  let s = (variant % BOULDERS) * 7919 + 13;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const planes: number[][] = [];
  for (let i = 0; i < 9; i++) {
    const a = rnd() * 6.283, y = rnd() * 1.7 - 0.7, h = Math.sqrt(Math.max(0, 1 - y * y));
    planes.push([Math.cos(a) * h, y, Math.sin(a) * h, 0.5 + rnd() * 0.38]);
  }
  const sx = 0.85 + rnd() * 0.45, sy = 0.6 + rnd() * 0.3, sz = 0.8 + rnd() * 0.4, sd = variant * 3.7;
  const g = new THREE.IcosahedronGeometry(1, detail + 1), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    // Rund 1e-4 gerastert: Die Kugel besteht aus einzelnen Dreiecken, gleiche Ecken müssen gleich bleiben
    x = Math.round(x * 8192) / 8192; y = Math.round(y * 8192) / 8192; z = Math.round(z * 8192) / 8192;
    for (const [a, b, c, d] of planes) { const k = x * a + y * b + z * c - d; if (k > 0) { x -= a * k * 0.94; y -= b * k * 0.94; z -= c * k * 0.94; } }
    const j = 0.92 + 0.2 * fbm2(x * 1.7 + y * 0.9 + sd, z * 1.7 - y * 0.8, 17, 3);
    p.setXYZ(i, x * j * sx, Math.max(-0.42, y * j * sy), z * j * sz);
  }
  g.computeVertexNormals();
  // Glätten nur über flache Knicke: Wo zwei Flächen um mehr als etwa 40 Grad abknicken, bleibt die Bruchkante scharf
  const n = g.attributes.normal, rk = new Float32Array(p.count * 4), at = new Map<string, number[]>(), keys: string[] = [];
  for (let i = 0; i < p.count; i++) {
    const k = `${Math.round(p.getX(i) * 2000)},${Math.round(p.getY(i) * 2000)},${Math.round(p.getZ(i) * 2000)}`;
    keys.push(k); (at.get(k) ?? at.set(k, []).get(k)!).push(i);
  }
  const out = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const ax = n.getX(i), ay = n.getY(i), az = n.getZ(i);
    let x = 0, y = 0, z = 0;
    for (const j of at.get(keys[i])!) { const bx = n.getX(j), by = n.getY(j), bz = n.getZ(j); if (ax * bx + ay * by + az * bz > 0.77) { x += bx; y += by; z += bz; } }
    const l = Math.sqrt(x * x + y * y + z * z) || 1;
    out[i * 3] = x / l; out[i * 3 + 1] = y / l; out[i * 3 + 2] = z / l; rk[i * 4 + 3] = 1;
  }
  (n.array as Float32Array).set(out);
  g.deleteAttribute('uv');
  g.setAttribute('aRk', new THREE.BufferAttribute(rk, 4));
  g.computeBoundingSphere();
  stones.set(key, g);
  return g;
}
