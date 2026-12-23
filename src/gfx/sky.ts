import * as THREE from 'three';
import { shared } from './materials';

export interface Mood {
  top: number; mid: number; low: number; sun: number; sunDir: [number, number, number]; sunI: number;
  hemiSky: number; hemiGround: number; hemiI: number; envI: number;
  /** Dunst: Beginn hinter der Spielebene und Reichweite in Metern */
  fog: [number, number]; cloud: number; cloudTint: number; stars: number;
  exposure: number; lit: number; disc: number;
}

/** Himmel als bildschirmfüllende Fläche: Verlauf, Sonne, Wolken, Sterne. */
export class Sky {
  readonly mesh: THREE.Mesh;
  private u = {
    top: { value: new THREE.Color() }, mid: { value: new THREE.Color() }, low: { value: new THREE.Color() },
    sun: { value: new THREE.Color() }, tint: { value: new THREE.Color() }, sunP: { value: new THREE.Vector2() }, cloud: { value: 0 }, stars: { value: 0 },
    disc: { value: 1 }, cam: { value: new THREE.Vector3() }, aspect: { value: 2 }, uNoise: shared.uNoise, uTime: shared.uTime,
  };
  private dome: THREE.Scene;
  private pmrem: THREE.PMREMGenerator;
  private env: THREE.WebGLRenderTarget | null = null;

