import { bump, fireGlow, puddles, surface, wx } from './materials';

export type Ground = 'alpine' | 'street' | 'snow' | 'tunnel' | 'desert';

/**
 * Gelände im Freien. Relief in drei Maßstäben verändert die Normale: Rinnen und Grate, Buckel, Körnung.
 * Aus dieser feinen Neigung folgt das Material: Schnee und Gras bleiben nur liegen, wo es flach genug ist,
 * an jeder kleinen Stufe tritt Fels hervor. ra, rb, rc: Höhe der drei Maßstäbe in Metern.
 */
const terra = (ra: string, rb: string, rc: string) => `
  vec2 P = vW.xz; const vec2 E = vec2(1.5 / 256.0, 0.0);
  vec2 ua = P * 0.0037; vec4 n0 = texture2D(uNoise, ua);
  vec2 ub = P * 0.021 + n0.rg * 0.2; vec4 n1 = texture2D(uNoise, ub);
  vec2 uc = P * 0.19 + n1.gr * 0.1; vec4 n2 = texture2D(uNoise, uc);
  vec4 n3 = texture2D(uNoise, P * 1.7);
  vec2 gA = vec2(texture2D(uNoise, ua + E.xy).b, texture2D(uNoise, ua + E.yx).b) - n0.b;
  vec2 gB = vec2(texture2D(uNoise, ub + E.xy).b, texture2D(uNoise, ub + E.yx).b) - n1.b;
  vec2 gC = vec2(texture2D(uNoise, uc + E.xy).r, texture2D(uNoise, uc + E.yx).r) - n2.r;
  vec2 rel = (gA * (0.0037 * ${ra}) + gB * (0.021 * ${rb}) + gC * (0.19 * ${rc})) / E.x;
  vec3 nd = normalize(vN - vec3(rel.x, 0.0, rel.y));
  float up = nd.y, steep = 1.0 - up;
  bump_ -= vec3(rel.x, 0.0, rel.y);`;

