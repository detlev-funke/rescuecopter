import * as THREE from 'three';
import { ATMO, shared } from './atmosphere';

/** Grundstimmung einer Mission bei klarem Wetter; das Wetter verändert sie laufend. */
export interface Mood {
  zen: number; hor: number; sun: number;
  /** Richtung des Lichts in der Szene */
  sunDir: [number, number, number]; sunI: number;
  /** Wo Sonne oder Mond am Himmel stehen: Seitenwinkel und Höhe in Grad (überhöhter Himmelsraum) */
  skySun: [number, number]; glow: number; moon?: boolean;
  hemiSky: number; hemiGround: number; hemiI: number; envI: number;
  /** Dunst bei klarer Luft: Beginn hinter der Spielebene in Metern und Dichte je Meter */
  fog: [number, number]; cloudTint: number; stars: number;
  exposure: number; lit: number;
}

/** Himmel als bildschirmfüllende Fläche: Streuung, Sonne oder Mond, zwei Wolkenschichten, Sterne. */
export class Sky {
  readonly mesh: THREE.Mesh;
  readonly u = {
    ...shared,
    uCloudLit: { value: new THREE.Color() }, uCloudDark: { value: new THREE.Color() },
    uDisc: { value: new THREE.Color() }, uSunTrue: { value: new THREE.Vector3() }, uStars: { value: 0 }, uMoon: { value: 0 },
    uLight: { value: new THREE.Vector3(0, 1, 0) }, uSpot: { value: new THREE.Color() },
  };

