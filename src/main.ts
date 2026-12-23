import wasmUrl from './sim.wasm';
import { BTN, C, Ev, H, idle, Kind, Mission, Mode, O_EV, O_PEOPLE, PAD_BASE, PEOPLE_STRIDE, Phase, Q, Sim, St, type PadInput } from './sim';
import { View } from './gfx/view';
import type { Forecast } from './gfx/weather';
import { Controls, type Role, type Steer } from './input';
import { Sound } from './audio';
import { Reporter } from './report';
import { Updater } from './update';
import { drawQR, Link, Lockstep, openCamera, scan, type StartMsg } from './net';

declare const PREVIEW: boolean;
declare const BUILD: string;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const MISSIONS = [
  { id: Mission.School, name: 'Bergsee', text: 'Einfliegen am See: Hol die Gestrandeten von Inseln und Felsnadeln.' },
  { id: Mission.City, name: 'Häuserschlucht', text: 'Menschen auf Dächern, Gerüsten und tief unten auf der Straße. Zwischen den Türmen bleiben nur ein paar Meter Platz.' },
  { id: Mission.Everest, name: 'Mount Everest', text: 'Je höher, desto dünner die Luft und desto weniger Auftrieb. Dazu Böen und Eistürme.' },
  { id: Mission.Tunnel, name: 'Tunnel', text: 'Reine Geschicklichkeit: immer geradeaus, hinter dir die Feuerwalze.' },
  { id: Mission.Commando, name: 'Kommando', text: 'Bleib unter dem Feuer der Flak, setz das Team am roten Kreuz ab und bring die Geiseln nach Hause. Kampfjets auf Abruf.' },
  { id: Mission.Search, name: 'Nachtsuche', text: 'Vermisste im dunklen Tal, und ein Sturm zieht auf. Folge den Spuren, leuchte die Leute an und hol sie heim.' },
];
const MODES = [
  { id: Mode.Duo, name: 'Zwei Hubschrauber', text: 'Jeder fliegt selbst, gerettet wird gemeinsam. Nicht berühren!' },
  { id: Mode.Runner, name: 'Pilot und Sanitäter', text: 'Einer fliegt, der andere seilt sich ab, rennt und springt zu den Verletzten.' },
  { id: Mode.Winch, name: 'Pilot und Winde', text: 'Einer fliegt, der andere steuert das lange Seil.' },
];
const ROLES: Record<number, [Role, Role]> = {
  [Mode.Solo]: ['pilot', 'pilot'], [Mode.Duo]: ['pilot', 'pilot'], [Mode.Runner]: ['pilot', 'runner'], [Mode.Winch]: ['pilotWinchless', 'winch'],
};

// ---------- Gespeichertes ----------
interface Store { best: Record<string, number>; stage: Record<string, number>; steer: Steer; sound: boolean; gfx: string; seenTips: boolean; wx: Forecast }
const store: Store = { best: {}, stage: {}, steer: 'keys', sound: true, gfx: 'auto', seenTips: false, wx: 'auto' };
try { Object.assign(store, JSON.parse(localStorage.getItem('rescuecopter') ?? '{}')); } catch { /* privat surfen */ }
const save = () => { try { localStorage.setItem('rescuecopter', JSON.stringify(store)); } catch { /* egal */ } };

// ---------- Spielzustand ----------
let sim: Sim, view: View, reporter: Reporter, updater: Updater | null = null;
const sound = new Sound();
let playing = false, paused = false, mission: number = Mission.School, stage = 1, mode: number = Mode.Solo, coopMode: number = Mode.Duo;
let pads: Controls[] = [];
let link: Link | null = null, lock: Lockstep | null = null, me = 0;
let acc = 0, last = 0, newBest = false, lastPhase = 0;

const show = (id: string, on: boolean) => { $(id).hidden = !on; };
const fmt = (n: number) => Math.round(n).toLocaleString('de-DE');
const bestKey = () => `${mission}${mode ? `-${mode}` : ''}`;

function toast(text: string, cls = '') {
  const p = document.createElement('p'); p.textContent = text; p.className = cls;
  const box = $('toasts'); box.append(p); while (box.children.length > 3) box.firstChild!.remove();
  setTimeout(() => p.remove(), 1900);
}

