/** Maßstäbe der gezeichneten Auflösung, je Kante. Bei 0.6 bleibt gut ein Drittel der Bildpunkte. */
export const SCALES = [1, 0.87, 0.75, 0.66, 0.58];
/** Fenster in Bildern, aus dem das Tempo bestimmt wird; länger als PAUSE ms war kein Bild, sondern eine Unterbrechung */
const N = 40, PAUSE = 250;

/**
 * Hält das Tempo, indem die Auflösung gleitet: Reicht die Zeit nicht für 60 Bilder je Sekunde, geht sie nach gut einer halben
 * Sekunde eine Stufe herunter und tastet sich später wieder hinauf. Rechnet nur mit Bildzeiten, kennt weder Grafik noch Spiel.
 */
export class Governor {
  /** Index in SCALES */
  step = 0;
  private a = new Float32Array(N); private b = new Float32Array(N); private n = 0; private i = 0;
  /** Zeit seit der letzten Änderung, Wartezeit bis zum nächsten Versuch nach oben, Sperre nach vergeblichem Senken (alles ms) */
  private since = 0; private wait = 4000; private hold = 0; private tried = false;
  /** Tempo und Stufe vor dem Senken: Bringt weniger Auflösung nichts, liegt es nicht an der Grafikkarte */
  private before = 0; private from = -1;
  private idle = 45000;
  /** Bildzeit, bei der auch die kleinste Auflösung nichts gebracht hat, sonst 0 */
  stuck = 0;
  /** Zeit in ms, die jede Stufe insgesamt gelaufen ist */
  readonly spent = SCALES.map(() => 0);

  get scale() { return SCALES[this.step]; }
  /** Neues Level oder andere Grafikstufe: Messwerte verwerfen, den Maßstab behalten */
  reset() { this.idle = 45000; this.hold = 0; this.n = this.i = 0; this.since = 0; this.from = -1; }
  private at(p: number) { const b = this.b.subarray(0, this.n); b.set(this.a.subarray(0, this.n)); b.sort(); return b[Math.min(this.n - 1, Math.floor(this.n * p))]; }
  private go(step: number) { this.step = step; this.n = this.i = 0; this.since = 0; }

  /** Abstand zum vorigen Bild in ms melden; true, wenn sich der Maßstab geändert hat */
  frame(ms: number): boolean {
    if (!(ms > 0) || ms > PAUSE) { this.n = this.i = 0; return false; }
    this.a[this.i] = ms; this.i = (this.i + 1) % N; this.n = Math.min(N, this.n + 1);
    this.since += ms; this.spent[this.step] += ms; this.hold -= ms;
    // Langsame Geräte füllen das Fenster nicht: 600 ms genügen für ein Urteil
    if (this.i % 8 || this.n < N && this.since < 600 || this.n < 10) return false;
    const mid = this.at(0.5), last = SCALES.length - 1;
    if (this.from >= 0 && this.since > 500) {
      const helped = mid < this.before * 0.94;
      if (helped || mid < 18.5) this.from = -1;
      else if (this.step === last) {
        // Bis ganz unten ohne Wirkung: Der Prozessor bremst, oder das Gerät gibt nur 30 Bilder her. Dann lieber scharf und so bald
        // nicht wieder versuchen. Auf halbem Weg aufzugeben wäre zu früh: Der Bildtakt springt, dazwischen zeigt sich kein Fortschritt.
        const to = this.from; this.from = -1; this.hold = this.idle; this.idle = 300000; this.stuck = mid; this.go(to); return true;
      }
    }
    if (mid > 19 && this.step < last && this.hold <= 0) {
      // War der letzte Versuch nach oben zu viel, beim nächsten Mal länger warten
      if (this.tried && this.since < 6000) this.wait = Math.min(60000, this.wait * 2);
      this.tried = false;
      if (this.from < 0) { this.from = this.step; this.before = mid; }
      this.go(Math.min(last, this.step + (mid > 30 ? 2 : 1))); return true;
    }
    if (this.step > 0 && this.since > this.wait && mid < 17.6 && this.at(0.9) < 21) { this.tried = true; this.from = -1; this.go(this.step - 1); return true; }
    if (this.tried && this.since > 15000) { this.tried = false; this.wait = 4000; }
    return false;
  }
}

/**
 * Grafikstufe für die Einstellung „auto“. Handys beginnen mit 1, Rechner mit 2; danach entscheidet, was im Flug gemessen wurde.
 * Gewechselt wird nur beim Laden eines Levels, nie im Flug.
 */
export class AutoTier {
  q: number; private top = 2;
  constructor(private store: Pick<Storage, 'getItem' | 'setItem'> | null, phone: boolean) {
    this.q = phone ? 1 : 2;
    try { const s = JSON.parse(store?.getItem('rescuecopter.tier') ?? 'null'); if (s && s.q >= 0 && s.q <= 2) { this.q = s.q; this.top = s.top; } } catch { /* unlesbar: von vorn */ }
  }
  /** Beim Laden aufrufen; liest und leert die Laufzeiten des Reglers */
  next(g: Governor): number {
    const t = g.spent, all = t.reduce((a, b) => a + b, 0), low = t[t.length - 1] + t[t.length - 2];
    if (all > 20000) {
      const was = this.q;
      // Von 1 auf 0 nur, wenn es wirklich zäh ist: Ein Stromsparmodus mit fest 30 Bildern sieht sonst genauso aus
      if (this.q > 0 && (low > all * 0.5 || (g.stuck > 0 && (this.q > 1 || g.stuck > 36)))) this.top = --this.q;
      else if (!g.stuck && t[0] > all * 0.97 && all > 45000 && this.q < this.top) this.q++;
      t.fill(0); g.stuck = 0;
      if (was !== this.q) g.step = 0;
      try { this.store?.setItem('rescuecopter.tier', JSON.stringify({ q: this.q, top: this.top })); } catch { /* privat surfen */ }
    }
    return this.q;
  }
}
