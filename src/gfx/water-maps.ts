import * as THREE from 'three';
import type { Terrain } from './terrain';

/** Ab dieser Tiefe (m) ist der Grund nicht mehr zu sehen; die Uferkarte löst bis hierhin auf */
export const DEPTH = 8;
/** Größter Höhenwinkel (als Tangens), den die Horizontkarte speichert */
export const TMAX = 0.9;
const sm = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Schnelle Fourier-Transformation an Ort und Stelle, n = 2^k */
function fft(re: Float32Array, im: Float32Array, n: number, cs: Float32Array, sn: Float32Array) {
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1, st = n / len;
    for (let i = 0; i < n; i += len) for (let k = 0; k < half; k++) {
      const c = cs[k * st], s = sn[k * st], a = i + k, b = a + half;
      const xr = re[b] * c - im[b] * s, xi = re[b] * s + im[b] * c;
      re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
    }
  }
}

const waves: (THREE.DataTexture | null)[] = [null, null];
/**
 * Kachelbare Wellenneigungen aus einem Windsee-Spektrum: rg lange Wellen (2 bis 14 je Kachel),
 * ba kurze (8 bis 56 je Kachel). Je Kanal (Wert - 0.5) * 8 = Neigung in Einheiten der mittleren Neigung.
 * Rauschen allein ergibt gehämmertes Blech; erst die Summe gerichteter Wellenzüge hat Kämme quer zum Wind.
 * Einmal für alle Missionen.
 */
export function waveTexture(fine = true): THREE.DataTexture {
  const have = waves[+fine];
  if (have) return have;
  // Die sparsame Fassung teilt sich die Daten und verzichtet nur auf die gerichtete Filterung
  if (!fine) { const c = (waves[0] = new THREE.DataTexture(waveTexture().image.data, 128, 128, THREE.RGBAFormat)); return mip(c, 1); }
  const n = 128, d = new Uint8Array(n * n * 4), cs = new Float32Array(n / 2), sn = new Float32Array(n / 2);
  for (let i = 0; i < n / 2; i++) { cs[i] = Math.cos((2 * Math.PI * i) / n); sn[i] = Math.sin((2 * Math.PI * i) / n); }
  let seed = 20240817;
  const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const tr = new Float32Array(n), ti = new Float32Array(n);
  [[2, 14], [8, 56]].forEach(([k0, k1], band) => {
    const km = Math.min(n / 2 - 1, Math.ceil(k1 * 1.2));
    const f = [0, 1].map(() => ({ re: new Float32Array(n * n), im: new Float32Array(n * n) }));
    for (let ky = -km; ky <= km; ky++) for (let kx = -km; kx <= km; kx++) {
      const k = Math.sqrt(kx * kx + ky * ky);
      if (k < k0 * 0.7 || k > km) continue;
      // Höhe fällt mit k^-2: so trägt jede Oktave gleich viel Neigung bei. Wellen laufen bevorzugt mit dem Wind (x).
      const amp = (sm(k0 * 0.7, k0, k) * (1 - sm(k1 * 0.85, k1 * 1.2, k)) * (0.3 + 0.7 * (kx / k) ** 2)) / (k * k);
      const r = Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * amp, ph = rnd() * 2 * Math.PI, a = r * Math.cos(ph), b = r * Math.sin(ph);
      const o = ((ky + n) % n) * n + ((kx + n) % n);
      // Neigung = i·k·Höhe
      f[0].re[o] = -kx * b; f[0].im[o] = kx * a; f[1].re[o] = -ky * b; f[1].im[o] = ky * a;
    }
    let sum = 0;
    for (const { re, im } of f) {
      for (let y = 0; y < n; y++) {
        if (y > km && y < n - km) continue;
        fft(re.subarray(y * n, y * n + n), im.subarray(y * n, y * n + n), n, cs, sn);
      }
      for (let x = 0; x < n; x++) {
        for (let y = 0; y < n; y++) { tr[y] = re[y * n + x]; ti[y] = im[y * n + x]; }
        fft(tr, ti, n, cs, sn);
        for (let y = 0; y < n; y++) { re[y * n + x] = tr[y]; sum += tr[y] * tr[y]; }
      }
    }
    const k = 255 / (8 * Math.sqrt(sum / (n * n)));
    for (let c = 0; c < 2; c++) for (let i = 0; i < n * n; i++) d[i * 4 + band * 2 + c] = Math.min(255, Math.max(0, 127.5 + f[c].re[i] * k + 0.5));
  });
  // Wasser sieht man fast immer streifend: Ohne gerichtete Filterung verschwänden auch die Kämme, die auf den Betrachter zulaufen
  return mip((waves[1] = new THREE.DataTexture(d, n, n, THREE.RGBAFormat)), 4);
}
function mip(t: THREE.DataTexture, aniso: number) {
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true;
  t.anisotropy = aniso; t.needsUpdate = true;
  return t;
}