// ---------- Menü ----------
function drawMenu() {
  const ul = $('missions'); ul.replaceChildren(...MISSIONS.map((m) => {
    const li = document.createElement('li'), b = document.createElement('button'), s = document.createElement('small');
    b.type = 'button'; b.textContent = m.name; b.setAttribute('aria-pressed', String(m.id === mission));
    const best = store.best[m.id]; s.textContent = best ? (m.id === Mission.Tunnel ? `${fmt(best)} m` : fmt(best)) : '';
    b.append(s); b.onclick = () => { if (mission !== m.id) { mission = m.id; stage = 1; attract(); } drawMenu(); };
    li.append(b); return li;
  }));
  $('blurb').textContent = MISSIONS[mission].text;
  const max = store.stage[mission] ?? 1;
  show('stageBox', mission !== Mission.Tunnel && max > 1);
  $('stageNo').textContent = `Stufe ${stage}`;
  $<HTMLButtonElement>('stageDown').disabled = stage <= 1; $<HTMLButtonElement>('stageUp').disabled = stage >= max;
}
/** Hintergrund im Menü: Hubschrauber steht mit laufendem Rotor am Startplatz */
function attract() {
  sim.start(mission, stage, Mode.Solo, 1); view.focus = 'heli0'; view.menu = 1;
  for (let i = 0; i < 420; i++) sim.step({ ...idle(), col: i < 330 ? 12 : 0 }, idle());
}

function setPads(roles: [Role, 0 | 1][]) {
  for (const p of pads) p.el.remove();
  const jets = mission === Mission.Commando, half = roles.length > 1;
  if (mission === Mission.Tunnel) roles = roles.map(([, i]) => ['pilotWinchless', i]);
  pads = roles.map(([r, i]) => new Controls(r, store.steer, half ? [i] : [0, 1], half ? (i ? 'right' : 'left') : '', jets));
  $('panes').replaceChildren(...pads.map((p) => p.el));
}
function begin(m: number, st: number, md: number, seed: number) {
  mission = m; stage = st; mode = md; playing = true; paused = false; acc = 0; newBest = false; lastPhase = 0; view.menu = 0;
  sim.start(m, st, md, seed); reporter.begin(m, st, md, seed);
  const r = ROLES[md];
  if (md === Mode.Solo) { setPads([[r[0], 0]]); view.focus = 'heli0'; }
  else if (link) { setPads([[r[me], me as 0 | 1]]); view.focus = me === 0 ? 'heli0' : md === Mode.Duo ? 'heli1' : md === Mode.Runner ? 'runner' : 'heli0'; }
  else { setPads([[r[0], 0], [r[1], 1]]); view.focus = md === Mode.Winch ? 'heli0' : 'both'; }
  for (const s of ['menu', 'coop', 'pair', 'pause', 'settings']) show(s, false);
  show('hud', true); show('panes', true);
  show('airBox', m === Mission.Everest); show('dHull', m === Mission.Commando); show('dFuel', m !== Mission.Tunnel); show('dHeat', m === Mission.Search); show('stormBox', m === Mission.Search);
  sound.unlock(); wake();
  if (matchMedia('(pointer: coarse)').matches && !PREVIEW) {
    document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).then(() => (screen.orientation as unknown as { lock?: (o: string) => Promise<void> }).lock?.('landscape')).catch(() => {});
  }
}
function toMenu() {
  link?.close(); link = null; lock = null; playing = false; paused = false;
  for (const p of pads) p.el.remove(); pads = [];
  for (const s of ['hud', 'pause', 'coop', 'pair', 'settings']) show(s, false);
  show('menu', true); attract(); drawMenu(); updater?.check();
}
let wakeLock: { release(): Promise<void> } | null = null;
function wake() {
  const w = (navigator as unknown as { wakeLock?: { request(t: string): Promise<{ release(): Promise<void> }> } }).wakeLock;
  w?.request('screen').then((l) => { wakeLock = l; }).catch(() => {});
}
function pause(on: boolean, title = 'Pause', text = '', cont = 'Weiter') {
  if (!playing) return;
  paused = on; show('pause', on); show('panes', !on);
  $('pauseTitle').textContent = title; $('pauseText').textContent = text; $('resume').textContent = cont;
  sound.suspend(on && !link);
  if (!on) last = performance.now();
}

