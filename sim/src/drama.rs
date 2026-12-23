//! Dramaturgie eines Einsatzes: ein Mensch, der nicht warten kann, eine Störung unterwegs, am Ende der Heimflug auf Zeit
//! und drei Ziele je Stufe. Alles kostet höchstens Punkte, nie einen Hubschrauber.
//! Der Tunnel hat schon seine Feuerwalze, die Suche ihre eigenen Regeln: Beide lässt dieses Modul in Ruhe.
use crate::game::*;
use crate::heli::CABIN;
use crate::math::*;
use crate::world::*;

// Arten von Zeitfenstern (Wert von E_WINDOW, Zahlen auch in src/sim.ts)
pub const W_NONE: u8 = 0;
pub const W_MEDIC: u8 = 1;
pub const W_ROCK: u8 = 2;
pub const W_HOME: u8 = 3;

// Störungen (Wert von E_EVENT)
pub const V_NONE: u8 = 0;
/// Nachalarm: Eine weitere Person meldet sich, wenn die Hälfte geschafft ist
pub const V_CALL: u8 = 1;
/// Der Wind legt zu
pub const V_GUST: u8 = 2;
/// Fels oder Gerüst gibt nach: Wer darauf steht, muss zuerst weg
pub const V_ROCK: u8 = 3;
/// Der Tankplatz draußen ist eine Weile gesperrt
pub const V_PAD: u8 = 4;
/// Zusatz zu V_ROCK: Jetzt sackt er wirklich ab
pub const V_FALL: u8 = 13;
/// Zusatz zu V_PAD: Platz wieder frei
pub const V_OPEN: u8 = 14;

pub const G_TIME: u32 = 1;
pub const G_CLEAN: u32 = 2;
pub const G_CARE: u32 = 4;
const PAD_SHUT: f32 = 80.0;

pub struct Drama {
    /// Zeit seit dem ersten Abheben: Warmlaufen am Boden kostet nichts
    pub clock: f32,
    pub par: f32,
    pub win: u8,
    pub who: usize,
    pub left: f32,
    pub max: f32,
    /// geplante Störung, und ob sie schon gemeldet ist
    pub plan: u8,
    pub told: bool,
    damaged: bool,
    slipped: bool,
    medic: bool,
    home: bool,
    solid: usize,
    fall: f32,
    sunk: f32,
    depth: f32,
    gust: (f32, f32),
    pad: Option<usize>,
    pad_t: f32,
    rng: Rng,
}

impl Drama {
    pub fn idle() -> Drama {
        Drama {
            clock: 0.0,
            par: 0.0,
            win: W_NONE,
            who: 0,
            left: 0.0,
            max: 0.0,
            plan: V_NONE,
            told: false,
            damaged: false,
            slipped: false,
            medic: false,
            home: false,
            solid: usize::MAX,
            fall: 0.0,
            sunk: 0.0,
            depth: 0.0,
            gust: (0.0, 0.0),
            pad: None,
            pad_t: 0.0,
            rng: Rng::new(1),
        }
    }
    /// Noch erreichbare Ziele als Bits, zugleich das Ergebnis beim Abschluss
    pub fn goals(&self) -> u32 {
        let on = |b: bool, v: u32| if b && self.par > 0.0 { v } else { 0 };
        on(self.clock <= self.par, G_TIME) | on(!self.damaged, G_CLEAN) | on(!self.slipped, G_CARE)
    }
    pub fn event(&self) -> u8 {
        if self.told { self.plan } else { V_NONE }
    }
    fn open(&mut self, kind: u8, who: usize, secs: f32) {
        self.win = kind;
        self.who = who;
        self.max = secs.ceil();
        self.left = self.max;
    }
}

fn waiting(p: &Person) -> bool {
    p.kind == T_CIVIL && matches!(p.st, S_WAIT | S_HURT | S_CHUTE)
}