/** Was der See vom Gelände wissen muss */
export interface LakeMaps {
  /** r Wassertiefe (Wurzel, 0 = Ufer, 1 = DEPTH und mehr), g wie frei die Stelle liegt (Buchten und Ufernähe klein) */
  shore: THREE.DataTexture;
  /** rgb Höhenwinkel der Kulisse nach hinten links, hinten, hinten rechts (Wurzel aus Tangens / TMAX), a Höhe des Kamms */
  horizon: THREE.DataTexture;
  /** Lage beider Karten: x, z, 1 / Breite, 1 / Tiefe */
  rect: THREE.Vector4; hrect: THREE.Vector4;
  /** Grobes Raster: wo überhaupt Wasser steht (für die Frage, ob es im Bild ist) */
  cells: Uint8Array; nx: number; nz: number; cx: number; cz: number;
  /** Wasser reicht von z0 bis z1; front: bis hierhin wird es zur Kamera hin als tief fortgesetzt */
  x0: number; z0: number; z1: number; front: number; any: boolean;
}

/** Ufer, Windschatten und Bergkulisse des Sees aus dem Gelände lesen (einmal je Mission). */
export function lakeMaps(terrain: Terrain, level: number, front: number): LakeMaps {
  const { x0, x1 } = terrain, w = x1 - x0;
  // Grobes Höhenraster des ganzen Geländes (über dem Wasserspiegel): für die Kulisse und um zu sehen, wo überhaupt Wasser steht
  const gx = 193, gdz = 8, gz = Math.ceil((terrain.z1 - terrain.z0) / gdz) + 1, gdx = w / (gx - 1), hc = new Float32Array(gx * gz);
  let zs = terrain.z1;
  for (let j = 0; j < gz; j++) for (let i = 0; i < gx; i++) {
    const z = Math.min(terrain.z1, terrain.z0 + j * gdz), y = (hc[j * gx + i] = terrain.at(x0 + i * gdx, z) - level);
    if (y < 0 && z < zs) zs = z;
  }
  const any = zs < terrain.z1, z0 = Math.max(terrain.z0, zs - 20), z1 = terrain.z1, dz = z1 - z0;
  // Die Uferkarte löst nur den See auf. Fein abgetastet wird bloß, wo das Ufer nahe ist: Blöcke, deren Ecken alle
  // klar an Land oder alle im Tiefen liegen, sind es ganz.
  const tw = 1024, th = 192, B = 4, bw = tw / B, bh = th / B, s = new Uint8Array(tw * th * 2), c = new Float32Array((bw + 1) * (bh + 1));
  const nx = 64, nz = 16, cells = new Uint8Array(nx * nz), m = new Float32Array(bw * bh), b = new Float32Array(bw * bh);
  const dep = (u: number, v: number) => level - terrain.at(x0 + (u / tw) * w, z0 + (v / th) * dz);
  for (let j = 0; j <= bh; j++) for (let i = 0; i <= bw; i++) c[j * (bw + 1) + i] = dep(Math.min(tw - 0.5, i * B), Math.min(th - 0.5, j * B));
  for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) {
    const k = j * (bw + 1) + i, lo = Math.min(c[k], c[k + 1], c[k + bw + 1], c[k + bw + 2]), hi = Math.max(c[k], c[k + 1], c[k + bw + 1], c[k + bw + 2]);
    if (hi > 0) cells[Math.floor((j * nz) / bh) * nx + Math.floor((i * nx) / bw)] = 1;
    m[j * bw + i] = ((c[k] > 0 ? 1 : 0) + (c[k + 1] > 0 ? 1 : 0) + (c[k + bw + 1] > 0 ? 1 : 0) + (c[k + bw + 2] > 0 ? 1 : 0)) / 4;
    if (hi < -3) continue;
    for (let v = j * B; v < j * B + B; v++) for (let u = i * B; u < i * B + B; u++)
      s[(v * tw + u) * 2] = lo > DEPTH + 3 ? 255 : Math.round(Math.sqrt(Math.min(1, Math.max(0, dep(u + 0.5, v + 0.5) / DEPTH))) * 255);
  }
  // Freie Lage: Anteil Wasser im Umkreis von rund 20 m. Am Ufer die Hälfte, in engen Buchten weniger. Im Blockraster, das genügt.
  const blur = (src: Float32Array, dst: Float32Array, n: number, st: number, len: number, r: number) => {
    for (let l = 0; l < n; l++) {
      const base = st === 1 ? l * len : l;
      let acc = 0;
      for (let i = -r; i <= r; i++) acc += src[base + Math.min(len - 1, Math.max(0, i)) * st];
      for (let i = 0; i < len; i++) {
        dst[base + i * st] = acc / (2 * r + 1);
        acc += src[base + Math.min(len - 1, i + r + 1) * st] - src[base + Math.max(0, i - r) * st];
      }
    }
  };
  blur(m, b, bh, 1, bw, Math.round((20 / w) * bw)); blur(b, m, bw, bw, bh, Math.round((20 / dz) * bh));
  for (let v = 0; v < th; v++) {
    const fv = Math.min(bh - 1, Math.max(0, (v + 0.5) / B - 0.5)), j = Math.min(bh - 2, Math.floor(fv)), q = fv - j;
    for (let u = 0; u < tw; u++) {
      const fu = Math.min(bw - 1, Math.max(0, (u + 0.5) / B - 0.5)), i = Math.min(bw - 2, Math.floor(fu)), p = fu - i, k = j * bw + i;
      s[(v * tw + u) * 2 + 1] = ((m[k] * (1 - p) + m[k + 1] * p) * (1 - q) + (m[k + bw] * (1 - p) + m[k + bw + 1] * p) * q) * 255;
    }
  }
  const shore = new THREE.DataTexture(s, tw, th, THREE.RGFormat);
  shore.minFilter = shore.magFilter = THREE.LinearFilter; shore.needsUpdate = true;

  // Kulisse: von jedem Punkt des Sees aus, wie hoch ragt das Land in drei Richtungen nach hinten auf?
  // Daraus spiegeln die sparsamen Grafikstufen Berge und Waldsaum, ohne die Szene ein zweites Mal zu zeichnen.
  // Der Wald steht nicht im Gelände: am unteren Hang ein Zuschlag in Baumhöhe.
  for (let i = 0; i < gx * gz; i++) hc[i] += 8 * sm(0.5, 4, hc[i]) * (1 - sm(60, 110, hc[i]));
  const hw = 72, hh = 28, hz = new Uint8Array(hw * hh * 4), hd = front - z0;
  for (let v = 0; v < hh; v++) for (let u = 0; u < hw; u++) {
    const px = ((u + 0.5) / hw) * w, pz = z0 + ((v + 0.5) / hh) * hd, o = (v * hw + u) * 4;
    let top = 0;
    for (let a = -1; a <= 1; a++) {
      // Schräg nach hinten ist der Weg länger als sein Anteil in z
      let best = 0, alt = 0; const slant = Math.sqrt(1 + a * a * 0.36);
      for (let d = 5, st = 5; ; d += st, st *= 1.1) {
        const fz = (pz - d - terrain.z0) / gdz, fx = (px + a * 0.6 * d) / gdx;
        if (fz < 0 || fx < 0 || fx > gx - 1) break;
        if (fz > gz - 1) continue;
        const j = Math.min(gz - 2, Math.floor(fz)), i = Math.min(gx - 2, Math.floor(fx)), q = fz - j, p = fx - i, k = j * gx + i;
        const y = (hc[k] * (1 - p) + hc[k + 1] * p) * (1 - q) + (hc[k + gx] * (1 - p) + hc[k + gx + 1] * p) * q;
        const t = y / (d * slant);
        if (t > best) { best = t; alt = y; }
      }
      hz[o + a + 1] = Math.round(Math.sqrt(Math.min(1, best / TMAX)) * 255);
      if (a === 0) top = alt;
    }
    hz[o + 3] = Math.min(255, Math.max(0, top));
  }
  const horizon = new THREE.DataTexture(hz, hw, hh, THREE.RGBAFormat);
  horizon.minFilter = horizon.magFilter = THREE.LinearFilter; horizon.needsUpdate = true;
  return {
    shore, horizon, rect: new THREE.Vector4(x0, z0, 1 / w, 1 / dz), hrect: new THREE.Vector4(x0, z0, 1 / w, 1 / hd),
    cells, nx, nz, cx: w / nx, cz: dz / nz, x0, z0, z1, front, any,
  };
}
