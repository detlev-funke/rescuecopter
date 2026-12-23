//! Schäden und Berührungen: Rumpf und Rotor stoßen mit Impuls, Reibung und Rückprall an, statt den Flug zu beenden.
//! Was kaputtgeht, richtet sich nach Aufprallenergie und getroffenem Bauteil. Die Kufen federn weiter in heli.rs.
use crate::heli::*;
use crate::math::*;
use crate::world::*;

/// So weit knickt ein Kufenbein höchstens ein; danach liegt der Rumpf fast auf.
pub const LEG: f32 = 0.42;
/// Aufsetzen bis zu dieser Sinkrate verzeihen die Kufen ganz.
pub const SOFT: f32 = 4.5;
/// So lange brennt ein Triebwerk, bis alles verloren ist.
pub const FIRE_T: f32 = 22.0;
/// Darunter liefert der Heckrotor keinen Gegendruck mehr.
pub const TAIL_LOST: f32 = 0.25;

// Bauteile, zugleich Stellen in `level` und im gepackten Zustand
pub const SKID_F: usize = 0;
pub const SKID_R: usize = 1;
pub const ROTOR: usize = 2;
pub const TAIL: usize = 3;
pub const ENGINE: usize = 4;
pub const CELL: usize = 5;

// Meldungen (Ereignis E_PART), Zahlen auch in src/damage-hud.ts: Bauteil * 2 + Stufe, darüber besondere Lagen
pub const W_FIRE: f32 = 12.0;
pub const W_FIRE_OUT: f32 = 13.0;
pub const W_ROTOR_OFF: f32 = 14.0;
pub const W_STRAND: f32 = 15.0;
pub const W_REPAIRED: f32 = 16.0;
pub const W_HOME: f32 = 17.0;
pub const W_DROWN: f32 = 18.0;

/// Körper aus Kreisen: x (in Blickrichtung), y, Radius, Bauteil.
const BODY: [(f32, f32, f32, usize); 9] = [
    (0.7, -0.1, 1.2, CELL),
    (1.95, -0.38, 0.52, CELL),
    (-0.9, -0.02, 1.1, CELL),
    (-0.5, 1.0, 0.42, ENGINE),
    (-2.35, 0.34, 0.42, TAIL),
    (-3.3, 0.48, 0.36, TAIL),
    (-4.2, 0.5, 0.4, TAIL),
    (-5.25, 1.85, 0.14, TAIL),
    (0.0, ROTOR_Y + 0.2, 0.3, ROTOR),
];
/// Messpunkte auf der Rotorscheibe als Anteil des Halbmessers, eng genug für eine 0,7 m breite Antenne.
const DISC: [f32; 10] = [-1.0, 1.0, -0.85, 0.85, -0.7, 0.7, -0.55, 0.55, -0.4, 0.4];

#[derive(Clone, Copy, Default)]
struct Contact {
    rx: f32,
    ry: f32,
    nx: f32,
    ny: f32,
    pen: f32,
    /// Geschwindigkeit des Hindernisses
    sx: f32,
    sy: f32,
    part: usize,
    blade: bool,
    mu: f32,
    goal: f32,
    jn: f32,
    jt: f32,
}

/// Stärkste Berührung eines Schritts, für Ton, Funken und Meldung
#[derive(Clone, Copy, Default)]
pub struct Mark {
    pub v: f32,
    pub x: f32,
    pub y: f32,
}
impl Mark {
    fn max(&mut self, v: f32, x: f32, y: f32) {
        if v > self.v {
            *self = Mark { v, x, y };
        }
    }
    pub fn take(&mut self) -> Option<Mark> {
        let m = *self;
        *self = Mark::default();
        (m.v > 0.0).then_some(m)
    }
}

