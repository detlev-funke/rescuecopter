import * as THREE from 'three';
import { H, Mission, type Pad, type Sim } from '../sim';
import { shared } from './atmosphere';
import { GROUNDS, RELIEF, SLOPE, STEEP, terrainMaterial, type TerrainUniforms } from './ground';
import { MOODS } from './sky';
import { carve } from './terrain-erode';
import { ReliefCPU } from './terrain-relief';
import { Shape, ZF } from './terrain-shape';
import { tier } from './tier';

export { ZF };

/** Raster der Grundform in Metern; die Simulation hat dieselbe Schrittweite */
const CELL = 2;
/** Ab hier nach hinten wird die Grundform nur alle 4 m berechnet und dazwischen geglättet */
const DENSE = -64;
/** Kacheln: N×N Maschen, feinste Masche C0, jede Stufe doppelt so grob */
const N = 16, C0 = 0.125, LMAX = 7, MAXI = 4096;
/** Zielgröße einer Masche in Pixeln je Grafikstufe: Das ist der Fehler, den man am Bildschirm zulässt */
const TAU = [9, 7, 5.5], KMAX = [100, 150, 210], KMIN = 4.25 * N;
/** Was hinter dieser Tiefe liegt, erreicht die Schattenkarte nicht mehr */
const NEAR = -100;

/** Materialien und deren Uniforms je Landschaft. Sie bleiben über die Level hinweg bestehen, getauscht werden nur die Texturen */
type Look = { u: TerrainUniforms; ur: TerrainUniforms; main: ReturnType<typeof terrainMaterial>; mirror: ReturnType<typeof terrainMaterial> };
const looks: (Look | undefined)[] = [];
function look(m: number): Look {
  const u: TerrainUniforms = looks[m]?.u ?? { uHgt: { value: null }, uNrm: { value: null }, uBk: { value: null }, uTer: { value: new THREE.Vector4() }, uLod: { value: new THREE.Vector4() } }, ur = { ...u, uLod: { value: new THREE.Vector4() } };
  return (looks[m] ??= { u, ur, main: terrainMaterial(GROUNDS[m], u), mirror: terrainMaterial(GROUNDS[m], ur) });
}

/**
 * Gelände einer Mission. In der Spielebene (z von -4 bis 4) folgt es exakt dem Boden der Simulation,
 * dahinter und davor ist es frei gestaltet. Tunnel haben keins.
 *
 * Gezeichnet wird es in stufenlosen Detailstufen: Die Grundform liegt als Textur vor, ein einziges Gitter wird
 * als Kachel vervielfacht, nah mit 12 cm Maschenweite, fern mit 16 m. Weil die Kamera nie schwenkt, hängt die nötige
 * Feinheit nur von der Tiefe im Bild ab; die Stufen sind deshalb Bänder gleicher Tiefe und gehen fließend ineinander über.
 */
export class Terrain {
  readonly group = new THREE.Group();
  /** Ausdehnung in der Welt */
  x0 = 0; x1 = 0; z0 = -660; readonly z1 = 44;
  /** Zeiten und Mengen zur Kontrolle: Aufbau in ms, Kacheln und Dreiecke des letzten Bildes */
  stats = { build: 0, tiles: 0, tris: 0 };
  private nx = 0; private nz = 0;
  /** Grundform und Reliefstärke auf dem Raster */
  private h = new Float32Array(0); private amp = new Float32Array(0);
  /** Gefälle der Grundform in x und z */
  private sx = new Float32Array(0); private sz = new Float32Array(0);
  private shape: Shape;
  private rel: ReliefCPU | null = null;
  /** Kleinste und größte Höhe je Kachel aller Stufen, zum Aussortieren außerhalb des Bildes */
  private pyr: { w: number; h: number; mn: Float32Array; mx: Float32Array }[] = [];
  private u: TerrainUniforms;
  /** Wie u, aber mit eigenen Detailstufen für die Spiegelung */
  private ur: TerrainUniforms;
  /** Kachelsätze: nah (wirft Schatten), fern, Spiegelung */
  private sets: THREE.Mesh<THREE.InstancedBufferGeometry>[] = []; private tex: THREE.Texture[] = [];
  private tiles = [new Float32Array(MAXI * 4), new Float32Array(MAXI * 4), new Float32Array(MAXI * 4)]; private count = [0, 0, 0];
  private range = new Float32Array(LMAX + 1); private cap = 0; private k = 0; private mirror = false;
  /** Kamera des laufenden Bildes: Ort, Neigung, halbe Öffnung */
  private c = { x: 0, y: 0, z: 0, s: 0, c: 1, tx: 1, ty: 1, near: 1 };
  private water: number;

