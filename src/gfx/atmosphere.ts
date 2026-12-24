import * as THREE from 'three';
import { gradientTexture, noiseTexture } from './noise';

/** Gemeinsame Uniforms, die pro Bild einmal gesetzt werden. Jedes Material bekommt sie. */
export const shared = {
  uNoise: { value: null as unknown as THREE.Texture },
  /** Gefälle der Rauschtextur, siehe gradientTexture */
  uGrad: { value: null as unknown as THREE.Texture },
  uTime: { value: 0 },
  uLit: { value: 0.3 },
  uFireX: { value: -1e4 },
  /** Himmel: Zenit, Horizont, Streulicht um die Sonne */
  uZen: { value: new THREE.Color() }, uHor: { value: new THREE.Color() }, uGlow: { value: new THREE.Color() },
  /** Sonne oder Mond am Himmel (im überhöhten Himmelsraum, siehe skyDir) */
  uSkySun: { value: new THREE.Vector3(0, 1, 0) },
  /** x Schleier auf der Spielebene, y Bodennebel-Dichte, z dessen Abnahme je Meter Höhe, w dessen Grundhöhe */
  uFog: { value: new THREE.Vector4() },
  /** x Nässe, y Neuschnee, z Regenstärke, w Stärke der Wolkenschatten */
  uWx: { value: new THREE.Vector4() },
  /** xy Wolkenzug, z Wind in m/s (Vorzeichen = Richtung), w Böigkeit 0..1 */
  uWind: { value: new THREE.Vector4() },
  /** x Bedeckung, y Gewitterdunkel, z Blitz, w Blitzort (x im Wolkenraum) */
  uCloud: { value: new THREE.Vector4() },
  /** x Grafikstufe: Alles, was mit ihr wechselt, hängt an diesem Wert statt an eigenen Shader-Varianten; y Belichtung */
  uTier: { value: new THREE.Vector4(2, 1, 0, 0) },
  /** Licht des ganzen Himmels: Mittelwert und Gefälle nach Osten, oben und vorn, samt Stärke (siehe Sky.light) */
  uEnv: { value: [0, 1, 2, 3].map(() => new THREE.Vector3()) },
  /** Wolken in Spiegelungen: Farbe und Deckung; Stärke des Umgebungslichts */
  uEnvC: { value: new THREE.Vector4() }, uEnvI: { value: 1 },
  /** Schattenkarte der Sonne als Tiefentextur mit eingebautem Vergleich */
  uSunMap: { value: null as THREE.Texture | null },
};

/** Steht vor jedem Shader: Himmelsfarbe und Wolkenschatten sind überall dieselben. */
export const ATMO = /* glsl */`
uniform sampler2D uNoise, uGrad; uniform float uTime, uLit, uFireX, uEnvI;
uniform vec3 uZen, uHor, uGlow, uSkySun, uEnv[4]; uniform vec4 uFog, uWx, uWind, uCloud, uTier, uEnvC;
// Die Kamera sieht nur einen schmalen Streifen über dem Horizont. Der Höhenwinkel wird
// deshalb überhöht, sonst bestünde der Himmel nur aus Dunst.
vec3 skyDir(vec3 d) {
  float a = clamp((asin(clamp(d.y, -1.0, 1.0)) + 0.02) * 3.2, -1.5, 1.5), h = length(d.xz) + 1e-5, c = cos(a);
  return vec3(d.x / h * c, sin(a), d.z / h * c);
}
vec3 skyBase(vec3 f) {
  vec3 c = mix(uZen, uHor, exp(-max(f.y, 0.0) * 4.2));
  float mu = max(dot(f, uSkySun), 0.0), m2 = mu * mu, m8 = m2 * m2 * m2 * m2;
  return c + uGlow * (m8 * 0.16 + m8 * m8 * m8 * m8 * 0.42);
}
float cloudShade(vec3 w) {
  float n = texture2D(uNoise, w.xz * 0.0011 + uWind.xy * 0.4).r;
  return 1.0 - uWx.w * smoothstep(0.44, 0.62, n);
}
// Anteil und Farbe des Dunstes am Ort w, die Farbe noch in linearem Licht
vec4 haze(vec3 w, float near, float dens) {
  vec3 fv = w - cameraPosition; float fl = length(fv) + 1e-4, fd = max(fl - near, 0.0);
  float b = uFog.z, y0 = cameraPosition.y - uFog.w, y1 = w.y - uFog.w, dy = (y1 - y0) * b;
  float low = abs(dy) > 0.02 ? (exp(-b * y0) - exp(-b * y1)) / dy : exp(-b * y0);
  float f = exp(-fd * (dens + uFog.y * clamp(low, 0.0, 1.6)));
  return vec4(skyBase(skyDir(fv / fl)), 1.0 - f * (1.0 - uFog.x));
}
`;

