import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { C, H, K, Q, type Clue, type Sim, type Solid } from '../sim';
import { glow, glowTexture } from './helicopter';
import { plain } from './materials';
import { fbm2 } from './noise';
import type { Terrain } from './terrain';

const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
function rng(s: number) { return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; }

/** Felsdach: ragt aus der Klammwand, oben eben, unten und vorn gebrochen. Ober- und Seitenkanten liegen auf dem Kollisionsquader. */
export function overhang(s: Solid, mat: THREE.Material, ground: (x: number) => number) {
  const w = s.x1 - s.x0, h = s.y1 - s.y0, side = ground(s.x0) > ground(s.x1) ? -1 : 1, g = new THREE.BoxGeometry(w, h, 24, Math.ceil(w), 7, 20).toNonIndexed(), p = g.attributes.position, o = s.seed * 91;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i) - 8.2;
    const n = fbm2(x * 0.31 + o, z * 0.37 + y * 0.6, 23, 3) - 0.5, v = (y + h / 2) / h;
    // Zur Wand hin immer dicker, zur Spitze hin flach: So wächst es aus dem Fels, statt an ihm zu kleben. Tiefer als die
    // Kollision reicht es nur dort, wo schon die Wand selbst im Weg ist
    const root = Math.max(0, (x * side) / w + 0.12); y -= (1 - v) * root * root * 26;
    z += (z > -4 ? -1 : 1) * (1 - v) * 1.5 + (fbm2(x * 0.11 + o, y * 0.2, 31, 2) - 0.5) * (z > -4 ? 7 : 3) - (z > -4 ? 1.4 : 0);
    if (z > 1 && v > 0.8) y -= (z - 1) * 0.5; x *= 1 - (1 - v) * 0.05; y += v > 0.98 ? n * 0.3 : n * 1.3 * (1 - v);
    p.setXYZ(i, x, y, Math.min(z, 3.8));
  }
  g.computeVertexNormals();
  const rk = new Float32Array(p.count * 4); for (let i = 3; i < rk.length; i += 4) rk[i] = 1;
  g.setAttribute('aRk', new THREE.BufferAttribute(rk, 4)); g.deleteAttribute('uv');
  const m = new THREE.Mesh(g, mat); m.position.set((s.x0 + s.x1) / 2, (s.y0 + s.y1) / 2, 0); m.castShadow = m.receiveShadow = true;
  return m;
}
/** Verlassene Blockhütte mit Schindeldach; der First liegt auf der Oberkante der Kollision */
export function hut(s: Solid) {
  const g = new THREE.Group(), w = s.x1 - s.x0, cx = (s.x0 + s.x1) / 2, y0 = s.y0 + 1, H1 = s.y1 - y0, wall = H1 * 0.55, logs: THREE.BufferGeometry[] = [], roof: THREE.BufferGeometry[] = [];
  for (let y = 0.2; y < wall; y += 0.4) logs.push(new THREE.CylinderGeometry(0.21, 0.21, w - 0.8, 7).rotateZ(Math.PI / 2).translate(cx, y0 + y, 2.6), ...[-1, 1].map((k) => new THREE.CylinderGeometry(0.21, 0.21, 7.4, 7).rotateX(Math.PI / 2).translate(cx + k * (w / 2 - 0.5), y0 + y, -0.9)));
  logs.push(box(w - 1.2, wall, 6.8, cx, y0 + wall / 2, -1));
  const a = Math.atan2(H1 - wall, 4.6), L = Math.hypot(H1 - wall, 4.6);
  for (const k of [-1, 1]) for (let i = 0; i < 9; i++) roof.push(new THREE.BoxGeometry(w, 0.09, L / 9 + 0.12).rotateX(k * (a + 0.05)).translate(cx, s.y1 - 0.08 - (i + 0.5) / 9 * (H1 - wall), -1 + k * ((i + 0.5) / 9) * 4.6));
  const add = (q: THREE.BufferGeometry[], c: number) => { const m = new THREE.Mesh(mergeGeometries(q)!, plain(c, 0.9)); m.castShadow = m.receiveShadow = true; g.add(m); };
  add(logs, 0x5b4632); add(roof, 0x4c4a44);
  add([box(1.1, 1.9, 0.1, cx - 1.8, y0 + 0.95, 2.86), box(1.1, 0.8, 0.1, cx + 1.6, y0 + 1.45, 2.86)], 0x17130f);
  add([box(0.12, 0.9, 0.14, cx + 1.6, y0 + 1.45, 2.9), new THREE.BoxGeometry(1.5, 0.12, 0.08).rotateZ(0.5).translate(cx + 1.6, y0 + 1.45, 2.95)], 0x8a7152);
  return g;
}
/** Abgestorbener Baum: so breit wie seine Kollision, damit man ihm im Dunkeln ansieht, was er kann */
export function snag(s: Solid) {
  const r = rng(Math.floor(s.seed * 99991) + 3), cx = (s.x0 + s.x1) / 2, h = s.y1 - s.y0, q: THREE.BufferGeometry[] = [];
  const t = new THREE.CylinderGeometry(0.17, 0.62, h, 9, 12), p = t.attributes.position;
  for (let i = 0; i < p.count; i++) { const v = p.getY(i) / h + 0.5, n = 1 + (fbm2(p.getX(i) * 3 + v * 9, p.getZ(i) * 3, 5, 2) - 0.5) * 0.5; p.setXYZ(i, p.getX(i) * n + Math.sin(v * 5 + s.seed * 9) * 0.12, p.getY(i), p.getZ(i) * n); }
  q.push(t.translate(cx, s.y0 + h / 2, 0));
  for (let i = 0; i < 17; i++) {
    const y = s.y0 + h * (0.3 + 0.68 * (i / 17)), a = r() * 6.28, l = (1 - i / 24) * (1.1 + r() * 1.7);
    // Äste ragen vor allem nach hinten und vorn; seitlich bleiben sie kurz wie der Kollisionsquader
    const b = new THREE.CylinderGeometry(0.025, 0.08, l, 5).translate(0, l / 2, 0).rotateX(1.15 + r() * 0.5).rotateY(a);
    b.scale(0.45, 1, 1); q.push(b.translate(cx, y, 0));
  }
  const m = new THREE.Mesh(mergeGeometries(q)!, plain(0x8d8172, 0.95)); m.castShadow = m.receiveShadow = true;
  return m;
}

