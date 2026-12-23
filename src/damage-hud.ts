// Anzeige der Schäden: kleine Seitenansicht des Hubschraubers, deren Bauteile die Farbe wechseln, dazu Meldungen und Hinweise.
import { C, Flag, H, Mission, Part, partOf, Phase, type Sim } from './sim';

/** Meldungen aus sim/src/damage.rs: Bauteil * 2 + Stufe, ab 12 besondere Lagen */
const TEXT = [
  'Kufe vorn verbogen', 'Kufe vorn eingeknickt', 'Kufe hinten verbogen', 'Kufe hinten eingeknickt', 'Rotorblätter beschädigt', 'Rotor kurz vorm Abreißen',
  'Heckrotor beschädigt', 'Heckrotor ausgefallen', 'Triebwerk beschädigt', 'Triebwerk fast tot', 'Zelle beschädigt', 'Zelle kurz vorm Bruch',
  'Triebwerk brennt: landen!', 'Feuer gelöscht', 'Rotor abgerissen', 'Nicht mehr flugfähig', 'Alles ausgebessert', 'Angeschlagen heimgebracht', 'Versunken',
];
const GOOD = [13, 16, 17];
/** Text und Farbe einer Meldung. v = Lage + Strafe * 100 + Prämie * 100000 */
export function partToast(v: number): [string, string] {
  const code = v % 100, lose = Math.floor(v / 100) % 1000, win = Math.floor(v / 100000);
  return [`${TEXT[code] ?? ''}${lose ? ` −${lose}` : ''}${win ? ` +${win}` : ''}`, GOOD.includes(code) ? 'good' : 'bad'];
}
/** Zustand des schlechtesten Bauteils 0..1 */
export function worst(sim: Sim, i: number): number {
  const k = sim.cur[64 + i * 32 + C.parts]; let v = 1;
  for (let p = 0; p < 6; p++) v = Math.min(v, partOf(k, p));
  return v;
}
/** Dauerhinweis, solange etwas Ernstes anliegt */
export function damageTip(sim: Sim, i: number): string {
  const g = (f: number) => sim.heli(i, f), flags = sim.cur[64 + i * 32 + C.flags], down = g(C.contacts) > 0 || (flags & Flag.Lying) !== 0;
  if (sim.cur[H.phase] !== Phase.Fly || !g(C.alive)) return '';
  if (g(C.fire) > 0) return down ? 'Stillhalten, die Besatzung löscht' : sim.cur[H.mission] === Mission.Tunnel ? `Triebwerk brennt! Noch ${Math.ceil(g(C.fire))} s` : `Triebwerk brennt: landen! Noch ${Math.ceil(g(C.fire))} s`;
  if (flags & Flag.Stranded) return 'Nicht mehr flugfähig, alle steigen aus';
  if (flags & Flag.Repair) return 'Wird ausgebessert …';
  if (down) return '';
  if (flags & Flag.RotorOff) return 'Rotor weg!';
  if (!g(C.engine) && g(C.n) > 0.2) return g(C.agl) < 14 ? 'Jetzt Schub ziehen und abfangen!' : 'Triebwerk aus! Schub am gelben Pfeil lassen, erst kurz vor dem Boden ziehen';
  if (flags & Flag.Spin) return 'Er dreht sich: Schub weg oder Fahrt aufnehmen';
  return '';
}

const NS = 'http://www.w3.org/2000/svg';
const SHAPE: [Part, string][] = [
  [Part.Tail, 'M44 17 L10 12 L3 3 L0 3 L4 15 L12 17 L44 23z'],
  [Part.Cell, 'M40 14 C48 10 72 10 80 14 C88 18 92 22 92 26 C90 30 80 31 66 31 C52 31 42 26 38 20z'],
  [Part.Engine, 'M44 11 C48 6 62 5 72 10 L70 12 L46 13z'],
  [Part.Rotor, 'M18 1 L104 1 L104 4 L64 4 L64 7 L59 7 L59 4 L18 4z'],
  [Part.Rear, 'M50 32 L53 32 L52 37 L64 37 L64 40 L42 40 L42 37 L49 37z'],
  [Part.Front, 'M73 32 L76 31 L77 37 L86 36 L88 33 L90 35 L87 40 L66 40 L66 37 L74 37z'],
];
const color = (v: number) => (v > 0.85 ? '#ffffffe0' : v > 0.6 ? '#ffe08a' : v > 0.3 ? '#ffb02c' : v > 0 ? '#ff4a32' : '#6b1710');

export class DamageHud {
  private box: HTMLElement;
  private rows: { el: SVGSVGElement; paths: SVGPathElement[]; was: number }[] = [];
  constructor(hud: HTMLElement) {
    this.box = document.createElement('div'); this.box.id = 'dmg'; hud.append(this.box);
    for (let i = 0; i < 2; i++) {
      const el = document.createElementNS(NS, 'svg'); el.setAttribute('viewBox', '-1 0 106 41'); el.setAttribute('aria-label', 'Zustand des Hubschraubers');
      const paths = SHAPE.map(([, d]) => { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); el.append(p); return p; });
      el.style.display = 'none'; this.box.append(el); this.rows.push({ el, paths, was: -1 });
    }
  }
  /** show: welche Hubschrauber dieser Bildschirm zeigt */
  draw(sim: Sim, show: number[]) {
    this.rows.forEach((r, i) => {
      const k = show.includes(i) && i < sim.cur[H.helis] ? sim.cur[64 + i * 32 + C.parts] : -1;
      if (k === r.was) return;
      const v = SHAPE.map(([p]) => (k < 0 ? 1 : partOf(k, p)));
      r.el.style.display = v.some((x) => x <= 0.95) ? '' : 'none';
      v.forEach((x, j) => {
        const p = r.paths[j]; p.setAttribute('fill', color(x));
        if (r.was >= 0 && x < partOf(r.was, SHAPE[j][0]) - 0.03) { p.classList.remove('hurt'); void r.el.getBoundingClientRect(); p.classList.add('hurt'); }
      });
      r.was = k;
    });
  }
}