let done = false;
/** Einmalig: Dunst, Wolkenschatten und Himmelsfarben in alle Materialien einhängen. */
export function initAtmosphere() {
  shared.uNoise.value = noiseTexture(); shared.uGrad.value = gradientTexture(shared.uNoise.value as THREE.DataTexture);
  if (done) return;
  done = true;
  const C = THREE.ShaderChunk as Record<string, string>;
  C.common = ATMO + C.common;
  // USE_VFOG: fein unterteilte Netze (Gelände, Bewuchs, Fels) rechnen Dunst und Wolkenschatten je Eckpunkt statt je Bildpunkt
  C.fog_pars_vertex = /* glsl */`
#ifdef USE_VFOG
  varying vec4 vHaze; varying float vShade; uniform float fogNear, fogFar;
  vec3 aces(vec3 v) { vec3 a = v * (v + 0.0245786) - 0.000090537, b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
  // Dasselbe Tonmapping (ACES) und dieselbe Kodierung (sRGB), die der Renderer im Fragmentshader anwendet
  vec3 display(vec3 c) {
    c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * (c * uTier.y / 0.6);
    c = clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * aces(c), 0.0, 1.0);
    return mix(c * 12.92, 1.055 * pow(max(c, 1e-5), vec3(0.41666)) - 0.055, step(0.0031308, c));
  }
#elif defined( USE_FOG )
  varying float vFogDepth; varying vec3 vFogW;
#endif`;
  C.fog_vertex = /* glsl */`
#ifdef USE_VFOG
  { vec3 w_ = mvPosition.xyz * mat3(viewMatrix) + cameraPosition; vHaze = haze(w_, fogNear, fogFar); vHaze.rgb = display(vHaze.rgb); vShade = cloudShade(w_); }
#elif defined( USE_FOG )
  vFogDepth = -mvPosition.z; vFogW = mvPosition.xyz * mat3(viewMatrix) + cameraPosition;
#endif`;
  C.fog_pars_fragment = `#ifdef USE_VFOG\nvarying vec4 vHaze; varying float vShade;\n#elif defined( USE_FOG )\nuniform vec3 fogColor; uniform float fogNear, fogFar; varying float vFogDepth; varying vec3 vFogW;\n#endif`;
  // fogNear: ab hier beginnt der Dunst (kurz hinter der Spielebene), fogFar: Dichte je Meter
  C.fog_fragment = /* glsl */`
#ifdef USE_VFOG
  gl_FragColor.rgb = mix(gl_FragColor.rgb, vHaze.rgb, vHaze.a);
#elif defined( USE_FOG )
  {
    vec4 hz_ = haze(vFogW, fogNear, fogFar);
    #ifdef TONE_MAPPING
      hz_.rgb = toneMapping(hz_.rgb);
    #endif
    gl_FragColor.rgb = mix(gl_FragColor.rgb, linearToOutputTexel(vec4(hz_.rgb, 1.0)).rgb, hz_.a);
  }
#endif`;
  const swap = (k: string, a: string, b: string) => { if (!C[k].includes(a)) throw new Error(`three.js: ${k} passt nicht mehr`); C[k] = C[k].replace(a, b); };
  swap('lights_fragment_begin', 'getDirectionalLightInfo( directionalLight, directLight );', `getDirectionalLightInfo( directionalLight, directLight );
		#ifdef USE_VFOG
			directLight.color *= vShade;
		#elif defined( USE_FOG )
			directLight.color *= cloudShade( vFogW );
		#endif
		#ifdef USE_BAKE
			directLight.color *= vBake.x;
		#endif`);
  // Schatten der Sonne: Die Grafikkarte vergleicht und glättet selbst (ein Zugriff statt sechzehn), auf Stufe 2 vier davon für weiche Ränder
  swap('lights_fragment_begin', 'getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] )',
    'sunShadow( vDirectionalShadowCoord[ i ].xyz, directionalLightShadow.shadowMapSize, directionalLightShadow.shadowBias )');
  C.shadowmap_pars_fragment += /* glsl */`
#ifdef USE_SHADOWMAP
  uniform highp sampler2DShadow uSunMap;
  float sunShadow(vec3 p, vec2 size, float bias) {
    if (uTier.x < 0.5 || p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z > 1.0) return 1.0;
    p.z += bias;
    if (uTier.x < 1.5) return textureLod(uSunMap, p, 0.0);
    vec2 t = 1.0 / size;
    return 0.25 * (textureLod(uSunMap, p + vec3(-0.9, -0.35, 0.0) * t.xyx, 0.0) + textureLod(uSunMap, p + vec3(0.35, -0.9, 0.0) * t.xyx, 0.0)
      + textureLod(uSunMap, p + vec3(0.9, 0.35, 0.0) * t.xyx, 0.0) + textureLod(uSunMap, p + vec3(-0.35, 0.9, 0.0) * t.xyx, 0.0));
  }
#endif`;
  // Umgebungslicht aus der Himmelsformel statt aus einer vorgefilterten Würfeltextur: nichts zu backen bei Wetterwechsel, keine Zugriffe
  C.lights_pars_begin += /* glsl */`
#if defined( STANDARD ) && ! defined( GOURAUD )
  vec3 envMean(vec3 n) { return max(uEnv[0] + uEnv[1] * n.x + uEnv[2] * n.y + uEnv[3] * n.z, vec3(0.0)); }
  vec3 envMirror(vec3 d, float r) {
    vec3 c = skyBase(d);
    c = mix(c, uEnvC.rgb, uEnvC.w * smoothstep(-0.02, 0.3, d.y));
    c = mix(c, uHor * 0.2, smoothstep(0.02 + 0.4 * r, -0.25 - 0.4 * r, d.y));
    return mix(c, envMean(d), r * (2.0 - r));
  }
#endif`;
  C.lights_fragment_maps += /* glsl */`
#if defined( RE_IndirectSpecular ) && defined( STANDARD )
  { vec3 n_ = geometryNormal * mat3(viewMatrix), r_ = reflect(-geometryViewDir, geometryNormal);
    r_ = normalize(mix(r_, geometryNormal, material.roughness * material.roughness)) * mat3(viewMatrix);
    iblIrradiance += envMean(n_) * (PI * uEnvI);
    #if ! defined( MATTE ) || MATTE > 1
      radiance += (material.roughness > 0.85 ? envMean(r_) : envMirror(r_, material.roughness)) * uEnvI;
    #endif
  }
#endif`;
  /**
   * MATTE 1: Bewuchs, vom Himmel nur gestreutes Licht. MATTE 2: Gelände und Fels, Glanz in der Näherung für Handys (nach Jimenez 2015).
   * Beide sind nie metallisch. Das volle Modell bleibt Hubschrauber und Gebäuden vorbehalten.
   */
  C.lights_physical_pars_fragment += /* glsl */`
#ifdef MATTE
  void RE_Direct_Matte(const in IncidentLight l, const in vec3 p, const in vec3 n, const in vec3 v, const in vec3 cn, const in PhysicalMaterial m, inout ReflectedLight o) {
    vec3 e = saturate(dot(n, l.direction)) * l.color;
    o.directDiffuse += e * BRDF_Lambert(m.diffuseColor);
    // Auch beim Bewuchs: Lampen und Leuchtraketen dicht am Baum wirken vor allem über diesen breiten Schimmer
      vec3 h = normalize(l.direction + v); float nh = saturate(dot(n, h)), lh = saturate(dot(l.direction, h)), a = m.roughness * m.roughness, a2 = a * a, d = nh * nh * (a2 - 1.0) + 1.0;
      o.directSpecular += e * (0.04 * a2 / (4.0 * PI * d * d * max(lh * lh, 0.05) * (m.roughness + 0.5)));
  }
  void RE_IndirectSpecular_Matte(const in vec3 rad, const in vec3 irr, const in vec3 cc, const in vec3 p, const in vec3 n, const in vec3 v, const in vec3 cn, const in PhysicalMaterial m, inout ReflectedLight o) {
    o.indirectDiffuse += m.diffuseColor * irr * (0.95 * RECIPROCAL_PI);
    #if MATTE > 1
      vec2 ab = DFGApprox(n, v, m.roughness); o.indirectSpecular += rad * (0.04 * ab.x + ab.y);
    #endif
  }
  #undef RE_Direct
  #define RE_Direct RE_Direct_Matte
  #undef RE_IndirectSpecular
  #define RE_IndirectSpecular RE_IndirectSpecular_Matte
#endif`;
  THREE.Material.prototype.onBeforeCompile = function (s) { Object.assign(s.uniforms, shared); };
}