  constructor(private sim: Sim, readonly mission: number, private pads: Pad[], _material?: THREE.Material) {
    const t = performance.now();
    this.water = sim.cur[H.water] > -900 ? sim.cur[H.water] : NaN;
    const l = look(mission); this.u = l.u; this.ur = l.ur;
    this.shape = new Shape(sim, mission, pads);
    this.build(mission);
    this.stats.build = performance.now() - t;
  }

  /** Höhe der Grundform ohne Feinrelief (langsam; at() ist die sichtbare Oberfläche) */
  height(_m: number, x: number, z: number) { return this.shape.height(x, z); }

  /** Höhe der sichtbaren Oberfläche (schnell, für Bewuchs, Schatten und Ufer): Grundform aus dem Raster plus Relief */
  at(x: number, z: number) {
    const { nx, h } = this, fx = Math.min(nx - 1.001, Math.max(0, (x - this.x0) / CELL)), fz = Math.min(this.nz - 1.001, Math.max(0, (z - this.z0) / CELL));
    const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, o = j * nx + i, p = o + nx;
    const w0 = (1 - u) * (1 - v), w1 = u * (1 - v), w2 = (1 - u) * v, w3 = u * v, y = h[o] * w0 + h[o + 1] * w1 + h[p] * w2 + h[p + 1] * w3;
    if (!this.rel || (z <= 4 && z >= -4)) return y;
    const a = this.amp, am = a[o] * w0 + a[o + 1] * w1 + a[p] * w2 + a[p + 1] * w3;
    if (am <= 0.003) return y;
    const sx = this.sx[o] * w0 + this.sx[o + 1] * w1 + this.sx[p] * w2 + this.sx[p + 1] * w3, sz = this.sz[o] * w0 + this.sz[o + 1] * w1 + this.sz[p] * w2 + this.sz[p + 1] * w3;
    const g = Math.hypot(sx, sz);
    if (g <= STEEP[0]) return y + am * this.rel.at(x, z, y, g);
    // Steilwand: Dort verschiebt das Relief schräg zur Wand hin. Gesucht ist der Punkt der Grundform, der über (x, z) landet;
    // ein Schritt Annäherung genügt, an Wänden steht nichts auf den Zentimeter.
    const q = THREE.MathUtils.smoothstep(g, STEEP[0], STEEP[1]), n = 1 / Math.hypot(sx * q, 1, sz * q), d0 = am * this.rel.at(x, z, y, g) * n;
    const qx = x + sx * q * d0, qz = z + sz * q * d0;
    const gx = Math.min(nx - 1.001, Math.max(0, (qx - this.x0) / CELL)), gz = Math.min(this.nz - 1.001, Math.max(0, (qz - this.z0) / CELL));
    const k = gx | 0, l = gz | 0, s = gx - k, t = gz - l, c = l * nx + k, e = c + nx, v0 = (1 - s) * (1 - t), v1 = s * (1 - t), v2 = (1 - s) * t, v3 = s * t;
    const yq = h[c] * v0 + h[c + 1] * v1 + h[e] * v2 + h[e + 1] * v3;
    return yq + (a[c] * v0 + a[c + 1] * v1 + a[e] * v2 + a[e + 1] * v3) * this.rel.at(qx, qz, yq, g) * n;
  }

