import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { plain } from './materials';
import { sideUV, wear, weather } from './damage';

export interface Livery { base: string; stripe: string; low: string; text: string; ink: string; word: string }
export const LIVERIES: Livery[] = [
  { base: '#d8231c', stripe: '#f6f4ee', low: '#b01712', text: 'RETTUNG', ink: '#ffffff', word: 'SAR 1' },
  { base: '#f2f1ea', stripe: '#d8231c', low: '#cfcfc6', text: 'BERGWACHT', ink: '#c3201a', word: 'SAR 2' },
  { base: '#66715a', stripe: '#4c5642', low: '#424a3a', text: 'KSK 04', ink: '#e2e6d2', word: '' },
];

type Ring = [x: number, yc: number, up: number, down: number, w: number, n: number];
const BODY: Ring[] = [
  [2.62, -0.42, 0.03, 0.03, 0.04, 2], [2.5, -0.41, 0.2, 0.18, 0.3, 2], [2.2, -0.38, 0.44, 0.34, 0.58, 2.1], [1.75, -0.32, 0.76, 0.48, 0.82, 2.3],
  [1.2, -0.25, 1.04, 0.62, 0.98, 2.5], [0.5, -0.18, 1.18, 0.74, 1.06, 2.8], [-0.4, -0.15, 1.18, 0.78, 1.06, 2.8], [-1.1, -0.05, 1.08, 0.74, 0.98, 2.6],
  [-1.7, 0.14, 0.84, 0.62, 0.74, 2.4], [-2.2, 0.32, 0.56, 0.46, 0.46, 2.2], [-2.8, 0.44, 0.34, 0.32, 0.29, 2], [-3.8, 0.55, 0.25, 0.24, 0.21, 2],
  [-4.7, 0.64, 0.2, 0.2, 0.16, 2], [-4.9, 0.65, 0.03, 0.03, 0.03, 2],
];
const COWL: Ring[] = [
  [0.85, 0.98, 0.04, 0.1, 0.1, 2], [0.6, 1.0, 0.26, 0.2, 0.42, 2.3], [0.1, 1.02, 0.42, 0.3, 0.62, 2.6], [-0.7, 1.02, 0.4, 0.4, 0.6, 2.6],
  [-1.4, 0.92, 0.34, 0.4, 0.46, 2.3], [-1.9, 0.8, 0.2, 0.3, 0.26, 2], [-2.1, 0.75, 0.04, 0.1, 0.06, 2],
];

