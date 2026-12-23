import * as THREE from 'three';

/** Kleiner Zufallsgenerator, damit jeder Baum bei jedem Start gleich aussieht */
function rng(seed: number) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }

export const CELLS = 4;
const CW = 256, CH = 512;

/** Nadelbaum: Quirle von oben nach unten breiter, Äste hängen durch, außen und zur Sonne hin heller */
function spruce(g: CanvasRenderingContext2D, x0: number, r: () => number, slim: number) {
  const cx = x0 + CW / 2, top = CH * 0.03, base = CH * 0.9;
  g.lineCap = 'round';
  g.strokeStyle = '#2e2119'; g.lineWidth = CW * 0.03; g.beginPath(); g.moveTo(cx, CH * 0.995); g.lineTo(cx + (r() - 0.5) * 4, CH * 0.3); g.stroke();
  const whorls = 30 + Math.floor(r() * 8);
  for (let i = whorls; i >= 0; i--) {
    const t = i / whorls, y = top + (base - top) * t, half = CW * 0.47 * slim * Math.pow(t, 0.8) * (0.55 + 0.6 * r()) + CW * 0.012;
    for (const side of [-1, 1]) for (let b = 0; b < 4; b++) {
      if (b > 0 && r() < 0.22) continue;
      const len = half * (b === 0 ? 0.8 + 0.3 * r() : 0.25 + 0.7 * r()), droop = len * (0.18 + 0.32 * t + 0.22 * r()), n = Math.max(2, Math.round(len / 3.2));
      for (let k = 0; k <= n; k++) {
        const u = k / n, px = cx + side * len * u, py = y + droop * u * u - len * 0.1 * Math.sin(u * Math.PI);
        const sun = side < 0 ? 1 : 0.6, L = 5 + (6 + 13 * u) * sun * (0.7 + 0.6 * r()) - 3 * (1 - u) * t;
        g.strokeStyle = `hsl(${96 + r() * 34}, ${16 + r() * 16}%, ${Math.max(3.5, L)}%)`; g.lineWidth = 1.5 + r() * 1.3;
        for (let q = 0; q < 4; q++) {
          const a = Math.PI * (0.32 + 0.36 * r()) + (side < 0 ? 0.25 : -0.25), l = CH * (0.012 + 0.016 * r()) * (0.6 + 0.6 * t);
          g.beginPath(); g.moveTo(px + (r() - 0.5) * 3, py + (r() - 0.5) * 2); g.lineTo(px + Math.cos(a) * l * side * -0.6 + side * l * 0.5, py + Math.sin(a) * l); g.stroke();
        }
      }
    }
  }
}
/** Laubbaum: kurzer Stamm, dichte Krone aus vielen Blattballen, unten und innen dunkel */
function broad(g: CanvasRenderingContext2D, x0: number, r: () => number) {
  const cx = x0 + CW / 2, cy = CH * 0.47, rx = CW * 0.4, ry = CH * 0.36;
  g.lineCap = 'round'; g.strokeStyle = '#2c2018';
  const limb = (x: number, y: number, a: number, l: number, w: number, d: number) => {
    const ex = x + Math.cos(a) * l, ey = y - Math.sin(a) * l;
    g.lineWidth = w; g.beginPath(); g.moveTo(x, y); g.lineTo(ex, ey); g.stroke();
    if (d > 0) for (const s of [-1, 1]) limb(ex, ey, a + s * (0.3 + r() * 0.35), l * 0.62, w * 0.6, d - 1);
  };
  limb(cx, CH * 0.995, Math.PI / 2 + (r() - 0.5) * 0.1, CH * 0.26, CW * 0.06, 3);
  const blobs: [number, number, number][] = [];
  for (let i = 0; i < 120; i++) {
    const a = r() * 6.283, d = Math.pow(r(), 0.6) * (0.85 + 0.15 * Math.sin(a * 3 + 1));
    blobs.push([cx + Math.cos(a) * d * rx, cy + Math.sin(a) * d * ry * (Math.sin(a) > 0 ? 0.8 : 1), CW * (0.055 + 0.06 * r())]);
  }
  blobs.sort((p, q) => q[1] - p[1]);
  for (const [bx, by, br] of blobs) for (let k = 0; k < 70; k++) {
    const a = r() * 6.283, d = Math.sqrt(r()) * br, px = bx + Math.cos(a) * d, py = by + Math.sin(a) * d * 0.85;
    const up = (by - py) / br, left = (bx - px) / br, deep = Math.max(0, (by - cy) / ry), L = 10 + 7 * up + 4 * left + r() * 6 - 6 * deep + 4 * Math.max(0, (cy - by) / ry);
    g.fillStyle = `hsl(${76 + r() * 30}, ${22 + r() * 18}%, ${Math.max(4, L)}%)`;
    g.beginPath(); g.ellipse(px, py, 2.2 + r() * 2.2, 1.5 + r() * 1.5, r() * 3, 0, 6.3); g.fill();
  }
}

/** Alle Baumarten in einer Textur: drei Fichten, ein Laubbaum */
export function treeAtlas() {
  const c = document.createElement('canvas'); c.width = CW * CELLS; c.height = CH;
  const g = c.getContext('2d')!;
  spruce(g, 0, rng(11), 1); spruce(g, CW, rng(23), 0.8); spruce(g, CW * 2, rng(37), 1.12); broad(g, CW * 3, rng(51));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

/**
 * Zwei gekreuzte Flächen, Höhe und Breite 1. Die Kamera blickt immer quer zur Flugrichtung, die Fläche
 * in der Spielebene trägt deshalb das Bild; die zweite gibt Schatten und Tiefe. Normalen zeigen nach
 * oben und außen, damit der Baum weich und von beiden Seiten gleich beleuchtet wird.
 */
export function treeCards() {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], ix: number[] = [];
  for (const [ax, az] of [[1, 0], [0, 1]]) for (const flip of [1, -1]) {
    const b = pos.length / 3;
    for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const s = (u - 0.5) * flip;
      pos.push(ax * s, v, az * s); uv.push(u, v);
      const n = new THREE.Vector3(ax * s * 1.1, 0.55 + v * 0.5, az * s * 1.1 + 0.25).normalize(); nor.push(n.x, n.y, n.z);
    }
    ix.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(ix);
  return g;
}