  constructor() {
    const mat = new THREE.ShaderMaterial({
      uniforms: this.u, depthWrite: false,
      vertexShader: `varying vec3 vDir;
        void main(){ gl_Position = vec4(position.xy, 1.0, 1.0); vec4 v = inverse(projectionMatrix) * vec4(position.xy, 1.0, 1.0); vDir = (v.xyz / v.w) * mat3(viewMatrix); }`,
      fragmentShader: ATMO + /* glsl */`
        varying vec3 vDir; uniform vec3 uCloudLit, uCloudDark, uDisc, uSunTrue; uniform float uStars, uMoon;
        float h(vec2 v){ return fract(sin(dot(v, vec2(127.1, 311.7))) * 43758.5453); }
        float deck(vec2 p, vec2 w){
          return texture2D(uNoise, p * 0.085 + w).r * 0.60 + texture2D(uNoise, p * 0.23 + w * 1.7 + 0.31).g * 0.30 + texture2D(uNoise, p * 0.71 + w * 2.6).r * 0.14;
        }
        void main(){
          vec3 d = normalize(vDir), f = skyDir(d);
          vec3 c = skyBase(f);
          float mt = dot(d, uSunTrue), cover = uCloud.x;
          if (uStars > 0.0) {
            vec2 g = vec2(atan(d.x, -d.z), d.y) * 300.0; vec2 i = floor(g); float r = h(i);
            float st = step(0.93, r) * smoothstep(0.26, 0.0, length(fract(g) - 0.5 - (h(i + 5.0) - 0.5) * 0.5));
            c += vec3(0.8, 0.88, 1.0) * st * uStars * (0.4 + 2.2 * fract(r * 37.0) * fract(r * 37.0)) * (0.6 + 0.4 * sin(uTime * 2.3 + r * 900.0)) * smoothstep(0.02, 0.4, f.y);
          }
          // Scheibe: Sonne gleißend, Mond mit Maren
          float disc = smoothstep(mix(0.99990, 0.99974, uMoon), mix(0.99995, 0.99982, uMoon), mt);
          if (uMoon > 0.5) {
            vec2 m = (d.xy - uSunTrue.xy) * 60.0;
            float mare = smoothstep(0.45, 0.62, texture2D(uNoise, m * 0.11 + 0.37).r);
            c = mix(c, max(c, uDisc * (0.55 + 0.45 * sqrt(max(1.0 - dot(m, m) * 0.5, 0.0))) * (1.0 - 0.3 * mare)), disc);
            c += uDisc * 0.05 * exp(-(1.0 - mt) * 900.0);
          } else {
            c += uDisc * (disc * 6.0 + exp(-(1.0 - mt) * 9000.0) * 0.9 + exp(-(1.0 - mt) * 1200.0) * 0.22);
          }
          if (f.y > 0.0) {
            float mu = max(dot(f, uSkySun), 0.0);
            // Schleierwolken, hoch und dünn
            vec2 q = f.xz / (f.y + 0.03);
            float ci = texture2D(uNoise, q * vec2(0.012, 0.045) + uWind.xy * 0.4 + 0.5).b * texture2D(uNoise, q * vec2(0.05, 0.02) + 0.2).r;
            c = mix(c, uCloudLit * 0.9 + uGlow * mu * mu * 0.2, smoothstep(0.34, 0.62, ci) * 0.4 * (1.0 - cover * 0.6) * smoothstep(0.03, 0.25, f.y));
            // Haufenwolken auf einer Ebene, von der Sonnenseite her beleuchtet
            float inv = 1.0 / (f.y + 0.085);
            vec2 p = f.xz * inv; p.x += cameraPosition.x * 0.0011;
            vec2 w = uWind.xy;
            float n = deck(p, w);
            float lo = mix(0.80, 0.22, cover);
            float dens = smoothstep(lo, lo + 0.20, n);
            if (dens > 0.001) {
              vec2 sp = uSkySun.xz / (uSkySun.y + 0.085), sd = sp - p; sd /= length(sd) + 1e-3;
              float n2 = deck(p + sd * 0.55, w);
              float lit = clamp(0.5 + (n - n2) * 3.4, 0.0, 1.0);
              float thick = smoothstep(lo + 0.05, lo + 0.45, n);
              vec3 cc = mix(uCloudDark, uCloudLit, lit * (1.0 - thick * (0.35 + 0.5 * uCloud.y)) + (1.0 - thick) * 0.25);
              cc += uGlow * (mu * mu * 0.18 + pow(mu, 24.0) * 1.3 * (1.0 - thick));
              cc += vec3(0.75, 0.85, 1.0) * uCloud.z * (0.22 + 3.0 * exp(-abs(p.x - uCloud.w) * 0.5)) * (0.4 + 0.6 * n2);
              float far = exp(-inv * 0.11);
              c = mix(c, mix(skyBase(vec3(f.x, 0.0, f.z)), cc, far), dens * (0.35 + 0.65 * far) * 0.96);
            }
          }
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    this.mesh.frustumCulled = false;
    // Zuletzt von allem Undurchsichtigen, ganz hinten in der Tiefe: gerechnet wird nur, wo der Himmel zu sehen ist
    this.mesh.renderOrder = 90;
  }
  /**
   * Licht des ganzen Himmels als Mittelwert und Gefälle, je Bild aus den Farben des Himmels gerechnet statt gebacken: Zenit,
   * Horizont, Wolken und Boden hängen nur von der Höhe ab, ihr Anteil steht in ZONE; Sonne und Schein kommen als Keulen dazu.
   */
  light(strength: number) {
    const { uZen, uHor, uGlow, uSkySun, uCloud, uEnv, uEnvC } = shared, E = uEnv.value, k = uCloud.value.x, [e0, ex, ey, ez] = E;
    const cl = uEnvC.value, d = this.u.uCloudDark.value, l = this.u.uCloudLit.value;
    cl.set(d.r + (l.r - d.r) * 0.55, d.g + (l.g - d.g) * 0.55, d.b + (l.b - d.b) * 0.55, k * 0.55);
    const mean = (o: THREE.Vector3, i: number, f: number) => {
      const z = f * (ZONE[i] - k * ZONE[i + 6]), h = f * (ZONE[i + 2] - k * ZONE[i + 8] + ZONE[i + 4]), c = f * k * (ZONE[i + 6] + ZONE[i + 8]);
      o.set(uZen.value.r * z + uHor.value.r * h + cl.x * c, uZen.value.g * z + uHor.value.g * h + cl.y * c, uZen.value.b * z + uHor.value.b * h + cl.z * c);
    };
    mean(e0, 0, 1); mean(ey, 1, 2); ex.set(0, 0, 0); ez.set(0, 0, 0);
    const lobe = (c: THREE.Color, w: number, v: THREE.Vector3) => {
      e0.x += c.r * w; e0.y += c.g * w; e0.z += c.b * w;
      ex.x += c.r * w * 2 * v.x; ex.y += c.g * w * 2 * v.x; ex.z += c.b * w * 2 * v.x; ey.x += c.r * w * 2 * v.y; ey.y += c.g * w * 2 * v.y; ey.z += c.b * w * 2 * v.y;
      ez.x += c.r * w * 2 * v.z; ez.y += c.g * w * 2 * v.z; ez.z += c.b * w * 2 * v.z;
    };
    lobe(uGlow.value, 0.0153, uSkySun.value); lobe(this.u.uSpot.value, 0.0082, this.u.uLight.value);
    shared.uEnvI.value = strength;
  }
}

/** Je Größe zwei Zahlen, Mittel über die Kugel und Mittel mal Höhe: Zenit, Horizont, Boden (in Horizontfarbe), dann was Wolken von Zenit und Horizont verdecken */
const ZONE = (() => {
  const r = new Float64Array(10), n = 256, st = THREE.MathUtils.smoothstep;
  for (let i = 0; i < n; i++) {
    const y = ((i + 0.5) / n) * 2 - 1, k = Math.exp(-Math.max(y, 0) * 4.2), g = 1 - st(y, -0.25, 0.02), c = 0.55 * st(y, -0.02, 0.3) * (1 - g);
    [(1 - k) * (1 - g), k * (1 - g), 0.2 * g, (1 - k) * c, k * c].forEach((v, q) => { r[q * 2] += v / n; r[q * 2 + 1] += (v * y) / n; });
  }
  return r;
})();

const D = Math.PI / 180;
/** Himmelsrichtung im überhöhten Raum und die dazu passende echte Blickrichtung */
export function skySun(az: number, el: number) {
  const f = new THREE.Vector3(Math.sin(az * D) * Math.cos(el * D), Math.sin(el * D), -Math.cos(az * D) * Math.cos(el * D));
  const a = (el * D) / 3.2 - 0.02;
  return { f, t: new THREE.Vector3(Math.sin(az * D) * Math.cos(a), Math.sin(a), -Math.cos(az * D) * Math.cos(a)) };
}

export const MOODS: Mood[] = [
  // Bergsee am Morgen
  { zen: 0x2462b4, hor: 0xcfdde6, sun: 0xffe6bd, sunDir: [-0.55, 0.60, 0.42], sunI: 3.5, skySun: [-11, 27], glow: 1.0, hemiSky: 0xbcd8f2, hemiGround: 0x57583a, hemiI: 0.62, envI: 0.55, fog: [26, 0.00115], cloudTint: 0xfbf7f0, stars: 0, exposure: 0.92, lit: 0.1 },
  // Stadt in der Abendsonne
  { zen: 0x2f4c86, hor: 0xf2a56a, sun: 0xff9a4a, sunDir: [-0.62, 0.36, 0.52], sunI: 3.6, skySun: [-17, 9], glow: 1.6, hemiSky: 0x93a3cc, hemiGround: 0x4a3a34, hemiI: 0.75, envI: 0.75, fog: [8, 0.0034], cloudTint: 0xffb38a, stars: 0, exposure: 0.88, lit: 0.3 },
  // Everest: dunkles Blau, hartes Licht
  { zen: 0x0b2a66, hor: 0x8fb3dc, sun: 0xfff3de, sunDir: [-0.74, 0.58, 0.3], sunI: 4.2, skySun: [-16, 25], glow: 0.7, hemiSky: 0x90b4e6, hemiGround: 0x8a97ab, hemiI: 0.62, envI: 0.45, fog: [6, 0.00085], cloudTint: 0xf4f7fb, stars: 0.06, exposure: 0.78, lit: 0.1 },
  // Tunnel
  { zen: 0x141a20, hor: 0x08090a, sun: 0x9fb4d0, sunDir: [-0.3, 0.6, 0.9], sunI: 1.5, skySun: [0, 80], glow: 0, hemiSky: 0x8a97a4, hemiGround: 0x5a4030, hemiI: 1.1, envI: 0.3, fog: [300, 0.0008], cloudTint: 0x000000, stars: 0, exposure: 1.0, lit: 0.1 },
  // Kommando bei Mondlicht
  { zen: 0x050c20, hor: 0x2c4460, sun: 0xb8d0ff, sunDir: [0.5, 0.6, 0.6], sunI: 3.0, skySun: [12, 30], glow: 0.35, moon: true, hemiSky: 0x5c82bd, hemiGround: 0x4a4036, hemiI: 1.0, envI: 0.9, fog: [4, 0.0042], cloudTint: 0x6f86ad, stars: 1, exposure: 1.15, lit: 0.5 },
  // Nachtsuche: Mond hinter Wolken, das Tal darunter fast schwarz, damit der Scheinwerfer zählt
  { zen: 0x040816, hor: 0x1d3040, sun: 0xa9c4e8, sunDir: [-0.45, 0.62, 0.35], sunI: 1.15, skySun: [-14, 26], glow: 0.3, moon: true, hemiSky: 0x3f618c, hemiGround: 0x20261f, hemiI: 0.78, envI: 0.6, fog: [10, 0.0024], cloudTint: 0x6d86a6, stars: 0.8, exposure: 1.12, lit: 0.6 },
];
