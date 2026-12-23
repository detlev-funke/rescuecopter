import * as THREE from 'three';
import { LAMP, lampU } from './searchlight';

const MAX = 1400;
export interface Spawn {
  x: number; y: number; z?: number; vx?: number; vy?: number; vz?: number; life: number; size: number; grow?: number;
  color: number; alpha?: number; add?: number; drag?: number; g?: number;
}

/** Ein einziger Punktwolken-Puffer für Staub, Rauch, Feuer und Funken. */
export class Particles {
  readonly points: THREE.Points;
  private d = new Float32Array(MAX * 16);
  private pos = new Float32Array(MAX * 3);
  private col = new Float32Array(MAX * 4);
  private siz = new Float32Array(MAX * 2);
  private head = 0;
  private geo = new THREE.BufferGeometry();
  private c = new THREE.Color();
  readonly u = { px: { value: 400 }, light: { value: new THREE.Color(1, 1, 1) }, ...lampU };

  constructor() {
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aCol', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aSiz', new THREE.BufferAttribute(this.siz, 2).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: this.u,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation,
      vertexShader: `attribute vec4 aCol; attribute vec2 aSiz; varying vec4 c; varying float ad, vL; uniform float px; ${LAMP}
        void main(){ vL = lampLight(position); c = aCol; ad = aSiz.y; vec4 m = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * m;
          gl_PointSize = aSiz.x <= 0.0 ? 0.0 : clamp(aSiz.x * px / -m.z, 1.0, 260.0); }`,
      fragmentShader: `varying vec4 c; varying float ad, vL; uniform vec3 light;
        void main(){ vec2 q = gl_PointCoord - 0.5; float r = length(q) * 2.0; float a = smoothstep(1.0, 0.1, r) * c.a;
          vec3 k = c.rgb * mix(light * (0.8 - q.y * 0.7) + vec3(1.0, 0.94, 0.82) * (vL * 1.5), vec3(1.6), ad);
          gl_FragColor = vec4(k * a, a * (1.0 - ad));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(this.geo, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 20;
  }
  add(s: Spawn) {
    const o = this.head * 16, d = this.d;
    this.head = (this.head + 1) % MAX;
    this.c.set(s.color);
    d.set([s.x, s.y, s.z ?? 0, s.vx ?? 0, s.vy ?? 0, s.vz ?? 0, s.life, s.life, s.size, s.grow ?? 0, this.c.r, this.c.g, this.c.b, s.alpha ?? 1, s.add ?? 0, s.drag ?? 0.6], o);
    this.gr[o / 16] = s.g ?? 0;
  }
  private gr = new Float32Array(MAX);
  clear() { this.d.fill(0); }
  update(dt: number, wind: number) {
    const { d, pos, col, siz } = this;
    for (let i = 0; i < MAX; i++) {
      const o = i * 16;
      if (d[o + 6] <= 0) { siz[i * 2] = 0; continue; }
      d[o + 6] -= dt;
      const k = Math.exp(-d[o + 15] * dt), w = d[o + 15] > 0.3 ? wind : 0;
      d[o + 3] = w + (d[o + 3] - w) * k; d[o + 4] = d[o + 4] * k - this.gr[i] * dt; d[o + 5] *= k;
      d[o] += d[o + 3] * dt; d[o + 1] += d[o + 4] * dt; d[o + 2] += d[o + 5] * dt;
      d[o + 8] += d[o + 9] * dt;
      const t = Math.max(0, d[o + 6] / d[o + 7]);
      pos[i * 3] = d[o]; pos[i * 3 + 1] = d[o + 1]; pos[i * 3 + 2] = d[o + 2];
      col[i * 4] = d[o + 10]; col[i * 4 + 1] = d[o + 11]; col[i * 4 + 2] = d[o + 12];
      col[i * 4 + 3] = d[o + 13] * Math.min(1, t * 2.2) * Math.min(1, (1 - t) * 8 + 0.25);
      siz[i * 2] = d[o + 8]; siz[i * 2 + 1] = d[o + 14];
    }
    for (const n of ['position', 'aCol', 'aSiz']) (this.geo.attributes[n] as THREE.BufferAttribute).needsUpdate = true;
  }
  explosion(x: number, y: number, k = 1) {
    const r = Math.random;
    for (let i = 0; i < 46 * k; i++) {
      const a = r() * 6.28, v = (4 + r() * 17) * k;
      this.add({ x, y, z: r() * 2 - 1, vx: Math.cos(a) * v, vy: Math.sin(a) * v + 4, vz: r() * 8 - 4, life: 0.45 + r() * 0.75, size: 2.4 * k, grow: 5, color: [0xffd27a, 0xff8a2a, 0xff4a12][(r() * 3) | 0], alpha: 0.85, add: 0.9, drag: 2.4 });
    }
    for (let i = 0; i < 34 * k; i++) {
      const a = r() * 6.28, v = (2 + r() * 8) * k;
      this.add({ x, y, z: r() * 3 - 1.5, vx: Math.cos(a) * v, vy: Math.sin(a) * v + 5, life: 1.8 + r() * 2.6, size: 3 * k, grow: 3.2, color: r() > 0.5 ? 0x2a2624 : 0x47403c, alpha: 0.62, drag: 1.1, g: -1.4 });
    }
    for (let i = 0; i < 40 * k; i++) {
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
