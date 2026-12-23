import * as THREE from 'three';
import { initAtmosphere, shared } from './atmosphere';

export { shared };
export const initShared = initAtmosphere;

/** pos: verschiebt Punkte vor der Projektion, bake: vorberechnete Verschattung aus dem Attribut aBake */
export type Patch = { decl?: string; color?: string; vert?: string; vdecl?: string; pos?: string; bake?: boolean };

/** Standardmaterial (PBR, Schatten, Nebel) mit eigener Oberfläche. */
export function surface(p: Patch, params: THREE.MeshStandardMaterialParameters = {}, uniforms: Record<string, THREE.IUniform> = {}) {
  const m = new THREE.MeshStandardMaterial(params);
  if (p.bake) { const d = m as unknown as { defines: Record<string, string> }; d.defines = { ...d.defines, USE_BAKE: '' }; }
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
        vec4 tri(vec3 p, vec3 n) {
          vec3 w = pow(abs(n), vec3(4.0)); w /= w.x + w.y + w.z;
          return texture2D(uNoise, p.zy) * w.x + texture2D(uNoise, p.xz) * w.y + texture2D(uNoise, p.xy) * w.z;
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
  m.customProgramCacheKey = () => JSON.stringify(p);
  return m;
}

export const bump = (scale: string, k: string) => `{
  vec3 e = vec3(0.004, 0.0, 0.0); vec3 q = vW * ${scale};
  float a = tri(q, vN).r; bump_ += vec3(a - tri(q + e.xyy, vN).r, a - tri(q + e.yxy, vN).r, a - tri(q + e.yyx, vN).r) * ${k};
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

/** Felssäulen, Eistürme, Tunnelpfeiler */
export function rockMaterial(kind: 'rock' | 'ice' | 'tunnel') {
  const c = {
    rock: `vec3 r = mix(vec3(0.15, 0.145, 0.14), vec3(0.42, 0.40, 0.37), n1.b) * (0.5 + 0.9 * n2.r);
      float band = texture2D(uNoise, vec2(vW.x * 0.01, vW.y * 0.09)).r; r *= 0.7 + 0.6 * band;
      diffuseColor.rgb = mix(r, vec3(0.13, 0.17, 0.05) * (0.6 + n2.g), smoothstep(0.75, 0.95, vN.y)); rough_ = 0.95; ${bump('0.17', '5.0')} ${wx('0.8')}`,
    ice: `vec3 r = mix(vec3(0.30, 0.52, 0.68), vec3(0.80, 0.90, 0.97), n1.b * 0.7 + n2.r * 0.4);
      diffuseColor.rgb = mix(r, vec3(0.93, 0.95, 0.98), smoothstep(0.4, 0.8, vN.y)); rough_ = 0.24 + 0.5 * n1.r;
      emit_ += vec3(0.02, 0.07, 0.11); ${bump('0.12', '3.5')}`,
    tunnel: `vec3 r = mix(vec3(0.13, 0.10, 0.08), vec3(0.46, 0.37, 0.29), n1.b) * (0.45 + 1.0 * n2.r);
      diffuseColor.rgb = r; float lx = abs(mod(vW.x, 44.0) - 22.0);
      emit_ += r * (vec3(1.0, 0.62, 0.30) * exp(-lx * lx / 110.0) * 0.8 + vec3(0.17, 0.2, 0.26)); rough_ = 0.9; ${bump('0.14', '5.0')} ${fireGlow}`,
  }[kind];
  return surface({ color: `vec4 n1 = tri(vW * 0.09, vN); vec4 n2 = tri(vW * 0.5, vN);` + c }, { roughness: 1 });
}

/** Fassaden: uv in Metern, aSeed bestimmt Stil und Beleuchtung. */
export function facadeMaterial() {
  return surface({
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
  }, { roughness: 1, metalness: 0 });
}

export function concreteMaterial(color: number, rough = 0.9) {
  return surface({
    color: `vec4 n1 = tri(vW * 0.08, vN); vec4 n2 = tri(vW * 0.6, vN);
      diffuseColor.rgb *= (0.65 + 0.35 * n1.r + 0.4 * n2.r); ${bump('0.3', '1.2')} ${wx('0.7')} ${fireGlow}`,
  }, { color, roughness: rough });
}

export const plain = (color: number, roughness = 0.6, metalness = 0, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
