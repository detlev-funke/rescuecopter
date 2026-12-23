// Funk im Flug: kurze Untertitel am Bildrand, ausgelöst vom echten Zustand der Simulation. Der Flug wartet nie darauf.
import { C, Due, Ev, H, HELI_STRIDE, Kind, Mission, O_HELI, Phase, Q, Trouble, type Sim } from './sim';
import { worst } from './damage-hud';
import { RADIO, type Call, type Cue } from './story';

/** Vorrang: 1 Bemerkung, 2 Lage, 3 darf andere unterbrechen. Pause ist die Stille danach in Sekunden. */
const PAUSE = [0, 13, 5, 1.2];

export class Radio {
  on = true;
  onSay = () => {};
  private used = new Set<string>();
  private once = new Set<Cue>();
  private left = 0; private quiet = 0; private prio = 0;
  private wait: { cue: Cue; prio: number; keep: number } | null = null;
  private still = 0; private x = 0; private fuel = 1; private health = 1; private lowN = 0; private mission = 0; private stage = 0;

  constructor(private el: HTMLElement, private sim: Sim, private storm: () => number) {}

  /** Neuer Flug: Alles darf wieder gesagt werden */
  begin() {
    this.used.clear(); this.once.clear(); this.wait = null; this.quiet = 1.5; this.still = 0; this.fuel = 1; this.health = 1; this.stage = 0;
    this.hide(); this.mission = this.sim.cur[H.mission];
  }
  hide() { this.left = 0; this.prio = 0; this.wait = null; this.el.hidden = true; }

  /** Anmelden; gesprochen wird, sobald Platz ist. Was dann nicht mehr aktuell ist, verfällt. */
  say(cue: Cue, prio = 1, first = false) {
    if (!this.on || (first && this.once.has(cue))) return;
    this.once.add(cue);
    if (!this.wait || prio >= this.wait.prio) this.wait = { cue, prio, keep: prio > 1 ? 7 : 3 };
  }
  private speak(): boolean {
    const w = this.wait!; this.wait = null;
    const all = (RADIO[w.cue] as Call[]).filter((l) => (!l[2] || l[2].includes(this.mission)) && !this.used.has(l[1]));
    if (!all.length) return false;
    // Zeilen eigens für diesen Einsatz gehen vor
    const own = all.filter((l) => l[2]), pool = own.length ? own : all, [who, text] = pool[(Math.random() * pool.length) | 0];
    this.used.add(text);
    const b = document.createElement('b'); b.textContent = who;
    this.el.replaceChildren(b, ` ${text}`); this.el.hidden = false;
    this.left = 1.8 + text.length * 0.052; this.prio = w.prio; this.onSay();
    return true;
  }