function loft(rings: Ring[], seg = 28, sub = 4) {
  const cr = (a: number, b: number, c: number, d: number, t: number) =>
    0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
  const rows: Ring[] = [];
  for (let i = 0; i < rings.length - 1; i++) for (let s = 0; s < sub; s++) {
    const p = [rings[Math.max(0, i - 1)], rings[i], rings[i + 1], rings[Math.min(rings.length - 1, i + 2)]];
    const r = p[0].map((_, k) => cr(p[0][k], p[1][k], p[2][k], p[3][k], s / sub)) as Ring;
    for (const k of [2, 3, 4]) r[k] = Math.max(0.01, r[k]);
    r[0] = p[1][0] + (p[2][0] - p[1][0]) * (s / sub);
    rows.push(r);
  }
  rows.push(rings[rings.length - 1]);
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (const [x, yc, up, dn, w, n] of rows) for (let j = 0; j <= seg; j++) {
    const a = (j / seg) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), e = 2 / n;
    const z = Math.sign(c) * Math.abs(c) ** e * w, y = yc + Math.sign(s) * Math.abs(s) ** e * (s > 0 ? up : dn);
    pos.push(x, y, z);
    uv.push((x + 5) / 8, (y + 1.2) / 3);
  }
  const m = seg + 1;
  for (let i = 0; i < rows.length - 1; i++) for (let j = 0; j < seg; j++) {
    const a = i * m + j, b = a + 1, c = a + m, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Lackierung als Seitenansicht gemalt: Farbe plus Rauheit/Metall-Karte. */
function paint(l: Livery) {
  const W = 1600, Hh = 600;
  const mk = () => { const c = document.createElement('canvas'); c.width = W; c.height = Hh; return c; };
  const X = (x: number) => ((x + 5) / 8) * W, Y = (y: number) => Hh - ((y + 1.2) / 3) * Hh;
  const col = mk(), orm = mk();
  const c = col.getContext('2d')!, o = orm.getContext('2d')!;
  const poly = (g: CanvasRenderingContext2D, p: number[][], fill: string) => {
    g.beginPath(); p.forEach(([x, y], i) => (i ? g.lineTo(X(x), Y(y)) : g.moveTo(X(x), Y(y)))); g.closePath(); g.fillStyle = fill; g.fill();
  };
  c.fillStyle = l.base; c.fillRect(0, 0, W, Hh);
  o.fillStyle = 'rgb(0,82,0)'; o.fillRect(0, 0, W, Hh);
  // unterer Rumpf und geschwungener Streifen
  poly(c, [[-5, -1.2], [3, -1.2], [3, -0.62], [1.2, -0.62], [-0.6, -0.5], [-2, -0.05], [-5, 0.45]], l.low);
  poly(c, [[3, -0.6], [1.2, -0.6], [-0.6, -0.48], [-2, -0.02], [-5, 0.5], [-5, 0.64], [-1.9, 0.2], [-0.5, -0.3], [1.2, -0.42], [3, -0.42]], l.stripe);
  // Verglasung
  const glass = (p: number[][]) => {
    c.save(); c.lineJoin = 'round'; c.lineWidth = 12; c.strokeStyle = '#15181b';
    c.beginPath(); p.forEach(([x, y], i) => (i ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y)))); c.closePath(); c.stroke();
    const g = c.createLinearGradient(0, Y(0.8), 0, Y(-0.5)); g.addColorStop(0, '#22323d'); g.addColorStop(1, '#0b1116'); c.fillStyle = g; c.fill(); c.restore();
    poly(o, p, 'rgb(0,14,120)');
  };
  glass([[3, -0.24], [3, 1.5], [1.16, 1.5], [1.12, 0.62], [1.42, 0.45], [1.55, -0.24]]);
  glass([[1.02, 0.68], [0.36, 0.72], [0.36, -0.16], [1.4, -0.16], [1.32, 0.36]]);
  glass([[0.2, 0.72], [-0.62, 0.72], [-0.62, 0.02], [0.2, 0.02]]);
  glass([[-0.78, 0.70], [-1.36, 0.62], [-1.5, 0.12], [-0.78, 0.04]]);
  // Türen, Nieten, Blechstöße
  c.strokeStyle = 'rgba(0,0,0,.42)'; c.lineWidth = 3;
  c.strokeRect(X(-0.7), Y(0.82), X(0.28) - X(-0.7), Y(-0.72) - Y(0.82));
  c.strokeRect(X(0.3), Y(0.82), X(1.45) - X(0.3), Y(-0.66) - Y(0.82));
  for (const x of [-1.75, -2.4, -3.2, -4.1]) { c.beginPath(); c.moveTo(X(x), 0); c.lineTo(X(x), Hh); c.stroke(); }
  c.fillStyle = 'rgba(0,0,0,.28)';
  for (let x = -4.8; x < 1.4; x += 0.11) { c.fillRect(X(x), Y(0.93), 2, 2); c.fillRect(X(x), Y(-0.78), 2, 2); }
  c.fillStyle = '#d9d9d2'; c.fillRect(X(-0.55), Y(-0.1), 34, 7); c.fillRect(X(0.42), Y(-0.26), 34, 7);
  // Ruß hinter dem Auspuff
  const soot = c.createLinearGradient(X(-1.2), 0, X(-3.4), 0); soot.addColorStop(0, 'rgba(20,18,16,.5)'); soot.addColorStop(1, 'rgba(20,18,16,0)');
  c.fillStyle = soot; c.fillRect(X(-3.4), Y(1.6), X(-1.2) - X(-3.4), Y(0.72) - Y(1.6));
  const t = (k: HTMLCanvasElement, srgb: boolean) => {
    const x = new THREE.CanvasTexture(k); x.anisotropy = 8; if (srgb) x.colorSpace = THREE.SRGBColorSpace; return x;
  };
  return { map: t(col, true), orm: t(orm, false) };
}

function label(text: string, color: string, w: number, h: number) {
  const c = document.createElement('canvas'); c.width = 512; c.height = Math.round((512 * h) / w);
  const g = c.getContext('2d')!;
  g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle';
  let s = c.height * 0.95; g.font = `700 ${s}px "Barlow Condensed", sans-serif`;
  s *= Math.min(1, 490 / g.measureText(text).width); g.font = `700 ${s}px "Barlow Condensed", sans-serif`;
  g.fillText(text, 256, c.height * 0.54);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h),
    new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.4, polygonOffset: true, polygonOffsetFactor: -2 }));
}

