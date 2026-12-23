import * as THREE from 'three';
import { shared } from './atmosphere';
import { noiseTexture } from './noise';

/**
 * Relieffelder für Fels und Eis: die "Urform" in voller Auflösung, aus der sowohl die Geometrie jeder
 * Detailstufe abgetastet als auch das Licht im Shader berechnet wird (Neigung und Hohlkehlen als Textur).
 * So zeigt auch ein grobes Netz jede Fuge, und beim Wechsel der Detailstufe ändert sich nur der Umriss.
 * Ein Feld ist in beide Richtungen kachelbar; u läuft um den Fels herum, v ist die Welthöhe: Die Bänke
 * liegen deshalb bei allen Felsen einer Mission auf gleicher Höhe, wie in einem echten Gebirgsstock.
 */
export type FieldKind = 'lime' | 'ice' | 'blast';
/** Texel je Kante, Meter je Kante (gut 6 cm je Texel) */
export const FN = 512, FL = 32;
/** Größte Neigung, die die Textur noch ausdrücken kann (wurzelkodiert, damit flache Stellen fein aufgelöst sind) */
export const SLOPE = 12;
export interface Field { h: Float32Array; tex: THREE.DataTexture }

const cache: Partial<Record<FieldKind, Field>> = {};
const uni: Record<FieldKind, { value: THREE.Texture | null }> = { lime: { value: null }, ice: { value: null }, blast: { value: null } };
/** Uniform für das Material; die Textur entsteht erst, wenn der erste Fels dieser Art gebaut wird */
export const fieldUniform = (k: FieldKind) => uni[k];

