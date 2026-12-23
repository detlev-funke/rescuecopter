import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { H, K, Mission, PAD_BASE, PAD_FUEL, PAD_LZ, type Pad, type Sim, type Solid } from '../sim';
import { concreteMaterial, facadeMaterial, foliageMaterial, groundMaterial, plain, rockMaterial, waterMaterial, type Ground } from './materials';
import { MOODS } from './sky';
import { fbm2, noise2 } from './noise';
import { glow } from './helicopter';

const ZF = 4;     // vordere Kante der Spielebene
const SEAM = -62; // hier wechselt das Geländeraster von fein auf grob
interface Field { xa: number; dx: number; nx: number; zs: number[]; h: Float32Array }
const KIND: Ground[] = ['alpine', 'street', 'snow', 'tunnel', 'desert'];

const range = (a: number, b: number, s: number) => Array.from({ length: Math.ceil((b - a) / s) + 1 }, (_, i) => a + i * s);

/** Quader mit uv in Metern und Fassaden-Seed */
function block(x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, seed: number, white = 0) {
  const w = x1 - x0, h = y1 - y0, d = z1 - z0;
  const g = new THREE.BoxGeometry(w, h, d).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  const uv = g.attributes.uv, n = g.attributes.normal, sd = new Float32Array(uv.count * 2);
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * (Math.abs(n.getX(i)) > 0.5 ? d : w), uv.getY(i) * (Math.abs(n.getY(i)) > 0.5 ? d : h));
    sd[i * 2] = seed; sd[i * 2 + 1] = white;
  }
  g.setAttribute('aSeed', new THREE.BufferAttribute(sd, 2));
  return g;
}
const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const cyl = (r: number, h: number, x: number, y: number, z: number, r2 = r, s = 12) => new THREE.CylinderGeometry(r2, r, h, s).translate(x, y, z);

/** Gittermast aus Streben zwischen zwei Punkten */
function lattice(x0: number, y0: number, x1: number, y1: number, w: number, d: number, step: number) {
  const g: THREE.BufferGeometry[] = [], L = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.round(L / step)), s = L / n;
  const t = Math.min(0.13, w * 0.14 + 0.02), k = Math.atan2(s, w), dl = Math.hypot(s, w);
  for (const a of [-w / 2, w / 2]) for (const b of [-d / 2, d / 2]) g.push(box(t, L, t, a, L / 2, b));
  for (let i = 0; i < n; i++) for (const b of [-d / 2, d / 2]) {
    g.push(new THREE.BoxGeometry(dl, t * 0.6, t * 0.6).rotateZ(i % 2 ? k : -k).translate(0, (i + 0.5) * s, b), box(w, t * 0.6, t * 0.6, 0, i * s, b));
  }
  const m = mergeGeometries(g)!;
  m.rotateZ(Math.atan2(y1 - y0, x1 - x0) - Math.PI / 2).translate(x0, y0, 0);
  return m;
}

/** Quader mit Felsoberfläche; bleibt knapp innerhalb der Kollisionsform */
function rough(s: Solid, z0: number, z1: number, taper = 0) {
  const w = s.x1 - s.x0, h = s.y1 - s.y0, d = z1 - z0;
  const g = new THREE.BoxGeometry(w, h, d, Math.max(3, Math.round(w / 0.8)), Math.min(60, Math.max(4, Math.round(h / 0.9))), Math.max(3, Math.round(d / 1.2)));
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const wy = y + s.y0, k = (y + h / 2) / h;
    const r = fbm2((x + z) * 0.35 + s.seed * 90, wy * 0.32, 5, 3) - 0.5;
    const e = 1 - 0.1 * Math.abs((2 * x) / w) ** 3 - taper * k;
    x = x * Math.min(1.02, e + r * 0.12); z = z * (e + r * 0.3 - 0.12 * Math.abs((2 * x) / w) ** 2);
    if (Math.abs(y) > h / 2 - 0.05) y += Math.sign(y) * (r * 0.5 - 0.12) - Math.sign(y) * 0.5 * (Math.abs((2 * x) / w) ** 4) * 0.6;
    p.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  return g.translate((s.x0 + s.x1) / 2, (s.y0 + s.y1) / 2, (z0 + z1) / 2);
}