// ---------- Ablauf eines Schritts ----------
function tick(): boolean {
  let a: PadInput, b: PadInput;
  if (lock) {
    const r = lock.next(() => pads[0].read());
    if (!r) return false;
    [a, b] = r;
  } else {
    a = pads[0]?.read() ?? idle(); b = pads[1]?.read() ?? idle();
  }
  sim.step(a, b); reporter.flight!.push(a, b);
  lock?.after(() => sim.checksum());
  if (!reporter.open) view.events();
  for (let i = 0; i < sim.cur[H.events]; i++) event(sim.cur[O_EV + i * 4], sim.cur[O_EV + i * 4 + 3], sim.cur[O_EV + i * 4 + 1]);
  phase();
  return true;
}
let nearCount = 0;
const CLUES: Partial<Record<Q, string>> = { [Q.Tent]: 'Ein Zelt', [Q.Pack]: 'Ein Rucksack', [Q.Prints]: 'Fußspuren', [Q.Branch]: 'Abgebrochene Äste', [Q.Fire]: 'Ein Lagerfeuer', [Q.Deer]: 'Nur ein Reh', [Q.Crow]: 'Nur eine Vogelscheuche', [Q.Camp]: 'Altes Lager, niemand da' };
function event(k: number, v: number, x: number) {
  if (k !== Ev.Shot || Math.random() < 0.8) sound.event(k);
  const runnerId = sim.cur[H.runner];
  switch (k) {
    case Ev.Grab: if (v !== runnerId && mode !== Mode.Winch) toast('Am Haken! Seil einholen'); break;
    case Ev.Aboard: if (v === Kind.Civil) toast('An Bord', 'good'); break;
    case Ev.Saved: toast(`Gerettet +${v}`, 'good'); break;
    case Ev.Fell: toast('Abgerutscht −50', 'bad'); break;
    case Ev.Near: nearCount++; toast(`Haarscharf +${v}`, 'good'); break;
    case Ev.Soft: toast(`Butterweich gelandet +${v}`, 'good'); break;
    case Ev.Refuel: toast('Tanken läuft'); break;
    case Ev.Life: toast('Ein Hubschrauber extra', 'good'); break;
    case Ev.Secure: toast('Versorgt, bereit zum Abholen', 'good'); break;
    case Ev.Hit: toast('Treffer!', 'bad'); break;
    case Ev.Jet: toast('Kampfjets im Anflug'); break;
    case Ev.Gun: toast(`Flak ausgeschaltet +${v}`, 'good'); break;
    case Ev.Drop: toast(v ? `Abgesetzt, noch ${v}` : 'Team abgesetzt. In Deckung!'); break;
    case Ev.Found: toast('Gefunden!', 'good'); break;
    case Ev.Flare: toast('Eine Leuchtrakete!'); break;
    case Ev.Clue: {
      // Echte Spuren zeigen, wohin es weitergeht
      const c = sim.clues().find((q) => q.kind === v && Math.abs(q.x - x) < 0.5), way = v < Q.Deer && v !== Q.Fire && c ? (c.dir > 0 ? ', weiter nach rechts' : ', weiter nach links') : '';
      toast(`${CLUES[v as Q] ?? ''}${way}`, v < Q.Deer ? 'good' : ''); break;
    }
    case Ev.Storm: toast('Geiseln frei! Hol sie ab', 'good'); break;
    case Ev.Clear: toast(`Stufe geschafft +${v}`, 'good'); break;
  }
}
function phase() {
  const p = sim.cur[H.phase];
  if (p === lastPhase) return;
  lastPhase = p;
  const sc = Math.round(sim.cur[mission === Mission.Tunnel ? H.dist : H.score]);
  if (p === Phase.Clear || p === Phase.Over) {
    const k = bestKey();
    if (sc > (store.best[k] ?? 0)) { newBest = true; store.best[k] = sc; }
    if (p === Phase.Clear) store.stage[mission] = Math.max(store.stage[mission] ?? 1, sim.cur[H.stage] + 1);
    save();
  }
  if (p === Phase.Fly && isOver) { isOver = false; paused = false; show('pause', false); show('panes', true); }
  if (p === Phase.Fly) { for (const c of pads) c.reset(); if (sim.cur[H.stage] > 1 || sim.cur[H.lives] < 3) toast(`Stufe ${sim.cur[H.stage]}`); newBest = false; }
  if (p === Phase.Crash && mission === Mission.Search && sim.cur[H.clock] <= 0) toast('Der Sturm ist da. Einsatz abgebrochen', 'bad');
  if (p === Phase.Crash && sim.cur[H.lives] > 0) toast(sim.cur[H.lives] === 1 ? 'Noch ein Hubschrauber' : `Noch ${sim.cur[H.lives]} Hubschrauber`, 'bad');
  if (p === Phase.Over) {
    const txt = mission === Mission.Tunnel ? `${fmt(sc)} m weit geflogen.` : `${fmt(sc)} Punkte, Stufe ${sim.cur[H.stage]}.`;
    over(newBest ? 'Neuer Rekord!' : 'Schluss für heute', `${txt} ${newBest ? '' : `Dein Rekord: ${fmt(store.best[bestKey()] ?? sc)}${mission === Mission.Tunnel ? ' m' : ''}.`}`);
  }
}
let isOver = false;
function over(title: string, text: string) { isOver = true; show('pause', true); show('panes', false); $('pauseTitle').textContent = title; $('pauseText').textContent = text; $('resume').textContent = 'Nochmal'; }

