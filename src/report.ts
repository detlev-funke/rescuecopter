// „Fehler melden“: zeigt die letzten 30 Sekunden zum Zurückspulen, nimmt eine Beschreibung auf und verschickt beides.
import type { Steer } from './input';
import { Flight, HZ, Replay, WINDOW, type FlightData } from './flight';
import { Sim } from './sim';
import type { View } from './gfx/view';

declare const BUILD: string;
declare const PREVIEW: boolean;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export interface Report {
  v: 1; at: string; build: string;
  wrong: string; want: string;
  flight: FlightData | null;
  screen: Record<string, unknown>;
  /** je Sekunde: [Schritt, Bilder, längstes Bild in ms] */
  frames: number[][];
  /** Berührungen: [Schritt, Art, Finger, x, y, Ziel] */
  touches: (string | number)[][];
  errors: string[];
  /** Bild vom Moment des Tippens (JPEG als data:-URL) */
  shot: string;
}

// Schnittstelle der Claude-Vorschau; in der installierten App gibt es sie nicht.
interface Doc { set(d: object): Promise<void> }
interface DB { doc(p: string): Doc }
interface Comments {
  canSendToClaude(): Promise<string>;
  anchorFor(e: Element): Promise<unknown>;
  sendToClaude(t: { anchor: unknown; text: string }): Promise<unknown>;
}
interface Draft { wrong: string; want: string; at: string; shot: string; flight: FlightData | null; frames: number[][]; touches: (string | number)[][] }
interface Hot { snapshot(f: () => object): void; ready?(f: (d: { draft?: Draft }) => void): void }
const claude = () => (window as unknown as { claude?: { use(n: string): Promise<unknown>; hot?: Hot } }).claude;
const cap = <T>(n: string) => Promise.race([
  Promise.resolve(claude()?.use(n) ?? null).catch(() => null), new Promise<null>((r) => setTimeout(r, 10000, null)),
]) as Promise<T | null>;

export class Reporter {
  open = false;
  flight: Flight | null = null;
  private replay: Replay | null = null;
  private sum = 0; private packed: FlightData | null = null; private shot = '';
  private running = false; private jump = false; private acc = 0; private busy = false; private at = '';
  private frames: number[][] = []; private touches: (string | number)[][] = []; private errors: string[] = [];
  private lastMove = new Map<number, number>();

  constructor(private view: View, private sim: Sim, private wasm: BufferSource, private info: () => { steer: Steer; coop: string }, private onClose: () => void) {
    const err = (m: unknown) => { this.errors.push(`${this.tick}: ${m instanceof Error ? m.stack ?? m.message : m}`.slice(0, 600)); if (this.errors.length > 10) this.errors.shift(); };
    addEventListener('error', (e) => err(e.error ?? e.message));
    addEventListener('unhandledrejection', (e) => err(e.reason));
    for (const k of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) addEventListener(k, (e) => this.touch(k.slice(7), e as PointerEvent), { capture: true, passive: true });
    const s = $<HTMLInputElement>('repSeek');
    s.oninput = () => { this.play(false); this.seek(Number(s.value)); };
    $('repPlay').onclick = () => { if (!this.running && this.replay && this.replay.t >= this.replay.flight.n) this.seek(this.replay.from); this.play(!this.running); };
    for (const i of ['repCancel', 'repBack']) $(i).onclick = () => this.close();
    $('repSend').onclick = () => void this.send();
    for (const i of ['repWrong', 'repWant']) $(i).oninput = () => this.ready();
    // Erscheint währenddessen eine neue Version, lädt die Vorschau neu: den angefangenen Bericht hinüberretten
    const hot = claude()?.hot;
    hot?.snapshot(() => {
      const wrong = this.text('repWrong'), want = this.text('repWant'), p = this.packed;
      const draft: Draft = { wrong, want, at: this.at, shot: this.shot, frames: this.frames, touches: this.touches, flight: p && { ...p, mark: this.replay?.t ?? p.mark } };
      return this.open && $('repDone').hidden ? { draft } : {};
    });
    hot?.ready?.((d) => void this.resume(d.draft).catch(console.error));
  }
  private get tick() { return this.flight?.n ?? 0; }

