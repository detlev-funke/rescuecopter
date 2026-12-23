import * as THREE from 'three';
import { H, Mission, type Pad, type Sim } from '../sim';
import { CELLS, treeAtlas, treeCards } from './flora';
import { surface } from './materials';
import { fbm2, noise2 } from './noise';
import { MOODS } from './sky';
import type { Terrain } from './terrain';

/** Bäume als bemalte Karten: wiegen sich im Wind, Baumart je Baum aus aVar (Spalte der Textur, die auf eine Spalte skaliert ist) */
export function foliageMaterial(map: THREE.Texture, cells: number) {
  return surface({
    vdecl: 'attribute float aVar;',
    pos: `
      #ifdef USE_INSTANCING
        vec3 ip_ = instanceMatrix[3].xyz; float ph_ = ip_.x * 0.11 + ip_.z * 0.17, hh_ = position.y * position.y;
        transformed.x += (uWind.z * 0.004 + sin(uTime * 1.6 + ph_) * (0.006 + uWind.w * 0.022) + sin(uTime * 4.3 + ph_ * 3.0 + position.y * 5.0) * uWind.w * 0.007) * hh_;
      #endif`,
    vert: `vMapUv.x += floor(aVar + 0.5) / ${cells.toFixed(1)};`,
    color: `diffuseColor.rgb *= 1.0 - 0.25 * uWx.x; rough_ = mix(0.9, 0.55, uWx.x);`,
  }, { roughness: 0.9, map, alphaTest: 0.4 });
}

/** Bewuchs und loses Gestein einer Mission. Alles steht abseits der Spielebene und hat keine Kollision. */
export class Vegetation {
  readonly group = new THREE.Group();
  atlas: THREE.Texture | null = null;