// ---------- Tipps für den ersten Flug ----------
function tip(): string {
  if (lock?.stalled && lock.stalled > 40) return 'Warte auf das andere Handy …';
  if (paused || isOver) return '';
  const g = (f: number) => sim.heli(0, f), v = sim.view;
  if (sim.cur[H.phase] !== Phase.Fly) return '';
  const touch = matchMedia('(pointer: coarse)').matches;
  if (g(C.n) < 0.85 && g(C.contacts) > 0) return g(C.engine) ? 'Die Turbine läuft hoch …' : touch ? 'Schieb den Schubhebel links ein Stück hoch' : 'Halt W oder ↑, um Schub zu geben';
  if (mission === Mission.Search) {
    if (!g(C.light)) return touch ? 'Ohne Licht findest du niemanden' : 'Taste L schaltet den Scheinwerfer ein';
    if (mode === Mode.Winch && sim.cur[H.time] < 25) return 'Winde: Bei eingeholtem Seil zielst du mit links und rechts den Scheinwerfer';
    if (mode === Mode.Solo && sim.cur[H.found] === 0 && sim.cur[H.objKind] === 4) return Math.abs(sim.cur[H.objX] - g(C.x)) > sim.cur[H.objY] ? '' : sim.cur[H.time] < 60 ? 'Suchgebiet erreicht. Flieg langsam, im Schweben schwenkt das Licht von selbst' : '';
  }
  if (mode !== Mode.Solo) return mode === Mode.Runner && sim.cur[H.time] < 25 ? 'Sanitäter: „Sprung“ bringt dich ans ausgefahrene Seil und wieder runter' : '';
  if (mission === Mission.Commando && sim.cur[H.troops] > 0) {
    if (Math.abs(sim.cur[H.objX] - g(C.x)) < 40) return g(C.ropeOut) ? 'Tief über dem roten Kreuz schweben, das Team seilt sich ab' : 'Seil aus!';
    return sim.cur[H.time] < 20 ? 'Flieg tief: Hinter Hügeln trifft dich die Flak nicht' : '';
  }
  if (mission === Mission.Tunnel) return sim.cur[H.dist] < 20 ? 'Der gelbe Pfeil am Hebel zeigt den Schub zum Schweben' : '';
  if (store.seenTips || mission !== Mission.School) return '';
  if (g(C.contacts) > 0 && sim.cur[H.saved] === 0 && g(C.cabin) === 0) return 'Der gelbe Pfeil am Hebel zeigt, wie viel Schub du zum Schweben brauchst';
  if (g(C.hang) >= 0) return g(C.ropeOut) ? 'Hol das Seil ein' : 'Ruhig halten, gleich an Bord';
  const near = Math.abs(sim.cur[H.objX] - g(C.x));
  if (sim.cur[H.objKind] === 1) {
    if (near > 30) return 'Flieg dem Pfeil nach. Neigen macht Fahrt, gegensteuern bremst';
    if (!g(C.ropeOut)) return 'Fahr das Seil aus';
    return 'Bring den Rettungsring ruhig zu der Person';
  }
  if (sim.cur[H.objKind] === 2) return near > 30 ? 'Zurück zum roten H' : g(C.landed) ? '' : 'Ganz sanft aufsetzen, dann steigen alle aus';
  void v; return '';
}