pub struct Damage {
    /// Kufenbein vorn und hinten (in Blickrichtung), Rotorblätter, Heck, Triebwerk: 1 heil .. 0 zerstört
    pub skid: [f32; 2],
    pub blade: f32,
    pub tail: f32,
    pub engine: f32,
    /// Rotor abgerissen
    pub gone: bool,
    /// Restzeit bis zum Ausbrennen, 0 = kein Feuer
    pub fire: f32,
    /// Fortschritt beim Löschen am Boden
    pub douse: f32,
    /// Drehung ohne Heckrotor: läuft gerade / zweite Hälfte der Umdrehung
    pub spin: bool,
    pub half: bool,
    /// Zeit seit der letzten Berührung von Rumpf oder Rotor
    pub hull_t: f32,
    leg_t: [f32; 2],
    /// Zeit unter Wasser
    pub dunk: f32,
    /// Heftigster Aufprall des letzten Schritts, entscheidet mit über eine Explosion
    pub shock: f32,
    pub wet: bool,
    pub repairing: bool,
    pub strand: f32,
    /// Bereits gemeldete Stufe je Bauteil
    pub level: [u8; 6],
    pub homed: bool,
    /// Schlimmster Schaden beim letzten Flug
    pub carried: f32,
    /// Feuer bereits gemeldet
    pub told: bool,
    pub exploded: bool,
    pub still: f32,
    pub bump: Mark,
    pub scrape: Mark,
    pub strike: Mark,
    pub cool: [f32; 3],
}

impl Default for Damage {
    fn default() -> Damage {
        Damage {
            skid: [1.0; 2],
            blade: 1.0,
            tail: 1.0,
            engine: 1.0,
            gone: false,
            fire: 0.0,
            douse: 0.0,
            spin: false,
            half: false,
            hull_t: 9.0,
            leg_t: [1.0; 2],
            dunk: 0.0,
            shock: 0.0,
            wet: false,
            repairing: false,
            strand: 0.0,
            level: [0; 6],
            homed: false,
            carried: 0.0,
            told: false,
            exploded: false,
            still: 0.0,
            bump: Mark::default(),
            scrape: Mark::default(),
            strike: Mark::default(),
            cool: [0.0; 3],
        }
    }
}

impl Damage {
    /// Anteil des Auftriebs, den die Blätter noch liefern. Heil genau 1, damit der Flug bitgleich bleibt.
    pub fn lift(&self) -> f32 {
        if self.gone { 0.0 } else { 1.0 - 0.42 * (1.0 - self.blade) }
    }
    /// Anteil der Triebwerksleistung
    pub fn power(&self) -> f32 {
        1.0 - 0.58 * (1.0 - self.engine)
    }
    pub fn dead_engine(&self) -> bool {
        self.engine <= 0.02
    }
    /// Wie stark der Luftstrom von unten den Rotor antreiben muss: 0 bei gesunder, laufender Turbine
    pub fn windmill(&self, running: bool, n1: f32) -> f32 {
        if running { 1.0 - self.engine } else { 1.0 - smooth(0.25, 0.95, n1) }
    }
    pub fn part(&self, p: usize, health: f32) -> f32 {
        match p {
            SKID_F | SKID_R => self.skid[p],
            ROTOR => if self.gone { 0.0 } else { self.blade },
            TAIL => self.tail,
            ENGINE => self.engine,
            _ => health,
        }
    }
    pub fn worst(&self, health: f32) -> f32 {
        (0..6).map(|p| self.part(p, health)).fold(1.0, f32::min)
    }
    fn hurt_engine(&mut self, d: f32) {
        if d <= 0.0 {
            return;
        }
        self.engine = (self.engine - d).max(0.0);
        if self.engine < 0.3 && self.fire == 0.0 && !self.wet {
            self.fire = FIRE_T;
            self.douse = 0.0;
        }
    }
    /// Sechs Bauteile zu je vier Bit, exakt in einem f32
    pub fn pack(&self, health: f32) -> f32 {
        let q = |v: f32| (clamp(v, 0.0, 1.0) * 15.0).ceil() as u32;
        (0..6).fold(0, |a, p| a | q(self.part(p, health)) << (p * 4)) as f32
    }
    pub fn flags(&self) -> f32 {
        let b = |v: bool, i: u32| (v as u32) << i;
        (b(self.spin, 0) | b(self.half, 1) | b(self.gone, 2) | b(self.repairing, 3) | b(self.exploded, 4)
            | b(self.strand > 0.3, 5) | b(self.hull_t < 0.1, 6) | b(self.wet, 7)) as f32
    }
}

