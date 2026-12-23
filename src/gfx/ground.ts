import * as THREE from 'three';
import { bump, fireGlow, keep, puddles, shared, surface, wx } from './materials';
import { lockDepth } from './shadow';
import { reliefFrag, reliefVert, type Relief } from './terrain-relief';

export type Ground = 'alpine' | 'street' | 'snow' | 'tunnel' | 'desert';
/** Boden je Mission */
export const GROUNDS: Ground[] = ['alpine', 'street', 'snow', 'tunnel', 'desert', 'alpine'];
/** Feinrelief je Boden: Tiefe der Rinnen und Grate, der Buckel und der Steine in Metern */
export const RELIEF: Record<Ground, Relief | null> = {
  alpine: { a: 15, b: 2.6, c: 0.3, s: 1.6, k: 0.2 }, street: null, snow: { a: 22, b: 3.6, c: 0.22, s: 2.2, k: 0.22 }, tunnel: null, desert: { a: 7, b: 1.5, c: 0.1, s: 1.8, k: 0.3 },
};

/** Was das Gelände seinen Shadern mitgibt (siehe Terrain) */
export interface TerrainUniforms {
  /** Grundhöhe und Reliefstärke (RG32F, ohne Filter: der Vertexshader mischt selbst, das ist auf den Zentimeter genau) */
  uHgt: THREE.IUniform<THREE.Texture | null>;
  /** Gefälle der Grundform, je Achse 16 Bit in zwei Kanälen */
  uNrm: THREE.IUniform<THREE.Texture | null>;
  /** r Sonne, g Umgebungslicht, b Reliefstärke, a Abfluss */
  uBk: THREE.IUniform<THREE.Texture | null>;
  /** x0, z0 des Rasters, Breite und Tiefe in Texeln */
  uTer: THREE.IUniform<THREE.Vector4>;
  /** x Kameraabstand z, y Obergrenze der Entfernung an der Spielebene, z Grafikstufe */
  uLod: THREE.IUniform<THREE.Vector4>;
}
/** Gefälle im Bereich ±SLOPE; steiler ist kein Höhenfeld */
export const SLOPE = 8;
/** Zwischen diesen Gefällen dreht die Verschiebung von senkrecht nach unten auf senkrecht zur Fläche */
export const STEEP = [0.7, 1.5];

/** An Steilwänden wirkt das Relief senkrecht zur Wand statt nach unten, sonst bliebe jede Wand glatt (g: Gefälle der Grundform) */
const DIRF = /* glsl */`vec3 terrDir(vec2 g) { float q = smoothstep(${STEEP[0].toFixed(2)}, ${STEEP[1].toFixed(2)}, length(g)); return normalize(vec3(-g.x * q, 1.0, -g.y * q)); }`;

/**
 * Vertexshader des Geländes: Jede Kachel ist dasselbe Gitter (aTile: Ursprung x, z, Maschenweite, 1/Reichweite).
 * Je weiter weg, desto mehr rutschen die ungeraden Punkte auf ihre geraden Nachbarn: Am Ende der Reichweite ist die
 * Kachel deckungsgleich mit der nächstgröberen Stufe, es gibt weder Sprünge noch Spalten.
 */
