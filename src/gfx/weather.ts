import * as THREE from 'three';
import { shared } from './atmosphere';
import { LAMP, lampU } from './searchlight';
import { MOODS, skySun, type Sky } from './sky';

export type Forecast = 'auto' | 'clear' | 'cloudy' | 'rain' | 'storm' | 'fog';
/** Wetterlage: Bedeckung, Niederschlag, Dunst, Bodennebel, Gewitter (je 0..1) */
type Pattern = [number, number, number, number, number];
const CLEAR: Pattern = [0.10, 0, 0, 0, 0], FAIR: Pattern = [0.42, 0, 0.12, 0, 0], CLOUDY: Pattern = [0.74, 0, 0.3, 0, 0];
const RAIN: Pattern = [0.93, 0.5, 0.6, 0.15, 0], STORM: Pattern = [1, 1, 0.8, 0.1, 1], MIST: Pattern = [0.28, 0, 0.35, 1, 0];
const DUST: Pattern = [0.5, 0, 1, 0.25, 0];
const FORCED: Record<Exclude<Forecast, 'auto'>, Pattern> = { clear: CLEAR, cloudy: CLOUDY, rain: RAIN, storm: STORM, fog: MIST };

/** Klima je Mission: Lagen von freundlich bis rau, Tageshelligkeit, Frost, Nebelneigung */
const CLIMATE = [
  { seq: [CLEAR, FAIR, CLOUDY, RAIN, STORM], day: 1, cold: false, mist: 0.3 },
  { seq: [CLEAR, FAIR, CLOUDY, RAIN, STORM], day: 0.62, cold: false, mist: 0.15 },
  { seq: [CLEAR, FAIR, CLOUDY, RAIN, STORM], day: 1, cold: true, mist: 0.2 },
  { seq: [CLEAR], day: 0.2, cold: false, mist: 0 },
  { seq: [CLEAR, FAIR, DUST, CLOUDY, STORM], day: 0.16, cold: false, mist: 0 },
  { seq: [FAIR, CLOUDY, CLOUDY, RAIN, STORM], day: 0.2, cold: false, mist: 0.55 },
];

