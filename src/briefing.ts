// Einweisung vor dem Start, Auswertung nach der Stufe und die Einsatzakte. Alles sind normale Tafeln vor oder nach dem Flug.
import { H, K, Kind, Mission, O_GUNS, O_PEOPLE, PAD_BASE, PAD_FUEL, PAD_LZ, PEOPLE_STRIDE, type Sim } from './sim';
import { AGAIN, at, chapters, FINALE, nextUp, POOL, SEARCH, SHAFT, STORY, type Camp } from './story';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const fmt = (n: number) => Math.round(n).toLocaleString('de-DE');
export const clock = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;
function el(tag: string, text = '', cls = '') { const e = document.createElement(tag); e.textContent = text; if (cls) e.className = cls; return e; }
/** Funkzeile oder Bemerkung: Name fett, Text dahinter, ohne Kasten */
function said(who: string, text: string) { const p = el('p', '', 'said'); p.append(el('b', who), ` ${text}`); return p; }
const TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 13l5 5 9-12"/></svg>', DASH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 12h10"/></svg>';
const GOALS: [bit: number, name: (par: number) => string][] = [
  [1, (p) => `in ${clock(p)} zurück`], [2, () => 'ohne Kratzer'], [4, () => 'niemand fällt, niemand wartet zu lang'],
];

// ---------- Lageskizze ----------
/** Zeichnet das wirkliche Gelände der Stufe als Seitenansicht: Basis, Tankplatz, Leute, Flak. */
export function sketch(cv: HTMLCanvasElement, sim: Sim, mission: number) {
  const w = cv.clientWidth || 320, h = cv.clientHeight || 120, dpr = Math.min(3, devicePixelRatio || 1);
  cv.width = w * dpr; cv.height = h * dpr;
  const g = cv.getContext('2d')!; g.scale(dpr, dpr); g.lineJoin = 'round';
  const c = sim.cur, tunnel = mission === Mission.Tunnel, x0 = tunnel ? -20 : c[H.x0], x1 = tunnel ? SHAFT + 50 : c[H.x1];
  const X = (x: number) => ((x - x0) / (x1 - x0)) * w, step = (x1 - x0) / w, xs = Array.from({ length: Math.ceil(w) + 1 }, (_, i) => x0 + i * step);
  const solids = tunnel ? [] : sim.solids().filter((s) => s.x1 > x0 && s.x0 < x1);
  let lo = 1e9, hi = -1e9;
  for (const x of xs) { const y = sim.ground(x); lo = Math.min(lo, y); hi = Math.max(hi, tunnel ? sim.ceiling(x) : y); }
  for (const s of solids) hi = Math.max(hi, s.y1);
  if (c[H.water] > -900) lo = Math.min(lo, c[H.water]) + 6;
  // Randwände der Level sind hoch und uninteressant
  const top = 20, bot = 16, ky = (h - top - bot) / Math.max(30, hi - lo), Y = (y: number) => h - bot - (Math.max(lo, y) - lo) * ky;
  g.strokeStyle = '#ffffff24'; g.lineWidth = 1;
  for (let x = 0; x < x1; x += 100) { g.beginPath(); g.moveTo(X(x), 0); g.lineTo(X(x), h); g.stroke(); }
  if (c[H.water] > -900) { g.fillStyle = '#9fd4ee66'; g.fillRect(0, Y(c[H.water]), w, h); }
  const land = (f: (x: number) => number, edge: number) => {
    g.beginPath(); xs.forEach((x, i) => (i ? g.lineTo(X(x), Y(f(x))) : g.moveTo(X(x), Y(f(x)))));
    g.strokeStyle = '#fff'; g.lineWidth = 1.6; g.stroke(); g.lineTo(w, edge); g.lineTo(0, edge); g.closePath(); g.fillStyle = '#ffffff30'; g.fill();
  };
  g.strokeStyle = '#ffffffc0'; g.lineWidth = 1.2;
  for (const s of solids) {
    const a = X(s.x0), b = Y(s.y1), ww = Math.max(1.5, X(s.x1) - a), hh = Math.min(h, Y(Math.max(lo, s.y0))) - b;
    if (s.kind === K.RoofBox) continue;
    if (ww < 3 || s.kind === K.CraneJib) { g.fillStyle = '#ffffffc0'; g.fillRect(a, b, ww, Math.max(1.5, hh)); }
    else { g.fillStyle = '#ffffff2b'; g.fillRect(a, b, ww, hh); g.strokeRect(a, b, ww, hh); }
  }
  land((x) => sim.ground(x), h); if (tunnel) land((x) => sim.ceiling(x), 0);
  g.font = '700 13px "Barlow Condensed", sans-serif'; g.textAlign = 'center';
  const label = (t: string, x: number, y: number, col = '#fff') => {
    const m = g.measureText(t).width / 2 + 3; g.fillStyle = col; g.fillText(t, Math.min(w - m, Math.max(m, x)), y);
  };
  if (tunnel) {
    const f = g.createLinearGradient(0, 0, X(40), 0); f.addColorStop(0, '#ff5a1e'); f.addColorStop(1, '#ff5a1e00'); g.fillStyle = f; g.fillRect(0, 0, X(40), h);
    label('Feuer', X(4), 13); const s = X(SHAFT); g.fillStyle = '#ffd23c'; g.fillRect(s - 3, 0, 6, Y(sim.ceiling(SHAFT)) + 2);
    label(`Lichtschacht ${SHAFT} m`, s, h - 4, '#ffd23c'); return;
  }
  g.font = '500 12px "Barlow Condensed", sans-serif'; label('100 m', X(150), h - 3, '#ffffffb0'); g.font = '700 13px "Barlow Condensed", sans-serif';
  for (const p of sim.pads()) {
    const x = X((p.x0 + p.x1) / 2), y = Y(p.y);
    if (p.kind & PAD_BASE) { g.fillStyle = '#e0301e'; g.beginPath(); g.arc(x, y - 8, 8, 0, 7); g.fill(); g.fillStyle = '#fff'; g.fillText('H', x, y - 3.5); label('Basis', x, y - 20); }
    else if (p.kind & PAD_LZ) { g.strokeStyle = '#ff5a3c'; g.lineWidth = 3; g.beginPath(); g.moveTo(x - 6, y - 12); g.lineTo(x + 6, y); g.moveTo(x + 6, y - 12); g.lineTo(x - 6, y); g.stroke(); label('Absetzpunkt', x, y - 17); }
    else if (p.kind & PAD_FUEL) { g.fillStyle = '#fff'; g.fillRect(x - 4, y - 9, 8, 9); label('Sprit', x, y - 12); }
  }
  if (mission === SEARCH) {
    // Wo sie sind, weiß niemand: nur das Suchgebiet
    const a = X(x0 + (x1 - x0) * 0.24); g.setLineDash([5, 5]); g.strokeStyle = '#ffd23c'; g.lineWidth = 1.5; g.strokeRect(a, 18, w - a - 6, h - 26); g.setLineDash([]); label('Suchgebiet', (a + w) / 2, 13, '#ffd23c'); return;
  }
  for (let i = 0; i < c[H.guns]; i++) { const x = X(c[O_GUNS + i * 4]), y = Y(c[O_GUNS + i * 4 + 1]); g.fillStyle = '#ff5a3c'; g.beginPath(); g.moveTo(x, y - 11); g.lineTo(x + 6, y); g.lineTo(x - 6, y); g.fill(); }
  if (mission !== Mission.Commando) for (let i = 0; i < c[H.people]; i++) {
    const o = O_PEOPLE + i * PEOPLE_STRIDE; if (c[o + 5] !== Kind.Civil) continue;
    const x = X(c[o]), y = Y(c[o + 1]) - 6; g.fillStyle = '#ffd23c'; g.strokeStyle = '#2a1400'; g.lineWidth = 1.5; g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); g.stroke();
  }
}