const VDECL = (r: Relief | null, normal = true) => /* glsl */`
attribute vec4 aTile; ${normal ? 'varying vec3 vP;' : ''}
uniform sampler2D uHgt; uniform sampler2D uNrm; uniform vec4 uTer; uniform vec4 uLod;
vec2 terrBase(vec2 q) {
  vec2 t = q * 0.5, i = floor(t), f = t - i; ivec2 a = ivec2(i), b = min(a + 1, ivec2(uTer.zw) - 1);
  return mix(mix(texelFetch(uHgt, a, 0).rg, texelFetch(uHgt, ivec2(b.x, a.y), 0).rg, f.x), mix(texelFetch(uHgt, ivec2(a.x, b.y), 0).rg, texelFetch(uHgt, b, 0).rg, f.x), f.y);
}
${DIRF}
${r ? reliefVert(r) : ''}`;
const SLOPE_OF = (n: string) => `(vec2(${n}.r * 256.0 + ${n}.g, ${n}.b * 256.0 + ${n}.a) * (255.0 / 65535.0) - 0.5) * ${(SLOPE * 2).toFixed(1)}`;
const POS = (r: Relief | null, normal: boolean) => /* glsl */`
  vec2 g_ = position.xz, q_ = aTile.xy + g_ * aTile.z;
  float z_ = uTer.y + q_.y, mu_ = max(min(uLod.x - z_, uLod.y + max(abs(z_) - 4.0, 0.0)), 0.0);
  float k_ = clamp((mu_ * aTile.w - 0.75) * 4.2, 0.0, 1.0);
  q_ = clamp(q_ - fract(g_ * 0.5) * 2.0 * aTile.z * k_, vec2(0.0), (uTer.zw - 1.0) * 2.0);
  vec2 hb_ = terrBase(q_), P_ = uTer.xy + q_;
  vec4 n_ = textureLod(uNrm, (q_ * 0.5 + 0.5) / uTer.zw, 0.0);
  vec2 s_ = ${SLOPE_OF('n_')};
  transformed = vec3(P_.x, hb_.x, P_.y)${r ? ` + terrDir(s_) * (terrRelief(P_, aTile.z * (1.0 + k_), hb_.x, length(s_)) * hb_.y)` : ''};
  ${normal ? `vP = vec3(P_, hb_.x); objectNormal = normalize(vec3(-s_.x, 1.0, -s_.y)); transformedNormal = normalMatrix * objectNormal; vNormal = normalize(transformedNormal);` : ''}`;

/** Fragmentshader: Grundneigung und vorberechnetes Licht je Pixel aus den Texturen, unabhängig von der Detailstufe */
const FDECL = /* glsl */`uniform sampler2D uNrm; uniform sampler2D uBk; uniform vec4 uTer; uniform vec4 uLod; varying vec3 vP; vec2 vBake;\n#define TQ uLod.z\n${DIRF}`;
/**
 * Feinstruktur für Fels, Schutt und Gras: auf flachem Grund von oben gesehen, an Wänden von vorn. Die Kamera schaut
 * immer entlang z; nur von oben projiziert, zöge sich jedes Muster an Steilwänden zu Schlieren.
 * d1: Blöcke und Risse im Metermaß, d2: Körnung. Deren Gefälle (mb) kippt die Normale, solange ein Pixel sie auflöst.
 */
const DETAIL = /* glsl */`
  float up = nd.y, steep = 1.0 - up, wall = smoothstep(0.3, 0.6, steep);
  vec3 px_ = dFdx(vW), py_ = dFdy(vW), mb = vec3(0.0);
  float fp = length(px_) + length(py_), f1 = 1.0 - smoothstep(0.3, 1.0, fp), f2 = 1.0 - smoothstep(0.05, 0.2, fp), mbk = 1.0;
  // Gelesen wird von oben, von vorn oder im Übergang beides; Mip-Stufe vorab, weil in Verzweigungen Ableitungen fehlen
  float ld = 8.0 + 0.25 * log2(dot(px_, px_) * dot(py_, py_) + 1e-12); vec4 d1 = vec4(0.0), d2 = d1;
  if (wall < 1.0) { d1 = textureLod(uNoise, vW.xz * 0.071, ld - 3.816) * (1.0 - wall); d2 = textureLod(uNoise, vW.xz * 0.47, ld - 1.089) * (1.0 - wall); }
  if (wall > 0.0) { vec2 pf = vW.xy + vec2(0.0, 31.0); d1 += textureLod(uNoise, pf * 0.071, ld - 3.816) * wall; d2 += textureLod(uNoise, pf * 0.47, ld - 1.089) * wall; }
  // Körnung in der Normale: nicht auf der sparsamen Stufe und nicht, wo sie kleiner als ein Bildpunkt ist
  if (TQ > 0.5) {
    vec3 c1_ = cross(py_, nd), c2_ = cross(nd, px_);
    float hb_ = d1.g * 0.5 * f1 + (d2.a + d2.r * 0.5) * 0.05 * f2, det_ = dot(px_, c1_);
    mb = (dFdx(hb_) * c1_ + dFdy(hb_) * c2_) * (sign(det_) / max(abs(det_), 1e-7));
  }
  // Risse: schmale Linien, wo das Rauschen seinen Mittelwert kreuzt
  float crack = max((1.0 - smoothstep(0.0, 0.035, abs(d1.g - 0.5))) * f1, (1.0 - smoothstep(0.0, 0.06, abs(d2.g - 0.5))) * f2 * 0.7);`;