  /** Einmal je Bild, solange der Flug läuft */
  watch(dt: number, heli: number) {
    if (this.left > 0) { this.left -= dt; if (this.left <= 0) { const w = this.wait; this.quiet = PAUSE[this.prio]; this.hide(); this.wait = w; } }
    else this.quiet -= dt;
    if (this.wait) {
      this.wait.keep -= dt;
      const free = this.left <= 0 ? this.quiet <= (this.wait.prio === 1 ? 0 : this.wait.prio === 2 ? 8 : 12) : this.wait.prio === 3 && this.prio < 3;
      if (free) this.speak(); else if (this.wait.keep <= 0) this.wait = null;
    }
    if (!this.on) { if (!this.el.hidden) this.hide(); return; }
    const c = this.sim.cur, g = (f: number) => this.sim.heli(heli, f);
    if (c[H.phase] !== Phase.Fly || !g(C.alive)) return;
    if (c[H.stage] !== this.stage) { this.stage = c[H.stage]; for (const k of ['saved', 'last', 'grab', 'aboard', 'high'] as Cue[]) this.once.delete(k); this.fuel = this.health = 1; }
    const air = g(C.agl) > 2;
    if (air) this.say('start', 2, true);
    // Tank und Zelle: nur beim Unterschreiten, damit nichts leiert
    const f = g(C.fuel), h = worst(this.sim, heli);
    if (this.mission !== Mission.Tunnel) {
      if (f < 0.25 && this.fuel >= 0.25) this.say('fuelLow', 2);
      if (f < 0.07 && this.fuel >= 0.07) this.say('fuelOut', 3);
      this.fuel = f;
    }
    if (h < 0.35 && this.health >= 0.35) this.say('wreck', 3); else if (h < 0.75 && this.health >= 0.75) this.say('damage', 2);
    this.health = h;
    this.lowN = air && g(C.n) < 0.82 ? this.lowN + dt : 0;
    if (this.lowN > 0.4) this.say('rotor', 3, true);
    // Lange am Fleck, ohne dass jemand am Seil hängt oder getankt wird
    if (Math.abs(g(C.x) - this.x) > 12 || g(C.hang) >= 0 || (g(C.landed) && f < 0.98) || c[H.storm] > 0) { this.x = g(C.x); this.still = 0; }
    else if (this.once.has('start') && (this.still += dt) > 45) { this.still = 0; this.say('idle', 1); }
    if (this.storm() > 0.6 && air) this.say('thunder', 1, true);
    if (this.mission === Mission.Everest && g(C.y) > 170) this.say('high', 1, true);
    if (this.mission === Mission.Tunnel) {
      const d = c[H.dist];
      if (d > 60 && g(C.x) - c[H.chaser] < 32) this.say('heat', 2);
      if (d >= 400) this.say('shaft', 3, true);
      if (d >= 1000) this.say('deep', 2, true);
      if (d >= 2000) this.say('deeper', 2, true);
    }
    if (c[H.dueWho] >= 0 && c[H.trouble] !== Trouble.Rock) {
      if (c[H.dueLeft] < 20) this.say('medicLow', 3, true); else if (c[H.dueLeft] < c[H.dueMax] / 2) this.say('medicHalf', 1, true);
    }
    if (c[H.total] > 2 && c[H.remaining] === 1 && !g(C.cabin) && c[H.dueWho] !== -2) this.say('last', 1, true);
  }

  /** Ereignisse der Simulation */
  event(k: number, v: number, runner: number) {
    const c = this.sim.cur;
    switch (k) {
      case Ev.Grab: if (v !== runner) this.say('grab', 1, true); break;
      case Ev.Aboard: if (v === Kind.Civil) { const n = Math.max(c[O_HELI + C.cabin], c[H.helis] > 1 ? c[O_HELI + HELI_STRIDE + C.cabin] : 0); if (n >= 4 && c[H.remaining] > n) this.say('full', 2, true); else this.say('aboard', 1, true); } break;
      case Ev.Saved: if (c[H.remaining] > 0) this.say('saved', 1, true); break;
      case Ev.Fell: this.say('fell', 2); break;
      case Ev.Near: this.say('near', 1); break;
      case Ev.Refuel: if (c[H.remaining] > c[O_HELI + C.cabin]) this.say('refuel', 1, true); break;
      case Ev.Shot: this.say('flak', 2, true); break;
      case Ev.Gun: this.say('gun', 1, true); break;
      case Ev.Jet: this.say('jets', 2, true); break;
      case Ev.Drop: if (!v) this.say('dropped', 2); break;
      case Ev.Storm: this.say('bunker', 3); break;
      case Ev.Crash: if (c[H.lives] > 1) this.say('crash', 3); else if (c[H.lives] === 1) this.say('crashLast', 3); break;
      case Ev.Window: this.say(v === Due.Medic ? 'medic' : v === Due.Rock ? 'rock' : 'home', 3); break;
      case Ev.InTime: if (c[H.phase] === Phase.Fly) this.say('medicOk', 2); else this.say('homeOk', 3); break;
      case Ev.Late: if (v < 0) this.say('medicLate', 2); break;
      case Ev.Event: { const cue = ({ [Trouble.Call]: 'extra', [Trouble.Gust]: 'gust', [Trouble.Pad]: 'padShut', [Trouble.Open]: 'padOpen', [Trouble.Fall]: 'rockFall' } as Record<number, Cue>)[v]; if (cue) this.say(cue, 3); break; }
      // Schäden: 21 Stoß, 23 Blatt
      case Ev.Bump: if (v > 3) this.say('bump', 1, true); break;
      case Ev.Blade: this.say('blade', 2, true); break;
      case Ev.Found: this.say('found', 3); break;
      case Ev.Clue: if (v < Q.Deer) this.say('clue', 2); break;
      case Ev.Flare: this.say('flare', 2, true); break;
    }
  }
}