  constructor(private terrain: Terrain, private sim: Sim, readonly mission: number, private pads: Pad[], private mRock: THREE.Material) {
    if (mission === Mission.School) this.forest();
    this.boulders(mission);
  }
  /** Einmal pro Bild, für Detailstufen und Nachladen rund um die Kamera */
  update(_cam: THREE.PerspectiveCamera, _t: number, _quality: number) {}
  dispose() { this.group.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); }); this.atlas?.dispose(); }

  /** Wald: dichte Fichten bis zur Baumgrenze, am Ufer Laubbäume. Nah mit Schatten, fern ohne. */
  private forest() {
    const atlas = (this.atlas = treeAtlas()), mat = foliageMaterial(atlas, CELLS), cards = treeCards();
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: atlas, alphaTest: 0.4 });
    atlas.repeat.set(1 / CELLS, 1);
    const w = this.sim.cur[H.water], x1 = this.sim.cur[H.x1], o = new THREE.Object3D(), c = new THREE.Color();
    const sd = new THREE.Vector3(...MOODS[Mission.School].sunDir).normalize();
    for (const near of [true, false]) {
      const n = near ? 1500 : 9500, g = cards.clone(), im = new THREE.InstancedMesh(g, mat, n), vr = new Float32Array(n);
      let k = 0;
      for (let i = 0; i < n * 10 && k < n; i++) {
        const x = -250 + Math.random() * (x1 + 500), front = near && Math.random() < 0.14;
        const z = front ? 13 + Math.random() * 16 : near ? -12 - Math.pow(Math.random(), 1.25) * 78 : -90 - Math.pow(Math.random(), 1.2) * 470;
        if (this.pads.some((p) => x > p.x0 - 14 && x < p.x1 + 14) && z > -44) continue;
        const y = this.terrain.at(x, z), sl = Math.abs(this.terrain.at(x + 2, z) - this.terrain.at(x - 2, z)) / 4 + Math.abs(this.terrain.at(x, z + 2.5) - this.terrain.at(x, z - 2.5)) / 5;
        const line = 1 - THREE.MathUtils.smoothstep(y + (noise2(x * 0.01, z * 0.01, 4) - 0.5) * 40, 82, 128), wood = noise2(x * 0.012, z * 0.012, 5) * 0.65 + noise2(x * 0.05, z * 0.05, 6) * 0.35;
        if (y < w + 1.4 || sl > 0.8 || Math.random() > line * line || wood < 0.36) continue;
        const leaf = y < w + 20 && noise2(x * 0.02, z * 0.02, 8) > 0.5 && Math.random() < 0.7;
        const h = (leaf ? 8 + Math.random() * 6 : 9 + Math.random() * 11) * (front ? 0.5 : 1) * (0.45 + 0.55 * line) * (0.7 + 0.5 * Math.min(1, (wood - 0.36) * 5));
        o.position.set(x, y - 0.4, z); o.rotation.y = (Math.random() - 0.5) * 0.5; o.scale.set(h * (leaf ? 0.8 : 0.42 + Math.random() * 0.1), h, h * 0.45); o.updateMatrix();
        im.setMatrixAt(k, o.matrix);
        // Bäume im Bergschatten dunkler: die Karten selbst empfangen keine Schatten
        let occ = 0;
        if (!near) for (const t of [12, 30, 66, 135, 260]) occ = Math.max(occ, (this.terrain.at(x + sd.x * t, z + sd.z * t) - (y + h * 0.6 + sd.y * t)) / (t * 0.1 + 1.5));
        const lum = (0.78 + Math.random() * 0.4) * (1 - 0.6 * Math.min(1, Math.max(0, occ)));
        im.setColorAt(k, leaf ? c.setRGB(lum * 1.05, lum * 1.05, lum * 0.8) : c.setRGB(lum * (0.9 + Math.random() * 0.2), lum, lum * (0.85 + Math.random() * 0.2)));
        vr[k++] = leaf ? 3 : Math.floor(Math.random() * 3);
      }
      g.setAttribute('aVar', new THREE.InstancedBufferAttribute(vr, 1));
      im.count = k; im.castShadow = near; im.receiveShadow = false; im.frustumCulled = false; im.customDepthMaterial = depth;
      this.group.add(im);
    }
  }
  /** Lose Felsbrocken abseits der Spielebene, damit Hänge und Ufer nicht glatt wirken */
  private boulders(m: number) {
    const g = new THREE.SphereGeometry(1, 8, 6), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const j = 0.72 + fbm2(p.getX(i) * 1.9 + 3, p.getY(i) * 1.9 + p.getZ(i) * 1.3, 17, 3) * 0.6; p.setXYZ(i, p.getX(i) * j, p.getY(i) * j * 0.72, p.getZ(i) * j); }
    g.computeVertexNormals();
    const n = 420, im = new THREE.InstancedMesh(g, this.mRock, n), o = new THREE.Object3D(), w = this.sim.cur[H.water], x1 = this.sim.cur[H.x1];
    let k = 0;
    for (let i = 0; i < n * 6 && k < n; i++) {
      const x = -230 + Math.random() * (x1 + 460), z = Math.random() < 0.2 ? 9 + Math.random() * 22 : -9 - Math.pow(Math.random(), 1.6) * 170;
      if (this.pads.some((q) => x > q.x0 - 12 && x < q.x1 + 12) && z > -30) continue;
      const y = this.terrain.at(x, z);
      if (y < w + 0.2 || noise2(x * 0.05, z * 0.05, 23) < 0.5) continue;
      const sc = 0.35 + Math.pow(Math.random(), 2.2) * (m === Mission.Everest ? 3.4 : 2.4);
      o.position.set(x, y - sc * 0.25, z); o.rotation.set(Math.random() * 0.6, Math.random() * 6, Math.random() * 0.6); o.scale.set(sc * (0.8 + Math.random() * 0.6), sc, sc * (0.8 + Math.random() * 0.6)); o.updateMatrix();
      im.setMatrixAt(k++, o.matrix);
    }
    im.count = k; im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false;
    this.group.add(im);
  }

}