/// Aufprallgeschwindigkeit (auf die ganze Masse gerechnet) zu Schaden an der Zelle: 14 m/s sind das Ende.
fn harm(v: f32) -> f32 {
    ((v - 1.5).max(0.0) / 12.5).powi(2)
}
/// Geschwindigkeit eines pendelnden Hindernisses
pub fn drift(s: &Solid, t: f32) -> (f32, f32) {
    if s.mv[2] == 0.0 {
        return (0.0, 0.0);
    }
    let c = (t * s.mv[2] + s.mv[3]).cos() * s.mv[2];
    (s.mv[0] * c, s.mv[1] * c)
}

impl Heli {
    pub fn blade_r(&self) -> f32 {
        ROTOR_R * (0.62 + 0.38 * self.dmg.blade)
    }
    fn facing(&self, side: f32) -> usize {
        if side * self.dir > 0.0 { SKID_F } else { SKID_R }
    }
    /// Höhe des Kufenendes auf dieser Seite, eingeknickt liegt es höher
    pub fn leg_y(&self, side: f32) -> f32 {
        SKID_Y + LEG * (1.0 - self.dmg.skid[self.facing(side)])
    }
    /// Schieflage, in der das Gestell von selbst zur Ruhe kommt
    pub fn lean(&self) -> f32 {
        (self.leg_y(1.0) - self.leg_y(-1.0)) / (2.0 * SKID_X)
    }
    /// Liegt oder steht irgendwo auf
    pub fn touching(&self) -> bool {
        self.contacts > 0 || self.dmg.hull_t < 0.1
    }

    /// Aufsetzen eines Kufenbeins mit vn (nach unten negativ) und Rutschtempo vt
    pub fn leg_hit(&mut self, side: f32, vn: f32, vt: f32, x: f32, y: f32, dt: f32) {
        let k = self.facing(side);
        let fresh = self.dmg.leg_t[k] > 0.15;
        self.dmg.leg_t[k] = 0.0;
        if vt.abs() > 2.5 {
            self.dmg.scrape.max(vt.abs() / 15.0, x, y);
        }
        if vt.abs() > 9.0 {
            self.dmg.skid[k] = (self.dmg.skid[k] - (vt.abs() - 9.0) * 0.12 * dt * 4.0).max(0.0);
        }
        if !fresh {
            return;
        }
        // Ein verbogenes Bein gibt früher nach
        let over = -vn - (SOFT - 1.3 * (1.0 - self.dmg.skid[k]));
        if over > 0.0 {
            let d = &mut self.dmg;
            d.skid[k] = (d.skid[k] - 0.24 * over - 0.05 * over * over).max(0.0);
            d.bump.max(-vn, x, y);
            d.shock = d.shock.max(-vn);
            self.health -= 0.5 * (over / 7.0).powi(2);
            self.dmg.hurt_engine(0.05 * (over - 1.0));
            if over > 2.0 {
                self.dmg.tail = (self.dmg.tail - 0.06 * (over - 2.0)).max(0.0);
            }
        }
    }
    pub fn leg_on(&self, side: f32) -> bool {
        self.dmg.leg_t[self.facing(side)] < 0.01
    }
    pub fn leg_free(&mut self, side: f32, dt: f32) {
        let k = self.facing(side);
        self.dmg.leg_t[k] += dt;
    }

