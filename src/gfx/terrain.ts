import * as THREE from 'three';
import { H, Mission, type Pad, type Sim } from '../sim';
import { erosion, fbm2, noise2 } from './noise';
import { MOODS } from './sky';

export const ZF = 4;     // vordere Kante der Spielebene
export const SEAM = -62; // hier wechselt das Geländeraster von fein auf grob
interface Field { xa: number; dx: number; nx: number; zs: number[]; h: Float32Array }

/**
 * Gelände einer Mission. In der Spielebene (z von -4 bis 4) folgt es exakt dem Boden der Simulation,
 * dahinter und davor ist es frei gestaltet. Tunnel haben keins.
 */
export class Terrain {
  readonly group = new THREE.Group();
  /** Ausdehnung in der Welt */
  x0 = 0; x1 = 0; z0 = -660; readonly z1 = 44;
  /** Höhenraster: vorn fein (alle 2 m), ab SEAM nach hinten gröber und gleichmäßig, damit ferne Grate nicht streifig werden */
  private hf: Field[] = [];

  constructor(private sim: Sim, readonly mission: number, private pads: Pad[], private material: THREE.Material) {
    this.build(mission);
  }
  /** Einmal pro Bild, für Detailstufen */
  update(_cam: THREE.PerspectiveCamera, _quality: number) {}
  dispose() { this.group.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); }); }

  /** Höhe des Geländes; hinter Landeplätzen eben, damit keine Böschung die Markierung verdeckt */
  height(m: number, x: number, z: number) {
    let y = this.raw(m, x, z);
    if (z < -4) for (const p of this.pads) {
      const k = THREE.MathUtils.smoothstep(Math.max(p.x0 - x, x - p.x1), 1, 10), q = THREE.MathUtils.smoothstep(-z, 15, 28);
      y += (p.y - y) * (1 - k) * (1 - q);
    }
    return y;
  }
  private raw(m: number, x: number, z: number) {
    const g = this.sim.ground(x);
    if (z >= ZF) return g - Math.pow(z - ZF, 1.12) * 0.62 + (noise2(x * 0.14, z * 0.2, 3) - 0.5) * Math.min(3, (z - ZF) * 0.3);
    if (z > -4) return g;
    const d = -z - 4, k = THREE.MathUtils.smoothstep(d, 0, 90);
    let s = 0;
    for (const o of [-60, -30, 0, 30, 60]) s += this.sim.ground(x + o * k);
    s /= 5;
    // Hinter der Spielebene fällt das Gelände ab: So hebt sich die Kante, an der man
    // hängen bleiben kann, klar vom dunstigen Hintergrund ab. An Landeplätzen bleibt es eben.
    let flat = 0;
    for (const p of this.pads) flat = Math.max(flat, 1 - THREE.MathUtils.smoothstep(Math.max(p.x0 - x, x - p.x1), 14, 50));
    const drop = (THREE.MathUtils.smoothstep(d, 1, 62) * [20, 0, 85, 0, 55][m]) * (1 - flat * (1 - THREE.MathUtils.smoothstep(d, 34, 70)));
    const local = (fbm2(x * 0.045, z * 0.045, 11, 4) - 0.5) * Math.min(18, d * 0.32);
    if (m === Mission.School) {
      const lake = THREE.MathUtils.smoothstep(16 - s, 0, 14) * (1 - THREE.MathUtils.smoothstep(d, 190, 330));
      // Berge hinter dem See: erodierte Flanken mit scharfen Graten
      const far = THREE.MathUtils.smoothstep(d, 100, 430), e = erosion(x * 0.0029 + 7, z * 0.0029, 31, 6);
      const mount = Math.pow(e * 2.05, 1.5) * 250 + (erosion(x * 0.011, z * 0.011 + 3, 47, 4) - 0.25) * 40;
      return s + local * (1 - lake) + far * (mount - 22) - drop * (1 - lake) * (1 - THREE.MathUtils.smoothstep(14 - s, 0, 6));
    }
    if (m === Mission.Everest) {
      // Hochgebirge: schroffe Grate, dazwischen erodierte Flanken
      const far = THREE.MathUtils.smoothstep(d, 40, 460), e = erosion(x * 0.0034 + 3, z * 0.0034, 53, 6);
      const ridge = 1 - Math.abs(fbm2(x * 0.0036 + 3, z * 0.0036, 51, 4) * 2 - 1);
      return s * (1 - far * 0.45) + local * 1.2 + far * (Math.pow(ridge, 2.2) * 190 * (0.55 + 1.3 * e) + e * 150 - 70) - drop;
    }
    if (m === Mission.Commando) {
      const far = THREE.MathUtils.smoothstep(d, 60, 420);
      const mesa = fbm2(x * 0.006, z * 0.006, 71, 5);
      return s + local * 0.7 + far * (mesa * 80 - 20 + THREE.MathUtils.smoothstep(mesa, 0.5, 0.56) * 30 + erosion(x * 0.007, z * 0.007, 95, 5) * 85) - drop;
    }
    return g;
  }
  /** Geländehöhe aus dem Raster (schnell, für Bewuchs, Schatten und Ufer) */
  at(x: number, z: number) {
    const { xa, dx, nx, zs, h } = this.hf[z < SEAM ? 1 : 0], nz = zs.length;
    const fx = Math.min(nx - 1.001, Math.max(0, (x - xa) / dx)), i = Math.floor(fx), u = fx - i;
    let a = 0, b = nz - 1;
    while (b - a > 1) { const c = (a + b) >> 1; if (zs[c] > z) b = c; else a = c; }
    const v = Math.min(1, Math.max(0, (z - zs[a]) / (zs[b] - zs[a]))), o = i * nz + a;
    return (h[o] * (1 - u) + h[o + nz] * u) * (1 - v) + (h[o + 1] * (1 - u) + h[o + nz + 1] * u) * v;
  }
  private build(m: number) {
    const { x0, x1 } = { x0: this.sim.cur[H.x0], x1: this.sim.cur[H.x1] };
    const xa = x0 - 336, span = Math.ceil((x1 + 336 - xa) / 224) * 224;
    this.x0 = xa; this.x1 = xa + span;
    const far: number[] = [];
    for (let z = -660, st = 12; z < SEAM - 2.5; z += st, st = Math.max(4.5, st * 0.972)) far.push(z);
    far.push(SEAM);
    const field = (dx: number, zs: number[]): Field => ({ xa, dx, nx: span / dx + 1, zs, h: new Float32Array((span / dx + 1) * zs.length) });
    const fields = [field(2, [SEAM, -55, -48, -42, -36, -31, -26, -22, -18, -15, -12, -9, -6.5, -4, 0, ZF, 6, 9, 14, 21, 31, 44]), field(4, far)];
    this.hf = fields; this.z0 = far[0];
    for (const f of [fields[1], fields[0]]) for (let i = 0; i < f.nx; i++) for (let j = 0; j < f.zs.length; j++) {
      // An der Naht übernimmt das feine Raster die Höhen des groben, sonst klafft dort ein Spalt
      f.h[i * f.zs.length + j] = f.dx === 2 && j === 0 ? this.at(xa + i * 2, SEAM - 1e-3) : this.height(m, xa + i * f.dx, f.zs[j]);
    }
    // Normalen über beide Raster hinweg und vorberechnetes Licht: Die Schattenkarte reicht nur um die
    // Spielebene, die Berge dahinter beschatten sich über aBake (x Sonne, y Umgebungslicht).
    const sd = new THREE.Vector3(...MOODS[m].sunDir).normalize();
    const T = [5, 11, 19, 30, 45, 66, 95, 135, 190, 260], R = [[7, 0], [-7, 0], [0, 7], [0, -7], [20, 14], [-20, 14], [20, -14], [-20, -14]];
    for (const f of fields) {
      const nz = f.zs.length, per = 224 / f.dx, nor = new Float32Array(f.nx * nz * 3), bake = new Float32Array(f.nx * nz * 2);
      for (let i = 0; i < f.nx; i++) for (let j = 0; j < nz; j++) {
        const o = i * nz + j, x = xa + i * f.dx, z = f.zs[j], y = f.h[o], ez = Math.max(2, Math.min(f.dx, j > 0 ? z - f.zs[j - 1] : 8));
        const dx = (this.at(x + f.dx, z) - this.at(x - f.dx, z)) / (2 * f.dx), dz = (this.at(x, z + ez) - this.at(x, z - ez)) / (2 * ez), l = Math.hypot(dx, 1, dz);
        nor[o * 3] = -dx / l; nor[o * 3 + 1] = 1 / l; nor[o * 3 + 2] = -dz / l;
        let occ = 0, amb = 0;
        if (m !== Mission.City) {
          for (const t of T) occ = Math.max(occ, (this.at(x + sd.x * t, z + sd.z * t) - (y + 0.8 + sd.y * t)) / (t * 0.1 + 1.5));
          for (const [rx, rz] of R) amb += Math.max(0, (this.at(x + rx * f.dx * 0.5, z + rz * f.dx * 0.5) - y) / (Math.hypot(rx, rz) * f.dx * 0.5));
        }
        bake[o * 2] = 1 - Math.min(1, Math.max(0, occ)); bake[o * 2 + 1] = 1 - Math.min(0.55, amb * 0.11);
      }
      for (let c = 0; c < span / 224; c++) {
        const a = c * per * nz, n = (per + 1) * nz, pos = new Float32Array(n * 3), idx: number[] = [];
        for (let i = 0; i <= per; i++) for (let j = 0; j < nz; j++) pos.set([xa + (c * per + i) * f.dx, f.h[a + i * nz + j], f.zs[j]], (i * nz + j) * 3);
        for (let i = 0; i < per; i++) for (let j = 0; j < nz - 1; j++) { const p = i * nz + j; idx.push(p, p + 1, p + nz, p + 1, p + nz + 1, p + nz); }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        g.setAttribute('normal', new THREE.BufferAttribute(nor.slice(a * 3, (a + n) * 3), 3));
        g.setAttribute('aBake', new THREE.BufferAttribute(bake.slice(a * 2, (a + n) * 2), 2));
        g.setIndex(idx);
        const o = new THREE.Mesh(g, this.material); o.castShadow = m !== Mission.City && f.dx === 2; o.receiveShadow = true; this.group.add(o);
      }
    }
  }
}