// ---------- Einweisung ----------
export function briefing(sim: Sim, mission: number, name: string, stage: number, flights: number, start: string, go: () => void, back: () => void) {
  const s = STORY[mission], c = sim.cur;
  if (!s) { go(); return; }
  $('bDay').textContent = `${s.day} · ${s.place}`;
  $('bTitle').textContent = stage > 1 ? `${name}, Stufe ${stage}` : name;
  const r = s.remark[(stage - 1 + flights) % s.remark.length];
  $('bText').replaceChildren(el('p', at(s.call, stage)), said(r.who, r.text));
  const facts = [...s.hazards], par = c[H.par];
  if (mission === Mission.Commando) facts[0] = `${c[H.guns]} Flakstellungen auf den Kuppen: Hinter Dünen treffen sie dich nicht`;
  $('bFacts').replaceChildren(el('li', s.goal, 'aim'), ...facts.map((f) => el('li', f)));
  $('bGoals').textContent = par > 0 ? `Je +50 Punkte: ${GOALS.map((g) => g[1](par)).join(', ')}.` : '';
  $('bGo').textContent = start; $('bGo').onclick = go; $('bBack').onclick = back;
  $('brief').hidden = false; $('brief').scrollTop = 0; $('bBody').scrollTop = 0;
  sketch($<HTMLCanvasElement>('bMap'), sim, mission);
}