const tube = (pts: number[][], r: number) =>
  new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...(p as [number, number, number])))), 20, r, 7);
const at = (g: THREE.BufferGeometry, x: number, y: number, z: number) => g.translate(x, y, z);

let glowTex: THREE.Texture | null = null;
export function glowTexture() {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!, r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.18, 'rgba(255,255,255,.55)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  return (glowTex = new THREE.CanvasTexture(c));
}
export function glow(color: number, size: number) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
  s.scale.setScalar(size);
  return s;
}

/** Aufstandspunkte der Kufen und tiefstes Einknicken, wie in sim/src/heli.rs und damage.rs */
export const SKID_X = 1.55, SKID_Y = -1.75, LEG = 0.42;
/** Hier bricht der Heckausleger */
const BREAK_X = -3.5, BREAK_Y = 0.53;
/** Bauteile: 1 heil .. 0 zerstört, dazu der Zustand als Ganzes */
export interface Parts { front: number; rear: number; rotor: number; tail: number; engine: number; cell: number; gone: boolean; lost: boolean; exploded: boolean; half: boolean; lies: boolean }
export const INTACT: Parts = { front: 1, rear: 1, rotor: 1, tail: 1, engine: 1, cell: 1, gone: false, lost: false, exploded: false, half: false, lies: false };

/** Ein Netz bei x teilen, ohne dass an der Naht eine Kante entsteht: beide Hälften behalten dieselben Normalen */
function cut(g: THREE.BufferGeometry, x: number) {
  const p = g.attributes.position, ix = g.index!.array, a: number[] = [], b: number[] = [];
  for (let i = 0; i < ix.length; i += 3) { const m = (p.getX(ix[i]) + p.getX(ix[i + 1]) + p.getX(ix[i + 2])) / 3; (m > x ? a : b).push(ix[i], ix[i + 1], ix[i + 2]); }
  return [a, b].map((k) => { const q = new THREE.BufferGeometry(); for (const n of ['position', 'normal', 'uv']) q.setAttribute(n, g.attributes[n]); q.setIndex(k); return q; });
}

export class Helicopter {
  readonly root = new THREE.Group();
  readonly spot: THREE.SpotLight;
  get body(): THREE.Object3D { return this.yawG; }
  /** Heckteil wieder ansetzen */
  attachTail() { this.yawG.add(this.tail); this.tail.position.set(BREAK_X, BREAK_Y, 0); this.tail.rotation.set(0, 0, 0); }
  private yawG = new THREE.Group();
  private rotor = new THREE.Group();
  private fan: THREE.Mesh;
  private disc: THREE.Mesh;
  /** Rotorblätter heil, angeschlagen, gestutzt, Stummel */
  private blades: THREE.Mesh[] = [];
  private beacon = glow(0xff3020, 2.2);
  private strobe = glow(0xffffff, 2.6);
  private cone: THREE.Mesh;
  private angle = 0;
  private lamps: THREE.Sprite[] = [];
  /** Kufengestell heil, verbogen, gebrochen */
  private skids: THREE.Mesh[] = [];
  private legs = new THREE.Group();
  /** Heckteil ab der Bruchstelle, kippt ab oder fällt weg */
  readonly tail = new THREE.Group();
  private stump: THREE.Object3D;
  private panel: THREE.Mesh; private hole: THREE.Mesh;
  private wearBody = wear(); private wearTail = wear();
  private droop = 0; private roll = 0; private sway = 0;

