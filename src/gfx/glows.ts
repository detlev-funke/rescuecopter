import * as THREE from 'three';
import { glowTexture } from './helicopter';

let mat: THREE.ShaderMaterial | null = null;
/** Feststehende Lichtpunkte [x, y, z, Größe, Farbe] als ein einziges Netz: Als einzelne Sprites kostet jeder einen eigenen Zeichenaufruf */
export function glowField(list: number[][]) {
  const n = list.length, pos = new Float32Array(n * 12), col = new Float32Array(n * 12), cor = new Float32Array(n * 12), ix: number[] = [], c = new THREE.Color();
  list.forEach(([x, y, z, s, hex], i) => {
    c.set(hex);
    for (let k = 0; k < 4; k++) { const o = (i * 4 + k) * 3; pos.set([x, y, z], o); col.set([c.r, c.g, c.b], o); cor.set([(k & 1) - 0.5, (k >> 1) - 0.5, s], o); }
    ix.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 1, i * 4 + 3, i * 4 + 2);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aCol', new THREE.BufferAttribute(col, 3)); g.setAttribute('aCor', new THREE.BufferAttribute(cor, 3)); g.setIndex(ix);
  g.computeBoundingSphere();
  mat ??= new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { map: { value: glowTexture() } },
    vertexShader: 'attribute vec3 aCol, aCor; varying vec3 c; varying vec2 q; void main(){ c = aCol; q = aCor.xy + 0.5; vec4 m = modelViewMatrix * vec4(position, 1.0); m.xy += aCor.xy * aCor.z; gl_Position = projectionMatrix * m; }',
    fragmentShader: 'uniform sampler2D map; varying vec3 c; varying vec2 q; void main(){ vec4 t = texture2D(map, q); gl_FragColor = vec4(c * t.rgb, t.a);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}',
  });
  return new THREE.Mesh(g, mat);
}
