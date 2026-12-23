import * as THREE from 'three';
import { shared } from './atmosphere';

/**
 * Suchscheinwerfer: ein echtes Spotlicht für alles mit Standardmaterial (Gelände, Bäume, Fels, Häuser, Menschen und, im
 * Wasser-Shader, der See), dazu der Strahl selbst und die Blendung. Die Richtung kommt aus der Simulation, dort
 * entscheidet derselbe Kegel, wer gefunden wird.
 * Aus heißt Stärke 0: Das Licht bleibt in der Szene, sonst müsste der Renderer alle Materialien neu übersetzen.
 */
const RANGE = 150, ANGLE = 0.31, POWER = 230, WARM = new THREE.Color(1.0, 0.94, 0.82);

/** Beide Kegel als Uniforms, für alles ohne echte Beleuchtung: Regen, Schnee, Rauch und Staub */
export const lampU = {
  uLampP: { value: [new THREE.Vector4(), new THREE.Vector4()] },
  uLampD: { value: [new THREE.Vector4(1, 0, 0, 100), new THREE.Vector4(1, 0, 0, 100)] },
};
/** Im Vertexshader: wie hell liegt der Punkt w im Licht? */
export const LAMP = /* glsl */`uniform vec4 uLampP[2], uLampD[2];
float lampLight(vec3 w) {
  float s = 0.0;
  for (int i = 0; i < 2; i++) {
    vec3 v = w - uLampP[i].xyz; float l = length(v) + 1e-3;
    s += uLampP[i].w * smoothstep(${Math.cos(ANGLE).toFixed(4)}, ${Math.cos(ANGLE * 0.35).toFixed(4)}, dot(v, uLampD[i].xyz) / l) * step(l, uLampD[i].w) * 14.0 / (8.0 + l);
  }
  return s;
}`;