function rng(s: number) {
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

let nd: Uint8Array | null = null;
/** Die gemeinsame Rauschtextur dient auch hier als Quelle: schon berechnet und kachelbar */
function noise() { return (nd ??= (shared.uNoise.value ?? noiseTexture()).image.data as Uint8Array); }
/** Kanal c mit ku × kv Wiederholungen über das Feld, 0..1 */
function nz(d: Uint8Array, c: number, u: number, v: number, ku: number, kv = ku) {
  const x = u * ((256 * ku) / FL), y = v * ((256 * kv) / FL), xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const a = ((yi & 255) << 8) | (xi & 255), b = ((yi & 255) << 8) | ((xi + 1) & 255), e = (((yi + 1) & 255) << 8) | (xi & 255), f = (((yi + 1) & 255) << 8) | ((xi + 1) & 255);
  const p = d[a * 4 + c], q = d[e * 4 + c];
  return (p + (d[b * 4 + c] - p) * fx + (q + (d[f * 4 + c] - q) * fx - p - (d[b * 4 + c] - p) * fx) * fy) / 255;
}
/** Dasselbe ohne Mischen, für Texel (i, j) des Feldes: Bei k = 2 trifft jedes genau ein Texel der Rauschtextur */
const nq = (d: Uint8Array, c: number, i: number, j: number, k: number) => d[((((j * k) >> 1) & 255) << 10) + ((((i * k) >> 1) & 255) << 2) + c] / 255;
const wrap = (x: number) => x - Math.floor(x / FL) * FL;

/**
 * Gebankter, geklüfteter Kalk: mächtige Bänke wechseln mit dünnbankigen Zonen, die zurückwittern. Wenige Hauptklüfte
 * laufen durch viele Bänke und zerlegen die Wand in Pfeiler und Kamine; jeder Block dazwischen steht unterschiedlich
 * weit vor oder ist ausgebrochen. Regelmäßig versetzte Fugen sähen wie Mauerwerk aus.
 */
function lime(h: Float32Array) {
  const d = noise(), r = rng(7), T = FL / FN;
  // Hauptklüfte und wie weit der Pfeiler zwischen zwei Klüften zurücksteht
  const mj: number[] = [], col: number[] = [];
  for (let u = 0; u < FL; ) { const w = 2.2 + r() * r() * 7; mj.push(w); u += w; col.push(r() < 0.35 ? 0 : r() * 0.6); }
  const ks = FL / mj.reduce((a, b) => a + b, 0);
  for (let i = 0, u = r() * 3; i < mj.length; i++) { const w = mj[i] * ks; mj[i] = u; u += w; }
  interface Row { y0: number; y1: number; j: number[]; rec: number[]; gx: number[]; gy: number[]; bev: number[]; bd: number[] }
  const rows: Row[] = [];
  const bed = (y: number, t: number, thin: boolean, base: number) => {
    const row: Row = { y0: y, y1: y + t, j: [], rec: [], gx: [], gy: [], bev: [], bd: [] };
    for (let i = 0; i < mj.length; i++) {
      // Nicht jede Kluft trennt jede Bank; dünne Lagen brechen dafür öfter
      if (i && r() > (thin ? 0.55 : 0.8)) continue;
      const split = thin && r() < 0.5 ? 2 : 1, w = (i + 1 < mj.length ? mj[i + 1] : mj[0] + FL) - mj[i];
      for (let k = 0; k < split; k++) {
        row.j.push(mj[i] + (k * w) / split + (i || k ? (r() - 0.5) * 0.5 : 0));
        row.rec.push(Math.min(1, Math.max(0, base + col[i] * (thin ? 0.6 : 1) + (r() - 0.5) * 0.3 + (r() < 0.13 ? 0.45 : 0))));
        row.gx.push((r() - 0.5) * 0.12); row.gy.push((r() - 0.5) * (thin ? 0.3 : 0.1));
        row.bev.push(0.08 + r() * r() * 0.5); row.bd.push(0.03 + r() * 0.1);
      }
    }
    row.j.push(row.j[0] + FL);
    rows.push(row);
  };
  for (let y = 0; y < FL - 1e-3; ) {
    if (r() < 0.45) {
      const base = r() < 0.6 ? 0.2 + r() * 0.5 : 0;
      for (let n = 2 + Math.floor(r() * 5); n > 0 && y < FL - 0.7; n--) { const t = 0.13 + r() * 0.3; bed(y, t, true, base + r() * 0.15); y += t; }
    } else {
      let t = 1.3 + r() * r() * 4.6;
      if (FL - y - t < 0.9) t = FL - y;
      bed(y, t, false, 0); y += t;
    }
    if (FL - y < 0.7 && y < FL) { rows[rows.length - 1].y1 = FL; y = FL; }
  }
  const RT = 2048, rowAt = new Uint8Array(RT);
  for (let i = 0, k = 0; i < RT; i++) { const y = ((i + 0.5) / RT) * FL; while (rows[k].y1 <= y && k < rows.length - 1) k++; rowAt[i] = k; }
  // Bänke wellen sich leicht, Klüfte laufen nicht schnurgerade nach oben
  const und = new Float32Array(FN), shear = new Float32Array(FN);
  for (let i = 0; i < FN; i++) { und[i] = (nz(d, 1, (i + 0.5) * T, 5.3, 1) - 0.46) * 1.3; shear[i] = (nz(d, 0, 11.7, (i + 0.5) * T, 1) - 0.46) * 3.2; }
  for (let j = 0; j < FN; j++) {
    const v = (j + 0.5) * T;
    for (let i = 0; i < FN; i++) {
      const u = (i + 0.5) * T, wv = wrap(v + und[i]), row = rows[rowAt[Math.min(RT - 1, (wv * (RT / FL)) | 0)]];
      const j0 = row.j[0], wu = j0 + wrap(u + shear[j] + (nq(d, 0, i, j, 2) - 0.46) * 0.7 - j0);
      let b = 0;
      while (b < row.rec.length - 1 && row.j[b + 1] <= wu) b++;
      const ja = row.j[b], jb = row.j[b + 1], dd = Math.min(wu - ja, jb - wu, wv - row.y0, row.y1 - wv);
      const k = 1 - Math.min(1, dd / row.bev[b]);
      h[j * FN + i] = -0.04 - row.rec[b] * 0.92 + row.gx[b] * (wu - (ja + jb) / 2) + row.gy[b] * (wv - (row.y0 + row.y1) / 2) - row.bd[b] * k * k - 0.1 * Math.max(0, 1 - dd / 0.07);
    }
  }
  // Muschelige Ausbrüche auf den Blockflächen
  facets(h, 31, 17, 12, 0.09, 0.14, 0.03, 0.07);
  // Feine Schichtfugen auch in mächtigen Bänken
  const lam = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) lam[i] = 0.2 * Math.max(0, nz(d, 3, 7.7, (i / 1024) * FL, 1, 6) - 0.6);
  for (let j = 0; j < FN; j++) for (let i = 0; i < FN; i++) {
    let val = h[j * FN + i];
    // Karren: Regenwasser löst an alten, vorstehenden Flächen senkrechte Rinnen
    if (val > -0.4) val -= Math.max(0, 0.62 - nz(d, 2, (i + 0.5) * T, (j + 0.5) * T, 7, 1)) * 0.2;
    val += (nq(d, 2, i, j, 2) - 0.6) * 0.16 + (nq(d, 0, i, j, 4) - 0.46) * 0.11 + (nq(d, 3, i + 91, j + 37, 2) - 0.46) * 0.06 - lam[(wrap((j + 0.5) * T + und[i]) * 32) | 0];
    h[j * FN + i] = Math.min(0, Math.max(-1, val));
  }
}