// ---------- Anzeige ----------
const cache = new Map<string, string>();
const put = (id: string, v: string) => { if (cache.get(id) !== v) { cache.set(id, v); $(id).textContent = v; } };
function dial(id: string, v: number, bad: boolean) {
  const e = $(id), k = v.toFixed(2) + bad; if (cache.get(id) === k) return; cache.set(id, k);
  (e.querySelector('b') as HTMLElement).style.transform = `scaleX(${Math.min(1, Math.max(0, v)).toFixed(2)})`; e.classList.toggle('bad', bad);
}
function hud() {
  const c = sim.cur, i = view.focus === 'heli1' ? 1 : 0, g = (f: number) => sim.heli(i, f);
  put('score', mission === Mission.Tunnel ? `${fmt(c[H.dist])} m` : fmt(c[H.score]));
  const lives = '●'.repeat(Math.max(0, c[H.lives] - 1));
  put('goal', mission === Mission.Tunnel ? '' : mission === Mission.Commando && c[H.troops] > 0 ? `Team an Bord: ${c[H.troops]}` : mission === Mission.Search ? `${c[H.found]} von ${c[H.total]} gefunden, ${c[H.saved]} gerettet` : `Gerettet ${c[H.saved]} von ${c[H.total]}`);
  put('lives', lives ? `Reserve ${lives}` : '');
  const fly = c[H.phase] === Phase.Fly && g(C.alive) > 0, air = g(C.contacts) === 0;
  const lowN = air && g(C.n) < 0.88, lowF = g(C.fuel) < 0.2 && mission !== Mission.Tunnel;
  dial('dRotor', g(C.n), lowN); dial('dFuel', g(C.fuel), lowF); dial('dHull', g(C.health), g(C.health) < 0.45);
  put('alt', mission === Mission.Everest ? `${fmt(5200 + g(C.y) * 11)} m` : `${fmt(Math.max(0, g(C.agl)))} m`);
  if (mission === Mission.Search) { const s = Math.ceil(c[H.clock]); put('storm', `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`); $('stormBox').classList.toggle('bad', s < 45); dial('dHeat', c[H.heat], false); }
  put('air', `${Math.round(g(C.rho) * 100)} %`);
  const w = c[H.wind]; put('wind', Math.abs(w) < 0.6 ? 'still' : `${w > 0 ? '→' : '←'} ${fmt(Math.abs(w) * 3.6)}`);
  sound.warn(fly && !paused && (lowN || (lowF && g(C.fuel) > 0)), performance.now() / 1000);
  const speed = Math.hypot(g(C.vx), g(C.vy)), fire = mission === Mission.Tunnel ? Math.max(0, 1 - (g(C.x) - c[H.chaser]) / 90) : 0;
  sound.engine(g(C.alive) ? g(C.n) : 0, g(C.alive) ? g(C.n1) : 0, g(C.thrust), speed, w, fire, isOver ? 0.25 : 1);
  sound.weather(view.weather.raining, w, isOver ? 0.4 : 1);
  pads.forEach((p, k) => { const h = mode === Mode.Duo ? (link ? me : k) : 0; p.draw(sim.heli(h, C.hover), sim.heli(h, C.ropeOut) > 0, c[H.jetsLeft], sim.heli(h, C.light) > 0); });
  const t = tip(); if (cache.get('tip') !== t) { cache.set('tip', t); $('tip').textContent = t; $('tip').hidden = !t; }
  arrow(i, fly);
}
/** Zielpfeil am Bildrand, solange das Ziel nicht im Bild ist */
function arrow(i: number, on: boolean) {
  const c = sim.cur, e = $('arrow');
  let kind = c[H.objKind], x = c[H.objX], y = c[H.objY];
  if (i === 1) {
    const hx = sim.heli(1, C.x); let best = 1e9; kind = 0;
    if (sim.heli(1, C.cabin) < 4 && sim.heli(1, C.hang) < 0) for (let p = 0; p < c[H.people]; p++) {
      const o = O_PEOPLE + p * PEOPLE_STRIDE, d = Math.abs(c[o] - hx);
      if (c[o + 5] === Kind.Civil && (c[o + 4] === St.Wait || c[o + 4] === St.Chute) && d < best) { best = d; kind = 1; x = c[o]; y = c[o + 1]; }
    }
    if (!kind && c[H.objKind] === 4 && sim.heli(1, C.cabin) === 0) { kind = 4; x = c[H.objX]; y = c[H.objY]; }
    if (!kind) { const b = sim.pads().find((p) => p.kind & PAD_BASE); if (b) { kind = 2; x = (b.x0 + b.x1) / 2; y = b.y; } }
  }
  if (!on || !kind || mission === Mission.Tunnel) { e.style.visibility = 'hidden'; return; }
  // Suchgebiet: Der Pfeil führt nur bis an den Rand, gesucht wird selbst
  const area = kind === 4;
  if (area) {
    const off = x - sim.heli(i, C.x), half = y;
    if (Math.abs(off) < half) { e.style.visibility = 'hidden'; return; }
    x -= Math.sign(off) * half; y = sim.heli(i, C.y) - 2;
  }
  const p = view.project(x, y + 2), w = innerWidth, h = innerHeight;
  const inside = p.x > 0.06 && p.x < 0.94 && p.y > 0.1 && p.y < 0.96;
  e.style.visibility = inside ? 'hidden' : 'visible';
  if (inside) return;
  const cx = Math.min(0.9, Math.max(0.1, p.x)) * w, cy = Math.min(p.x > 0.3 && p.x < 0.7 ? 0.9 : 0.43, Math.max(0.27, p.y)) * h;
  const a = Math.atan2((p.y - 0.42) * h, (p.x - 0.5) * w), left = p.x < 0.5;
  e.style.transform = `translate(${cx}px,${cy}px) translate(${left ? '0' : '-100%'},-50%)`;
  e.style.flexDirection = left ? 'row' : 'row-reverse';
  (e.firstElementChild as HTMLElement).style.transform = `rotate(${a}rad)`;
  e.lastElementChild!.textContent = `${kind === 2 ? 'Basis' : kind === 3 ? 'Absetzpunkt' : area ? 'Suchgebiet' : 'Notruf'} ${fmt(Math.abs(x - sim.heli(i, C.x)))} m`;
}

