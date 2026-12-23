import * as THREE from 'three';
import { anisotropic } from './tier';

/** Kleiner Zufallsgenerator, damit jede Pflanze bei jedem Start gleich aussieht */
export function rng(seed: number) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
type G = CanvasRenderingContext2D; type R = () => number;
export interface Rect { x: number; y: number; w: number; h: number }

/**
 * Alle Pflanzen liegen in einer Textur. Links oben die Bausteine (Äste, Laubballen, Rinde), unten die
 * fertigen Bäume, rechts oben Sträucher und Bodenbewuchs. Die Bäume werden aus den Bausteinen zusammengesetzt:
 * Aus derselben Liste entsteht das Bild für die Ferne und das Geflecht aus Einzelflächen für die Nähe.
 */
export const ATLAS = 2048;
const Q = 256;
/** ax, ay: wo der Baustein am Baum hängt (Anteil von links oben) */
export interface Sprite extends Rect { ax: number; ay: number }
export const S = { spruceA: 0, spruceB: 1, spruceF: 2, fir: 3, larch: 4, larchF: 5, pineA: 6, pineB: 7, leafA: 8, leafB: 9, leafS: 10, strand: 11, twigs: 12, leafW: 13, scrub: 14, bark: 15, barkBirch: 16, barkPine: 17, barkDead: 18 };
const AX: [number, number][] = [[0.97, 0.25], [0.97, 0.25], [0.5, 0.1], [0.97, 0.52], [0.97, 0.22], [0.5, 0.08], [0.5, 0.86], [0.5, 0.86], [0.5, 0.5], [0.5, 0.5], [0.5, 0.5], [0.5, 0.06], [0.5, 0.95], [0.5, 0.5], [0.5, 0.92]];
export const SPR: Sprite[] = [
  ...AX.map(([ax, ay], i) => ({ x: (i % 4) * Q, y: Math.floor(i / 4) * Q, w: Q, h: Q, ax, ay })),
  ...[0, 1, 2, 3].map((k) => ({ x: 3 * Q + k * 64 + 6, y: 3 * Q + 2, w: 52, h: 252, ax: 0.5, ay: 1 })),
];

const hsl = (h: number, s: number, l: number) => `hsl(${h | 0},${s | 0}%,${l.toFixed(1)}%)`;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const pick = <T>(r: R, a: T[]) => a[Math.floor(r() * a.length)];
/** Viele Striche in einem Zug: ein Farbwechsel je Bündel hält das Malen schnell */
function stroke(g: G, style: string, w: number, f: () => void) { g.strokeStyle = style; g.lineWidth = w; g.beginPath(); f(); g.stroke(); }
const seg = (g: G, x0: number, y0: number, x1: number, y1: number) => { g.moveTo(x0, y0); g.lineTo(x1, y1); };
interface Tone { hue: number[]; sat: number[]; lum: number[] }
const tone = (r: R, o: Tone, t = r()) => hsl(mix(o.hue[0], o.hue[1], r()), mix(o.sat[0], o.sat[1], r()), mix(o.lum[0], o.lum[1], t));

/** Nadeln oder schmale Blätter entlang von Zweigen (je [x0, y0, x1, y1]) */
function needles(g: G, r: R, tw: number[][], o: { per: number; len: number; w: number; from?: number; to?: number; fan?: number; up?: number } & Tone, B = 6) {
  g.lineCap = 'butt';
  for (let b = 0; b < B; b++) stroke(g, tone(r, o), o.w, () => {
    for (let i = b; i < tw.length; i += B) {
      const [x0, y0, x1, y1] = tw[i], dx = x1 - x0, dy = y1 - y0, a = Math.atan2(dy, dx), n = Math.ceil(Math.hypot(dx, dy) * o.per);
      for (let k = 0; k < n; k++) {
        const u = mix(o.from ?? 0, o.to ?? 1, r()), q = a + (r() < 0.5 ? -1 : 1) * (0.35 + r() * (o.fan ?? 0.8)), l = o.len * (0.55 + 0.7 * r()), px = x0 + dx * u, py = y0 + dy * u;
        seg(g, px, py, px + Math.cos(q) * l, py + Math.sin(q) * l - (o.up ?? 0) * l);
      }
    }
  });
  g.lineCap = 'round';
}
function mass(g: G, r: R, tw: number[][], o: { w: number } & Tone, B = 5) {
  for (let b = 0; b < B; b++) stroke(g, tone(r, o), o.w * (0.8 + 0.4 * r()), () => { for (let i = b; i < tw.length; i += B) seg(g, tw[i][0], tw[i][1], tw[i][2], tw[i][3]); });
}

