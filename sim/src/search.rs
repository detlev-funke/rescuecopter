//! Suchscheinwerfer aller Missionen und die Regeln der Nachtsuche.
//!
//! Der Scheinwerfer zielt von selbst: Beide Daumen sind mit Schub und Neigung beschäftigt. Im Flug leuchtet er voraus,
//! im Schweben schwenkt er langsam über alles unter sich, und was er dabei streift, hält er fest.
use crate::game::*;
use crate::heli::*;
use crate::math::*;
use crate::world::*;

const PI: f32 = std::f32::consts::PI;
/// Halber Öffnungswinkel, in dem jemand als angeleuchtet gilt; das Bild in src/gfx/searchlight.ts ist genauso breit.
pub const CONE: f32 = 0.16;
/// So lange muss das Licht auf einer Person oder einer Spur liegen
const DWELL: f32 = 0.9;
pub const MAX_CLUES: usize = 24;

pub const Q_TORCH: u8 = 1;
pub const Q_VEST: u8 = 2;
pub const Q_TENT: u8 = 3;
pub const Q_PACK: u8 = 4;
pub const Q_PRINTS: u8 = 5;
pub const Q_BRANCH: u8 = 6;
pub const Q_FIRE: u8 = 7;
pub const Q_FLARE: u8 = 8;
// ab hier falsche Spuren
pub const Q_DEER: u8 = 10;
pub const Q_CROW: u8 = 11;
pub const Q_CAMP: u8 = 12;

/// Scheinwerfer eines Hubschraubers. a: Richtung in der Welt, 0 = rechts, -PI/2 = unten, -PI = links.
pub struct Lamp {
    pub on: bool,
    pub a: f32,
    /// Phase des Schwenks im Schweben
    ph: f32,
    /// so lange gilt noch die Hand des zweiten Spielers
    hand: f32,
    /// was er gerade festhält
    hold: i32,
}
impl Lamp {
    pub fn new(on: bool) -> Lamp {
        Lamp { on, a: -0.5, ph: 0.0, hand: 0.0, hold: -1 }
    }
}
/// Missionen, in denen der Scheinwerfer von Anfang an brennt
pub fn dark(mission: u32) -> bool {
    matches!(mission, M_TUNNEL | M_COMMANDO | M_SEARCH)
}
pub fn lamp_pos(h: &Heli) -> (f32, f32) {
    h.to_world(1.75 * h.yaw, -0.95)
}

pub struct Clue {
    pub kind: u8,
    pub x: f32,
    pub y: f32,
    /// 0 unentdeckt, 1 entdeckt (Leuchtrakete: abgeschossen)
    pub st: u8,
    pub t: f32,
    pub who: i32,
    pub dir: f32,
    pub seen: f32,
}
pub struct Lost {
    pub k: usize,
    /// Suchgebiet: Mitte und halbe Breite; die Mitte liegt absichtlich neben der Person
    pub cx: f32,
    pub half: f32,
    /// trägt ein Handy, das sich anpeilen lässt; sonst hilft nur Pfeifen
    pub phone: bool,
    pub walk: f32,
    pub seen: f32,
    pub found: bool,
    /// freie Stelle, zu der sie nach dem Fund geht: vor das Felsdach oder zurück auf die Lichtung
    pub open: f32,
}

#[derive(Default)]
pub struct Search {
    pub lost: Vec<Lost>,
    pub clues: Vec<Clue>,
    pub found: u32,
    /// Sekunden, bis der Sturm keinen Flug mehr zulässt
    pub clock: f32,
    full: f32,
    /// Peilung 0..1: wie nah ist die nächste vermisste Person?
    pub heat: f32,
    /// Sturmfront 0..1
    pub front: f32,
    /// Zeit seit dem letzten Fund: Je länger sie dauert, desto genauer werden die Hinweise
    pub idle: f32,
    beep: f32,
    cur: usize,
    wind: (f32, f32),
}

/// Winkel in den Bereich um „unten“ drehen: rechts 0, links -PI, damit der Kegel nie den Weg über den Himmel nimmt
fn below(a: f32) -> f32 {
    if a > PI / 2.0 { a - 2.0 * PI } else { a }
}