const HEAD = (r: Relief | null) => /* glsl */`
  // P, Y: Ort und Höhe auf der Grundform. Das Relief verschiebt den sichtbaren Punkt, gerechnet wird am unverschobenen.
  vec2 P = vP.xy; float Y = vP.z; vec2 tuv = ((P - uTer.xy) * 0.5 + 0.5) / uTer.zw;
  vec4 nt = texture2D(uNrm, tuv), bk = texture2D(uBk, tuv);
  vec2 sl = ${SLOPE_OF('nt')};
  float amp = bk.b, flow = bk.a;
  vBake = bk.rg; ao_ = bk.g;
  vec3 gN = normalize(vec3(-sl.x, 1.0, -sl.y));
  ${r ? reliefFrag(r) + /* glsl */`
  // Normale der verschobenen Fläche: Grundnormale plus Gefälle des Reliefs entlang der Verschieberichtung
  vec3 dr = terrDir(sl);
  vec3 nd = normalize(vec3(-sl.x, 1.0, -sl.y) + rel.x * vec3(sl.y * dr.z - dr.y, dr.x, -sl.y * dr.x) + rel.y * vec3(-dr.z * sl.x, dr.z, dr.x * sl.x - dr.y));
  ao_ *= 1.0 - 0.45 * cav;` + DETAIL : 'vec3 nd = gN; float up = nd.y, steep = 1.0 - up, cav = 0.0;'}`;
/** Nach der Farbgebung: Normale der Fläche samt Körnung (mbk: wie rau der Stoff ist) gegen die Netznormale setzen */
const TAIL = (r: Relief | null) => (r ? `\n  bump_ += normalize(nd - mb * mbk) - normalize(vN);` : `\n  bump_ += nd - normalize(vN);`);

/** Für gewöhnliche Netze ohne Geländetexturen: Relief nur als Schattierung auf der Netznormale */
const HEAD_MESH = (r: Relief) => /* glsl */`
  #define TQ 1.0
  vec2 P = vW.xz; float Y = vW.y, amp = 1.0, flow = 0.0;
  vec3 gN = normalize(vN); vec2 sl = -gN.xz / max(gN.y, 0.12);
  ${reliefFrag(r)}
  vec3 nd = normalize(vec3(-sl.x - rel.x, 1.0, -sl.y - rel.y));` + DETAIL;

const BASE = `vec4 n0 = tri(vW * 0.011, vN); vec4 n1 = tri(vW * 0.07 + tri(vW * 0.016, vN).rgb * 0.7, vN); vec4 n2 = mix(tri(vW * 0.43, vN), tri(vW * 1.9, vN), 0.45); float up = vN.y;`;
/** Wetter soll auf die feine Neigung reagieren, nicht auf die glatte Grundform */
const WX = (por: string) => `\n#define vN nd\n${wx(por)}\n#undef vN\n`;