function frame(now: number) {
  requestAnimationFrame(frame);
  const was = last, dt = Math.min(0.1, (now - last) / 1000); last = now;
  const run = playing ? !paused || !!link : true;
  if (run) {
    acc = Math.min(acc + dt, 0.15);
    while (acc >= 1 / 60) {
      if (playing) { if (!tick()) { acc = Math.min(acc, 1 / 60); break; } }
      else sim.step({ ...idle(), col: 0 }, idle());
      acc -= 1 / 60;
    }
    sim.interpolate(Math.min(1, acc * 60));
  }
  if (reporter.open) { view.render(reporter.frame(dt)); return; }
  if (playing && run) reporter.frameTime(now - was);
  view.render(run ? dt : 0);
  if (playing) hud();
}

// ---------- Koop-Verbindung ----------
let stopScan: (() => void) | null = null;
function endScan() { stopScan?.(); stopScan = null; show('cam', false); }
function pairUI(title: string, text: string, o: { qr?: string; next?: [string, () => void]; share?: string; code?: (s: string) => void; cam?: boolean }) {
  show('coop', false); show('menu', false); show('pair', true);
  $('pairTitle').textContent = title; $('pairText').textContent = text;
  show('qr', !!o.qr); if (o.qr) drawQR($<HTMLCanvasElement>('qr'), o.qr);
  const n = $('pairNext'); n.hidden = !o.next; if (o.next) { n.textContent = o.next[0]; n.onclick = o.next[1]; }
  const s = $('pairShare'); s.hidden = !o.share;
  s.onclick = async () => {
    try { if (navigator.share) await navigator.share({ text: o.share }); else { await navigator.clipboard.writeText(o.share!); s.textContent = 'Kopiert'; setTimeout(() => (s.textContent = 'Als Text senden'), 1500); } } catch { /* abgebrochen */ }
  };
  show('codeBox', !!o.code);
  const inp = $<HTMLInputElement>('code'); inp.value = '';
  inp.oninput = () => { if (inp.value.trim().length > 80) o.code?.(inp.value.trim()); };
  if (o.cam && o.code) void openCamera().then((st) => { if (!st) return; if ($('pair').hidden) { st.getTracks().forEach((t) => t.stop()); return; } show('cam', true); stopScan = scan($<HTMLVideoElement>('cam'), st, (t) => { endScan(); o.code!(t); }); });
}
function wire(l: Link, isHost: boolean) {
  link = l; me = isHost ? 0 : 1;
  l.onClose = () => { if (link !== l) return; link = null; lock = null; toMenu(); show('menu', false); sheetInfo('Verbindung beendet', 'Das andere Handy ist nicht mehr erreichbar.'); };
  const go = (m: StartMsg) => { lock = new Lockstep(l); lock.onDesync = () => { l.close(); link = null; toMenu(); show('menu', false); sheetInfo('Nicht mehr synchron', 'Die beiden Handys rechnen unterschiedlich. Bitte auf beiden dieselbe Version öffnen und neu verbinden.'); }; begin(m.mission, m.stage, m.mode, m.seed); };
  l.onMsg = (m) => { if (m.t === 'start') go(m); if (m.t === 'sum') lock?.check(m.tick, m.sum); };
  l.onOpen = () => {
    endScan();
    if (isHost) { const m: StartMsg = { t: 'start', mission, stage, mode: coopMode, seed: (Math.random() * 60000) | 0 }; go(m); l.send(m); }
    else pairUI('Verbunden', 'Gleich geht es los.', {});
  };
}
function sheetInfo(title: string, text: string) { pairUI(title, text, { next: ['Zum Menü', toMenu] }); }