// ---------- Auswertung ----------
export interface Result {
  mission: number; stage: number; name: string; over: boolean; record: boolean; best: number; first: boolean;
  camp: Camp; have: number[]; names: (m: number) => string;
  /** Wie die Fristen ausgingen: rechtzeitig, zu spät */
  onTime: number; late: number;
}
/** Füllt die Auswertung. Liefert den nächsten Einsatz der Handlung, −2 für den Schluss, −1 für nichts. */
export function debrief(sim: Sim, r: Result): number {
  const c = sim.cur, s = STORY[r.mission], tunnel = r.mission === Mission.Tunnel, saved = c[H.saved], total = c[H.total];
  const out: HTMLElement[] = [], d = c[H.dist];
  $('dDay').textContent = tunnel ? 'Militärstollen' : `${r.name}, Stufe ${r.stage}`;
  $('dTitle').textContent = !s ? (r.over ? 'Schluss für heute' : 'Geschafft') : tunnel ? (d >= SHAFT ? s.done[0] : 'Vor dem Lichtschacht Schluss') : r.over ? 'Schluss für heute' : at(s.done, r.stage);
  if (s) {
    if (tunnel) {
      out.push(el('p', s.fates[r.camp.flights % s.fates.length]));
      if (d < SHAFT && !r.camp.done[r.mission]) out.push(el('p', `Noch ${fmt(SHAFT - d)} m, dann hätte das Betriebsbuch Funk gehabt.`));
    } else if (r.over) out.push(el('p', s.lost));
    else {
      const n = s.fates.length, k = (r.stage - 1) * 2;
      for (let i = 0; i < Math.min(2, saved); i++) out.push(el('p', s.fates[(k + i) % n]));
      if (r.late) out.push(said('Ada', 'Der dringende Fall liegt noch auf der Intensivstation. Er wird wieder. Aber er wird uns die Minuten vorrechnen.'));
      else if (r.onTime) out.push(said('Ada', 'Der dringende Fall sitzt schon wieder aufrecht und beschwert sich über das Essen.'));
    }
    if (r.first && r.camp.done[r.mission]) out.push(el('p', s.found, 'found'));
    else if (r.camp.end && !r.over && !tunnel && r.mission !== Mission.Commando && r.stage % 2) out.push(el('p', AGAIN[r.camp.end]));
  }
  $('dText').replaceChildren(...out);
  const pts = tunnel ? `${fmt(d)} m` : `${fmt(c[H.score])} Punkte`;
  const li: HTMLElement[] = [el('li', pts, 'big')];
  li.push(el('li', r.record ? 'Neuer Rekord' : `Rekord ${fmt(r.best)}${tunnel ? ' m' : ''}`, r.record ? 'good' : ''));
  if (!tunnel) li.push(el('li', `Gerettet ${saved} von ${total}`));
  if (!r.over && c[H.par] > 0) for (const [bit, name] of GOALS) {
    const ok = (c[H.goals] & bit) > 0, e = el('li', '', ok ? 'goal ok' : 'goal'); e.innerHTML = ok ? TICK : DASH; e.append(name(c[H.par])); li.push(e);
  }
  $('dStats').replaceChildren(...li);
  const next = nextUp(r.camp, r.have);
  return next >= 0 ? (next === r.mission ? -1 : next) : r.camp.end ? -1 : -2;
}

// ---------- Akte und Schluss ----------
export function caseFile(camp: Camp, have: number[], names: (m: number) => string, decide: (id: string) => void) {
  const list = chapters(have), next = nextUp(camp, have), rows: HTMLElement[] = [el('p', POOL)];
  for (const m of list) {
    const s = STORY[m], e = document.createElement('section'); e.append(el('h3', `${s.day} · ${names(m)}`));
    e.append(el('p', camp.done[m] ? s.found : m === next ? 'Als Nächstes. Eine geschaffte Stufe genügt.' : 'Offen.', camp.done[m] ? '' : 'dim')); rows.push(e);
  }
  if (next < 0) {
    const e = document.createElement('section'); e.className = 'end'; e.append(el('h3', FINALE.title), el('p', camp.end ? FINALE.end[camp.end] : FINALE.text));
    const opts = el('div', '', 'opts two');
    for (const o of FINALE.options) {
      const b = document.createElement('button'); b.type = 'button'; b.append(el('b', o.name), el('span', o.text)); b.setAttribute('aria-pressed', String(camp.end === o.id)); b.onclick = () => decide(o.id); opts.append(b);
    }
    if (camp.end) e.append(el('p', 'Du kannst dich auch anders entscheiden:', 'dim'));
    e.append(opts); rows.push(e);
  }
  $('fList').replaceChildren(...rows);
}
