import * as THREE from 'three';
import { anisotropic } from './tier';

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
  anisotropic(t, [1, 2, 4]);
  t.needsUpdate = true;
  return t;
}
/** Gespeichert ist die Differenz über anderthalb Texel im Bereich ±GRAD / 2 */
export const GRAD = 0.5;
/** Gefälle der Rauschtextur: rg von deren b, ba von deren r. Ein Zugriff statt zweier zusätzlicher je Maßstab. */
export function gradientTexture(src: THREE.DataTexture) {
  const n = 256, m = n - 1, s = src.image.data as Uint8Array, d = new Uint8Array(n * n * 4);
  // anderthalb Texel weiter: Mittel aus den beiden Nachbarn, wie es der Filter der Grafikkarte liefert
  const at = (x: number, y: number, c: number) => s[((y & m) * n + (x & m)) * 4 + c];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) [2, 0].forEach((c, k) => {
    const v = at(x, y, c), o = (y * n + x) * 4 + k * 2;
    d[o] = Math.min(255, Math.max(0, Math.round(127.5 + ((at(x + 1, y, c) + at(x + 2, y, c)) / 2 - v) / GRAD)));
    d[o + 1] = Math.min(255, Math.max(0, Math.round(127.5 + ((at(x, y + 1, c) + at(x, y + 2, c)) / 2 - v) / GRAD)));
  });
  const t = new THREE.DataTexture(d, n, n, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

/** Rauschen mit Ableitungen: [Wert 0..1, d/dx, d/dy] */
export function noised(x: number, y: number, s = 0): [number, number, number] {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const du = 30 * fx * fx * (fx * (fx - 2) + 1), dv = 30 * fy * fy * (fy * (fy - 2) + 1);
  const a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s);
  const k1 = b - a, k2 = c - a, k4 = a - b - c + d;
  return [a + k1 * u + k2 * v + k4 * u * v, du * (k1 + k4 * v), dv * (k2 + k4 * u)];
}
/**
 * Gebirge wie von Wasser geformt: Wo das Gelände schon steil ist, tragen feine Oktaven kaum noch bei.
 * So entstehen glatte Flanken und Täler mit scharfen Graten statt gleichmäßiger Buckel. Ergebnis etwa 0..0.7.
 */
export function erosion(x: number, y: number, s = 0, oct = 6) {
  let a = 0.5, h = 0, dx = 0, dy = 0, norm = 0;
  for (let i = 0; i < oct; i++) {
    const n = noised(x, y, s + i);
    dx += n[1]; dy += n[2];
    h += (a * n[0]) / (1 + dx * dx + dy * dy); norm += a; a *= 0.5;
    const t = 1.6 * x - 1.2 * y; y = 1.2 * x + 1.6 * y; x = t;
  }
  return h / norm;
}

// Schnelle Fassungen für das Gelände: gleiche Werte wie noise2, fbm2 und erosion, aber ohne Zwischenobjekte.
// Der Levelaufbau ruft sie einige hunderttausend Mal.
/** wie noise2 ohne Kachelung */
export function noiseQ(x: number, y: number, s = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c + (d - c) * u - a - (b - a) * u) * v;
}
/** wie fbm2 */
export function fbmQ(x: number, y: number, s = 0, oct = 4) {
  let a = 0.5, r = 0;
  for (let i = 0; i < oct; i++) { r += a * noiseQ(x, y, s + i); x *= 2.03; y *= 2.03; a *= 0.5; }
  return r / (1 - Math.pow(0.5, oct));
}
/** wie erosion */
export function erosionQ(x: number, y: number, s = 0, oct = 6) {
  let a = 0.5, h = 0, dx = 0, dy = 0, norm = 0;
  for (let i = 0; i < oct; i++) {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const p = hash(xi, yi, s + i), k1 = hash(xi + 1, yi, s + i) - p, k2 = hash(xi, yi + 1, s + i) - p, k4 = hash(xi + 1, yi + 1, s + i) - p - k1 - k2;
    dx += 30 * fx * fx * (fx * (fx - 2) + 1) * (k1 + k4 * v); dy += 30 * fy * fy * (fy * (fy - 2) + 1) * (k2 + k4 * u);
    h += (a * (p + k1 * u + k2 * v + k4 * u * v)) / (1 + dx * dx + dy * dy); norm += a; a *= 0.5;
    const t = 1.6 * x - 1.2 * y; y = 1.2 * x + 1.6 * y; x = t;
  }
  return h / norm;
}