impl Game {
    /// Alle Scheinwerfer schalten und ausrichten
    pub(crate) fn aim_lamps(&mut self, inp: [Input; 2], edge: [u32; 2]) {
        for i in 0..self.h.len() {
            let press = if self.mode == MODE_DUO { edge[i] } else { edge[0] | edge[1] };
            if press & BTN_LIGHT != 0 {
                self.lamps[i].on = !self.lamps[i].on;
            }
            if self.h[i].alive {
                self.aim(i, inp[1]);
            }
        }
    }

    fn aim(&mut self, i: usize, second: Input) {
        let h = &self.h[i];
        let (lx, ly) = lamp_pos(h);
        let speed = h.vx.abs();
        let air = h.agl > 3.0;
        let hover = if air { 1.0 - smooth(2.5, 8.0, speed) } else { 0.0 };
        // Unterwegs trifft der Kegel den Boden um so weiter voraus, je schneller es geht
        let p = clamp((h.agl + 1.5).atan2(12.0 + 1.7 * speed), 0.14, 1.1);
        let ahead = if h.dir > 0.0 { -p } else { p - PI };
        let mut l = Lamp { ..self.lamps[i] };
        l.ph = if hover > 0.05 { l.ph + DT * 0.75 * hover } else { 0.0 };
        let sweep = -PI / 2.0 + h.dir * 1.36 * l.ph.cos();
        let mut goal = lerp(ahead, sweep, hover);

        // Zu zweit: Wer gerade die Hände frei hat, zielt selbst. An der Winde bei eingeholtem Seil, als Sanitäter an Bord.
        let free = match self.mode {
            MODE_WINCH => h.rope_l < 1.0,
            MODE_RUNNER => self.runner.map_or(false, |r| self.people[r].st == S_ABOARD),
            _ => false,
        };
        let cyc = clamp(second.cyc, -1.0, 1.0);
        l.hand = if free && cyc.abs() > 0.1 { 3.0 } else { l.hand - DT };
        let manual = l.hand > 0.0 && free;
        if manual {
            goal = l.a + cyc * 0.3;
        }

        // Magnet: hält fest, was im Kegel auftaucht, und leuchtet bekannte Wartende von selbst an
        let reach = self.search_reach();
        let mut best = (f32::MAX, 0.0, -1);
        let mut look = |id: i32, x: f32, y: f32, known: bool| {
            let d = len(x - lx, y - ly);
            if d > if known { 55.0 } else { reach } || d < 1.5 {
                return;
            }
            let a = below((y - ly).atan2(x - lx));
            let off = (a - l.a).abs();
            let wide = if known {
                if manual { 0.0 } else { 0.5 + 3.0 * hover }
            } else if l.hold == id {
                0.5
            } else {
                0.27
            };
            let cost = d + if known { 200.0 } else { 0.0 } - if l.hold == id { 15.0 } else { 0.0 };
            if off < wide && cost < best.0 && !self.w.blocked(lx, ly, x, y) {
                best = (cost, a, id);
            }
        };
        for (k, p) in self.people.iter().enumerate() {
            match p.st {
                S_WAIT | S_HURT => look(k as i32, p.x, p.y + 1.0, true),
                S_LOST => look(k as i32, p.x, p.y + 1.0, false),
                _ => {}
            }
        }
        for (k, c) in self.s.clues.iter().enumerate() {
            if c.st == 0 && c.kind >= Q_TENT && c.kind != Q_FLARE {
                look(1000 + k as i32, c.x, c.y + 0.6, false);
            }
        }
        l.hold = best.2;
        if best.2 >= 0 {
            goal = best.1;
        }
        let step = clamp((goal - l.a) * 5.0, -1.9, 1.9) * DT;
        l.a = clamp(l.a + step, -PI - 0.15, 0.15);
        self.lamps[i] = l;
    }

    /// Reichweite des Lichts zum Suchen; im aufziehenden Nebel wird sie kürzer
    fn search_reach(&self) -> f32 {
        lerp(62.0, 48.0, self.s.front)
    }
    /// Liegt irgendein Scheinwerferkegel auf dieser Stelle, ohne dass etwas im Weg steht?
    pub fn lit(&self, x: f32, y: f32) -> bool {
        self.h.iter().zip(&self.lamps).any(|(h, l)| {
            let (lx, ly) = lamp_pos(h);
            l.on && h.alive
                && len(x - lx, y - ly) < self.search_reach()
                && (below((y - ly).atan2(x - lx)) - l.a).abs() < CONE
                && !self.w.blocked(lx, ly, x, y)
        })
    }

