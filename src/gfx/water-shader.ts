import { DEPTH, TMAX } from './water-maps';

/**
 * Wasseroberfläche. Q: Grafikstufe (2 gespiegelte Szene, 1 Kulisse aus der Horizontkarte, 0 dasselbe mit wenigen Wellenlagen).
 * Das Bild entsteht wie am echten See aus drei Teilen: Spiegelung nach Fresnel, Licht aus dem Wasserkörper
 * (Grund im Flachen, Streulicht in der Tiefe, beides nach Weglänge gefärbt) und dem Saum am Ufer.
 */
export const VERT = /* glsl */`
#include <common>
#include <fog_pars_vertex>
varying vec3 vW;
#if Q > 1
uniform mat4 uReflM; varying vec4 vRefl;
#endif
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vec4 mvPosition = viewMatrix * w;
  gl_Position = projectionMatrix * mvPosition;
  #if Q > 1
  vRefl = uReflM * w;
  #endif
  #include <fog_vertex>
}`;

export const FRAG = /* glsl */`
#include <common>
#include <lights_pars_begin>
#include <fog_pars_fragment>
uniform sampler2D uShore, uWave, uHorz;
uniform vec4 uRect, uHRect;
varying vec3 vW;
#if Q > 1
// uReflP: x Spiegelbild vorhanden, y Tiefenwert -> Anteil des Wegs hinter dem Wasser; uReflS: Bildversatz je Richtungsänderung (x, y), Bildhöhe
uniform sampler2D uRefl, uReflZ; uniform vec4 uReflP; uniform vec3 uReflS; varying vec4 vRefl;
// Das Spiegelbild liegt fertig fürs Auge vor (ACES, sRGB). Hier zurück in lineares Licht: Matrizen und Kurve von three.js umgekehrt.
const mat3 ACES_OUT = mat3(0.64304, 0.05927, 0.00596, 0.31119, 0.93144, 0.06393, 0.04578, 0.00929, 0.93012), ACES_IN = mat3(1.76474, -0.14703, -0.03634, -0.67578, 1.16025, -0.16244, -0.08896, -0.01322, 1.19878);
vec3 undisplay(vec3 c) {
  c = mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
  vec3 y = clamp(ACES_OUT * c, 0.0, 0.985), a = 1.0 - 0.983729 * y, b = 0.0245786 - 0.4329510 * y, d = -0.000090537 - 0.238081 * y;
  return max(ACES_IN * ((-b + sqrt(max(b * b - 4.0 * a * d, 0.0))) / (2.0 * a)), 0.0) * (0.6 / uTier.y);
}
#endif

float h1(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

// Regentropfen: Ringe, die sich ausbreiten und verlaufen
vec2 rings(vec2 g) {
  vec2 id = floor(g), e = fract(g) - 0.5; float r = h1(id), ph = fract(uTime * (1.1 + r) + r * 7.0), k = length(e) - ph * 0.45;
  return normalize(e + 1e-4) * sin(k * 46.0) * smoothstep(0.09, 0.0, abs(k)) * (1.0 - ph);
}

// Was sich ohne gespiegelte Szene im Wasser zeigt: der Himmel und darunter die Kulisse aus der Horizontkarte.
// R: gespiegelte Blickrichtung, sig: Rauheit der Fläche, E: Licht auf waagrechter Fläche
vec3 scenery(vec3 R, vec2 q, float sig, vec3 E) {
  float l = length(R.xz) + 1e-4, tr = R.y / l;
  vec3 f = skyDir(R / length(R)), air = skyBase(f), sky = air;
  #if Q > 0
  {
    // Wolken wie am Himmel, aber nur ihre groben Formen
    float inv = 1.0 / (max(f.y, 0.0) + 0.085); vec2 p = f.xz * inv; p.x += cameraPosition.x * 0.0011;
    float n = texture2D(uNoise, p * 0.085 + uWind.xy).r * 0.6 + 0.2, lo = mix(0.80, 0.22, uCloud.x);
    vec3 cc = mix(uHor, vec3(dot(uHor, vec3(0.4))), 0.5) * 1.12 + vec3(0.75, 0.85, 1.0) * uCloud.z;
    sky = mix(sky, cc, smoothstep(lo, lo + 0.2, n) * exp(-inv * 0.11) * 0.9);
  }
  #endif
  // Sonne oder Mond: auf rauem Wasser zieht sich der Reflex zur Glitzerbahn auseinander
  float mu = max(dot(f, uSkySun), 0.0), sp = 1.0 + sig * sig * 3.0e4;
  sky += uGlow * 5.0 * pow(mu, 2500.0 / sp) / sqrt(sp);
  vec4 hz = texture2D(uHorz, (q - uHRect.xy) * uHRect.zw);
  float a = clamp(R.x / max(-R.z, 0.05) / 0.6, -1.0, 1.0);
  float ts = mix(hz.g, a < 0.0 ? hz.r : hz.b, abs(a)); ts *= ts * ${TMAX.toFixed(2)};
  // Baumwipfel: gezackter Rand, auf rauem Wasser verwischt
  float jag = texture2D(uNoise, vec2((q.x + a * 160.0) * 0.045, 0.37)).a, w = 0.006 + sig * 1.6;
  float land = smoothstep(-w, w, ts + (jag - 0.55) * 0.04 - tr);
  // unten dunkler Wald, darüber fleckig Matten und Fels in der Sonne, ganz oben Schnee
  // Die Kammhöhe ist nur für geradeaus gespeichert. Seitlich steht die Bergwand etwa gleich weit weg: Ihre Höhe wächst mit dem Winkel.
  float tc = max(hz.g * hz.g * ${TMAX.toFixed(2)}, 0.02), t = clamp(tr / max(ts, 1e-3), 0.0, 1.0), alt = hz.a * 255.0 * t * clamp(ts / tc, 0.6, 1.8);
  #if Q > 0
    float pn = texture2D(uNoise, vec2(q.x * 0.004 + a * 0.9, t * 0.8 + hz.a)).g;
  #else
    float pn = 0.5;
  #endif
  float hi = smoothstep(50.0, 115.0, alt + (pn - 0.45) * 110.0);
  vec3 lc = mix(vec3(0.034, 0.058, 0.026), mix(vec3(0.09, 0.125, 0.04), vec3(0.27, 0.265, 0.24), smoothstep(0.40, 0.56, pn + hi * 0.15)), hi);
  lc = mix(lc, vec3(0.8, 0.84, 0.9), smoothstep(125.0, 160.0, alt + jag * 20.0)) * E * (0.85 / PI);
  // Dunst wie in der Szene, in der Farbe des Himmels dahinter: aus Kammhöhe und Winkel folgt, wie weit das Gespiegelte entfernt ist
  float fg = 1.0 - exp(-max(hz.a * 255.0 / tc * (0.3 + 0.7 * t) - 26.0, 0.0) * (fogFar + uFog.y * 0.6));
  return mix(sky, mix(lc, air, 1.0 - (1.0 - fg) * (1.0 - uFog.x)), land);
}

void main() {
  vec2 q = vW.xz;
  vec3 V = normalize(cameraPosition - vW);
  vec4 sh = texture2D(uShore, (q - uRect.xy) * uRect.zw);
  float depth = sh.r * sh.r * ${DEPTH.toFixed(1)};

  // Licht: Sonne auf die waagrechte Fläche und Himmelslicht (im Gewitter blitzt beides mit)
  vec3 sunC = vec3(0.0), skyC = ambientLightColor; float sunY = 1.0;
  #if NUM_DIR_LIGHTS > 0
    sunC = directionalLights[0].color; sunY = max((directionalLights[0].direction * mat3(viewMatrix)).y, 0.0);
  #endif
  #if NUM_HEMI_LIGHTS > 0
    skyC += hemisphereLights[0].skyColor;
  #endif
  vec3 Es = sunC * sunY * cloudShade(vW), E = Es + skyC, El = vec3(0.0);
  // Suchscheinwerfer: leuchtet in den Wasserkörper hinein
  #if NUM_SPOT_LIGHTS > 0
    vec3 pv = (viewMatrix * vec4(vW, 1.0)).xyz, upV = viewMatrix[1].xyz, nv, vv = normalize(-pv); IncidentLight il; float sg;
    #pragma unroll_loop_start
    for (int i = 0; i < NUM_SPOT_LIGHTS; i++) { getSpotLightInfo(spotLights[i], pv, il); El += il.color * max(dot(il.direction, upV), 0.0); }
    #pragma unroll_loop_end
    Es += El; E += El;
  #endif

  // ---- Wellen ----
  // fp: Meter je Bildpunkt entlang der Blickrichtung. Was kleiner ist, wird nicht mehr als Welle gezeichnet,
  // sondern als Rauheit gerechnet: Es verwischt die Spiegelung, statt zu flimmern.
  // Die Wellentextur wird entlang der Blickrichtung gemittelt (anisotrop): Kämme, die auf den Betrachter zulaufen, bleiben stehen.
  float fa = length(dFdx(q)), fb = length(dFdy(q)), fp = max(min(fa, fb), max(fa, fb) * 0.25), lf = 0.5 * log2(fp * max(fa, fb) + 1e-6);
  // Böenfelder ziehen mit dem Wind über den See; dazwischen bleibt das Wasser glatt. In Buchten und am Ufer herrscht Windschatten.
  float gust = texture2D(uNoise, q * vec2(0.0021, 0.0052) + uWind.xy * vec2(7.0, 2.0)).r;
  #if Q > 0
    gust = gust * 0.7 + texture2D(uNoise, q * vec2(0.009, 0.021) + uWind.xy * vec2(17.0, 5.0)).g * 0.3;
  #endif
  float wnd = uWind.w, blow = clamp(0.12 + wnd * 1.5 + uCloud.y * 0.5, 0.0, 1.0);
  float open = smoothstep(0.42, 0.92, sh.g);
  float ruf = smoothstep(0.66 - blow * 0.5, 0.80 - blow * 0.42, gust) * (0.25 + 0.75 * open);
  // mittlere Neigung der drei Lagen: Dünung (4 bis 28 m), Windwellen (0.2 bis 1.4 m), Kräuselung (7 bis 46 cm)
  float aA = (0.004 + 0.022 * wnd + 0.006 * uCloud.y) * (0.35 + 0.65 * open);
  float aB = ruf * (0.028 + 0.11 * wnd + 0.05 * uCloud.y);
  float aC = ruf * (0.024 + 0.07 * wnd) + uWx.z * 0.035;
  vec4 w1 = texture2D(uWave, q * (1.0 / 56.0) + uTime * vec2(0.009, 0.002) + uWind.xy * vec2(3.0, 0.0));
  vec2 s = (w1.rg - 0.5) * (8.0 * aA);
  float var = aA * aA * clamp(lf * 0.36, 0.0, 1.0) + aB * aB * clamp(1.55 + lf * 0.356, 0.0, 1.0);
  #if Q > 0
    vec4 w2 = texture2D(uWave, q.yx * (1.0 / 37.0) + uTime * vec2(-0.005, 0.007));
    s = s * 0.72 + (w2.gr - 0.5) * (5.8 * aA);
    vec4 w3 = texture2D(uWave, q * (1.0 / 11.0) + uTime * vec2(0.034, 0.006) + uWind.xy * vec2(9.0, 0.0));
    vec4 w4 = texture2D(uWave, (q * mat2(0.819, 0.574, -0.574, 0.819)) * (1.0 / 3.7) + uTime * vec2(0.061, -0.017));
    s += (w3.ba - 0.5) * (8.0 * aB) + (mat2(0.819, 0.574, -0.574, 0.819) * (w4.ba - 0.5)) * (8.0 * aC);
    var += aC * aC * clamp(2.11 + lf * 0.356, 0.0, 1.0);
    if (uWx.z > 0.02 && fp < 0.5) s += (rings(q * 0.9) + rings(q * 1.7 + 3.3)) * uWx.z * 0.22 * (1.0 - fp * 2.0);
  #else
    vec4 w3 = texture2D(uWave, q * (1.0 / 9.0) + uTime * vec2(0.034, 0.006) + uWind.xy * vec2(9.0, 0.0));
    s += (w3.ba - 0.5) * (8.0 * aB);
    var += aC * aC;
  #endif
  // Regen raut die ganze Fläche auf, in der Ferne bleibt davon nur Mattheit
  var += uWx.z * 0.004 * clamp(1.0 + lf * 0.5, 0.0, 1.0) + 1e-6;
  float sig = sqrt(var);
  vec3 N = normalize(vec3(-s.x, 1.0, -s.y));

  // ---- Spiegelung ----
  // Fresnel für Wasser; auf rauer Fläche sieht man mehr dem Betrachter zugeneigte Flanken, sie spiegeln schwächer
  float cv = clamp(dot(N, V), 0.0, 1.0);
  float F = 0.02 + 0.98 * pow(1.0 - cv, 5.0 * exp(-2.69 * sig)) / (1.0 + 22.7 * pow(sig, 1.5));
  vec3 R = reflect(-V, N);
  // Flanken, die nach unten spiegeln, treffen wieder Wasser; raue Flächen zeigen im Mittel höheren Himmel
  R.y = abs(R.y) + 2.0 * var / (max(V.y, 0.01) + 0.8 * sig);
  vec3 rc; float touch = 0.0;
  #if Q > 1
  if (uReflP.x > 0.5) {
    // Das Spiegelbild verzieht sich um so stärker, je weiter das Gespiegelte hinter der Wasserstelle liegt:
    // Der Fuß einer Felsnadel bleibt scharf an ihr haften, der Berg dahinter zerfließt.
    vec2 uv = vRefl.xy / vRefl.w;
    float att = clamp(texture2D(uReflZ, uv).r * vRefl.w * uReflP.y, 0.0, 1.0);
    // Liegt es keine Handbreit hinter der Wasserstelle, ragt hier etwas aus dem Wasser: Fels, Ufer, ein Mensch
    touch = 1.0 - smoothstep(0.04, 0.4, att * vRefl.w / (1.0 - att + 1e-3));
    vec3 dR = R - vec3(-V.x, V.y, -V.z);
    uv += dR.xy * uReflS.xy * att;
    // Kleine Wellen kippen die Spiegelung fast nur in der Höhe: daher die senkrechten Schlieren
    float sp = 2.0 * sig * uReflS.y * att, lod = log2(max(sp * uReflS.z * 0.8, 1.35));
    rc = textureLod(uRefl, uv, lod).rgb * 0.5 + textureLod(uRefl, uv + vec2(0.0, sp), lod + 0.6).rgb * 0.25 + textureLod(uRefl, uv - vec2(0.0, sp * 0.6), lod).rgb * 0.25;
    rc = undisplay(rc);
  } else
  #endif
  rc = scenery(R, q, sig, E);

  // ---- Wasserkörper ----
  // Blick ins Wasser: gebrochen, der Grund erscheint verschoben und wabert mit den Wellen
  vec3 Rf = refract(-V, N, 0.75);
  float inv = 1.0 / max(-Rf.y, 0.3), path = depth * (inv + 1.15);
  // Rot wird nach wenigen Metern verschluckt, Grün und Blau tragen weit: flach türkis, tief blaugrün
  vec3 T = exp(-vec3(0.50, 0.14, 0.165) * path);
  vec3 bed = vec3(0.50, 0.48, 0.42);
  #if Q > 0
    vec2 bq = q + Rf.xz * inv * min(depth, 2.5);
    vec4 bn = texture2D(uNoise, bq * 0.07), bf = texture2D(uNoise, bq * 0.83);
    // Kalkkies mit dunklen Steinen, weiter draußen Schlick und Bewuchs
    bed = mix(vec3(0.40, 0.38, 0.32), vec3(0.66, 0.64, 0.57), bf.r) * (0.72 + 0.5 * bn.g) * (1.0 - 0.45 * smoothstep(0.60, 0.70, bf.a));
    bed = mix(bed, vec3(0.20, 0.25, 0.15), smoothstep(0.8, 4.0, depth) * (0.35 + 0.5 * bn.r));
    // Lichtnetz der Wellen auf dem Grund, nur im Flachen und nur bei Sonne
    vec2 cu = bq * 0.21 + s * 1.5;
    float ca = texture2D(uNoise, cu + uTime * vec2(0.021, 0.013)).b * texture2D(uNoise, cu * 1.9 - uTime * vec2(0.017, 0.024) + 0.37).b;
    Es *= 1.0 + (smoothstep(0.25, 0.75, ca) * 2.0 - 0.55) * smoothstep(0.05, 0.5, depth) * exp(-depth * 0.5) * clamp(1.0 - fp * 1.5, 0.0, 1.0);
  #endif
  // Regen zerschlägt die Fläche, der Grund verschwimmt dahinter
  vec3 body = bed * (Es + skyC) * (T * (1.0 - 0.4 * uWx.z) / PI) + vec3(0.005, 0.046, 0.052) * E * ((1.0 - exp(-0.4 * path)) / PI);

  // Schwebeteilchen streuen das Licht zurück: Der Fleck steht hell im Wasser
  body += vec3(0.012, 0.050, 0.050) * El;
  vec3 col = rc * F + body * (1.0 - F);
  // Blendung: Das Lampenglas glitzert auf den Wellen zwischen Hubschrauber und Kamera, auch neben dem Kegel
  #if NUM_SPOT_LIGHTS > 0
    sg = clamp(0.35 / var, 30.0, 2500.0); nv = normalize((viewMatrix * vec4(N, 0.0)).xyz);
    // Vor der Schleife angelegt: three.js kopiert den Rumpf je Scheinwerfer in denselben Block
    vec3 lv; float ld;
    #pragma unroll_loop_start
    for (int i = 0; i < NUM_SPOT_LIGHTS; i++) {
      getSpotLightInfo(spotLights[i], pv, il); lv = spotLights[i].position - pv; ld = length(lv); lv /= ld;
      col += min((il.color + spotLights[i].color * (0.05 / (4.0 + ld))) * pow(max(dot(nv, normalize(lv + vv)), 0.0), sg) * sg * 0.045 * F, vec3(5.0));
    }
    #pragma unroll_loop_end
  #endif

  // ---- Ufersaum ----
  // Die Wasserlinie schwappt mit der Dünung; ein dünner, unterbrochener Schaumrand, bei Wind kräftiger
  float lap = depth + (w1.r - 0.5) * 0.12 + 0.03;
  #if Q > 0
    float fn = texture2D(uNoise, q * 0.9 + uTime * vec2(0.013, 0.008)).a;
  #else
    float fn = w1.b;
  #endif
  float foam = max(1.0 - smoothstep(0.03, 0.16, lap), touch) * smoothstep(0.35, 0.75, fn + w3.b * 0.4 - 0.2) * (0.6 * blow - 0.02);
  // Schaumkronen erst bei kräftigem Wind
  foam += smoothstep(0.70, 0.92, max(w3.b, w3.a)) * ruf * smoothstep(0.55, 0.95, wnd) * 0.5;
  col = mix(col, vec3(0.82, 0.85, 0.86) * E * (1.0 / PI), clamp(foam, 0.0, 1.0));

  gl_FragColor = vec4(col, smoothstep(0.0, 0.10, lap));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;