  constructor(renderer: THREE.WebGLRenderer) {
    const mat = new THREE.ShaderMaterial({
      uniforms: this.u, depthWrite: false, depthTest: false,
      vertexShader: 'varying vec2 p; void main(){ p = position.xy; gl_Position = vec4(position.xy, 1.0, 1.0); }',
      fragmentShader: `
        varying vec2 p; uniform vec3 top, mid, low, sun, tint, cam; uniform vec2 sunP; uniform float cloud, stars, disc, aspect, uTime;
        uniform sampler2D uNoise;
        float h(vec2 v){ return fract(sin(dot(v, vec2(127.1, 311.7))) * 43758.5453); }
        void main(){
          vec2 q = vec2(p.x * aspect, p.y);
          float e = p.y * 0.5 + 0.42 + cam.y * 0.0006;
          vec3 c = mix(low, mid, smoothstep(0.0, 0.42, e)); c = mix(c, top, smoothstep(0.35, 1.15, e));
          vec2 s = q - sunP; float d = length(s);
          c += sun * (exp(-d * 1.7) * 0.32 + exp(-d * 7.0) * 0.5) * disc;
          if (stars > 0.0) {
            vec2 g = (q + cam.xy * 0.00012) * 70.0; vec2 i = floor(g); float r = h(i);
            float st = step(0.965, r) * smoothstep(0.34, 0.0, length(fract(g) - 0.5 - (h(i + 5.0) - 0.5) * 0.5));
            c += vec3(0.8, 0.88, 1.0) * st * stars * (0.55 + 0.45 * sin(uTime * 2.0 + r * 900.0)) * smoothstep(0.15, 0.7, e);
          }
          c += sun * smoothstep(0.075, 0.068, d) * 5.0 * disc;
          float pers = 1.0 / max(e + 0.12, 0.12);
          vec2 w = vec2(q.x * 0.16 * pers + cam.x * 0.00022 * pers, pers * 0.55) + vec2(uTime * 0.0016, 0.0);
          float n = texture2D(uNoise, w * 0.6).r * 0.62 + texture2D(uNoise, w * 1.9 + 0.3).g * 0.28 + texture2D(uNoise, w * 5.3).r * 0.13;
          float dens = smoothstep(0.70 - cloud * 0.34, 0.92 - cloud * 0.22, n) * smoothstep(0.02, 0.25, e);
          float li = texture2D(uNoise, w * 0.6 - normalize(s + 1e-3) * 0.02).r;
          vec3 cc = tint * (0.62 + 0.8 * clamp((n - li * 0.62) * 1.6, 0.0, 1.0)) + sun * exp(-d * 1.4) * 0.35 * disc;
          c = mix(c, cc, dens * 0.82);
          c = mix(low, c, smoothstep(-0.02, 0.26, e));
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -100;
    // Kleine Kuppel mit demselben Verlauf als Quelle für Spiegelungen
    this.dome = new THREE.Scene();
    const dm = new THREE.ShaderMaterial({
      side: THREE.BackSide, uniforms: { ...this.u, dir: { value: new THREE.Vector3() } },
      vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `varying vec3 d; uniform vec3 top, mid, low, sun, dir;
        void main(){ vec3 n = normalize(d); vec3 c = mix(low, mid, smoothstep(0.0, 0.35, n.y)); c = mix(c, top, smoothstep(0.3, 1.0, n.y));
          c = mix(c, low * 0.22, smoothstep(0.02, -0.25, n.y)); c += sun * pow(max(dot(n, dir), 0.0), 60.0) * 6.0;
          gl_FragColor = vec4(c, 1.0); }`,
    });
    this.dome.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), dm));
    this.pmrem = new THREE.PMREMGenerator(renderer);
  }

  apply(m: Mood, scene: THREE.Scene) {
    const u = this.u;
    u.top.value.set(m.top); u.mid.value.set(m.mid); u.low.value.set(m.low); u.sun.value.set(m.sun);
    u.tint.value.set(m.cloudTint); u.cloud.value = m.cloud; u.stars.value = m.stars; u.disc.value = m.disc;
    const d = new THREE.Vector3(...m.sunDir).normalize();
    u.sunP.value.set(d.x * 1.7, d.y * 1.15 - 0.15);
    const dm = (this.dome.children[0] as THREE.Mesh).material as THREE.ShaderMaterial;
    dm.uniforms.dir.value.copy(d);
    this.env?.dispose();
    this.env = this.pmrem.fromScene(this.dome, 0.02);
    scene.environment = this.env.texture;
    scene.environmentIntensity = m.envI;
  }
  update(cam: THREE.PerspectiveCamera) {
    this.u.cam.value.copy(cam.position);
    this.u.aspect.value = cam.aspect;
  }
}

export const MOODS: Mood[] = [
  // Bergsee am Morgen
  { top: 0x2b6cb8, mid: 0x86b9e0, low: 0xdfe6e2, sun: 0xffe2b0, sunDir: [-0.42, 0.62, 0.62], sunI: 3.4, hemiSky: 0xbcd8f2, hemiGround: 0x57583a, hemiI: 0.7, envI: 0.55, fog: [22, 950], cloud: 0.75, cloudTint: 0xf3f4f4, stars: 0, exposure: 0.92, lit: 0.1, disc: 0.55 },
  // Stadt in der Abendsonne
  { top: 0x33507f, mid: 0xd98d63, low: 0xf5b378, sun: 0xffa050, sunDir: [-0.62, 0.36, 0.52], sunI: 3.6, hemiSky: 0x93a3cc, hemiGround: 0x4a3a34, hemiI: 0.75, envI: 0.75, fog: [6, 470], cloud: 0.8, cloudTint: 0xd98f7a, stars: 0, exposure: 0.88, lit: 0.3, disc: 0.8 },
  // Everest: dunkles Blau, hartes Licht
  { top: 0x0a2250, mid: 0x2f66ad, low: 0x86aad2, sun: 0xfff1da, sunDir: [-0.74, 0.58, 0.3], sunI: 4.2, hemiSky: 0x90b4e6, hemiGround: 0x8a97ab, hemiI: 0.65, envI: 0.45, fog: [2, 430], cloud: 0.5, cloudTint: 0xe8eef6, stars: 0.1, exposure: 0.78, lit: 0.1, disc: 0.7 },
  // Tunnel
  { top: 0x141a20, mid: 0x12161a, low: 0x08090a, sun: 0x000000, sunDir: [-0.3, 0.6, 0.9], sunI: 1.5, hemiSky: 0x8a97a4, hemiGround: 0x5a4030, hemiI: 1.1, envI: 0.3, fog: [300, 1200], cloud: 0, cloudTint: 0x000000, stars: 0, exposure: 1.0, lit: 0.1, disc: 0 },
  // Kommando bei Mondlicht
  { top: 0x040a1c, mid: 0x12284a, low: 0x3a5570, sun: 0xb8d0ff, sunDir: [0.5, 0.6, 0.6], sunI: 3.0, hemiSky: 0x5c82bd, hemiGround: 0x4a4036, hemiI: 1.0, envI: 0.9, fog: [2, 330], cloud: 0.45, cloudTint: 0x31415c, stars: 1, exposure: 1.15, lit: 0.5, disc: 0.5 },
];
