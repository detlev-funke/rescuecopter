import * as THREE from 'three';
import type { Solid } from '../sim';
import { fbm2 } from './noise';

/** Quader mit Felsoberfläche; bleibt knapp innerhalb der Kollisionsform */
export function rough(s: Solid, z0: number, z1: number, taper = 0) {
  const w = s.x1 - s.x0, h = s.y1 - s.y0, d = z1 - z0;
  const g = new THREE.BoxGeometry(w, h, d, Math.max(3, Math.round(w / 0.8)), Math.min(60, Math.max(4, Math.round(h / 0.9))), Math.max(3, Math.round(d / 1.2)));
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const wy = y + s.y0, k = (y + h / 2) / h;
    const r = fbm2((x + z) * 0.35 + s.seed * 90, wy * 0.32, 5, 3) - 0.5;
    const e = 1 - 0.1 * Math.abs((2 * x) / w) ** 3 - taper * k;
    x = x * Math.min(1.02, e + r * 0.12); z = z * (e + r * 0.3 - 0.12 * Math.abs((2 * x) / w) ** 2);
    if (Math.abs(y) > h / 2 - 0.05) y += Math.sign(y) * (r * 0.5 - 0.12) - Math.sign(y) * 0.5 * (Math.abs((2 * x) / w) ** 4) * 0.6;
    p.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  return g.translate((s.x0 + s.x1) / 2, (s.y0 + s.y1) / 2, (z0 + z1) / 2);
}
