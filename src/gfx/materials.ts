import * as THREE from 'three';
import { initAtmosphere, shared } from './atmosphere';
import { FL, SLOPE, fieldUniform, rockField, type FieldKind } from './rocks-field';

export { shared };
export const initShared = initAtmosphere;

/** pos: verschiebt Punkte vor der Projektion, bake: vorberechnete Verschattung aus dem Attribut aBake */
export type Patch = { decl?: string; color?: string; vert?: string; vdecl?: string; pos?: string; bake?: boolean;
  /** Sparsame Beleuchtung, siehe MATTE in atmosphere.ts; nur zusammen mit fein unterteilten Netzen, der Dunst wird dann je Eckpunkt gerechnet */
  matte?: 1 | 2 };

/** Standardmaterial (PBR, Schatten, Nebel) mit eigener Oberfläche. */
export function surface(p: Patch, params: THREE.MeshStandardMaterialParameters = {}, uniforms: Record<string, THREE.IUniform> = {}) {
  const m = new THREE.MeshStandardMaterial(params);
  const d = m as unknown as { defines: Record<string, string> };
  if (p.bake) d.defines = { ...d.defines, USE_BAKE: '' };
  if (p.matte) d.defines = { ...d.defines, MATTE: String(p.matte), USE_VFOG: '' };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vW; varying vec3 vN;\n${p.bake ? 'attribute vec2 aBake; varying vec2 vBake;' : ''}\n${p.vdecl ?? ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${p.pos ?? ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 wp_ = vec4(transformed, 1.0); vec3 wn_ = objectNormal;
        #ifdef USE_INSTANCING
          wp_ = instanceMatrix * wp_; wn_ = mat3(instanceMatrix) * wn_;
        #endif
        vW = (modelMatrix * wp_).xyz; vN = normalize(mat3(modelMatrix) * wn_);
        ${p.bake ? 'vBake = aBake;' : ''}
        ${p.vert ?? ''}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vW; varying vec3 vN;
        ${p.bake ? 'varying vec2 vBake;' : ''}
        // Von drei Seiten projiziert. Gelesen wird nur, was sichtbar beiträgt (auf ebenen Flächen eine Seite statt drei); die Mip-Stufe
        // steht vorher fest, denn innerhalb einer Verzweigung gibt es keine Ableitungen.
        vec4 tri(vec3 p, vec3 n) {
          vec3 w = n * n; w = max(w * w - 0.04, 0.0); w /= w.x + w.y + w.z;
          vec3 dx = dFdx(p), dy = dFdy(p); float l = 8.0 + 0.25 * log2(dot(dx, dx) * dot(dy, dy) + 1e-16); vec4 r = vec4(0.0);
          if (w.x > 0.0) r += textureLod(uNoise, p.zy, l) * w.x;
          if (w.y > 0.0) r += textureLod(uNoise, p.xz, l) * w.y;
          if (w.z > 0.0) r += textureLod(uNoise, p.xy, l) * w.z;
          return r;
        }
        float h1(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        ${p.decl ?? ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\nfloat rough_ = roughness, metal_ = metalness, ao_ = 1.0, spec_ = 1.0; vec3 emit_ = vec3(0.0); vec3 bump_ = vec3(0.0);\n${p.bake ? 'ao_ = vBake.y;' : ''}\n${p.color ?? ''}`)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = clamp(rough_, 0.04, 1.0);`)
      .replace('#include <metalnessmap_fragment>', `float metalnessFactor = metal_;`)
      .replace('#include <normal_fragment_maps>', `normal = normalize(normal + (viewMatrix * vec4(bump_, 0.0)).xyz);`)
      .replace('#include <emissivemap_fragment>', `totalEmissiveRadiance += emit_;`)
      .replace('#include <aomap_fragment>', `reflectedLight.indirectDiffuse *= ao_; reflectedLight.indirectSpecular *= ao_ * spec_;`);
  };
  // Einmal gerechnet: three.js fragt bei jedem Materialwechsel danach
  const key = JSON.stringify(p); m.customProgramCacheKey = () => key;
  return m;
}

/** Körnung als Neigung der Fläche. Das Gefälle kommt aus den Ableitungen im Bild: ein Satz Zugriffe statt vier */
export const bump = (scale: string, k: string) => `{
  float h_ = tri(vW * ${scale}, vN).r * ${((0.004 * +k) / +scale).toFixed(6)}; vec3 dx_ = dFdx(vW), dy_ = dFdy(vW), a_ = cross(dy_, vN), b_ = cross(vN, dx_);
  float t_ = dot(dx_, a_); bump_ -= (dFdx(h_) * a_ + dFdy(h_) * b_) * (sign(t_) / max(abs(t_), 1e-7));
}`;

/** Nässe macht dunkler und glatter, Neuschnee bleibt auf flachen Stellen liegen. por: wie stark der Stoff Wasser aufnimmt */
export const wx = (por: string) => `
  { float w_ = uWx.x * ${por}; diffuseColor.rgb *= mix(1.0, 0.56, w_); rough_ = mix(rough_, 0.3, w_ * 0.85);
    float s_ = smoothstep(0.5, 0.8, vN.y + (n1.r - 0.5) * 0.4) * smoothstep(0.0, 0.45, uWx.y * 1.5 - n2.g * 0.45);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.9, 0.95), s_); rough_ = mix(rough_, 0.72, s_); }`;
/** Pfützen auf ebenen Flächen, im Regen mit Tropfenringen */
export const puddles = `
  { float p_ = smoothstep(0.50, 0.62, n0.g * 0.8 + n1.r * 0.3) * smoothstep(0.15, 0.6, uWx.x) * step(0.93, vN.y);
    diffuseColor.rgb *= mix(1.0, 0.5, p_); rough_ = mix(rough_, 0.035, p_); bump_ *= 1.0 - p_;
    if (uWx.z * p_ > 0.01) { vec2 g = vW.xz * 1.6, id = floor(g), c = fract(g) - 0.5; float r = h1(id), ph = fract(uTime * (1.1 + r) + r * 7.0), d = length(c) - ph * 0.45;
      bump_.xz += normalize(c + 1e-4) * sin(d * 60.0) * smoothstep(0.07, 0.0, abs(d)) * (1.0 - ph) * p_ * uWx.z * 0.5; } }`;

export const fireGlow = `
  { float d = max(vW.x - uFireX, 0.0);
    emit_ += diffuseColor.rgb * vec3(2.6, 0.8, 0.14) * exp(-d / 16.0) * (0.8 + 0.2 * sin(uTime * 13.0 + vW.y)); }`;

/** Regen und Neuschnee für Fels: wie wx, aber nach der Normale des Reliefs, damit Schnee auf jedem Band liegt */
const wxRock = (por: string) => `
  { float w_ = uWx.x * ${por}; diffuseColor.rgb *= mix(1.0, 0.56, w_); rough_ = mix(rough_, 0.3, w_ * 0.85);
    float s_ = smoothstep(0.42, 0.75, nd.y + (n1.r - 0.5) * 0.4) * smoothstep(0.0, 0.45, uWx.y * 1.5 - n2.g * 0.45);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.9, 0.95), s_); rough_ = mix(rough_, 0.72, s_); }`;

/**
 * Gemeinsamer Anfang aller Felsarten: holt Neigung, Hohlkehle und Höhe des Reliefs aus dem Feld (siehe rocks-field.ts).
 * aRk: x Lauf um den Fels in Metern, y Relieftiefe in Metern (0 = kein Feld, z. B. loses Geröll), z Verschattung am Fuß.
 * nd ist danach die Normale samt Relief, cav 0 (Fuge) .. 0.5 (eben) .. 1 (Kante), hgt 0 (ausgebrochen) .. 1 (außen).
 */
const rockDetail = `
  vec4 n1 = tri(vW * 0.09, vN); vec4 n2 = tri(vW * 0.5, vN);
  vec4 fd_ = texture2D(uRockD, vec2(vRk.x, vW.y) * ${(1 / FL).toFixed(6)});
  float on_ = step(1e-3, vRk.y), enc = vRk.z, wall = 1.0 - abs(vN.y);
  vec2 sl_ = fd_.rg * 2.0 - 1.0; sl_ *= abs(sl_) * ${SLOPE.toFixed(1)} * vRk.y;
  vec3 T_ = normalize(cross(vec3(0.0, 1.0, 0.0), vN) + vec3(1e-4, 0.0, 0.0)), B_ = cross(vN, T_);
  vec3 nd = normalize(vN - sl_.x * T_ - sl_.y * B_);
  float cav = mix(0.5, fd_.b, on_), hgt = mix(1.0, fd_.a, on_);
  bump_ += nd - vN;
  // Streifen, die an der Wand herablaufen; ohne Feld (Geröll) aus der Lage in der Welt
  float run = texture2D(uNoise, vec2((vRk.x + (vW.x + vW.z) * (1.0 - on_)) * 0.19, vW.y * 0.011)).b;
  vec2 P = vW.xz; vec4 g0 = texture2D(uNoise, P * 0.0037);`;

/**
 * Materialien überleben Level und Mission: Was einmal übersetzt ist, wird nie wieder verworfen. Instanzierte und einfache Netze
 * brauchen je ein eigenes Objekt, sonst wechselt three.js bei jedem Bild zwischen zwei Shadern desselben Materials hin und her.
 */
const kept = new Map<string, THREE.MeshStandardMaterial>();
export function keep(key: string, make: () => THREE.MeshStandardMaterial) { let m = kept.get(key); if (!m) kept.set(key, (m = make())); return m; }

export type RockKind = 'rock' | 'ice' | 'tunnel' | 'gneiss' | 'sandstone';
/**
 * Felsnadeln und Geröll (rock: Kalk wie am Bergsee, gneiss: Everest, sandstone: Wüste), Eistürme, Tunnelpfeiler.
 * Farben und Schichtung folgen dem Gelände derselben Mission (ground.ts), damit beides wie ein Gestein wirkt.
 */
export function rockMaterial(kind: RockKind, instanced = false) { return keep(`rock ${kind} ${instanced}`, () => makeRock(kind)); }
function makeRock(kind: RockKind) {
  // x Wasserspiegel: darunter und knapp darüber ist der Fels nass und veralgt
  const env = { value: new THREE.Vector4(-999, 0, 0, 0) };
  const shade = `rock *= mix(0.4, 1.12, smoothstep(0.16, 0.62, cav)) * (1.0 - 0.3 * enc); ao_ *= mix(0.4, 1.0, smoothstep(0.12, 0.55, cav)) * (1.0 - 0.45 * enc);`;
  const c: Record<RockKind, string> = {
    rock: `
      float strata = texture2D(uNoise, vec2(vW.y * 0.05 + g0.g * 0.9, dot(P, vec2(0.003, 0.004)))).r;
      float bed = texture2D(uNoise, vec2(vW.y * 0.33, vRk.x * 0.003 + P.x * 0.002)).g;
      vec3 rock = mix(vec3(0.21, 0.20, 0.185), vec3(0.43, 0.41, 0.385), strata) * (0.68 + 0.62 * n2.r) * (0.84 + 0.32 * n1.g) * (0.82 + 0.36 * bed);
      // Frische Ausbrüche sind hell und gelblich, alte Flächen grau mit dunklen Wasserstreifen und Flechten
      rock = mix(rock, rock * vec3(1.36, 1.22, 0.98), smoothstep(0.8, 0.3, hgt) * on_);
      rock *= 1.0 - 0.5 * smoothstep(0.5, 0.8, run) * wall * smoothstep(0.4, 0.9, hgt);
      rock = mix(rock, vec3(0.34, 0.31, 0.12) * (0.6 + 0.8 * n2.g), smoothstep(0.6, 0.7, n1.r * 0.7 + n2.a * 0.35) * 0.32 * wall);
      ${shade}
      // Gras und Moos, wo es flach genug ist: auf dem Kopf und auf jedem Band
      vec3 grass = mix(vec3(0.060, 0.105, 0.026), vec3(0.15, 0.19, 0.055), n1.r) * (0.7 + 0.6 * n2.g);
      float gr = smoothstep(0.5, 0.78, nd.y + (n2.g - 0.5) * 0.3 - (1.0 - on_) * wall * 0.25);
      // Schuttfuß (aRk.w = 3): überwachsen, auch wo er steil ist; dazwischen schaut Geröll heraus
      float tal = step(2.5, vRk.w);
      gr = mix(gr, smoothstep(0.4, 0.62, n1.r * 0.5 + n2.g * 0.6 + nd.y - 0.6), tal);
      rock = mix(rock, vec3(0.30, 0.285, 0.26) * (0.5 + 1.0 * n2.r) * (0.7 + 0.6 * n2.a), tal);
      float wl = vW.y - uRockEnv.x, wet = 1.0 - smoothstep(0.1, 0.8, wl + (n2.r - 0.5) * 0.5);
      diffuseColor.rgb = mix(rock, grass * mix(0.55, 1.0, smoothstep(0.2, 0.5, cav)), gr * smoothstep(0.5, 1.6, wl)); rough_ = 0.95;
      // Grasbüschel (aRk.w = 2): unten dunkel, an den Spitzen hell
      diffuseColor.rgb = mix(diffuseColor.rgb, grass * (1.9 - 1.3 * enc), step(1.5, vRk.w) * (1.0 - tal));
      // Wasserlinie: nasses, dunkles Band mit Algen, darüber ein heller Kalkrand
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.56, 0.54, 0.5) * (0.7 + 0.5 * n2.r), smoothstep(0.5, 0.9, wl) * (1.0 - smoothstep(0.9, 1.7, wl + n1.r * 0.6)) * 0.3);
      diffuseColor.rgb *= mix(1.0, 0.42, wet); rough_ = mix(rough_, 0.25, wet);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.035, 0.05, 0.022), (1.0 - smoothstep(-0.1, 0.45, wl + n2.g * 0.3)) * 0.75);
      ${bump('0.21', '4.0')} ${wxRock('0.8')}`,
    gneiss: `
      float strata = texture2D(uNoise, vec2(vW.y * 0.045 + g0.r * 0.9, dot(P, vec2(0.003, -0.003)))).r;
      vec3 rock = mix(vec3(0.085, 0.078, 0.075), vec3(0.27, 0.245, 0.225), strata) * (0.62 + 0.7 * n2.r) * (0.82 + 0.36 * n1.g);
      rock = mix(rock, vec3(0.30, 0.20, 0.13) * (0.6 + 0.6 * n2.g), smoothstep(0.62, 0.8, g0.g) * 0.45);
      rock *= 1.0 - 0.35 * smoothstep(0.5, 0.8, run) * wall;
      ${shade}
      // Schnee hält sich auf allem, was flach genug ist
      float s = smoothstep(0.40, 0.22, 1.0 - nd.y + (n2.g - 0.5) * 0.1 - uWx.y * 0.12);
      vec3 snow = mix(vec3(0.76, 0.83, 0.93), vec3(0.94, 0.955, 0.975), smoothstep(0.25, 0.7, n1.g));
      diffuseColor.rgb = mix(rock, snow, s); rough_ = mix(0.93, 0.6, s);
      ${bump('0.21', '4.0')} bump_ *= 1.0 - 0.7 * s;`,
    sandstone: `
      // Windgeschliffen: feine waagrechte Lagen, weiche Formen, Flugsand in jeder Mulde
      float strata = texture2D(uNoise, vec2(vW.y * 0.07 + g0.r * 0.6, dot(P, vec2(0.002, 0.003)))).r;
      float lam = texture2D(uNoise, vec2(vW.y * 0.9 + n1.r * 0.4, dot(P, vec2(0.01, 0.013)))).g;
      vec3 rock = mix(vec3(0.15, 0.10, 0.07), vec3(0.37, 0.265, 0.19), strata) * (0.62 + 0.7 * n2.r) * (0.8 + 0.4 * lam);
      rock *= 1.0 - 0.3 * smoothstep(0.55, 0.8, run) * wall;
      ${shade}
      vec3 sand = mix(vec3(0.31, 0.225, 0.14), vec3(0.47, 0.36, 0.235), n1.r) * (0.85 + 0.3 * n2.g);
      diffuseColor.rgb = mix(rock, sand, smoothstep(0.55, 0.85, nd.y + (n1.g - 0.5) * 0.3)); rough_ = 0.96;
      ${bump('0.21', '2.2')} ${wxRock('1.0')}`,
    ice: `
      // Gletschereis: verwitterte Flächen sind körnig und weiß, frische Brüche glasig und blau; in Spalten dringt Licht
      // ein und kommt tiefblau zurück
      vec3 V = normalize(cameraPosition - vW);
      float edge = pow(1.0 - abs(dot(V, nd)), 3.0), deep = smoothstep(0.5, 0.14, cav), fresh = smoothstep(0.8, 0.3, hgt) * on_;
      float milk = smoothstep(0.25, 0.75, n1.b * 0.5 + n2.r * 0.55);
      vec3 rock = mix(vec3(0.66, 0.78, 0.86), vec3(0.84, 0.90, 0.94), milk);
      rock = mix(rock, vec3(0.30, 0.56, 0.74), clamp(fresh * 0.75 + (1.0 - milk) * 0.2, 0.0, 1.0));
      rock = mix(rock, vec3(0.10, 0.33, 0.52), deep * 0.65);
      rock = mix(rock, vec3(0.90, 0.95, 0.98), clamp(edge * 0.6 + smoothstep(0.6, 0.9, cav) * 0.6, 0.0, 1.0));
      // Schmutzbänder: Staub und Steinschlag vergangener Sommer
      float dirt = texture2D(uNoise, vec2(vRk.x * 0.006 + g0.r, vW.y * 0.12 + n1.g * 0.15)).r;
      rock = mix(rock, vec3(0.30, 0.28, 0.25) * (0.7 + 0.6 * n2.g), smoothstep(0.58, 0.72, dirt) * 0.45 * wall);
      // Schnee auf allem Flachen, dazu vom Wind angepresste Flecken an den Wänden, nach oben hin mehr
      float s = smoothstep(0.38, 0.66, nd.y + (n2.g - 0.5) * 0.25 + uWx.y * 0.12);
      s = max(s, smoothstep(0.5, 0.62, g0.b * 0.25 + n1.g * 0.75 + (0.5 - enc) * 0.12 - deep * 0.3) * (1.0 - fresh) * 0.9);
      vec3 snow = mix(vec3(0.76, 0.83, 0.93), vec3(0.94, 0.955, 0.975), smoothstep(0.25, 0.7, n1.g));
      diffuseColor.rgb = mix(rock, snow, s);
      rough_ = mix(mix(0.14, 0.62, milk * (1.0 - fresh * 0.8)), 0.75, s); ao_ *= mix(0.6, 1.0, smoothstep(0.1, 0.5, cav)) * (1.0 - 0.3 * enc);
      emit_ += vec3(0.02, 0.15, 0.30) * deep * (1.0 - s) * (0.08 + dot(uHor + uZen, vec3(0.07)));
      // Gegenlicht scheint durch dünnes Eis: an Kanten und in Brüchen, wenn die Sonne hinter dem Turm steht
      #if NUM_DIR_LIGHTS > 0
        float back = pow(max(dot(directionalLights[0].direction, -normalize(vViewPosition)), 0.0), 2.0);
        emit_ += directionalLights[0].color * vec3(0.10, 0.34, 0.46) * back * (0.25 + 0.75 * edge + 0.5 * fresh) * (1.0 - s) * 0.22;
      #endif
      ${bump('0.5', '1.6')} bump_ *= 1.0 - 0.6 * s;`,
    tunnel: `
      vec3 rock = mix(vec3(0.11, 0.083, 0.066), vec3(0.39, 0.31, 0.245), n1.b) * (0.45 + 1.0 * n2.r);
      rock = mix(rock, rock * vec3(1.2, 1.12, 1.05), smoothstep(0.75, 0.3, hgt) * on_);
      rock *= mix(0.62, 1.06, smoothstep(0.16, 0.6, cav)); ao_ *= mix(0.6, 1.0, smoothstep(0.12, 0.55, cav));
      diffuseColor.rgb = rock; rough_ = 0.9;
      // Lampenlicht fällt von den Leuchten an der Rückwand ein: nach der Reliefnormale, sonst wirkt der Fels flach
      float lx = mod(vW.x, 44.0) - 22.0;
      float lit = 0.3 + 0.7 * max(dot(nd, normalize(vec3(-lx, 5.0, -9.5 - vW.z))), 0.0);
      emit_ += rock * (vec3(1.0, 0.62, 0.30) * exp(-lx * lx / 100.0) * 1.5 * lit + vec3(0.12, 0.15, 0.2) * (0.55 + 0.45 * nd.z) * ao_);
      ${bump('0.14', '5.0')} ${fireGlow}`,
  };
  const field: FieldKind = kind === 'ice' ? 'ice' : kind === 'tunnel' ? 'blast' : 'lime';
  const m = surface({
    vdecl: 'attribute vec4 aRk; varying vec4 vRk;', vert: 'vRk = aRk;',
    decl: 'uniform sampler2D uRockD; uniform vec4 uRockEnv; varying vec4 vRk;',
    color: rockDetail + c[kind], matte: 2,
  }, { roughness: 1 }, { uRockD: fieldUniform(field), uRockEnv: env });
  m.userData.env = env;
  // Im Tunnel tauchen Pfeiler erst im Flug auf: Das Relieffeld (einmalig einige zehn Millisekunden) schon beim Laden rechnen
  if (kind === 'tunnel') rockField(field);
  return m;
}

/** Fassaden: uv in Metern, aSeed bestimmt Stil und Beleuchtung. */
export const facadeMaterial = () => keep('facade', () => surface({
    vdecl: 'attribute vec2 aSeed; varying vec2 vSeed; varying vec2 vM;',
    vert: 'vSeed = aSeed; vM = uv;',
    decl: 'varying vec2 vSeed; varying vec2 vM;',
    color: `
      float sd = vSeed.x, white = vSeed.y;
      vec4 n1 = tri(vW * 0.05, vN); vec4 n2 = tri(vW * 0.6, vN);
      if (vN.y > 0.5) {
        diffuseColor.rgb = vec3(0.20, 0.20, 0.205) * (0.65 + 0.6 * n2.r) * (0.8 + 0.4 * n1.g); rough_ = 0.95; ${wx('0.9')}
      } else {
        float style = floor(sd * 3.999);
        vec2 cell = style < 1.0 ? vec2(1.55, 3.5) : style < 2.0 ? vec2(2.7, 3.2) : style < 3.0 ? vec2(3.6, 3.4) : vec2(2.1, 3.3);
        vec4 fr = style < 1.0 ? vec4(0.05, 0.95, 0.09, 0.95) : style < 2.0 ? vec4(0.24, 0.76, 0.24, 0.80)
                : style < 3.0 ? vec4(0.03, 0.97, 0.36, 0.86) : vec4(0.18, 0.82, 0.12, 0.84);
        if (white > 0.5) { cell = vec2(3.0, 3.4); fr = vec4(0.08, 0.92, 0.30, 0.82); }
        vec3 wall = style < 1.0 ? vec3(0.10, 0.12, 0.14) : style < 2.0 ? mix(vec3(0.27, 0.17, 0.13), vec3(0.40, 0.36, 0.31), fract(sd * 37.0))
                : style < 3.0 ? vec3(0.42, 0.41, 0.39) : mix(vec3(0.30, 0.31, 0.33), vec3(0.52, 0.47, 0.40), fract(sd * 53.0));
        if (white > 0.5) wall = vec3(0.74, 0.75, 0.75);
        wall *= 0.72 + 0.35 * n1.r + 0.2 * n2.g;
        wall *= 1.0 - 0.35 * smoothstep(0.55, 0.9, texture2D(uNoise, vec2(vM.x * 0.12, vM.y * 0.008)).r);
        vec2 g = vM / cell, id = floor(g), f = fract(g), w = fwidth(g) + 1e-4;
        vec2 a = smoothstep(fr.xz - w, fr.xz + w, f) * (1.0 - smoothstep(fr.yw - w, fr.yw + w, f));
        float win = a.x * a.y;
        float far = smoothstep(0.35, 0.9, max(w.x, w.y));
        win = mix(win, (fr.y - fr.x) * (fr.w - fr.z), far);
        float r = h1(id + floor(sd * 997.0)), floorOn = h1(vec2(id.y, floor(sd * 331.0)));
        float on = step(1.0 - uLit * (0.55 + 0.9 * step(0.6, floorOn)), r);
        vec3 lamp = mix(vec3(1.0, 0.66, 0.32), vec3(0.85, 0.92, 1.0), step(0.72, fract(r * 91.0)));
        float inside = 0.5 + 0.5 * smoothstep(0.1, 0.9, f.y) * (0.7 + 0.6 * h1(id * 3.1));
        diffuseColor.rgb = mix(wall, vec3(0.035, 0.05, 0.065), win);
        rough_ = mix(0.9, 0.09, win); metal_ = mix(0.0, 0.55, win);
        emit_ += lamp * win * mix(on, uLit * 0.8, far) * inside * (0.35 + uLit * 2.2);
        bump_ += vec3(h1(id + 7.0) - 0.5, h1(id + 3.0) - 0.5, 0.0) * 0.05 * win * (1.0 - far);
      }`,
  }, { roughness: 1, metalness: 0 }));

export const concreteMaterial = (color: number, rough = 0.9) => keep(`concrete ${color} ${rough}`, () => surface({
    color: `vec4 n1 = tri(vW * 0.08, vN); vec4 n2 = tri(vW * 0.6, vN);
      diffuseColor.rgb *= (0.65 + 0.35 * n1.r + 0.4 * n2.r); ${bump('0.3', '1.2')} ${wx('0.7')} ${fireGlow}`,
  }, { color, roughness: rough }));

/** Einfarbiges Material. Gleiche Angaben liefern dasselbe Objekt: nicht verändern, für eigene Zwecke clone() aufrufen */
export const plain = (color: number, roughness = 0.6, metalness = 0, extra: THREE.MeshStandardMaterialParameters = {}) =>
  keep(`plain ${color} ${roughness} ${metalness} ${JSON.stringify(extra)}`, () => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra }));
