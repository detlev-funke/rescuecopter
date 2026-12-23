import * as THREE from 'three';
import { LAMP, lampU } from './searchlight';
import { tier } from './tier';

const MAX = 1400;
export interface Spawn {
  x: number; y: number; z?: number; vx?: number; vy?: number; vz?: number; life: number; size: number; grow?: number;
  color: number; alpha?: number; add?: number; drag?: number; g?: number;
}

/** Je Grafikstufe: wie viele Teilchen, Anteil bei Explosionen, und wie oft sie zusammen das Bild höchstens füllen dürfen */
const COUNT = [500, 900, MAX], SHARE = [0.5, 0.75, 1], FILL = [0.7, 1.3, 2.2];
/** Werte je Teilchen: Ort, Geschwindigkeit, Rest- und Lebenszeit, Größe, Wachstum, Farbe, Deckkraft, Leuchten, Bremsung, Schwerkraft */
const W = 17;

/** Ein einziger Punktwolken-Puffer für Staub, Rauch, Feuer und Funken. Die lebenden Teilchen stehen lückenlos vorn, nur sie werden hochgeladen. */
export class Particles {
  readonly points: THREE.Points;
  private d = new Float32Array(MAX * W);
  private pos = new Float32Array(MAX * 3);
  private col = new Float32Array(MAX * 4);
  private siz = new Float32Array(MAX * 2);
  private n = 0; private over = 0;
  private geo = new THREE.BufferGeometry(); private at: THREE.BufferAttribute[] = [];
  private c = new THREE.Color();
  /** px: Bildpunkte je Meter in 1 m Abstand; top: größter Durchmesser in Bildpunkten; fit: Verkleinerung, wenn zu viel Fläche zusammenkommt */
  readonly u = { px: { value: 400 }, top: { value: 260 }, fit: { value: 1 }, light: { value: new THREE.Color(1, 1, 1) }, ...lampU };
  /** Abstand der Spielebene von der Kamera und Bildfläche in Punkten, für die Schätzung der überdeckten Fläche */
  dist = 100; area = 1e6;