    fn collect(&self, w: &World, t: f32, dead: bool, out: &mut [Contact; 28]) -> usize {
        let mut n = 0;
        let mut near: [Option<&Solid>; 12] = [None; 12];
        let mut c = 0;
        for b in &w.solids {
            let (x0, y0, x1, y1) = b.b();
            if c < 12 && x0 < self.x + 7.0 && x1 > self.x - 7.0 && y0 < self.y + 7.0 && y1 > self.y - 7.0 {
                near[c] = Some(b);
                c += 1;
            }
        }
        let tunnel = w.mission == M_TUNNEL;
        let r = self.blade_r();
        let discs = if dead || self.dmg.gone { 0 } else { DISC.len() };
        for i in 0..BODY.len() + discs {
            let blade = i >= BODY.len();
            let (bx, by, rad, part) = if blade {
                (DISC[i - BODY.len()] * r, ROTOR_Y, 0.2, ROTOR)
            } else {
                let (bx, by, rad, part) = BODY[i];
                (bx * self.yaw, by, rad, part)
            };
            // Ein abgerissenes Heck kann nirgends mehr anstoßen
            if part == TAIL && self.dmg.tail <= 0.0 && BODY[i].0 < -3.4 {
                continue;
            }
            let (px, py) = self.to_world(bx, by);
            let mut add = |nx: f32, ny: f32, pen: f32, sv: (f32, f32)| {
                if n < out.len() {
                    out[n] = Contact {
                        rx: px - nx * rad - self.x,
                        ry: py - ny * rad - self.y,
                        nx,
                        ny,
                        pen,
                        sx: sv.0,
                        sy: sv.1,
                        part,
                        blade,
                        mu: if blade { 0.12 } else if dead { 0.55 } else { 0.35 },
                        ..Contact::default()
                    };
                    n += 1;
                }
            };
            // Gelände und Decke ändern sich langsam: dafür genügen die Blattspitzen und zwei Punkte innen
            let coarse = blade && !matches!(i - BODY.len(), 0 | 1 | 6 | 7);
            let g = if coarse { f32::MIN } else { w.ground(px) };
            if py - g < rad * 3.0 {
                let s = w.slope(px);
                let l = (1.0 + s * s).sqrt();
                let pen = rad - (py - g) / l;
                if pen > 0.0 {
                    add(-s / l, 1.0 / l, pen, (0.0, 0.0));
                }
            }
            let top = if tunnel && !coarse { w.ceiling(px) } else { f32::MAX };
            if tunnel && top - py < rad * 3.0 {
                let s = (w.ceiling(px + 0.7) - w.ceiling(px - 0.7)) / 1.4;
                let l = (1.0 + s * s).sqrt();
                let pen = rad - (top - py) / l;
                if pen > 0.0 {
                    add(s / l, -1.0 / l, pen, (0.0, 0.0));
                }
            }
            for b in near.iter().flatten() {
                let (x0, y0, x1, y1) = b.b();
                let (dx, dy) = (px - clamp(px, x0, x1), py - clamp(py, y0, y1));
                let d = len(dx, dy);
                if d >= rad {
                    continue;
                }
                if d > 1e-4 {
                    // Fuge zwischen Boden und Kasten: die Kante unter der Erde zählt nicht
                    add(dx / d, dy / d, rad - d, drift(b, t));
                    continue;
                }
                // Mittelpunkt im Kasten: auf dem kürzesten Weg hinaus, aber nicht in den Boden oder in die Decke
                let mut best = (px - x0, -1.0, 0.0);
                for q in [(x1 - px, 1.0, 0.0), (y1 - py, 0.0, 1.0), (py - y0, 0.0, -1.0)] {
                    let shut = (q.2 < 0.0 && y0 <= w.ground(px) + 0.5) || (q.2 > 0.0 && y1 >= w.ceiling(px) - 0.5);
                    if q.0 < best.0 && !shut {
                        best = q;
                    }
                }
                add(best.1, best.2, best.0 + rad, drift(b, t));
            }
        }
        n
    }

    fn point_v(&self, c: &Contact) -> (f32, f32) {
        (self.vx + self.om * c.ry - c.sx, self.vy - self.om * c.rx - c.sy)
    }