    /// Verteilt Vermisste und Spuren auf die Verstecke des Levels.
    pub(crate) fn hide_people(&mut self) {
        let st = self.stage;
        let mut r = Rng::new(self.w.seed ^ 0x5EA2);
        let mut s = Search { wind: (self.w.wind, self.w.gust), ..Search::default() };
        let n = self.people.iter().filter(|p| p.kind == T_CIVIL).count();
        let clue = |s: &mut Search, kind: u8, x: f32, y: f32, who: i32, dir: f32| {
            if s.clues.len() < MAX_CLUES {
                s.clues.push(Clue { kind, x, y, st: 0, t: 0.0, who, dir, seen: 0.0 });
            }
        };
        // Trockener, nicht zu steiler Boden in der Nähe von x
        let place = |w: &World, r: &mut Rng, x: f32, a: f32, b: f32| -> Option<f32> {
            for _ in 0..14 {
                let q = x + r.range(a, b) * if r.f() < 0.5 { -1.0 } else { 1.0 };
                let ok = q > 104.0 && q < w.x1 - 30.0 && w.ground(q) > w.water + 1.5 && w.slope(q).abs() < 0.55;
                if ok && w.solids.iter().all(|b| q < b.x0 - 2.0 || q > b.x1 + 2.0) && w.pad_at(q, w.ground(q)) == 0 {
                    return Some(q);
                }
            }
            None
        };
        let first = r.next() as usize % n.max(1);
        for k in 0..n {
            let (x, y, r0, r1) = (self.people[k].x, self.people[k].y, self.people[k].r0, self.people[k].r1);
            self.people[k].st = S_LOST;
            // Sitzt die Person unter einem Felsdach, tritt sie nach dem Fund an die offene Seite
            let roof = self.w.solids.iter().find(|b| b.kind == K_OVERHANG && x > b.x0 && x < b.x1 && b.y0 > y + 2.0);
            let open = roof.map_or(x, |b| if (b.x0 + b.x1) / 2.0 < x { b.x1 + 6.5 } else { b.x0 - 6.5 });
            let half = 52.0 + 4.0 * st.min(5) as f32;
            // Nur auf offenem Waldboden: nicht auf der Felsinsel und nicht unten in der Klamm
            let flat = (self.w.ground(x) - y).abs() < 0.5 && self.w.slope(x - 9.0).abs() < 0.8 && self.w.slope(x + 9.0).abs() < 0.8;
            let walk = if st >= 4 && roof.is_none() && flat && y > 14.0 && r.f() < 0.45 { 0.8 } else { 0.0 };
            if walk > 0.0 {
                self.people[k].r0 = x - 13.0;
                self.people[k].r1 = x + 13.0;
            }
            s.lost.push(Lost {
                k,
                cx: x + r.range(18.0, 40.0) * if r.f() < 0.5 { -1.0 } else { 1.0 },
                half,
                phone: st < 3 || k % 2 == 0,
                walk,
                seen: 0.0,
                found: false,
                open: clamp(open, r0, r1),
            });
            // Was die Person bei sich hat
            let gear = if st == 1 { k as u32 % 2 } else { r.next() % if st < 4 { 3 } else { 4 } };
            let kind = [Q_TORCH, Q_VEST, Q_FIRE, Q_VEST][gear as usize];
            clue(&mut s, kind, if kind == Q_FIRE { x + 2.4 } else { x }, y, k as i32, 1.0);
            // Was sie unterwegs verloren hat: weist die Richtung
            if st <= 3 || r.f() < 0.7 {
                if let Some(q) = place(&self.w, &mut r, x, 22.0, 44.0) {
                    let kind = [Q_TENT, Q_PACK, Q_PRINTS, Q_BRANCH][(r.next() % 4) as usize];
                    clue(&mut s, kind, q, self.w.ground(q), k as i32, (x - q).signum());
                }
            }
            if k == first || (st < 3 && k == 0) {
                clue(&mut s, Q_FLARE, clamp(open, r0, r1), y, k as i32, 1.0);
            }
        }
        // Falsche Spuren kosten Zeit, sonst nichts
        for i in 0..(st / 2).min(4) {
            let c = lerp(150.0, self.w.x1 - 90.0, r.f());
            if let Some(q) = place(&self.w, &mut r, c, 0.0, 40.0) {
                if self.people.iter().all(|p| (p.x - q).abs() > 24.0) {
                    let kind = [Q_DEER, Q_CROW, Q_CAMP][((i + r.next() % 2) % 3) as usize];
                    clue(&mut s, kind, q, self.w.ground(q), -1, if r.f() < 0.5 { -1.0 } else { 1.0 });
                }
            }
        }
        s.full = 210.0 + 55.0 * n as f32 - 6.0 * st.min(8) as f32;
        s.clock = s.full;
        self.s = s;
    }

