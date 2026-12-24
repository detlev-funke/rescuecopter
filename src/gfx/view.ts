import * as THREE from 'three';
import { C, Ev, Flag, H, HELI_STRIDE, Kind, Mission, Mode, NODES, Part, partOf, O_EV, O_GUNS, O_HELI, O_JETS, O_PEOPLE, O_ROPE, O_SHOTS, PEOPLE_STRIDE, Phase, St, Trouble, type Sim } from '../sim';
import { Flakes, Particles } from './particles';
import { glow, glowTexture, Helicopter, LEG, LIVERIES, SKID_X, SKID_Y, type Parts } from './helicopter';
import { Debris, Survivors } from './damage';
import { Level } from './level';
import { initShared, plain, shared } from './materials';
import { Sky } from './sky';
import { Weather } from './weather';
import { Crowd } from './people';
import { AutoTier, Governor } from './governor';
import { Meter } from './meter';
import { assignDepth, SunShadow } from './shadow';
import { pixelRatio, setTier, tier } from './tier';
import { clearLamps, Searchlight } from './searchlight';

export type Focus = 'heli0' | 'heli1' | 'runner' | 'both';
const MT = new THREE.Matrix4();
const damp = (a: number, b: number, k: number, dt: number) => a + (b - a) * (1 - Math.exp(-k * dt));

/** Alles Sichtbare: Szene, Kamera, Effekte. Liest nur, ändert die Simulation nie. */
export class View {
  readonly renderer: THREE.WebGLRenderer;
  readonly cam = new THREE.PerspectiveCamera(28, 2, 2, 1600);
  private scene = new THREE.Scene();
  private sky: Sky;
  readonly weather: Weather;
  private sun = new THREE.DirectionalLight(0xffffff, 3);
  private hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
  private fx = new Particles();
  private flakes = new Flakes();
  private crowd = new Crowd();
  private debris = new Debris();
  private crew = new Survivors();
  private parts: Parts[] = []; private clock = 0;
  private level: Level | null = null;
  private helis: Helicopter[] = [];
  private lamps: Searchlight[] = [];
  private ropes: THREE.Mesh[] = [];
  private hooks: THREE.Group[] = [];
  private guns: { root: THREE.Group; barrel: THREE.Group }[] = [];
  private jets: THREE.Group[] = [];
  private shots: THREE.InstancedMesh;
  private flash = new THREE.PointLight(0xffa050, 0, 120, 1.6);
  private fire: THREE.Mesh;
  private levelV = -1; private solidsV = -1; private mission = -1;
  private fp = new THREE.Vector3(0, 20, 0);
  private lead = 0; private zoom = 42; private shake = 0; private time = 0;
  private dustT = 0; private smokeT = 0;
  focus: Focus = 'heli0';
  /** Menü: Kamera dicht am Hubschrauber, nach rechts gerückt */
  menu = 0;
  private quality = 2;
  private shade: SunShadow;
  private gov = new Governor(); private tierAuto: AutoTier;
  /** Messwerte des laufenden Spiels, für den Fehlerbericht */
  readonly meter = new Meter();