interface Item { c: Clue; root: THREE.Group; light?: THREE.Sprite; eyes?: THREE.Sprite[]; body?: THREE.Object3D; x0: number }

/** Spuren, falsche Fährten und die fernen Dörfer der Nachtsuche. Liest nur aus der Simulation. */
export class SearchScene {
  readonly group = new THREE.Group();
  private items: Item[] = [];
  /** Leuchtrakete am Himmel: Ort und Helligkeit, damit das Bild sie als Licht nutzen kann */
  readonly flare = { x: 0, y: 0, z: -12, k: 0 };
  private rocket = glow(0xff4a30, 1);

  constructor(private sim: Sim, private terrain: Terrain) {
    this.villages();
    for (const c of sim.clues()) this.items.push(this.item(c));
    this.rocket.visible = false; this.rocket.renderOrder = 17; this.group.add(this.rocket);
  }
  private mesh(g: THREE.BufferGeometry[], c: number, p: THREE.Object3D, o: THREE.MeshStandardMaterialParameters = {}) {
    const m = new THREE.Mesh(mergeGeometries(g.map((q) => (q.index ? q.toNonIndexed() : q)))!, plain(c, 0.85, 0, o)); m.castShadow = m.receiveShadow = true; p.add(m); return m;
  }
  private item(c: Clue): Item {
    const root = new THREE.Group(), it: Item = { c, root, x0: c.x }, y = this.sim.ground(c.x), z = c.kind === Q.Tent || c.kind === Q.Camp ? -2.4 : 0;
    root.position.set(c.x, c.y, z); this.group.add(root);
    const tilt = Math.atan(this.sim.ground(c.x + 1) - y);
    const tent = (col: number, flat: number) => {
      const g = new THREE.BufferGeometry(), L = 1.7, W = 1.25, h = 1.55 * flat;
      g.setAttribute('position', new THREE.Float32BufferAttribute([-L, 0, W, L, 0, W, L * 0.8, h, 0, -L, 0, W, L * 0.8, h, 0, -L * 0.7, h * 0.8, 0, L, 0, -W, -L, 0, -W, -L * 0.7, h * 0.8, 0, L, 0, -W, -L * 0.7, h * 0.8, 0, L * 0.8, h, 0, L, 0, W, L, 0, -W, L * 0.8, h, 0, -L, 0, -W, -L, 0, W, -L * 0.7, h * 0.8, 0], 3));
      g.computeVertexNormals(); const m = this.mesh([g], col, root, { side: THREE.DoubleSide }); m.rotation.z = tilt;
    };
    switch (c.kind) {
      case Q.Torch: it.light = glow(0xfff0c8, 1.2); it.light.position.set(0.45, 1.3, 1.1); break;
      case Q.Vest: it.light = glow(0xdcffe0, 1); it.light.position.set(0, 1.4, 1.0); break;
      case Q.Fire:
        this.mesh([0, 1, 2, 3].map((i) => new THREE.CylinderGeometry(0.07, 0.09, 1.0, 6).rotateZ(1.25).rotateY(i * 1.6).translate(0, 0.16, 0)), 0x2a1a10, root);
        it.light = glow(0xff8a32, 5); it.light.position.set(0, 0.6, 0.5); break;
      case Q.Tent: tent(0xe0701c, 1); break;
      case Q.Camp: tent(0x4f5a4c, 0.45); this.mesh([0, 1, 2, 3, 4, 5].map((i) => new THREE.IcosahedronGeometry(0.2).translate(3 + Math.cos(i) * 0.6, 0.1, 1 + Math.sin(i) * 0.6)), 0x55524c, root); break;
      case Q.Pack:
        this.mesh([new THREE.CapsuleGeometry(0.32, 0.5, 4, 10).rotateZ(1.2).translate(0, 0.34, 0.6), new THREE.CapsuleGeometry(0.16, 0.2, 3, 8).translate(0.2, 0.6, 0.85)], 0xc92f2a, root);
        this.mesh([new THREE.CylinderGeometry(0.14, 0.14, 0.95, 10).rotateX(1.57).translate(-0.62, 0.2, 0.7)], 0x3f78b8, root); break;
      case Q.Prints: {
        // Tritte im feuchten Boden, abwechselnd links und rechts, vom Rand der Spielebene aus gut zu sehen
        const g: THREE.BufferGeometry[] = [];
        for (let i = -9; i < 10; i++) { const x = i * 0.95, gy = this.sim.ground(c.x + x) - c.y + 0.04, k = Math.atan(this.sim.ground(c.x + x + 1) - this.sim.ground(c.x + x)); g.push(new THREE.CircleGeometry(0.4, 10).rotateX(-Math.PI / 2).scale(1.25, 1, 0.75).rotateZ(k).translate(x, gy, i % 2 ? 1.1 : 2.5)); }
        const m = this.mesh(g, 0x0d0a07, root, { transparent: true, opacity: 0.9 }); m.castShadow = false; break;
      }
      case Q.Branch: {
        const r = rng(Math.floor(c.x * 77) + 5), g: THREE.BufferGeometry[] = [new THREE.CylinderGeometry(0.1, 0.14, 1.3, 7).translate(-c.dir * 0.8, 0.6, 0.3), new THREE.CylinderGeometry(0.05, 0.1, 3.2, 7).translate(0, 1.6, 0).rotateZ(-c.dir * 1.35).translate(-c.dir * 0.8, 1.2, 0.3)];
        for (let i = 0; i < 9; i++) g.push(new THREE.CylinderGeometry(0.02, 0.05, 1.1, 5).rotateZ(1.57 + (r() - 0.5) * 0.7).rotateY(r() * 3).translate(c.dir * (r() * 3 - 0.4), 0.15 + r() * 0.3, r() * 1.8 - 0.4));
        this.mesh(g, 0xa98a63, root); break;
      }
      case Q.Deer: {
        const b = (it.body = new THREE.Group()), leg = (x: number, q: number) => new THREE.CylinderGeometry(0.045, 0.05, 0.95, 6).translate(x, 0.47, q);
        this.mesh([new THREE.CapsuleGeometry(0.3, 0.95, 4, 10).rotateZ(1.57).translate(0, 1.15, 0), leg(0.5, 0.14), leg(0.42, -0.14), leg(-0.5, 0.14), leg(-0.44, -0.14), new THREE.CapsuleGeometry(0.13, 0.6, 3, 8).rotateZ(-0.6).translate(0.75, 1.6, 0),
          new THREE.CapsuleGeometry(0.13, 0.26, 3, 8).rotateZ(1.3).translate(1.05, 1.98, 0), new THREE.ConeGeometry(0.07, 0.3, 5).translate(0.9, 2.2, 0.12), new THREE.ConeGeometry(0.07, 0.3, 5).translate(0.9, 2.2, -0.12)], 0x7a5638, b);
        root.add(b); it.eyes = [0, 1].map((i) => { const e = glow(0xb8ff9a, 0.5); e.position.set(1.12 - i * 0.2, 2.04, 0.24); b.add(e); return e; }); b.scale.set(c.dir, 1, 1);
        break;
      }
      case Q.Crow:
        this.mesh([box(0.12, 2.4, 0.12, 0, 1.2, 0.3), box(1.9, 0.1, 0.1, 0, 1.65, 0.3)], 0x6a5236, root);
        this.mesh([new THREE.CylinderGeometry(0.28, 0.5, 1.1, 9).translate(0, 1.3, 0.3), new THREE.CylinderGeometry(0.1, 0.13, 0.8, 7).rotateZ(1.57).translate(0.55, 1.65, 0.3), new THREE.CylinderGeometry(0.1, 0.13, 0.8, 7).rotateZ(1.57).translate(-0.55, 1.65, 0.3)], 0x9c4a2a, root);
        this.mesh([new THREE.SphereGeometry(0.2, 10, 8).translate(0, 2.1, 0.3), new THREE.CylinderGeometry(0.38, 0.38, 0.04, 14).translate(0, 2.22, 0.3), new THREE.CylinderGeometry(0.16, 0.2, 0.24, 12).translate(0, 2.34, 0.3)], 0xb89a5a, root);
        it.light = glow(0xfff0d0, 0.6); it.light.position.set(0, 1.4, 0.9); break;
    }
    if (it.light) root.add(it.light);
    return it;
  }

