import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { H, K, Mission, PAD_BASE, PAD_FUEL, PAD_LZ, type Pad, type Sim, type Solid } from '../sim';
import { groundMaterial, type Ground } from './ground';
import { concreteMaterial, facadeMaterial, keep, plain, rockMaterial } from './materials';
import { iceTower, rockNeedle, setRockQuality, tunnelPillar } from './rocks';
import { fbm2 } from './noise';
import { Terrain, ZF } from './terrain';
import { Vegetation } from './vegetation';
import { Lake } from './water';
import { hut, overhang, SearchScene, snag } from './search';
import { glow } from './helicopter';
import { glowField } from './glows';
import { assignDepth } from './shadow';

const KIND: Ground[] = ['alpine', 'street', 'snow', 'tunnel', 'desert', 'alpine'];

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

const padTex = new Map<string, THREE.Texture>();
function padTexture(kind: number, dark: boolean) {
  const key = `${kind & PAD_LZ ? 2 : kind & PAD_BASE ? 0 : 1}${dark}`, have = padTex.get(key);
  if (have) return have;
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
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  padTex.set(key, t);
  return t;
}

export class Level {
  readonly group = new THREE.Group();
  private items = new Map<string, { o: THREE.Object3D; s: Solid }>();
  private chunks = new Map<number, THREE.Mesh>();
  private blink: THREE.Sprite[] = [];
  private socks: THREE.Object3D[] = [];
  /** Sperre auf einem Tankplatz (Störung aus drama.rs): von Anfang an gebaut, damit im Flug nichts nachlädt */
  private shut: { i: number; o: THREE.Object3D }[] = []; private beat = 0;
  private mGround: THREE.Material;
  private mFacade = facadeMaterial();
  /** Dasselbe Gestein für einzelne Felsen und für verstreute Brocken (instanziert) */
  private mRock: THREE.Material; private mStone: THREE.Material;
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
  /** Gelände, Bewuchs und See; im Tunnel gibt es nichts davon */
  terrain: Terrain | null = null; flora: Vegetation | null = null; lake: Lake | null = null;
  search: SearchScene | null = null;

  constructor(private sim: Sim) {
    const m = (this.mission = sim.cur[H.mission]);
    this.pads = sim.pads();
    this.mGround = groundMaterial(KIND[m]);
    // Lose Brocken aus dem Gestein der jeweiligen Landschaft
    const kind = (['rock', 'rock', 'gneiss', 'tunnel', 'sandstone', 'rock'] as const)[m];
    this.mRock = rockMaterial(kind); this.mStone = rockMaterial(kind, true);
    for (const q of [this.mRock, this.mStone]) (q.userData.env as THREE.IUniform<THREE.Vector4> | undefined)?.value.setX(-999);
    this.mHazard = this.hazard();
    if (m !== Mission.Tunnel) {
      const t = (this.terrain = new Terrain(sim, m, this.pads, this.mGround));
      this.group.add(t.group);
      if (sim.cur[H.water] > -900) { this.lake = new Lake(t, sim.cur[H.water]); this.group.add(this.lake.mesh); }
      if (m !== Mission.City) { this.flora = new Vegetation(t, sim, m, this.pads, this.mStone); this.group.add(this.flora.group); }
    }
    for (const p of sim.pads()) this.pad(p, m);
    if (m === Mission.City) this.cityBack();
    if (m === Mission.Everest) this.camps();
    if (m === Mission.Tunnel) this.tunnelPad();
    if (this.glows.length) this.group.add(glowField(this.glows));
    if (this.lake) this.lake.onMirror = (on) => this.flora?.mirror(on);
    if (m === Mission.Search) { this.search = new SearchScene(sim, this.terrain!); this.group.add(this.search.group); }
    this.sync(true); assignDepth(this.group);
  }
  /** Feststehende Lichtpunkte, am Ende ein einziges Netz */
  private glows: number[][] = [];