  constructor(private canvas: HTMLCanvasElement, private sim: Sim) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    // Die eingebaute Prüfung wartet nach jedem Shader auf den Treiber; warm() fragt stattdessen einmal am Ende nach
    this.renderer.debug.checkShaderErrors = false;
    initShared();
    this.sky = new Sky();
    this.weather = new Weather(this.sky, this.scene, this.renderer, this.sun, this.hemi);
    this.scene.fog = new THREE.Fog(0x808080, 100, 0.001);
    const s = this.sun.shadow;
    s.bias = -0.0006;
    Object.assign(s.camera, { left: -75, right: 75, top: 60, bottom: -60, near: 10, far: 420 });
    this.shade = new SunShadow(this.renderer, this.sun); this.shade.size(this.quality);
    let ls: Storage | null = null; try { ls = localStorage; } catch { /* privat surfen */ }
    this.tierAuto = new AutoTier(ls, matchMedia('(pointer: coarse)').matches);
    this.shots = new THREE.InstancedMesh(new THREE.PlaneGeometry(3.6, 0.5), new THREE.MeshBasicMaterial({ map: glowTexture(), color: 0xffc070, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }), 96);
    this.shots.frustumCulled = false; this.shots.count = 0;
    this.fire = this.fireWall();
    this.scene.add(this.sky.mesh, this.sun, this.sun.target, this.hemi, this.fx.points, this.flakes.points, this.crowd.group, this.debris.group, this.crew.group, this.shots, this.flash, this.fire, this.weather.group);
    this.apply(this.quality);
  }

  resize() {
    const w = this.canvas.clientWidth || innerWidth, h = this.canvas.clientHeight || innerHeight, full = pixelRatio(w, h, this.quality), r = this.renderer;
    tier.px = h * full;
    r.setPixelRatio(full * this.gov.scale);
    r.setSize(w, h, false);
    this.cam.aspect = w / h;
    this.cam.updateProjectionMatrix();
    const H = h * full * this.gov.scale, px = H / (2 * Math.tan((this.cam.fov * Math.PI) / 360));
    this.fx.u.px.value = px; this.flakes.u.px.value = px; this.fx.u.top.value = Math.min(H * 0.36, 500); this.fx.area = H * H * this.cam.aspect;
  }
  /** Andere Simulation zeigen (Rückblick im Fehlerbericht) */
  use(s: Sim) { if (s !== this.sim) { this.sim = s; this.levelV = -1; } }
  get gfxLevel() { return this.quality; }
  /** Maßstab der gezeichneten Auflösung, 1 = volle Schärfe der Stufe */
  get scale() { return this.gov.scale; }
  setQuality(q: number) { if (this.auto) q = this.tierAuto.next(this.gov); if (q !== this.quality) this.cold = true; this.apply(q); }
  private apply(q: number) { this.quality = q; this.gov.reset(); if (!this.auto) this.gov.step = 0; setTier(q); shared.uTier.value.x = q; this.shade.size(q); this.resize(); }
  /** Nach einem Levelaufbau oder Wechsel der Grafikstufe ist noch nicht alles einmal gezeichnet worden */
  private cold = true;
  /** Falsch, solange Shader übersetzt werden und noch das alte Bild steht; das Spiel wartet so lange */
  get ready() { return !this.cold && this.version === this.levelV; }
  private get version() { return this.sim.starts * 1e4 + this.sim.cur[H.level]; }
  private since = 0;
  /**
   * Alle Shader der Szene in Auftrag geben, ohne auf den Treiber zu warten; false, solange noch welche in Arbeit sind.
   * Danach bleibt jedes Programm bestehen, auch wenn sein letztes Material verschwindet.
   */
  private compile(): boolean {
    const r = this.renderer, progs = r.info.programs as unknown as { usedTimes: number; keep?: boolean; isReady(): boolean }[];
    r.compile(this.scene, this.cam);
    // Schattenwerfer gesondert: ihr Tiefenmaterial kennt compile() nicht
    const g = new THREE.Group(), seen = new Set<THREE.Material>();
    this.scene.traverse((o) => {
      const m = o as THREE.InstancedMesh, d = m.customDepthMaterial;
      if (!m.castShadow || !d || seen.has(d)) return;
      seen.add(d); g.add(m.isInstancedMesh ? new THREE.InstancedMesh(m.geometry, d, 1) : new THREE.Mesh(m.geometry, d));
    });
    const t = r.getRenderTarget(); r.setRenderTarget(this.sun.shadow.map); r.compile(g, this.cam, this.scene); r.setRenderTarget(t);
    for (const o of g.children) if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
    for (const p of progs) if (!p.keep) { p.keep = true; p.usedTimes++; }
    return progs.every((p) => p.isReady());
  }
  /**
   * Alles einmal zeichnen, auch was gerade unsichtbar ist oder außerhalb des Bildes liegt, auf einem einzigen Pixel.
   * Der Grafiktreiber übersetzt Shader und lädt Texturen und Geometrie erst beim ersten Gebrauch. Das soll beim Laden
   * passieren und nicht mitten im Flug, wenn die erste Explosion, der erste Regen oder der erste Fels ins Bild kommt.
   */
  private warm(hide: THREE.Object3D[]) {
    const r = this.renderer, was: [THREE.Object3D, boolean, boolean][] = [], lods: THREE.LOD[] = [];
    this.scene.traverse((o) => {
      was.push([o, o.visible, o.frustumCulled]); o.visible = true; o.frustumCulled = false;
      // Detailstufen blenden sich beim Zeichnen selbst wieder aus, wenn sie weit weg sind: für dieses eine Bild abstellen
      const l = o as THREE.LOD; if (l.isLOD && l.autoUpdate) { l.autoUpdate = false; lods.push(l); }
    });
    r.setScissorTest(true); r.setScissor(0, 0, 1, 1); this.shade.draw();
    r.render(this.scene, this.cam);
    this.level!.lake?.render(r, this.scene, this.cam, hide, this.quality, true);
    r.setScissorTest(false);
    for (const [o, v, f] of was) { o.visible = v; o.frustumCulled = f; }
    for (const l of lods) l.autoUpdate = true;
    this.shade.draw();
    const gl = r.getContext();
    for (const p of r.info.programs as unknown as { program: WebGLProgram; name: string; vertexShader: WebGLShader; fragmentShader: WebGLShader; ok?: boolean }[]) if (!p.ok) {
      p.ok = true;
      if (!gl.getProgramParameter(p.program, gl.LINK_STATUS)) console.error('Shader', p.name, gl.getProgramInfoLog(p.program), gl.getShaderInfoLog(p.vertexShader), gl.getShaderInfoLog(p.fragmentShader));
    }
  }

  private fireWall() {
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { uNoise: shared.uNoise, uTime: shared.uTime },
      vertexShader: 'varying vec2 u; varying vec3 w; void main(){ u = uv; w = (modelMatrix * vec4(position,1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(w,1.0); }',
      fragmentShader: `varying vec2 u; varying vec3 w; uniform sampler2D uNoise; uniform float uTime;
        void main(){ vec2 q = w.xy * 0.022; float a = texture2D(uNoise, q + vec2(-uTime * 0.42, uTime * 0.09)).r; float b = texture2D(uNoise, q * 2.3 + vec2(-uTime * 0.7, -uTime * 0.13)).g;
          float n = a * 0.65 + b * 0.45; float d = (1.0 - u.x) * 95.0; float k = smoothstep(0.0, 26.0, d + (n - 0.62) * 34.0);
          float heat = clamp(k * (0.25 + n * 1.15) - smoothstep(6.0, 60.0, d) * 0.7, 0.0, 1.4);
          vec3 c = mix(vec3(0.05, 0.02, 0.01), vec3(1.6, 0.34, 0.03), smoothstep(0.2, 0.75, heat)); c = mix(c, vec3(2.6, 1.7, 0.55), smoothstep(0.82, 1.25, heat));
          float al = k * smoothstep(0.1, 0.4, k); gl_FragColor = vec4(c * al, al * 0.95);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const g = new THREE.Mesh(new THREE.PlaneGeometry(95, 150).translate(-47.5 + 8, 0, 3), m);
    g.renderOrder = 15; g.visible = false;
    return g;
  }

  private built = ''; private builtSim: Sim | null = null;
  private rebuild() {
    const { sim, scene } = this, m = sim.cur[H.mission], n = sim.cur[H.helis];
    // Neustart nach einem Absturz oder Flug nach dem Menü: Die Landschaft steht schon
    const key = [m, sim.cur[H.stage], sim.cur[H.seed]].join();
    if (this.level && key === this.built && sim === this.builtSim) this.level.sync(true);
    else {
      if (this.level) { scene.remove(this.level.group); this.level.dispose(); }
      this.level = new Level(sim); this.built = key; this.builtSim = sim; this.cold = true;
      if (this.level.lake) this.level.lake.backdrop = [this.sky.mesh];
      scene.add(this.level.group);
      // Zwischen zwei Leveln ist die einzige Stelle, an der sich die Stufe von selbst ändert
      if (this.auto) { const q = this.tierAuto.next(this.gov); if (q !== this.quality) this.apply(q); }
      this.gov.reset();
    }
    this.weather.start(m, sim.cur[H.seed], sim.cur[H.stage]);
    if (this.mission !== m) {
      this.mission = m;
      const f = this.flakes;
      f.points.visible = m === Mission.Commando || m === Mission.Tunnel;
      f.u.col.value.set(m === Mission.Tunnel ? 0xffa860 : 0xc8a878);
      f.u.a.value = 0.35; f.u.s.value = 0.16;
      this.fx.u.light.value.set(m === Mission.Commando ? 0x5a6a86 : m === Mission.Search ? 0x3a4a5c : m === Mission.Tunnel ? 0x6a5a50 : m === Mission.City ? 0xf0c0a0 : 0xffffff);
    }
    for (const h of this.helis) scene.remove(h.root);
    for (const r of this.ropes) scene.remove(r);
    for (const h of this.hooks) scene.remove(h);
    for (const l of this.lamps) scene.remove(l.group);
    clearLamps(); this.lamps = [];
    const dark = m === Mission.Tunnel || m === Mission.Commando || m === Mission.Search;
    this.helis = []; this.ropes = []; this.hooks = [];
    for (let i = 0; i < n; i++) {
      const c = this.craft(i, m === Mission.Commando ? { ...LIVERIES[2], text: i ? 'KSK 05' : 'KSK 04' } : LIVERIES[i], dark);
      this.helis.push(c.heli); this.ropes.push(c.rope); this.hooks.push(c.hook); this.lamps.push(c.lamp); scene.add(c.heli.root, c.rope, c.hook, c.lamp.group);
    }
    this.hide = [this.fx.points, this.flakes.points, ...this.weather.drops, this.shots, ...this.lamps.map((l) => l.flare)];
    const kinds: number[] = [];
    for (let p = 0; p < sim.cur[H.people]; p++) kinds.push(sim.cur[O_PEOPLE + p * PEOPLE_STRIDE + 5]);
    this.crowd.reset(kinds, (dark && m !== Mission.Search) || m === Mission.City);
    this.debris.clear(); this.crew.reset(dark || m === Mission.City, m === Mission.Commando && sim.cur[H.troops] > 0); this.parts = [];
    for (const g of this.guns) scene.remove(g.root);
    for (let i = 0; i < sim.cur[H.guns]; i++) {
      const g = (this.gunPool[i] ??= this.gun()); g.root.position.set(sim.cur[O_GUNS + i * 4], sim.cur[O_GUNS + i * 4 + 1], 0); scene.add(g.root);
    }
    this.guns = this.gunPool.slice(0, sim.cur[H.guns]);
    // Die Jets schon jetzt bauen: Ihre Geometrie entsteht sonst erst im Flug, wenn sie gerufen werden
    if (m === Mission.Commando) while (this.jets.length < 2) this.jets.push(this.jet());
    for (const j of this.jets) j.visible = (j.userData.bomb as THREE.Mesh).visible = false;
    assignDepth(scene);
    this.fx.clear(); this.flash.intensity = 0;
    const o = this.target();
    this.fp.set(o.x, o.y, 0); this.lead = 0; this.shake = 0;
  }
  private gunPool: View['guns'] = [];
  /** Hubschrauber samt Seil, Schlinge und Scheinwerfer; einmal gebaut, bleibt er für alle Level. reset() setzt zurück, was ein Flug an ihm verändert hat */
  private crafts = new Map<string, { heli: Helicopter; rope: THREE.Mesh; hook: THREE.Group; lamp: Searchlight }>();
  private craft(i: number, l: (typeof LIVERIES)[number], dark: boolean) {
    const key = `${i}${l.text}${dark}`, have = this.crafts.get(key);
    if (have) { have.heli.reset(); have.lamp.reset(); return have; }
    const heli = new Helicopter(l, dark), g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(NODES * 6), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(NODES * 6).map((_, k) => (k % 3 === 2 ? 1 : 0)), 3));
    const ix: number[] = [];
    for (let k = 0; k < NODES - 1; k++) ix.push(k * 2, k * 2 + 1, k * 2 + 2, k * 2 + 1, k * 2 + 3, k * 2 + 2);
    g.setIndex(ix);
    const rope = new THREE.Mesh(g, plain(0xe8892a, 0.8, 0, { side: THREE.DoubleSide, emissive: 0xe8892a, emissiveIntensity: dark ? 0.35 : 0.08 }));
    rope.frustumCulled = false;
    const hook = new THREE.Group();
    hook.add(new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.1, 8, 20).rotateX(1.35), plain(0xff5a1f, 0.55, 0, { emissive: 0xff4a10, emissiveIntensity: 0.35 })),
      new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8).translate(0, 0.42, 0), plain(0x2a2d30, 0.4, 0.8)));
    if (dark) hook.add(glow(0xff8a3a, 1.6));
    const c = { heli, rope, hook, lamp: new Searchlight(i) }; this.crafts.set(key, c);
    return c;
  }

  private gun() {
    const m = plain(0x4c5140, 0.6, 0.3), root = new THREE.Group(), barrel = new THREE.Group();
    const add = (g: THREE.BufferGeometry, p: THREE.Object3D) => { const o = new THREE.Mesh(g, m); o.castShadow = true; p.add(o); };
    add(new THREE.CylinderGeometry(1.7, 2.1, 0.8, 16).translate(0, 0.4, 0), root);
    add(new THREE.CylinderGeometry(0.9, 1.2, 1.2, 12).translate(0, 1.3, 0), root);
    barrel.position.y = 2.2;
    add(new THREE.BoxGeometry(1.7, 0.9, 1.5), barrel);
    for (const z of [-0.35, 0.35]) add(new THREE.CylinderGeometry(0.1, 0.13, 3.2, 8).rotateZ(-Math.PI / 2).translate(2, 0.05, z), barrel);
    const l = glow(0xff3a20, 1.6); l.position.set(-0.3, 0.8, 0.8); barrel.add(l);
    root.add(barrel);
    return { root, barrel };
  }
  private jet() {
    const g = new THREE.Group(), m = plain(0x59636c, 0.45, 0.4);
    const add = (q: THREE.BufferGeometry) => { const o = new THREE.Mesh(q, m); o.castShadow = true; g.add(o); };
    add(new THREE.CylinderGeometry(0.62, 0.75, 9, 14).rotateZ(-Math.PI / 2));
    add(new THREE.ConeGeometry(0.62, 3.4, 14).rotateZ(-Math.PI / 2).translate(6.2, 0, 0));
    const w = new THREE.Shape(); w.moveTo(2.2, 0); w.lineTo(-3.4, 4.6); w.lineTo(-4.2, 4.6); w.lineTo(-3.9, 0); w.lineTo(-4.2, -4.6); w.lineTo(-3.4, -4.6);
    add(new THREE.ExtrudeGeometry(w, { depth: 0.14, bevelEnabled: false }).rotateX(Math.PI / 2));
    const f = new THREE.Shape(); f.moveTo(-2.4, 0); f.lineTo(-4.3, 2.5); f.lineTo(-5.1, 2.5); f.lineTo(-4.5, 0);
    for (const z of [-0.7, 0.7]) add(new THREE.ExtrudeGeometry(f, { depth: 0.1, bevelEnabled: false }).translate(0, 0.4, z));
    add(new THREE.SphereGeometry(0.55, 12, 8).scale(2, 1, 0.8).translate(2.8, 0.55, 0));
    const b = glow(0xff9a50, 5); b.position.x = -5.4; g.add(b);
    const s = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 1.4, 4, 8).rotateZ(Math.PI / 2), plain(0x2c302c, 0.6)); s.name = 'bomb'; this.scene.add(s); g.userData.bomb = s;
    this.scene.add(g);
    return g;
  }

  private target() {
    const { sim } = this, v = sim.view, h = (i: number, f: number) => sim.heli(i, f);
    const two = sim.cur[H.helis] > 1;
    const i = this.focus === 'heli1' && two ? 1 : 0;
    const r = sim.cur[H.runner];
    if (r >= 0 && (this.focus === 'runner' || this.focus === 'both')) {
      const o = O_PEOPLE + r * PEOPLE_STRIDE, st = sim.cur[o + 4];
      if (st === St.Wait) {
        if (this.focus === 'runner') return { x: v[o], y: v[o + 1] + 6, vx: v[o + 2] * 0.6, dir: sim.cur[o + 6], span: 0, spanY: 0 };
        return { x: (v[o] + h(0, C.x)) / 2, y: (v[o + 1] + h(0, C.y)) / 2, vx: 0, dir: 0, span: Math.abs(v[o] - h(0, C.x)), spanY: Math.abs(v[o + 1] - h(0, C.y)) };
      }
    }
    const ry = -h(i, C.rope) * 0.36; // bei ausgefahrenem Seil mehr nach unten zeigen
    if (this.focus === 'both' && two) return { x: (h(0, C.x) + h(1, C.x)) / 2, y: (h(0, C.y) + h(1, C.y)) / 2, vx: 0, dir: 0, span: Math.abs(h(0, C.x) - h(1, C.x)), spanY: Math.abs(h(0, C.y) - h(1, C.y)) };
    return { x: h(i, C.x), y: h(i, C.y) + ry, vx: h(i, C.vx), dir: h(i, C.dir), span: 0, spanY: 0 };
  }

  /** Ereignisse eines Simulationsschritts in Effekte übersetzen */
  events() {
    const { sim, fx, debris } = this, r = Math.random;
    if (sim.cur[H.events]) this.meter.note(`Ereignis ${[...Array(sim.cur[H.events]).keys()].map((i) => sim.cur[O_EV + i * 4])}`);
    for (let i = 0; i < sim.cur[H.events]; i++) {
      const o = O_EV + i * 4, k = sim.cur[o], x = sim.cur[o + 1], y = sim.cur[o + 2];
      const v = sim.cur[o + 3], b = O_HELI + (sim.cur[H.helis] > 1 && Math.abs(sim.cur[O_HELI + HELI_STRIDE] - x) < Math.abs(sim.cur[O_HELI] - x) ? HELI_STRIDE : 0), hx = sim.cur[b + C.vx], hy = sim.cur[b + C.vy];
      const paint = this.mission === Mission.Commando ? LIVERIES[2].base : LIVERIES[b > O_HELI ? 1 : 0].base;
      const sparks = (n: number, k: number) => { for (let j = 0; j < n; j++) { const a = r() * 6.28, q = (3 + r() * 11) * k; fx.add({ x, y, z: 0.6 + r() * 0.8, vx: hx * 0.5 + Math.cos(a) * q, vy: hy * 0.3 + Math.sin(a) * q + 2, vz: r() * 6 - 2, life: 0.3 + r() * 0.6, size: 0.3 + r() * 0.2, color: r() > 0.4 ? 0xffc45a : 0xfff0c0, add: 1, drag: 0.4, g: 17 }); } };
      if (k === Ev.Crash) {
        if (v > 0) { fx.explosion(x, y, 1.1); this.flash.position.set(x, y + 2, 8); this.flash.intensity = 4000; this.shake = 1.6; debris.throw(16, x, y, hx, hy, 2.2, paint); debris.throw(4, x, y + 1.5, hx, hy, 3, 0x24272a, true); }
        else { this.shake = Math.max(this.shake, 0.7); for (let j = 0; j < 14; j++) fx.add({ x: x + r() * 5 - 2.5, y: y - 0.8, z: r() * 3 - 1, vx: r() * 6 - 3, vy: 1 + r() * 3, life: 1.2 + r(), size: 1.3, grow: 2.2, color: 0x8d8478, alpha: 0.4, drag: 1.2, g: -0.4 }); }
      }
      if (k === Ev.Scrape) { sparks(4 + Math.round(v * 8), 0.8); this.shake = Math.max(this.shake, 0.25 + v * 0.2); }
      if (k === Ev.Bump) {
        this.shake = Math.max(this.shake, Math.min(1.2, 0.2 + v * 0.09)); if (v > 3.5) { sparks(Math.min(16, v * 1.5) | 0, 0.8); debris.throw(Math.min(7, (v - 2) / 1.6) | 0, x, y, hx, hy, 0.7, paint); }
        const wet = y < sim.cur[H.water] + 0.6;
        for (let j = 0; j < Math.min(16, 3 + v * 1.4); j++) fx.add({ x: x + r() * 3 - 1.5, y: y + 0.2, z: r() * 3 - 1, vx: r() * 8 - 4, vy: wet ? 3 + r() * v : r() * 2.5, life: 0.7 + r() * 0.5, size: wet ? 0.7 : 1, grow: 2, color: wet ? 0xdfeaf2 : 0xb5ab9a, alpha: 0.4, g: wet ? 8 : 0 });
      }
      if (k === Ev.Blade) {
        sparks(4 + Math.round(Math.min(1, v) * 14), 1.4); this.shake = Math.max(this.shake, 0.4 + Math.min(1, v) * 0.6);
        if (v > 1.5) debris.throw(5, x, y, hx, hy, 3.2, 0x24272a, true); else if (v > 0.45) debris.throw(1, x, y, hx, hy, 2.4, 0x24272a, true);
      }
      if (k === Ev.Boom) { fx.explosion(x, y + 1, 1.25); this.flash.position.set(x, y + 5, 9); this.flash.intensity = 4500; this.shake = Math.max(this.shake, 0.6); }
      if (k === Ev.Hit) { fx.explosion(x, y, 0.32); this.shake = 0.8; }
      if (k === Ev.Touch) for (let j = 0; j < 10; j++) fx.add({ x: x + r() * 4 - 2, y: y + 0.2, vx: r() * 8 - 4, vy: r() * 1.5, life: 0.8, size: 1, grow: 2, color: 0xb5ab9a, alpha: 0.3 });
      // Fels oder Gerüst sackt ab
      if (k === Ev.Event && sim.cur[o + 3] === Trouble.Fall) { this.shake = Math.max(this.shake, 0.5); for (let j = 0; j < 26; j++) fx.add({ x: x + r() * 10 - 5, y: y - r() * 5, z: r() * 5 - 1, vx: r() * 6 - 3, vy: r() * 2, life: 1.6 + r(), size: 1.4, grow: 2.2, color: 0xa39a8a, alpha: 0.4, drag: 1 }); }
      if (k === Ev.Shot) fx.add({ x: x + r(), y: y + 0.6, life: 0.12, size: 3.2, color: 0xffc070, add: 1 });
      if (k === Ev.Saved || k === Ev.Secure) for (let j = 0; j < 16; j++) { const a = r() * 6.28; fx.add({ x, y: y + 1.5, vx: Math.cos(a) * 6, vy: Math.sin(a) * 6 + 3, life: 0.9, size: 0.5, color: 0x9dffb0, add: 1, g: 6 }); }
    }
  }

  /**
   * live: aus der Bildschleife des Spiels. Nur dann darf das Laden über mehrere Bilder gehen, und nur dann regelt der Takt die
   * Auflösung. Alle anderen Aufrufer (Rückblick, Bildschirmfoto, Werkzeuge) bekommen sofort ein fertiges Bild.
   */
  render(dt: number, live = false) {
    const { sim, fx, debris } = this, v = sim.view, c = sim.cur, t0 = performance.now(), gap = live && this.last ? t0 - this.last : 0;
    if (live) {
      this.last = t0; this.meter.frame(gap, this.js);
      // Vor dem Zeichnen, denn eine neue Größe löscht das Bild
      if (dt > 0 && !this.cold && this.auto && !document.hidden && this.gov.frame(gap)) { this.resize(); this.meter.note(`Auflösung ${this.gov.scale}`); }
    } else this.last = 0;
    if (this.version !== this.levelV) { this.meter.note('Level'); this.rebuild(); this.levelV = this.version; this.solidsV = c[H.solids]; }
    if (c[H.solids] !== this.solidsV) { this.level!.sync(); this.solidsV = c[H.solids]; this.meter.note('Hindernisse'); }
    this.time += dt;
    const t = this.time, wind = c[H.wind];
    shared.uTime.value = t % 1000;
    shared.uFireX.value = this.mission === Mission.Tunnel ? v[H.chaser] : -1e4;

    // Kamera: der Hubschrauber bleibt im hinteren Drittel, voraus ist Platz
    const o = this.target(), asp = this.cam.aspect;
    let vh = 41 + Math.min(7, Math.abs(o.vx) * 0.28);
    if (this.focus === 'runner' && !o.span) vh = 36;
    if (this.mission === Mission.Tunnel && !this.menu) {
      vh = 46;
      o.y = o.y * 0.45 + (sim.ground(o.x + 10) + sim.ceiling(o.x + 10)) * 0.275 + 2;
    }
    vh = Math.max(vh, 60 / asp, (o.span + 34) / asp, o.spanY + 28);
    vh = Math.min(vh, 105);
    if (this.menu > 0) vh = Math.max(15, 17 / asp);
    this.zoom = damp(this.zoom, vh, this.menu ? 6 : 1.6, dt);
    const vw = this.zoom * asp;
    const lead = this.menu ? 0 : (o.dir * vw) / 6 + o.vx * 0.25;
    this.lead = damp(this.lead, lead, 1.5, dt);
    this.fp.x = damp(this.fp.x, o.x, 14, dt);
    // Ein versinkendes Wrack zieht die Kamera nicht mit unter Wasser: Von dort ist der See nur eine leere Fläche
    if (c[H.water] > -900) o.y = Math.max(o.y, c[H.water] + 1);
    this.fp.y = damp(this.fp.y, o.y, 5, dt);
    this.shake = Math.max(0, this.shake - dt * 1.5);
    const eye = this.focus === 'heli1' && this.helis.length > 1 ? 1 : 0, sick = 1 - partOf(sim.heli(eye, C.parts), Part.Rotor);
    const sh = this.shake * this.shake + (sim.heli(0, C.vrs) || 0) * 0.12 + sick * sim.heli(eye, C.n) * 0.09;
    const dist = this.zoom / 2 / Math.tan((this.cam.fov * Math.PI) / 360);
    const side = this.menu ? -vw * 0.2 * Math.min(1, Math.max(0, asp - 0.9)) : 0, up = this.menu ? (asp < 1 ? -4.2 : 0.8) : -2.2;
    this.cam.position.set(this.fp.x + this.lead + side + Math.sin(t * 61) * sh, this.fp.y + up + dist * 0.075 + Math.cos(t * 53) * sh, dist);
    this.cam.rotation.set(-0.075, 0, 0);
    this.cam.updateMatrixWorld();
    const wx = this.weather, wy = c[H.water] > -900 ? c[H.water] : this.mission === Mission.Everest ? this.fp.y - 45 : sim.ground(this.fp.x) - 4;
    wx.front = c[H.front];
    wx.update(dt, c[H.time], wind, this.cam, dist, wy, this.zoom / tier.px, this.quality);
    const d = this.sky.u.uLight.value, s = this.sun;
    const sx = Math.round(this.cam.position.x / 2) * 2, sy = Math.round(this.fp.y / 2) * 2;
    s.target.position.set(sx, sy - 8, -12);
    s.position.set(sx + d.x * 180, sy - 8 + d.y * 180, -12 + d.z * 180);

    this.level!.update(this.cam, t, wind, this.quality);
    this.dustT += dt; this.smokeT += dt;
    const puff = this.dustT > 0.035, smoke = this.smokeT > 0.06;
    if (puff) this.dustT = 0;
    if (smoke) this.smokeT = 0;

    // Neustart auf demselben Level: Die Szene bleibt stehen, die Trümmer vom letzten Flug nicht
    if (c[H.time] < this.clock) { debris.clear(); this.parts = []; } this.clock = c[H.time];
    debris.sync(sim, c[H.level] * 1000 + c[H.solids]);
    let lost: Parameters<Survivors['update']>[3] = null;
    for (let i = 0; i < this.helis.length; i++) {
      const g = (f: number) => sim.heli(i, f), m = this.helis[i], alive = c[O_ROPE - 64 + i * 32 + C.alive] > 0;
      const p = this.state(i, alive);
      this.lamp(i, alive, t, dt, wind);
      this.ropes[i].visible = this.hooks[i].visible = alive && g(C.rope) > 0.6;
      m.update(g(C.x), g(C.y), g(C.th), g(C.yaw), g(C.n), t, dt, g(C.health), p);
      this.settle(i, p);
      this.burn(i, p, smoke);
      if (!alive) {
        const calm = p.lies && Math.hypot(g(C.vx), g(C.vy)) < 0.6;
        lost ??= { x: g(C.x), y: g(C.y), calm, cabin: g(C.cabin), burnt: p.exploded, high: g(C.agl), wet: c[H.water] > -900 && g(C.y) < c[H.water] + 1.5 };
        continue;
      }
      if (this.ropes[i].visible) this.rope(i, g(C.rope), g(C.hang) >= 0);
      const low = g(C.agl);
      if (puff && low < 13 && g(C.n) > 0.55 && this.mission !== Mission.City) {
        const k = (1 - low / 13) * g(C.thrust), side = Math.random() > 0.5 ? 1 : -1;
        const col = [0xb3a98c, 0, 0xf2f6fa, 0x8a7868, 0xb39a74, 0x8f8a72][this.mission];
        for (let q = 0; q < 2; q++) fx.add({ x: g(C.x) + side * (1 + Math.random() * 4), y: g(C.y) - 1.7 - low + 0.3, z: Math.random() * 5 - 2.5, vx: side * (7 + Math.random() * 9) * k, vy: Math.random() * 2.4 * k, vz: Math.random() * 6 - 3, life: 0.7 + Math.random() * 0.8, size: 0.9, grow: 3.2, color: col, alpha: 0.26 * k, drag: 1.4 });
      }
    }
    debris.update(sim, dt, c[H.water]); this.crew.update(dt, sim, debris, lost, c[H.water]);

    for (let p = 0; p < c[H.people]; p++) {
      const q = O_PEOPLE + p * PEOPLE_STRIDE, st = c[q + 4];
      this.crowd.update(p, st, v[q], v[q + 1], c[q + 2], c[q + 3], c[q + 6], c[q + 7]);
      // Signalrauch zeigt, wo jemand wartet
      if (smoke && c[q + 5] === Kind.Civil && (st === St.Wait || st === St.Hurt) && Math.random() < 0.55)
        fx.add({ x: v[q] - 1.6, y: v[q + 1] + 0.3, z: -2.5, vx: wind * 0.3, vy: 3.4, life: 3.4, size: 0.7, grow: 1.5, color: st === St.Hurt ? 0xff3a2a : 0xff7a20, alpha: 0.5, drag: 0.4, g: -0.5 });
    }
    for (let i = 0; i < this.guns.length; i++) {
      const q = O_GUNS + i * 4, a = c[q + 3] > 0;
      this.guns[i].barrel.rotation.z = a ? c[q + 2] : -0.35;
      if (!a && smoke && Math.random() < 0.6) fx.add({ x: c[q], y: c[q + 1] + 1.5, vy: 4, life: 3, size: 1.4, grow: 2, color: 0x24211f, alpha: 0.5, g: -0.8 });
    }
    this.shots.count = c[H.shots];
    for (let i = 0; i < c[H.shots]; i++) {
      const q = O_SHOTS + i * 4;
      this.shots.setMatrixAt(i, MT.makeRotationZ(Math.atan2(c[q + 3], c[q + 2])).setPosition(c[q], c[q + 1], 0.5));
    }
    if (c[H.shots]) { const a = this.shots.instanceMatrix; a.clearUpdateRanges(); a.addUpdateRange(0, c[H.shots] * 16); a.needsUpdate = true; }
    while (this.jets.length < c[H.jets]) this.jets.push(this.jet());
    this.jets.forEach((j, i) => {
      const q = O_JETS + i * 5, on = i < c[H.jets], b = j.userData.bomb as THREE.Mesh;
      j.visible = on; b.visible = on && c[q + 3] > -900;
      if (!on) return;
      j.position.set(c[q], c[q + 1], -6); j.rotation.x = -0.35; b.position.set(c[q + 2], c[q + 3], -2);
      fx.add({ x: c[q] - 6, y: c[q + 1], z: -6, vx: 20, life: 0.5, size: 1.2, grow: 1, color: 0xff9a50, add: 0.9 });
    });
    this.flash.intensity *= Math.exp(-dt * 5);
    // Die Leuchtrakete taucht das Tal in rotes Licht
    const fl = this.level!.search?.flare;
    if (fl && fl.k > 0) { this.flash.position.set(fl.x, fl.y, fl.z); this.flash.intensity = 2600 * fl.k; }

    this.fire.visible = this.mission === Mission.Tunnel && c[H.dist] > 15;
    if (this.fire.visible) {
      const x = v[H.chaser]; this.fire.position.set(x, this.fp.y, 0);
      if (puff && Math.abs(x - this.cam.position.x) < 90) for (let q = 0; q < 2; q++) fx.add({ x: x - 3, y: this.fp.y + Math.random() * 50 - 25, z: 1, vx: 14 + Math.random() * 14, vy: Math.random() * 6, life: 0.6 + Math.random() * 0.6, size: 0.5, color: 0xffa040, add: 1 });
    }
    const f = this.flakes.u;
    f.t.value.x += (wind + (this.mission === Mission.Tunnel ? -3 : 0)) * dt * 1.5; f.t.value.y -= dt * 0.5;
    f.c.value.copy(this.cam.position); f.c.value.y -= 5;
    // Regen spritzt auf dem Boden der Spielebene auf
    if (puff && wx.raining > 0.15) for (let q = 0; q < 1 + wx.raining * 5; q++) {
      const x = this.cam.position.x + (Math.random() - 0.5) * vw * 1.1, y = sim.ground(x);
      if (y > this.cam.position.y - this.zoom * 0.6) fx.add({ x, y: y + 0.1, z: Math.random() * 6 - 3, vx: Math.random() * 2 - 1, vy: 1.6 + Math.random() * 1.4, life: 0.22, size: 0.3, grow: 1.6, color: 0xcfd8e0, alpha: 0.35, g: 9 });
    }
    fx.dist = dist; fx.update(dt, wind);
    if (this.cold) {
      if (live) {
        if (!this.since) this.since = t0;
        if (!this.compile() && t0 - this.since < 20000) return;
      } else this.compile();
      this.since = 0; this.cold = false; this.warm(this.hide); this.meter.note('Vorwärmen');
    }
    // Schatten und Spiegelbild wechseln sich ab: Jedes ist höchstens ein Bild alt, und kein Bild bezahlt beides
    const odd = live && (this.tick ^= 1) > 0;
    if (this.quality > 0 && !odd) this.shade.draw();
    this.level!.lake?.render(this.renderer, this.scene, this.cam, this.hide, this.quality, false, live && !odd);
    this.renderer.render(this.scene, this.cam);
    this.js = performance.now() - t0;
  }
  private tick = 0; private last = 0; private js = 0;
  private hide: THREE.Object3D[] = [];

  /** Scheinwerfer nachführen: Richtung aus der Simulation, Trübung der Luft aus dem Wetter */
  private lamp(i: number, alive: boolean, t: number, dt: number, wind: number) {
    const { sim } = this, g = (f: number) => sim.heli(i, f), wx = this.weather, x = g(C.x), y = g(C.y), a = g(C.beam), c = Math.cos(g(C.th)), n = Math.sin(g(C.th)), bx = 1.75 * g(C.yaw);
    const free = g(C.light) ? sim.ray(x + bx * c - 0.95 * n, y - bx * n - 0.95 * c, a, 135) : 60;
    const haze = this.mission === Mission.Tunnel ? 0.55 : Math.min(1, 0.15 + 0.35 * wx.haze + 0.75 * wx.mist + 0.3 * wx.precip);
    this.lamps[i].update({ x, y, th: g(C.th), yaw: g(C.yaw), a, on: g(C.light) > 0, alive, vx: g(C.vx) }, free, t, dt, haze, wx.snowing, wind, this.cam);
  }
  /** Wie tief stünden die Kufen im Boden? Um so viel federt das Gestell sichtbar ein. */
  private settle(i: number, p: Parts) {
    const { sim } = this, b = O_HELI + i * HELI_STRIDE, c = sim.cur, x = sim.heli(i, C.x), y = sim.heli(i, C.y), th = sim.heli(i, C.th);
    const right = sim.heli(i, C.yaw) > 0, bend = (s: number) => LEG * (1 - ((s > 0) === right ? p.front : p.rear));
    if (c[b + C.agl] > 1) { this.helis[i].settle(LEG * (1 - p.front), LEG * (1 - p.rear)); return; }
    // Auf Dächern und Felsen gilt deren ebene Oberkante, sonst das Gelände unter jedem Kufenende
    const surf = c[b + C.y] + SKID_Y - c[b + C.agl], roof = surf > sim.ground(x) + 0.3;
    const sink = (s: number) => {
      const leg = SKID_Y + (s ? bend(s) : (bend(1) + bend(-1)) / 2), px = x + s * Math.cos(th) + leg * Math.sin(th), py = y - s * Math.sin(th) + leg * Math.cos(th);
      return Math.min(0.5, Math.max(0, (roof ? surf : sim.ground(px)) + 0.03 - py));
    };
    const l = sink(-SKID_X), r = sink(SKID_X), mid = Math.max(0, sink(0) - (l + r) / 2);
    this.helis[i].settle((right ? r : l) + mid + LEG * (1 - p.front), (right ? l : r) + mid + LEG * (1 - p.rear));
  }
  /** Bauteile aus der Simulation lesen; was gerade abbricht, fällt ab hier als eigenes Teil */
  private state(i: number, alive: boolean): Parts {
    const c = this.sim.cur, b = O_HELI + i * HELI_STRIDE, k = c[b + C.parts], f = c[b + C.flags], q = (p: Part) => partOf(k, p), m = this.helis[i];
    const p: Parts = {
      front: q(Part.Front), rear: q(Part.Rear), rotor: q(Part.Rotor), tail: q(Part.Tail), engine: q(Part.Engine), cell: q(Part.Cell), gone: !!(f & Flag.RotorOff),
      lost: !alive, exploded: !!(f & Flag.Exploded), half: !!(f & Flag.Half), lies: !alive && (q(Part.Cell) === 0 || !!(f & Flag.Exploded)) && !!(f & Flag.Lying) && !(f & Flag.Wet),
    };
    const off = p.tail <= 0 || (p.exploded && i % 2 === 0), was = this.parts[i];
    if (off && m.tail.parent === m.body) this.debris.drop(m.tail, c[b + C.vx] * 0.7, c[b + C.vy]);
    else if (!off && m.tail.parent !== m.body) { this.debris.forget(m.tail); m.attachTail(); }
    if (was && Math.min(p.front, p.rear) <= 0.15 && Math.min(was.front, was.rear) > 0.15) this.debris.throw(2, c[b + C.x], c[b + C.y] - 1.4, c[b + C.vx], 0, 0.8, 0x1b1d20, true);
    return (this.parts[i] = p);
  }
  /** Rauch wird mit dem Triebwerksschaden dichter und dunkler, dazu Flammen und deren Schein */
  private burn(i: number, p: Parts, tick: boolean) {
    const g = (f: number) => this.sim.heli(i, f), { fx } = this, r = Math.random, th = g(C.th), bx = -0.9 * g(C.yaw), by = p.lies ? 0.4 : 1.15;
    const x = g(C.x) + bx * Math.cos(th) + by * Math.sin(th), y = g(C.y) - bx * Math.sin(th) + by * Math.cos(th), wet = (this.sim.cur[O_HELI + i * HELI_STRIDE + C.flags] & Flag.Wet) !== 0;
    const fire = !wet && (g(C.fire) > 0 || p.exploded), sick = Math.max(1 - p.engine, (0.6 - p.cell) * 1.2);
    if (fire) {
      const k = p.exploded ? 1.5 : 1, f = 260 * k * (0.8 + 0.2 * Math.sin(this.time * 19) * Math.sin(this.time * 7.3));
      if (this.flash.intensity < f) { this.flash.position.set(x, y + 1.2, 3.5); this.flash.intensity = f; }
      if (tick) for (let j = 0; j < 3 * k; j++) fx.add({ x: x + (r() - 0.5) * 1.5 * k, y: y + r() * 0.4, z: 0.5 + r() * 0.7, vx: g(C.vx) * 0.55 + r() * 2 - 1, vy: g(C.vy) * 0.6 + 3 + r() * 3, life: 0.35 + r() * 0.45, size: 0.9 * k, grow: 0.6, color: [0xffd27a, 0xff8a2a, 0xff5a18][(r() * 3) | 0], alpha: 0.9, add: 0.92, drag: 1 });
    }
    if (tick && !wet && (fire || sick > 0.2)) {
      const k = fire ? 1 : Math.min(1, (sick - 0.1) * 1.3);
      fx.add({ x: x + (r() - 0.5) * 0.6, y: y + 0.3, z: r() * 0.8 - 0.4, vx: g(C.vx) * 0.3, vy: 2 + k * 1.6, life: 1.2 + k * 1.9, size: 0.5 + k * 0.9, grow: 1.2 + k * 1.4, color: fire ? 0x181614 : k > 0.75 ? 0x3a3734 : k > 0.4 ? 0x6b6763 : 0x9a9692, alpha: 0.16 + k * (fire ? 0.48 : 0.3), g: -0.7 });
    }
  }
  private rope(i: number, l: number, loaded: boolean) {
    const v = this.sim.view, b = O_ROPE + i * NODES * 2, a = this.ropes[i].geometry.attributes.position as THREE.BufferAttribute;
    const w = 0.075;
    for (let k = 0; k < NODES; k++) {
      const x = v[b + k * 2], y = v[b + k * 2 + 1], p = Math.max(0, k - 1), n = Math.min(NODES - 1, k + 1);
      const dx = v[b + n * 2] - v[b + p * 2], dy = v[b + n * 2 + 1] - v[b + p * 2 + 1], L = Math.hypot(dx, dy) || 1;
      a.setXYZ(k * 2, x - (dy / L) * w, y + (dx / L) * w, 0); a.setXYZ(k * 2 + 1, x + (dy / L) * w, y - (dx / L) * w, 0);
    }
    a.needsUpdate = true;
    const e = b + (NODES - 1) * 2;
    this.hooks[i].position.set(v[e], v[e + 1], 0);
    this.hooks[i].rotation.z = Math.atan2(v[e] - v[e - 4], -(v[e + 1] - v[e - 3]));
    this.hooks[i].children[0].visible = !loaded;
    void l;
  }
  auto = true;
  /** Weltpunkt in Bildschirmkoordinaten (0..1) */
  project(x: number, y: number) {
    const p = new THREE.Vector3(x, y, 0).project(this.cam);
    return { x: p.x * 0.5 + 0.5, y: 0.5 - p.y * 0.5 };
  }
  get phase() { return this.sim.cur[H.phase] as Phase; }
}
export { Mode };