const hash = (a: number, b: number) => { let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const sstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Regen oder Schnee als Schwarm kurzer Striche rund um die Spielebene, bewegt wird auf der GPU. */
class Precip {
  readonly mesh: THREE.Mesh;
  readonly u = {
    uBox: { value: new THREE.Vector3(190, 110, 96) }, uCen: { value: new THREE.Vector3() }, uOff: { value: new THREE.Vector2() }, uVel: { value: new THREE.Vector2() },
    uSz: { value: new THREE.Vector2(0.06, 0.05) }, uTurb: { value: 0 }, uT: shared.uTime, uCol: { value: new THREE.Color() }, uA: { value: 0.4 }, uRound: { value: 0 }, ...lampU,
  };
  constructor(private n: number) {
    const p = new Float32Array(n * 12), c = new Float32Array(n * 8), ix: number[] = [];
    for (let i = 0; i < n; i++) {
      const s = [Math.random(), Math.random(), Math.random()];
      for (let k = 0; k < 4; k++) { p.set(s, i * 12 + k * 3); c.set([k & 1 ? 1 : -1, k & 2 ? 1 : -1], i * 8 + k * 2); }
      ix.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 1, i * 4 + 3, i * 4 + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('aC', new THREE.BufferAttribute(c, 2)); g.setIndex(ix);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: this.u,
      vertexShader: /* glsl */`attribute vec2 aC; uniform vec3 uBox, uCen; uniform vec2 uOff, uVel, uSz; uniform float uTurb, uT; varying vec2 vC; varying float vA, vL;
        ${LAMP}
        void main(){
          vec3 s = position; float sp = 0.7 + 0.6 * fract(s.z * 13.7 + s.x * 7.1);
          vec3 q = s * uBox; q.xy += uOff * sp;
          q.x += sin(uT * 1.3 + s.y * 37.0) * uTurb; q.z += cos(uT * 1.1 + s.x * 41.0) * uTurb;
          q = mod(q - uCen + uBox * 0.5, uBox) - uBox * 0.5 + uCen;
          vec2 v = uVel * sp; float l = length(v), L = l * uSz.y + uSz.x; vec2 n = v / (l + 1e-4), sd = vec2(-n.y, n.x);
          q.xy += n * aC.y * L * 0.5 + sd * aC.x * uSz.x * 0.5;
          vec4 m = viewMatrix * vec4(q, 1.0); gl_Position = projectionMatrix * m;
          vL = lampLight(q); vC = aC; vA = smoothstep(3.0, 14.0, -m.z) * (0.55 + 0.45 * fract(s.y * 57.0));
        }`,
      fragmentShader: /* glsl */`uniform vec3 uCol; uniform float uA, uRound; varying vec2 vC; varying float vA, vL;
        void main(){ float a = mix((1.0 - abs(vC.x)) * (1.0 - vC.y * vC.y), smoothstep(1.0, 0.25, length(vC)), uRound);
          gl_FragColor = vec4(uCol + vec3(1.0, 0.94, 0.82) * vL, min(uA * a * vA * (1.0 + 1.5 * vL), 1.0));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 18;
  }
  /** Anteil des Schwarms, der gezeichnet wird; der Rest kostet nichts */
  amount(a: number) { this.mesh.geometry.setDrawRange(0, Math.ceil(this.n * Math.min(1, a)) * 6); }
}

/** Puffer für den Blitz, groß genug für den längsten: Ein neuer Blitz schreibt nur hinein und legt im Flug nichts an */
const BOLT = 700;
function boltGeometry() {
  const g = new THREE.BufferGeometry(), a = (d: THREE.TypedArray, n: number) => new THREE.BufferAttribute(d, n).setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('position', a(new Float32Array(BOLT * 3), 3)); g.setAttribute('color', a(new Float32Array(BOLT * 3), 3)); g.setIndex(a(new Uint16Array(BOLT * 3), 1)); g.setDrawRange(0, 3);
  return g;
}

/**
 * Wetter einer Mission: Fronten ziehen mit der Spielzeit durch, Boden wird nass und trocknet,
 * Schnee bleibt liegen, Gewitter blitzen und donnern. Rein sichtbar, die Flugphysik rechnet
 * weiter mit dem Wind der Simulation.
 */
export class Weather {
  readonly group = new THREE.Group();
  /** Aktuelle Lage, geglättet */
  cover = 0; precip = 0; haze = 0; mist = 0; storm = 0;
  /** Nässe und Neuschnee auf dem Boden, 0..1 */
  wet = 0; fresh = 0;
  flash = 0;
  forecast: Forecast = 'auto';
  /** Sturmfront der Nachtsuche 0..1: Sie zieht mit der Uhr der Mission auf */
  front = 0;
  onThunder: (vol: number, delay: number) => void = () => {};
  private rain = new Precip(3200); private snow = new Precip(2600);
  /** Regen und Schnee: sollen sich nicht im See spiegeln, der Blitz schon */
  get drops(): THREE.Object3D[] { return [this.rain.mesh, this.snow.mesh]; }
  private bolt: THREE.Mesh; private boltT = 0; private next = 4;
  private mission = 0; private seed = 0; private stage = 1; private fresh0 = true;
  private drift = new THREE.Vector2();
  private c = { a: new THREE.Color(), b: new THREE.Color(), g: new THREE.Color() };

  constructor(private sky: Sky, private scene: THREE.Scene, private renderer: THREE.WebGLRenderer, private sun: THREE.DirectionalLight, private hemi: THREE.HemisphereLight) {
    this.snow.u.uRound.value = 1;
    this.bolt = new THREE.Mesh(boltGeometry(), new THREE.MeshBasicMaterial({ color: 0xdfeaff, vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide }));
    this.bolt.frustumCulled = false; this.bolt.visible = false; this.bolt.renderOrder = 17;
    this.group.add(this.rain.mesh, this.snow.mesh, this.bolt);
  }
  get cold() { return CLIMATE[this.mission].cold; }
  get raining() { return this.cold ? 0 : this.precip; }
  get snowing() { return this.cold ? this.precip : 0; }

  start(mission: number, seed: number, stage: number) {
    this.mission = mission; this.seed = Math.round(seed * 1e6) | 0; this.stage = stage; this.fresh0 = true;
    this.next = 3 + Math.random() * 5; this.flash = 0; this.bolt.visible = false;
    const m = MOODS[mission], s = skySun(m.skySun[0], m.skySun[1]);
    shared.uSkySun.value.copy(s.f); this.sky.u.uSunTrue.value.copy(s.t); this.sky.u.uMoon.value = m.moon ? 1 : 0;
    this.sky.u.uLight.value.set(...m.sunDir).normalize();
    shared.uLit.value = m.lit;
  }

  /** Lage zur Spielzeit t: alle 80 Sekunden zieht die nächste Front auf */
  private target(t: number): Pattern {
    if (this.forecast !== 'auto' && this.mission !== 3) return this.cold && this.forecast === 'storm' ? [1, 1, 0.9, 0.2, 0.8] : FORCED[this.forecast];
    const cl = CLIMATE[this.mission], base = Math.min(3.3, 0.4 + (this.stage - 1) * (this.mission === 5 ? 0.3 : 0.62)) + this.front * 2.6;
    const at = (i: number): Pattern => {
      const k = Math.min(cl.seq.length - 1, Math.max(0, Math.round(base + (hash(this.seed, i) - 0.5) * 2.2)));
      return k < 2 && hash(this.seed + 17, i) < cl.mist ? MIST : cl.seq[k];
    };
    const ph = t / 80 + hash(this.seed, 99), i = Math.floor(ph), f = sstep(0.55, 1, ph - i), a = at(i), b = at(i + 1);
    return a.map((v, k) => v + (b[k] - v) * f) as Pattern;
  }

  private strike(cam: THREE.PerspectiveCamera, width: number) {
    const x = cam.position.x + (Math.random() * 2 - 1) * width * 0.9, z = -110 - Math.random() * 300, top = cam.position.y + 150;
    const g = this.bolt.geometry, P = g.attributes.position as THREE.BufferAttribute, C = g.attributes.color as THREE.BufferAttribute, I = g.index!, w = 0.16 + (-z) * 0.0011;
    let nv = 0, ni = 0;
    // Zackenlinie aus kurzen Stücken: heller Kern, darum ein breiter, schwacher Schein
    const run = (x0: number, y0: number, y1: number, jit: number, w0: number) => {
      const n = Math.max(6, Math.round((y0 - y1) / 4.5)), path: [number, number][] = [];
      let px = x0, dr = 0;
      for (let i = 0; i <= n; i++) {
        dr = dr * 0.6 + (Math.random() - 0.5) * jit; px += dr;
        path.push([px, y0 + ((y1 - y0) * i) / n]);
        if (w0 === w && i > 4 && i < n - 4 && Math.random() < 0.07) branch.push([px, path[i][1]]);
      }
      for (const [k, lum] of [[1, 1], [7, 0.1]]) {
        const b = nv;
        if (nv + path.length * 2 > BOLT) return;
        path.forEach(([qx, qy], i) => {
          const ww = w0 * k * (1 - 0.5 * (i / n));
          P.setXYZ(nv, qx - ww, qy, z); C.setXYZ(nv++, lum, lum, lum); P.setXYZ(nv, qx + ww, qy, z); C.setXYZ(nv++, lum, lum, lum);
          if (i < n) for (const o of [0, 1, 2, 1, 3, 2]) I.setX(ni++, b + i * 2 + o);
        });
      }
    };
    const branch: [number, number][] = [];
    run(x, top, cam.position.y - 90, 3.2, w);
    for (const [bx, by] of branch.slice(0, 4)) run(bx + 0.01, by, by - 25 - Math.random() * 50, 4.2, w * 0.5);
    for (const [a, k] of [[P, nv * 3], [C, nv * 3], [I, ni]] as const) { a.addUpdateRange(0, k); a.needsUpdate = true; }
    g.setDrawRange(0, ni);
    this.bolt.visible = true; this.boltT = 0;
    shared.uCloud.value.w = ((x - cam.position.x) / -z) * 9;
    const far = Math.hypot(z, x - cam.position.x);
    this.onThunder(Math.max(0.25, 1 - far / 520), 0.25 + far / 340);
  }

  /**
   * @param t Spielzeit der Simulation, @param wind Wind der Simulation in m/s, @param dist Abstand Kamera–Spielebene,
   * @param base Höhe, auf der Bodennebel liegt, @param mpp Meter je Bildpunkt auf der Spielebene
   */
  update(dt: number, t: number, wind: number, cam: THREE.PerspectiveCamera, dist: number, base: number, mpp: number, quality: number) {
    const m = MOODS[this.mission], cl = CLIMATE[this.mission], T = this.target(t), k0 = this.fresh0 ? 1 : 1 - Math.exp(-dt / 5);
    this.cover += (T[0] - this.cover) * k0; this.precip += (T[1] - this.precip) * k0; this.haze += (T[2] - this.haze) * k0;
    this.mist += (T[3] - this.mist) * k0; this.storm += (T[4] - this.storm) * k0;
    const rain = this.raining, snow = this.snowing;
    if (this.fresh0) { this.wet = rain > 0.2 ? 0.9 : 0; this.fresh = snow > 0.2 ? 0.7 : 0; this.fresh0 = false; }
    this.wet = Math.min(1, Math.max(0, this.wet + (rain > 0.03 ? rain * 0.14 : -0.012 * (1.3 - this.cover)) * dt));
    this.fresh = Math.min(1, Math.max(0, this.fresh + (snow > 0.03 ? snow * 0.05 : -(this.cold ? 0.004 : 0.05)) * dt));

    // Blitz: flackert kurz, der Donner folgt je nach Entfernung
    if (this.storm > 0.4 && !this.cold) {
      this.next -= dt * this.storm;
      if (this.next <= 0) { this.next = 3.5 + Math.random() * 9; this.strike(cam, dist * 0.5 * cam.aspect); }
    }
    this.boltT += dt;
    this.flash = this.bolt.visible ? Math.max(0, Math.exp(-this.boltT * 8) * (0.65 + 0.35 * Math.sin(this.boltT * 75))) : 0;
    if (this.boltT > 0.45) this.bolt.visible = false;
    (this.bolt.material as THREE.MeshBasicMaterial).opacity = Math.min(1, this.flash * 2.5);

    // Himmel und Licht
    const k = sstep(0.45, 0.95, this.cover), s = this.storm, { a, b, g } = this.c, day = cl.day;
    const cl1 = this.sky.u.uCloudLit.value, cl0 = this.sky.u.uCloudDark.value;
    cl1.set(m.cloudTint).multiplyScalar(m.moon ? 0.5 : 1).lerp(a.set(0xb9c0c7).multiplyScalar(day), k * 0.96).multiplyScalar(1 - 0.35 * s);
    cl0.set(m.zen).lerp(b.set(m.cloudTint), 0.42).multiplyScalar(m.moon ? 0.45 : 0.72).lerp(a.set(0x535c66).multiplyScalar(day), k).multiplyScalar(1 - 0.55 * s);
    const deck = sstep(0.75, 1, this.cover);
    shared.uZen.value.set(m.zen).lerp(a.set(0x67727f).multiplyScalar(day), k).multiplyScalar(1 - 0.5 * s).lerp(a.copy(cl0).lerp(cl1, 0.33 - 0.2 * s), deck);
    shared.uHor.value.set(m.hor).lerp(a.set(0xa9b1b8).multiplyScalar(day), Math.min(1, k * 0.97 + this.mist * 0.35)).multiplyScalar(1 - 0.42 * s).lerp(a.copy(cl0).lerp(cl1, 0.7), deck * 0.8);
    // Im Nebel verblasst auch der Himmel darüber
    shared.uZen.value.lerp(shared.uHor.value, this.mist * 0.6);
    const open = Math.pow(1 - k, 1.5);
    shared.uGlow.value.set(m.sun).multiplyScalar(m.glow * open * (1 + this.haze * 0.6 + this.mist * 0.8));
    this.sky.u.uDisc.value.set(m.sun).multiplyScalar((m.moon ? 1.6 : 2.4) * (1 - k * 0.97));
    this.sky.u.uStars.value = m.stars * (1 - k) * (1 - this.haze * 0.6);
    this.sky.u.uSpot.value.set(m.sun).multiplyScalar(6 * (1 - k));
    shared.uCloud.value.x = this.cover; shared.uCloud.value.y = s; shared.uCloud.value.z = this.flash * (0.25 + 0.6 * day);
    this.sun.color.set(m.sun).lerp(g.set(0xc8d0d8), k * 0.8); this.sun.intensity = m.sunI * (1 - 0.9 * k);
    this.hemi.color.set(m.hemiSky).lerp(g.set(0xb4bcc6), k * 0.7); this.hemi.groundColor.set(m.hemiGround);
    this.hemi.intensity = m.hemiI * (1 + 0.55 * k) * (1 - 0.3 * s) + this.flash * 2.2;
    this.renderer.toneMappingExposure = m.exposure * (1 + 0.1 * k - 0.1 * s);
    shared.uTier.value.y = this.renderer.toneMappingExposure;
    this.sky.light(m.envI * (1 - 0.2 * k) + this.flash);

    // Dunst, Bodennebel, Wolkenschatten, Nässe
    const fog = this.scene.fog as THREE.Fog;
    fog.near = dist + m.fog[0]; fog.far = m.fog[1] * (1 + 2.5 * this.haze + 5 * this.precip + 2 * this.mist);
    shared.uFog.value.set(0.03 * this.haze + 0.1 * this.precip + 0.04 * this.mist, this.mist * 0.035 + this.precip * 0.004, 0.065, base);
    this.drift.x += (wind * 0.0007 + 0.0005) * dt; this.drift.y += 0.00012 * dt;
    shared.uWind.value.set(this.drift.x % 64, this.drift.y % 64, wind, Math.min(1, Math.abs(wind) / 10));
    shared.uWx.value.set(this.wet, this.fresh, rain, (1 - k) * sstep(0.15, 0.5, this.cover) * 0.6);

    // Niederschlag: Regen fällt schnell und schräg im Wind, Schnee treibt
    const r = this.rain, n = this.snow, w = Math.max(0.05, mpp * 1.25);
    const set = (p: Precip, amt: number, vx: number, vy: number, wd: number, len: number, turb: number, alpha: number) => {
      p.mesh.visible = amt > 0.004;
      if (!p.mesh.visible) return;
      p.amount(amt * [0.4, 0.75, 1][quality]); p.u.uVel.value.set(vx, vy); p.u.uOff.value.x += vx * dt; p.u.uOff.value.y += vy * dt;
      p.u.uSz.value.set(wd, len); p.u.uTurb.value = turb; p.u.uA.value = alpha;
      p.u.uCen.value.set(cam.position.x, cam.position.y - 6, -16);
      p.u.uCol.value.copy(shared.uHor.value).multiplyScalar(0.9).addScalar(0.12 * day + this.flash);
    };
    set(r, rain, wind * 0.9, -13, w, 0.075, 0, 0.5);
    set(n, this.cold ? Math.max(snow, Math.min(0.3, 0.08 + Math.abs(wind) * 0.02)) : 0, wind * 1.1, -1.6 - snow, Math.max(0.13, w * 1.7), 0.012, 0.9, 0.85);
  }
}