  private build(m: number) {
    const sx0 = this.sim.cur[H.x0], sx1 = this.sim.cur[H.x1], shape = this.shape;
    const xa = sx0 - 336, span = Math.ceil((sx1 + 336 - xa) / 224) * 224, z0 = this.z0;
    this.x0 = xa; this.x1 = xa + span;
    const nx = (this.nx = span / CELL + 1), nz = (this.nz = (this.z1 - z0) / CELL + 1), jn = (DENSE - z0) / CELL, n = nx * nz;
    const h = (this.h = new Float32Array(n)), amp = (this.amp = new Float32Array(n)), flow = new Float32Array(n), w = this.water;
    // Grundform: fern alle 4 m, um die Spielebene alle 2 m
    for (let j = 0; j < jn; j += 2) for (let i = 0; i < nx; i += 2) h[j * nx + i] = shape.height(xa + i * CELL, z0 + j * CELL);
    for (let j = jn; j < nz; j++) for (let i = 0; i < nx; i++) h[j * nx + i] = shape.height(xa + i * CELL, z0 + j * CELL);
    // Runsen in die fernen Flanken graben; Ufer und alles nahe der Spielebene bleiben, wie sie sind
    const power = [0.5, 0, 0.45, 0, 0.3, 0.4][m], lw = (nx + 1) / 2, ln = jn / 2 + 1;
    if (power > 0 && lw * ln < 131072) {
      const lh = new Float32Array(lw * ln), mk = new Float32Array(lw * ln);
      for (let j = 0; j < ln; j++) for (let i = 0; i < lw; i++) {
        const v = (lh[j * lw + i] = h[j * 2 * nx + i * 2]);
        mk[j * lw + i] = THREE.MathUtils.smoothstep(-(z0 + j * 2 * CELL), 70, 150) * (w === w ? THREE.MathUtils.smoothstep(v, w + 2, w + 12) : 1);
      }
      const f = carve(lh, lw, ln, 2 * CELL, mk, 3, power);
      for (let j = 0; j < ln - 1; j++) for (let i = 0; i < lw; i++) { h[j * 2 * nx + i * 2] = lh[j * lw + i]; flow[j * 2 * nx + i * 2] = f[j * lw + i]; }
    }
    // Lücken des groben Rasters mit einer glatten Kurve füllen, erst in x, dann in z
    const mid = (a: number, b: number, c: number, d: number) => (9 * (b + c) - a - d) / 16;
    for (let j = 0; j < jn; j += 2) for (let i = 1; i < nx; i += 2) {
      const o = j * nx + i;
      h[o] = mid(h[o - (i > 2 ? 3 : 1)], h[o - 1], h[o + 1], h[o + (i < nx - 3 ? 3 : 1)]);
    }
    for (let j = 1; j < jn; j += 2) for (let i = 0; i < nx; i++) {
      const o = j * nx + i;
      h[o] = mid(h[o - (j > 2 ? 3 : 1) * nx], h[o - nx], h[o + nx], h[o + 3 * nx]);
    }
    this.fill(flow);
    // Gefälle der Grundform: für die Normalen und für die Richtung, in die das Relief verschiebt
    const sx = (this.sx = new Float32Array(n)), sz = (this.sz = new Float32Array(n));
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const o = j * nx + i, il = i > 0 ? o - 1 : o, ir = i < nx - 1 ? o + 1 : o, jl = j > 0 ? o - nx : o, jr = j < nz - 1 ? o + nx : o;
      sx[o] = Math.min(SLOPE, Math.max(-SLOPE, (h[ir] - h[il]) / ((ir - il) * CELL))); sz[o] = Math.min(SLOPE, Math.max(-SLOPE, (h[jr] - h[jl]) / (((jr - jl) / nx) * CELL)));
    }
    // Reliefstärke: nichts an Landeplätzen und was dahinter steht, wenig unter Wasser
    const rl = RELIEF[GROUNDS[m]];
    if (rl) {
      this.rel = new ReliefCPU(shared.uNoise.value.image.data as Uint8Array, rl);
      // Auf sanften Hängen (Wiese, Firn, Sand) nur ein Teil des Reliefs, die volle Tiefe gehört dem Fels
      const soft = [0.55, 0, 0.6, 0, 0.3, 0.45][m];
      for (let o = 0; o < n; o++) amp[o] = soft + (1 - soft) * THREE.MathUtils.smoothstep(Math.hypot(sx[o], sz[o]), 0.3, 0.85);
      // Schmale Grate würden von beiden Seiten her zu Nadeln abgetragen: je schärfer die Kuppe, desto weniger Relief
      for (let j = 2; j < nz - 2; j++) for (let i = 2; i < nx - 2; i++) {
        const o = j * nx + i, cv = 4 * h[o] - h[o - 2] - h[o + 2] - h[o - 2 * nx] - h[o + 2 * nx];
        if (cv > 3) amp[o] *= 1 - 0.85 * THREE.MathUtils.smoothstep(cv, 3, 14);
      }
      for (const p of this.pads) {
        const i0 = Math.max(0, Math.floor((p.x0 - 20 - xa) / CELL)), i1 = Math.min(nx - 1, Math.ceil((p.x1 + 20 - xa) / CELL));
        for (let j = Math.floor((-46 - z0) / CELL); z0 + j * CELL < 0; j++) for (let i = i0; i <= i1; i++) {
          const x = xa + i * CELL, z = z0 + j * CELL;
          amp[j * nx + i] *= 1 - (1 - THREE.MathUtils.smoothstep(Math.max(p.x0 - x, x - p.x1), 3, 20)) * (1 - THREE.MathUtils.smoothstep(-z, 30, 46));
        }
      }
      if (w === w) for (let o = 0; o < n; o++) if (h[o] < w + 1) amp[o] *= 0.25 + 0.75 * THREE.MathUtils.smoothstep(h[o], w - 2, w + 1);
    }
    this.bake(m, flow);
    this.pyramid();
    this.meshes(m);
  }
  /** Werte des groben Rasters (jede zweite Zeile und Spalte hinter DENSE) auf die Lücken dazwischen verteilen */
  private fill(a: Float32Array) {
    const { nx } = this, jn = (DENSE - this.z0) / CELL;
    for (let j = 0; j < jn; j += 2) for (let i = 1; i < nx; i += 2) a[j * nx + i] = (a[j * nx + i - 1] + a[j * nx + i + 1]) / 2;
    for (let j = 1; j < jn; j += 2) for (let i = 0; i < nx; i++) a[j * nx + i] = (a[(j - 1) * nx + i] + a[(j + 1) * nx + i]) / 2;
  }

  /**
   * Neigung und Licht als Texturen. Die Schattenkarte reicht nur um die Spielebene, die Berge dahinter beschatten
   * sich über das vorberechnete Licht (Sonne, Umgebung). Je Pixel gelesen, bleibt es bei jeder Detailstufe gleich.
   */
  private bake(m: number, flow: Float32Array) {
    const { nx, nz, h, amp, rel, sx, sz } = this, xa = this.x0, z0 = this.z0, jn = (DENSE - z0) / CELL, n = nx * nz;
    // Sichtbare Oberfläche auf dem Raster, das Relief auf dessen Maschenweite geglättet
    const d = new Float32Array(h), sun = new Float32Array(n).fill(1), ao = new Float32Array(n).fill(1);
    if (rel) {
      for (let j = 0; j < nz; j += j < jn ? 2 : 1) for (let i = 0, st = j < jn ? 2 : 1; i < nx; i += st) { const o = j * nx + i; if (amp[o] > 0.003) d[o] += amp[o] * rel.at(xa + i * CELL, z0 + j * CELL, h[o], Math.hypot(sx[o], sz[o]), st); }
      this.fill(d);
    }
    if (m !== Mission.City) {
      let top = -Infinity;
      for (let o = 0; o < n; o++) if (d[o] > top) top = d[o];
      const sd = new THREE.Vector3(...MOODS[m].sunDir).normalize(), mxi = nx - 1.001, mxj = nz - 1.001;
      const T = [5, 11, 19, 30, 45, 66, 95, 135, 190, 260], R = [7, 0, -7, 0, 0, 7, 0, -7, 20, 14, -20, 14, 20, -14, -20, -14];
      const tx = T.map((t) => (sd.x * t) / CELL), tz = T.map((t) => (sd.z * t) / CELL), ty = T.map((t) => 0.8 + sd.y * t), ti = T.map((t) => 1 / (t * 0.1 + 1.5));
      const ri = [0, 0, 0, 0, 0, 0, 0, 0].map((_, k) => 0.11 / Math.hypot(R[k * 2], R[k * 2 + 1]));
      for (let j = 0; j < nz; j += j < jn ? 2 : 1) for (let i = 0, st = j < jn ? 2 : 1; i < nx; i += st) {
        const o = j * nx + i, y = d[o];
        let occ = 0, amb = 0;
        // Sonne: wie weit ragt das Gelände in den Strahl? Oberhalb des höchsten Gipfels ist Schluss.
        for (let k = 0; k < 10 && y + ty[k] < top; k++) {
          let fx = i + tx[k], fz = j + tz[k];
          fx = fx < 0 ? 0 : fx > mxi ? mxi : fx; fz = fz < 0 ? 0 : fz > mxj ? mxj : fz;
          const a = fx | 0, b = fz | 0, u = fx - a, v = fz - b, c = b * nx + a;
          const e = ((d[c] * (1 - u) + d[c + 1] * u) * (1 - v) + (d[c + nx] * (1 - u) + d[c + nx + 1] * u) * v - y - ty[k]) * ti[k];
          if (e > occ) occ = e;
        }
        // Umgebungslicht: Was ringsum höher liegt, verdeckt Himmel
        for (let k = 0; k < 8; k++) {
          let a = i + R[k * 2] * st * 0.5, b = j + R[k * 2 + 1] * st * 0.5;
          a = a < 0 ? 0 : a > nx - 1 ? nx - 1 : a; b = b < 0 ? 0 : b > nz - 1 ? nz - 1 : b;
          const e = d[(b | 0) * nx + (a | 0)] - y;
          if (e > 0) amb += (e * ri[k]) / st;
        }
        sun[o] = 1 - Math.min(1, occ); ao[o] = 1 - Math.min(0.55, amb);
      }
      this.fill(sun); this.fill(ao);
    }
    const hg = new Float32Array(n * 2), nr = new Uint8Array(n * 4), bk = new Uint8Array(n * 4), q = 65535 / (2 * SLOPE);
    for (let o = 0; o < n; o++) {
      const ex = Math.round((sx[o] + SLOPE) * q), ez = Math.round((sz[o] + SLOPE) * q), p = o * 4;
      hg[o * 2] = h[o]; hg[o * 2 + 1] = amp[o];
      nr[p] = ex >> 8; nr[p + 1] = ex & 255; nr[p + 2] = ez >> 8; nr[p + 3] = ez & 255;
      bk[p] = sun[o] * 255; bk[p + 1] = ao[o] * 255; bk[p + 2] = amp[o] * 255; bk[p + 3] = flow[o] * 255;
    }
    const tex = (data: Float32Array | Uint8Array, fmt: THREE.PixelFormat, type: THREE.TextureDataType, filter: THREE.MagnificationTextureFilter) => {
      const t = new THREE.DataTexture(data, nx, nz, fmt, type);
      t.minFilter = t.magFilter = filter; t.needsUpdate = true; this.tex.push(t);
      return t;
    };
    this.u.uHgt.value = tex(hg, THREE.RGFormat, THREE.FloatType, THREE.NearestFilter);
    this.u.uNrm.value = tex(nr, THREE.RGBAFormat, THREE.UnsignedByteType, THREE.LinearFilter);
    this.u.uBk.value = tex(bk, THREE.RGBAFormat, THREE.UnsignedByteType, THREE.LinearFilter);
    this.u.uTer.value.set(xa, z0, nx, nz);
  }

  /** Stufe p fasst 2^p Rasterzellen je Richtung zusammen und deckt sich mit den Kacheln der Detailstufe p */
  private pyramid() {
    const { nx, h } = this;
    let w = nx - 1, hh = this.nz - 1, mn = new Float32Array(w * hh), mx = new Float32Array(w * hh);
    for (let j = 0; j < hh; j++) for (let i = 0; i < w; i++) {
      const o = j * nx + i, a = h[o], b = h[o + 1], c = h[o + nx], d = h[o + nx + 1];
      mn[j * w + i] = Math.min(a, b, c, d); mx[j * w + i] = Math.max(a, b, c, d);
    }
    this.pyr = [{ w, h: hh, mn, mx }];
    for (let p = 1; p <= LMAX + 1; p++) {
      const w2 = Math.ceil(w / 2), h2 = Math.ceil(hh / 2), n2 = new Float32Array(w2 * h2).fill(Infinity), x2 = new Float32Array(w2 * h2).fill(-Infinity);
      for (let j = 0; j < hh; j++) for (let i = 0; i < w; i++) {
        const o = (j >> 1) * w2 + (i >> 1);
        n2[o] = Math.min(n2[o], mn[j * w + i]); x2[o] = Math.max(x2[o], mx[j * w + i]);
      }
      w = w2; hh = h2; mn = n2; mx = x2;
      this.pyr.push({ w, h: hh, mn, mx });
    }
  }

  private meshes(m: number) {
    const v = N + 1, pos = new Float32Array(v * v * 3), nor = new Float32Array(v * v * 3), idx: number[] = [];
    for (let i = 0; i < v; i++) for (let j = 0; j < v; j++) { pos.set([i, 0, j], (i * v + j) * 3); nor[(i * v + j) * 3 + 1] = 1; }
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) { const p = i * v + j; idx.push(p, p + 1, p + v, p + 1, p + v + 1, p + v); }
    const pa = new THREE.BufferAttribute(pos, 3), na = new THREE.BufferAttribute(nor, 3), ia = new THREE.BufferAttribute(new Uint16Array(idx), 1);
    // Drei Sätze Kacheln: 0 nah, 1 fern, 2 für die Spiegelung im See. Jeder zeichnet sich nur in seinem Durchgang:
    // der dritte, wenn die Kamera unter dem Wasserspiegel steht (so rendert Water das Spiegelbild), sonst die ersten beiden.
    for (let k = 0; k < (Number.isNaN(this.water) ? 2 : 3); k++) {
      const { material, depth } = k < 2 ? look(m).main : look(m).mirror;
      const g = new THREE.InstancedBufferGeometry();
      g.setAttribute('position', pa); g.setAttribute('normal', na); g.setIndex(ia);
      const t = new THREE.InstancedBufferAttribute(this.tiles[k], 4); t.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('aTile', t); g.instanceCount = 0;
      const o = new THREE.Mesh(g, material);
      o.frustumCulled = false; o.receiveShadow = true; o.customDepthMaterial = depth;
      // Das Ferne zuletzt: Bäume und nahe Hänge verdecken dann schon einen guten Teil davon
      o.renderOrder = k === 0 ? 1 : 4;
      o.onBeforeRender = (_r, _s, cam) => {
        const main = !(cam.matrixWorld.elements[13] < this.water);
        g.instanceCount = main === k < 2 ? this.count[k] : 0;
      };
      o.onBeforeShadow = () => { g.instanceCount = this.count[k]; };
      this.group.add(o); this.sets.push(o);
    }
    // Nur der Streifen um die Spielebene wirft Schatten in die Schattenkarte, das ferne Gebirge trägt sein Licht in der Textur
    this.sets[0].castShadow = m !== Mission.City;
    // Wer die Geometrie freigibt (Level.dispose), gibt damit auch Texturen und Material frei
    this.sets[0].geometry.addEventListener('dispose', () => this.free());
  }
  private free() {
    for (const t of this.tex) t.dispose();
  }
  dispose() { for (const o of this.sets) o.geometry.dispose(); }

  /** Einmal pro Bild: Kacheln nach Tiefe und Bildausschnitt wählen */
  update(cam: THREE.PerspectiveCamera, quality: number) {
    const ty = Math.tan((cam.fov * Math.PI) / 360), c = this.c;
    const px = tier.px;
    // Reichweite je Maschenweite: so weit darf eine Masche entfernt sein, bis sie kleiner als das Ziel erscheint.
    // Die Untergrenze hält die Übergangszone breiter als eine Kachel, sonst passen die Stufen nicht aneinander.
    const k = Math.max(Math.min(px / (2 * ty) / (TAU[quality] ?? TAU[1]), KMAX[quality] ?? KMAX[1]), KMIN);
    // Wechselt die Grafikstufe oder die Fenstergröße, gleitet die Feinheit hinüber statt zu springen
    this.k = this.k ? this.k + (k - this.k) * 0.2 : k;
    c.x = cam.position.x; c.y = cam.position.y; c.z = cam.position.z; c.s = Math.sin(-cam.rotation.x); c.c = Math.cos(cam.rotation.x);
    c.ty = ty; c.tx = ty * cam.aspect; c.near = cam.near;
    this.count.fill(0);
    const S = 2 * N * C0 * (1 << LMAX), w = this.x1 - this.x0, d = this.z1 - this.z0;
    for (let pass = 0; pass < (this.sets.length > 2 ? 2 : 1); pass++) {
      // Das Spiegelbild ist halb so groß und vom Wellengang verzerrt: Dort genügt ein Bruchteil der Dreiecke
      const kk = pass ? Math.max(this.k * 0.4, KMIN) : this.k;
      for (let l = 0; l <= LMAX; l++) this.range[l] = C0 * (1 << l) * kk;
      // Die Spielebene bleibt immer bei höchstens 2 m Maschenweite, sonst weicht das Bild vom Boden der Simulation ab
      this.cap = pass ? 1e9 : 0.74 * this.range[4];
      this.mirror = pass > 0;
      (pass ? this.ur : this.u).uLod.value.set(c.z, this.cap, quality, 0);
      for (let z = Math.floor((d - 1e-3) / S) * S; z >= 0; z -= S) for (let x = 0; x < w; x += S) this.select(LMAX, x, z);
    }
    this.sets.forEach((o, i) => {
      const a = o.geometry.getAttribute('aTile') as THREE.InstancedBufferAttribute;
      a.clearUpdateRanges(); a.addUpdateRange(0, this.count[i] * 4); a.needsUpdate = true;
    });
    this.stats.tiles = this.count[0] + this.count[1]; this.stats.tris = this.stats.tiles * N * N * 2;
  }
  /** Maß für die Entfernung eines Streifens za..zb (Meter ab z0); der Shader rechnet dasselbe je Punkt */
  private mu(za: number, zb: number) {
    const a = this.z0 + za, b = this.z0 + zb;
    return Math.max(0, Math.min(this.c.z - b, this.cap + (a > 4 ? a - 4 : b < -4 ? -4 - b : 0)));
  }
  /** Knoten der Stufe l: 2×2 Kacheln. Was näher liegt, als die Stufe darunter reicht, wird weiter geteilt. */
  private select(l: number, ox: number, oz: number) {
    const s = N * C0 * (1 << l);
    if (!this.visible(l + 1, ox, oz)) return;
    const split = l > 0 && this.mu(oz, oz + 2 * s) < this.range[l - 1];
    // Die vorderen Viertel zuerst: Was vorn liegt, verdeckt beim Zeichnen das dahinter
    for (let q = 0; q < 4; q++) {
      const x = ox + (q & 1) * s, z = oz + (q < 2 ? s : 0);
      if (split && this.mu(z, z + s) < this.range[l - 1]) this.select(l - 1, x, z);
      else if (this.visible(l, x, z)) {
        const i = this.mirror ? 2 : this.z0 + z + s > NEAR ? 0 : 1, n = this.count[i];
        if (n >= MAXI) continue;
        const t = this.tiles[i], o = n * 4;
        t[o] = x; t[o + 1] = z; t[o + 2] = C0 * (1 << l); t[o + 3] = l < LMAX ? 1 / this.range[l] : 0;
        this.count[i] = n + 1;
      }
    }
  }
  /** Liegt die Kachel (Stufe p, Ursprung in Metern ab x0/z0) im Bild, beziehungsweise ihr Spiegelbild im See? */
  private visible(p: number, ox: number, oz: number) {
    const P = this.pyr[p], s = CELL * (1 << p), i = Math.round(ox / s), j = Math.round(oz / s);
    if (i >= P.w || j >= P.h) return false;
    const { c } = this, o = j * P.w + i, dp = this.rel?.depth ?? 0;
    let ya = P.mn[o] - dp - 1 - c.y, yb = P.mx[o] + 1 - c.y;
    const xa = this.x0 + ox - c.x, xb = xa + s, za = this.z0 + oz - c.z, zb = za + s;
    if (this.mirror) {
      // Gespiegelt wird nur, was über dem Wasser liegt
      const w = this.water - c.y, t = Math.max(ya, w);
      if (yb <= w) return false;
      ya = 2 * w - yb; yb = 2 * w - t;
    }
    const dmax = -c.s * ya - c.c * za;
    // Seitlich etwas Reserve: Was knapp neben dem Bild steht, wirft noch Schatten hinein, und das Relief verschiebt Steilwände auch waagrecht
    const side = dmax * c.tx + (zb + c.z > NEAR && !this.mirror ? 14 : 2) + 0.6 * dp;
    if (dmax < c.near || xa > side || xb < -side) return false;
    return (c.c - c.ty * c.s) * yb + (-c.s - c.ty * c.c) * za >= 0 && (c.c + c.ty * c.s) * ya + (-c.s + c.ty * c.c) * za <= 0;
  }
}
