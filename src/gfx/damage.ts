import * as THREE from 'three';
import { Kind, St, type Sim, type Solid } from '../sim';
import { Crowd } from './people';
import { plain, shared } from './materials';

// ---------- Kratzer, Risse und Ruß auf dem Lack ----------
let scars: THREE.Texture | null = null;
/**
 * Schadensmaske in der Seitenansicht des Rumpfs. Der Wert sagt, ab welchem Schaden die Stelle sichtbar wird (hell = zuerst).
 * R Schrammen und Beulen, G Ruß, B Risse in den Scheiben
 */
function scarTexture() {
  if (scars) return scars;
  const W = 1024, Hh = 384, c = document.createElement('canvas'); c.width = W; c.height = Hh;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  let s = 7; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  g.fillStyle = '#000'; g.fillRect(0, 0, W, Hh);
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 34; i++) { // Ruß in Wolken
    const x = r() * W, y = r() * Hh, q = 30 + r() * 90, f = g.createRadialGradient(x, y, 0, x, y, q);
    f.addColorStop(0, `rgba(0,${(90 + r() * 90) | 0},0,1)`); f.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = f; g.fillRect(x - q, y - q, q * 2, q * 2);
  }
  for (let i = 0; i < 260; i++) { // Schrammen, meist längs
    const x = r() * W, y = r() * Hh, l = 12 + r() * r() * 150, a = (r() - 0.5) * 0.5, v = (70 + r() * 185) | 0;
    g.strokeStyle = `rgb(${v},0,0)`; g.lineWidth = 1.6 + r() * 3; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
  for (let i = 0; i < 26; i++) { // Beulen
    const x = r() * W, y = r() * Hh, q = 8 + r() * 26, v = (60 + r() * 150) | 0, f = g.createRadialGradient(x, y, 0, x, y, q);
    f.addColorStop(0, `rgba(${v},0,0,.9)`); f.addColorStop(0.7, `rgba(${v},0,0,.5)`); f.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = f; g.fillRect(x - q, y - q, q * 2, q * 2);
  }
  for (const [u, v] of [[0.86, 0.42], [0.75, 0.48], [0.62, 0.5]]) for (let k = 0; k < 11; k++) { // Risse strahlen von Einschlägen aus
    let x = u * W, y = (1 - v) * Hh, a = r() * 6.28; g.strokeStyle = `rgb(0,0,${(120 + r() * 135) | 0})`; g.lineWidth = 1.6; g.beginPath(); g.moveTo(x, y);
    for (let q = 0; q < 7; q++) { a += (r() - 0.5) * 0.9; x += Math.cos(a) * 11; y += Math.sin(a) * 11; g.lineTo(x, y); }
    g.stroke();
  }
  scars = new THREE.CanvasTexture(c); scars.wrapS = scars.wrapT = THREE.RepeatWrapping; scars.anisotropy = 4;
  return scars;
}
/** x Schaden 0..1, y Ruß 0..1, z verkohlt 0..1 */
export type Wear = { value: THREE.Vector3 };
export const wear = (): Wear => ({ value: new THREE.Vector3() });
/** Lackschäden in ein Standardmaterial einbauen. Einmal beim Bau, danach bewegen sich nur noch Zahlen. */
export function weather<T extends THREE.MeshStandardMaterial>(m: T, w: Wear): T {
  const d = m as unknown as { defines: Record<string, string> }; d.defines = { ...d.defines, USE_UV: '' };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared); s.uniforms.uScar = { value: scarTexture() }; s.uniforms.uWear = w;
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uScar; uniform vec3 uWear;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec3 sc_ = texture2D(uScar, vUv).rgb; float lim_ = 1.0 - uWear.x * 0.95;
        float scr_ = smoothstep(lim_, lim_ + 0.12, sc_.r) * step(0.01, uWear.x), crk_ = smoothstep(lim_ + 0.05, lim_ + 0.15, sc_.b) * step(0.25, uWear.x);
        float soot_ = clamp(max(uWear.y * (0.6 + 2.2 * sc_.g) - 0.14, uWear.z * (0.8 + 0.5 * sc_.g)), 0.0, 0.97);
        diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb * 0.3, vec3(0.36, 0.35, 0.33), smoothstep(lim_ + 0.06, lim_ + 0.2, sc_.r)), scr_ * 0.8);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.75, 0.8, 0.84), crk_ * 0.8);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.016, 0.014, 0.013), soot_);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.85, max(soot_, scr_ * 0.6));')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= 1.0 - soot_;');
  };
  m.customProgramCacheKey = () => 'schramme';
  return m;
}
/** Texturkoordinaten wie bei der Lackierung: Seitenansicht */
export function sideUV(g: THREE.BufferGeometry) {
  const p = g.attributes.position, u = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) { u[i * 2] = (p.getX(i) + 5) / 8; u[i * 2 + 1] = (p.getY(i) + 1.2) / 3; }
  g.setAttribute('uv', new THREE.BufferAttribute(u, 2)); return g;
}