async function host() {
  pairUI('Einen Moment', 'Die Einladung wird erstellt.', {});
  // Mit Kamerafreigabe gibt der Browser die echte WLAN-Adresse heraus; das klappt auch im Hotspot ohne Internet.
  const cam = await openCamera();
  const l = new Link(true); wire(l, true);
  try {
    const code = await l.offer(); cam?.getTracks().forEach((t) => t.stop());
    const url = `${location.origin}${location.pathname}#j=${code}`;
    pairUI('Einladung zeigen', 'Beide Handys ins gleiche WLAN oder in den Hotspot. Dann diesen Code mit der Kamera des anderen Handys scannen.', {
      qr: url, share: url,
      next: ['Antwort scannen', () => pairUI('Antwort scannen', 'Halte die Kamera auf den Code, den das andere Handy jetzt zeigt.', { cam: true, code: (s) => void l.accept(s).then(() => pairUI('Verbinde …', 'Das dauert ein paar Sekunden.', {})).catch(() => { $('pairText').textContent = 'Dieser Code passt nicht. Bitte den Antwort-Code scannen.'; }) })],
    });
  } catch { sheetInfo('Das hat nicht geklappt', 'Dieser Browser konnte keine Verbindung vorbereiten.'); }
}
function join(code?: string) {
  const use = async (s: string) => {
    endScan(); pairUI('Einen Moment', 'Die Antwort wird erstellt.', {});
    const l = new Link(false); wire(l, false);
    try {
      const a = await l.answer(s);
      pairUI('Antwort zeigen', 'Tippe auf dem ersten Handy auf „Antwort scannen“ und halte es über diesen Code.', { qr: a, share: a });
    } catch { link = null; sheetInfo('Code nicht lesbar', 'Bitte scanne die Einladung noch einmal.'); }
  };
  if (code) void use(code);
  else pairUI('Einladung scannen', 'Halte die Kamera auf den Code auf dem ersten Handy.', { cam: true, code: (s) => void use(s) });
}