  constructor(l: Livery, night: boolean, shadowSpot = false) {
    const { map, orm } = paint(l);
    const skinOf = (w = this.wearBody) => weather(new THREE.MeshStandardMaterial({ map, roughnessMap: orm, metalnessMap: orm, roughness: 1, metalness: 1, envMapIntensity: 1.7 }), w);
    const dark = plain(0x1b1d20, 0.55, 0.4), metal = plain(0x9aa0a6, 0.35, 0.85);
    const add = (g: THREE.BufferGeometry, m: THREE.Material, p: THREE.Object3D = this.yawG) => {
      const o = new THREE.Mesh(g, m); o.castShadow = true; o.receiveShadow = true; p.add(o); return o;
    };
    const [hull, boom] = cut(loft(BODY), BREAK_X);
    this.tail.position.set(BREAK_X, BREAK_Y, 0);
    const hung = new THREE.Group(); hung.position.set(-BREAK_X, -BREAK_Y, 0); this.tail.add(hung); this.yawG.add(this.tail);
    add(hull, skinOf());
    add(boom, skinOf(this.wearTail), hung);
    add(loft(COWL, 20), weather(new THREE.MeshStandardMaterial({ color: l.base, roughness: 0.38, envMapIntensity: 1.5 }), this.wearBody));
    // Bruchstelle: gezackter Spantring, steckt im heilen Ausleger
    const torn = new THREE.CylinderGeometry(0.19, 0.2, 0.34, 14, 2, true).rotateZ(Math.PI / 2), tp = torn.attributes.position;
    for (let i = 0; i < tp.count; i++) if (tp.getX(i) < -0.1) tp.setX(i, tp.getX(i) + Math.sin(i * 2.7) * 0.14);
    this.stump = add(torn.translate(BREAK_X + 0.1, BREAK_Y, 0), plain(0x15120f, 0.9, 0.2, { side: THREE.DoubleSide }));

    // Leitwerk mit gekapseltem Heckrotor
    const fin = new THREE.Shape();
    fin.moveTo(-4.35, 0.62); fin.lineTo(-4.62, 1.15); fin.lineTo(-5.12, 2.02); fin.lineTo(-5.5, 2.02); fin.lineTo(-5.32, 1.15);
    fin.absarc(-4.9, 0.66, 0.62, 0.9 * Math.PI, 1.95 * Math.PI, false); fin.lineTo(-4.35, 0.62);
    const hole = new THREE.Path(); hole.absarc(-4.9, 0.66, 0.46, 0, Math.PI * 2, true); fin.holes.push(hole);
    const finG = new THREE.ExtrudeGeometry(fin, { depth: 0.16, bevelEnabled: true, bevelSize: 0.04, bevelThickness: 0.05, bevelSegments: 2, curveSegments: 24 });
    at(finG, 0, 0, -0.08);
    add(sideUV(finG), weather(new THREE.MeshStandardMaterial({ color: l.stripe, roughness: 0.42 }), this.wearTail), hung);
    const fb: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 9; i++) fb.push(new THREE.BoxGeometry(0.07, 0.44, 0.03).translate(0, 0.22, 0).rotateY(0.5).rotateZ((i / 9) * Math.PI * 2));
    fb.push(new THREE.CylinderGeometry(0.1, 0.1, 0.16, 12).rotateX(Math.PI / 2));
    this.fan = add(mergeGeometries(fb.map((g) => g.toNonIndexed()))!, dark, hung);
    this.fan.position.set(-4.9, 0.66, 0);
    add(mergeGeometries([
      new THREE.BoxGeometry(0.5, 0.05, 2.1).translate(-3.75, 0.62, 0),
      new THREE.BoxGeometry(0.46, 0.34, 0.04).translate(-3.82, 0.66, 1.05),
      new THREE.BoxGeometry(0.46, 0.34, 0.04).translate(-3.82, 0.66, -1.05),
    ])!, new THREE.MeshStandardMaterial({ color: l.base, roughness: 0.42 }), hung);

    // Kufen
    const bow = (z: number, kink: number) => tube([[2.0 - kink * 0.25, -1.42 + kink * 0.5, z], [1.72, -1.66 + kink * 0.3, z * (1 + kink * 0.12)], [1.2, -1.69 + kink * 0.05, z * (1 + kink * 0.2)], [0, -1.69 - kink * 0.02, z], [-1.7, -1.69 + kink * 0.22, z * (1 + kink * 0.25)]], 0.06);
    const brace = (x: number, k: number) => tube([[x, -1.69, 1.12 * (1 + k * 0.2)], [x + k * 0.12, -1.3 + k * 0.14, 0.92 + k * 0.3], [x, -0.92, 0.4], [x, -0.92, -0.4], [x - k * 0.1, -1.3 + k * 0.1, -0.92 - k * 0.25], [x, -1.69, -1.12 * (1 + k * 0.15)]], 0.05);
    const gear = [
      [bow(1.12, 0), bow(-1.12, 0), brace(0.85, 0), brace(-0.85, 0)],
      [bow(1.12, 1), bow(-1.12, 0.5), brace(0.85, 1), brace(-0.85, 0.7)],
      // gebrochen: Auf der einen Seite fehlt die Kufe, die Streben ragen als Stummel heraus
      [bow(-1.12, 1), tube([[1.72, -1.5, 1.35], [1.2, -1.62, 1.4], [0.75, -1.6, 1.34]], 0.06), brace(0.85, 1), tube([[-0.85, -1.36, 1.0], [-0.85, -1.2, 0.86], [-0.85, -0.92, 0.4], [-0.85, -0.92, -0.4], [-0.85, -1.3, -1.1], [-0.85, -1.66, -1.3]], 0.05)],
    ];
    for (const g of gear) this.skids.push(add(mergeGeometries(g)!, dark, this.legs));
    this.yawG.add(this.legs);