    /// Stöße von Rumpf und Rotor auflösen und in Schaden umrechnen. `dead`: treibendes Wrack ohne Rotor.
    pub fn collide(&mut self, w: &World, t: f32, dt: f32, m: f32, dead: bool) {
        let mut cs = [Contact::default(); 28];
        let n = self.collect(w, t, dead, &mut cs);
        self.dmg.hull_t += dt;
        if n == 0 {
            return;
        }
        self.dmg.hull_t = 0.0;
        let (mut hull, mut wear, mut snap) = ((0.0f32, CELL, 0.0f32), 0.0f32, (0.0f32, 0.0, 0.0));
        let turning = self.n > 0.15;
        for c in &mut cs[..n] {
            let (vx, vy) = self.point_v(c);
            let vn = vx * c.nx + vy * c.ny;
            let hit = (-vn).max(0.0);
            let (wx, wy) = (self.x + c.rx, self.y + c.ry);
            c.goal = if hit > 1.0 { hit * if dead { 0.12 } else { 0.25 } } else { 0.0 };
            if c.blade {
                if turning {
                    // Schleifen nutzt ab, Zuschlagen bricht Stücke heraus
                    let k = self.n * self.n;
                    wear = wear.max(k * (0.22 * dt + if hit > 0.6 { 0.011 * hit.powf(1.5) } else { 0.0 }));
                    self.dmg.strike.max(clamp(0.25 + hit / 9.0, 0.0, 0.99), wx, wy);
                }
                if hit > 10.0 && hit > snap.0 {
                    snap = (hit, c.nx, c.ny);
                }
                continue;
            }
            // Auf die ganze Masse gerechnet: ein Schlag aufs Heck hat weniger Energie als einer auf die Kabine
            let j = c.ry * c.nx - c.rx * c.ny;
            let ve = hit / (1.0 + m * j * j / INERTIA).sqrt();
            if ve > hull.0 {
                hull = (ve, c.part, hit);
            }
            if hit > 1.2 {
                self.dmg.bump.max(hit, wx, wy);
            }
        }
        self.dmg.shock = self.dmg.shock.max(hull.0);
        if !dead {
            self.dent(hull, wear);
            if snap.0 > 0.0 {
                // Die Blätter splittern und schlucken dabei einen Teil des Schwungs
                self.break_rotor(snap.1 * 3.5, snap.2 * 3.5);
            } else if self.dmg.blade < 0.1 {
                self.break_rotor(0.0, 0.0);
            }
        }
        if self.dmg.gone {
            for c in &mut cs[..n] {
                if c.blade {
                    c.mu = -1.0;
                }
            }
        }
        for _ in 0..4 {
            for i in 0..n {
                let mut c = cs[i];
                if c.mu < 0.0 {
                    continue;
                }
                let (vx, vy) = self.point_v(&c);
                let j = c.ry * c.nx - c.rx * c.ny;
                let vn = vx * c.nx + vy * c.ny;
                let jn = (c.jn + (c.goal - vn) / (1.0 / m + j * j / INERTIA)).max(0.0);
                let dn = jn - c.jn;
                c.jn = jn;
                self.push(c.nx * dn, c.ny * dn, c.rx, c.ry, m);
                let (tx, ty) = (c.ny, -c.nx);
                let (vx, vy) = self.point_v(&c);
                let j = c.ry * tx - c.rx * ty;
                let lim = c.mu * c.jn;
                let jt = clamp(c.jt - (vx * tx + vy * ty) / (1.0 / m + j * j / INERTIA), -lim, lim);
                let dj = jt - c.jt;
                c.jt = jt;
                self.push(tx * dj, ty * dj, c.rx, c.ry, m);
                cs[i] = c;
            }
        }
        for c in &cs[..n] {
            if c.mu < 0.0 {
                continue;
            }
            let (vx, vy) = self.point_v(c);
            let vt = (vx * c.ny - vy * c.nx).abs();
            if vt > 1.5 && c.jn > 0.0 && !c.blade {
                // Reibungsarbeit in Joule: ein langes Schrammen kostet, ein Rutscher kaum
                if !dead {
                    self.health -= c.jt.abs() * vt / 900_000.0;
                    if c.part == TAIL {
                        self.dmg.tail = (self.dmg.tail - c.jt.abs() * vt / 400_000.0).max(0.0);
                    }
                }
                self.dmg.scrape.max(vt / 15.0, self.x + c.rx, self.y + c.ry);
            }
            // Eindringen sanft herausschieben, ohne Schwung zu erzeugen
            let j = c.ry * c.nx - c.rx * c.ny;
            let p = (c.pen - 0.02).clamp(0.0, 0.5) * 0.22 / (1.0 / m + j * j / INERTIA);
            self.x += c.nx * p / m;
            self.y += c.ny * p / m;
            self.th += j * p / INERTIA;
        }
    }
    fn push(&mut self, jx: f32, jy: f32, rx: f32, ry: f32, m: f32) {
        self.vx += jx / m;
        self.vy += jy / m;
        self.om += (ry * jx - rx * jy) / INERTIA;
    }