impl Game {
    /// Legt zu Beginn einer Stufe fest, was passieren wird.
    pub(crate) fn plan(&mut self) {
        let mut d = Drama::idle();
        if !matches!(self.mission, M_SCHOOL | M_CITY | M_EVEREST | M_COMMANDO) {
            self.dr = d;
            return;
        }
        // Eigener Zufall, damit die Level und die Flak genau so bleiben, wie sie sind. Die oberen Bits des
        // Startwerts wechseln von Flug zu Flug nur die Störung, nicht das Gelände.
        d.rng = Rng::new(self.seed.wrapping_mul(31) ^ self.mission.wrapping_mul(977) ^ self.stage.wrapping_mul(6151) ^ 0xD7A);
        let bx = self.base().0;
        let far = self.w.spots.iter().map(|s| (s.x - bx).abs() * 2.0 / 14.0 + (s.y - self.w.start.1).abs() / 5.0).fold(0.0, f32::max);
        let trips = ((self.total as f32) / CABIN as f32).ceil().max(1.0);
        let slack = if self.stage == 1 { 1.5 } else { 1.15 };
        let team = if self.mission == M_COMMANDO { 30.0 } else { 0.0 };
        // Ab fünf Leuten reicht eine Tankfüllung nicht mehr
        let fuel = if self.total > 4 { 32.0 * trips } else { 0.0 };
        let each = if self.mission == M_CITY { 38.0 } else { 18.0 };
        d.par = ((25.0 + team + fuel + each * self.total as f32 + trips * far) * slack / 10.0).ceil() * 10.0;
        if self.stage >= 2 {
            let set: &[u8] = match self.mission {
                M_SCHOOL => &[V_ROCK, V_CALL, V_GUST],
                M_CITY => &[V_CALL, V_ROCK, V_GUST, V_PAD],
                M_EVEREST => &[V_GUST, V_CALL, V_PAD],
                _ => &[V_GUST],
            };
            let k = d.rng.next() as usize;
            for i in 0..set.len() {
                let v = set[(k + i) % set.len()];
                let ok = match v {
                    V_ROCK => {
                        d.solid = self.brittle(&mut d.rng);
                        d.solid != usize::MAX
                    }
                    // Mit leerem Tank vor einem gesperrten Platz zu stehen wäre in weiten Stufen kein Spaß
                    V_PAD => {
                        d.pad = self.w.pads.iter().position(|p| p.kind == P_FUEL);
                        d.pad.is_some() && self.stage <= 4
                    }
                    // In hohen Stufen bläst es schon genug
                    V_GUST => self.w.gust + 0.7 < self.gust_max(),
                    _ => true,
                };
                if ok {
                    d.plan = v;
                    break;
                }
            }
        }
        self.dr = d;
    }
    fn base(&self) -> (f32, f32) {
        self.w.pads.first().map_or((0.0, 0.0), |b| ((b.x0 + b.x1) / 2.0, b.y))
    }
    /// So stark darf es höchstens werden, damit man noch zwischen Häusern und Eistürmen schweben kann
    fn gust_max(&self) -> f32 {
        match self.mission {
            M_EVEREST => 9.5,
            M_COMMANDO => 4.0,
            _ => 5.5,
        }
    }
    /// Eine Felsnadel oder ein Gerüst, auf dem jemand steht
    fn brittle(&self, r: &mut Rng) -> usize {
        let ok: Vec<usize> = (0..self.w.solids.len())
            .filter(|i| {
                let s = &self.w.solids[*i];
                matches!(s.kind, K_ROCK | K_SCAFFOLD) && self.people.iter().any(|p| waiting(p) && on_top(s, p))
            })
            .collect();
        if ok.is_empty() { usize::MAX } else { ok[r.next() as usize % ok.len()] }
    }

    /// Einmal je Schritt, nach Flug, Personen und Geschützen, vor der Prüfung auf „geschafft“
    pub(crate) fn drama(&mut self) {
        if self.dr.par == 0.0 {
            return;
        }
        for i in 0..self.ev.len() {
            if self.ev[i][0] == E_FELL {
                self.dr.slipped = true;
            }
        }
        if self.h.iter().any(|h| h.dmg.worst(h.health) < 0.95) {
            self.dr.damaged = true;
        }
        if self.phase != PH_FLY {
            self.dr.win = W_NONE;
            return;
        }
        let up = self.h.iter().any(|h| h.alive && h.agl > 1.5);
        if up || self.dr.clock > 0.0 {
            self.dr.clock += DT;
        }
        if self.dr.clock == 0.0 {
            return;
        }
        self.disturb();
        self.window();
        self.heading_home();
    }