  private hazard() { return keep('hazard', () => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d')!;
    g.fillStyle = '#e2a514'; g.fillRect(0, 0, 128, 128); g.fillStyle = '#17181a';
    for (let i = -1; i < 3; i++) { g.beginPath(); g.moveTo(i * 64, 128); g.lineTo(i * 64 + 32, 128); g.lineTo(i * 64 + 96, 0); g.lineTo(i * 64 + 64, 0); g.fill(); }
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
    return new THREE.MeshStandardMaterial({ map: t, roughness: 0.55, metalness: 0.3, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.12 });
  }); }
  private mesh(g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D = this.group, cast = true) {
    const o = new THREE.Mesh(g, m); o.castShadow = cast; o.receiveShadow = true; parent.add(o); return o;
  }
  private lamp(x: number, y: number, z: number, parent: THREE.Object3D = this.group, size = 2.4, color = 0xff2a18) {
    const s = glow(color, size); s.position.set(x, y, z); parent.add(s); this.blink.push(s); return s;
  }

  private pad(p: Pad, m: number) {
    const cx = (p.x0 + p.x1) / 2, r = Math.min((p.x1 - p.x0) / 2, 9), dark = m === Mission.Commando || m === Mission.Search;
    const t = padTexture(p.kind, dark);
    const d = this.mesh(new THREE.CircleGeometry(r, 48).rotateX(-Math.PI / 2), keep(`pad ${t.uuid}`, () => new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.85, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: dark ? 0.35 : 0.1 })), this.group, false);
    d.position.set(cx, p.y + 0.02, -1.5);
    const col = p.kind & PAD_BASE ? 0x59ff8a : p.kind & PAD_LZ ? 0xff5533 : 0xffc84a;
    for (let i = 0; i < 9; i++) {
      const a = Math.PI + (i / 8) * Math.PI;
      this.glows.push([cx + Math.cos(a) * r, p.y + 0.35, -1.5 + Math.sin(a) * r * 0.95, 1.5, col]);
    }
    if (p.kind & PAD_FUEL) {
      const x = p.x1 - 1.2, z = -10.5;
      this.mesh(mergeGeometries([new THREE.CylinderGeometry(1.3, 1.3, 5.4, 24).rotateZ(Math.PI / 2).translate(x - 2, p.y + 2, z), box(0.3, 1.2, 2, x - 4, p.y + 0.6, z), box(0.3, 1.2, 2, x, p.y + 0.6, z)])!, plain(0xe9e7de, 0.4, 0.2));
      this.mesh(new THREE.CylinderGeometry(1.32, 1.32, 0.9, 24).rotateZ(Math.PI / 2).translate(x - 2, p.y + 2, z), plain(0xf0b414, 0.5));
    }
    if (p.kind === PAD_FUEL) {
      const o = new THREE.Group(), y = p.y, k = Math.min(r, 7); o.visible = false;
      for (const a of [0.7, -0.7]) this.mesh(new THREE.BoxGeometry(k * 2, 0.16, 0.9).rotateY(a).translate(cx, y + 0.1, -1.5), this.mHazard, o);
      const z = -7.5; // Tankwagen mit Panne, steht hinter der Flugebene
      this.mesh(mergeGeometries([new THREE.CylinderGeometry(1.15, 1.15, 5.2, 18).rotateZ(Math.PI / 2).translate(cx - 0.9, y + 2, z), box(7.6, 0.3, 1.9, cx, y + 0.85, z)])!, this.mUnit, o);
      this.mesh(box(1.7, 2, 2.1, cx + 2.9, y + 1.9, z), this.mRed, o);
      this.mesh(mergeGeometries([-2.8, -1.5, 2.8].map((q) => new THREE.CylinderGeometry(0.55, 0.55, 2.2, 14).rotateX(Math.PI / 2).translate(cx + q, y + 0.55, z)))!, plain(0x17181a, 0.9), o);
      this.lamp(cx + 2.9, y + 3.2, z + 0.4, o, 3, 0xffa020);
      this.group.add(o); this.shut.push({ i: this.pads.findIndex((q) => q.x0 === p.x0), o });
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
    if (m === Mission.School || m === Mission.Search) {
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
      this.glows.push([x + 2.2, 0.8, z + 0.6, 1.7, lane ? 0xfff0cc : 0xff2a18]);
    }
    this.mesh(mergeGeometries(cars)!, plain(0x31383f, 0.25, 0.6));
    const poles: THREE.BufferGeometry[] = [];
    for (let x = -60; x < x1 - 200; x += 34) {
      poles.push(cyl(0.08, 7, x, 3.5, -4.6), box(1.6, 0.1, 0.16, x + 0.7, 7, -4.6));
      this.glows.push([x + 1.4, 6.8, -4.6, 4.4, 0xffc070]);
    }
    this.mesh(mergeGeometries(poles)!, this.mSteel);
  }

  private camps() {
    // Zelte und Gebetsfahnen am Basislager und am Zwischenlager
    const tent = new THREE.ConeGeometry(2, 1.9, 4, 1).rotateY(Math.PI / 4).scale(1.25, 1, 0.9).translate(0, 0.9, 0);
    const cols = [0xf08a1c, 0xe8c51f, 0xd8412a, 0x2a8fc9];
    for (const p of this.sim.pads()) for (let i = 0; i < 7; i++) {
      const x = p.x0 - 12 + i * 7.3, z = -13 - ((i * 37) % 11), o = this.mesh(tent, plain(cols[i % 4], 0.8));
      o.position.set(x, this.terrain!.at(x, z), z); o.rotation.y = i;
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
    const d = this.mesh(new THREE.CircleGeometry(4, 40).rotateX(-Math.PI / 2), keep('pad tunnel', () => new THREE.MeshStandardMaterial({ map: t, transparent: true, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.4 })), this.group, false);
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
    const o = this.mesh(g, this.mGround);
    for (let x = Math.ceil((a - 22) / 44) * 44 + 22; x < a + 60; x += 44) {
      const y = (sim.ceiling(x) * 0.8 + sim.ground(x) * 0.2), s = glow(0xffa858, 7); s.position.set(x, y, -9.5); o.add(s);
      this.mesh(box(1.6, 0.35, 0.35, x, y, -10), plain(0xffd9a0, 0.5, 0, { emissive: 0xffb060, emissiveIntensity: 3 }), o, false);
    }
    this.group.add(o); assignDepth(o);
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
          const p = this.mesh(new THREE.PlaneGeometry(22, 3.4), keep('klinikum', () => {
          const c = document.createElement('canvas'); c.width = 1024; c.height = 160; const g = c.getContext('2d')!;
          g.fillStyle = '#c8201a'; g.fillRect(0, 0, 1024, 160); g.fillStyle = '#fff'; g.font = '700 128px "Barlow Condensed", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('KLINIKUM', 512, 88);
          const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
          return new THREE.MeshStandardMaterial({ map: t, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.7 }); }), o, false);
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
      case K.Rock: { const t = this.terrain; o.add(rockNeedle(s, this.mRock, (x, z) => (t ? t.at(x, z) : s.y0), this.sim.cur[H.water])); break; }
      case K.Pillar: o.add(tunnelPillar(s, this.mRock, this.sim.ground(cx), this.sim.ceiling(cx))); break;
      case K.Ice: { const t = this.terrain; o.add(iceTower(s, this.mIce, (x, z) => (t ? t.at(x, z) : s.y0))); break; }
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
      case K.Overhang: o.add(overhang(s, this.mRock, (x) => this.sim.ground(x))); break;
      case K.Hut: o.add(hut(s)); break;
      case K.Tree: o.add(snag(s)); break;
      default: this.mesh(block(s.x0, s.y0, s.x1, s.y1, -3, 3, 0), this.mConcrete, o);
    }
    return o;
  }

  private drop(o: THREE.Object3D) {
    this.group.remove(o);
    o.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh && !m.userData.shared) m.geometry.dispose(); });
    this.blink = this.blink.filter((b) => { for (let p: THREE.Object3D | null = b; p; p = p.parent) if (p === o) return false; return true; });
  }
  /** Gleicht die Hindernisse mit der Simulation ab (im Tunnel kommen laufend neue, weit voraus: davon eines je Bild). now: alle sofort */
  sync(now = false) {
    this.todo = [];
    const seen = new Set<string>(); this.movers = [];
    this.sim.solids().forEach((s, i) => {
      const k = `${s.kind}:${s.x0.toFixed(2)}:${s.y0.toFixed(2)}`;
      seen.add(k);
      const have = this.items.get(k);
      if (!have) this.todo.push({ k, s, i }); else if (s.moving) this.movers.push({ i, o: have.o });
    });
    if (now) while (this.todo.length) this.next();
    for (const [k, v] of this.items) if (!seen.has(k)) { this.drop(v.o); this.items.delete(k); }
  }
  private movers: { i: number; o: THREE.Object3D }[] = []; private todo: { k: string; s: Solid; i: number }[] = [];
  private next() {
    const { k, s, i } = this.todo.shift()!, o = this.build(s);
    this.group.add(o); this.items.set(k, { o, s }); assignDepth(o);
    if (s.moving) this.movers.push({ i, o });
  }
  update(cam: THREE.PerspectiveCamera, t: number, wind: number, quality: number) {
    const camX = cam.position.x;
    this.search?.update(t);
    this.terrain?.update(cam, quality); this.flora?.update(cam, t, quality);
    setRockQuality(quality);
    if (this.mission === Mission.Tunnel) {
      const c = Math.floor(camX / 60);
      // Voraus eine Röhre je Bild und nie im selben Bild wie ein neuer Pfeiler; was zu sehen ist, sofort
      let busy = false;
      for (const d of [0, 1, -1, 2, 3, -2]) if (!this.chunks.has(c + d) && (Math.abs(d) < 2 || !busy)) { this.chunks.set(c + d, this.tube(c + d)); busy = true; }
      for (const [i, m] of this.chunks) if (Math.abs(i - c) > 4) { this.drop(m); this.chunks.delete(i); }
      if (!busy && this.todo.length) this.next();
    } else if (this.todo.length) this.next();
    for (const m of this.movers) this.sim.solidOffset(m.i, m.o.position);
    // Sperren wechseln selten: nur ab und zu nachsehen, die Liste legt jedes Mal neue Objekte an
    if (this.shut.length && !(this.beat++ & 15)) { const ps = this.sim.pads(); for (const s of this.shut) s.o.visible = !(ps[s.i].kind & PAD_FUEL); }
    const on = t % 1.5 < 0.75;
    for (const b of this.blink) b.visible = on;
    for (const s of this.socks) {
      s.rotation.y = wind >= 0 ? 0 : Math.PI;
      s.rotation.z = (-1.35 + Math.min(1, Math.abs(wind) / 9) * 1.3) + Math.sin(t * 5) * 0.05;
    }
  }
  dispose() {
    this.terrain?.dispose(); this.lake?.dispose(); this.flora?.dispose();
    this.group.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh && !m.userData.shared) m.geometry.dispose(); });
  }
}