    fn dent(&mut self, (ve, part, hit): (f32, usize, f32), wear: f32) {
        let l = harm(ve);
        if l > 0.0 {
            let k = match part {
                TAIL => 0.4,
                ENGINE | ROTOR => 0.7,
                _ => 1.0,
            };
            self.health -= l * k;
            match part {
                TAIL => self.dmg.tail = (self.dmg.tail - l * 1.5 - 0.035 * (hit - 1.5)).max(0.0),
                ENGINE => self.dmg.hurt_engine(l * 1.6 + 0.04 * (hit - 1.5)),
                ROTOR => self.dmg.blade = (self.dmg.blade - l * 2.0).max(0.0),
                _ => self.dmg.hurt_engine(l * 0.7),
            }
        }
        if wear > 0.0 && !self.dmg.gone {
            self.dmg.blade = (self.dmg.blade - wear).max(0.0);
            // Jeder Schlag bremst den Rotor
            self.n = (self.n - wear * 0.35).max(0.0);
        }
    }
    pub fn break_rotor(&mut self, jx: f32, jy: f32) {
        if self.dmg.gone {
            return;
        }
        self.dmg.gone = true;
        self.dmg.blade = 0.0;
        self.n = 0.0;
        self.vx += jx;
        self.vy += jy;
        self.om += 0.9 * self.dir;
        let (x, y) = self.to_world(0.0, ROTOR_Y);
        self.dmg.strike.max(2.0, x, y);
    }

    /// Flaktreffer aus Richtung (dx, dy): von hinten trifft es das Heck, von oben Triebwerk und Rotor
    pub fn flak(&mut self, dx: f32, dy: f32) {
        self.health -= 0.15;
        let (s, c) = self.th.sin_cos();
        let (bx, by) = ((dx * c - dy * s) * self.dir, dx * s + dy * c);
        self.dmg.hurt_engine(if by > 0.7 { 0.2 } else { 0.05 });
        if by > 0.7 {
            self.dmg.blade = (self.dmg.blade - 0.12).max(0.12);
        } else if bx < -0.7 {
            self.dmg.tail = (self.dmg.tail - 0.16).max(0.0);
        }
    }