    /// Punkte für die erreichten Ziele, wenn alle in Sicherheit sind
    pub(crate) fn goal_bonus(&self) -> f32 {
        self.dr.goals().count_ones() as f32 * 50.0
    }

    // ---------- Zeitfenster ----------
    fn window(&mut self) {
        // Stufe 1 am See lehrt nur das Fliegen
        let quiet = self.mission == M_SCHOOL && self.stage == 1;
        if self.dr.win == W_NONE && !self.dr.medic && !quiet && self.dr.plan != V_ROCK && self.dr.clock > 3.0 {
            let ok: Vec<usize> = (0..self.people.len()).filter(|k| waiting(&self.people[*k])).collect();
            // Erst mit mindestens zweien wird es eine Entscheidung
            if ok.len() >= 2 {
                let k = ok[self.dr.rng.next() as usize % ok.len()];
                let secs = self.reach(k) * if self.stage == 1 { 1.7 } else { 1.0 };
                self.dr.medic = true;
                self.dr.open(W_MEDIC, k, secs);
                let (x, y) = (self.people[k].x, self.people[k].y);
                self.emit(E_WINDOW, x, y, W_MEDIC as f32);
            } else if self.dr.clock > 20.0 && self.mission != M_COMMANDO {
                self.dr.medic = true;
            }
        }
        if !matches!(self.dr.win, W_MEDIC | W_ROCK) {
            return;
        }
        let (k, st) = (self.dr.who, self.people[self.dr.who].st);
        let (x, y) = (self.people[k].x, self.people[k].y);
        if st == S_ABOARD || st == S_WALK || st == S_GONE {
            let v = 50.0 + (10.0 * self.dr.left / self.dr.max).round() * 10.0;
            self.dr.win = W_NONE;
            self.points(v);
            self.emit(E_INTIME, x, y, v);
            return;
        }
        self.dr.left -= DT;
        // Wer schon am Seil hängt, ist so gut wie an Bord
        if self.dr.left <= 0.0 && st == S_HANG {
            self.dr.left = 0.01;
        }
        if self.dr.left <= 0.0 {
            self.dr.win = W_NONE;
            let v = if self.stage == 1 { 0.0 } else { -50.0 };
            self.points(v);
            self.dr.slipped = true;
            self.emit(E_LATE, x, y, v);
        }
    }
    /// Großzügige Zeit bis zu dieser Person: Anflug, Steigen, Seil
    fn reach(&self, k: usize) -> f32 {
        let p = &self.people[k];
        let d = self
            .h
            .iter()
            .filter(|h| h.alive)
            .map(|h| (h.x - p.x).abs() / 11.0 + (p.y - h.y).max(0.0) / 4.0)
            .fold(f32::MAX, f32::min);
        let foot = if self.mode == MODE_RUNNER { 40.0 } else { 0.0 };
        45.0 + foot + if d < 1.0e4 { d } else { 60.0 }
    }
    /// Der Letzte ist an Bord: jetzt zählt nur noch der Rückweg
    fn heading_home(&mut self) {
        if self.dr.win == W_HOME {
            self.dr.left -= DT;
            let civil_left = self.people.iter().any(|p| p.kind == T_CIVIL && p.st != S_GONE && p.st != S_WALK);
            let (x, y) = (self.h[0].x, self.h[0].y);
            if !civil_left {
                let v = 50.0 + (10.0 * self.dr.left / self.dr.max).round() * 5.0;
                self.dr.win = W_NONE;
                self.points(v);
                self.emit(E_INTIME, x, y, v);
            } else if self.dr.left <= 0.0 {
                self.dr.win = W_NONE;
                self.emit(E_LATE, x, y, 0.0);
            }
            return;
        }
        if self.dr.home || self.dr.win != W_NONE {
            return;
        }
        let (bx, by) = self.base();
        let mut far = 0.0f32;
        for p in &self.people {
            if p.kind != T_CIVIL || matches!(p.st, S_WALK | S_GONE) {
                continue;
            }
            if p.st != S_ABOARD {
                return;
            }
            far = far.max((p.x - bx).abs() / 12.0 + (by - p.y).max(0.0) / 5.0);
        }
        // Direkt neben dem Landeplatz lohnt keine Uhr
        self.dr.home = true;
        if far > 7.0 {
            self.dr.open(W_HOME, 0, 28.0 + far);
            let (x, y) = (self.h[0].x, self.h[0].y);
            self.emit(E_WINDOW, x, y, W_HOME as f32);
        }
    }