    // Mast, Rotorkopf, Auspuff, Winde, Suchscheinwerfer
    add(mergeGeometries([
      at(new THREE.CylinderGeometry(0.09, 0.13, 0.55, 12), 0, 1.55, 0),
      at(new THREE.CylinderGeometry(0.24, 0.24, 0.1, 16), 0, 1.6, 0),
      at(new THREE.CylinderGeometry(0.13, 0.17, 0.5, 12).rotateZ(1.25), -1.75, 1.08, 0.3),
      at(new THREE.CylinderGeometry(0.13, 0.17, 0.5, 12).rotateZ(1.25), -1.75, 1.08, -0.3),
    ])!, metal);
    add(mergeGeometries([
      at(new THREE.CylinderGeometry(0.17, 0.17, 0.4, 14).rotateX(Math.PI / 2), 0, -0.98, 0),
      at(new THREE.BoxGeometry(0.5, 0.12, 0.5), 0, -0.88, 0),
      at(new THREE.SphereGeometry(0.17, 12, 8), 1.75, -0.86, 0),
    ])!, dark);

    // Hauptrotor, dazu dieselben Blätter in drei Stufen gestutzt und ausgefranst
    const blade = new THREE.MeshStandardMaterial({ color: 0x24272a, roughness: 0.6, transparent: true });
    for (const cutTo of [[1, 1, 1, 1], [0.93, 1, 0.97, 1], [0.7, 0.96, 0.84, 1], [0.5, 0.78, 0.38, 0.66]]) {
      const bl: THREE.BufferGeometry[] = [];
      for (let i = 0; i < 4; i++) {
        const b = new THREE.BoxGeometry(4.95, 0.045, 0.3, 8, 1, 1), p = b.attributes.position, f = cutTo[i];
        for (let k = 0; k < p.count; k++) {
          const r = (p.getX(k) + 2.475) / 4.95, end = r > 0.99 && f < 1 ? Math.sin(k * 5.1) * 0.22 : 0;
          p.setX(k, r * 4.95 * f - 2.475 + end); p.setY(k, p.getY(k) + (r * f) ** 2 * 0.16 + end * 0.4);
        }
        b.translate(2.72, 0, 0).rotateY((i / 4) * Math.PI * 2);
        bl.push(b, new THREE.BoxGeometry(0.6, 0.1, 0.14).translate(0.3, 0, 0).rotateY((i / 4) * Math.PI * 2));
      }
      this.blades.push(add(mergeGeometries(bl)!, blade, this.rotor));
    }
    this.disc = new THREE.Mesh(new THREE.CircleGeometry(5.2, 64).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { k: { value: 0 }, a: { value: 0 }, d: { value: 0 }, c: { value: new THREE.Color(night ? 0x3a4450 : 0x20262b) } },
      vertexShader: 'varying vec2 p; void main(){ p = position.xz / 5.2; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `varying vec2 p; uniform float k, a, d; uniform vec3 c; void main(){ float r = length(p), t = atan(p.y, p.x) - a;
        float s = pow(0.5 + 0.5 * cos(t * 4.0), 5.0); s *= 1.0 - d * smoothstep(0.55, 0.75, r) * (0.5 + 0.5 * cos(t)); float e = (1.0 - d * 0.8) * smoothstep(0.93, 0.965, r) * smoothstep(1.0, 0.985, r);
        float al = k * (0.13 + 0.26 * s + 0.4 * e) * smoothstep(1.0, 0.985, r) * smoothstep(0.04, 0.14, r);
        gl_FragColor = vec4(mix(c, vec3(0.95, 0.8, 0.3), e * 0.75), al); #include <colorspace_fragment>
        }`.replace('; #include', ';\n#include'),
    }));
    this.disc.position.y = 0.1;
    this.disc.renderOrder = 5;
    this.rotor.position.y = 1.8;
    this.root.add(this.yawG);
    this.yawG.add(this.rotor, this.disc);
    this.disc.position.y = 1.88;

    for (const s of [1, -1]) {
      const a = label(l.text, l.ink, 1.75, 0.3); a.position.set(-2.62, 0.52, s * 0.42); a.rotation.y = s > 0 ? -0.13 : Math.PI + 0.13; this.yawG.add(a);
      if (l.word) { const b = label(l.word, l.ink, 0.66, 0.26); b.position.set(-0.2, -0.24, s * 1.075); if (s < 0) b.rotation.y = Math.PI; this.yawG.add(b); }
    }

    // Verkleidungsblech am Triebwerk, hängt nach einem schweren Treffer an einer Schraube
    this.panel = add(new THREE.BoxGeometry(0.56, 0.36, 0.025).translate(-0.06, -0.18, 0), new THREE.MeshStandardMaterial({ color: l.base, roughness: 0.42 }));
    this.panel.position.set(-0.62, 0.93, 0.66);
    // Dahinter klafft das Triebwerk
    this.hole = add(new THREE.BoxGeometry(0.56, 0.32, 0.06), dark); this.hole.position.set(-0.66, 1.1, 0.585); this.hole.rotation.x = -0.25;

    this.beacon.position.set(-1.0, 1.5, 0);
    this.strobe.position.set(-5.3, 2.1, 0);
    const red = glow(0xff2a1a, 0.8), green = glow(0x35ff6a, 0.8);
    red.position.set(0.3, -0.7, -1.15); green.position.set(0.3, -0.7, 1.15);
    this.yawG.add(this.beacon, red, green); hung.add(this.strobe); this.lamps = [red, green];

    this.spot = new THREE.SpotLight(0xfff1d6, (this.spotI = night ? 900 : 0), 90, 0.42, 0.65, 1.6);
    this.spot.position.set(1.8, -0.8, 0.2);
    this.spot.target.position.set(16, -8, -2);
    this.spot.castShadow = shadowSpot;
    this.yawG.add(this.spot, this.spot.target);
    this.cone = new THREE.Mesh(new THREE.ConeGeometry(4.2, 17, 28, 1, true).translate(0, -8.5, 0), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      vertexShader: 'varying float h; varying vec3 n, v; void main(){ h = -position.y / 17.0; n = normalize(normalMatrix * normal); vec4 m = modelViewMatrix * vec4(position,1.0); v = normalize(-m.xyz); gl_Position = projectionMatrix * m; }',
      fragmentShader: 'varying float h; varying vec3 n, v; void main(){ float f = pow(abs(dot(normalize(n), v)), 2.0); gl_FragColor = vec4(vec3(1.0,0.93,0.78) * f * pow(1.0 - h, 1.8) * 0.16, 1.0); }',
    }));
    this.cone.position.copy(this.spot.position);
    this.cone.rotation.z = Math.atan2(14.2, 7.2);
    this.cone.visible = night;
    this.yawG.add(this.cone);
  }

  /** Zustand der Bauteile zeigen. Alles liegt fertig bereit und wird nur ein- und ausgeblendet. */
  private wound(p: Parts, n: number, t: number, dt: number) {
    const pick = (a: THREE.Mesh[], k: number) => a.forEach((m, i) => { m.visible = i === k; });
    pick(this.blades, p.gone || p.exploded ? -1 : p.rotor > 0.93 ? 0 : p.rotor > 0.7 ? 1 : p.rotor > 0.4 ? 2 : 3);
    const low = Math.min(p.front, p.rear); pick(this.skids, low > 0.85 ? 0 : low > 0.15 ? 1 : 2);
    // Vom Ansatz hängt das Heck erst schief, dann wackelt es
    const sag = p.tail > 0.85 ? 0 : 0.04 + (0.85 - p.tail) * 0.42;
    this.droop += (sag - this.droop) * Math.min(1, dt * 6);
    this.tail.rotation.z = this.droop + (p.tail < 0.3 ? Math.sin(t * 7.3) * 0.03 * n : 0);
    this.panel.visible = this.hole.visible = p.engine < 0.6 || p.cell < 0.5;
    this.sway += dt * (3 + n * 6);
    this.panel.rotation.set(-0.7 + Math.sin(this.sway * 1.7) * 0.28 * n, 0, 0.4 + Math.sin(this.sway) * 0.2 * n);
    const w = this.wearBody.value, k = Math.min(1, dt * 4);
    w.x = Math.max(1 - p.cell, (1 - low) * 0.35, p.lost ? 0.75 : 0); w.y = Math.max(1 - p.engine, 0) * 0.9; w.z = p.exploded ? w.z + (1 - w.z) * k : 0;
    const v = this.wearTail.value; v.x = Math.max((1 - p.tail) * 0.9, w.x * 0.6); v.y = w.y * 0.5; v.z = w.z;
    // Ein verlorener Hubschrauber sackt auf die Seite; aufrecht gestrandet bleibt er stehen
    const lean = p.lies ? (p.exploded ? 0.5 : 1.2) : 0;
    this.roll = p.lost ? this.roll + (lean - this.roll) * Math.min(1, dt * 2.2) : 0;
    this.yawG.rotation.x = this.roll; this.yawG.position.y = Math.sin(this.roll) * 0.12;
  }

  private spotI = 0; private shown = true;
  /**
   * Nach dem Absturz ausblenden. Über Ebenen statt über visible: So bleibt das Scheinwerferlicht für den Renderer vorhanden.
   * Verschwände es, müsste er im Bild der Explosion alle beleuchteten Materialien neu übersetzen, und das ruckt.
   */
  show(v: boolean) {
    if (v === this.shown) return;
    this.shown = v; this.spot.intensity = v ? this.spotI : 0;
    this.root.traverse((o) => { if (!(o as THREE.Light).isLight) o.layers.set(v ? 0 : 1); });
  }
  /** Kufengestell federt ein: Anhebung vorn und hinten (in Blickrichtung), damit es auf dem Boden aufliegt */
  settle(front: number, rear: number) {
    this.legs.position.y = (front + rear) / 2;
    this.legs.rotation.z = Math.atan2(front - rear, 2 * SKID_X);
  }
  /** Lichter aus, Rotorscheibe weg: So liegt ein Wrack da */
  private dark() {
    this.spot.intensity = 0; this.cone.visible = false; this.beacon.visible = this.strobe.visible = false;
    for (const s of this.lamps) s.visible = false;
    (this.disc.material as THREE.ShaderMaterial).uniforms.k.value = 0; (this.blades[0].material as THREE.MeshStandardMaterial).opacity = 1;
  }
  update(x: number, y: number, th: number, yaw: number, n: number, t: number, dt: number, health: number, p: Parts = INTACT) {
    this.root.position.set(x, y, 0);
    this.root.rotation.z = -th;
    // Ohne Heckrotor dreht er sich weiter im Kreis, statt zurückzuschwenken
    this.yawG.rotation.y = (p.half ? (1 - yaw) * 0.5 - 2 : -(1 - yaw) * 0.5) * Math.PI;
    this.wound(p, n, t, dt);
    if (p.lost) { this.dark(); return; }
    this.angle += n * 41 * dt;
    this.rotor.rotation.y = this.angle;
    this.fan.rotation.z -= n * 70 * dt * (p.tail > 0.25 ? 0.3 + 0.7 * p.tail : 0.05);
    const blur = THREE.MathUtils.smoothstep(n, 0.25, 0.75);
    (this.blades[0].material as THREE.MeshStandardMaterial).opacity = 1 - blur * 0.72;
    const u = (this.disc.material as THREE.ShaderMaterial).uniforms;
    u.k.value = p.gone ? 0 : blur; u.a.value = this.angle * 0.13; u.d.value = Math.min(1, (1 - p.rotor) * 1.6);
    this.disc.scale.setScalar(0.62 + 0.38 * p.rotor);
    // Unwucht: Die Scheibe eiert
    const off = (1 - p.rotor) * n; this.rotor.rotation.x = this.disc.rotation.x = Math.sin(t * 23) * 0.05 * off; this.disc.rotation.z = Math.cos(t * 23) * 0.04 * off;
    this.beacon.visible = t % 1.1 < 0.14;
    this.strobe.visible = (t + 0.4) % 1.4 < 0.05 || (t + 0.25) % 1.4 < 0.05;
    this.beacon.scale.setScalar(health < 0.5 ? 3.4 : 2.2);
  }
}