// ---------- Trümmer ----------
interface Bit { x: number; y: number; z: number; vx: number; vy: number; vz: number; rx: number; ry: number; rz: number; wx: number; wy: number; wz: number; sx: number; sy: number; sz: number; on: boolean; rest: boolean; r: number }
const blank = (): Bit => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, rz: 0, wx: 0, wy: 0, wz: 0, sx: 1, sy: 1, sz: 1, on: false, rest: true, r: 0.1 });
const N = 40;

/** Lose Teile: Splitter und Blattstücke aus einem festen Vorrat, dazu ein abgebrochenes Heck. Nur Bild, nie Spielregel. */
export class Debris {
  readonly group = new THREE.Group();
  private mesh: THREE.InstancedMesh;
  private bits = Array.from({ length: N }, blank);
  private head = 0;
  private loose: { o: THREE.Object3D; b: Bit }[] = [];
  private solids: Solid[] = []; private version = -1;
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private e = new THREE.Euler(); private p = new THREE.Vector3(); private s = new THREE.Vector3(); private c = new THREE.Color();
  private dirty = true;

  constructor() {
    const g = new THREE.BoxGeometry(1, 0.05, 0.7, 2, 1, 1), a = g.attributes.position;
    // zerfetzte, verzogene Blechstücke statt sauberer Quader
    for (let i = 0; i < a.count; i++) { const x = a.getX(i), z = a.getZ(i); a.setXYZ(i, x + Math.sin(z * 9 + x * 4) * 0.12, a.getY(i) + Math.sin(x * 5 + z * 3) * 0.1, z + Math.sin(x * 7) * 0.14); }
    g.computeVertexNormals();
    this.mesh = new THREE.InstancedMesh(g, plain(0xffffff, 0.6, 0.25, { side: THREE.DoubleSide }), N);
    this.mesh.frustumCulled = false; this.mesh.castShadow = true;
    for (let i = 0; i < N; i++) this.mesh.setColorAt(i, this.c.set(0xffffff));
    this.group.add(this.mesh);
  }
  clear() {
    for (const b of this.bits) b.on = false;
    for (const l of this.loose) l.o.removeFromParent();
    this.loose = []; this.dirty = true;
  }
  /** n Teile mit Farbe werfen; long: Blattstücke */
  throw(n: number, x: number, y: number, vx: number, vy: number, k: number, color: number | string, long = false) {
    const r = Math.random;
    for (let i = 0; i < n; i++) {
      const j = this.head, b = this.bits[j]; this.head = (j + 1) % N;
      const a = r() * 6.28, v = (1.5 + r() * 6) * k, z = long ? 0.9 + r() * 1.3 : 0.2 + r() * 0.55;
      Object.assign(b, { x, y, z: r() * 1.6 - 0.6, vx: vx * 0.6 + Math.cos(a) * v, vy: vy * 0.4 + Math.abs(Math.sin(a)) * v + 1.5, vz: r() * 3 - 1.5, wx: r() * 14 - 7, wy: r() * 14 - 7, wz: r() * 18 - 9, sx: z, sy: 1, sz: long ? 0.42 : 0.2 + r() * 0.6, on: true, rest: false, r: 0.08 });
      this.mesh.setColorAt(j, this.c.set(color).multiplyScalar(0.55 + r() * 0.5));
    }
    this.mesh.instanceColor!.needsUpdate = true; this.dirty = true;
  }
  /** Ein Bauteil des Hubschraubers löst sich und fällt für sich weiter */
  drop(o: THREE.Object3D, vx: number, vy: number) {
    this.group.attach(o); const e = o.rotation;
    this.loose.push({ o, b: { ...blank(), x: o.position.x, y: o.position.y, z: o.position.z, vx, vy: vy + 1, vz: 0.6, rx: e.x, ry: e.y, rz: e.z, wz: 2.2, wy: 0.7, on: true, rest: false, r: 0.35 } });
  }
  /** Ausgebessert: Das Teil sitzt wieder am Hubschrauber */
  forget(o: THREE.Object3D) { this.loose = this.loose.filter((l) => l.o !== o); }

