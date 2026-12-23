import * as THREE from 'three';
import { noiseTexture } from './noise';

/** Gemeinsame Uniforms, die pro Bild einmal gesetzt werden. */
export const shared = {
  uNoise: { value: null as unknown as THREE.Texture },
  uTime: { value: 0 },
  uLit: { value: 0.3 },
  uFireX: { value: -1e4 },
};
export function initShared() { shared.uNoise.value = noiseTexture(); }

type Patch = { decl?: string; color?: string; rough?: string; normal?: string; emissive?: string; vert?: string; vdecl?: string };

/** Standardmaterial (PBR, Schatten, Nebel) mit eigener Oberfläche. */
function surface(p: Patch, params: THREE.MeshStandardMaterialParameters = {}, uniforms: Record<string, THREE.IUniform> = {}) {
  const m = new THREE.MeshStandardMaterial(params);
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vW; varying vec3 vN;\n${p.vdecl ?? ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 wp_ = vec4(transformed, 1.0); vec3 wn_ = objectNormal;
        #ifdef USE_INSTANCING
          wp_ = instanceMatrix * wp_; wn_ = mat3(instanceMatrix) * wn_;
        #endif
        vW = (modelMatrix * wp_).xyz; vN = normalize(mat3(modelMatrix) * wn_);
        ${p.vert ?? ''}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vW; varying vec3 vN;
        uniform sampler2D uNoise; uniform float uTime, uLit, uFireX;
        vec4 tri(vec3 p, vec3 n) {
          vec3 w = pow(abs(n), vec3(4.0)); w /= w.x + w.y + w.z;
          return texture2D(uNoise, p.zy) * w.x + texture2D(uNoise, p.xz) * w.y + texture2D(uNoise, p.xy) * w.z;
        }
        float h1(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        ${p.decl ?? ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\nfloat rough_ = roughness, metal_ = metalness; vec3 emit_ = vec3(0.0); vec3 bump_ = vec3(0.0);\n${p.color ?? ''}`)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = clamp(rough_, 0.04, 1.0);`)
      .replace('#include <metalnessmap_fragment>', `float metalnessFactor = metal_;`)
      .replace('#include <normal_fragment_maps>', `normal = normalize(normal + (viewMatrix * vec4(bump_, 0.0)).xyz);`)
      .replace('#include <emissivemap_fragment>', `totalEmissiveRadiance += emit_;`);
  };
  m.customProgramCacheKey = () => JSON.stringify(p);
  return m;
}

const bump = (scale: string, k: string) => `{
  vec3 e = vec3(0.004, 0.0, 0.0); vec3 q = vW * ${scale};
  float a = tri(q, vN).r; bump_ += vec3(a - tri(q + e.xyy, vN).r, a - tri(q + e.yxy, vN).r, a - tri(q + e.yyx, vN).r) * ${k};
}`;

const fireGlow = `
  { float d = max(vW.x - uFireX, 0.0);
    emit_ += diffuseColor.rgb * vec3(2.6, 0.8, 0.14) * exp(-d / 16.0) * (0.8 + 0.2 * sin(uTime * 13.0 + vW.y)); }`;

export type Ground = 'alpine' | 'street' | 'snow' | 'tunnel' | 'desert';

export function groundMaterial(kind: Ground) {
  const base = `vec4 n0 = tri(vW * 0.011, vN); vec4 n1 = tri(vW * 0.07 + tri(vW * 0.016, vN).rgb * 0.7, vN); vec4 n2 = mix(tri(vW * 0.43, vN), tri(vW * 1.9, vN), 0.45); float up = vN.y;`;
  const body: Record<Ground, string> = {
    alpine: `
      vec3 grass = mix(vec3(0.075, 0.125, 0.03), vec3(0.19, 0.21, 0.065), n1.r * 1.3 - 0.2) * (0.6 + 0.8 * n2.g);
      vec3 rock = mix(vec3(0.17, 0.165, 0.155), vec3(0.40, 0.385, 0.36), n1.b) * (0.55 + 0.85 * n2.r);
      float g = smoothstep(0.58, 0.76, up + (n1.g - 0.5) * 0.3);
      float hi = smoothstep(70.0, 130.0, vW.y + n0.r * 50.0);
      diffuseColor.rgb = mix(rock, grass, g * (1.0 - hi));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.9, 0.95), hi * smoothstep(0.45, 0.75, up));
      float shore = 1.0 - smoothstep(8.2, 10.4, vW.y + n1.r * 1.6);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.30, 0.27, 0.21) * (0.6 + 0.7 * n2.r), shore);
      rough_ = 0.95; ${bump('0.16', '3.5')}`,
    street: `
      diffuseColor.rgb = vec3(0.075, 0.078, 0.085) * (0.7 + 0.6 * n2.r) + n1.g * 0.02;
      float side = smoothstep(-6.0, -6.4, vW.z) - smoothstep(-20.0, -20.4, vW.z);
      float line = step(0.55, fract(vW.x * 0.16)) * smoothstep(0.16, 0.10, abs(vW.z + 13.2));
      diffuseColor.rgb = mix(vec3(0.24, 0.235, 0.225) * (0.75 + 0.45 * n2.r), diffuseColor.rgb, side);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.7), line * 0.7);
      rough_ = 0.82 - 0.3 * n1.b * side;`,
    snow: `
      vec3 rock = mix(vec3(0.085, 0.08, 0.082), vec3(0.27, 0.245, 0.23), n1.b) * (0.5 + 0.95 * n2.r);
      float s = smoothstep(0.52, 0.76, up + (n1.r - 0.5) * 0.5 + (n2.g - 0.5) * 0.14);
      vec3 snow = mix(vec3(0.70, 0.78, 0.90), vec3(0.93, 0.95, 0.98), smoothstep(0.3, 0.7, n1.g));
      diffuseColor.rgb = mix(rock, snow, s);
      rough_ = mix(0.95, 0.62, s); ${bump('0.13', '(1.4 + 4.5 * (1.0 - s))')}`,
    tunnel: `
      vec3 rock = mix(vec3(0.10, 0.075, 0.06), vec3(0.34, 0.27, 0.215), n1.b) * (0.4 + 1.05 * n2.r);
      float cut = smoothstep(2.6, 2.9, vW.z);
      diffuseColor.rgb = mix(rock, vec3(0.030, 0.026, 0.026) * (0.5 + n1.b), cut);
      float lx = abs(mod(vW.x, 44.0) - 22.0);
      vec3 lamp = vec3(1.0, 0.62, 0.30) * exp(-lx * lx / 90.0) * 1.7;
      emit_ += rock * lamp * (1.0 - cut) + rock * vec3(0.10, 0.14, 0.2) * (1.0 - cut);
      rough_ = 0.88; ${bump('0.12', '6.0')} ${fireGlow}`,
    desert: `
      vec3 sand = mix(vec3(0.30, 0.215, 0.13), vec3(0.46, 0.35, 0.225), n1.r) * (0.75 + 0.4 * n2.g);
      vec3 rock = mix(vec3(0.16, 0.115, 0.085), vec3(0.33, 0.245, 0.18), n1.b) * (0.5 + 0.9 * n2.r);
      float g = smoothstep(0.6, 0.8, up + (n1.g - 0.5) * 0.3);
      float rip = texture2D(uNoise, vec2(vW.x * 0.35, vW.z * 0.05)).g;
      diffuseColor.rgb = mix(rock, sand * (0.86 + 0.28 * rip), g);
      rough_ = 0.96; ${bump('0.15', '3.0')}`,
  };
  return surface({ color: base + body[kind] }, { roughness: 1 });
}

/** Felssäulen, Eistürme, Tunnelpfeiler */
export function rockMaterial(kind: 'rock' | 'ice' | 'tunnel') {
  const c = {
    rock: `vec3 r = mix(vec3(0.15, 0.145, 0.14), vec3(0.42, 0.40, 0.37), n1.b) * (0.5 + 0.9 * n2.r);
      float band = texture2D(uNoise, vec2(vW.x * 0.01, vW.y * 0.09)).r; r *= 0.7 + 0.6 * band;
      diffuseColor.rgb = mix(r, vec3(0.13, 0.17, 0.05) * (0.6 + n2.g), smoothstep(0.75, 0.95, vN.y)); rough_ = 0.95; ${bump('0.17', '5.0')}`,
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
        diffuseColor.rgb = vec3(0.20, 0.20, 0.205) * (0.65 + 0.6 * n2.r) * (0.8 + 0.4 * n1.g); rough_ = 0.95;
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
      diffuseColor.rgb *= (0.65 + 0.35 * n1.r + 0.4 * n2.r); ${bump('0.3', '1.2')} ${fireGlow}`,
  }, { color, roughness: rough });
}

export function waterMaterial() {
  return surface({
    color: `
      vec2 q = vW.xz;
      vec2 a = texture2D(uNoise, q * vec2(0.022, 0.034) + uTime * vec2(0.009, 0.006)).rg;
      vec2 b = texture2D(uNoise, q * vec2(0.07, 0.10) - uTime * vec2(0.013, 0.008)).gr;
      vec2 d = (a + b - vec2(0.98));
      bump_ += vec3(d.x, 0.0, d.y) * 0.42;
      diffuseColor.rgb = mix(vec3(0.010, 0.062, 0.070), vec3(0.03, 0.14, 0.14), a.x * b.y * 1.6);
      diffuseColor.a = 0.93; rough_ = 0.07; metal_ = 0.0;`,
  }, { transparent: true, roughness: 0.1 });
}

export const plain = (color: number, roughness = 0.6, metalness = 0, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