    /// Wasser trägt kurz und bremst; wer zu lange untertaucht, ist verloren.
    pub fn water(&mut self, w: &World, m: f32, dt: f32) -> (f32, f32) {
        self.dmg.wet = false;
        if w.water < -900.0 {
            return (0.0, 0.0);
        }
        let deep = w.water - (self.y - 1.3);
        if deep <= 0.0 {
            self.dmg.dunk = (self.dmg.dunk - dt).max(0.0);
            return (0.0, 0.0);
        }
        let k = clamp(deep / 2.4, 0.0, 1.0);
        self.dmg.wet = true;
        if deep < 0.4 && self.vy < -1.5 {
            // Bauchplatscher: weicher als Fels, aber nicht weich
            let v = -self.vy * 0.75;
            if v > self.dmg.shock {
                self.health -= harm(v) - harm(self.dmg.shock);
                self.dmg.shock = v;
            }
            self.dmg.bump.max(-self.vy, self.x, w.water);
        }
        self.dmg.fire = 0.0;
        if deep > 1.9 {
            self.dmg.dunk += dt;
        }
        if w.water > self.y + ROTOR_Y && self.n > 0.15 {
            self.dmg.blade = (self.dmg.blade - 0.9 * dt).max(0.0);
            self.n = (self.n - 0.8 * dt).max(0.0);
            if self.dmg.blade < 0.1 {
                self.break_rotor(0.0, 0.0);
            }
        }
        self.om -= self.om * k * 1.6 * dt;
        (-self.vx * m * k * 1.1, m * G * 0.86 * k - self.vy * m * k * 1.5)
    }

    /// Verlorener Hubschrauber: taumelt, rutscht und bleibt liegen
    pub fn wreck_step(&mut self, w: &World, t: f32, dt: f32) {
        self.n = (self.n - self.n * 2.5 * dt - 0.1 * dt).max(0.0);
        if self.dmg.still > 0.6 {
            self.dmg.hull_t = 0.0;
            (self.vx, self.vy, self.om) = (0.0, 0.0, 0.0);
            return;
        }
        let m = self.mass();
        let (wx, wy) = self.water(w, m, dt);
        let v = len(self.vx, self.vy);
        self.vx += (wx / m - self.vx * (0.05 + 0.006 * v)) * dt;
        self.vy += (wy / m - G - self.vy * (0.05 + 0.006 * v)) * dt;
        self.om -= self.om * 0.3 * dt;
        self.x += self.vx * dt;
        self.y += self.vy * dt;
        self.th += self.om * dt;
        self.fence(w, dt);
        self.collide(w, t, dt, m, true);
        self.contacts = 0;
        if self.dmg.hull_t < 0.1 {
            // Knautschzone: am Boden kommt das Wrack zügig zur Ruhe
            self.om -= self.om * 1.8 * dt;
            self.vx -= self.vx * 0.9 * dt;
        }
        if self.dmg.hull_t < 0.1 && v < 0.35 && self.om.abs() < 0.12 {
            self.dmg.still += dt;
        } else {
            self.dmg.still = 0.0;
        }
    }

    /// Reicht es noch zum Abheben? Sonst ist ein gelandeter Hubschrauber gestrandet.
    pub fn flyable(&self, w: &World, endless: bool) -> bool {
        let (d, rho, tq) = (&self.dmg, w.density(self.y), self.mass() * G / T_HOVER);
        if d.gone || d.dead_engine() || (self.fuel <= 0.0 && !endless) || self.th.abs() > 1.25 {
            return false;
        }
        let need = 0.25 * rho + 0.75 * tq.powf(1.5) / rho.sqrt() / d.lift() * 0.72;
        T_MAX * rho * d.lift() * 1.15 > self.mass() * G && 1.75 * rho.sqrt() * d.power() > need * 0.85
    }

    /// Ausbessern am Tankplatz, ein Bauteil nach dem anderen. Gibt true zurück, wenn gerade alles fertig wurde.
    pub fn repair(&mut self, dt: f32) -> bool {
        let d = &mut self.dmg;
        d.fire = 0.0;
        self.health = (self.health + dt / 8.0).min(1.0);
        let step = |v: &mut f32, t: f32| {
            let open = *v < 1.0;
            if open {
                *v = (*v + dt / t).min(1.0);
            }
            open
        };
        let busy = step(&mut d.engine, 3.5)
            || step(&mut d.blade, 3.5)
            || step(&mut d.tail, 2.5)
            || step(&mut d.skid[0], 1.8)
            || step(&mut d.skid[1], 1.8);
        if d.blade > 0.6 {
            d.gone = false;
        }
        let was = d.repairing;
        d.repairing = busy || self.health < 1.0;
        was && !d.repairing
    }
}
