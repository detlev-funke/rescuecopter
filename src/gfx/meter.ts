/** Messwerte für den Fehlerbericht und eine mögliche Anzeige: Bildzeiten, eigene Rechenzeit und die längsten Hänger samt Anlass */
const N = 600;
export interface Hitch { ms: number; js: number; at: number; why: string }
export class Meter {
  private ms = new Float32Array(N); private js = new Float32Array(N); private n = 0; private i = 0;
  private notes: { t: number; what: string }[] = [];
  readonly hitches: Hitch[] = [];
  /** Anlass vermerken (Explosion, neuer Streifen, Auflösung …); er steht dann an einem Hänger der nächsten halben Sekunde */
  note(what: string) { this.notes.push({ t: performance.now(), what }); if (this.notes.length > 12) this.notes.shift(); }
  /** ms: Abstand zum vorigen Bild, js: Rechenzeit des vorigen Bildes auf dem Hauptthread */
  frame(ms: number, js: number) {
    if (ms <= 0 || ms > 5000) return;
    this.ms[this.i] = ms; this.js[this.i] = js; this.i = (this.i + 1) % N; this.n = Math.min(N, this.n + 1);
    if (ms < 45 || (this.hitches.length >= 12 && ms <= this.hitches[this.hitches.length - 1].ms)) return;
    const now = performance.now(), why = this.notes.filter((k) => now - k.t < ms + 500).map((k) => k.what).join(', ');
    this.hitches.push({ ms: Math.round(ms), js: Math.round(js), at: Math.round(now / 100) / 10, why }); this.hitches.sort((a, b) => b.ms - a.ms); this.hitches.length = Math.min(12, this.hitches.length);
  }
  private pct(a: Float32Array, p: number[]) { const s = a.slice(0, this.n).sort(); return p.map((q) => +(s[Math.min(this.n - 1, Math.floor(this.n * q))] ?? 0).toFixed(1)); }
  /** Bilder je Sekunde der letzten Sekunde */
  get fps() { let t = 0, k = 0; while (k < this.n && t < 1000) t += this.ms[(this.i - ++k + N) % N]; return t ? Math.round((k * 1000) / t) : 0; }
  /** Bildzeiten der letzten 600 Bilder: Hälfte, 90, 95, 99 Prozent und längstes; dasselbe für die Rechenzeit */
  summary() { const p = [0.5, 0.9, 0.95, 0.99, 1]; return { fps: this.fps, frames: this.n, ms: this.pct(this.ms, p), js: this.pct(this.js, p), hitches: this.hitches }; }
}