  begin(mission: number, stage: number, mode: number, seed: number) { this.flight = new Flight(mission, stage, mode, seed); this.frames = []; this.touches = []; this.lastMove.clear(); }
  /** Bildtakt mitschreiben, damit Ruckler im Bericht stehen */
  frameTime(ms: number) {
    let f = this.frames.at(-1);
    if (!f || this.tick - f[0] >= HZ) { this.frames.push(f = [this.tick, 0, 0]); if (this.frames.length > WINDOW / HZ + 1) this.frames.shift(); }
    f[1]++; f[2] = Math.max(f[2], Math.round(ms));
  }
  private touch(kind: string, e: PointerEvent) {
    if (this.open || !this.flight) return;
    if (kind === 'move') { if (!e.buttons || this.tick - (this.lastMove.get(e.pointerId) ?? -9) < 6) return; this.lastMove.set(e.pointerId, this.tick); }
    const t = e.target as Element, name = t.closest?.('[id],[class]');
    this.touches.push([this.tick, kind, e.pointerId, Math.round(e.clientX), Math.round(e.clientY), name ? name.id || String(name.getAttribute('class')) : '']);
    if (this.touches.length > 1200) this.touches = this.touches.filter((q) => (q[0] as number) > this.tick - WINDOW).slice(-1000);
  }

  /** Bild sichern, bevor sich etwas ändert; gleich danach darf pausiert werden */
  capture() {
    this.view.render(0);
    const src = $<HTMLCanvasElement>('c'), c = document.createElement('canvas');
    c.width = 560; c.height = Math.max(1, Math.round((560 * src.height) / src.width));
    c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
    this.shot = c.toDataURL('image/jpeg', 0.7);
  }
  async show(flight = this.flight, mark = -1, sum = flight ? this.sim.checksum() : 0) {
    if (this.open) return;
    this.open = true; this.at = new Date().toISOString(); this.replay = null; this.packed = null; this.sum = sum;
    const f = flight?.n ? flight.copy() : null;
    $('report').hidden = false; $('repBar').hidden = true; $('repDone').hidden = true; $('repForm').hidden = false; $('repNote').textContent = '';
    this.setBusy(false);
    document.body.classList.add('reporting'); this.view.resize();
    if (!f) { $('repIntro').textContent = 'Es gibt noch keinen Flug zum Mitschicken, nur deine Beschreibung.'; return; }
    const replay = new Replay(await Sim.load(this.wasm), f);
    if (!this.open) return;
    this.replay = replay;
    const s = $<HTMLInputElement>('repSeek'), sec = Math.round((f.n - replay.from) / HZ);
    s.min = String(replay.from); s.max = String(f.n);
    $('repIntro').textContent = `Die letzten ${sec} Sekunden sind gesichert. Spul zu der Stelle, an der es passiert ist.`;
    $('repBar').hidden = false;
    this.view.use(replay.sim); this.seek(mark < 0 ? f.n : mark);
    this.packed = await f.pack(this.sum, replay.t);
  }
  close() {
    if (!this.open) return;
    this.open = false; this.play(false); this.replay = null;
    $('report').hidden = true; document.body.classList.remove('reporting');
    this.view.use(this.sim); this.view.resize(); this.onClose();
  }
  private play(on: boolean) { this.running = on; this.acc = 0; $('repPlay').classList.toggle('on', on); $('repPlay').setAttribute('aria-label', on ? 'Anhalten' : 'Abspielen'); }
  private seek(t: number) { this.replay!.seek(t); this.jump = true; this.label(); }
  private label() {
    const r = this.replay!, d = (r.flight.n - r.t) / HZ;
    $<HTMLInputElement>('repSeek').value = String(r.t);
    $('repTime').textContent = d < 0.05 ? 'Ende' : `−${d.toFixed(1).replace('.', ',')} s`;
  }
  /** Läuft je Bild; liefert die Zeit, um die sich die Szene weiterbewegt */
  frame(dt: number): number {
    const r = this.replay;
    if (this.jump) { this.jump = false; return 3; } // Kamera sofort nachziehen
    if (!r || !this.running) return 0;
    this.acc += dt;
    while (this.acc >= 1 / HZ && r.t < r.flight.n) { r.step(); this.view.events(); this.acc -= 1 / HZ; }
    r.sim.interpolate(Math.min(1, this.acc * HZ));
    if (r.t >= r.flight.n) this.play(false);
    this.label();
    return dt;
  }

  private text(id: string) { return $<HTMLTextAreaElement>(id).value.trim(); }
  private ready() { $<HTMLButtonElement>('repSend').disabled = this.busy || !(this.text('repWrong') || this.text('repWant')); }
  private setBusy(b: boolean) { this.busy = b; $('repSend').textContent = b ? 'Wird gesendet …' : claude() ? 'An Claude senden' : 'Bericht teilen'; this.ready(); }