  constructor() {
    for (const [k, a, n] of [['position', this.pos, 3], ['aCol', this.col, 4], ['aSiz', this.siz, 2]] as const) { const b = new THREE.BufferAttribute(a, n); b.setUsage(THREE.DynamicDrawUsage); this.geo.setAttribute(k, b); this.at.push(b); }
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: this.u,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation,
      vertexShader: `attribute vec4 aCol; attribute vec2 aSiz; varying vec4 c; varying float ad, vL; uniform float px, top, fit; ${LAMP}
        void main(){ vL = lampLight(position); c = aCol; ad = aSiz.y; vec4 m = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * m;
          gl_PointSize = clamp(aSiz.x * fit * px / -m.z, 1.0, top); }`,
      fragmentShader: `varying vec4 c; varying float ad, vL; uniform vec3 light;
        void main(){ vec2 q = gl_PointCoord - 0.5; float r = length(q) * 2.0; if (r > 1.0) discard; float a = smoothstep(1.0, 0.1, r) * c.a;
          vec3 k = c.rgb * mix(light * (0.8 - q.y * 0.7) + vec3(1.0, 0.94, 0.82) * (vL * 1.5), vec3(1.6), ad);
          gl_FragColor = vec4(k * a, a * (1.0 - ad));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(this.geo, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 20;
    this.geo.setDrawRange(0, 0);
  }
  add(s: Spawn) {
    // Voll: reihum die ältesten ersetzen
    const cap = COUNT[tier.q], i = this.n < cap ? this.n++ : (this.over = (this.over + 1) % cap), o = i * W, d = this.d, c = this.c.set(s.color);
    d[o] = s.x; d[o + 1] = s.y; d[o + 2] = s.z ?? 0; d[o + 3] = s.vx ?? 0; d[o + 4] = s.vy ?? 0; d[o + 5] = s.vz ?? 0; d[o + 6] = d[o + 7] = s.life;
    d[o + 8] = s.size; d[o + 9] = s.grow ?? 0; d[o + 10] = c.r; d[o + 11] = c.g; d[o + 12] = c.b; d[o + 13] = s.alpha ?? 1; d[o + 14] = s.add ?? 0; d[o + 15] = s.drag ?? 0.6; d[o + 16] = s.g ?? 0;
  }
  clear() { this.n = 0; this.geo.setDrawRange(0, 0); }
  update(dt: number, wind: number) {
    const { d, pos, col, siz } = this, px = this.u.px.value / this.dist, top = this.u.top.value;
    let n = 0, fill = 0;
    for (let i = 0; i < this.n; i++) {
      const a = i * W;
      if ((d[a + 6] -= dt) <= 0) continue;
      const o = n * W;
      if (o !== a) d.copyWithin(o, a, a + W);
      const k = Math.exp(-d[o + 15] * dt), w = d[o + 15] > 0.3 ? wind : 0;
      d[o + 3] = w + (d[o + 3] - w) * k; d[o + 4] = d[o + 4] * k - d[o + 16] * dt; d[o + 5] *= k;
      d[o] += d[o + 3] * dt; d[o + 1] += d[o + 4] * dt; d[o + 2] += d[o + 5] * dt;
      d[o + 8] += d[o + 9] * dt;
      const t = Math.max(0, d[o + 6] / d[o + 7]), s = Math.min(top, d[o + 8] * px);
      fill += s * s;
      pos[n * 3] = d[o]; pos[n * 3 + 1] = d[o + 1]; pos[n * 3 + 2] = d[o + 2];
      col[n * 4] = d[o + 10]; col[n * 4 + 1] = d[o + 11]; col[n * 4 + 2] = d[o + 12];
      col[n * 4 + 3] = d[o + 13] * Math.min(1, t * 2.2) * Math.min(1, (1 - t) * 8 + 0.25);
      siz[n * 2] = d[o + 8]; siz[n * 2 + 1] = d[o + 14];
      n++;
    }
    this.n = n; this.geo.setDrawRange(0, n);
    this.u.fit.value = Math.min(1, Math.sqrt((FILL[tier.q] * this.area) / (fill * 0.785 + 1)));
    if (n) for (const a of this.at) { a.clearUpdateRanges(); a.addUpdateRange(0, n * a.itemSize); a.needsUpdate = true; }
  }
  explosion(x: number, y: number, k = 1) {
    // Weniger, dafür größere Teilchen auf den sparsamen Stufen
    const r = Math.random, m = SHARE[tier.q] * k, b = k / Math.sqrt(SHARE[tier.q]);
    for (let i = 0; i < 46 * m; i++) {
      const a = r() * 6.28, v = (4 + r() * 17) * k;
      this.add({ x, y, z: r() * 2 - 1, vx: Math.cos(a) * v, vy: Math.sin(a) * v + 4, vz: r() * 8 - 4, life: 0.45 + r() * 0.75, size: 2.4 * b, grow: 5, color: [0xffd27a, 0xff8a2a, 0xff4a12][(r() * 3) | 0], alpha: 0.85, add: 0.9, drag: 2.4 });
    }
    for (let i = 0; i < 34 * m; i++) {
      const a = r() * 6.28, v = (2 + r() * 8) * k;
      this.add({ x, y, z: r() * 3 - 1.5, vx: Math.cos(a) * v, vy: Math.sin(a) * v + 5, life: 1.8 + r() * 2.6, size: 3 * b, grow: 3.2, color: r() > 0.5 ? 0x2a2624 : 0x47403c, alpha: 0.62, drag: 1.1, g: -1.4 });
    }
    for (let i = 0; i < 40 * m; i++) {
      const a = r() * 6.28, v = 10 + r() * 26;
      this.add({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v + 6, vz: r() * 12 - 6, life: 0.7 + r() * 1.3, size: 0.42, color: 0xffb347, add: 1, drag: 0.2, g: 16 });
    }
  }
}

/** Schneetreiben bzw. Schwebstaub, läuft komplett auf der GPU. */
export class Flakes {
  readonly points: THREE.Points;
  readonly u = { t: { value: new THREE.Vector2() }, c: { value: new THREE.Vector3() }, px: { value: 400 }, col: { value: new THREE.Color() }, a: { value: 0.7 }, s: { value: 0.3 }, ...lampU };
  constructor(n = 900) {
    const p = new Float32Array(n * 3);
    for (let i = 0; i < p.length; i++) p[i] = Math.random();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: this.u,
      vertexShader: `uniform vec2 t; uniform vec3 c; uniform float px, s; varying float f, vL; ${LAMP}
        void main(){ vec3 b = vec3(130.0, 80.0, 75.0); vec3 q = position * b; q.xy += t * (0.7 + 0.6 * fract(position.z * 17.0));
          q.y += sin(t.x * 0.13 + position.x * 40.0) * 1.2; q.xy = mod(q.xy - c.xy + b.xy * 0.5, b.xy) - b.xy * 0.5 + c.xy; q.z -= 48.0;
          vec4 m = viewMatrix * vec4(q, 1.0); gl_Position = projectionMatrix * m; f = fract(position.x * 91.0);
          vL = lampLight(q); gl_PointSize = max(1.2, s * (0.5 + f) * px / -m.z); }`,
      fragmentShader: `uniform vec3 col; uniform float a; varying float f, vL; void main(){ float r = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(col * (1.0 + 2.5 * vL), a * (1.0 + vL) * (0.4 + 0.6 * f) * smoothstep(1.0, 0.2, r)); }`,
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = 19;
  }
}