/**
 * Bruchflächen: Zellen mit je einer eigenen, schräg stehenden Ebene, in zwei Größen überlagert.
 * Für Eis hohe Platten mit tiefen Spalten, für gesprengten Fels kantige Brocken.
 */
function facets(h: Float32Array, seed: number, nu: number, nv: number, tilt: number, rec: number, crack: number, cw: number) {
  const r = rng(seed), n = nu * nv, px = new Float32Array(n), py = new Float32Array(n), gx = new Float32Array(n), gy = new Float32Array(n), rc = new Float32Array(n);
  // In halber Auflösung gerechnet und beim Auftragen gemischt: Die Suche nach der nächsten Zelle ist der teuerste Schritt
  const HN = FN / 2, cu = FL / nu, cv = FL / nv, T = FL / HN, m = Math.min(cu, cv), t = new Float32Array(HN * HN), iu = 1 / (cu * cu), iv = 1 / (cv * cv);
  for (let i = 0; i < n; i++) {
    px[i] = ((i % nu) + 0.15 + r() * 0.7) * cu; py[i] = (Math.floor(i / nu) + 0.15 + r() * 0.7) * cv;
    gx[i] = (r() - 0.5) * 2 * tilt; gy[i] = (r() - 0.5) * 1.4 * tilt; rc[i] = r() * r() * rec;
  }
  const ks = new Int32Array(3);
  for (let j = 0; j < HN; j++) {
    const v = (j + 0.5) * T, cj = Math.floor(v / cv);
    for (let i = 0; i < HN; i++) {
      const u = (i + 0.5) * T, ci = Math.floor(u / cu);
      ks[0] = (ci - 1 + nu) % nu; ks[1] = ci; ks[2] = (ci + 1) % nu;
      let d1 = 1e9, d2 = 1e9, val = 0;
      for (let b = -1; b <= 1; b++) {
        const row = ((cj + b + nv) % nv) * nu;
        for (let a = 0; a < 3; a++) {
          const k = row + ks[a];
          let du = u - px[k], dv = v - py[k];
          if (du > FL / 2) du -= FL; else if (du < -FL / 2) du += FL;
          if (dv > FL / 2) dv -= FL; else if (dv < -FL / 2) dv += FL;
          const q = du * du * iu + dv * dv * iv;
          if (q < d1) { d2 = d1; d1 = q; val = -rc[k] + gx[k] * du + gy[k] * dv; } else if (q < d2) d2 = q;
        }
      }
      if (crack > 0) { const e = Math.max(0, 1 - ((Math.sqrt(d2) - Math.sqrt(d1)) * m) / cw); val -= crack * e * e; }
      t[j * HN + i] = val;
    }
  }
  const M = HN - 1;
  for (let j = 0; j < FN; j++) {
    const y = j / 2 - 0.25, yi = Math.floor(y), fy = y - yi, a = (yi & M) * HN, b = ((yi + 1) & M) * HN;
    for (let i = 0; i < FN; i++) {
      const x = i / 2 - 0.25, xi = Math.floor(x), fx = x - xi, i0 = xi & M, i1 = (xi + 1) & M, p = t[a + i0] + (t[a + i1] - t[a + i0]) * fx;
      h[j * FN + i] += p + (t[b + i0] + (t[b + i1] - t[b + i0]) * fx - p) * fy;
    }
  }
}
function ice(h: Float32Array) {
  const d = noise(), T = FL / FN, M = FN - 1;
  facets(h, 11, 6, 4, 0.2, 0.55, 0.1, 0.5);
  facets(h, 12, 19, 13, 0.26, 0.14, 0, 0.1);
  // Jahreslagen: waagrechte, leicht zurückgeschmolzene Bänder
  const lay = new Float32Array(FN);
  for (let j = 0; j < FN; j++) lay[j] = 0.12 * Math.max(0, nz(d, 0, 3.1, (j + 0.5) * T, 1, 4) - 0.5) + 0.05 * Math.max(0, nz(d, 3, 9.1, (j + 0.5) * T, 1, 3) - 0.5);
  // Gestapelte Blöcke: Ein Serac bricht an Querspalten, jeder Block steht anders weit vor; ohne sie bliebe der Umriss eine glatte Säule
  const blk = new Float32Array(FN), r = rng(31);
  for (let j = 0; j < FN;) {
    const len = Math.round((1.5 + r() * 3.5) / T), rec = r() * r() * 0.45;
    for (let k = 0; k < len && j < FN; k++, j++) blk[j] = rec + (k < 3 ? 0.5 - k * 0.12 : 0) + Math.max(0, 0.25 - (len - k) * 0.04);
  }
  for (let j = 0; j < FN; j++) for (let i = 0; i < FN; i++) {
    // Schmelzmulden und senkrechte Rillen vom ablaufenden Wasser
    // Spalten: unregelmäßige Risse quer durch die Platten (ein Netz entlang der Plattenränder sähe gemauert aus)
    const u = (i + 0.5) * T, v = (j + 0.5) * T, ck = Math.max(0, nz(d, 2, u + 3, v, 1) - 0.9) * 10 + Math.max(0, nz(d, 2, v, u + 7, 2) - 0.93) * 6;
    // Blockgrenzen laufen um den Turm nicht waagrecht, sondern wandern um gut einen halben Meter
    const jb = (j + Math.round((nz(d, 1, u, 5.3, 2, 1) - 0.5) * 20)) & M;
    const val = h[j * FN + i] - 0.1 - lay[j] - blk[jb] - 0.4 * Math.min(1, ck) + (nq(d, 0, i, j, 4) - 0.46) * 0.14 + (nq(d, 3, i, j, 2) - 0.46) * 0.05 - Math.max(0, 0.6 - nz(d, 2, (i + 0.5) * T, (j + 0.5) * T, 9, 1)) * 0.2;
    h[j * FN + i] = Math.min(0, Math.max(-1, val));
  }
}
function blast(h: Float32Array) {
  const d = noise();
  facets(h, 21, 7, 9, 0.28, 0.75, 0.05, 0.15);
  facets(h, 22, 17, 13, 0.4, 0.2, 0, 0.08);
  facets(h, 23, 37, 41, 0.5, 0.06, 0, 0.08);
  for (let j = 0; j < FN; j++) for (let i = 0; i < FN; i++) {
    const val = h[j * FN + i] - 0.12 + (nq(d, 2, i, j, 2) - 0.6) * 0.22 + (nq(d, 0, i, j, 4) - 0.46) * 0.12 + (nq(d, 3, i + 91, j + 37, 2) - 0.46) * 0.07;
    h[j * FN + i] = Math.min(0, Math.max(-1, val));
  }
}