    // ---------- Störungen ----------
    fn disturb(&mut self) {
        // Der Platz macht nach einer Weile wieder auf
        if self.dr.pad_t > 0.0 {
            self.dr.pad_t -= DT;
            if self.dr.pad_t <= 0.0 {
                let i = self.dr.pad.unwrap_or(0);
                self.w.pads[i].kind = P_FUEL;
                let x = (self.w.pads[i].x0 + self.w.pads[i].x1) / 2.0;
                let y = self.w.pads[i].y;
                self.emit(E_EVENT, x, y, V_OPEN as f32);
            }
        }
        if self.dr.gust.1 > 0.0 && self.w.gust < self.dr.gust.1 {
            self.w.gust += (self.dr.gust.1 - self.dr.gust.0) / 14.0 * DT;
        }
        if self.dr.told || self.dr.plan == V_NONE {
            return;
        }
        let (mut done, mut open) = (0, 0);
        for p in self.people.iter().filter(|p| p.kind == T_CIVIL) {
            if waiting(p) || p.st == S_HIDDEN { open += 1 } else { done += 1 }
        }
        let half = done >= open;
        let (mut x, mut y) = (self.h[0].x, self.h[0].y);
        match self.dr.plan {
            V_ROCK if self.dr.clock > 4.0 => {
                let s = &self.w.solids[self.dr.solid];
                let who = (0..self.people.len()).find(|k| waiting(&self.people[*k]) && on_top(s, &self.people[*k]));
                (x, y) = ((s.x0 + s.x1) / 2.0, s.y1);
                let floor = self.w.ground(x).max(self.w.water);
                // Es bleibt immer ein Stumpf stehen, auf dem man weiter warten kann
                self.dr.depth = (s.y1 - floor - 2.0).min(6.0).max(0.0);
                let Some(k) = who else {
                    self.dr.plan = V_NONE;
                    return;
                };
                let secs = self.reach(k) + 8.0;
                self.dr.open(W_ROCK, k, secs);
                self.dr.fall = self.dr.max;
                self.emit(E_WINDOW, x, y, W_ROCK as f32);
            }
            V_PAD if self.dr.clock > 8.0 => {
                let i = self.dr.pad.unwrap_or(0);
                x = (self.w.pads[i].x0 + self.w.pads[i].x1) / 2.0;
                y = self.w.pads[i].y;
                if self.h.iter().any(|h| (h.x - x).abs() < 40.0) {
                    return;
                }
                self.w.pads[i].kind = 0;
                self.dr.pad_t = PAD_SHUT;
            }
            V_GUST if half || self.dr.clock > 100.0 => {
                let g = self.w.gust;
                self.dr.gust = (g, (g * 1.35 + 1.0).min(self.gust_max()));
            }
            V_CALL if half => {
                let Some(s) = self.call_spot() else {
                    self.dr.plan = V_NONE;
                    return;
                };
                (x, y) = (s.x, s.y);
                let mut p = blank(T_CIVIL, if self.mode == MODE_RUNNER { S_HURT } else { S_WAIT }, s.x, s.y, s.r0, s.r1);
                p.cool = 0.5;
                self.people.push(p);
                self.total += 1;
                // Mehr Leute, mehr Zeit
                self.dr.par += 50.0;
                self.dr.home = false;
                if self.dr.win == W_HOME {
                    self.dr.win = W_NONE;
                }
            }
            _ => return,
        }
        self.dr.told = true;
        self.emit(E_EVENT, x, y, self.dr.plan as f32);
    }
    /// Freier Ort für den Nachalarm: in der Stadt ein Dach, sonst ein ebener Fleck mit Platz für den Rotor
    fn call_spot(&mut self) -> Option<Spot> {
        let taken = |x: f32, g: &Game| {
            g.w.pads.iter().any(|p| x > p.x0 - 22.0 && x < p.x1 + 22.0) || g.people.iter().any(|p| waiting(p) && (p.x - x).abs() < 24.0)
        };
        let mut ok: Vec<Spot> = vec![];
        if self.mission == M_CITY {
            for s in self.w.solids.iter().filter(|s| s.kind == K_BUILDING && s.x0 > 90.0 && s.x1 < self.w.x1 - 20.0) {
                let x = (s.x0 + s.x1) / 2.0;
                if !taken(x, self) {
                    ok.push(Spot { x, y: s.y1, r0: s.x0 + 8.0, r1: s.x1 - 6.0 });
                }
            }
        } else {
            let mut x = self.w.x0 + 50.0;
            while x < self.w.x1 - 50.0 {
                let y = self.w.ground(x);
                let flat = (-3..=3).all(|i| (self.w.ground(x + i as f32) - y).abs() < 0.9);
                let free = (0..8).all(|i| (-5..=5).all(|j| self.w.clearance(x + j as f32 * 2.4, y + 5.0 + i as f32 * 4.0) > 3.0));
                if y > self.w.water + 0.5 && flat && free && !taken(x, self) && x < 860.0 {
                    ok.push(Spot { x, y, r0: x - 2.5, r1: x + 2.5 });
                }
                x += 6.0;
            }
        }
        if ok.is_empty() {
            return None;
        }
        let i = self.dr.rng.next() as usize % ok.len();
        Some(ok.swap_remove(i))
    }
    /// Der Fels zittert als Warnung und sackt dann ab, mit allem, was noch daraufsteht.
    /// Läuft gleich nach `World::animate`, das den Versatz jedes Mal zurücksetzt.
    pub(crate) fn sink(&mut self) {
        let i = self.dr.solid;
        if !self.dr.told || self.dr.plan != V_ROCK || i >= self.w.solids.len() {
            return;
        }
        let was = self.dr.fall;
        self.dr.fall -= DT;
        let top = self.w.solids[i].b().3;
        if self.dr.fall > 0.0 {
            let near = 1.0 - clamp(self.dr.fall / 25.0, 0.0, 1.0);
            self.w.solids[i].off.0 = (self.dr.fall * 34.0).sin() * 0.05 * near;
        } else {
            if was > 0.0 {
                let s = &self.w.solids[i];
                let (x, y) = ((s.x0 + s.x1) / 2.0, s.y1);
                self.emit(E_EVENT, x, y, V_FALL as f32);
            }
            self.dr.sunk = (self.dr.sunk + 2.6 * DT).min(self.dr.depth);
        }
        // Bewegte Hindernisse zeichnet die Anzeige mit ihrem Versatz; die Kreisfrequenz ist nur die Kennung dafür
        self.w.solids[i].mv = [0.0, 0.0, 1.0, 0.0];
        self.w.solids[i].off.1 = -self.dr.sunk;
        let (x0, x1, now) = (self.w.solids[i].x0, self.w.solids[i].x1, self.w.solids[i].b().3);
        for p in &mut self.people {
            if matches!(p.st, S_WAIT | S_HURT) && p.x > x0 && p.x < x1 && (p.y - top).abs() < 1.2 {
                p.y = now;
            }
        }
    }
}

fn on_top(s: &Solid, p: &Person) -> bool {
    p.x > s.x0 && p.x < s.x1 && (p.y - s.y1).abs() < 1.0
}
