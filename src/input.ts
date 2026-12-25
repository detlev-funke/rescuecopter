import { BTN, idle, type PadInput } from './sim';

export type Role = 'pilot' | 'pilotWinchless' | 'runner' | 'winch';
/** pro: rechts ein Stick, der die Nase kippt, statt sie auf einen Winkel zu stellen, links Schub und Pedale in einem Griff */
export type Steer = 'keys' | 'slider' | 'pro';
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

const KEYS = [
  { up: ['KeyW'], down: ['KeyS'], left: ['KeyA'], right: ['KeyD'], act: ['Space', 'KeyE'], jets: ['KeyQ'], light: ['KeyL'], ped: ['KeyZ', 'KeyX'] },
  { up: ['ArrowUp'], down: ['ArrowDown'], left: ['ArrowLeft'], right: ['ArrowRight'], act: ['Enter', 'ShiftRight'], jets: ['KeyJ', 'KeyP'], light: ['KeyK'], ped: ['Comma', 'Period'] },
];
const held = new Set<string>();
const typed = new Set<string>();
addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).matches?.('input,textarea')) return;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code) && !(e.target as HTMLElement).matches?.('button')) e.preventDefault();
  if (!e.repeat) typed.add(e.code);
  held.add(e.code);
});
addEventListener('keyup', (e) => held.delete(e.code));
addEventListener('blur', () => held.clear());

