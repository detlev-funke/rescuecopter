import * as THREE from 'three';
import { H, Mission, type Pad, type Sim } from '../sim';
import { ATLAS, flora, floraTexture, rng, shadeAt, SPR, type Flora, type Model, type Rect } from './flora';
import { shared, surface } from './materials';
import { BOULDERS, boulderGeometry } from './rocks';
import { fbm2, noise2 } from './noise';
import { MOODS } from './sky';
import type { Terrain } from './terrain';

const sstep = THREE.MathUtils.smoothstep, clamp = THREE.MathUtils.clamp, mix = THREE.MathUtils.lerp;
/** Breite eines Streifens, der um die Kamera nachgeladen wird; hinter NEAR_Z stehen nur noch einfache Karten, hinter COVER_Z kein Bodenbewuchs; Obergrenze der Einzelflächen naher Bäume je Streifen */
const CHUNK = 64, NEAR_Z = -110, COVER_Z = -64, MAX_QUADS = 8000;
/** Bezugshöhe des Bildes in Pixeln: Detailstufen hängen an der Größe im Bild, nicht an der Auflösung des Geräts */
const REF = 1080;

type Uni = { uAtlas: { value: THREE.Texture }; uLod: { value: THREE.Vector4 }; uNear: { value: THREE.Vector4 }; uCov: { value: THREE.Vector4 } };
type Kind = 'card' | 'tree' | 'cover';

/**
 * Gemeinsame Rechnung aller Pflanzen-Shader.
 * uLod: Kamera x, Kamera z, Pixel je Meter in 1 m Abstand, Dichte des Bodenbewuchses.
 * uNear: x-Bereich, in dem die Nahdarstellung geladen ist, und die Bildgröße (von, bis), ab der sie die Karte ablöst.
 * uCov: Bildgröße (von, bis), ab der Bodenbewuchs erscheint; z echte Pixel je Meter in 1 m Abstand.
 */
const VEG = /* glsl */`
  uniform vec4 uLod, uNear, uCov;
  float vegNear(vec3 r, float h) {
    float px = h * uLod.z / max(uLod.y - r.z, 1.0);
    return smoothstep(uNear.z, uNear.w, px) * smoothstep(uNear.x, uNear.x + 12.0, r.x) * (1.0 - smoothstep(uNear.y - 12.0, uNear.y, r.x));
  }
  float vegSway(vec3 r, float rel, float h, float flex) {
    float ph = r.x * 0.11 + r.z * 0.17;
    return (uWind.z * 0.0035 + sin(uTime * 1.6 + ph) * (0.005 + uWind.w * 0.02) + sin(uTime * 4.3 + ph * 3.0 + rel * 5.0) * uWind.w * 0.006) * rel * rel * h * flex;
  }`;
const VDECL: Record<Kind, string> = {
  card: `attribute vec4 aCell, aCol, aFx; varying vec2 vUvA; varying vec4 vCol, vTint; varying float vFade, vBoost; ${VEG}`,
  tree: `attribute vec4 aRoot, aTint, aCol, aFx; varying vec2 vUvA; varying vec4 vCol, vTint; varying float vFade, vBoost; ${VEG}`,
  cover: `attribute vec4 aRoot, aTint, aCol, aFx; varying vec2 vUvA; varying vec4 vCol, vTint; varying float vFade, vBoost; ${VEG}`,
};
/** Verschiebung vor der Projektion. shadow: im Schattendurchgang wirft immer nur eine der beiden Detailstufen Schatten */
const POS: Record<Kind, (shadow: boolean) => string> = {
  // Karte: ganzer Baum schwankt; die Querkarte (z ungleich 0) gibt es nur für den Schatten
  card: (shadow) => `
    vec3 r_ = instanceMatrix[3].xyz; float h_ = aFx.x;
    transformed.x += vegSway(r_, position.y, h_, aFx.y) / length(instanceMatrix[0].xyz);
    float n_ = aFx.z > 0.5 ? vegNear(r_, h_) : 0.0;
    if (${shadow ? 'n_ > 0.5' : 'n_ >= 1.0 || abs(position.z) > 0.001'}) transformed = vec3(0.0);
    vFade = 1.0 - n_; vUvA = aCell.xy + uv * aCell.zw;`,
  // Geflecht aus Einzelflächen: Stamm schwankt wie die Karte, jeder Ast wippt für sich
  tree: (shadow) => `
    vec3 r_ = aRoot.xyz; float h_ = aRoot.w, n_ = vegNear(r_, h_), rel_ = clamp((transformed.y - r_.y) / h_, 0.0, 1.0);
    transformed.x += vegSway(r_, rel_, h_, aFx.y) + sin(uTime * 2.9 + aFx.z * 9.1 + r_.z) * aFx.x * (0.2 + uWind.w) * 0.5;
    transformed.y += sin(uTime * 2.1 + aFx.z * 6.283 + r_.x) * aFx.x * (0.3 + uWind.w);
    if (${shadow ? 'n_ <= 0.5' : 'n_ <= 0.0'}) transformed = r_;
    vFade = -n_; vUvA = uv;`,
  // Bodenbewuchs wächst aus dem Boden, sobald er im Bild groß genug ist: nichts springt
  cover: () => `
    vec3 r_ = aRoot.xyz; float h_ = aRoot.w;
    float k_ = smoothstep(uCov.x, uCov.y, h_ * uLod.z / max(uLod.y - r_.z, 1.0)) * (1.0 - smoothstep(uLod.w - 0.08, uLod.w, aFx.z));
    transformed = r_ + (transformed - r_) * k_;
    float rel_ = max(transformed.y - r_.y, 0.0) / h_;
    transformed.x += (uWind.z * 0.03 + sin(uTime * 2.4 + r_.x * 0.7 + r_.z * 0.9) * (0.03 + 0.11 * uWind.w) + sin(uTime * 5.3 + r_.x * 2.3) * 0.025 * uWind.w) * rel_ * rel_ * h_ * aFx.y;
    vFade = 1.0; vUvA = uv;`,
};
const VERT: Record<Kind, string> = {
  // Weiche Normale nach oben und außen: links zur Sonne hell, rechts im Schatten, wie ein runder Körper
  card: `vCol = aCol; vTint = vec4(0.0);
    vNormal = normalize(mat3(viewMatrix) * vec3(position.x * 2.0, 0.6 + 0.4 * position.y, 0.45));
    vBoost = 1.0 + 0.3 * clamp(log2(abs(aCell.w) * ${ATLAS.toFixed(1)} * max(uLod.y - r_.z, 1.0) / (h_ * uCov.z)), 0.0, 4.0);`,
  tree: `vCol = vec4(aCol.rgb * 2.0, aCol.a); vTint = aTint; vBoost = 1.0;`,
  cover: `vCol = vec4(aCol.rgb * 2.0, aCol.a); vTint = aTint; vBoost = 1.0;`,
};
const FDECL = `uniform sampler2D uAtlas; varying vec2 vUvA; varying vec4 vCol, vTint; varying float vFade, vBoost;
  float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }`;
