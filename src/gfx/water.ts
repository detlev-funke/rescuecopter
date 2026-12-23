import * as THREE from 'three';
import { surface } from './materials';
import type { Terrain } from './terrain';

/** Gemeinsame Spiegelung der Wasserfläche: Bild der gespiegelten Kamera und deren Abbildung */
const mirror = { uRefl: { value: null as THREE.Texture | null }, uReflM: { value: new THREE.Matrix4() }, uReflOn: { value: 0 } };

/**
 * See: Wellengang folgt dem Wind, das Ufer ist flach und klar, die Tiefe dunkel.
 * shore: Wassertiefe als Textur (0 = Ufer, 1 = 6 m und mehr), rect: deren Lage in der Welt (x, z, Breite, Tiefe)
 */
function waterMaterial(shore: THREE.Texture, rect: THREE.Vector4) {
  return surface({
    vdecl: 'uniform mat4 uReflM; varying vec4 vRefl;',
    vert: 'vRefl = uReflM * vec4(vW, 1.0);',
    decl: 'uniform sampler2D uShore, uRefl; uniform vec4 uRect; uniform float uReflOn; varying vec4 vRefl;',
    color: `
      vec2 q = vW.xz; float wv = 0.3 + uWind.w * 1.1;
      vec2 a = texture2D(uNoise, q * vec2(0.022, 0.034) + uWind.xy * vec2(26.0, 9.0)).rg;
      vec2 b = texture2D(uNoise, q * vec2(0.07, 0.10) - uTime * vec2(0.013, 0.008)).gr;
      vec2 c = texture2D(uNoise, q * 0.33 + uTime * vec2(0.021, -0.016)).rg;
      vec2 d = (a + b - vec2(0.98)) * wv + (c - 0.5) * 0.3 * wv;
      if (uWx.z > 0.02) { vec2 g = q * 0.9, id = floor(g), e = fract(g) - 0.5; float r = h1(id), ph = fract(uTime * (1.2 + r) + r * 7.0), k = length(e) - ph * 0.45;
        d += normalize(e + 1e-4) * sin(k * 50.0) * smoothstep(0.08, 0.0, abs(k)) * (1.0 - ph) * uWx.z * 0.8; }
      bump_ += vec3(d.x, 0.0, d.y) * 0.5;
      float depth = texture2D(uShore, (q - uRect.xy) / uRect.zw).r;
      float foam = smoothstep(0.075, 0.0, depth - a.x * b.y * 0.16) * smoothstep(0.25, 0.6, b.x + c.y * 0.5) + smoothstep(0.82, 0.98, a.x + b.y * 0.5) * uWind.w * 0.5;
      diffuseColor.rgb = mix(vec3(0.085, 0.17, 0.14), vec3(0.010, 0.060, 0.075), smoothstep(0.0, 0.5, depth));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.75, 0.8, 0.8), foam);
      diffuseColor.a = 0.3 + 0.66 * smoothstep(0.0, 0.3, depth) + foam * 0.3; rough_ = 0.06 + foam * 0.6; metal_ = 0.0;
      if (uReflOn > 0.5) {
        vec3 V = normalize(cameraPosition - vW), N = normalize(vec3(d.x * 0.12, 1.0, d.y * 0.12));
        float F = (0.02 + 0.98 * pow(1.0 - max(dot(V, N), 0.0), 5.0)) * (1.0 - foam);
        emit_ += texture2D(uRefl, vRefl.xy / vRefl.w + d * 0.03).rgb * F / max(diffuseColor.a, 0.3);
        diffuseColor.rgb *= 1.0 - F; spec_ = 0.0;
      }`,
  }, { transparent: true, roughness: 0.1 }, { ...mirror, uShore: { value: shore }, uRect: { value: rect } });
}

/** See einer Mission: Wasserfläche mit Ufer aus der Geländetiefe und Spiegelung der Szene. */
export class Lake {
  readonly mesh: THREE.Mesh;
  private refl: THREE.WebGLRenderTarget | null = null; private rcam = new THREE.PerspectiveCamera();
  private clip = [new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)]; private noClip: THREE.Plane[] = [];
  private shore: THREE.DataTexture;

  constructor(terrain: Terrain, readonly level: number) {
    // Wassertiefe als Textur: daraus entstehen flaches, klares Ufer, Schaumsaum und dunkle Tiefe
    const tw = 512, th = 256, { x0, x1, z0, z1 } = terrain, d = new Uint8Array(tw * th);
    for (let v = 0; v < th; v++) for (let u = 0; u < tw; u++) d[v * tw + u] = Math.min(255, Math.max(0, ((level - terrain.at(x0 + ((u + 0.5) / tw) * (x1 - x0), z0 + ((v + 0.5) / th) * (z1 - z0))) / 6) * 255));
    const t = (this.shore = new THREE.DataTexture(d, tw, th, THREE.RedFormat));
    t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0).rotateX(-Math.PI / 2), waterMaterial(t, new THREE.Vector4(x0, z0, x1 - x0, z1 - z0)));
    this.mesh.receiveShadow = true;
    this.mesh.position.set((x0 + x1) / 2, level, (z0 + z1) / 2);
  }
  /**
   * Vor dem eigentlichen Bild: die Szene einmal von unterhalb der Wasserfläche gesehen, in halber Auflösung.
   * hide: was sich nicht spiegeln soll (Partikel, Regen). Nur bei hoher Grafikstufe.
   */
  render(r: THREE.WebGLRenderer, scene: THREE.Scene, c: THREE.PerspectiveCamera, hide: THREE.Object3D[], quality: number) {
    const on = quality > 1;
    mirror.uReflOn.value = on ? 1 : 0;
    if (!on) return;
    const v = this.rcam, w = this.level, size = r.getDrawingBufferSize(new THREE.Vector2()).multiplyScalar(0.5).round();
    if (!this.refl) {
      const half = r.extensions.has('EXT_color_buffer_float') || r.extensions.has('EXT_color_buffer_half_float');
      this.refl = new THREE.WebGLRenderTarget(2, 2, { type: half ? THREE.HalfFloatType : THREE.UnsignedByteType, depthBuffer: true });
    }
    if (this.refl.width !== Math.max(2, size.x) || this.refl.height !== Math.max(2, size.y)) this.refl.setSize(Math.max(2, size.x), Math.max(2, size.y));
    mirror.uRefl.value = this.refl.texture;
    v.fov = c.fov; v.aspect = c.aspect; v.near = c.near; v.far = c.far; v.updateProjectionMatrix();
    v.position.set(c.position.x, 2 * w - c.position.y, c.position.z); v.rotation.set(-c.rotation.x, 0, 0); v.updateMatrixWorld();
    mirror.uReflM.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(v.projectionMatrix).multiply(v.matrixWorldInverse);
    const all = [this.mesh, ...hide], was = all.map((o) => o.visible), auto = r.shadowMap.autoUpdate;
    all.forEach((o) => { o.visible = false; });
    this.clip[0].constant = -w + 0.15; r.clippingPlanes = this.clip; r.shadowMap.autoUpdate = false;
    r.setRenderTarget(this.refl); r.render(scene, v); r.setRenderTarget(null);
    r.clippingPlanes = this.noClip; r.shadowMap.autoUpdate = auto;
    all.forEach((o, i) => { o.visible = was[i]; });
  }
  dispose() { this.refl?.dispose(); this.shore.dispose(); this.mesh.geometry.dispose(); mirror.uReflOn.value = 0; }
}