export function groundMaterial(kind: Ground) {
  const base = `vec4 n0 = tri(vW * 0.011, vN); vec4 n1 = tri(vW * 0.07 + tri(vW * 0.016, vN).rgb * 0.7, vN); vec4 n2 = mix(tri(vW * 0.43, vN), tri(vW * 1.9, vN), 0.45); float up = vN.y;`;
  const body: Record<Ground, string> = {
    alpine: terra('15.0', '2.6', '0.3') + `
      float alt = vW.y + (n0.r - 0.5) * 46.0;
      // Kalkfels: Schichtbänder, dunkle Wasserläufe, an Kanten heller
      float strata = texture2D(uNoise, vec2(vW.y * 0.05 + n0.g * 0.9, dot(P, vec2(0.003, 0.004)))).r;
      vec3 rock = mix(vec3(0.21, 0.20, 0.185), vec3(0.43, 0.41, 0.385), strata) * (0.68 + 0.62 * n2.r) * (0.84 + 0.32 * n1.g);
      rock *= 1.0 - 0.42 * smoothstep(0.56, 0.8, n1.b) * smoothstep(0.25, 0.6, steep);
      vec3 scree = vec3(0.36, 0.345, 0.32) * (0.7 + 0.6 * n3.r) * (0.85 + 0.3 * n2.g);
      // Wiese: satt in Mulden, gelblich und karg auf Kuppen und in der Höhe
      vec3 grass = mix(vec3(0.060, 0.105, 0.026), vec3(0.15, 0.19, 0.055), n1.r) * (0.72 + 0.56 * n3.g) * (0.85 + 0.3 * n2.g);
      grass = mix(grass, vec3(0.20, 0.185, 0.085) * (0.75 + 0.5 * n3.g), clamp(smoothstep(0.5, 0.74, n0.g) * 0.55 + smoothstep(60.0, 120.0, alt) * 0.7, 0.0, 1.0));
      float g = smoothstep(0.44, 0.25, steep + (n2.g - 0.5) * 0.14 + smoothstep(45.0, 135.0, alt) * 0.2);
      float sc = smoothstep(0.5, 0.36, steep + (n1.r - 0.5) * 0.2);
      diffuseColor.rgb = mix(mix(rock, scree, sc * 0.75), grass, g);
      // Schnee oberhalb der Schneegrenze, zuerst in flachen Mulden
      float sn = smoothstep(105.0, 150.0, alt + (0.3 - steep) * 60.0) * smoothstep(0.52, 0.3, steep);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.83, 0.87, 0.93), sn);
      // Ufer: Kies und nasser Sand
      float shore = 1.0 - smoothstep(8.25, 9.9, vW.y + n1.r * 1.5);
      vec3 gravel = mix(vec3(0.19, 0.175, 0.15), vec3(0.34, 0.32, 0.28), n3.r) * (0.6 + 0.4 * smoothstep(7.9, 8.6, vW.y));
      diffuseColor.rgb = mix(diffuseColor.rgb, gravel, shore);
      rough_ = mix(0.93, 0.6, sn); ${wx('0.8')}`,
    street: `
      diffuseColor.rgb = vec3(0.075, 0.078, 0.085) * (0.7 + 0.6 * n2.r) + n1.g * 0.02;
      float side = smoothstep(-6.0, -6.4, vW.z) - smoothstep(-20.0, -20.4, vW.z);
      float line = step(0.55, fract(vW.x * 0.16)) * smoothstep(0.16, 0.10, abs(vW.z + 13.2));
      diffuseColor.rgb = mix(vec3(0.24, 0.235, 0.225) * (0.75 + 0.45 * n2.r), diffuseColor.rgb, side);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.7), line * 0.7);
      rough_ = 0.82 - 0.3 * n1.b * side; ${wx('0.9')} ${puddles}`,
    snow: terra('22.0', '3.6', '0.22') + `
      // Dunkler Gneis mit Bändern; Schnee hält sich auf allem, was flach genug ist, an Stufen und Wänden bleibt der Fels frei
      float strata = texture2D(uNoise, vec2(vW.y * 0.045 + n0.r * 0.9, dot(P, vec2(0.003, -0.003)))).r;
      vec3 rock = mix(vec3(0.085, 0.078, 0.075), vec3(0.27, 0.245, 0.225), strata) * (0.62 + 0.7 * n2.r) * (0.82 + 0.36 * n1.g);
      rock = mix(rock, vec3(0.30, 0.20, 0.13) * (0.6 + 0.6 * n2.g), smoothstep(0.62, 0.8, n0.g) * 0.45);
      float s = smoothstep(0.40, 0.22, steep + (n2.g - 0.5) * 0.1 - uWx.y * 0.12);
      vec3 snow = mix(vec3(0.76, 0.83, 0.93), vec3(0.94, 0.955, 0.975), smoothstep(0.25, 0.7, n1.g));
      snow = mix(snow, vec3(0.50, 0.68, 0.84), smoothstep(0.24, 0.38, steep) * 0.4);
      diffuseColor.rgb = mix(rock, snow, s);
      rough_ = mix(0.93, 0.5 + 0.2 * n3.r, s);`,
    tunnel: `
      vec3 rock = mix(vec3(0.10, 0.075, 0.06), vec3(0.34, 0.27, 0.215), n1.b) * (0.4 + 1.05 * n2.r);
      float cut = smoothstep(2.6, 2.9, vW.z);
      diffuseColor.rgb = mix(rock, vec3(0.030, 0.026, 0.026) * (0.5 + n1.b), cut);
      float lx = abs(mod(vW.x, 44.0) - 22.0);
      vec3 lamp = vec3(1.0, 0.62, 0.30) * exp(-lx * lx / 90.0) * 1.7;
      emit_ += rock * lamp * (1.0 - cut) + rock * vec3(0.10, 0.14, 0.2) * (1.0 - cut);
      rough_ = 0.88; ${bump('0.12', '6.0')} ${fireGlow}`,
    desert: terra('7.0', '1.5', '0.1') + `
      float strata = texture2D(uNoise, vec2(vW.y * 0.07 + n0.r * 0.6, dot(P, vec2(0.002, 0.003)))).r;
      vec3 rock = mix(vec3(0.15, 0.10, 0.07), vec3(0.37, 0.265, 0.19), strata) * (0.62 + 0.7 * n2.r);
      vec3 sand = mix(vec3(0.31, 0.225, 0.14), vec3(0.47, 0.36, 0.235), n1.r) * (0.82 + 0.3 * n3.g);
      float rip = texture2D(uNoise, vec2(P.x * 0.8 + n1.g * 0.6, P.y * 0.16)).g;
      float g = smoothstep(0.34, 0.2, steep + (n1.g - 0.5) * 0.16);
      diffuseColor.rgb = mix(rock, sand * (0.93 + 0.14 * rip), g);
      rough_ = 0.96; ${wx('1.0')}`,
  };
  return surface({ color: (kind === 'street' || kind === 'tunnel' ? base : '') + body[kind], bake: kind !== 'tunnel' }, { roughness: 1 });
}