  /** Boden unter einem Punkt, Dächer eingeschlossen */
  floor(sim: Sim, x: number, y: number) {
    let g = sim.ground(x);
    for (const b of this.solids) if (x > b.x0 && x < b.x1 && b.y1 < y + 0.8 && b.y1 > g) g = b.y1;
    return g;
  }
  sync(sim: Sim, version: number) { if (version !== this.version) { this.version = version; this.solids = sim.solids().filter((b) => !b.moving); } }
  private move(b: Bit, sim: Sim, dt: number, water: number) {
    const wet = b.y < water, d = wet ? 2.5 : 0.15;
    b.vy -= (wet ? 2 : 9.8) * dt; const k = Math.exp(-d * dt); b.vx *= k; b.vy *= k; b.vz *= k;
    const y0 = b.y; b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt; b.rx += b.wx * dt; b.ry += b.wy * dt; b.rz += b.wz * dt;
    const f = this.floor(sim, b.x, y0) + b.r;
    if (b.y < f) {
      b.y = f; b.vy = Math.abs(b.vy) * 0.28; b.vx *= 0.55; b.vz *= 0.5; b.wx *= 0.4; b.wy *= 0.4; b.wz *= 0.4;
      if (b.vy < 0.7 && Math.abs(b.vx) < 0.8) { b.rest = true; b.rx = Math.round(b.rx / Math.PI) * Math.PI + Math.sin(b.ry) * 0.12; }
    }
  }
  update(sim: Sim, dt: number, water: number) {
    for (const { o, b } of this.loose) if (!b.rest) { this.move(b, sim, dt, water); o.position.set(b.x, b.y, b.z); o.rotation.set(b.rx * 0.2, b.ry, b.rz); }
    let live = this.dirty; this.dirty = false;
    for (const b of this.bits) if (b.on && !b.rest) { this.move(b, sim, dt, water); live = true; }
    if (!live) return;
    this.bits.forEach((b, i) => { this.m.compose(this.p.set(b.x, b.y, b.z), this.q.setFromEuler(this.e.set(b.rx, b.ry, b.rz)), this.s.set(b.sx, b.sy, b.sz).multiplyScalar(b.on ? 1 : 0)); this.mesh.setMatrixAt(i, this.m); });
    this.mesh.instanceMatrix.needsUpdate = true; this.mesh.visible = this.bits.some((b) => b.on);
  }
}

// ---------- Besatzung nach einer Bruchlandung ----------
const CREW = 5;
/** Nach dem Verlust steigen alle aus: neben dem Wrack, am Fallschirm oder mit Rettungsring im See */
export class Survivors {
  private crowd = new Crowd();
  readonly group = this.crowd.group;
  private t = -1; private n = 0; private x = 0; private y = 0; private mode = 0;
  private px = new Float32Array(CREW); private py = new Float32Array(CREW);
  reset(dark: boolean, troop: boolean) {
    this.t = -1;
    const k = troop ? Kind.Troop : Kind.Civil; this.crowd.reset([Kind.Runner, k, Kind.Runner, k, k], dark);
    for (let i = 0; i < CREW; i++) this.crowd.update(i, St.Gone, 0, 0, 0, 0, 1, 0);
  }
  /** calm: Wrack liegt; high: Höhe über dem Boden beim Verlust */
  update(dt: number, sim: Sim, debris: Debris, lost: { x: number; y: number; calm: boolean; cabin: number; burnt: boolean; high: number; wet: boolean } | null, water: number) {
    if (!lost) { if (this.t >= 0) { this.t = -1; for (let i = 0; i < CREW; i++) this.crowd.update(i, St.Gone, 0, 0, 0, 0, 1, 0); } return; }
    if (this.t < 0) {
      const air = lost.high > 7 && lost.burnt;
      if (!air && !lost.wet && !lost.calm) return;
      this.t = 0; this.n = Math.min(CREW, 1 + lost.cabin); this.x = lost.x; this.y = lost.y; this.mode = lost.wet ? 2 : air ? 1 : 0;
      for (let i = 0; i < this.n; i++) { this.px[i] = this.x + (i % 2 ? -1 : 1) * (lost.burnt ? 4.5 : 1.8); this.py[i] = this.y; }
    }
    this.t += dt;
    for (let i = 0; i < this.n; i++) {
      const side = i % 2 ? -1 : 1, late = this.t - i * 0.35;
      if (late < 0.3 && this.mode === 0) continue;
      if (this.mode === 2) { const x = this.x + side * (2 + i * 1.2); this.crowd.update(i, St.Hang, x, water - 1.7 + Math.sin(this.t * 1.8 + i) * 0.12, 0, 0, side, this.t + i); continue; }
      const goal = this.x + side * (this.mode ? 3 + i * 2.4 : (lost.burnt ? 6.5 : 3.6) + i * 0.9), d = goal - this.px[i];
      const f = debris.floor(sim, this.px[i], this.py[i] + 0.6);
      if (this.mode === 1 && this.py[i] > f + 0.1) { this.px[i] += Math.sign(d) * Math.min(Math.abs(d), 2 * dt); this.py[i] = Math.max(f, this.py[i] - 5 * dt); this.crowd.update(i, St.Chute, this.px[i], this.py[i], 0, -5, side, this.t); continue; }
      const nx = this.px[i] + Math.sign(d) * Math.min(Math.abs(d), 2.6 * dt), ny = debris.floor(sim, nx, f + 1), go = Math.abs(d) > 0.1 && Math.abs(ny - f) < 0.6;
      if (go) this.px[i] = nx;
      this.py[i] = go ? ny : f;
      this.crowd.update(i, go ? St.Walk : St.Wait, this.px[i], this.py[i], go ? side * 2.6 : 0, 0, side, this.t + i * 1.7);
    }
  }
}
