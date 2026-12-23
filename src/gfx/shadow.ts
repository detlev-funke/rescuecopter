import * as THREE from 'three';
import { shared } from './atmosphere';

/**
 * Tiefenmaterial, an dem der Renderer nichts mehr verstellt. Er überträgt sonst bei jedem Schattenwerfer dessen Seite, Textur und
 * Deckkraft auf das gemeinsame Tiefenmaterial, und je nach Reihenfolge entsteht mitten im Flug eine neue Shader-Variante.
 */
export function lockDepth(m: THREE.MeshDepthMaterial, side: THREE.Side) {
  const fix = (k: string, v: unknown) => Object.defineProperty(m, k, { get: () => v, set: () => {}, enumerable: true });
  fix('side', side); fix('map', null); fix('alphaMap', null); fix('alphaTest', 0); fix('displacementMap', null);
  return m;
}
const depths = new Map<string, THREE.MeshDepthMaterial>();
/** Gemeinsames Tiefenmaterial; thin: dünne Flächen werfen von beiden Seiten Schatten */
export const casterDepth = (instanced: boolean, thin: boolean) => {
  const k = `${instanced}${thin}`; let m = depths.get(k);
  if (!m) depths.set(k, (m = lockDepth(new THREE.MeshDepthMaterial({ colorWrite: false }), thin ? THREE.DoubleSide : THREE.BackSide)));
  return m;
};
/** Allen Schattenwerfern ohne eigenes Tiefenmaterial eines der vier gemeinsamen geben */
export function assignDepth(root: THREE.Object3D) {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && m.castShadow && !m.customDepthMaterial) m.customDepthMaterial = casterDepth((m as THREE.InstancedMesh).isInstancedMesh === true, (m.material as THREE.Material).side === THREE.DoubleSide);
  });
}

/**
 * Schatten der Sonne. Die Karte ist eine Tiefentextur, in der die Grafikkarte selbst vergleicht und glättet; sie bleibt auf jeder
 * Stufe angeschlossen, damit alle Stufen dieselben Shader benutzen. Gezeichnet wird sie nur, wenn draw() es verlangt.
 */
export class SunShadow {
  private n = 0;
  constructor(private r: THREE.WebGLRenderer, private sun: THREE.DirectionalLight) {
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap; r.shadowMap.autoUpdate = false; sun.castShadow = true;
  }
  size(q: number) {
    const s = this.sun.shadow, n = q > 1 ? 2048 : 1024;
    // Gröbere Karte: größerer Abstand, sonst wirft jede schräge Fläche Streifen auf sich selbst
    s.normalBias = n > 1024 ? 0.12 : 0.2;
    if (n === this.n) return;
    this.n = n; s.map?.dispose(); s.mapSize.set(n, n);
    const d = new THREE.DepthTexture(n, n, THREE.UnsignedIntType); d.compareFunction = THREE.LessEqualCompare; d.minFilter = d.magFilter = THREE.LinearFilter;
    s.map = new THREE.WebGLRenderTarget(n, n, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthTexture: d });
    s.camera.updateProjectionMatrix(); this.r.initRenderTarget(s.map); shared.uSunMap.value = d; this.draw();
  }
  draw() { this.r.shadowMap.needsUpdate = true; }
}