/**
 * Farbe aus dem Atlas: Deckkraft herausteilen, Eigenschatten einmischen, dann erst in lineares Licht.
 * Der Wechsel zwischen den Detailstufen ist ein Raster aus Bildpunkten: Karte und Geflecht füllen es gegengleich
 * (vFade positiv: Anteil der Karte, negativ: Anteil des Geflechts).
 */
const FRAG = /* glsl */`
  vec4 t_ = texture2D(uAtlas, vUvA); float a_ = t_.a; vec3 c_ = t_.rgb / max(a_, 0.004);
  float d_ = ign(gl_FragCoord.xy);
  if (vFade < 0.0 ? 1.0 - d_ >= -vFade : d_ >= vFade) discard;
  c_ = mix(c_, vTint.rgb, vTint.a);
  float l_ = dot(c_, vec3(0.3, 0.6, 0.1));
  c_ = pow(c_, vec3(2.2)) * vCol.rgb * (1.5 - 0.45 * uWx.x);
  // Neuschnee setzt sich zuerst auf die hellen Oberseiten
  float s_ = smoothstep(0.0, 0.25, uWx.y * 0.7 * vCol.a - 0.45 + (l_ - 0.12) * 3.5) * step(0.01, uWx.y);
  c_ = mix(c_, vec3(0.86, 0.9, 0.95), s_);
  diffuseColor = vec4(c_, min(1.0, a_ * vBoost));
  rough_ = mix(0.92, 0.5, uWx.x); spec_ = 0.35;`;

