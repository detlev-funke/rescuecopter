/**
 * Wasser formt die Flanken: Jede Zelle gibt ihren Abfluss an den tiefsten Nachbarn weiter. Wo sich viel sammelt und
 * es steil ist, gräbt sich eine Rinne ein. So entstehen verzweigte Runsen, die der Falllinie folgen; Rauschen allein
 * kann das nicht. h: Raster w×n mit Maschenweite cell, wird verändert. mask: 0 = unberührt, 1 = volle Wirkung.
 * Ergebnis: Abfluss je Zelle 0..1 (für Schutt, Schnee und dunkle Wasserläufe im Material).
 */
export function carve(h: Float32Array, w: number, n: number, cell: number, mask: Float32Array, rounds: number, power: number) {
  const N = w * n, h0 = new Float32Array(h), acc = new Float32Array(N), rcv = new Int32Array(N), slp = new Float32Array(N), ord = new Int32Array(N), B = 4096, cnt = new Int32Array(B + 1);
  const off = [-1, 1, -w, w, -w - 1, -w + 1, w - 1, w + 1], dist = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2];
  for (let r = 0; r < rounds; r++) {
    // Von oben nach unten: Abfluss sammeln
    // Nach Höhe ordnen: Zählsortieren in 10-cm-Fächer genügt, innerhalb eines Fachs fließt ohnehin kaum etwas
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < N; i++) { if (h[i] < lo) lo = h[i]; if (h[i] > hi) hi = h[i]; }
    const sc = (B - 1) / (hi - lo + 1e-3);
    cnt.fill(0);
    for (let i = 0; i < N; i++) cnt[(((h[i] - lo) * sc) | 0) + 1]++;
    for (let b = 0; b < B; b++) cnt[b + 1] += cnt[b];
    for (let i = 0; i < N; i++) ord[cnt[((h[i] - lo) * sc) | 0]++] = i;
    acc.fill(1);
    for (let q = N - 1; q >= 0; q--) {
      const i = ord[q], x = i % w, z = (i - x) / w;
      let best = -1, bs = 0;
      if (x > 0 && x < w - 1 && z > 0 && z < n - 1) for (let k = 0; k < 8; k++) { const s = (h[i] - h[i + off[k]]) / dist[k]; if (s > bs) { bs = s; best = i + off[k]; } }
      rcv[i] = best; slp[i] = bs / cell;
      if (best >= 0) acc[best] += acc[i];
    }
    // Von unten nach oben: eingraben, aber nie tiefer als der Abfluss, sonst entstünden Löcher
    for (let q = 0; q < N; q++) {
      const i = ord[q], b = rcv[i];
      if (b < 0 || mask[i] <= 0) continue;
      const cut = Math.min(power * Math.pow(acc[i], 0.42) * Math.min(slp[i], 1.6), 7) * mask[i];
      h[i] = Math.max(h[b] + 0.05, h[i] - cut);
    }
  }
  // Die Rinnen sind eine Zelle breit: zu Kerben aufweiten, relativ zur alten Fläche, damit Wände Wände bleiben
  const cd = new Float32Array(N), t = new Float32Array(N);
  for (let i = 0; i < N; i++) cd[i] = h0[i] - h[i];
  for (let p = 0; p < 4; p++) {
    t.set(cd);
    for (let z = 1; z < n - 1; z++) for (let x = 1; x < w - 1; x++) {
      const i = z * w + x;
      let m = t[i];
      for (let k = 0; k < 8; k++) { const v = t[i + off[k]] - 0.7 * cell * dist[k]; if (v > m) m = v; }
      cd[i] = t[i] + (m - t[i]) * mask[i];
    }
  }
  for (let z = 1; z < n - 1; z++) for (let x = 1; x < w - 1; x++) {
    const i = z * w + x;
    h[i] = h0[i] - (cd[i] * 2 + cd[i - 1] + cd[i + 1] + cd[i - w] + cd[i + w]) / 6;
  }
  for (let i = 0; i < N; i++) acc[i] = Math.min(1, Math.log2(acc[i]) / 9) * Math.min(1, mask[i] * 4);
  return acc;
}