/** Fichtenast von der Seite (Stamm rechts): hängt durch, die Spitze hebt sich, Zweige fallen wie ein Vorhang. front: Ast zeigt zur Kamera */
function spruceBough(g: G, r: R, front: boolean, bushy: number) {
  const tw: number[][] = [], top: number[][] = [];
  if (front) for (let i = 0; i < 60; i++) {
    const a = 1.57 + (r() - 0.5) * 2.0, l = (60 + 150 * r()) * (1 - 0.3 * Math.abs(a - 1.57)), x = 128 + (r() - 0.5) * 56, y = 20 + r() * 34;
    tw.push([x, y, x + Math.cos(a) * l * 0.8, y + Math.sin(a) * l]);
  } else {
    const ay = (u: number) => 58 + 72 * Math.sin(1.9 * u) - 8 * u ** 4;
    for (let i = 0; i < 64; i++) {
      const u = Math.pow(r(), 0.8), x = 246 - 232 * u, y = ay(u);
      if (r() < 0.7) { const l = (18 + 100 * Math.sin(Math.PI * Math.min(1, u * 1.08 + 0.07)) ** 0.8) * (0.35 + 0.65 * r()) * bushy, a = 1.62 + 0.4 * r(); tw.push([x, y, x + Math.cos(a) * l, y + Math.sin(a) * l]); }
      else { const l = 12 + 24 * r(), a = Math.PI + (r() - 0.62) * 1.0; top.push([x, y, x + Math.cos(a) * l, y + Math.sin(a) * l]); }
    }
    for (let u = 0; u < 1; u += 0.05) top.push([246 - 232 * u, ay(u), 246 - 232 * (u + 0.05), ay(u + 0.05)]);
  }
  const all = [...tw, ...top];
  mass(g, r, all, { w: 9, hue: [118, 140], sat: [18, 26], lum: [3.5, 6] });
  if (!front) stroke(g, hsl(24, 20, 13), 3, () => { g.moveTo(250, 58); g.quadraticCurveTo(200, 92, 140, 118); });
  needles(g, r, all, { per: 0.4, len: 9, w: 2.6, hue: [112, 136], sat: [16, 26], lum: [6.5, 11] });
  needles(g, r, all, { per: 0.32, len: 8, w: 1.9, hue: [102, 128], sat: [18, 28], lum: [11, 17], to: 0.85 });
  needles(g, r, tw, { per: 0.16, len: 7, w: 1.7, hue: [90, 112], sat: [20, 30], lum: [17, 26], to: front ? 1 : 0.45, from: front ? 0.5 : 0, up: 0.3 });
  needles(g, r, top, { per: 0.45, len: 8, w: 1.7, hue: [86, 106], sat: [22, 32], lum: [20, 31], up: 0.5 });
}
/** Tannenast: flacher, dichter Fächer; oben silbrig grün, die Unterseite liegt im Schatten */
function firBough(g: G, r: R) {
  const tw: number[][] = [], top: number[][] = [], ay = (u: number) => 134 + 14 * u - 40 * u * u;
  for (let i = 0; i < 130; i++) {
    const u = Math.pow(r(), 0.8), low = r() < 0.45, x = 244 - 226 * u, y = ay(u) + (low ? 3 + r() * 15 * (1 - 0.5 * u) : -r() * 7), l = (14 + 24 * r()) * (1 - 0.4 * u), a = Math.PI + (r() - 0.5) * 0.5 + (low ? -0.12 : 0.1);
    (low ? tw : top).push([x, y, x + Math.cos(a) * l, y + Math.sin(a) * l]);
  }
  mass(g, r, [...tw, ...top], { w: 6, hue: [128, 150], sat: [18, 26], lum: [3.5, 6] });
  needles(g, r, tw, { per: 0.6, len: 8, w: 2.5, fan: 0.7, hue: [124, 148], sat: [16, 24], lum: [5.5, 9.5] });
  needles(g, r, top, { per: 0.6, len: 8, w: 2.3, fan: 0.7, hue: [118, 142], sat: [18, 28], lum: [9, 16] });
  needles(g, r, top, { per: 0.3, len: 7, w: 1.7, fan: 0.6, up: 0.5, hue: [104, 134], sat: [16, 26], lum: [18, 28] });
}
/** Lärchenast: dünne hängende Ruten mit hellen Nadelbüscheln, viel Luft dazwischen */
function larchBough(g: G, r: R, front: boolean) {
  const tw: number[][] = [], ay = (u: number) => 54 + 70 * Math.sin(2.0 * u) - 10 * u ** 4;
  for (let i = 0; i < (front ? 26 : 34); i++) {
    if (front) { const a = 1.57 + (r() - 0.5) * 1.5, l = 90 + 130 * r(), x = 128 + (r() - 0.5) * 50, y = 18 + r() * 20; tw.push([x, y, x + Math.cos(a) * l * 0.7, y + Math.sin(a) * l]); continue; }
    const u = Math.pow(r(), 0.8), x = 246 - 232 * u, y = ay(u), hang = r() < 0.75, l = hang ? (22 + 110 * Math.sin(Math.PI * Math.min(1, u + 0.08))) * (0.4 + 0.6 * r()) : 16 + 26 * r(), a = hang ? 1.6 + 0.3 * r() : Math.PI + (r() - 0.6) * 0.9;
    tw.push([x, y, x + Math.cos(a) * l, y + Math.sin(a) * l]);
  }
  if (!front) for (let u = 0; u < 1; u += 0.05) tw.push([246 - 232 * u, ay(u), 246 - 232 * (u + 0.05), ay(u + 0.05)]);
  mass(g, r, tw, { w: 1.8, hue: [28, 36], sat: [14, 20], lum: [16, 24] });
  const tufts = (o: { step: number; len: number; w: number } & Tone, B: number) => {
    for (let b = 0; b < B; b++) stroke(g, tone(r, o), o.w, () => {
      for (let i = b; i < tw.length; i += B) {
        const [x0, y0, x1, y1] = tw[i], L = Math.hypot(x1 - x0, y1 - y0);
        for (let d = r() * o.step; d < L; d += o.step * (0.6 + 0.8 * r())) {
          const px = mix(x0, x1, d / L) + (r() - 0.5) * 5, py = mix(y0, y1, d / L) + (r() - 0.5) * 5;
          for (let k = 0; k < 6; k++) { const q = r() * 6.283, l = o.len * (0.6 + 0.6 * r()); seg(g, px, py, px + Math.cos(q) * l, py + Math.sin(q) * l * 0.9 - l * 0.25); }
        }
      }
    });
  };
  tufts({ step: 8, len: 8, w: 2.8, hue: [92, 108], sat: [20, 30], lum: [8, 13] }, 6);
  tufts({ step: 9, len: 7, w: 2.1, hue: [86, 100], sat: [22, 32], lum: [14, 21] }, 7);
  tufts({ step: 14, len: 6, w: 1.7, hue: [80, 94], sat: [26, 34], lum: [22, 30] }, 6);
}
/** Kiefernzweig: Nadelbüschel wie Flaschenbürsten an aufgebogenen Triebenden */
function pinePuff(g: G, r: R, n: number) {
  const tips: number[][] = [];
  for (let i = 0; i < n; i++) { const u = (i + 0.5) / n, x = 128 + (u - 0.5) * 150 + (r() - 0.5) * 24, y = 96 + 80 * Math.abs(u - 0.5) ** 1.5 * 2.2 + (r() - 0.5) * 44; tips.push([x, y, Math.atan2(y - 236, x - 128)]); }
  tips.sort((p, q) => q[1] - p[1]);
  stroke(g, hsl(22, 16, 11), 3.2, () => { for (const [x, y] of tips) { g.moveTo(128, 240); g.quadraticCurveTo(mix(128, x, 0.55), mix(240, y, 0.4), x, y + 8); } });
  const burst = (x: number, y: number, a: number, k: number, len: number, w: number, spread: number, o: Tone) => stroke(g, tone(r, o), w, () => {
    for (let i = 0; i < k; i++) { const q = mix(a, -1.57, 0.6) + (r() - 0.5) * spread, l = len * (0.6 + 0.55 * r()), px = x + (r() - 0.5) * 16, py = y + (r() - 0.5) * 16; seg(g, px, py, px + Math.cos(q) * l, py + Math.sin(q) * l); }
  });
  for (const [x, y, a] of tips) {
    for (let k = 0; k < 3; k++) burst(x, y, a, 30, 38, 3.4, 5.0, { hue: [112, 132], sat: [14, 22], lum: [4.5, 8] });
    for (let k = 0; k < 4; k++) burst(x, y, a, 26, 36, 1.9, 4.0, { hue: [100, 124], sat: [14, 24], lum: [10, 17] });
    for (let k = 0; k < 3; k++) burst(x - 5, y - 8, a - 0.35, 14, 32, 1.5, 2.4, { hue: [86, 108], sat: [16, 26], lum: [20, 31] });
  }
}
/** Laubballen: Blätter als kurze dicke Striche; jeder Teilballen ist links oben hell und rechts unten dunkel */
function leafClump(g: G, r: R, o: { lobes: number; leaf: number; len: number; n: number; droop: number; fill: number; holes: number; vert?: number } & Tone) {
  const L: number[][] = [[128, 124, 50]];
  for (let i = 1; i < o.lobes; i++) { const a = r() * 6.283, d = 34 + 44 * r(), rad = 22 + 28 * r(); L.push([128 + Math.cos(a) * d, 126 + Math.sin(a) * d * (0.85 + o.droop * 0.3) + o.droop * 12, rad]); }
  const B = 9, bins: number[][] = Array.from({ length: B }, () => []);
  for (let i = 0; i < o.n; i++) {
    const c = L[Math.floor(r() * L.length)], a = r() * 6.283, d = Math.sqrt(r()), x = c[0] + Math.cos(a) * d * c[2], y = c[1] + Math.sin(a) * d * c[2] * (1 + o.droop * 0.35);
    const s = 0.42 - 0.5 * (0.5 * Math.cos(a) + 0.86 * Math.sin(a)) * d - 0.2 * (y - 128) / 100 + (r() - 0.5) * 0.75;
    bins[Math.max(0, Math.min(B - 1, Math.floor(s * B)))].push(x, y);
  }
  // dunkler Grund, der die Mitte schließt; am Rand bleiben Lücken
  for (let b = 0; b < 4; b++) stroke(g, hsl(mix(o.hue[0], o.hue[1], r()) + 14, o.sat[0] * 0.8, o.lum[0] * (0.5 + 0.25 * r())), o.leaf * 2.2, () => {
    for (let i = 0; i < o.n * o.fill / 4; i++) { const c = L[Math.floor(r() * L.length)], a = r() * 6.283, d = Math.pow(r(), 0.7) * 0.86 * c[2], x = c[0] + Math.cos(a) * d, y = c[1] + Math.sin(a) * d + 4; seg(g, x, y, x + (r() - 0.5) * 9, y + (r() - 0.5) * 9); }
  });
  bins.forEach((p, b) => {
    const t = b / (B - 1);
    stroke(g, hsl(mix(o.hue[0] + 8, o.hue[1] - 10, t) + (r() - 0.5) * 8, mix(o.sat[0], o.sat[1], t), mix(o.lum[0], o.lum[1], t * t * 0.7 + t * 0.3)), o.leaf * (1.1 - 0.3 * t), () => {
      for (let i = 0; i < p.length; i += 2) { const q = o.vert ? 1.57 + (r() - 0.5) * o.vert : r() * 3.14, l = o.len * (0.6 + 0.7 * r()); seg(g, p[i], p[i + 1], p[i] + Math.cos(q) * l, p[i + 1] + Math.sin(q) * l); }
    });
  });
  // Himmel scheint durch: kleine Löcher zum Rand hin
  g.globalCompositeOperation = 'destination-out';
  stroke(g, '#000', o.leaf * 0.9, () => { for (let i = 0; i < o.holes; i++) { const c = L[Math.floor(r() * L.length)], a = r() * 6.283, d = (0.7 + 0.4 * r()) * c[2], x = c[0] + Math.cos(a) * d, y = c[1] + Math.sin(a) * d; seg(g, x, y, x + (r() - 0.5) * 7, y + (r() - 0.5) * 7); } });
  g.globalCompositeOperation = 'source-over';
}
/** Hängende Ruten mit schmalen Blättern (Weide, Birke) */
function strands(g: G, r: R, o: Tone) {
  const tw: number[][] = [];
  for (let i = 0; i < 13; i++) {
    let x = 44 + 168 * r(), y = 12 + 14 * r(); const l = 130 + 90 * r(), bend = (r() - 0.5) * 0.5;
    for (let k = 0; k < 4; k++) { const nx = x + Math.sin(bend * (k - 1)) * l * 0.12, ny = y + l / 4; tw.push([x, y, nx, ny]); x = nx; y = ny; }
  }
  mass(g, r, tw, { w: 1.5, hue: [40, 60], sat: [20, 30], lum: [14, 22] });
  needles(g, r, tw, { per: 0.3, len: 10, w: 3.2, fan: 0.5, hue: [o.hue[0] + 8, o.hue[1] + 8], sat: o.sat, lum: [o.lum[0] * 0.55, o.lum[0] * 0.9] });
  needles(g, r, tw, { per: 0.3, len: 10, w: 2.6, fan: 0.6, hue: o.hue, sat: o.sat, lum: [o.lum[0], mix(o.lum[0], o.lum[1], 0.5)] });
  needles(g, r, tw, { per: 0.14, len: 9, w: 2.2, fan: 0.6, hue: [o.hue[0] - 8, o.hue[1] - 8], sat: o.sat, lum: [mix(o.lum[0], o.lum[1], 0.5), o.lum[1]] });
}
/** Kahles Geäst, links oben etwas heller */
function bareTwigs(g: G, r: R, hue: number, lum: number, depth: number, fine: number) {
  const rec = (x: number, y: number, a: number, l: number, w: number, d: number) => {
    const ex = x + Math.cos(a) * l, ey = y + Math.sin(a) * l, mx = (x + ex) / 2 + (r() - 0.5) * l * 0.25, my = (y + ey) / 2 + (r() - 0.5) * l * 0.2;
    stroke(g, hsl(hue, 12, lum * (0.55 + 0.3 * r())), w, () => { g.moveTo(x, y); g.quadraticCurveTo(mx, my, ex, ey); });
    if (w > 1.6) stroke(g, hsl(hue + 8, 10, lum * 1.5), w * 0.35, () => { g.moveTo(x - w * 0.25, y - w * 0.1); g.quadraticCurveTo(mx - w * 0.25, my - w * 0.1, ex - w * 0.2, ey); });
    if (d > 0) for (let k = 0, n = 2 + (r() < fine ? 1 : 0); k < n; k++) rec(ex, ey, a + (k / (n - 1) - 0.5) * 1.5 + (r() - 0.5) * 0.5, l * (0.58 + 0.25 * r()), Math.max(2.2, w * 0.64), d - 1);
  };
  for (let k = 0; k < 2; k++) rec(128 + (k - 0.5) * 8, 246, -1.57 + (k - 0.5) * 0.9 + (r() - 0.5) * 0.3, 64, 10, depth);
}
/** Dürres Wüstengestrüpp: feines Reisig als Halbkugel, wenige graugrüne Blättchen */
function scrub(g: G, r: R) {
  const tw: number[][] = [];
  for (let i = 0; i < 46; i++) {
    let a = -1.57 + (r() - 0.5) * 2.7, x = 128 + (r() - 0.5) * 20, y = 238; const l = 60 + 120 * r();
    for (let k = 0; k < 4; k++) { a += (r() - 0.5) * 0.7; const nx = x + Math.cos(a) * l / 4, ny = Math.min(240, y + Math.sin(a) * l / 4); tw.push([x, y, nx, ny]); x = nx; y = ny; }
  }
  mass(g, r, tw, { w: 2.6, hue: [30, 42], sat: [12, 20], lum: [10, 17] });
  mass(g, r, tw, { w: 1.3, hue: [34, 46], sat: [14, 24], lum: [28, 46] }, 7);
  needles(g, r, tw, { per: 0.22, len: 7, w: 2.4, hue: [62, 84], sat: [12, 20], lum: [18, 30], from: 0.3 });
  needles(g, r, tw, { per: 0.1, len: 6, w: 2, hue: [56, 76], sat: [14, 22], lum: [32, 44], from: 0.5, up: 0.4 });
}
/** Vier Rindenstreifen: Borke, Birke, Kiefer, totes Holz. Links hell, rechts im Schatten wie ein runder Stamm */
function bark(g: G, r: R) {
  const base: [number, number, number][] = [[24, 16, 15], [42, 10, 74], [18, 36, 27], [36, 7, 50]];
  base.forEach(([h, s, l], k) => {
    const x0 = 768 + k * 64 + 4, y0 = 768;
    g.fillStyle = hsl(h, s, l); g.fillRect(x0, y0, 56, 256);
    g.save(); g.beginPath(); g.rect(x0, y0, 56, 256); g.clip(); g.lineCap = 'butt';
    for (let b = 0; b < 10; b++) stroke(g, hsl(h + (r() - 0.5) * 10, s, l * (k === 1 ? 0.22 + 0.2 * r() : k === 3 ? (b % 2 ? 0.72 + 0.14 * r() : 1.06 + 0.12 * r()) : b % 2 ? 0.5 + 0.2 * r() : 1.2 + 0.3 * r())), k === 1 ? 2 + r() * 3 : 1.5 + r() * 2.5, () => {
      for (let i = 0; i < (k === 1 ? 9 : 16); i++) { const x = x0 + r() * 56, y = y0 + r() * 256, l2 = 8 + r() * (k === 1 ? 14 : 46); if (k === 1) seg(g, x, y, x + l2, y + (r() - 0.5) * 3); else seg(g, x, y, x + (r() - 0.5) * 5, y + l2); }
    });
    if (k === 1) { g.fillStyle = hsl(30, 12, 12); for (let i = 0; i < 7; i++) { g.beginPath(); g.ellipse(x0 + r() * 56, y0 + 256 - r() * r() * 200, 5 + r() * 9, 3 + r() * 6, r(), 0, 6.3); g.fill(); } }
    const sh = g.createLinearGradient(x0, 0, x0 + 56, 0); sh.addColorStop(0, 'rgba(255,240,210,0.16)'); sh.addColorStop(0.3, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(4,6,4,0.62)');
    g.fillStyle = sh; g.fillRect(x0, y0, 56, 256); g.restore();
  });
}

/** Ein Baustein an seinem Platz im Baum. Maße in Baumhöhen, y nach oben, z zur Kamera. layer: 0 hinten, 1 Mitte, 2 vorn */
export interface Part { s: number; x: number; y: number; z: number; w: number; h: number; rot: number; flip: boolean; sway: number; layer: number; /** Breite oben im Verhältnis zu unten (Stämme) */ taper?: number }
/** Eigenschatten: hintere Lage dunkel, die Mitte zum Stamm hin (links, Mitte, rechts) und nach unten (oben, unten) dunkler; tint färbt das ganze Modell um */
export interface Shade { back: number; mid: [number, number, number]; vert: [number, number]; tint?: [number, number, number, number] }
/** Schattenfarbe im Laub und die Stufen, in denen die Bausteine dafür vorab abgedunkelt werden */
const DARK = [0.03, 0.05, 0.035], LEVELS = 5, STEP = 0.17;
export interface Model {
  name: string; cell: Rect; parts: Part[]; shade: Shade;
  /** Karte in Baumhöhen: Breite, Höhe, und wie weit der Fuß über der Unterkante liegt */
  cw: number; ch: number; foot: number;
  /** Schnee bleibt liegen 0..1, Steifheit im Wind 0..1 (1 = starr), nur als Karte (nachträglich bemalt) */
  snow: number; stiff: number; solo?: boolean;
}

/** Stamm oder Ast von (x0, y0) nach (x1, y1) aus n Rindenstücken, die sich von w0 auf w1 verjüngen */
function limb(P: Part[], s: number, x0: number, y0: number, x1: number, y1: number, w0: number, w1: number, n = 3, z = 0) {
  const a0 = Math.atan2(x1 - x0, y1 - y0), a = Math.abs(a0) < 0.03 ? 0 : a0, L = Math.hypot(x1 - x0, y1 - y0);
  for (let i = 0; i < n; i++) { const w = mix(w0, w1, i / n); P.push({ s, x: mix(x0, x1, i / n), y: mix(y0, y1, i / n), z: z - 0.004 + i * 1e-4, w, h: (L / n) * 1.03, rot: a, flip: false, sway: 0, layer: 1, taper: mix(w0, w1, (i + 1) / n) / w }); }
}
interface Con { n: number; w: number; base: number; p: number; side: number[]; front: number; bark: number; up: number; droop: number; gap: number; bh: number; tw: number; k?: number; lean?: number }
/** Nadelbaum: Astquirle rund um den Stamm, nach unten breiter. Äste zur Seite zeigen ihr Profil, die nach vorn und hinten hängen als Fächer */
function conifer(r: R, o: Con): Part[] {
  const P: Part[] = [], dy = (1 - o.base) / o.n, lean = (o.lean ?? 0.02) * (r() - 0.5);
  limb(P, o.bark, 0, 0, lean, 0.97, o.tw, o.tw * 0.06, 3);
  for (let i = 0; i < o.n; i++) {
    const t = (i + 0.7) / o.n, y = 1 - 0.012 - t * (1 - o.base - 0.012), R0 = o.w * Math.pow(t, o.p) * (0.8 + 0.4 * r()) + 0.014, k = (o.k ?? 4) + (r() < 0.5 ? 1 : 0), f0 = r() * 6.283;
    for (let j = 0; j < k; j++) {
      if (i > 1 && r() < o.gap) continue;
      const f = f0 + ((j + (r() - 0.5) * 0.5) / k) * 6.283, c = Math.cos(f), s = Math.sin(f), Rb = R0 * (0.78 + 0.44 * r());
      const layer = s < -0.4 ? 0 : s > 0.4 ? 2 : 1, tilt = o.up * (1 - t) ** 2 - o.droop * t + (r() - 0.5) * 0.25, hh = dy * o.bh * Math.min(1, 0.4 + 2 * t), x = lean * y;
      if (Math.abs(c) > 0.55) P.push({ s: pick(r, o.side), x, y, z: s * Rb, w: Rb * Math.abs(c) * 1.03, h: Math.max(hh, Rb * 0.7), rot: tilt, flip: c > 0, sway: 1, layer });
      else P.push({ s: o.front, x: x + c * Rb * 0.75, y: y + dy * 0.25, z: s * Rb, w: Rb * 1.2, h: Math.max(hh * 1.15, Rb * 0.9) * (0.85 + 0.3 * r()), rot: 0, flip: r() < 0.5, sway: 0.6, layer });
    }
  }
  return P;
}
interface Broad { th: number; tw: number; bark: number; lobes: number[][]; clump: number[]; cs: number; n: number; flat?: number; strand?: number; sl?: number; stems?: number; limbs?: boolean }
/** Krone aus Ballen: jeder Ballen ist eine Kugel aus Laubbüscheln, Äste führen vom Stamm hinein. lobes: [x, y, Radius, z] */
function crown(r: R, o: Broad): Part[] {
  const P: Part[] = [], lean = (r() - 0.5) * 0.05, R = Math.max(...o.lobes.map((l) => Math.abs(l[0]) + l[2])), lay = (z: number) => (z < -0.3 * R ? 0 : z > 0.25 * R ? 2 : 1);
  for (let k = 0; k < (o.stems ?? 1); k++) { const sx = o.stems ? (k / (o.stems - 1) - 0.5) * Math.min(R * 0.7, o.th * 0.9) : 0; limb(P, o.bark, sx * 0.25, 0, sx + lean, o.th, o.tw, o.tw * 0.7, 2, k * 0.001); }
  // Der Stamm läuft in die Krone weiter, die Äste zweigen in verschiedenen Höhen ab
  if (o.limbs !== false) limb(P, o.bark, lean, o.th, lean * 1.3 + o.lobes[0][0] * 0.5, mix(o.th, o.lobes[0][1], 0.75), o.tw * 0.7, o.tw * 0.2, 1, 0.001);
  for (const [cx, cy, rad, cz] of o.lobes) {
    if (o.limbs !== false && Math.abs(cx - lean) > 0.04) { const y0 = o.th * (0.72 + 0.4 * r()); limb(P, o.bark, lean, y0, mix(lean, cx, 0.85), Math.max(y0 + 0.03, mix(o.th, cy, 0.8)), o.tw * 0.36, o.tw * 0.1, 1, cz * 0.3); }
    const n = Math.round(o.n * (2 + 5 * (rad * rad) / (o.cs * o.cs)));
    for (let i = 0; i < n; i++) {
      const u = r() * 2 - 1, a = r() * 6.283, q = Math.sqrt(1 - u * u), d = rad * (0.35 + 0.65 * r()), z = cz + u * d, layer = lay(z);
      if (layer === 0 && r() < 0.5) continue;
      const cs = o.cs * (0.8 + 0.45 * r());
      P.push({ s: pick(r, o.clump), x: cx + q * Math.cos(a) * d, y: cy + q * Math.sin(a) * d * (o.flat ?? 1), z, w: cs * (0.85 + 0.3 * r()), h: cs * (0.85 + 0.3 * r()), rot: 0, flip: r() < 0.5, sway: 1, layer });
    }
    for (let i = 0; i < (o.strand ?? 0); i++) { const a = 3.6 + r() * 2.2, z = cz + (r() - 0.5) * rad, w = (o.sl ?? 0.2) * (0.55 + 0.3 * r()); P.push({ s: S.strand, x: cx + Math.cos(a) * rad * 0.85, y: cy + Math.sin(a) * rad * 0.55, z, w, h: (o.sl ?? 0.2) * (0.7 + 0.5 * r()), rot: 0, flip: r() < 0.5, sway: 1.6, layer: lay(z) }); }
  }
  return P;
}
/** Kronenballen um eine Mitte: einer in der Mitte, die übrigen ringsum, so dicht, dass sie zu einer Krone verwachsen */
function lobes(r: R, n: number, cy: number, rx: number, ry: number, size = 0.5): number[][] {
  const L: number[][] = [[(r() - 0.5) * rx * 0.2, cy, rx * (size + 0.1), 0]];
  for (let i = 1; i < n; i++) { const a = ((i + r() * 0.7) / (n - 1)) * 6.283, d = 0.32 + 0.3 * r(), rad = rx * (size - 0.14 + 0.2 * r()); L.push([Math.cos(a) * d * rx, cy + Math.sin(a) * d * ry, rad, (r() - 0.5) * rx * 0.9]); }
  return L;
}

/** Wie tief eine Stelle im Eigenschatten liegt, 0..1 */
function darkness(m: Model, layer: number, x: number, y: number) {
  const s = m.shade, u = Math.min(1, Math.max(0, x / m.cw + 0.5)), v = Math.min(1, Math.max(0, y / (m.ch - m.foot)));
  const ax = u < 0.5 ? mix(s.mid[0], s.mid[1], u * 2) : mix(s.mid[1], s.mid[2], u * 2 - 1), ay = mix(s.vert[1], s.vert[0], v);
  return 1 - (layer === 2 ? 1 - ay * 0.5 : (1 - ax) * (1 - ay)) * (layer === 0 ? 1 - s.back : 1);
}
/** Farbe und Anteil, mit dem der Eigenschatten (und die Umfärbung des Modells) eingemischt wird; für die Einzelflächen der Nahdarstellung */
export function shadeAt(m: Model, layer: number, x: number, y: number): [number, number, number, number] {
  const A = darkness(m, layer, x, y), d = DARK, t = m.shade.tint;
  if (!t) return [d[0], d[1], d[2], A];
  const B = 1 - (1 - A) * (1 - t[3]);
  return [(d[0] * A * (1 - t[3]) + t[0] * t[3]) / B, (d[1] * A * (1 - t[3]) + t[1] * t[3]) / B, (d[2] * A * (1 - t[3]) + t[2] * t[3]) / B, B];
}

/**
 * Setzt ein Modell aus den Bausteinen in seine Zelle, von hinten nach vorn. Der Eigenschatten kommt aus vorab
 * abgedunkelten Kopien der Bausteine (sheets): das Einfärben ganzer Zellen wäre um ein Vielfaches langsamer.
 */
function compose(g: G, sheets: HTMLCanvasElement[], m: Model) {
  const c = m.cell, U = c.h / m.ch, ox = c.x + c.w / 2, oy = c.y + c.h - m.foot * U, t = m.shade.tint;
  g.save(); g.beginPath(); g.rect(c.x + 2, c.y + 2, c.w - 4, c.h - 4); g.clip();
  for (const p of [...m.parts].sort((a, b) => a.layer - b.layer || a.z - b.z)) {
    const q = SPR[p.s], sx = p.flip ? -1 : 1, rot = p.rot * sx, co = Math.cos(rot), si = Math.sin(rot), mx = (0.5 - q.ax) * p.w * sx, my = (q.ay - 0.5) * p.h;
    const sheet = sheets[Math.min(LEVELS - 1, Math.round(darkness(m, p.layer, p.x + mx * co + my * si, p.y - mx * si + my * co) / STEP))];
    g.setTransform(co * sx, si * sx, -si, co, ox + p.x * U, oy - p.y * U);
    if (p.taper === undefined) g.drawImage(sheet, q.x / 2 + 0.5, q.y / 2 + 0.5, q.w / 2 - 1, q.h / 2 - 1, -q.ax * p.w * U, -q.ay * p.h * U, p.w * U, p.h * U);
    // Stämme laufen spitz zu: in Scheiben malen, jede etwas schmaler
    else for (let i = 0, n = p.taper < 0.96 ? 3 : 1; i < n; i++) { const w = p.w * U * mix(1, p.taper, (i + 0.5) / n), h = (p.h * U) / n; g.drawImage(sheet, q.x / 2, (q.y + (q.h * (n - 1 - i)) / n) / 2, q.w / 2, q.h / n / 2, -w / 2, -(i + 1) * h, w, h + 0.6); }
  }
  if (t) { g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-atop'; g.fillStyle = `rgba(${t.slice(0, 3).map((v) => Math.round(v * 255)).join(',')},${t[3]})`; g.fillRect(c.x, c.y, c.w, c.h); g.globalCompositeOperation = 'source-over'; }
  g.setTransform(1, 0, 0, 1, 0, 0); g.restore();
}

/** Grashorst und Kräuter: Halme als Bögen aus einem Fuß; Blüten und Samenstände obenauf. Malt in ein Feld von 128 x 128 */
function tuft(g: G, r: R, o: { n: number; h: number; spread: number; w: number; dry?: number; heads?: number; stiff?: number; bloom?: [number, number, number][]; blooms?: number; bs?: number; foot?: number } & Tone) {
  g.lineCap = 'round';
  const B = 8, tips: number[][] = [];
  for (let b = 0; b < B; b++) {
    const t = b / (B - 1), dry = r() < (o.dry ?? 0);
    stroke(g, dry ? hsl(46 + r() * 10, 26 + r() * 12, mix(20, 40, t)) : hsl(mix(o.hue[0], o.hue[1], t) + (r() - 0.5) * 8, mix(o.sat[0], o.sat[1], t), mix(o.lum[0], o.lum[1], t * t)), o.w * (0.9 - 0.35 * t), () => {
      for (let i = 0; i < (o.n * 1.5) / B; i++) {
        const bx = 64 + (r() - 0.5) * (o.foot ?? 44), a = (r() - 0.5) * o.spread + (bx - 64) * 0.012, hh = o.h * 122 * (0.45 + 0.55 * r()) * (0.75 + 0.25 * t), tx = bx + Math.sin(a) * hh, ty = 125 - Math.cos(a) * hh * 0.95;
        g.moveTo(bx, 126); g.quadraticCurveTo(bx + Math.sin(a) * hh * (o.stiff ?? 0.25), 125 - hh * 0.62, tx, ty);
        if (b > 4) tips.push([tx, ty]);
      }
    });
  }
  for (let i = 0; i < (o.heads ?? 0); i++) { const [x, y] = pick(r, tips); stroke(g, hsl(38 + r() * 12, 30, 34 + r() * 22), 3.4, () => seg(g, x, y, x + (r() - 0.5) * 3, y + 9 + r() * 5)); }
  for (let i = 0; i < (o.blooms ?? 0); i++) {
    const [x, y] = pick(r, tips), [h, s, l] = pick(r, o.bloom!), R0 = (o.bs ?? 4.6) * (0.75 + 0.5 * r());
    g.fillStyle = hsl(h + (r() - 0.5) * 10, s, l * 0.72); g.beginPath(); g.arc(x + 0.8, y + 1, R0, 0, 6.3); g.fill();
    g.fillStyle = hsl(h + (r() - 0.5) * 10, s, l + r() * 8); g.beginPath(); g.arc(x - 0.4, y - 0.5, R0 * 0.78, 0, 6.3); g.fill();
  }
}
/** Schilf und Rohrkolben: ein Horst, in der Mitte dicht und hoch, zum Rand hin niedriger und lückig */
function reeds(g: G, r: R) {
  g.lineCap = 'round';
  for (let b = 0; b < 9; b++) {
    const t = b / 8, heads: number[][] = [];
    stroke(g, hsl(mix(100, 74, t) + (r() - 0.5) * 12, mix(24, 34, t), mix(11, 36, t * t)), 2.4 - t, () => {
      for (let i = 0; i < 15; i++) {
        const c = (r() + r() + r()) / 3 - 0.5, bx = 64 + c * 104, a = c * 0.5 + (r() - 0.5) * 0.25, hh = (48 + 70 * r()) * (1 - 1.6 * c * c), tx = bx + Math.sin(a) * hh, ty = 126 - hh;
        g.moveTo(bx, 127); g.quadraticCurveTo(bx + Math.sin(a) * hh * 0.3, 127 - hh * 0.6, tx, ty);
        if (r() < 0.6) { g.moveTo(mix(bx, tx, 0.5), 127 - hh * 0.5); g.quadraticCurveTo(tx + (r() - 0.5) * 26, ty + 10, tx + (r() - 0.5) * 44, ty + 26 + r() * 20); }
        if (r() < 0.22) heads.push([tx, ty]);
      }
    });
    for (const [x, y] of heads) stroke(g, hsl(26 + r() * 10, 30, 11 + t * 13), 4, () => seg(g, x, y + 2, x + (r() - 0.5) * 2, y + 12));
  }
}
/** Farnwedel: Bogen mit Fiedern */
function fern(g: G, r: R) {
  g.lineCap = 'round';
  for (let b = 0; b < 7; b++) stroke(g, hsl(mix(104, 82, b / 6), mix(26, 38, b / 6), mix(8, 30, (b / 6) ** 1.5)), 2.6 - b * 0.15, () => {
    for (let i = 0; i < 3; i++) {
      const a = (r() - 0.5) * 2.2, L = 70 + 45 * r(), ex = 64 + Math.sin(a) * L, ey = 124 - Math.cos(a) * L * 0.8, mx = 64 + Math.sin(a) * L * 0.35, my = 124 - L * 0.75;
      g.moveTo(64, 126); g.quadraticCurveTo(mx, my, ex, ey);
      for (let u = 0.15; u < 1; u += 0.07) {
        const px = (1 - u) * (1 - u) * 64 + 2 * u * (1 - u) * mx + u * u * ex, py = (1 - u) * (1 - u) * 126 + 2 * u * (1 - u) * my + u * u * ey, l = 15 * Math.sin(Math.PI * Math.min(1, u * 1.1)) + 2;
        seg(g, px, py, px + l * 0.4, py + l); seg(g, px, py, px - l * 0.5, py - l * 0.7);
      }
    }
  });
}
/** Niedriges Kraut mit breiten Blättern */
function herb(g: G, r: R, o: Tone) {
  for (let b = 0; b < 8; b++) {
    const t = b / 7; g.fillStyle = hsl(mix(o.hue[0], o.hue[1], t), mix(o.sat[0], o.sat[1], t), mix(o.lum[0], o.lum[1], t * t));
    for (let i = 0; i < 5; i++) { const a = (r() - 0.5) * 2.6, d = 14 + r() * 34, x = 64 + Math.sin(a) * d * 1.2, y = 122 - Math.cos(a) * d * 0.8 - t * 10; g.beginPath(); g.ellipse(x, y, 9 + r() * 9, 5 + r() * 5, a * 0.6 + (r() - 0.5), 0, 6.3); g.fill(); }
  }
}

export interface Flora {
  canvas: HTMLCanvasElement; models: Model[]; cover: Record<string, Rect>;
  /** Modelle nach Namen */
  by: Record<string, Model>;
  /** Malzeit in Millisekunden */
  ms: number;
}
let cache: Flora | null = null;

/** Malt den Atlas einmal je Sitzung; jede Mission holt sich daraus ihre Textur */
export function flora(): Flora {
  if (cache) return cache;
  // Leinwand im Hauptspeicher: Tausende kleiner Striche malt der Prozessor schneller als die Grafikkarte, und überall gleich
  const t0 = performance.now(), mk = (n: number) => { const c = document.createElement('canvas'); c.width = c.height = n; return c; }, ctx = (c: HTMLCanvasElement) => c.getContext('2d', { willReadFrequently: true })!;
  const spr = mk(1024), g = ctx(spr), cell = (i: number, f: () => void) => { const q = SPR[i]; g.save(); g.beginPath(); g.rect(q.x + 1, q.y + 1, Q - 2, Q - 2); g.clip(); g.translate(q.x, q.y); g.lineCap = 'round'; f(); g.restore(); };
  const leafy = { beech: { hue: [110, 96], sat: [22, 36], lum: [6, 33] }, birch: { hue: [80, 98], sat: [26, 44], lum: [8, 40] }, willow: { hue: [80, 96], sat: [16, 28], lum: [12, 44] } };
  cell(S.spruceA, () => spruceBough(g, rng(11), false, 1));
  cell(S.spruceB, () => spruceBough(g, rng(12), false, 0.7));
  cell(S.spruceF, () => spruceBough(g, rng(13), true, 1));
  cell(S.fir, () => firBough(g, rng(14)));
  cell(S.larch, () => larchBough(g, rng(15), false));
  cell(S.larchF, () => larchBough(g, rng(16), true));
  cell(S.pineA, () => pinePuff(g, rng(17), 5));
  cell(S.pineB, () => pinePuff(g, rng(18), 4));
  cell(S.leafA, () => leafClump(g, rng(19), { lobes: 9, leaf: 5, len: 5.5, n: 1600, droop: 0, fill: 0.4, holes: 26, ...leafy.beech }));
  cell(S.leafB, () => leafClump(g, rng(20), { lobes: 8, leaf: 6, len: 7, n: 1350, droop: 0.2, fill: 0.4, holes: 22, hue: [116, 102], sat: [20, 32], lum: [5.5, 30] }));
  cell(S.leafS, () => leafClump(g, rng(21), { lobes: 9, leaf: 3.9, len: 4.5, n: 1250, droop: 1, fill: 0.16, holes: 40, ...leafy.birch }));
  cell(S.strand, () => strands(g, rng(22), leafy.willow));
  cell(S.twigs, () => bareTwigs(g, rng(23), 30, 30, 4, 0.5));
  cell(S.leafW, () => leafClump(g, rng(24), { lobes: 8, leaf: 3.6, len: 11, n: 1050, droop: 0.6, fill: 0.25, holes: 30, vert: 1.2, ...leafy.willow }));
  cell(S.scrub, () => scrub(g, rng(25)));
  bark(g, rng(26));
  // Halbe Größe genügt zum Zusammensetzen; je Schattenstufe eine abgedunkelte Kopie
  const sheets = Array.from({ length: LEVELS }, () => mk(512)), h0 = ctx(sheets[0]);
  h0.imageSmoothingQuality = 'medium'; h0.drawImage(spr, 0, 0, 512, 512);
  for (let k = 1; k < LEVELS; k++) { const h = ctx(sheets[k]); h.drawImage(sheets[0], 0, 0); h.globalCompositeOperation = 'source-atop'; h.fillStyle = `rgba(${DARK.map((v) => Math.round(v * 255)).join(',')},${k * STEP})`; h.fillRect(0, 0, 512, 512); }

  const canvas = mk(ATLAS), a = ctx(canvas);
  a.drawImage(spr, 0, 0);
  const models: Model[] = [], by: Record<string, Model> = {};
  const add = (name: string, x: number, y: number, w: number, h: number, ch: number, parts: Part[], shade: Partial<Shade>, snow: number, stiff: number, after?: (r: R, U: number, ox: number, oy: number) => void) => {
    const m: Model = { name, cell: { x, y, w, h }, parts, cw: (w / h) * ch, ch, foot: ch * (5 / h), snow, stiff, shade: { back: 0.5, mid: [0, 0.3, 0.12], vert: [0, 0.28], ...shade }, solo: !!after };
    compose(a, sheets, m);
    if (after) { a.save(); a.beginPath(); a.rect(x + 2, y + 2, w - 4, h - 4); a.clip(); after(rng(x * 7 + y), h / ch, x + w / 2, y + h - 5); a.restore(); }
    models.push(m); by[name] = m;
  };
  // Nadelbäume: je 256 x 512
  const sp = [S.spruceA, S.spruceB], Y1 = 1024, Y2 = 1536, soft = { back: 0.55, mid: [0.05, 0.34, 0.16] as [number, number, number] };
  add('fichte', 0, Y1, 256, 512, 1.03, conifer(rng(31), { n: 11, w: 0.2, base: 0.1, p: 0.8, side: sp, front: S.spruceF, bark: S.bark, up: 0.7, droop: 0.2, gap: 0.08, bh: 2.3, tw: 0.035 }), soft, 1, 0.7);
  add('fichteSchlank', 256, Y1, 256, 512, 1.03, conifer(rng(32), { n: 12, w: 0.125, base: 0.06, p: 0.7, side: sp, front: S.spruceF, bark: S.bark, up: 0.5, droop: 0.4, gap: 0.1, bh: 2.5, tw: 0.028 }), soft, 1, 0.7);
  add('fichteAlt', 512, Y1, 256, 512, 1.03, conifer(rng(33), { n: 10, w: 0.215, base: 0.27, p: 0.62, side: sp, front: S.spruceF, bark: S.bark, up: 0.5, droop: 0.32, gap: 0.24, bh: 2.5, tw: 0.042, lean: 0.05 }), soft, 1, 0.75);
  add('tanne', 768, Y1, 256, 512, 1.03, conifer(rng(34), { n: 12, w: 0.19, base: 0.13, p: 0.55, side: [S.fir], front: S.spruceF, bark: S.barkDead, up: 0.25, droop: 0.06, gap: 0.05, bh: 1.5, tw: 0.04 }), { ...soft }, 1, 0.8);
  add('laerche', 1024, Y1, 256, 512, 1.03, conifer(rng(35), { n: 11, w: 0.2, base: 0.14, p: 0.72, side: [S.larch], front: S.larchF, bark: S.bark, up: 0.45, droop: 0.12, gap: 0.2, bh: 2.5, tw: 0.03, k: 3, lean: 0.06 }), { back: 0.38, mid: [0, 0.2, 0.08] }, 0.5, 0.5);
  const pines = [S.pineA, S.pineB];
  add('zirbe', 1280, Y1, 256, 512, 1.03, crown(rng(36), { th: 0.2, tw: 0.055, bark: S.bark, lobes: [[0, 0.3, 0.16, 0], [-0.05, 0.42, 0.16, 0.05], [0.05, 0.53, 0.155, -0.04], [-0.03, 0.65, 0.14, 0.03], [0.03, 0.77, 0.115, 0], [0, 0.88, 0.075, 0]], clump: pines, cs: 0.155, n: 1.25 }), { ...soft, tint: [0.05, 0.1, 0.09, 0.22] }, 0.9, 0.75);
  add('kiefer', 1536, Y1, 256, 512, 1.03, crown(rng(37), { th: 0.62, tw: 0.04, bark: S.barkPine, lobes: [[-0.02, 0.82, 0.12, 0], [-0.12, 0.76, 0.09, 0.05], [0.11, 0.78, 0.1, -0.05], [0.03, 0.9, 0.09, 0.04], [-0.09, 0.64, 0.06, -0.02]], clump: pines, cs: 0.16, n: 0.85, flat: 0.7 }), { back: 0.5, mid: [0, 0.2, 0.14], vert: [0, 0.1] }, 0.8, 0.7);
  // Stehendes Totholz: Aststummel und Reisig am kahlen Stamm
  const wood = (seed: number, top: number, tw: number, stubs: number[][], sz: number) => {
    const P: Part[] = [], r = rng(seed);
    limb(P, S.barkDead, 0, 0, 0.012, top, tw, tw * 0.3, 4);
    for (const [y, a, l] of stubs) { const ex = Math.sin(a) * l, ey = y + Math.cos(a) * l, z = (r() - 0.5) * 0.1; limb(P, S.barkDead, 0.01 * y, y, ex, ey, tw * 0.5, tw * 0.16, 1, z); P.push({ s: S.twigs, x: ex * 0.9, y: ey - 0.01, z, w: sz * l, h: sz * l, rot: a + (r() - 0.5) * 0.4, flip: r() < 0.5, sway: 0.3, layer: 1 }); }
    return P;
  };
  const bare = { back: 0, mid: [0, 0, 0.1] as [number, number, number], vert: [0, 0] as [number, number] };
  add('duerr', 1792, Y1, 256, 512, 1.03, wood(38, 0.9, 0.04, [[0.3, -1.7, 0.16], [0.36, 1.5, 0.2], [0.47, -1.3, 0.17], [0.55, 1.2, 0.15], [0.63, -1.1, 0.13], [0.71, 1.0, 0.11], [0.78, -0.8, 0.09], [0.84, 0.6, 0.07]], 0.9), bare, 0.3, 0.95);
  // Laubbäume
  const broad = { back: 0.5, mid: [0, 0.08, 0.3] as [number, number, number], vert: [0, 0.34] as [number, number] };
  add('buche', 0, Y2, 384, 512, 1.03, crown(rng(41), { th: 0.28, tw: 0.045, bark: S.barkDead, lobes: lobes(rng(42), 9, 0.61, 0.3, 0.3), clump: [S.leafA, S.leafB], cs: 0.2, n: 1 }), broad, 0.5, 0.35);
  add('ahorn', 384, Y2, 384, 512, 1.03, crown(rng(43), { th: 0.25, tw: 0.05, bark: S.bark, lobes: lobes(rng(44), 8, 0.58, 0.31, 0.29, 0.52), clump: [S.leafB, S.leafA], cs: 0.21, n: 1 }), { ...broad, tint: [0.1, 0.16, 0.03, 0.14] }, 0.5, 0.35);
  add('weide', 768, Y2, 384, 512, 1.03, crown(rng(45), { th: 0.24, tw: 0.055, bark: S.bark, lobes: lobes(rng(46), 7, 0.62, 0.26, 0.24), clump: [S.leafW], cs: 0.2, n: 0.75, strand: 3, sl: 0.3 }), { ...broad, back: 0.45, vert: [0, 0.2] }, 0.4, 0.2);
  add('birke', 1152, Y2, 256, 512, 1.03, crown(rng(47), { th: 0.4, tw: 0.026, bark: S.barkBirch, lobes: lobes(rng(48), 7, 0.68, 0.15, 0.3, 0.46), clump: [S.leafS], cs: 0.16, n: 0.8, strand: 1, sl: 0.2 }), { back: 0.4, mid: [0, 0.06, 0.2], vert: [0, 0.2] }, 0.4, 0.2);
  add('erle', 1408, Y2, 256, 512, 1.03, crown(rng(49), { th: 0.28, tw: 0.032, bark: S.bark, lobes: [[0, 0.44, 0.17, 0], [-0.02, 0.6, 0.16, 0.04], [0.02, 0.73, 0.13, -0.04], [0, 0.85, 0.095, 0.02], [0, 0.93, 0.055, 0]], clump: [S.leafB, S.leafS], cs: 0.16, n: 0.9 }), { ...broad, tint: [0.03, 0.09, 0.04, 0.2] }, 0.4, 0.3);
  add('eberesche', 1664, Y2, 256, 512, 1.03, crown(rng(51), { th: 0.36, tw: 0.028, bark: S.barkDead, lobes: lobes(rng(52), 6, 0.7, 0.18, 0.22, 0.48), clump: [S.leafS, S.leafA], cs: 0.16, n: 0.85 }), { ...broad, back: 0.45 }, 0.4, 0.25, (r, U, ox, oy) => {
    // Beerendolden der Eberesche, nur wo Laub ist
    a.globalCompositeOperation = 'source-atop';
    for (let i = 0; i < 30; i++) { const x = ox + (r() - 0.5) * 0.36 * U, y = oy - (0.52 + r() * 0.36) * U; a.fillStyle = hsl(8 + r() * 10, 70, 30 + r() * 12); for (let k = 0; k < 6; k++) { a.beginPath(); a.arc(x + (r() - 0.5) * 9, y + (r() - 0.5) * 6, 2, 0, 6.3); a.fill(); } }
    a.globalCompositeOperation = 'source-over';
  });
  // Sträucher: ab x 1024
  const X = 1024, low = { back: 0.5, mid: [0, 0.12, 0.26] as [number, number, number], vert: [0, 0.4] as [number, number] };
  // Latsche: Stämmchen kriechen aus der Mitte nach außen und richten sich auf, daran die Büschel
  const latsche = (r: R, n: number, wide: number): Part[] => {
    const P: Part[] = [];
    for (let i = 0; i < n; i++) {
      const a = ((i + 0.5) / n - 0.5) * 2.6 + (r() - 0.5) * 0.3, L = 0.42 + 0.3 * r(), z = (r() - 0.5) * 0.8, ex = Math.sin(a) * L * wide, ey = Math.cos(a) * L * 0.62 + 0.16, layer = z < -0.2 ? 0 : z > 0.2 ? 2 : 1;
      limb(P, S.bark, Math.sin(a) * 0.1, 0, ex * 0.7, ey * 0.6, 0.045, 0.02, 1, z * 0.5);
      for (let k = 0; k < 4; k++) { const u = 0.3 + 0.7 * (k / 3) + (r() - 0.5) * 0.15, cs = 0.4 + 0.16 * r(); P.push({ s: pick(r, pines), x: ex * u + (r() - 0.5) * 0.14, y: ey * u - 0.03 + r() * 0.08, z: z + (r() - 0.5) * 0.2, w: cs, h: cs * 0.9, rot: a * 0.5 + (r() - 0.5) * 0.5, flip: r() < 0.5, sway: 0.7, layer }); }
    }
    return P;
  };
  const pineShade = { back: 0.45, mid: [0, 0.08, 0.2] as [number, number, number], vert: [0, 0.22] as [number, number], tint: [0.07, 0.12, 0.06, 0.15] as [number, number, number, number] };
  add('latsche', X, 0, 512, 256, 1.06, latsche(rng(61), 9, 1.2), pineShade, 1, 0.8);
  add('latscheKlein', X + 512, 0, 256, 256, 1.06, latsche(rng(62), 6, 0.55), pineShade, 1, 0.8);
  const shrub = (seed: number, clump: number[], cs: number, n: number, wide = 0.34) => crown(rng(seed), { th: 0.1, tw: 0.028, bark: S.bark, stems: 3, lobes: [...lobes(rng(seed + 1), 6, 0.52, wide, 0.3, 0.56), [-wide * 0.6, 0.2, wide * 0.5, 0.05], [wide * 0.6, 0.22, wide * 0.5, -0.05], [0, 0.18, wide * 0.52, 0.1]], clump, cs, n, limbs: false });
  add('alpenrose', X + 768, 0, 256, 256, 1.06, shrub(63, [S.leafB, S.leafA], 0.3, 0.8, 0.36), { ...low, tint: [0.03, 0.08, 0.035, 0.3] }, 0.7, 0.6, (r, U, ox, oy) => {
    // Blütenbüschel der Alpenrose, nur auf dem Laub
    a.globalCompositeOperation = 'source-atop';
    for (let i = 0; i < 60; i++) { const an = r() * 6.283, d = Math.sqrt(r()), x = ox + Math.cos(an) * d * 0.44 * U, y = oy - (0.46 + Math.sin(an) * d * 0.4) * U; for (let k = 0; k < 5; k++) { a.fillStyle = hsl(338 + r() * 14, 60, 34 + r() * 22); a.beginPath(); a.arc(x + (r() - 0.5) * 8, y + (r() - 0.5) * 6, 2.3, 0, 6.3); a.fill(); } }
    a.globalCompositeOperation = 'source-over';
  });
  add('hasel', X, 256, 256, 256, 1.06, shrub(65, [S.leafA, S.leafB], 0.34, 0.8), low, 0.5, 0.3);
  add('gruenerle', X + 256, 256, 256, 256, 1.06, shrub(67, [S.leafB, S.leafS], 0.3, 0.85, 0.37), { ...low, tint: [0.04, 0.1, 0.04, 0.16] }, 0.5, 0.3);
  add('weidenbusch', X + 512, 256, 256, 256, 1.06, shrub(69, [S.leafW], 0.36, 0.75, 0.36), { ...low, vert: [0, 0.25] }, 0.5, 0.2);
  add('wacholder', X + 768, 256, 256, 256, 1.06, crown(rng(71), { th: 0.08, tw: 0.03, bark: S.bark, stems: 2, lobes: [[0, 0.2, 0.17, 0], [0.01, 0.42, 0.16, 0.03], [-0.01, 0.62, 0.13, -0.03], [0, 0.82, 0.085, 0]], clump: [S.spruceF], cs: 0.28, n: 1.1, limbs: false }), { ...low, tint: [0.05, 0.09, 0.075, 0.25] }, 0.9, 0.8);
  // Wüste: Dornbusch, Salbeistrauch, toter Baum
  const dry = { back: 0.35, mid: [0, 0.08, 0.18] as [number, number, number], vert: [0, 0.2] as [number, number] };
  add('dornbusch', X, 512, 256, 256, 1.06, crown(rng(73), { th: 0.1, tw: 0.03, bark: S.barkDead, stems: 3, lobes: [...lobes(rng(74), 6, 0.46, 0.34, 0.28, 0.5), [-0.2, 0.2, 0.16, 0], [0.2, 0.2, 0.16, 0]], clump: [S.twigs, S.scrub, S.twigs], cs: 0.42, n: 0.7, limbs: false }), dry, 0.3, 0.85);
  add('salbei', X + 256, 512, 256, 256, 1.06, crown(rng(75), { th: 0.06, tw: 0.02, bark: S.barkDead, lobes: [...lobes(rng(76), 6, 0.4, 0.36, 0.22, 0.5), [-0.2, 0.16, 0.16, 0], [0.2, 0.16, 0.16, 0]], clump: [S.scrub, S.leafW, S.scrub], cs: 0.44, n: 0.75, limbs: false }), { ...dry, tint: [0.42, 0.44, 0.36, 0.3] }, 0.3, 0.6);
  add('totholz', X + 512, 512, 256, 256, 1.06, wood(77, 0.6, 0.075, [[0.4, -1.0, 0.34], [0.46, 0.8, 0.38], [0.56, -0.25, 0.3], [0.36, 1.25, 0.32], [0.3, -1.4, 0.3]], 0.8), bare, 0.3, 0.95);

  // Bodenbewuchs: Schilf groß, der Rest in Feldern von 128
  const cover: Record<string, Rect> = {}, sub = (name: string, x: number, y: number, s: number, f: () => void) => {
    cover[name] = { x, y, w: s, h: s };
    a.save(); a.beginPath(); a.rect(x + 2, y + 2, s - 4, s - 2); a.clip(); a.translate(x, y); a.scale(s / 128, s / 128); f(); a.restore();
  };
  const green = { hue: [106, 84], sat: [30, 40], lum: [13, 38] }, G1 = 768, G2 = 896;
  sub('schilf', X + 768, 512, 256, () => reeds(a, rng(81)));
  sub('gras', X, G1, 128, () => tuft(a, rng(82), { n: 90, h: 0.7, spread: 1.7, w: 3.2, dry: 0.12, ...green }));
  sub('grasBreit', X + 128, G1, 128, () => tuft(a, rng(83), { n: 110, h: 0.5, spread: 2.3, w: 3.4, dry: 0.1, foot: 70, ...green }));
  sub('grasHoch', X + 256, G1, 128, () => tuft(a, rng(84), { n: 70, h: 0.98, spread: 1.0, w: 2.8, dry: 0.18, heads: 14, ...green }));
  sub('grasAlm', X + 384, G1, 128, () => tuft(a, rng(85), { n: 80, h: 0.55, spread: 1.9, w: 3, dry: 0.35, foot: 60, hue: [92, 72], sat: [24, 36], lum: [14, 38] }));
  sub('blumeGelb', X + 512, G1, 128, () => tuft(a, rng(86), { n: 60, h: 0.62, spread: 1.7, w: 3, foot: 60, blooms: 13, bloom: [[50, 92, 54], [44, 90, 50]], ...green }));
  sub('blumeWeiss', X + 640, G1, 128, () => tuft(a, rng(87), { n: 60, h: 0.66, spread: 1.6, w: 3, foot: 60, blooms: 12, bloom: [[55, 30, 90], [60, 24, 84]], ...green }));
  sub('blumeBlau', X + 768, G1, 128, () => tuft(a, rng(88), { n: 60, h: 0.5, spread: 1.8, w: 3, foot: 60, blooms: 12, bs: 4.2, bloom: [[228, 62, 44], [246, 50, 52]], ...green }));
  sub('blumeRosa', X + 896, G1, 128, () => tuft(a, rng(89), { n: 60, h: 0.6, spread: 1.7, w: 3, foot: 60, blooms: 12, bloom: [[332, 58, 58], [318, 46, 62], [350, 62, 52]], ...green }));
  sub('farn', X, G2, 128, () => fern(a, rng(91)));
  sub('kraut', X + 128, G2, 128, () => { herb(a, rng(92), { hue: [112, 92], sat: [24, 38], lum: [8, 30] }); });
  sub('wollgras', X + 256, G2, 128, () => tuft(a, rng(93), { n: 46, h: 0.8, spread: 1.1, w: 2.4, dry: 0.2, blooms: 11, bs: 6, bloom: [[50, 14, 92], [45, 10, 86]], ...green }));
  sub('segge', X + 384, G2, 128, () => tuft(a, rng(94), { n: 90, h: 0.85, spread: 1.3, w: 2.8, stiff: 0.05, dry: 0.15, hue: [120, 96], sat: [22, 34], lum: [7, 28] }));
  sub('polster', X + 512, G2, 128, () => { herb(a, rng(95), { hue: [100, 80], sat: [20, 34], lum: [10, 32] }); tuft(a, rng(96), { n: 20, h: 0.3, spread: 2.2, w: 2.6, foot: 80, blooms: 14, bs: 3.6, bloom: [[300, 44, 62], [55, 80, 80]], ...green }); });
  const straw = { hue: [46, 40], sat: [22, 34], lum: [16, 58] };
  sub('duerrgras', X + 640, G2, 128, () => tuft(a, rng(97), { n: 90, h: 0.8, spread: 2.0, w: 2.4, stiff: 0.08, ...straw }));
  sub('duerrgrasBreit', X + 768, G2, 128, () => tuft(a, rng(98), { n: 110, h: 0.5, spread: 2.6, w: 2.6, stiff: 0.1, foot: 64, hue: [52, 44], sat: [16, 28], lum: [14, 50] }));
  sub('staude', X + 896, G2, 128, () => tuft(a, rng(99), { n: 30, h: 0.95, spread: 1.2, w: 2.6, stiff: 0.05, heads: 14, hue: [40, 34], sat: [18, 26], lum: [14, 42] }));
  return (cache = { canvas, models, cover, by, ms: performance.now() - t0 });
}

/**
 * Textur zum Atlas. Die Farben bleiben mit der Deckkraft vormultipliziert und unkodiert: So mischt der Filter an
 * Blatträndern richtig und es entstehen keine dunklen Säume; der Shader teilt die Deckkraft wieder heraus.
 */
let tex: THREE.Texture | null = null;
/** Eine Textur für alle Missionen, einmal hochgeladen */
export function floraTexture(f: Flora) {
  if (tex) return tex;
  const t = new THREE.CanvasTexture(f.canvas);
  t.premultiplyAlpha = true; t.colorSpace = THREE.NoColorSpace; anisotropic(t, [1, 1, 2]); t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  return (tex = t);
}