function plantMaterial(kind: Kind, u: Uni) {
  const m = surface({ vdecl: VDECL[kind], pos: POS[kind](false), vert: VERT[kind], decl: FDECL, color: FRAG }, { roughness: 0.92, alphaTest: 0.4 }, u);
  // Kantenglättung über die Deckkraft: Blattränder flimmern nicht. Schatten wirft die Fläche von beiden Seiten
  m.alphaToCoverage = true; m.shadowSide = THREE.DoubleSide;
  return m;
}
function plantDepth(kind: Kind, u: Uni) {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${VDECL[kind]}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${POS[kind](true)}`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uAtlas; varying vec2 vUvA;').replace('#include <map_fragment>', 'if (texture2D(uAtlas, vUvA).a < 0.4) discard;');
  };
  m.customProgramCacheKey = () => `veg-depth-${kind}`;
  return m;
}

/** Eine Pflanze als Karte. cy: Unterkante der Karte, w und h: Maße der Karte (h bestimmt auch die Detailstufe), H: Wuchshöhe, die Einheit des Modells */
interface Plant { cell: Rect; m?: Model; x: number; cy: number; z: number; w: number; h: number; H: number; flip: boolean; col: [number, number, number]; snow: number; flex: number; near: boolean }
/** Lebensraum an einer Stelle: Höhe, Hangneigung, Höhenlage mit unruhiger Grenze, Feuchte, Waldanteil, Sonnenhang, Abstand zur Baumgrenze */
interface Site { y: number; slope: number; alt: number; wet: number; wood: number; sun: number; line: number }
interface Chunk { trees: THREE.Mesh | null; cover: THREE.Mesh | null; rnd: Float32Array }

/** Eckpunkte für Geflecht und Bodenbewuchs: jede Fläche vier Punkte, alles in Weltkoordinaten */
class Quads {
  pos: Float32Array; nor: Float32Array; uv: Float32Array; root: Float32Array; fx: Float32Array; tint: Uint8Array; col: Uint8Array; idx: Uint32Array;
  n = 0; q = 0;
  constructor(quads: number) {
    const v = quads * 4;
    this.pos = new Float32Array(v * 3); this.nor = new Float32Array(v * 3); this.uv = new Float32Array(v * 2); this.root = new Float32Array(v * 4); this.fx = new Float32Array(v * 4);
    this.tint = new Uint8Array(v * 4); this.col = new Uint8Array(v * 4); this.idx = new Uint32Array(quads * 6);
  }
  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number) {
    const i = this.n++, l = Math.hypot(nx, ny, nz);
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z; this.nor[i * 3] = nx / l; this.nor[i * 3 + 1] = ny / l; this.nor[i * 3 + 2] = nz / l; this.uv[i * 2] = u; this.uv[i * 2 + 1] = v;
    return i * 4;
  }
  /** Schließt die letzten vier Punkte zur Fläche; mirror dreht den Umlaufsinn, damit gespiegelte Flächen zur Kamera zeigen */
  quad(mirror: boolean) {
    const b = this.n - 4, o = this.q++ * 6, x = this.idx;
    if (mirror) { x[o] = b + 3; x[o + 1] = b + 2; x[o + 2] = b + 1; x[o + 3] = b + 1; x[o + 4] = b + 2; x[o + 5] = b; }
    else { x[o] = b + 2; x[o + 1] = b + 3; x[o + 2] = b; x[o + 3] = b; x[o + 4] = b + 3; x[o + 5] = b + 1; }
  }
  geometry() {
    const g = new THREE.BufferGeometry(), f = (a: Float32Array, n: number) => new THREE.BufferAttribute(a, n);
    g.setAttribute('position', f(this.pos, 3)); g.setAttribute('normal', f(this.nor, 3)); g.setAttribute('uv', f(this.uv, 2)); g.setAttribute('aRoot', f(this.root, 4)); g.setAttribute('aFx', f(this.fx, 4));
    g.setAttribute('aTint', new THREE.BufferAttribute(this.tint, 4, true)); g.setAttribute('aCol', new THREE.BufferAttribute(this.col, 4, true));
    g.setIndex(new THREE.BufferAttribute(this.n > 65535 ? this.idx : new Uint16Array(this.idx), 1));
    return g;
  }
}

/**
 * Bewuchs und loses Gestein einer Mission. Alles steht abseits der Spielebene und hat keine Kollision.
 * Drei Detailstufen je nach Größe im Bild: ferne Pflanzen sind eine bemalte Karte, nahe Bäume ein Geflecht aus
 * Ästen und Laubballen (aus denselben Bausteinen, aus denen die Karte gemalt ist), Gras und Blumen gibt es nur
 * in Streifen rund um die Kamera.
 */
export class Vegetation {
  readonly group = new THREE.Group();
  atlas: THREE.Texture | null = null;
  /** Aufbauzeit in Millisekunden und Zahlen für die Fehlersuche */
  ms = 0; stats = { near: 0, far: 0, chunks: 0, quads: 0, tufts: 0 };
  private u: Uni | null = null;
  private fl: Flora | null = null;
  private mats: Partial<Record<Kind, THREE.Material>> = {}; private depth: Partial<Record<Kind, THREE.Material>> = {};
  private nearP: Plant[] = []; private nearM: THREE.InstancedMesh | null = null; private farM: THREE.InstancedMesh | null = null;
  private byChunk = new Map<number, number[]>(); private chunks = new Map<number, Chunk>();
  private molds = new Map<Model, { f: Float32Array; tint: Uint8Array; mirror: Uint8Array }>();
  private q = -1; private tall = 0; private x0 = 0; private water = -1e3;
  private sd = new THREE.Vector3(0, 1, 0);

  constructor(private terrain: Terrain, private sim: Sim, readonly mission: number, private pads: Pad[], private mRock: THREE.Material) {
    const t0 = performance.now();
    this.x0 = terrain.x0; this.water = sim.cur[H.water]; this.sd.set(...MOODS[mission].sunDir).normalize();
    if (mission === Mission.School || mission === Mission.Commando || mission === Mission.Search) this.grow(mission);
    this.boulders(mission);
    this.ms = performance.now() - t0;
  }

  private grow(mission: number) {
    const f = (this.fl = flora()), tex = (this.atlas = floraTexture(f));
    const u = (this.u = { uAtlas: { value: tex }, uLod: { value: new THREE.Vector4(0, 80, 2000, 1) }, uNear: { value: new THREE.Vector4(1, 0, 230, 330) }, uCov: { value: new THREE.Vector4(5, 9, 2000, 0) } });
    for (const k of ['card', 'tree', 'cover'] as Kind[]) { this.mats[k] = plantMaterial(k, u); this.depth[k] = plantDepth(k, u); }
    const all = mission === Mission.Commando ? this.desert(f) : this.alpine(f), r = rng(4711);
    // Zufällige Reihenfolge: auf sparsamen Stufen zeigt die Karte nur den Anfang der Liste und dünnt so gleichmäßig aus
    for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)), t = all[i]; all[i] = all[j]; all[j] = t; }
    const near = (this.nearP = all.filter((p) => p.z >= NEAR_Z)), far = all.filter((p) => p.z < NEAR_Z);
    // Lohnt die Nahdarstellung je? Nur wenn die Pflanze im Flug bei naher Kamera (75 m vor der Spielebene) groß genug wird;
    // was dahinter steht, bleibt auch am Startplatz eine Karte, deren Bild dafür noch reicht
    const size = (p: Plant) => (p.h * (REF / 2 / Math.tan((14 * Math.PI) / 180))) / (75 - p.z), cand = new Map<number, number[]>();
    near.forEach((p, i) => {
      if (!p.m || p.m.solo || size(p) <= 240) return;
      const c = Math.floor((p.x - this.x0) / CHUNK); let l = cand.get(c); if (!l) cand.set(c, (l = [])); l.push(i);
    });
    // Im dichten Wald bekommen nur die größten den Vorzug: so bleibt die Zahl der Dreiecke je Streifen begrenzt
    for (const [c, l] of cand) {
      l.sort((a, b) => size(near[b]) - size(near[a]));
      const keep: number[] = [];
      for (let k = 0, q = 0; k < l.length && (q += near[l[k]].m!.parts.length) <= MAX_QUADS; k++) { const p = near[l[k]]; p.near = true; this.tall = Math.max(this.tall, p.h); keep.push(l[k]); }
      this.byChunk.set(c, keep);
    }
    this.nearM = this.cards(near, true); this.farM = this.cards(far, false);
    this.stats.near = near.length; this.stats.far = far.length;
  }

  /** Karten als Instanzen: nah mit Querkarte für den Schatten, fern eine einzelne Fläche */
  private cards(list: Plant[], near: boolean) {
    const n = list.length, g = new THREE.BufferGeometry(), P = [-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0], UV = [0, 0, 1, 0, 0, 1, 1, 1];
    g.setAttribute('position', new THREE.Float32BufferAttribute(near ? [...P, 0, 0, -0.5, 0, 0, 0.5, 0, 1, -0.5, 0, 1, 0.5] : P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(near ? [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0.5, 1, 0, 0.5, 1, 0, 0.5, 1, 0, 0.5, 1] : [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(near ? [...UV, ...UV] : UV, 2)); g.setIndex(near ? [0, 1, 2, 1, 3, 2, 4, 5, 6, 5, 7, 6] : [0, 1, 2, 1, 3, 2]);
    const im = new THREE.InstancedMesh(g, this.mats.card!, Math.max(1, n)), cell = new Float32Array(n * 4), col = new Float32Array(n * 4), fx = new Float32Array(n * 4), o = new THREE.Matrix4();
    list.forEach((p, i) => {
      im.setMatrixAt(i, o.makeScale(p.w, p.h, p.w * 0.8).setPosition(p.x, p.cy, p.z));
      const c = p.cell, u0 = (c.x + 1) / ATLAS, du = (c.w - 2) / ATLAS;
      cell.set([p.flip ? u0 + du : u0, 1 - (c.y + c.h - 1) / ATLAS, p.flip ? -du : du, (c.h - 2) / ATLAS], i * 4);
      col.set([p.col[0], p.col[1], p.col[2], p.snow], i * 4); fx.set([p.h, p.flex, p.near ? 1 : 0, 0], i * 4);
    });
    g.setAttribute('aCell', new THREE.InstancedBufferAttribute(cell, 4)); g.setAttribute('aCol', new THREE.InstancedBufferAttribute(col, 4)); g.setAttribute('aFx', new THREE.InstancedBufferAttribute(fx, 4));
    im.count = n; im.castShadow = near; im.receiveShadow = false; im.frustumCulled = false; im.customDepthMaterial = this.depth.card!;
    this.group.add(im);
    return im;
  }

  /**
   * Tiefster Boden der Spielebene, vor dem eine Pflanze bei z > 0 je nach Kamerastand erscheinen kann: weil sie näher
   * steht, rückt sie im Bild seitlich hinaus. Was darunter bleibt, verdeckt nie den Hubschrauber oder Wartende.
   */
  private front(x: number, z: number) { let m = 1e9; for (let d = -z * 0.9; d <= z * 0.9 + 0.01; d += Math.max(2, z * 0.3)) m = Math.min(m, Math.max(this.sim.ground(x + d), this.water)); return m; }
  private blocked(x: number, z: number) { return z > -44 && this.pads.some((p) => x > p.x0 - 14 && x < p.x1 + 14); }
  private site(x: number, z: number): Site {
    const t = this.terrain, y = t.at(x, z), gx = (t.at(x + 2.5, z) - t.at(x - 2.5, z)) / 5, gz = (t.at(x, z + 2.5) - t.at(x, z - 2.5)) / 5;
    const alt = y + (noise2(x * 0.01, z * 0.01, 4) - 0.5) * 40, wood = noise2(x * 0.012, z * 0.012, 5) * 0.65 + noise2(x * 0.05, z * 0.05, 6) * 0.35 + (this.mission === Mission.Search ? 0.13 : 0);
    return { y, slope: Math.hypot(gx, gz), alt, wood, line: 1 - sstep(alt, 82, 128), sun: clamp(0.5 - (gx * this.sd.x + gz * this.sd.z) * 1.3, 0, 1),
      wet: clamp(Math.exp(-Math.max(0, y - this.water) / 7) + (noise2(x * 0.018, z * 0.018, 9) - 0.5) * 0.6, 0, 1) };
  }
  /** Liegt die Stelle im Schatten eines Bergs? Karten empfangen keine Schatten, ferne Pflanzen werden deshalb vorab abgedunkelt */
  private shaded(x: number, y: number, z: number) {
    let occ = 0; const s = this.sd;
    for (const t of [12, 30, 66, 135, 260]) occ = Math.max(occ, (this.terrain.at(x + s.x * t, z + s.z * t) - (y + s.y * t)) / (t * 0.1 + 1.5));
    return clamp(occ, 0, 1);
  }
  private make(P: Plant[], r: () => number, m: Model, x: number, y: number, z: number, Hh: number, slope: number, lum = 1) {
    const l = lum * (0.8 + 0.34 * r()) * (z < -60 ? 1 - 0.6 * this.shaded(x, y + Hh * 0.6, z) : 1);
    P.push({ cell: m.cell, m, x, cy: y - m.foot * Hh - 0.15 - slope * m.cw * Hh * 0.12, z, w: m.cw * Hh, h: m.ch * Hh, H: Hh, flip: r() < 0.5, col: [l * (0.93 + 0.14 * r()), l, l * (0.88 + 0.24 * r())], snow: m.snow, flex: 1.25 - m.stiff, near: false });
  }

  /**
   * Bergwald nach Lebensraum: unten Mischwald mit Buche, Ahorn und Tanne, darüber Fichten, zur Baumgrenze hin Lärchen
   * und Zirben, die kleiner und lichter werden; darüber Latschenfelder. Am Ufer Erlen, Weiden und Schilf, auf
   * trockenen Sonnenhängen Kiefern, an Waldrändern Birken, Ebereschen und Sträucher. Jede Art bildet Gruppen.
   */
  private alpine(f: Flora): Plant[] {
    const P: Plant[] = [], r = rng(7001), M = f.by, w = this.water, t = this.terrain, x1 = this.sim.cur[H.x1];
    // Wuchshöhen in Metern
    const TREES: [string, number, number][] = [['fichte', 13, 23], ['fichteSchlank', 12, 21], ['fichteAlt', 17, 25], ['tanne', 15, 25], ['laerche', 13, 23], ['zirbe', 8, 15], ['kiefer', 12, 20], ['duerr', 8, 17],
      ['buche', 13, 21], ['ahorn', 12, 19], ['birke', 9, 16], ['eberesche', 5, 9], ['weide', 8, 13], ['erle', 8, 14]];
    const wt = new Float32Array(TREES.length);
    const tree = (x: number, z: number, s: Site, dens: number, cap: number) => {
      const lo = 1 - sstep(s.alt, 30, 62), hi = sstep(s.alt, 60, 98), shore = 1 - sstep(s.y - w, 1.5, 6), edge = 1 - sstep(dens, 0.2, 0.7), steep = sstep(s.slope, 0.4, 0.7);
      const W = [(1 - 0.6 * hi) * (1 - 0.6 * shore), 0.2 + 0.9 * hi, 0.3 * (1 - edge), 0.75 * (1 - hi) * (1.2 - s.sun), (0.1 + 1.3 * hi) * (0.4 + s.sun), 1.5 * sstep(s.alt, 80, 100), 1.1 * steep * s.sun * (1 - hi), 0.03 + 0.05 * hi,
        0.9 * lo * (1 - shore) * (1 - steep), 0.5 * lo, 0.2 * lo + 0.7 * edge * (1 - hi), 0.45 * edge * (1 - 0.5 * lo), 2.4 * shore * lo, 2.2 * shore];
      let sum = 0;
      // Jede Art hat ihr eigenes Fleckenmuster: so entstehen Bestände statt gleichmäßiger Mischung
      for (let i = 0; i < W.length; i++) { const n = noise2(x * 0.017 + i * 7.3, z * 0.017 - i * 3.1, 30 + i); sum += wt[i] = W[i] * (0.15 + 1.7 * n * n); }
      let pick = r() * sum, k = 0;
      while (k < W.length - 1 && (pick -= wt[k]) > 0) k++;
      const [name, h0, h1] = TREES[k], young = r() < 0.1 + 0.15 * edge, age = young ? 0.25 + 0.3 * r() : 1 - r() * r() * 0.6;
      const Hh = Math.min(cap, mix(h0 * 0.75, h1, age) * (young ? 0.6 : 1) * (0.42 + 0.58 * Math.pow(s.line, 0.7)) * (0.82 + 0.18 * dens));
      if (Hh > 2.2) this.make(P, r, M[name], x, s.y, z, Hh, s.slope);
    };
    const bush = (name: string, x: number, z: number, s: Site, h0: number, h1: number, cap: number) => { const Hh = Math.min(cap, mix(h0, h1, r())); if (Hh > 0.6) this.make(P, r, M[name], x, s.y, z, Hh, s.slope * 0.5); };
    const row = (z0: number, c: number, xa: number, xb: number) => {
      for (let gx = xa; gx < xb; gx += c) {
        const x = gx + (r() - 0.5) * c * 0.9, z = z0 + (r() - 0.5) * c * 0.9;
        if (Math.abs(z) < 7.5 || this.blocked(x, z)) continue;
        const s = this.site(x, z), dy = s.y - w;
        if (dy < -0.3) continue;
        // Schilfgürtel am fernen Ufer (nah übernimmt das der Bodenbewuchs)
        if (dy < 0.7) { if (z < COVER_Z && z > -230 && noise2(x * 0.06, z * 0.06, 71) > 0.42) { const hh = 1.3 + r() * 0.7; P.push({ cell: f.cover.schilf, x, cy: s.y - 0.2, z, w: hh * 2.4, h: hh, H: hh, flip: r() < 0.5, col: [0.8, 0.8, 0.8], snow: 0.6, flex: 1.6, near: false }); } continue; }
        // Vor der Spielebene fällt das Gelände ab: dort nur, was unter der Bodenlinie bleibt
        const cap = z > 0 ? Math.min(10, this.front(x, z) - s.y - 1.5) : 99;
        const dens = sstep(s.wood, 0.33, 0.47), rock = 1 - sstep(s.slope, 0.75, 1.0), u = r();
        // Am Ufer säumt Gehölz den See auch dort, wo sonst Wiese wäre
        const pTree = Math.max(dens, 0.4 * (1 - sstep(dy, 1.5, 4.5))) * Math.pow(s.line, 1.4) * rock * (z > 0 ? 0.3 : 1);
        if (u < pTree) { if (cap > 4 && dy > 0.9) tree(x, z, s, dens, cap); else if (cap > 1.2) bush(dy < 4 ? 'weidenbusch' : 'hasel', x, z, s, 1.6, 3.2, cap); continue; }
        // Latschenfelder oberhalb des Waldes
        const lat = sstep(s.alt, 84, 98) * (1 - sstep(s.alt, 108, 124)) * sstep(noise2(x * 0.02, z * 0.02, 61), 0.36, 0.52) * (1 - sstep(s.slope, 0.7, 0.95));
        if (r() < lat * 0.9) { bush(r() < 0.6 ? 'latsche' : 'latscheKlein', x, z, s, 1.5, 3.1, cap); continue; }
        // Sträucher am Waldrand, am Ufer und als Flecken in der Matte
        const fringe = sstep(s.wood, 0.26, 0.33) * (1 - dens) * rock, v = r();
        if (v < fringe * 0.4) {
          const hi = sstep(s.alt, 60, 98);
          if (r() < 0.3 * s.line) tree(x, z, s, 0.1, cap);
          else bush(hi > 0.5 ? (s.sun < 0.45 ? 'gruenerle' : r() < 0.5 ? 'alpenrose' : 'wacholder') : s.wet > 0.6 ? 'weidenbusch' : s.sun > 0.6 && r() < 0.4 ? 'wacholder' : 'hasel', x, z, s, hi > 0.5 ? 0.9 : 2.0, hi > 0.5 ? 2.4 : 4.2, cap);
        } else if (dy < 3.5 && v < 0.3 * sstep(noise2(x * 0.03, z * 0.03, 63), 0.4, 0.6)) bush('weidenbusch', x, z, s, 1.6, 3.4, cap);
        else if (v < 0.5 * sstep(s.alt, 70, 86) * (1 - sstep(s.alt, 112, 130)) * sstep(noise2(x * 0.035, z * 0.035, 64), 0.58, 0.7) * rock) bush('alpenrose', x, z, s, 0.8, 1.5, cap);
        // Grünerlen mögen feuchte Schatthänge
        else if (v < 0.3 * sstep(s.alt, 55, 80) * (1 - sstep(s.alt, 105, 122)) * (1 - sstep(s.sun, 0.35, 0.55)) * sstep(noise2(x * 0.03, z * 0.03, 65), 0.45, 0.6) * rock) bush('gruenerle', x, z, s, 1.8, 3.4, cap);
        // Einzelbäume auf der Wiese
        else if (r() < 0.012 * s.line * rock) tree(x, z, s, 0.05, cap);
      }
    };
    for (let z = -9; z > NEAR_Z; z -= 4.4) row(z, 4.4, -262, x1 + 262);
    for (let z = 9.5; z < 30; z += 5) row(z, 5, -262, x1 + 262);
    for (let z = NEAR_Z, c = 5; z > t.z0 + 20; z -= c, c = 5 + (NEAR_Z - z) * 0.0085) row(z, c, t.x0 + 6, t.x1 - 6);
    return P;
  }

  /** Wüste: Salbeisträucher in lockeren Gruppen, dazwischen Dornbüsche, selten ein toter Baum */
  private desert(f: Flora): Plant[] {
    const P: Plant[] = [], r = rng(7004), M = f.by, x1 = this.sim.cur[H.x1];
    const row = (z0: number, c: number) => {
      for (let gx = -262; gx < x1 + 262; gx += c) {
        const x = gx + (r() - 0.5) * c * 0.9, z = z0 + (r() - 0.5) * c * 0.9;
        if (Math.abs(z) < 7.5 || this.blocked(x, z)) continue;
        const s = this.site(x, z), cap = z > 0 ? this.front(x, z) - s.y - 1.2 : 99, patch = sstep(noise2(x * 0.03, z * 0.03, 91) * 0.7 + noise2(x * 0.11, z * 0.11, 92) * 0.3, 0.4, 0.62);
        if (s.slope > 0.8 || r() > 0.06 + 0.5 * patch) continue;
        const v = r(), name = v < 0.02 ? 'totholz' : v < 0.2 ? 'dornbusch' : 'salbei', Hh = Math.min(cap, name === 'totholz' ? 3.5 + r() * 3 : name === 'dornbusch' ? 1.5 + r() * 1.6 : 0.8 + r() * 1.0);
        if (Hh > 0.6) this.make(P, r, M[name], x, s.y, z, Hh, s.slope * 0.5, 1.15);
      }
    };
    for (let z = -9; z > NEAR_Z; z -= 4.6) row(z, 4.6);
    for (let z = 9.5; z < 30; z += 5) row(z, 5);
    for (let z = NEAR_Z, c = 6; z > -330; z -= c, c += 0.25) row(z, c);
    return P;
  }

  /** Einzelflächen eines Modells in Baumhöhen, einmal je Modell berechnet: je Punkt Lage, Normale, Atlasstelle, Hebel für den Wind und Eigenschatten */
  private mold(m: Model) {
    let t = this.molds.get(m); if (t) return t;
    const n = m.parts.length, f = new Float32Array(n * 36), tint = new Uint8Array(n * 16), mirror = new Uint8Array(n), hw = m.cw / 2;
    m.parts.forEach((part, pi) => {
      const q = SPR[part.s], al = part.flip ? part.rot : -part.rot, ca = Math.cos(al), sa = Math.sin(al), pf = part.flip ? -1 : 1;
      mirror[pi] = part.flip ? 1 : 0;
      for (let k = 0; k < 4; k++) {
        const u = k & 1, v = k >> 1, lx0 = (u - q.ax) * part.w * pf * (v === 0 ? part.taper ?? 1 : 1), ly0 = (q.ay - v) * part.h;
        const lx = part.x + lx0 * ca - ly0 * sa, ly = part.y + lx0 * sa + ly0 * ca, sh = shadeAt(m, part.layer, lx, ly), o = (pi * 4 + k) * 9;
        const nx = clamp(lx / hw, -1, 1), ny = 0.6 + 0.4 * clamp(ly, 0, 1), nz = 0.45 + clamp(part.z / hw, -1, 1) * 0.6, l = Math.hypot(nx, ny, nz);
        f.set([lx, ly, part.z, nx / l, ny / l, nz / l, (q.x + 0.5 + u * (q.w - 1)) / ATLAS, 1 - (q.y + 0.5 + v * (q.h - 1)) / ATLAS, Math.hypot((u - q.ax) * part.w, (v - q.ay) * part.h) * part.sway * 0.04], o);
        tint.set([sh[0] * 255, sh[1] * 255, sh[2] * 255, sh[3] * 255], (pi * 4 + k) * 4);
      }
    });
    this.molds.set(m, (t = { f, tint, mirror }));
    return t;
  }
  /** Nahdarstellung aller großen Pflanzen eines Streifens als ein Netz. Läuft im Flug beim Nachladen, darum ohne Zwischenobjekte */
  private cluster(ids: number[], count: number) {
    const list = ids.filter((i) => i < count).map((i) => this.nearP[i]);
    let nq = 0; for (const p of list) nq += p.m!.parts.length;
    if (!nq) return null;
    const B = new Quads(nq), { pos, nor, uv, root, fx, tint, col } = B;
    for (const p of list) {
      const m = p.m!, { f, tint: mt, mirror } = this.mold(m), Hh = p.H, sx = p.flip ? -1 : 1, y0 = p.cy + m.foot * Hh, ph = (p.x * 0.37 + p.z * 0.53) % 1;
      const c0 = Math.min(255, p.col[0] * 127.5), c1 = Math.min(255, p.col[1] * 127.5), c2 = Math.min(255, p.col[2] * 127.5), c3 = p.snow * 255;
      for (let pi = 0, n = mirror.length; pi < n; pi++) {
        const w = Math.abs(ph + pi * 0.618) % 1;
        for (let k = 0; k < 4; k++) {
          const s = (pi * 4 + k) * 9, i = B.n++, i3 = i * 3, i4 = i * 4;
          pos[i3] = p.x + sx * f[s] * Hh; pos[i3 + 1] = y0 + f[s + 1] * Hh; pos[i3 + 2] = p.z + f[s + 2] * Hh;
          nor[i3] = sx * f[s + 3]; nor[i3 + 1] = f[s + 4]; nor[i3 + 2] = f[s + 5]; uv[i * 2] = f[s + 6]; uv[i * 2 + 1] = f[s + 7];
          root[i4] = p.x; root[i4 + 1] = p.cy; root[i4 + 2] = p.z; root[i4 + 3] = p.h; fx[i4] = f[s + 8] * Hh; fx[i4 + 1] = p.flex; fx[i4 + 2] = w;
          const t = (pi * 4 + k) * 4; tint[i4] = mt[t]; tint[i4 + 1] = mt[t + 1]; tint[i4 + 2] = mt[t + 2]; tint[i4 + 3] = mt[t + 3];
          col[i4] = c0; col[i4 + 1] = c1; col[i4 + 2] = c2; col[i4 + 3] = c3;
        }
        B.quad(p.flip !== (mirror[pi] === 1));
      }
    }
    this.stats.quads += nq;
    return B.geometry();
  }

  /** Bodenbewuchs eines Streifens: Gras, Kräuter, Blumen in Flecken, Schilf am Ufer; in der Wüste dürre Horste */
  private tufts(ci: number): { g: THREE.BufferGeometry; rnd: Float32Array } | null {
    const f = this.fl!, C = f.cover, r = rng(9001 + ci * 7919 + this.mission * 31), xa = this.x0 + ci * CHUNK, w = this.water, t = this.terrain, alpine = this.mission !== Mission.Commando;
    const T: { c: Rect; x: number; z: number; y: number; s: number; rnd: number; lum: number; dry: number }[] = [], wide = new Set([C.gras, C.grasBreit, C.grasAlm, C.duerrgrasBreit, C.segge]);
    // Vorn und an der Spielebene dicht, nach hinten lichter: dort ist jeder Horst im Bild nur noch wenige Punkte groß
    for (let z0 = 30, st = 0.8; z0 > COVER_Z; z0 -= st, st = z0 > 7 ? 0.8 : z0 > -25 ? 0.9 : 0.9 + (-z0 - 25) * 0.025) for (let gx = xa; gx < xa + CHUNK; gx += st) {
      const x = gx + (r() - 0.5) * st, z = z0 + (r() - 0.5) * st, az = Math.abs(z), play = az < 7;
      // Spielebene frei halten: direkt um die Wartenden nichts, daneben nur Niedriges und wenig davon
      if (az < 2 || (play && r() > (z < 0 ? 0.45 : 0.25))) continue;
      if (z > -37 && z < 5.5 && this.pads.some((p) => x > p.x0 - 3 && x < p.x1 + 3)) continue;
      const y = t.at(x, z), dy = y - w, slope = Math.hypot((t.at(x + 1.5, z) - t.at(x - 1.5, z)) / 3, (t.at(x, z + 2) - t.at(x, z - 2)) / 4);
      if (dy < -0.35 || slope > 1.25) continue;
      let c: Rect | null = null, s = 0.8, dry = 0;
      if (!alpine) {
        const patch = noise2(x * 0.05, z * 0.05, 93) * 0.6 + noise2(x * 0.21, z * 0.21, 94) * 0.4;
        if (r() > sstep(patch, 0.42, 0.66) * 0.75 + 0.03) continue;
        const v = r(); c = v < 0.5 ? C.duerrgras : v < 0.85 ? C.duerrgrasBreit : C.staude; s = (v < 0.85 ? 0.6 : 0.8) + r() * 0.45;
      } else if (dy < 0.6) {
        // Ufersaum: Schilf steht bis ins flache Wasser, dazwischen Seggen und Wollgras
        if (noise2(x * 0.06, z * 0.06, 71) < 0.42) { if (dy < 0.1 || r() > 0.25) continue; c = C.segge; s = 0.7 + r() * 0.3; }
        else { const v = r(); c = v < 0.55 && !play ? C.schilf : v < 0.8 ? C.segge : C.wollgras; s = c === C.schilf ? 1.7 + r() * 1.0 : 0.65 + r() * 0.3; }
      } else {
        const alt = y + (noise2(x * 0.01, z * 0.01, 4) - 0.5) * 40, wood = sstep(noise2(x * 0.012, z * 0.012, 5) * 0.65 + noise2(x * 0.05, z * 0.05, 6) * 0.35, 0.36, 0.5), hi = sstep(alt, 62, 100);
        const fl = (k: number) => noise2(x * 0.045 + k * 5.7, z * 0.045 - k * 2.9, 80 + k), v = r();
        if (slope > 0.95) { if (r() > 0.3) continue; c = v < 0.5 ? C.polster : C.grasAlm; s = 0.3 + r() * 0.25; }
        else if (wood > 0.6 && z < -9) { if (v > 0.45) continue; c = v < 0.22 ? C.farn : v < 0.34 ? C.kraut : C.gras; s = c === C.farn ? 0.9 + r() * 0.5 : 0.6 + r() * 0.3; }
        // Nach oben wird die Matte lückig: über der Baumgrenze steht nur noch hier und da ein Polster
        else if (v > 0.86 - 0.6 * sstep(alt, 88, 118)) continue;
        else if (fl(1) > 0.67 && v < 0.4) { c = C.blumeGelb; s = 0.32 + r() * 0.22; }
        else if (fl(2) > 0.68 && v < 0.4) { c = C.blumeWeiss; s = 0.32 + r() * 0.22; }
        else if (fl(3) > 0.68 && v < 0.4) { c = hi > 0.4 ? C.blumeBlau : C.blumeRosa; s = 0.28 + r() * 0.22; }
        else if (fl(4) > 0.62 && !play && v < 0.6) { c = hi > 0.5 ? C.grasAlm : C.grasHoch; s = hi > 0.5 ? 0.35 + r() * 0.25 : 0.6 + r() * 0.45; }
        else if (dy < 5 && fl(5) > 0.6 && v < 0.3) { c = C.kraut; s = 0.4 + r() * 0.25; }
        else if (hi > 0.55 && v < 0.5) { c = v < 0.12 ? C.polster : C.grasAlm; s = 0.3 + r() * 0.25; }
        else {
          // Wiese steht in Flecken: zwischen üppigen Stellen kurzer Rasen, den allein der Boden zeigt; gleichmäßig gestreut sähe es nach Muster aus
          if (r() > 0.15 + 0.85 * sstep(noise2(x * 0.11, z * 0.11, 77) * 0.6 + noise2(x * 0.37, z * 0.37, 78) * 0.4, 0.34, 0.6)) continue;
          c = v < 0.45 ? C.gras : C.grasBreit; s = 0.26 + r() * 0.34;
        }
        dry = 0.5 * hi + 0.4 * fl(6);
      }
      if (play) s = Math.min(s, z < 0 ? 0.62 : 0.48);
      T.push({ c, x, z, y, s, rnd: r(), lum: 0.82 + 0.36 * r(), dry });
    }
    if (!T.length) return null;
    // Nach Zufallswert sortiert: die Dichte lässt sich dann über die Zahl der gezeichneten Flächen regeln
    T.sort((a, b) => a.rnd - b.rnd);
    const B = new Quads(T.length), rnd = new Float32Array(T.length);
    T.forEach((p, i) => {
      const { c, x, z, s } = p, sw = s * (c === C.schilf ? 1.3 : wide.has(c) ? 1.5 : 1), flip = p.rnd * 977 % 1 < 0.5, col = [p.lum * (1 + 0.08 * p.dry) * 100, p.lum * 100, p.lum * (1 - 0.15 * p.dry) * 100, 200];
      rnd[i] = p.rnd;
      for (let k = 0; k < 4; k++) {
        const u = k & 1, v = k >> 1, px = x + (u - 0.5) * sw, base = Math.min(p.y, t.at(px, z)) - 0.04 * s;
        const o = B.vert(px, base + (1 - v) * s, z, (u - 0.5) * 0.5, 0.9, 0.44, (c.x + 1.5 + (flip ? 1 - u : u) * (c.w - 3)) / ATLAS, 1 - (c.y + 1.5 + v * (c.h - 3)) / ATLAS);
        B.root.set([x, p.y - 0.04 * s, z, s], o); B.fx.set([0, c === C.schilf ? 0.6 : 1, p.rnd, 0], o); B.col.set(col.map((q) => Math.min(255, q)), o);
      }
      B.quad(false);
    });
    this.stats.tufts += T.length;
    return { g: B.geometry(), rnd };
  }

  private build(ci: number, count: number, q: number): Chunk {
    const xm = this.x0 + (ci + 0.5) * CHUNK, ch: Chunk = { trees: null, cover: null, rnd: new Float32Array(0) };
    const mesh = (g: THREE.BufferGeometry, k: Kind, cast: boolean) => {
      // Hüllkugel von Hand: die Punkte wandern im Shader, und der Streifen ist ohnehin fast immer im Bild
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(xm, this.sim.ground(xm), -40), 190);
      const o = new THREE.Mesh(g, this.mats[k]!); o.castShadow = cast; o.receiveShadow = true; o.customDepthMaterial = this.depth[k]!; this.group.add(o); return o;
    };
    const ids = this.byChunk.get(ci), tg = q > 0 && ids ? this.cluster(ids, count) : null, tf = this.tufts(ci);
    if (tg) ch.trees = mesh(tg, 'tree', true);
    if (tf) { ch.cover = mesh(tf.g, 'cover', false); ch.rnd = tf.rnd; }
    this.stats.chunks++;
    return ch;
  }
  private drop(ci: number) {
    const c = this.chunks.get(ci); if (!c) return;
    for (const o of [c.trees, c.cover]) if (o) { this.group.remove(o); o.geometry.dispose(); }
    this.chunks.delete(ci);
  }

  /** Einmal pro Bild: Detailstufen nach Bildgröße einstellen und Streifen rund um die Kamera nachladen */
  update(cam: THREE.PerspectiveCamera, _t: number, quality: number) {
    const u = this.u; if (!u || !this.nearM || !this.farM) return;
    const q = clamp(Math.round(quality), 0, 2), tan = Math.tan((cam.fov * Math.PI) / 360), D = cam.position.z, cx = cam.position.x, ref = REF / 2 / tan, k = [1.7, 1.3, 1][q];
    if (q !== this.q) {
      // Andere Grafikstufe: Karten ausdünnen und die Streifen neu aufbauen, damit Geflecht und Karten zusammenpassen
      this.q = q; this.nearM.count = Math.round(this.nearP.length * [0.6, 0.85, 1][q]); this.farM.count = Math.round(this.stats.far * [0.5, 0.8, 1][q]);
      for (const ci of [...this.chunks.keys()]) this.drop(ci);
    }
    const dens = [0.4, 0.7, 1][q] * clamp(1.4 - D / 200, 0.35, 1), p0 = 240 * k, p1 = 290 * k;
    u.uLod.value.set(cx, D, ref, dens); u.uNear.value.z = p0; u.uNear.value.w = p1;
    u.uCov.value.set(6.5 * k, 12 * k, (innerHeight * Math.min(devicePixelRatio, [1, 1.5, 2][q])) / 2 / tan, 0);
    // So weit hinten wird der höchste Baum noch groß genug für das Geflecht
    const zTree = q > 0 ? D - (this.tall * ref) / p0 : 1e9, wantTrees = zTree < 30, half = (z: number) => (D - z) * tan * cam.aspect + 18;
    const R = Math.max(half(COVER_Z), wantTrees ? half(Math.max(zTree, NEAR_Z)) : 0), ia = Math.floor((cx - R - this.x0) / CHUNK), ib = Math.floor((cx + R - this.x0) / CHUNK), ic = Math.floor((cx - this.x0) / CHUNK);
    for (const ci of [...this.chunks.keys()]) if (ci < ia - 1 || ci > ib + 1) this.drop(ci);
    // Höchstens ein neuer Streifen je Bild, der nächste zuerst; steht die Kamera in einer Lücke, sofort alle
    const all = !this.chunks.has(ic);
    for (let d = 0, done = false; d <= ib - ia && !(done && !all); d++) for (const ci of d ? [ic - d, ic + d] : [ic]) {
      if (ci < ia || ci > ib || this.chunks.has(ci) || (done && !all)) continue;
      this.chunks.set(ci, this.build(ci, this.nearM.count, q)); done = true;
    }
    let a = ic, b = ic;
    while (this.chunks.has(a - 1)) a--;
    while (this.chunks.has(b + 1)) b++;
    if (q > 0 && this.chunks.has(ic)) { u.uNear.value.x = this.x0 + a * CHUNK; u.uNear.value.y = this.x0 + (b + 1) * CHUNK; } else { u.uNear.value.x = 1; u.uNear.value.y = 0; }
    for (const c of this.chunks.values()) {
      if (c.trees) c.trees.visible = wantTrees;
      if (c.cover) { let lo = 0, hi = c.rnd.length; while (lo < hi) { const m = (lo + hi) >> 1; if (c.rnd[m] < dens) lo = m + 1; else hi = m; } c.cover.geometry.setDrawRange(0, lo * 6); }
    }
  }
  dispose() {
    this.group.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh && !m.userData.shared) m.geometry.dispose(); });
    for (const m of [...Object.values(this.mats), ...Object.values(this.depth)]) m?.dispose();
    this.atlas?.dispose();
  }

  /** Lose Felsbrocken abseits der Spielebene, damit Hänge und Ufer nicht glatt wirken */
  private boulders(m: number) {
    const n = 420, o = new THREE.Object3D(), w = this.sim.cur[H.water], x1 = this.sim.cur[H.x1];
    // je Form zwei Feinheiten: große Brocken mit mehr Dreiecken. Die Formen gehören rocks.ts und überleben die Mission.
    const ims = Array.from({ length: BOULDERS * 2 }, (_, v) => new THREE.InstancedMesh(boulderGeometry(v % BOULDERS, v < BOULDERS ? 0 : 1), this.mRock, n)), cnt = ims.map(() => 0);
    let k = 0;
    for (let i = 0; i < n * 6 && k < n; i++) {
      const x = -230 + Math.random() * (x1 + 460), z = Math.random() < 0.2 ? 9 + Math.random() * 22 : -9 - Math.pow(Math.random(), 1.6) * 170;
      if (this.pads.some((q) => x > q.x0 - 12 && x < q.x1 + 12) && z > -30) continue;
      const y = this.terrain.at(x, z);
      if (y < w + 0.2 || noise2(x * 0.05, z * 0.05, 23) < 0.5) continue;
      const sc = 0.35 + Math.pow(Math.random(), 2.2) * (m === Mission.Everest ? 3.4 : 2.4);
      o.position.set(x, y - sc * 0.25, z); o.rotation.set(Math.random() * 0.6, Math.random() * 6, Math.random() * 0.6); o.scale.set(sc * (0.8 + Math.random() * 0.6), sc, sc * (0.8 + Math.random() * 0.6)); o.updateMatrix();
      const v = (k++ % BOULDERS) + (sc > 1.2 ? BOULDERS : 0); ims[v].setMatrixAt(cnt[v]++, o.matrix);
    }
    ims.forEach((im, v) => { im.count = cnt[v]; im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false; im.userData.shared = true; this.group.add(im); });
  }
}