const VERT = /* glsl */`
attribute vec2 aB; uniform vec3 uP, uD, uS; uniform vec2 uR; uniform float uLen; varying vec2 vB; varying vec3 vP;
void main() {
  float l = aB.x * uLen, r = uR.x + l * uR.y;
  vB = vec2(l, aB.y * r); vP = uP + uD * l + uS * (aB.y * r);
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`;
const FRAG = /* glsl */`
uniform sampler2D uNoise; uniform float uTime; uniform vec4 uWind, uWx;
uniform vec3 uCol, uFall; uniform vec2 uR; uniform float uLen, uK, uHaze, uSnow, uFade; varying vec2 vB; varying vec3 vP;
float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  float l = vB.x, R = uR.x + l * uR.y, q = vB.y / R, e = max(1.0 - q * q, 0.0);
  // Sehne durch den Kegel mal Lichtverteilung: heller Kern, weicher Rand
  float prof = e * sqrt(e) * (0.4 + 1.2 * exp(-q * q * 7.0));
  // Dichte nimmt mit der Breite ab, im Nebel verschluckt die Luft das Licht zusätzlich
  float a = prof * exp(-l * (0.007 + 0.012 * uHaze)) / (1.0 + l * 0.085) * smoothstep(uLen, uLen * uFade, l);
  // Schwaden: Staub und Nebel ziehen mit dem Wind durch den Strahl
  vec2 w = vP.xy; float t = uTime;
  float n = texture2D(uNoise, w * 0.017 - vec2(t * (0.006 + uWind.z * 0.012), t * 0.004)).r * 0.65 + texture2D(uNoise, w * 0.061 - vec2(t * (0.02 + uWind.z * 0.04), -t * 0.011)).g * 0.45;
  a *= mix(1.0, smoothstep(0.18, 0.86, n) * 2.0, 0.45 + 0.35 * uHaze);
  vec3 c = uCol * a * uK * (0.17 + 0.42 * uHaze + 0.12 * uWx.z);
  // Regen und Schnee glitzern im Licht: zwei Lagen Tropfen, die durch den Kegel fallen
  float wet = max(uWx.z, uSnow);
  if (wet > 0.03) {
    vec2 dn = normalize(uFall.xy), sd = vec2(-dn.y, dn.x); float s = 0.0;
    for (int i = 0; i < 2; i++) {
      float k = 1.0 + float(i) * 0.7; vec2 g = vec2(dot(w, sd) * (uSnow > uWx.z ? 1.5 : 3.4), dot(w, dn) * (uSnow > uWx.z ? 1.5 : 0.42)) * k; float id = floor(g.x);
      g.y -= t * uFall.z * (uSnow > uWx.z ? 1.5 : 0.42) * k * (0.8 + 0.4 * h(vec2(id, 3.0))) + h(vec2(id, 7.0)) * 9.0;
      vec2 f = fract(g) - 0.5; float r = h(floor(g) + float(i) * 17.0);
      s += step(1.0 - 0.42 * wet, r) * smoothstep(uSnow > uWx.z ? 0.2 : 0.16, 0.0, abs(f.x + (r - 0.8) * 0.8)) * smoothstep(uSnow > uWx.z ? 0.2 : 0.5, 0.0, abs(f.y));
    }
    c += uCol * s * prof * uK * 2.2 / (2.2 + l * 0.13) * smoothstep(uLen, uLen * uFade, l) * exp(-l * 0.012 * uHaze);
  }
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// Blendung: Stern am Scheinwerfer und Reflexe in der Kameralinse auf der Geraden durch die Bildmitte
const FLARE_V = /* glsl */`
attribute vec3 aF; attribute vec2 aB; uniform vec3 uP; uniform float uGlare, uAsp; varying vec2 vQ; varying float vT, vK;
void main() {
  vec4 c = projectionMatrix * viewMatrix * vec4(uP, 1.0); vec2 s = c.xy / c.w;
  vQ = aB; vT = aF.x; vK = aF.z * (aF.x < 0.5 ? 0.35 + uGlare : uGlare * uGlare);
  float size = aF.y * (aF.x < 0.5 ? 0.5 + 0.9 * uGlare : 1.0);
  gl_Position = vec4(s * (1.0 - aF.x * 0.55) + aB * size * vec2(1.0 / uAsp, 1.0), aF.x < 0.5 ? (c.z / c.w) - 0.0006 : -0.5, 1.0);
}`;
const FLARE_F = /* glsl */`
uniform vec3 uCol; uniform float uK; varying vec2 vQ; varying float vT, vK;
void main() {
  float r = length(vQ), a;
  if (vT < 0.5) {
    float ang = atan(vQ.y, vQ.x), rim = max(1.0 - r, 0.0);
    a = exp(-r * r * 90.0) * 2.4 + exp(-r * 7.0) * 0.55 * rim + pow(abs(cos(ang * 3.0 + 0.4)), 60.0) * exp(-r * 4.5) * 0.5 * rim + exp(-abs(vQ.y) * 70.0) * exp(-abs(vQ.x) * 3.6) * 0.55 * smoothstep(1.0, 0.6, abs(vQ.x));
  } else a = smoothstep(1.0, 0.86, r) * (0.35 + 0.65 * smoothstep(0.3, 1.0, r)) * 0.09;
  gl_FragColor = vec4((vT < 0.5 ? uCol : uCol * mix(vec3(0.5, 0.8, 1.0), vec3(1.0, 0.6, 0.35), fract(vT * 0.77))) * a * vK * uK, 1.0);
}`;

export interface LampState { x: number; y: number; th: number; yaw: number; a: number; on: boolean; alive: boolean; vx: number }

export class Searchlight {
  /** Alles in Weltkoordinaten: hängt nicht am Hubschrauber, sondern wird ihm nachgeführt */
  readonly group = new THREE.Group();
  readonly light = new THREE.SpotLight(0xffffff, 0, RANGE, ANGLE, 0.85, 1.05);
  /** Was sich nicht im See spiegeln soll: Linsenreflexe */
  readonly flare: THREE.Mesh;
  private beam: THREE.Mesh; private head = new THREE.Group(); private lens: THREE.MeshBasicMaterial;
  private u = {
    uNoise: shared.uNoise, uTime: shared.uTime, uWind: shared.uWind, uWx: shared.uWx,
    uP: { value: new THREE.Vector3() }, uD: { value: new THREE.Vector3(1, 0, 0) }, uS: { value: new THREE.Vector3(0, 1, 0) }, uR: { value: new THREE.Vector2(0.24, Math.tan(ANGLE * 0.86)) },
    uLen: { value: 60 }, uCol: { value: WARM }, uFall: { value: new THREE.Vector3(0, -1, 13) }, uK: { value: 0 }, uHaze: { value: 0 }, uSnow: { value: 0 }, uFade: { value: 0.6 },
    uGlare: { value: 0 }, uAsp: { value: 2 },
  };
  /** weich ein- und ausgeschaltet, Reichweite, Auslenkung zur Kamera hin */
  private k = 0; private len = 60; private out = 0; private v = new THREE.Vector3();

  constructor(private i: number) {
    const add = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide } as const;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(12), 3));
    g.setAttribute('aB', new THREE.Float32BufferAttribute([0, -1, 0, 1, 1, -1, 1, 1], 2)); g.setIndex([0, 1, 2, 1, 3, 2]);
    this.beam = new THREE.Mesh(g, new THREE.ShaderMaterial({ ...add, uniforms: this.u, vertexShader: VERT, fragmentShader: FRAG }));
    this.beam.frustumCulled = false; this.beam.renderOrder = 16;

    // Stern (Größe als Anteil der Bildhöhe) und vier Reflexe: Lage auf der Geraden, Größe, Stärke
    const F = [[0, 0.5, 1], [1, 0.07, 1], [1.6, 0.13, 0.8], [2.5, 0.05, 1.2], [3.1, 0.22, 0.6]], f: number[] = [], b: number[] = [], ix: number[] = [];
    F.forEach((q, n) => { for (let c = 0; c < 4; c++) { f.push(...q); b.push(c & 1 ? 1 : -1, c & 2 ? 1 : -1); } ix.push(n * 4, n * 4 + 1, n * 4 + 2, n * 4 + 1, n * 4 + 3, n * 4 + 2); });
    const e = new THREE.BufferGeometry();
    e.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(F.length * 12), 3));
    e.setAttribute('aF', new THREE.Float32BufferAttribute(f, 3)); e.setAttribute('aB', new THREE.Float32BufferAttribute(b, 2)); e.setIndex(ix);
    this.flare = new THREE.Mesh(e, new THREE.ShaderMaterial({ ...add, uniforms: this.u, vertexShader: FLARE_V, fragmentShader: FLARE_F }));
    this.flare.frustumCulled = false; this.flare.renderOrder = 21;

    // Drehbarer Lampenkopf unter dem Bug
    const can = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.2, 0.46, 18).rotateZ(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.5, metalness: 0.5 }));
    can.castShadow = true;
    this.lens = new THREE.MeshBasicMaterial({ color: 0x33363a });
    const glass = new THREE.Mesh(new THREE.SphereGeometry(0.27, 16, 8, 0, Math.PI * 2, 0, 1.1).scale(1, 0.5, 1).rotateZ(-Math.PI / 2).translate(0.13, 0, 0), this.lens);
    this.head.add(can, glass);
    this.group.add(this.light, this.light.target, this.beam, this.flare, this.head);
  }

  /** Der Scheinwerfer überlebt das Level: aus, ohne nachzuglimmen */
  reset() { this.k = 0; this.out = 0; this.len = 60; this.light.intensity = 0; }

  /** @param free freie Sicht entlang des Strahls in Metern, @param haze Dunst in der Luft 0..1 */
  update(s: LampState, free: number, t: number, dt: number, haze: number, snow: number, wind: number, cam: THREE.PerspectiveCamera) {
    const { u, v } = this, turn = (1 - s.yaw) * Math.PI * 0.5, c = Math.cos(s.th), n = Math.sin(s.th), bx = Math.cos(turn) * 1.75, by = -0.95;
    const P = u.uP.value.set(s.x + bx * c + by * n, s.y - bx * n + by * c, Math.sin(turn) * 1.75);
    this.k += ((s.on && s.alive ? 1 : 0) - this.k) * Math.min(1, dt * 14);
    if (!s.alive) this.k = 0;
    // Beim Wenden schwenkt der Kopf mit der Nase über die Kamera, sonst leuchtet er fast in der Spielebene und wandert im Schweben zwischen Vordergrund und Waldrand
    const cross = Math.sin(turn), still = 1 - Math.min(1, Math.abs(s.vx) / 8);
    const out = -0.05 - 0.07 * still + 0.12 * still * Math.sin(t * 0.5 + this.i * 2) + 1.25 * cross * cross;
    this.out += (out - this.out) * Math.min(1, dt * 8);
    const D = u.uD.value.set(Math.cos(s.a), Math.sin(s.a), this.out).normalize();
    this.len += (free - this.len) * Math.min(1, dt * (free < this.len ? 18 : 7));

    this.light.position.copy(P); this.light.target.position.copy(P).addScaledVector(D, 10);
    // Weiter als bis kurz hinter das erste Hindernis reicht das Licht nicht: ersetzt eine eigene Schattenkarte
    this.light.distance = Math.min(RANGE, this.len * 1.35 + 16);
    this.light.color.copy(WARM); this.light.intensity = this.k * POWER * (1 - 0.3 * haze);

    // Der Strahl liegt als Fläche quer zum Blick
    v.copy(cam.position).sub(P).normalize();
    const face = D.dot(v);
    u.uS.value.crossVectors(D, v).normalize();
    u.uLen.value = Math.min(RANGE * 0.9, this.len + 9); u.uFade.value = this.len > 120 ? 0.35 : 0.8;
    // Bei Tag überstrahlt der Himmel den Strahl, sonst stünde er als weiße Fläche im Bild
    const h = shared.uHor.value, day = 1 / (1 + 1.7 * (h.r + h.g + h.b) / 3);
    u.uK.value = this.k * day; u.uHaze.value = haze; u.uSnow.value = snow; u.uFall.value.set(wind * (snow > 0 ? 1.1 : 0.9), snow > 0 ? -2 : -13, snow > 0 ? 2.5 : 13);
    u.uGlare.value = Math.max(0, face - 0.12) / 0.88; u.uAsp.value = cam.aspect;
    this.beam.visible = this.flare.visible = this.k > 0.01; this.head.visible = s.alive;
    this.head.position.copy(P); this.head.quaternion.setFromUnitVectors(X, D);
    this.lens.color.setRGB(0.2 + 3 * this.k, 0.2 + 2.8 * this.k, 0.22 + 2.4 * this.k);
    lampU.uLampP.value[this.i].set(P.x, P.y, P.z, this.k); lampU.uLampD.value[this.i].set(D.x, D.y, D.z, this.len + 14);
  }
}
const X = new THREE.Vector3(1, 0, 0);
/** Vor dem Aufbau eines Levels: kein Kegel vom letzten Mal bleibt stehen */
export function clearLamps() { for (const p of lampU.uLampP.value) p.w = 0; }