const BODY: Record<Ground, string> = {
  alpine: `
    float alt = vW.y + (n0.r - 0.5) * 46.0;
    // Kalk: helle Wände mit getönten Schichtbändern, Risse, ockerfarbene Ausbrüche, in Rinnen dunkle Wasserstreifen
    float strata = texture2D(uNoise, vec2(vW.y * 0.05 + n0.g * 0.9, dot(P, vec2(0.003, 0.004)))).r;
    vec3 rock = mix(vec3(0.25, 0.245, 0.235), vec3(0.55, 0.53, 0.49), smoothstep(0.2, 0.8, strata * 0.55 + d1.r * 0.55));
    rock = mix(rock, vec3(0.48, 0.39, 0.27), smoothstep(0.6, 0.8, n1.g) * 0.4);
    float streak = texture2D(uNoise, vec2(vW.x * 0.045 + n0.r * 0.5, vW.y * 0.005)).g;
    rock *= 1.0 - 0.5 * smoothstep(0.45, 0.7, streak * 0.8 + flow * 0.35) * wall;
    rock *= (0.66 + 0.4 * d2.a + 0.28 * d2.r) * (1.0 - 0.5 * crack);
    vec3 scree = vec3(0.40, 0.385, 0.36) * (0.5 + 0.6 * d2.a + 0.4 * d2.b) * (0.85 + 0.3 * d1.r);
    // Wiese: satt in Mulden, gelblich und karg auf Kuppen und in der Höhe
    vec3 grass = mix(vec3(0.050, 0.092, 0.022), vec3(0.14, 0.18, 0.05), n1.r) * (0.5 + 0.56 * d2.a + 0.44 * d2.g) * (0.85 + 0.3 * d1.r);
    grass = mix(grass, vec3(0.20, 0.185, 0.085) * (0.7 + 0.6 * d2.a), clamp(smoothstep(0.5, 0.74, n0.g) * 0.55 + smoothstep(60.0, 120.0, alt) * 0.7, 0.0, 1.0));
    float g = smoothstep(0.44, 0.25, steep + (d1.g - 0.5) * 0.2 + smoothstep(45.0, 135.0, alt) * 0.2 + flow * 0.25);
    float sc = smoothstep(0.5, 0.36, steep + (n1.r - 0.5) * 0.2 - flow * 0.15);
    diffuseColor.rgb = mix(mix(rock, scree, sc * 0.75), grass, g);
    ao_ *= 1.0 - 0.3 * crack * (1.0 - g); mbk = mix(1.0, 0.4, g);
    // Schnee oberhalb der Schneegrenze, zuerst in flachen Mulden und in den Rinnen
    float sn = smoothstep(105.0, 150.0, alt + (0.3 - steep) * 60.0 + flow * 25.0) * smoothstep(0.52, 0.3, mix(steep, 1.0 - gN.y, 0.6));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.83, 0.87, 0.93), sn);
    // Ufer: heller Kalkkies wie der Seegrund im Wasser, knapp über der Wasserlinie nass und dunkel
    float shore = 1.0 - smoothstep(8.25, 9.9, vW.y + n1.r * 1.5);
    vec3 gravel = mix(vec3(0.40, 0.38, 0.32), vec3(0.66, 0.64, 0.57), d2.b) * (0.8 + 0.3 * d2.a);
    float wetB = (1.0 - smoothstep(8.03, 8.45, vW.y + d2.r * 0.12)) * shore;
    diffuseColor.rgb = mix(diffuseColor.rgb, gravel * mix(1.0, 0.55, wetB), shore);
    rough_ = mix(mix(0.93, 0.6, sn), 0.25, wetB); mbk *= 1.0 - 0.7 * sn; ${WX('0.8')}`,
  street: `
    diffuseColor.rgb = vec3(0.075, 0.078, 0.085) * (0.7 + 0.6 * n2.r) + n1.g * 0.02;
    float side = smoothstep(-6.0, -6.4, vW.z) - smoothstep(-20.0, -20.4, vW.z);
    float line = step(0.55, fract(vW.x * 0.16)) * smoothstep(0.16, 0.10, abs(vW.z + 13.2));
    diffuseColor.rgb = mix(vec3(0.24, 0.235, 0.225) * (0.75 + 0.45 * n2.r), diffuseColor.rgb, side);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.7), line * 0.7);
    rough_ = 0.82 - 0.3 * n1.b * side; ${wx('0.9')} ${puddles}`,
  snow: `
    // Dunkler Gneis mit Bändern und Rissen; Schnee hält sich auf allem, was flach genug ist, an Stufen und Wänden bleibt der Fels frei
    float strata = texture2D(uNoise, vec2(vW.y * 0.045 + n0.r * 0.9, dot(P, vec2(0.003, -0.003)))).r;
    vec3 rock = mix(vec3(0.075, 0.07, 0.068), vec3(0.27, 0.245, 0.225), smoothstep(0.2, 0.8, strata * 0.6 + d1.r * 0.5));
    rock = mix(rock, vec3(0.30, 0.20, 0.13) * (0.6 + 0.6 * d1.b), smoothstep(0.62, 0.8, n0.g) * 0.45);
    rock *= (0.62 + 0.46 * d2.a + 0.3 * d2.r) * (1.0 - 0.5 * crack);
    float s = smoothstep(0.40, 0.22, steep + (d1.g - 0.5) * 0.12 - uWx.y * 0.12 - flow * 0.1);
    vec3 snow = mix(vec3(0.76, 0.83, 0.93), vec3(0.94, 0.955, 0.975), smoothstep(0.25, 0.7, n1.g));
    snow = mix(snow, vec3(0.50, 0.68, 0.84), smoothstep(0.24, 0.38, steep) * 0.4);
    diffuseColor.rgb = mix(rock, snow, s);
    rough_ = mix(0.93, 0.5 + 0.2 * d2.r, s); mbk = mix(1.0, 0.2, s);`,
  tunnel: `
    vec3 rock = mix(vec3(0.10, 0.075, 0.06), vec3(0.34, 0.27, 0.215), n1.b) * (0.4 + 1.05 * n2.r);
    float cut = smoothstep(2.6, 2.9, vW.z);
    diffuseColor.rgb = mix(rock, vec3(0.030, 0.026, 0.026) * (0.5 + n1.b), cut);
    float lx = abs(mod(vW.x, 44.0) - 22.0);
    vec3 lamp = vec3(1.0, 0.62, 0.30) * exp(-lx * lx / 90.0) * 1.7;
    emit_ += rock * lamp * (1.0 - cut) + rock * vec3(0.10, 0.14, 0.2) * (1.0 - cut);
    rough_ = 0.88; ${bump('0.12', '6.0')} ${fireGlow}`,
  desert: `
    // Sandstein: waagrechte Bänder in Rot, Ocker und Grau, darüber dunkler Wüstenlack in senkrechten Streifen
    float strata = texture2D(uNoise, vec2(vW.y * 0.07 + n0.r * 0.4, dot(P, vec2(0.002, 0.003)))).r;
    float band = texture2D(uNoise, vec2(vW.y * 0.31 + d1.r * 0.12, 0.3)).g;
    vec3 rock = mix(vec3(0.17, 0.10, 0.065), vec3(0.42, 0.29, 0.19), smoothstep(0.25, 0.75, strata)) * (0.74 + 0.52 * band);
    float streak = texture2D(uNoise, vec2(vW.x * 0.06 + n0.r * 0.5, vW.y * 0.006)).g;
    rock *= (1.0 - 0.45 * smoothstep(0.5, 0.72, streak) * wall) * (0.66 + 0.4 * d2.a + 0.28 * d2.r) * (1.0 - 0.5 * crack);
    vec3 sand = mix(vec3(0.31, 0.225, 0.14), vec3(0.47, 0.36, 0.235), n1.r) * (0.72 + 0.3 * d2.a + 0.2 * d2.g);
    float rip = texture2D(uNoise, vec2(P.x * 0.8 + n1.g * 0.6, P.y * 0.16)).g;
    float g = smoothstep(0.34, 0.2, steep + (n1.g - 0.5) * 0.16);
    diffuseColor.rgb = mix(rock, sand * (0.93 + 0.14 * rip), g);
    rough_ = 0.96; mbk = mix(1.0, 0.25, g); ${WX('1.0')}`,
};

