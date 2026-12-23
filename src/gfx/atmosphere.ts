import * as THREE from 'three';
import { noiseTexture } from './noise';

/** Gemeinsame Uniforms, die pro Bild einmal gesetzt werden. Jedes Material bekommt sie. */
export const shared = {
  uNoise: { value: null as unknown as THREE.Texture },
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
};

/** Steht vor jedem Shader: Himmelsfarbe und Wolkenschatten sind überall dieselben. */
export const ATMO = /* glsl */`
uniform sampler2D uNoise; uniform float uTime, uLit, uFireX;
uniform vec3 uZen, uHor, uGlow, uSkySun; uniform vec4 uFog, uWx, uWind, uCloud;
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
`;

let done = false;
/** Einmalig: Dunst, Wolkenschatten und Himmelsfarben in alle Materialien einhängen. */
export function initAtmosphere() {
  shared.uNoise.value = noiseTexture();
  if (done) return;
  done = true;
  const C = THREE.ShaderChunk as Record<string, string>;
  C.common = ATMO + C.common;
  C.fog_pars_vertex = `#ifdef USE_FOG\nvarying float vFogDepth; varying vec3 vFogW;\n#endif`;
  C.fog_vertex = `#ifdef USE_FOG\nvFogDepth = -mvPosition.z; vFogW = mvPosition.xyz * mat3(viewMatrix) + cameraPosition;\n#endif`;
  C.fog_pars_fragment = `#ifdef USE_FOG\nuniform vec3 fogColor; uniform float fogNear, fogFar; varying float vFogDepth; varying vec3 vFogW;\n#endif`;
  // fogNear: ab hier beginnt der Dunst (kurz hinter der Spielebene), fogFar: Dichte je Meter
  C.fog_fragment = /* glsl */`
#ifdef USE_FOG
  {
    vec3 fv = vFogW - cameraPosition; float fl = length(fv) + 1e-4, fd = max(fl - fogNear, 0.0);
    float b = uFog.z, y0 = cameraPosition.y - uFog.w, y1 = vFogW.y - uFog.w, dy = (y1 - y0) * b;
    float low = abs(dy) > 0.02 ? (exp(-b * y0) - exp(-b * y1)) / dy : exp(-b * y0);
    float f = 1.0 - exp(-fd * (fogFar + uFog.y * clamp(low, 0.0, 1.6)));
    f = 1.0 - (1.0 - f) * (1.0 - uFog.x);
    vec3 fc = skyBase(skyDir(fv / fl));
    #ifdef TONE_MAPPING
      fc = toneMapping(fc);
    #endif
    gl_FragColor.rgb = mix(gl_FragColor.rgb, linearToOutputTexel(vec4(fc, 1.0)).rgb, f);
  }
#endif`;
  C.lights_fragment_begin = C.lights_fragment_begin.replace('getDirectionalLightInfo( directionalLight, directLight );', `getDirectionalLightInfo( directionalLight, directLight );
		#ifdef USE_FOG
			directLight.color *= cloudShade( vFogW );
		#endif
		#ifdef USE_BAKE
			directLight.color *= vBake.x;
		#endif`);
  THREE.Material.prototype.onBeforeCompile = function (s) { Object.assign(s.uniforms, shared); };
}