const svg = (p: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
const ICON = {
  left: svg('<path d="M15 4 7 12l8 8"/>'), right: svg('<path d="m9 4 8 8-8 8"/>'),
  rope: svg('<path d="M12 2v11"/><circle cx="12" cy="17" r="4"/>'), jets: svg('<path d="M3 13l18-7-6 8 2 6-5-4-4 3v-4z"/>'),
  jump: svg('<path d="M12 20V5"/><path d="m6 11 6-6 6 6"/>'),
  light: svg('<path d="M9 2h6v4l2 4H7l2-4z"/><path d="M8 13 5 21M12 13v8M16 13l3 8"/>'),
};

/** Bedienfeld eines Spielers: Touch-Flächen plus Tastatur. */
export class Controls {
  readonly el = document.createElement('div');
  private col = 0; private cyc = 0; private aux = 0; private down = 0; private latch = 0;
  private lever: HTMLElement | null = null;
  private thumb: HTMLElement | null = null;
  private mark: HTMLElement | null = null;
  private knob: HTMLElement | null = null;
  private ropeBtn: HTMLElement | null = null;
  private jetBtn: HTMLElement | null = null;
  private lightBtn: HTMLElement;
  private arrows: HTMLElement[] = [];
  private tilt: HTMLElement | null = null;
  private pro = false; private ped = 0; private keyCyc = 0;
  /** Wie lange Stick und Pedale schon benutzt wurden, in Sekunden */
  readonly used = { cyc: 0, ped: 0 };

  constructor(private role: Role, private steer: Steer, private keys: number[], half: '' | 'left' | 'right', jets: boolean) {
    this.el.className = `pane ${half} ${role}`;
    const pilot = role === 'pilot' || role === 'pilotWinchless';
    this.pro = pilot && steer === 'pro';
    if (pilot) this.throttle();
    if (role === 'winch') this.winch();
    this.steering();
    const acts = document.createElement('div');
    acts.className = 'acts';
    if (role === 'pilot') this.ropeBtn = this.button(acts, 'rope', 'Seil', BTN.rope);
    if (role === 'runner') this.button(acts, 'jump', 'Sprung', BTN.jump);
    this.lightBtn = this.button(acts, 'light', 'Licht', BTN.light);
    if (jets && role !== 'runner') this.jetBtn = this.button(acts, 'jets', 'Jets', BTN.jets);
    this.el.append(acts);
  }
  private button(p: HTMLElement, icon: keyof typeof ICON, text: string, bit: number) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = `act ${icon}`; b.innerHTML = `${ICON[icon]}<span>${text}</span>`; b.tabIndex = -1;
    const up = () => { this.down &= ~bit; b.classList.remove('on'); };
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); b.setPointerCapture(e.pointerId); this.down |= bit; this.latch |= bit; b.classList.add('on'); });
    for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(n, up);
    p.append(b);
    return b;
  }
  private zone(cls: string, html: string, on: (e: PointerEvent, first: boolean) => void, off: () => void) {
    const z = document.createElement('div');
    z.className = `zone ${cls}`; z.innerHTML = html;
    let id = -1;
    z.addEventListener('pointerdown', (e) => { if (id >= 0) return; e.preventDefault(); id = e.pointerId; z.setPointerCapture(id); on(e, true); });
    z.addEventListener('pointermove', (e) => { if (e.pointerId === id) on(e, false); });
    const end = (e: PointerEvent) => { if (e.pointerId === id) { id = -1; off(); } };
    z.addEventListener('pointerup', end); z.addEventListener('pointercancel', end); z.addEventListener('lostpointercapture', end);
    this.el.append(z);
    return z;
  }
  private throttle() {
    let y0 = 0, c0 = 0, x0 = 0;
    const z = this.zone(`throttle${this.pro ? ' pro' : ''}`, '<div class="lever"><i class="fill"></i><i class="mark"></i><b></b></div><span class="cap">Schub</span>', (e, first) => {
      if (first) { y0 = e.clientY; c0 = this.col; x0 = e.clientX; }
      if (this.pro) {
        // Pedale: erst deutlich seitlich ziehen. Kleines Abdriften beim Schubgeben zieht den Nullpunkt mit.
        const dx = e.clientX - x0, far = Math.max(0, Math.abs(dx) - 18);
        if (!far) x0 += dx * 0.15;
        this.ped = clamp(far / 40, 0, 1) * Math.sign(dx);
      }
      this.col = clamp(c0 + (y0 - e.clientY) / (this.lever!.clientHeight * 0.95), 0, 1);
      if (this.col === 0 || this.col === 1) { y0 = e.clientY; c0 = this.col; }
    }, () => { this.ped = 0; });
    this.lever = z.querySelector('.lever'); this.thumb = z.querySelector('b'); this.mark = z.querySelector('.mark');
  }
  private winch() {
    let y0 = 0;
    const z = this.zone('throttle winchzone', '<div class="lever"><i class="mid"></i><b></b></div><span class="cap">Winde</span>', (e, first) => {
      if (first) y0 = e.clientY;
      this.aux = clamp((e.clientY - y0) / 60, -1, 1);
    }, () => { this.aux = 0; });
    this.lever = z.querySelector('.lever'); this.thumb = z.querySelector('b');
  }
  private steering() {
    let x0 = 0;
    if (this.steer !== 'keys') {
      const z = this.zone(`steer slider${this.pro ? ' pro' : ''}`, `<div class="rail"><i></i>${this.pro ? '<u></u>' : ''}<b></b></div>`, (e, first) => {
        if (first) x0 = e.clientX;
        const v = (e.clientX - x0) / 62;
        this.cyc = Math.abs(v) < 0.08 ? 0 : clamp(v, -1, 1);
      }, () => { this.cyc = 0; });
      this.knob = z.querySelector('b'); this.tilt = z.querySelector('u');
      return;
    }
    const z = this.zone('steer keys', `<div class="arrow">${ICON.left}</div><div class="arrow">${ICON.right}</div>`, (e) => {
      const r = z.getBoundingClientRect();
      this.cyc = e.clientX < r.left + r.width / 2 ? -1 : 1;
    }, () => { this.cyc = 0; });
    this.arrows = [...z.querySelectorAll<HTMLElement>('.arrow')];
  }
  /** Beim Wechsel der Steuerung im Flug bleibt der Schub stehen */
  keep(old: Controls | undefined) { if (old) this.col = old.col; }
  reset() { this.col = 0; this.cyc = 0; this.ped = 0; this.keyCyc = 0; this.aux = 0; this.down = 0; this.latch = 0; typed.clear(); }
  press(bit: number) { this.latch |= bit; }

  /** Einmal pro Simulationsschritt abfragen */
  read(): PadInput {
    const r = idle();
    let cyc = this.cyc, key = 0, aux = this.pro ? this.ped : this.aux, btn = this.down | this.latch;
    const any = (c: string[], s: Set<string>) => c.some((k) => s.has(k));
    for (const i of this.keys) {
      const k = KEYS[i];
      const side = (any(k.right, held) ? 1 : 0) - (any(k.left, held) ? 1 : 0);
      if (this.pro) {
        key = key || side;
        const p = (held.has(k.ped[1]) ? 1 : 0) - (held.has(k.ped[0]) ? 1 : 0); if (p) aux = p;
      } else if (side || any(k.left, held)) cyc = side;
      const v = (any(k.up, held) ? 1 : 0) - (any(k.down, held) ? 1 : 0);
      if (this.role === 'winch') { if (v) aux = -v; }
      else if (this.role === 'runner') { if (any(k.up, held)) btn |= BTN.jump; }
      else this.col = clamp(this.col + v / 75, 0, 1);
      const bit = this.role === 'runner' ? BTN.jump : this.role === 'winch' ? 0 : BTN.rope;
      if (any(k.act, held) || any(k.act, typed)) btn |= bit;
      if (any(k.jets, held) || any(k.jets, typed)) btn |= BTN.jets;
      if (any(k.light, held) || any(k.light, typed)) btn |= BTN.light;
      for (const c of [...k.act, ...k.jets, ...k.light]) typed.delete(c);
    }
    this.latch = 0;
    if (this.pro) {
      // Tasten schlagen den Stick nicht schlagartig voll aus: Antippen kippt nur ein paar Grad
      const step = key ? 0.07 : 0.2; this.keyCyc += clamp(key - this.keyCyc, -step, step);
      if (this.keyCyc) cyc = this.keyCyc;
      btn |= BTN.pro;
      if (cyc) this.used.cyc += 1 / 60; if (aux) this.used.ped += 1 / 60;
    }
    r.col = Math.round(this.col * 255); r.cyc = Math.round(cyc * 100); r.aux = Math.round(aux * 100); r.btn = btn;
    if (this.arrows.length) { this.arrows[0].classList.toggle('on', cyc < 0); this.arrows[1].classList.toggle('on', cyc > 0); }
    if (this.knob) this.knob.style.transform = `translateX(${cyc * 62}px)`;
    return r;
  }
  /** @param th Neigung in rad: die gelbe Marke am Stick, Mitte = waagerecht */
  draw(hover: number, ropeOut: boolean, jetsLeft: number, light: boolean, th: number) {
    if (this.tilt) this.tilt.style.transform = `translateX(${clamp(th / 0.8, -1, 1) * 78}px)`;
    this.lightBtn.classList.toggle('out', light);
    if (this.thumb && this.lever) {
      const h = this.lever.clientHeight;
      const v = this.role === 'winch' ? 0.5 - this.aux * 0.45 : this.col;
      this.thumb.style.transform = `translate(${this.ped * 12}px,${-v * h}px)`;
      this.lever.style.setProperty('--v', String(v));
      if (this.mark) this.mark.style.transform = `translateY(${-hover * h}px)`;
    }
    if (this.ropeBtn) {
      this.ropeBtn.classList.toggle('out', ropeOut);
      this.ropeBtn.lastElementChild!.textContent = ropeOut ? 'Seil ein' : 'Seil aus';
    }
    if (this.jetBtn) { this.jetBtn.lastElementChild!.textContent = `Jets ${jetsLeft}`; this.jetBtn.classList.toggle('off', jetsLeft === 0); }
  }
}