/** Boden für gewöhnliche Netze (Tunnelröhre). Das Gelände im Freien hat sein eigenes Material, siehe terrainMaterial. */
export function groundMaterial(kind: Ground) {
  const r = RELIEF[kind];
  return keep(`ground ${kind}`, () => surface({ color: r ? HEAD_MESH(r) + BODY[kind] + TAIL(r).replace('normalize(vN)', 'gN') : BASE + BODY[kind] }, { roughness: 1, side: kind === 'tunnel' ? THREE.DoubleSide : THREE.FrontSide }));
}

/**
 * Gelände im Freien. Das Relief verschiebt die Fläche wirklich und kippt je Pixel die Normale; aus dieser feinen
 * Neigung folgt das Material: Schnee und Gras bleiben nur liegen, wo es flach genug ist, an jeder Stufe tritt Fels hervor.
 * Dazu das Tiefenmaterial für die Schattenkarte, das dieselbe Verschiebung rechnet.
 */
export function terrainMaterial(kind: Ground, u: TerrainUniforms) {
  const r = RELIEF[kind], un = u as unknown as Record<string, THREE.IUniform>;
  const m = surface({ vdecl: VDECL(r), pos: POS(r, true), decl: FDECL, color: HEAD(r) + (r ? '' : BASE.replace('float up = vN.y;', '')) + BODY[kind] + TAIL(r), matte: 2 }, { roughness: 1 }, un);
  // Das vorberechnete Sonnenlicht kommt hier aus der Textur statt aus einem Attribut
  const d = m as unknown as { defines: Record<string, string> }; d.defines = { ...d.defines, USE_BAKE: '' };
  const depth = lockDepth(new THREE.MeshDepthMaterial({ colorWrite: false }), THREE.BackSide);
  depth.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, un);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${VDECL(r, false)}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${POS(r, false)}`);
  };
  depth.customProgramCacheKey = () => 'terrain-depth-' + kind;
  return { material: m, depth };
}