  private async build(): Promise<Report> {
    const r = this.replay, i = this.info(), mark = r?.t ?? 0, v = this.view;
    const gl = v.renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
    return {
      v: 1, at: this.at, build: BUILD, wrong: this.text('repWrong'), want: this.text('repWant'),
      flight: r ? await r.flight.pack(this.sum, mark) : null,
      screen: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio, focus: v.focus, quality: v.gfxLevel, auto: v.auto, scale: v.scale, perf: v.meter.summary(), steer: i.steer, coop: i.coop, app: matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches, preview: PREVIEW, ua: navigator.userAgent, gpu: String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) },
      frames: this.frames, touches: this.touches.filter((q) => (q[0] as number) >= (r?.from ?? 0)), errors: this.errors,
      shot: this.shot,
    };
  }
  private async send() {
    if (this.busy) return;
    this.play(false); this.setBusy(true); $('repNote').textContent = '';
    try {
      const r = await this.build();
      const done = claude() ? await this.toClaude(r) : await this.toFile(r);
      if (done) {
        for (const i of ['repWrong', 'repWant']) $<HTMLTextAreaElement>(i).value = '';
        $('repForm').hidden = true; $('repDone').hidden = false; $('repDoneText').textContent = done;
      }
    } catch (e) {
      console.error(e);
      $('repNote').textContent = 'Das Senden hat nicht geklappt. Dein Text bleibt stehen, versuch es gleich noch einmal.';
    }
    this.setBusy(false);
  }
  /** Vorschau: Bericht in der Datenbank der Seite ablegen und Claude per Kommentar anstupsen */
  private async toClaude(r: Report): Promise<string> {
    const db = await cap<DB>('db');
    if (!db) throw new Error('Speicher nicht erreichbar');
    const id = r.at.replace(/[:.]/g, '-'), { shot, flight, ...head } = r;
    // Große Teile getrennt ablegen, damit die Übersicht klein bleibt
    await db.doc(`reports/${id}/parts/data`).set({ shot, inputs: flight?.inputs ?? '' });
    await db.doc(`reports/${id}`).set({ ...head, state: 'neu', flight: flight && { ...flight, inputs: '' } });
    const saved = 'Der Bericht ist gespeichert. Schreib Claude im Chat: „Schau dir den neuen Fehlerbericht an.“';
    try {
      const c = await cap<Comments>('comments');
      if (!c || (await c.canSendToClaude()) !== 'available') return saved;
      const cut = (s: string) => (s ? s.slice(0, 900) : 'keine Angabe');
      await c.sendToClaude({ anchor: await c.anchorFor($('c')), text: `Fehlerbericht ${id}\n\nWas lief falsch: ${cut(r.wrong)}\n\nWas hätte passieren sollen: ${cut(r.want)}` });
      return 'Der Bericht ist bei Claude angekommen.';
    } catch (e) { console.warn(e); return saved; }
  }
  /** Installierte App: Bericht als Datei teilen oder herunterladen */
  private async toFile(r: Report): Promise<string> {
    const f = new File([JSON.stringify(r)], `rescuecopter-fehler-${r.at.slice(0, 16).replace(/[:T]/g, '-')}.txt`, { type: 'text/plain' });
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [f] })) {
      try { await navigator.share({ files: [f], title: 'Rescuecopter-Fehlerbericht' }); return 'Häng die Datei im Chat mit Claude an, falls du sie nur gesichert hast.'; }
      catch (e) { if ((e as Error).name === 'AbortError') return ''; }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    return 'Die Datei liegt in deinen Downloads. Häng sie im Chat mit Claude an.';
  }
  private async resume(d?: Draft) {
    if (!d || this.open) return;
    $<HTMLTextAreaElement>('repWrong').value = d.wrong; $<HTMLTextAreaElement>('repWant').value = d.want;
    if (d.flight) await this.load(d.flight); else await this.show(null);
    this.at = d.at; this.shot = d.shot; this.frames = d.frames; this.touches = d.touches; this.ready();
  }
  /** Zum Untersuchen: fertigen Bericht laden und an der gemeldeten Stelle zeigen */
  async load(d: FlightData, mark = d.mark) { this.close(); await this.show(await Flight.unpack(d), mark, d.sum); }
}