// ---------- Knöpfe ----------
function seg(id: string, get: () => string, set: (v: string) => void) {
  const bs = [...$(id).querySelectorAll('button')];
  const draw = () => bs.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === get())));
  bs.forEach((b) => (b.onclick = () => { set(b.dataset.v!); save(); draw(); })); draw();
}
function applyGfx() { view.auto = store.gfx === 'auto'; view.setQuality(store.gfx === 'auto' ? 2 : Number(store.gfx)); }
function drawCoop() {
  $('coopModes').replaceChildren(...MODES.map((m) => {
    const b = document.createElement('button'), t = document.createElement('b'), s = document.createElement('span');
    b.type = 'button'; t.textContent = m.name; s.textContent = m.text; b.append(t, s); b.setAttribute('aria-pressed', String(coopMode === m.id));
    b.onclick = () => { coopMode = m.id; drawCoop(); }; return b;
  }));
  const bad = mission === Mission.Tunnel && coopMode !== Mode.Duo;
  $('coopFor').textContent = bad ? 'Im Tunnel gibt es niemanden zu retten. Dort geht nur „Zwei Hubschrauber“.' : `Mission: ${MISSIONS[mission].name}`;
  const net = !PREVIEW && 'RTCPeerConnection' in window;
  for (const i of ['coopLocal', 'coopHost']) $<HTMLButtonElement>(i).hidden = bad || (i === 'coopHost' && !net);
  show('coopJoin', net);
  $('coopNote').textContent = net ? 'Zwei Handys verbinden sich direkt über WLAN oder Hotspot, ganz ohne Internet-Server. Bluetooth geht im Browser leider nicht.' : 'Hier teilt ihr euch einen Bildschirm: links Pilot, rechts Partner. Zwei Handys verbinden geht nur in der installierten Version.';
}
/** Fehler melden: erst das Bild sichern, dann anhalten und den Rückblick öffnen */
function report() {
  reporter.capture();
  if (playing && !paused && !isOver) pause(true, 'Pause', link ? 'Das Spiel läuft auf dem anderen Handy weiter.' : '');
  void reporter.show();
}
function bind() {
  document.querySelectorAll<HTMLElement>('[data-report]').forEach((b) => (b.onclick = report));
  $('play').onclick = () => begin(mission, stage, Mode.Solo, 1);
  $('stageDown').onclick = () => { stage--; attract(); drawMenu(); };
  $('stageUp').onclick = () => { stage++; attract(); drawMenu(); };
  document.querySelectorAll<HTMLElement>('[data-go]').forEach((b) => (b.onclick = () => { if (b.dataset.go === 'coop') drawCoop(); show('menu', false); show(b.dataset.go!, true); }));
  document.querySelectorAll<HTMLElement>('[data-back]').forEach((b) => (b.onclick = () => { show('coop', false); show('settings', false); if (playing) show('pause', true); else show('menu', true); }));
  $('coopLocal').onclick = () => { me = 0; begin(mission, stage, coopMode, 1); };
  $('coopHost').onclick = () => void host();
  $('coopJoin').onclick = () => join();
  $('pairCancel').onclick = () => { endScan(); toMenu(); };
  $('pauseBtn').onclick = () => pause(true, 'Pause', link ? 'Das Spiel läuft auf dem anderen Handy weiter.' : '');
  $('resume').onclick = () => {
    if (isOver) { isOver = false; show('pause', false); show('panes', true); for (const p of pads) { p.reset(); p.press(BTN.again); } last = performance.now(); paused = false; }
    else pause(false);
  };
  $('toSettings').onclick = () => { show('pause', false); show('settings', true); };
  $('quit').onclick = () => { isOver = false; sound.suspend(false); sound.engine(0, 0, 0, 0, 0, 0, 0); sound.weather(0, 0, 0); toMenu(); };
  seg('setSteer', () => store.steer, (v) => { store.steer = v as Steer; if (playing) { const r = ROLES[mode]; setPads(mode === Mode.Solo ? [[r[0], 0]] : link ? [[r[me], me as 0 | 1]] : [[r[0], 0], [r[1], 1]]); } });
  seg('setSound', () => (store.sound ? '1' : '0'), (v) => { store.sound = v === '1'; sound.set(store.sound); });
  seg('setGfx', () => store.gfx, (v) => { store.gfx = v; applyGfx(); });
  seg('setWx', () => store.wx, (v) => { store.wx = v as Forecast; view.weather.forecast = store.wx; });
  addEventListener('keydown', (e) => { if (e.code === 'Escape' && !reporter.open && playing && !isOver) pause(!paused); });
  addEventListener('resize', () => view.resize());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (playing && !link && !paused && !isOver) pause(true); sound.suspend(true); }
    else { last = performance.now(); if (!paused || link) sound.suspend(false); if (playing) wake(); }
  });
  addEventListener('contextmenu', (e) => { if (!(e.target as HTMLElement).matches?.('input,textarea')) e.preventDefault(); });
  document.addEventListener('gesturestart', (e) => e.preventDefault());
}

async function boot() {
  sound.on = store.sound;
  const [bytes] = await Promise.all([
    fetch(wasmUrl).then((r) => r.arrayBuffer()),
    document.fonts.load('700 20px "Barlow Condensed"'), document.fonts.load('500 20px "Barlow Condensed"'),
  ]);
  sim = await Sim.load(bytes);
  sim.start(mission, 1, Mode.Solo, 1);
  view = new View($<HTMLCanvasElement>('c'), sim);
  reporter = new Reporter(view, sim, bytes, () => ({ steer: store.steer, coop: link ? `zwei Geräte, Spieler ${me + 1}` : mode ? 'ein Gerät' : '' }), () => { last = performance.now(); });
  applyGfx(); view.weather.forecast = store.wx; view.weather.onThunder = (v, d) => sound.thunder(v, d);
  bind(); attract(); drawMenu();
  Object.assign(window, { rescuecopter: { sim, view, begin, reporter, state: () => ({ playing, paused, mission, mode, linked: !!link }) } });
  last = performance.now(); requestAnimationFrame(frame);
  $('load').remove();
  const j = location.hash.match(/#j=([\w-]+)/);
  if (j) { history.replaceState(null, '', location.pathname); join(j[1]); }
  $('version').textContent = `Version ${BUILD.split('/')[0]}`;
  if (!PREVIEW) {
    updater = new Updater(() => show('update', true));
    $('update').onclick = () => { $<HTMLButtonElement>('update').disabled = true; $('update').textContent = 'Wird geladen …'; updater!.apply(); };
  }
  void wakeLock;
}
boot().catch((e) => { const p = document.querySelector('#load p'); if (p) p.textContent = `Start fehlgeschlagen: ${e instanceof Error ? e.message : e}`; console.error(e); });