    /// Mitte und halbe Breite des Suchgebiets. Findet sich lange nichts, zieht es sich um die Person zusammen.
    fn area(&self, l: &Lost) -> (f32, f32) {
        let t = smooth(35.0, 120.0, self.s.idle);
        (lerp(l.cx, self.people[l.k].x, t), lerp(l.half, 12.0, t))
    }
    /// Ziel für den Pfeil: (4, Mitte, halbe Breite) des Gebiets, das gerade dran ist
    pub(crate) fn search_area(&self) -> Option<(f32, f32, f32)> {
        let l = self.s.lost.get(self.s.cur).filter(|l| !l.found)?;
        let (c, half) = self.area(l);
        Some((4.0, c, half))
    }

    pub(crate) fn search(&mut self) {
        for c in &mut self.s.clues {
            if c.st > 0 {
                c.t += DT;
            }
        }
        // Gefundene kommen unter dem Felsdach oder zwischen den Bäumen hervor
        for j in 0..self.s.lost.len() {
            let (k, open) = (self.s.lost[j].k, self.s.lost[j].open);
            let hook = self.h.iter().any(|h| h.rope_l > 3.0 && (h.hook().0 - self.people[k].x).abs() < 10.0 && h.hook().1 - self.people[k].y < 7.0);
            let p = &mut self.people[k];
            if p.st == S_WAIT && !hook && (p.x - open).abs() > 0.2 {
                p.face = (open - p.x).signum();
                p.vx = p.face * 2.0;
                p.x = approach(p.x, open, 2.0 * DT);
                p.y = self.w.surface(p.x, p.y + 0.6);
            }
        }
        if self.phase != PH_FLY {
            return;
        }
        // Die Uhr läuft ab dem ersten Abheben
        let up = self.h.iter().any(|h| h.agl > 2.0);
        if up || self.s.clock < self.s.full {
            self.s.clock -= DT;
            self.s.idle += DT;
        }
        let late = 1.0 - clamp(self.s.clock / self.s.full, 0.0, 1.0);
        let harsh = 0.6 + 0.08 * self.stage.min(5) as f32;
        self.s.front = approach(self.s.front, harsh * smooth(0.2, 0.95, late), 0.1 * DT);
        let f = self.s.front;
        self.w.wind = self.s.wind.0 * (1.0 + 1.6 * f);
        self.w.gust = self.s.wind.1 + 2.6 * f;
        if self.s.clock <= 0.0 {
            // Der Sturm ist da: Einsatz abgebrochen, das kostet eine Reserve
            self.s.clock = 0.0;
            self.phase = PH_CRASH;
            self.ptime = 0.0;
            self.lives = self.lives.saturating_sub(1);
            return;
        }

        for j in 0..self.s.lost.len() {
            if self.s.lost[j].found {
                continue;
            }
            let k = self.s.lost[j].k;
            let walk = self.s.lost[j].walk;
            let p = &mut self.people[k];
            if walk > 0.0 {
                // Irrt umher; im Lichtkegel bleibt sie stehen
                let v = if self.s.lost[j].seen > 0.0 { 0.0 } else { walk };
                p.x += p.face * v * DT;
                p.vx = p.face * v;
                if (p.x <= p.r0 && p.face < 0.0) || (p.x >= p.r1 && p.face > 0.0) {
                    p.face = -p.face;
                }
                p.y = self.w.surface(p.x, p.y + 1.0);
            }
            let (x, y) = (self.people[k].x, self.people[k].y);
            for c in &mut self.s.clues {
                if c.who == k as i32 && (c.kind == Q_TORCH || c.kind == Q_VEST || c.kind == Q_FLARE && c.st == 0) {
                    c.x = if c.kind == Q_FLARE { self.s.lost[j].open } else { x };
                    c.y = y;
                }
            }
            // Wer direkt daneben steht, sieht sie auch ohne Licht
            let near = self.h.iter().any(|h| h.alive && (h.x - x).abs() < 7.0 && (h.y - y).abs() < 6.0);
            let lit = near || self.lit(x, y + 1.2);
            let l = &mut self.s.lost[j];
            l.seen = if lit { l.seen + DT } else { (l.seen - 0.5 * DT).max(0.0) };
            if l.seen >= DWELL {
                l.found = true;
                l.cx = x;
                self.s.found += 1;
                self.s.idle = 0.0;
                self.s.clock += 35.0;
                let p = &mut self.people[k];
                p.vx = 0.0;
                p.r0 = p.r0.min(self.s.lost[j].open);
                p.r1 = p.r1.max(self.s.lost[j].open);
                p.st = if self.mode == MODE_RUNNER { S_HURT } else { S_WAIT };
                p.cool = 0.5;
                for c in &mut self.s.clues {
                    if c.who == k as i32 && c.st == 0 && c.kind != Q_FLARE {
                        c.st = 1;
                    }
                }
                self.points(50.0);
                self.emit(E_FOUND, x, y, k as f32);
            }
        }
        for c in 0..self.s.clues.len() {
            let q = &self.s.clues[c];
            if q.st != 0 {
                continue;
            }
            let (kind, x, y, who) = (q.kind, q.x, q.y, q.who);
            if kind == Q_FLARE {
                // Steigt einmal, sobald Rotorlärm in der Ferne zu hören ist
                let near = self.h.iter().any(|h| h.alive && (h.x - x).abs() < 190.0 && (h.x - x).abs() > 45.0);
                let gone = self.s.lost.iter().any(|l| l.k as i32 == who && l.found);
                if near && !gone && self.level_t > 14.0 {
                    self.s.clues[c].st = 1;
                    self.emit(E_FLARE, x, y, 0.0);
                }
                continue;
            }
            if kind < Q_TENT {
                continue;
            }
            let lit = self.lit(x, y + 0.7);
            let q = &mut self.s.clues[c];
            q.seen = if lit { q.seen + DT / (DWELL * 0.7) } else { (q.seen - DT).max(0.0) };
            if q.seen < 1.0 {
                continue;
            }
            q.st = 1;
            if let Some(l) = self.s.lost.iter_mut().find(|l| l.k as i32 == who) {
                // Eine echte Spur engt das Gebiet auf die Seite ein, in die sie zeigt
                let px = self.people[l.k].x;
                l.cx = lerp(x, px, 0.8);
                l.half = l.half.min(24.0);
                self.s.clock += 10.0;
                self.points(20.0);
            }
            self.emit(E_CLUE, x, y, kind as f32);
        }

        // Peilung: je näher, desto schneller der Ton
        let mut heat: f32 = 0.0;
        let mut pick = (f32::MAX, self.s.cur);
        let range = 130.0 + self.s.idle.min(90.0);
        for (j, l) in self.s.lost.iter().enumerate().filter(|(_, l)| !l.found) {
            let p = &self.people[l.k];
            let d = self.h.iter().filter(|h| h.alive).map(|h| len(h.x - p.x, h.y - p.y)).fold(f32::MAX, f32::min);
            let r = if l.phone || self.s.idle > 75.0 { range } else { 55.0 };
            heat = heat.max(1.0 - d / r);
            let far = (self.area(l).0 - self.h[0].x).abs();
            if far < pick.0 {
                pick = (far, j);
            }
        }
        // Beim Gebiet bleiben, bis die Person gefunden ist, sonst pendelt der Pfeil
        if self.s.lost.get(self.s.cur).map_or(true, |l| l.found) || self.s.idle < DT * 1.5 {
            self.s.cur = pick.1;
        }
        self.s.heat = clamp(heat, 0.0, 1.0);
        self.s.beep -= DT;
        if self.s.heat > 0.04 && self.s.beep <= 0.0 && up {
            self.s.beep = lerp(2.4, 0.32, self.s.heat);
            let (x, y) = (self.h[0].x, self.h[0].y);
            self.emit(E_BEEP, x, y, self.s.heat);
        }
    }
}