  /** Zwei Dörfer am fernen Hang: warme Fenster und Laternen, die durch den Dunst schimmern */
  private villages() {
    const r = rng(4177), t = this.terrain, pos: number[] = [], col: number[] = [], x1 = this.sim.cur[H.x1], c = new THREE.Color();
    for (const [vx, vz, n, s] of [[x1 * 0.2, -215, 60, 46], [x1 * 0.6, -240, 80, 60], [x1 * 0.95, -300, 44, 44]]) for (let i = 0; i < n; i++) {
      const x = vx + (r() + r() - 1) * s, z = vz + (r() + r() - 1) * 34, y = t.at(x, z) + 1.6 + r() * 4;
      pos.push(x, y, z); c.set(r() < 0.75 ? 0xffc070 : r() < 0.5 ? 0xfff0d8 : 0xff9a50).multiplyScalar(0.5 + r() * 0.9); col.push(c.r, c.g, c.b);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const p = new THREE.Points(g, new THREE.PointsMaterial({ map: glowTexture(), size: 13, vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }));
    p.frustumCulled = false; this.group.add(p);
  }

  /** Wie genau zeigt ein Scheinwerfer auf diese Stelle? 1 im Kegel, 0 weit daneben */
  private lit(x: number, y: number) {
    let k = 0;
    for (let i = 0; i < this.sim.cur[H.helis]; i++) {
      if (!this.sim.heli(i, C.light)) continue;
      const dx = x - this.sim.heli(i, C.x), dy = y - this.sim.heli(i, C.y), d = Math.hypot(dx, dy);
      let a = Math.atan2(dy, dx) - this.sim.heli(i, C.beam); a = Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
      k = Math.max(k, Math.max(0, 1 - a / 0.5) ** 2 * Math.min(1, 40 / (d + 1)) * (d < 70 ? 1 : 0));
    }
    return k;
  }
  update(t: number) {
    const clues = this.sim.clues(); this.flare.k = 0; this.rocket.visible = false;
    this.items.forEach((it, i) => {
      const c = clues[i]; if (!c) return;
      const { root, light } = it, near = c.kind === Q.Torch || c.kind === Q.Vest || c.kind === Q.Crow || c.kind === Q.Deer ? this.lit(c.x, c.y + 1.4) : 0;
      if (c.kind === Q.Torch && light) { root.position.set(c.x, c.y, 0); const p = (t * 0.55 + i * 0.37) % 1; light.visible = !c.on; light.scale.setScalar(p < 0.2 || (p > 0.3 && p < 0.42) ? 2.1 : 0.35); }
      if (c.kind === Q.Vest && light) { root.position.set(c.x, c.y, 0); light.visible = near > 0.02 && !c.on; light.scale.setScalar((0.5 + 4.5 * near) * (0.75 + 0.25 * Math.sin(t * 23))); }
      if (c.kind === Q.Fire && light) light.scale.setScalar(4.6 + Math.sin(t * 9 + i) * 0.7 + Math.sin(t * 23) * 0.4);
      if (c.kind === Q.Crow && light) { light.visible = near > 0.02; light.scale.setScalar(0.3 + 1.6 * near); }
      if (it.eyes) {
        // Ertappt: Das Reh springt davon
        const run = c.on ? c.t : 0, x = c.x + c.dir * run * 11; root.visible = run < 5;
        root.position.set(x, this.sim.ground(x) + (c.on ? Math.abs(Math.sin(run * 6)) * 0.9 : 0), -run * 2.5);
        for (const e of it.eyes) { e.visible = near > 0.015 && !c.on; e.scale.setScalar(0.25 + 0.4 * near); }
      }
      if (c.kind === Q.Flare && c.on && c.t < 11) {
        const up = 62 * (1 - Math.exp(-c.t * 1.5)) - Math.max(0, c.t - 2) * 2.4, f = this.flare;
        f.x = c.x + c.t * 0.8; f.y = c.y + 2 + up; f.k = Math.min(1, c.t * 3) * Math.min(1, (11 - c.t) / 2.5);
        this.rocket.visible = true; this.rocket.position.set(f.x, f.y, -3); this.rocket.scale.setScalar((9 + Math.sin(t * 31) * 1.2) * f.k + 0.01);
      }
    });
  }
}
