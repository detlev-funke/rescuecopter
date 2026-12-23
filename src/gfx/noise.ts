import * as THREE from 'three';

function hash(x: number, y: number, s: number) {
  let h = (x * 374761393 + y * 668265263 + s * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const fade = (t: number) => t * t * (3 - 2 * t);

/** 2D-Rauschen 0..1, optional kachelbar mit Periode p. */
export function noise2(x: number, y: number, s = 0, p = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), u = fade(x - xi), v = fade(y - yi);
  const w = p ? (n: number) => ((n % p) + p) % p : (n: number) => n;
  const a = hash(w(xi), w(yi), s), b = hash(w(xi + 1), w(yi), s);
  const c = hash(w(xi), w(yi + 1), s), d = hash(w(xi + 1), w(yi + 1), s);
  return a + (b - a) * u + (c + (d - c) * u - a - (b - a) * u) * v;
}
export function fbm2(x: number, y: number, s = 0, oct = 4) {
  let a = 0.5, r = 0;
  for (let i = 0; i < oct; i++) { r += a * noise2(x, y, s + i); x *= 2.03; y *= 2.03; a *= 0.5; }
  return r / (1 - Math.pow(0.5, oct));
}

/** Kachelbare Rauschtextur; alle Materialien holen sich ihre Struktur hieraus. */
export function noiseTexture() {
  const n = 256, d = new Uint8Array(n * n * 4);
  const f = (x: number, y: number, s: number, p0: number, oct: number) => {
    let a = 0.5, r = 0, p = p0;
    for (let i = 0; i < oct; i++) { r += a * noise2((x / n) * p, (y / n) * p, s + i, p); p *= 2; a *= 0.55; }
    return r;
  };
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const o = (y * n + x) * 4;
    d[o] = Math.min(255, f(x, y, 1, 4, 6) * 235);
    d[o + 1] = Math.min(255, f(x, y, 21, 8, 5) * 235);
    d[o + 2] = Math.min(255, (1 - Math.abs(f(x, y, 41, 4, 5) * 2 - 1.05)) * 255);
    d[o + 3] = Math.min(255, f(x, y, 61, 32, 3) * 250);
  }
  const t = new THREE.DataTexture(d, n, n, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}
