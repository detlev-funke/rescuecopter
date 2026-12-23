import * as THREE from 'three';
import { Kind, St } from '../sim';
import { plain } from './materials';

const S = 1.22; // etwas größer als echt, damit man sie auf dem Handy sieht
const skin = [0xd9a07a, 0x8d5a3c, 0xf0c4a0, 0xb97d56];
const coats = [0xff7a1a, 0xf4d21f, 0xe8407a, 0x2fb6e8, 0xf2f2f2, 0x9be23a];

const limb = (len: number, r: number) => new THREE.CapsuleGeometry(r, len, 3, 8).translate(0, -len / 2, 0);
const G = {
  torso: new THREE.CapsuleGeometry(0.19, 0.42, 4, 10).scale(1, 1, 0.8), head: new THREE.SphereGeometry(0.15, 14, 10),
  helmet: new THREE.SphereGeometry(0.18, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.6), arm: limb(0.5, 0.06), leg: limb(0.66, 0.08),
  chute: new THREE.SphereGeometry(2.3, 20, 8, 0, Math.PI * 2, 0, 1.25), ring: new THREE.TorusGeometry(0.42, 0.09, 8, 20).rotateX(Math.PI / 2), lines: new THREE.BufferGeometry(),
};
{ const p: number[] = []; for (let k = 0; k < 8; k++) { const a = (k / 8) * 6.28; p.push(0, 1.4 - 4, 0, Math.cos(a) * 2.18, 0.72, Math.sin(a) * 2.18); } G.lines.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); }
const mLine = new THREE.LineBasicMaterial({ color: 0xdddddd });
const mats = new Map<number, THREE.Material>();
const mat = (c: number) => mats.get(c) ?? (mats.set(c, plain(c, 0.75)), mats.get(c)!);

class Figure {
  root = new THREE.Group();
  private body = new THREE.Group();
  private aL: THREE.Mesh; private aR: THREE.Mesh; private lL: THREE.Mesh; private lR: THREE.Mesh;
  private chute: THREE.Mesh;
  private ring: THREE.Mesh;
  constructor(i: number, kind: number, dark: boolean) {
    const coat = kind === Kind.Troop ? 0x39422f : kind === Kind.Runner ? 0xff4a1c : coats[(i * 7) % coats.length];
    const legs = kind === Kind.Troop ? 0x2c3326 : kind === Kind.Runner ? 0x23272e : 0x2b3240;
    const mk = (g: THREE.BufferGeometry, m: THREE.Material, y: number, z = 0) => {
      const o = new THREE.Mesh(g, m); o.position.set(0, y, z); o.castShadow = true; this.body.add(o); return o;
    };
    const cm = dark && kind !== Kind.Troop ? plain(coat, 0.7, 0, { emissive: coat, emissiveIntensity: 0.25 }) : mat(coat);
    mk(G.torso, cm, 1.08);
    mk(G.head, mat(skin[(i * 5) % skin.length]), 1.62);
    if (kind !== Kind.Civil) mk(G.helmet, mat(kind === Kind.Troop ? 0x2b3127 : 0xf6f4ee), 1.64);
    this.aL = mk(G.arm, cm, 1.36, 0.24); this.aR = mk(G.arm, cm, 1.36, -0.24);
    this.lL = mk(G.leg, mat(legs), 0.74, 0.1); this.lR = mk(G.leg, mat(legs), 0.74, -0.1);
    this.chute = new THREE.Mesh(G.chute, plain(0xff6a2a, 0.8, 0, { side: THREE.DoubleSide }));
    this.chute.position.y = 4; this.chute.scale.y = 0.7;
    this.chute.add(new THREE.LineSegments(G.lines, mLine));
    this.ring = new THREE.Mesh(G.ring, plain(0xff5a1f, 0.6));
    this.ring.position.y = 1.05;
    this.root.add(this.body, this.chute, this.ring);
    this.root.scale.setScalar(S);
  }
  pose(st: number, vx: number, vy: number, face: number, t: number, z: number, x: number, y: number) {
    const { aL, aR, lL, lR, body } = this;
    this.root.position.set(x, y, z);
    this.chute.visible = st === St.Chute;
    this.ring.visible = st === St.Hang;
    body.rotation.set(0, face > 0 ? 0 : Math.PI, 0);
    body.position.y = 0;
    const run = Math.min(1, Math.abs(vx) / 3), ph = t * (8 + Math.abs(vx) * 0.9);
    if (st === St.Hang) {
      const k = Math.sin(t * 3) * 0.16;
      aL.rotation.z = 2.8; aR.rotation.z = 2.7; lL.rotation.z = 0.25 + k; lR.rotation.z = -0.1 - k;
    } else if (st === St.Chute) {
      aL.rotation.z = 2.6; aR.rotation.z = -2.6; lL.rotation.z = 0.2; lR.rotation.z = -0.2;
    } else if (st === St.Hurt) {
      body.rotation.z = Math.PI / 2; body.position.y = 0.2;
      aL.rotation.z = 2.4 + Math.sin(t * 4) * 0.4; aR.rotation.z = 0.2; lL.rotation.z = 0.35; lR.rotation.z = 0;
    } else if (st === St.Lost && run <= 0.15) {
      // Vermisst: kauert erschöpft am Boden und winkt noch nicht
      body.rotation.y = face > 0 ? -0.5 : Math.PI + 0.5; body.position.y = -0.62;
      aL.rotation.z = 0.9; aR.rotation.z = 0.8; lL.rotation.z = 1.75; lR.rotation.z = 1.5 + Math.sin(t * 1.3) * 0.05;
    } else if (Math.abs(vy) > 1.5) {
      aL.rotation.z = 2.2; aR.rotation.z = -1.2; lL.rotation.z = 0.8; lR.rotation.z = -0.5;
    } else if (run > 0.15) {
      const s = Math.sin(ph) * run;
      aL.rotation.z = s * 0.9; aR.rotation.z = -s * 0.9; lL.rotation.z = -s * 0.85; lR.rotation.z = s * 0.85;
      body.position.y = Math.abs(Math.cos(ph)) * 0.07 * run;
    } else {
      // winken
      const w = Math.sin(t * 7) * 0.45;
      body.rotation.y = -Math.PI / 2 + Math.sin(t * 0.7) * 0.4;
      aL.rotation.set(-2.65 - w, 0, 0); aR.rotation.set(2.65 - w, 0, 0); lL.rotation.z = 0; lR.rotation.z = 0;
      body.position.y = Math.max(0, Math.sin(t * 7)) * 0.06;
      return;
    }
    aL.rotation.x = aR.rotation.x = 0; aL.rotation.y = aR.rotation.y = 0;
  }
}

export class Crowd {
  readonly group = new THREE.Group();
  private figs: Figure[] = []; private key = '';
  reset(kinds: number[], dark: boolean) {
    const key = `${dark}${kinds}`; if (key === this.key) return;
    this.key = key;
    this.group.clear();
    this.figs = kinds.map((k, i) => { const f = new Figure(i, k, dark); this.group.add(f.root); return f; });
  }
  update(i: number, st: number, x: number, y: number, vx: number, vy: number, face: number, t: number) {
    const f = this.figs[i];
    if (!f) return;
    f.root.visible = st !== St.Aboard && st !== St.Gone && st !== St.Hidden;
    if (f.root.visible) f.pose(st, vx, vy, face, t, st === St.Hang ? 0 : st === St.Walk || st === St.Deploy ? 1.4 : 0.6, x, y);
  }
}