function padTexture(kind: number, dark: boolean) {
  const c = document.createElement('canvas'); c.width = c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = kind & PAD_LZ ? 'rgba(0,0,0,0)' : dark ? '#25282c' : '#2f3a40'; g.fillRect(0, 0, 512, 512);
  g.lineWidth = 22; g.textAlign = 'center'; g.textBaseline = 'middle';
  if (kind & PAD_BASE) {
    g.strokeStyle = '#f7f5ee'; g.beginPath(); g.arc(256, 256, 214, 0, 7); g.stroke();
    g.fillStyle = '#e0301e'; g.beginPath(); g.arc(256, 256, 190, 0, 7); g.fill();
    g.fillStyle = '#fff'; g.font = '700 300px "Barlow Condensed", sans-serif'; g.fillText('H', 256, 272);
  } else if (kind & PAD_FUEL) {
    g.strokeStyle = '#ffc61a'; g.setLineDash([60, 30]); g.beginPath(); g.arc(256, 256, 214, 0, 7); g.stroke();
    g.fillStyle = '#ffc61a'; g.font = '700 150px "Barlow Condensed", sans-serif'; g.fillText('FUEL', 256, 266);
  } else {
    g.strokeStyle = '#ff4a2a'; g.lineWidth = 34; g.beginPath(); g.moveTo(90, 90); g.lineTo(422, 422); g.moveTo(422, 90); g.lineTo(90, 422); g.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

export class Level {
  readonly group = new THREE.Group();
  private items = new Map<string, { o: THREE.Object3D; s: Solid }>();
  private chunks = new Map<number, THREE.Mesh>();
  private blink: THREE.Sprite[] = [];
  private socks: THREE.Object3D[] = [];
  private mGround: THREE.Material;
  private mFacade = facadeMaterial();
  private mRock: THREE.Material;
  private mIce = rockMaterial('ice');
  private mConcrete = concreteMaterial(0x8b8a84);
  private mBunker = concreteMaterial(0x6b6558);
  private mCrane = plain(0xe7a81a, 0.55, 0.2);
  private mSteel = plain(0x5b6167, 0.5, 0.6);
  private mRed = plain(0xc9341f, 0.6);
  private mUnit = concreteMaterial(0xb4b8ba, 0.6);
  private mHazard: THREE.Material;
  readonly mission: number;
  private pads: Pad[];
  /** Wasserfläche, falls die Mission eine hat */
  water: THREE.Mesh | null = null;
  /** Höhenraster des Geländes: vorn fein (alle 2 m), ab SEAM nach hinten grob und gleichmäßig, damit ferne Grate nicht streifig werden */
  private hf: Field[] = [];

  constructor(private sim: Sim) {
    const m = (this.mission = sim.cur[H.mission]);
    this.pads = sim.pads();
    this.mGround = groundMaterial(KIND[m]);
    this.mRock = rockMaterial(m === Mission.Tunnel ? 'tunnel' : 'rock');
    this.mHazard = this.hazard();
    if (m !== Mission.Tunnel) this.terrain(m);
    for (const p of sim.pads()) this.pad(p, m);
    if (m === Mission.City) this.cityBack();
    if (m === Mission.School) this.forest();
    if (m !== Mission.Tunnel && m !== Mission.City) this.boulders(m);
    if (m === Mission.Everest) this.camps();
    if (m === Mission.Tunnel) this.tunnelPad();
    this.sync();
  }

  private hazard() {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d')!;
    g.fillStyle = '#e2a514'; g.fillRect(0, 0, 128, 128); g.fillStyle = '#17181a';
    for (let i = -1; i < 3; i++) { g.beginPath(); g.moveTo(i * 64, 128); g.lineTo(i * 64 + 32, 128); g.lineTo(i * 64 + 96, 0); g.lineTo(i * 64 + 64, 0); g.fill(); }
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
    return new THREE.MeshStandardMaterial({ map: t, roughness: 0.55, metalness: 0.3, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.12 });
  }
  private mesh(g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D = this.group, cast = true) {
    const o = new THREE.Mesh(g, m); o.castShadow = cast; o.receiveShadow = true; parent.add(o); return o;
  }
  private lamp(x: number, y: number, z: number, parent: THREE.Object3D = this.group, size = 2.4, color = 0xff2a18) {
    const s = glow(color, size); s.position.set(x, y, z); parent.add(s); this.blink.push(s); return s;
  }

  /** Höhe des Geländes; hinter Landeplätzen eben, damit keine Böschung die Markierung verdeckt */
  private height(m: number, x: number, z: number) {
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
      const far = THREE.MathUtils.smoothstep(d, 110, 520);
      const ridge = 1 - Math.abs(fbm2(x * 0.0042 + 7, z * 0.0042, 31, 5) * 2 - 1);
      const crag = (fbm2(x * 0.019, z * 0.019, 91, 3) - 0.5) * (22 + 60 * ridge) * far;
      return s + local * (1 - lake) + far * (ridge * ridge * 250 - 26) + crag - drop * (1 - lake) * (1 - THREE.MathUtils.smoothstep(14 - s, 0, 6));
    }
    if (m === Mission.Everest) {
      const far = THREE.MathUtils.smoothstep(d, 40, 460);
      const ridge = 1 - Math.abs(fbm2(x * 0.0036 + 3, z * 0.0036, 51, 4) * 2 - 1);
      const crag = (1 - Math.abs(fbm2(x * 0.017, z * 0.017, 93, 3) * 2 - 1) - 0.55) * (18 + 75 * ridge) * far;
      return s * (1 - far * 0.45) + local * 1.2 + far * (Math.pow(ridge, 2.4) * 250 - 60) + crag - drop;
    }
    if (m === Mission.Commando) {
      const far = THREE.MathUtils.smoothstep(d, 60, 420);
      const mesa = fbm2(x * 0.006, z * 0.006, 71, 5);
      return s + local * 0.7 + far * (mesa * 95 - 18 + THREE.MathUtils.smoothstep(mesa, 0.5, 0.58) * 26 + (fbm2(x * 0.03, z * 0.03, 95, 3) - 0.5) * 12) - drop;
    }
    return g;
  }
  /** Geländehöhe aus dem Raster (schnell, für Bewuchs, Schatten und Ufer) */
  private at(x: number, z: number) {
    const { xa, dx, nx, zs, h } = this.hf[z < SEAM ? 1 : 0], nz = zs.length;
    const fx = Math.min(nx - 1.001, Math.max(0, (x - xa) / dx)), i = Math.floor(fx), u = fx - i;
    let a = 0, b = nz - 1;
    while (b - a > 1) { const c = (a + b) >> 1; if (zs[c] > z) b = c; else a = c; }
    const v = Math.min(1, Math.max(0, (z - zs[a]) / (zs[b] - zs[a]))), o = i * nz + a;
    return (h[o] * (1 - u) + h[o + nz] * u) * (1 - v) + (h[o + 1] * (1 - u) + h[o + nz + 1] * u) * v;
  }
  private terrain(m: number) {
    const { x0, x1 } = { x0: this.sim.cur[H.x0], x1: this.sim.cur[H.x1] };
    const xa = x0 - 336, span = Math.ceil((x1 + 336 - xa) / 224) * 224;
    const far: number[] = [];
    for (let z = -660, st = 17; z < SEAM - 3; z += st, st = Math.max(6, st * 0.955)) far.push(z);
    far.push(SEAM);
    const field = (dx: number, zs: number[]): Field => ({ xa, dx, nx: span / dx + 1, zs, h: new Float32Array((span / dx + 1) * zs.length) });
    const fields = [field(2, [SEAM, -55, -48, -42, -36, -31, -26, -22, -18, -15, -12, -9, -6.5, -4, 0, ZF, 6, 9, 14, 21, 31, 44]), field(8, far)];
    this.hf = fields;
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
        this.mesh(g, this.mGround, this.group, m !== Mission.City && f.dx === 2);
      }
    }
    const w = this.sim.cur[H.water];
    if (w > -900) {
      // Wassertiefe als Textur: daraus entstehen flaches, klares Ufer, Schaumsaum und dunkle Tiefe
      const tw = 512, th = 256, z0 = far[0], z1 = 44, xb = xa + span, d = new Uint8Array(tw * th);
      for (let v = 0; v < th; v++) for (let u = 0; u < tw; u++) d[v * tw + u] = Math.min(255, Math.max(0, ((w - this.at(xa + ((u + 0.5) / tw) * (xb - xa), z0 + ((v + 0.5) / th) * (z1 - z0))) / 6) * 255));
      const t = new THREE.DataTexture(d, tw, th, THREE.RedFormat);
      t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
      this.water = this.mesh(new THREE.PlaneGeometry(xb - xa, z1 - z0).rotateX(-Math.PI / 2), waterMaterial(t, new THREE.Vector4(xa, z0, xb - xa, z1 - z0)), this.group, false);
      this.water.position.set((xa + xb) / 2, w, (z0 + z1) / 2);
    }
  }

  private pad(p: Pad, m: number) {
    const cx = (p.x0 + p.x1) / 2, r = Math.min((p.x1 - p.x0) / 2, 9), dark = m === Mission.Commando;
    const t = padTexture(p.kind, dark);
    const d = this.mesh(new THREE.CircleGeometry(r, 48).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.85, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: dark ? 0.35 : 0.1 }), this.group, false);
    d.position.set(cx, p.y + 0.02, -1.5);
    const col = p.kind & PAD_BASE ? 0x59ff8a : p.kind & PAD_LZ ? 0xff5533 : 0xffc84a;
    for (let i = 0; i < 9; i++) {
      const a = Math.PI + (i / 8) * Math.PI;
      const s = glow(col, 1.5); s.position.set(cx + Math.cos(a) * r, p.y + 0.35, -1.5 + Math.sin(a) * r * 0.95); this.group.add(s);
    }
    if (p.kind & PAD_FUEL) {
      const x = p.x1 - 1.2, z = -10.5;
      this.mesh(mergeGeometries([new THREE.CylinderGeometry(1.3, 1.3, 5.4, 24).rotateZ(Math.PI / 2).translate(x - 2, p.y + 2, z), box(0.3, 1.2, 2, x - 4, p.y + 0.6, z), box(0.3, 1.2, 2, x, p.y + 0.6, z)])!, plain(0xe9e7de, 0.4, 0.2));
      this.mesh(new THREE.CylinderGeometry(1.32, 1.32, 0.9, 24).rotateZ(Math.PI / 2).translate(x - 2, p.y + 2, z), plain(0xf0b414, 0.5));
    }
    if (!(p.kind & PAD_LZ)) {
      const x = p.x0 + 0.6, z = -9, pole = this.mesh(cyl(0.07, 6, x, p.y + 3, z), plain(0xe8e8e8, 0.5, 0.3));
      const sock = new THREE.Group(); sock.position.set(x, p.y + 5.8, z);
      for (let i = 0; i < 5; i++) this.mesh(new THREE.CylinderGeometry(0.44 - i * 0.055, 0.5 - i * 0.055, 0.62, 12, 1, true).rotateZ(-Math.PI / 2).translate(0.35 + i * 0.6, 0, 0), i % 2 ? plain(0xf6f4ee, 0.8, 0, { side: THREE.DoubleSide }) : plain(0xff5a1f, 0.8, 0, { side: THREE.DoubleSide }), sock);
      this.group.add(sock); this.socks.push(sock); void pole;
    }
    if (p.kind & PAD_BASE && m !== Mission.City) this.hangar(p, m);
  }
  private hangar(p: Pad, m: number) {
    const cx = (p.x0 + p.x1) / 2, z = -24, y = p.y;
    const wall = m === Mission.Commando ? 0x4b5142 : m === Mission.Everest ? 0xd9862c : 0xdad7cc;
    const g = new THREE.CylinderGeometry(9, 9, 15, 32, 1, false, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).scale(1, 0.92, 1).translate(cx + 5, y - 0.4, z);
    this.mesh(g, plain(wall, 0.6, 0.15, { side: THREE.DoubleSide }));
    this.mesh(box(10, 5.6, 0.2, cx + 5, y + 2.7, z + 7.6), plain(0x23282c, 0.7));
    this.mesh(box(9.4, 0.25, 0.1, cx + 5, y + 5.7, z + 7.75), plain(0xffe2a0, 0.5, 0, { emissive: 0xffd080, emissiveIntensity: 1.6 }), this.group, false);
    if (m === Mission.School) {
      this.mesh(box(9, 6, 9, cx - 13, y + 3, z), this.mUnit);
      this.mesh(box(9.6, 2.4, 9.6, cx - 13, y + 7.2, z), plain(0x1d2b33, 0.08, 0.6));
      this.mesh(box(10.4, 0.5, 10.4, cx - 13, y + 8.6, z), this.mRed);
    }
  }

  private cityBack() {
    const g: THREE.BufferGeometry[] = [], x0 = this.sim.cur[H.x0] - 260, x1 = this.sim.cur[H.x1] + 260;
    let s = 1;
    const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (const [z, hMin, hMax, w] of [[-78, 24, 78, 30], [-125, 40, 118, 34], [-190, 50, 165, 40], [-265, 60, 205, 50], [-400, 60, 230, 62]]) {
      for (let x = x0; x < x1; ) {
        const ww = w * (0.6 + rnd() * 0.7), h = hMin + (hMax - hMin) * rnd() ** 1.7, d = 26 + rnd() * 14, sd = rnd();
        g.push(block(x, -2, x + ww, h, z - d, z, sd));
        if (h > 70 && rnd() > 0.4) g.push(block(x + ww * 0.2, h, x + ww * 0.8, h * 1.16, z - d * 0.8, z - d * 0.2, sd));
        x += ww + 5 + rnd() * 16;
      }
    }
    this.mesh(mergeGeometries(g)!, this.mFacade, this.group, false);
    // Autos und Laternen auf der Straße
    const cars: THREE.BufferGeometry[] = [];
    for (let x = -100; x < x1; x += 9 + rnd() * 26) {
      const lane = rnd() > 0.5, z = lane ? -9.6 : -16.6;
      cars.push(box(4.3, 0.8, 1.8, x, 0.75, z), box(2.3, 0.65, 1.6, x - 0.2, 1.45, z));
      const a = glow(lane ? 0xfff0cc : 0xff2a18, 1.7); a.position.set(x + 2.2, 0.8, z + 0.6); this.group.add(a);
    }
    this.mesh(mergeGeometries(cars)!, plain(0x31383f, 0.25, 0.6));
    const poles: THREE.BufferGeometry[] = [];
    for (let x = -60; x < x1 - 200; x += 34) {
      poles.push(cyl(0.08, 7, x, 3.5, -4.6), box(1.6, 0.1, 0.16, x + 0.7, 7, -4.6));
      const a = glow(0xffc070, 4.4); a.position.set(x + 1.4, 6.8, -4.6); this.group.add(a);
    }
    this.mesh(mergeGeometries(poles)!, this.mSteel);
  }

  /** Wald: Nadelbäume bis zur Baumgrenze, am Ufer Laubbäume. Nah mit Schatten, fern vereinfacht. */
  private forest() {
    const tint = (g: THREE.BufferGeometry, f: (x: number, y: number, z: number) => [number, number, number]) => {
      const p = g.attributes.position, c = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) c.set(f(p.getX(i), p.getY(i), p.getZ(i)), i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g;
    };
    const trunk = (r: number, h: number) => tint(new THREE.CylinderGeometry(r * 0.6, r, h, 6, 1, true).translate(0, h / 2 - 0.3, 0), () => [0.55, 0.36, 0.3]);
    const conifer = (tiers: number, seg: number) => {
      const parts = [trunk(0.26, 2.4)];
      for (let k = 0; k < tiers; k++) {
        const t = k / (tiers - 1), r = 1.95 * (1 - t * 0.8), hh = 2.5 - t * 0.9, y = 1.3 + t * 4.9;
        const g = new THREE.ConeGeometry(r, hh, seg, 2, true).translate(0, y + hh / 2, 0), p = g.attributes.position;
        for (let i = 0; i < p.count; i++) {
          const x = p.getX(i), z = p.getZ(i), rad = Math.hypot(x, z) / r, a = Math.atan2(z, x);
          const j = 1 + (noise2(a * 2.2 + k * 7, k * 3.1, 9) - 0.5) * 0.55 * rad;
          p.setXYZ(i, x * j, p.getY(i) - rad * rad * 0.38, z * j);
        }
        g.computeVertexNormals();
        parts.push(tint(g, (x, _y, z) => { const q = 0.5 + 0.5 * Math.min(1, Math.hypot(x, z) / r); return [q, q, q]; }));
      }
      return mergeGeometries(parts)!;
    };
    const broad = () => {
      const parts = [trunk(0.3, 3.2)];
      for (const [x, y, z, r] of [[0, 4.6, 0, 2.1], [1.2, 3.8, 0.4, 1.5], [-1.1, 3.9, -0.5, 1.6], [0.2, 5.6, -0.6, 1.4], [-0.3, 3.6, 1.1, 1.4]]) {
        const g = new THREE.SphereGeometry(r, 7, 5), p = g.attributes.position;
        for (let i = 0; i < p.count; i++) { const j = 0.82 + noise2(p.getX(i) * 1.7 + x * 5, p.getY(i) * 1.7 + p.getZ(i), 13) * 0.4; p.setXYZ(i, p.getX(i) * j, p.getY(i) * j * 0.85, p.getZ(i) * j); }
        g.computeVertexNormals(); g.translate(x, y, z);
        parts.push(tint(g, (_x, yy) => { const q = 0.55 + 0.45 * Math.min(1, Math.max(0, (yy - y + r) / (2 * r))); return [q, q, q]; }));
      }
      return mergeGeometries(parts)!;
    };
    const mat = foliageMaterial(), w = this.sim.cur[H.water], x1 = this.sim.cur[H.x1], o = new THREE.Object3D(), c = new THREE.Color();
    const kinds = [
      { g: conifer(6, 9), n: 1100, near: true, leaf: false }, { g: conifer(3, 6), n: 2600, near: false, leaf: false },
      { g: broad(), n: 260, near: true, leaf: true }, { g: broad(), n: 320, near: false, leaf: true },
    ];
    for (const kd of kinds) {
      const im = new THREE.InstancedMesh(kd.g, mat, kd.n);
      let k = 0;
      for (let i = 0; i < kd.n * 8 && k < kd.n; i++) {
        const x = -230 + Math.random() * (x1 + 460), front = kd.near && Math.random() < 0.16;
        const z = front ? 13 + Math.random() * 14 : kd.near ? -13 - Math.pow(Math.random(), 1.3) * 80 : -93 - Math.pow(Math.random(), 1.35) * 400;
        if (this.pads.some((p) => x > p.x0 - 14 && x < p.x1 + 14) && z > -44) continue;
        const y = this.at(x, z), sl = Math.abs(this.at(x + 1.5, z) - this.at(x - 1.5, z)) / 3 + Math.abs(this.at(x, z + 2) - this.at(x, z - 2)) / 4;
        const line = 1 - THREE.MathUtils.smoothstep(y, 78, 122);
        if (y < w + (kd.leaf ? 1.2 : 2.2) || sl > 0.95 || Math.random() > line) continue;
        if (kd.leaf ? y > w + 16 || noise2(x * 0.02, z * 0.02, 8) < 0.45 : noise2(x * 0.03, z * 0.03, 5) < 0.4) continue;
        const sc = ((front ? 0.5 : 0.75) + Math.random() * 0.8) * (0.55 + 0.45 * line);
        o.position.set(x, y - 0.3, z); o.rotation.y = Math.random() * 6; o.scale.set(sc, sc * (0.9 + Math.random() * 0.45), sc); o.updateMatrix();
        im.setMatrixAt(k, o.matrix);
        im.setColorAt(k++, kd.leaf ? c.setHSL(0.22 + Math.random() * 0.08, 0.36 + Math.random() * 0.14, 0.13 + Math.random() * 0.07) : c.setHSL(0.27 + Math.random() * 0.09, 0.32 + Math.random() * 0.16, 0.12 + Math.random() * 0.08));
      }
      im.count = k; im.castShadow = kd.near; im.receiveShadow = true; im.frustumCulled = false;
      this.group.add(im);
    }
  }
  /** Lose Felsbrocken abseits der Spielebene, damit Hänge und Ufer nicht glatt wirken */
  private boulders(m: number) {
    const g = new THREE.SphereGeometry(1, 8, 6), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const j = 0.72 + fbm2(p.getX(i) * 1.9 + 3, p.getY(i) * 1.9 + p.getZ(i) * 1.3, 17, 3) * 0.6; p.setXYZ(i, p.getX(i) * j, p.getY(i) * j * 0.72, p.getZ(i) * j); }
    g.computeVertexNormals();
    const n = 420, im = new THREE.InstancedMesh(g, this.mRock, n), o = new THREE.Object3D(), w = this.sim.cur[H.water], x1 = this.sim.cur[H.x1];
    let k = 0;
    for (let i = 0; i < n * 6 && k < n; i++) {
      const x = -230 + Math.random() * (x1 + 460), z = Math.random() < 0.2 ? 9 + Math.random() * 22 : -9 - Math.pow(Math.random(), 1.6) * 170;
      if (this.pads.some((q) => x > q.x0 - 12 && x < q.x1 + 12) && z > -30) continue;
      const y = this.at(x, z);
      if (y < w + 0.2 || noise2(x * 0.05, z * 0.05, 23) < 0.5) continue;
      const sc = 0.35 + Math.pow(Math.random(), 2.2) * (m === Mission.Everest ? 3.4 : 2.4);
      o.position.set(x, y - sc * 0.25, z); o.rotation.set(Math.random() * 0.6, Math.random() * 6, Math.random() * 0.6); o.scale.set(sc * (0.8 + Math.random() * 0.6), sc, sc * (0.8 + Math.random() * 0.6)); o.updateMatrix();
      im.setMatrixAt(k++, o.matrix);
    }
    im.count = k; im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false;
    this.group.add(im);
  }

  private camps() {
    // Zelte und Gebetsfahnen am Basislager und am Zwischenlager
    const tent = new THREE.ConeGeometry(2, 1.9, 4, 1).rotateY(Math.PI / 4).scale(1.25, 1, 0.9).translate(0, 0.9, 0);
    const cols = [0xf08a1c, 0xe8c51f, 0xd8412a, 0x2a8fc9];
    for (const p of this.sim.pads()) for (let i = 0; i < 7; i++) {
      const x = p.x0 - 12 + i * 7.3, z = -13 - ((i * 37) % 11), o = this.mesh(tent, plain(cols[i % 4], 0.8));
      o.position.set(x, this.height(Mission.Everest, x, z), z); o.rotation.y = i;
    }
    const p = this.sim.pads()[0], pts: THREE.BufferGeometry[][] = cols.map(() => []);
    for (let i = 0; i < 46; i++) {
      const t = i / 45, x = p.x0 - 16 + t * 54, y = p.y + 9 - Math.sin(t * Math.PI) * 4;
      pts[i % 4].push(new THREE.PlaneGeometry(0.75, 0.6).translate(x, y, -10));
    }
    pts.forEach((g, i) => this.mesh(mergeGeometries(g)!, plain(cols[i], 0.9, 0, { side: THREE.DoubleSide })));
  }

  private tunnelPad() {
    const y = this.sim.ground(0);
    this.mesh(box(26, 0.5, 9, 0, y - 0.24, -1), this.mConcrete);
    this.mesh(box(26, 0.12, 0.3, 0, y + 0.03, 3.2), this.mHazard);
    const t = padTexture(PAD_BASE, false);
    const d = this.mesh(new THREE.CircleGeometry(4, 40).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: t, transparent: true, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.4 }), this.group, false);
    d.position.set(0, y + 0.02, -1.4);
  }
  /** Tunnelröhre: vorne aufgeschnitten, damit man hineinsieht */
  private tube(i: number) {
    const a = i * 60, xs = range(a, a + 60, 1.5), n = 22, sim = this.sim;
    const pos: number[] = [], idx: number[] = [], rows = n + 4;
    for (const x of xs) {
      const f = sim.ground(x), c = sim.ceiling(x), m = (f + c) / 2, r = (c - f) / 2;
      const put = (y: number, z: number) => pos.push(x, y, z);
      put(f - 60, 3.4); put(f, 3.4);
      for (let k = 0; k < n; k++) {
        const t = k / (n - 1), an = Math.PI * t, side = Math.sin(an);
        const rock = (fbm2(x * 0.13, an * 3.1 + 5, 17, 4) - 0.5) * 7 * Math.min(1, side * 1.6);
        put(m - Math.cos(an) * r, 0.5 - Math.pow(side, 0.55) * 14 + rock);
      }
      put(c, 3.4); put(c + 60, 3.4);
    }
    for (let q = 0; q < xs.length - 1; q++) for (let j = 0; j < rows - 1; j++) {
      const p = q * rows + j; idx.push(p, p + rows, p + 1, p + 1, p + rows, p + rows + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    const mat = this.mGround as THREE.MeshStandardMaterial; mat.side = THREE.DoubleSide;
    const o = this.mesh(g, mat);
    for (let x = Math.ceil((a - 22) / 44) * 44 + 22; x < a + 60; x += 44) {
      const y = (sim.ceiling(x) * 0.8 + sim.ground(x) * 0.2), s = glow(0xffa858, 7); s.position.set(x, y, -9.5); o.add(s);
      this.mesh(box(1.6, 0.35, 0.35, x, y, -10), plain(0xffd9a0, 0.5, 0, { emissive: 0xffb060, emissiveIntensity: 3 }), o, false);
    }
    this.group.add(o);
    return o;
  }

  private build(s: Solid): THREE.Object3D {
    const o = new THREE.Group(), w = s.x1 - s.x0, h = s.y1 - s.y0, cx = (s.x0 + s.x1) / 2;
    switch (s.kind) {
      case K.Building: case K.Hospital: {
        const white = s.kind === K.Hospital ? 1 : 0, d = 20 + s.seed * 12;
        this.mesh(block(s.x0, s.y0, s.x1, s.y1, -d, ZF, s.seed, white), this.mFacade, o);
        // Attika hinten und an den Seiten, Technik weit hinten auf dem Dach
        this.mesh(mergeGeometries([box(w, 1.1, 0.4, cx, s.y1 + 0.5, -d + 0.2), box(0.3, 0.35, d - 4, s.x0 + 0.15, s.y1 + 0.15, -d / 2 - 2), box(0.3, 0.35, d - 4, s.x1 - 0.15, s.y1 + 0.15, -d / 2 - 2),
          box(w * 0.3, 3, 4, s.x0 + w * (0.25 + s.seed * 0.4), s.y1 + 1.5, -d + 5), box(w, 0.5, 0.25, cx, s.y1 - 0.25, ZF + 0.1)])!, white ? this.mUnit : this.mConcrete, o);
        if (white) {
          const c = document.createElement('canvas'); c.width = 1024; c.height = 160; const g = c.getContext('2d')!;
          g.fillStyle = '#c8201a'; g.fillRect(0, 0, 1024, 160); g.fillStyle = '#fff'; g.font = '700 128px "Barlow Condensed", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('KLINIKUM', 512, 88);
          const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
          const p = this.mesh(new THREE.PlaneGeometry(22, 3.4), new THREE.MeshStandardMaterial({ map: t, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.7 }), o, false);
          p.position.set(cx, s.y1 - 3.4, ZF + 0.3);
        }
        break;
      }
      case K.RoofBox:
        this.mesh(block(s.x0, s.y0, s.x1, s.y1, -3.6, 2.6, 0), this.mUnit, o);
        this.mesh(mergeGeometries(range(0, 4, 1).map((i) => box(w * 0.8, 0.09, 0.08, cx, s.y0 + h * (0.25 + i * 0.13), 2.63)))!, this.mSteel, o, false);
        this.mesh(cyl(Math.min(w, 2.6) * 0.36, 0.25, cx, s.y1 + 0.1, -0.5, undefined, 20), plain(0x24282b, 0.6, 0.3), o);
        break;
      case K.Antenna:
        if (h > 20) this.mesh(lattice(cx, s.y0, cx, s.y1, w, w, 1.4), this.mRed, o);
        else this.mesh(mergeGeometries([cyl(0.2, h, cx, s.y0 + h / 2, 0, 0.09), box(1.5, 0.08, 0.08, cx, s.y0 + h * 0.62, 0), box(1.0, 0.08, 0.08, cx, s.y0 + h * 0.78, 0)])!, this.mSteel, o);
        this.lamp(cx, s.y1, 0, o);
        break;
      case K.CraneMast:
        this.mesh(lattice(cx, s.y0, cx, s.y1, w, w, 1.8), this.mCrane, o);
        this.mesh(box(1.7, 2.1, 1.6, cx + 0.2, s.y1 - 7, 1.5), plain(0xf4f2ea, 0.4), o);
        this.lamp(cx, s.y1 + 0.3, 0, o);
        break;
      case K.CraneJib: {
        const y = (s.y0 + s.y1) / 2;
        this.mesh(lattice(s.x0, y, s.x1, y, h * 0.9, 1.1, 1.6), this.mCrane, o);
        this.mesh(box(3, 2.2, 1.5, s.x0 + 1.6, y - 0.6, 0), this.mConcrete, o);
        this.lamp(s.x1, y + 0.6, 0, o, 1.8);
        break;
      }
      case K.Load: {
        this.mesh(block(s.x0, s.y0, s.x1, s.y1, -1.3, 1.3, 0), this.mHazard, o);
        const L = s.seed > 1 ? s.seed - s.y1 : 10;
        this.mesh(mergeGeometries([cyl(0.05, L - 1.6, cx, s.y1 + 1.6 + (L - 1.6) / 2, 0), new THREE.CylinderGeometry(0.04, 0.04, 3, 5).rotateZ(0.95).translate(cx + 1.2, s.y1 + 0.8, 0), new THREE.CylinderGeometry(0.04, 0.04, 3, 5).rotateZ(-0.95).translate(cx - 1.2, s.y1 + 0.8, 0)])!, plain(0x15171a, 0.7), o);
        break;
      }
      case K.Scaffold: {
        const g = [box(w, h, 5, cx, s.y0 + h / 2, 0)];
        for (let x = s.x0 + 0.1; x <= s.x1; x += w / 4) g.push(box(0.07, 1.1, 0.07, x, s.y1 + 0.55, -2.4), new THREE.BoxGeometry(0.1, 4.6, 0.1).rotateZ(-0.75).translate(s.x0 + 1.5, s.y0 - 1.7, x > cx ? -1.8 : 1.8));
        g.push(box(w, 0.06, 0.06, cx, s.y1 + 1.1, -2.4), box(w, 0.06, 0.06, cx, s.y1 + 0.6, -2.4));
        this.mesh(mergeGeometries(g)!, this.mCrane, o);
        break;
      }
      case K.Rock: this.mesh(rough(s, -4.5, ZF, 0.06), this.mRock, o); break;
      case K.Pillar: {
        const f = this.sim.ground(cx), c = this.sim.ceiling(cx), low = s.y0 < f;
        this.mesh(rough({ ...s, y0: low ? f - 5 : s.y0, y1: low ? s.y1 : c + 5 }, -11, 3.2), this.mRock, o);
        break;
      }
      case K.Ice: this.mesh(rough(s, -4, 3.4, 0.1), this.mIce, o); break;
      case K.Piston: {
        const low = s.y0 < this.sim.ground(cx), y = low ? s.y1 : s.y0, L = 46;
        const g = block(s.x0, low ? y - L : y, s.x1, low ? y : y + L, -5, 3, 0);
        this.mesh(g, this.mSteel, o);
        const e = new THREE.BoxGeometry(w + 0.02, 2.2, 8.1).translate(cx, low ? y - 1.1 : y + 1.1, -1), uv = e.attributes.uv;
        for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2, uv.getY(i));
        this.mesh(e, this.mHazard, o);
        this.lamp(cx, low ? y - 3.4 : y + 3.4, 3.4, o, 2.6, 0xffa020);
        break;
      }
      case K.Bunker: {
        this.mesh(block(s.x0, s.y0, s.x1, s.y1, -18, ZF, 0), this.mBunker, o);
        const slit = plain(0xffb060, 0.5, 0, { emissive: 0xff9a40, emissiveIntensity: 1.5 });
        for (let x = s.x0 + 3; x < s.x1 - 2; x += 5) this.mesh(box(2.4, 0.45, 0.1, x, s.y1 - 2.4, ZF + 0.03), slit, o, false);
        this.mesh(box(w + 0.8, 0.7, 24, cx, s.y1 - 0.34, -7.2), this.mConcrete, o);
        break;
      }
      default: this.mesh(block(s.x0, s.y0, s.x1, s.y1, -3, 3, 0), this.mConcrete, o);
    }
    return o;
  }

  private drop(o: THREE.Object3D) {
    this.group.remove(o);
    o.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); });
    this.blink = this.blink.filter((b) => { for (let p: THREE.Object3D | null = b; p; p = p.parent) if (p === o) return false; return true; });
  }
  /** Gleicht die Hindernisse mit der Simulation ab (im Tunnel kommen laufend neue). */
  sync() {
    const seen = new Set<string>();
    for (const s of this.sim.solids()) {
      const k = `${s.kind}:${s.x0.toFixed(2)}:${s.y0.toFixed(2)}`;
      seen.add(k);
      if (!this.items.has(k)) { const o = this.build(s); this.group.add(o); this.items.set(k, { o, s }); }
    }
    for (const [k, v] of this.items) if (!seen.has(k)) { this.drop(v.o); this.items.delete(k); }
  }
  update(camX: number, t: number, wind: number) {
    if (this.mission === Mission.Tunnel) {
      const c = Math.floor(camX / 60);
      for (let i = c - 3; i <= c + 3; i++) if (!this.chunks.has(i)) this.chunks.set(i, this.tube(i));
      for (const [i, m] of this.chunks) if (Math.abs(i - c) > 4) { this.drop(m); this.chunks.delete(i); }
    }
    for (const s of this.sim.solids()) if (s.moving) {
      const it = this.items.get(`${s.kind}:${s.x0.toFixed(2)}:${s.y0.toFixed(2)}`);
      if (it) it.o.position.set(s.ox, s.oy, 0);
    }
    const on = t % 1.5 < 0.75;
    for (const b of this.blink) b.visible = on;
    for (const s of this.socks) {
      s.rotation.y = wind >= 0 ? 0 : Math.PI;
      s.rotation.z = (-1.35 + Math.min(1, Math.abs(wind) / 9) * 1.3) + Math.sin(t * 5) * 0.05;
    }
  }
  dispose() {
    this.group.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); });
  }
}