/** Mittel über ein Fenster von 2r+1 Texeln, in beide Richtungen, mit Umlauf */
function blur(src: Float32Array, r: number) {
  const tmp = new Float32Array(FN * FN), out = new Float32Array(FN * FN), M = FN - 1, w = 1 / (2 * r + 1);
  for (let j = 0; j < FN; j++) {
    let s = 0; const o = j * FN;
    for (let i = -r; i <= r; i++) s += src[o + (i & M)];
    for (let i = 0; i < FN; i++) { tmp[o + i] = s * w; s += src[o + ((i + r + 1) & M)] - src[o + ((i - r) & M)]; }
  }
  for (let i = 0; i < FN; i++) {
    let s = 0;
    for (let j = -r; j <= r; j++) s += tmp[(j & M) * FN + i];
    for (let j = 0; j < FN; j++) { out[j * FN + i] = s * w; s += tmp[((j + r + 1) & M) * FN + i] - tmp[((j - r) & M) * FN + i]; }
  }
  return out;
}

/** Feld einer Gesteinsart; beim ersten Aufruf berechnet (einige zehn Millisekunden), danach aus dem Speicher */
export function rockField(kind: FieldKind): Field {
  const hit = cache[kind];
  if (hit) return hit;
  const h = new Float32Array(FN * FN), M = FN - 1;
  ({ lime, ice, blast })[kind](h);
  // Hohlkehlen: wie tief ein Punkt unter seiner Umgebung liegt, eng (Fugen) und weit (Nischen)
  const b1 = blur(h, 4), b2 = blur(h, 18), px = new Uint8Array(FN * FN * 4), k = FN / FL / 2;
  const enc = (s: number) => 127.5 + 127.5 * Math.sign(s) * Math.sqrt(Math.min(1, Math.abs(s) / SLOPE));
  for (let j = 0; j < FN; j++) for (let i = 0; i < FN; i++) {
    const o = j * FN + i, v = h[o];
    px[o * 4] = enc((h[j * FN + ((i + 1) & M)] - h[j * FN + ((i - 1) & M)]) * k);
    px[o * 4 + 1] = enc((h[((j + 1) & M) * FN + i] - h[((j - 1) & M) * FN + i]) * k);
    px[o * 4 + 2] = Math.min(255, Math.max(0, 127.5 + ((v - b1[o]) * 3.2 + (v - b2[o]) * 1.1) * 255));
    px[o * 4 + 3] = (v + 1) * 255;
  }
  const tex = new THREE.DataTexture(px, FN, FN, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true; tex.anisotropy = 8; tex.needsUpdate = true;
  uni[kind].value = tex;
  return (cache[kind] = { h, tex });
}

/** Höhe des Reliefs an der Stelle (u, v) in Metern, -1..0 */
export function fieldAt(h: Float32Array, u: number, v: number) {
  const x = u * (FN / FL) - 0.5, y = v * (FN / FL) - 0.5, xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, M = FN - 1;
  const a = (yi & M) * FN, b = ((yi + 1) & M) * FN, i0 = xi & M, i1 = (xi + 1) & M;
  const p = h[a + i0] + (h[a + i1] - h[a + i0]) * fx, q = h[b + i0] + (h[b + i1] - h[b + i0]) * fx;
  return p + (q - p) * fy;
}
