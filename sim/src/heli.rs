//! Hubschrauber: Turbine, Rotor, Auftrieb, Lage, Kufen und Seil.
use crate::damage::Damage;
use crate::math::*;
use crate::world::World;

pub const G: f32 = 9.81;
pub const EMPTY: f32 = 1900.0;
pub const FUEL_KG: f32 = 400.0;
pub const PERSON: f32 = 110.0;
pub const T_MAX: f32 = 42_000.0;
const T_IDLE: f32 = 0.16;
pub const T_HOVER: f32 = 22_600.0;
pub const INERTIA: f32 = 11_000.0;
pub const ROTOR_R: f32 = 5.2;
pub const ROTOR_Y: f32 = 1.75;
pub const SKID_X: f32 = 1.55;
pub const SKID_Y: f32 = -1.75;
pub const CABIN: usize = 4;
pub const NODES: usize = 14;
const HOOK_R: f32 = 0.25;
pub const ROPE_LONG: f32 = 13.0;
pub const ROPE_COOP: f32 = 22.0;

/// Messpunkte für knappes Vorbeifliegen im Rumpfsystem: x (in Blickrichtung), y, Radius. Berührungen: damage.rs
const HULL: [(f32, f32, f32); 5] = [
    (0.7, -0.1, 1.2),
    (-4.2, 0.5, 0.4),
    (ROTOR_R, ROTOR_Y, 0.2),
    (-ROTOR_R, ROTOR_Y, 0.2),
    (0.0, ROTOR_Y + 0.2, 0.3),
];

/// Eingabe stammt von der Profi-Steuerung, siehe pro.rs. aux ist dann das Pedal.
pub const BTN_PRO: u32 = 32;

#[derive(Clone, Copy, Default)]
pub struct Input {
    pub col: f32,
    pub cyc: f32,
    pub aux: f32,
    pub btn: u32,
}

pub enum Hit {
    None,
    Touch(f32),
    Crash,
}

pub struct Heli {
    pub x: f32,
    pub y: f32,
    pub vx: f32,
    pub vy: f32,
    pub th: f32,
    pub om: f32,
    pub dir: f32,
    pub yaw: f32,
    pub against: f32,
    pub engine: bool,
    pub n1: f32,
    pub n: f32,
    pub power: f32,
    pub col: f32,
    pub thrust: f32,
    pub fuel: f32,
    pub health: f32,
    pub alive: bool,
    pub ground_t: f32,
    pub air_t: f32,
    pub contacts: u32,
    pub agl: f32,
    pub hover: f32,
    pub vrs: f32,
    pub near_t: f32,
    pub near_cool: f32,
    pub cabin: Vec<u8>,
    // Seil
    pub rope_out: bool,
    pub rope_l: f32,
    pub rope_max: f32,
    pub p: [(f32, f32); NODES],
    pub q: [(f32, f32); NODES],
    pub hook_v: (f32, f32),
    pub load: (f32, f32),
    pub hang: Option<usize>,
    pub swing: f32,
    pub dmg: Damage,
    /// Platz unter dem Haken: wächst beim Einhängen auf Körpergröße.
    pub body: f32,
    /// Haken liegt auf.
    pub rest: bool,
    /// Tempo der Winde in m/s, positiv beim Ausfahren.
    pub winch: f32,
    /// Profi-Steuerung: Drehrate um die Hochachse und vom Heckrotor ausgeglichene Leistung
    pub yaw_v: f32,
    pub trim: f32,
}

impl Heli {
    pub fn new(x: f32, y: f32) -> Heli {
        let y = y - SKID_Y;
        Heli {
            x,
            y,
            vx: 0.0,
            vy: 0.0,
            th: 0.0,
            om: 0.0,
            dir: 1.0,
            yaw: 1.0,
            against: 0.0,
            engine: false,
            n1: 0.0,
            n: 0.0,
            power: 0.0,
            col: 0.0,
            thrust: 0.0,
            fuel: 1.0,
            health: 1.0,
            alive: true,
            ground_t: 1.0,
            air_t: 0.0,
            contacts: 2,
            agl: 0.0,
            hover: 0.5,
            vrs: 0.0,
            near_t: 0.0,
            near_cool: 2.0,
            cabin: vec![],
            rope_out: false,
            rope_l: 0.0,
            rope_max: ROPE_LONG,
            p: [(x, y - 1.3); NODES],
            q: [(x, y - 1.3); NODES],
            hook_v: (0.0, 0.0),
            load: (0.0, 0.0),
            hang: None,
            swing: 0.0,
            dmg: Damage::default(),
            body: HOOK_R,
            rest: false,
            winch: 0.0,
            yaw_v: 0.0,
            trim: 0.0,
        }
    }
    pub fn to_world(&self, bx: f32, by: f32) -> (f32, f32) {
        let (s, c) = self.th.sin_cos();
        (self.x + bx * c + by * s, self.y - bx * s + by * c)
    }
    pub fn attach(&self) -> (f32, f32) {
        self.to_world(0.0, -1.2)
    }
    pub fn hook(&self) -> (f32, f32) {
        self.p[NODES - 1]
    }
    pub fn landed(&self) -> bool {
        // Mit verbogenen Kufen steht er auch auf einem Bein oder auf dem Bauch fest genug
        let bent = self.dmg.skid[0].min(self.dmg.skid[1]) < 0.9 && self.touching() && self.th.abs() < 0.45;
        (self.contacts == 2 || bent) && len(self.vx, self.vy) < 0.6
    }
    pub fn mass(&self) -> f32 {
        EMPTY + self.fuel * FUEL_KG + self.cabin.len() as f32 * PERSON
    }

    pub fn step(&mut self, w: &World, inp: Input, t: f32, dt: f32, endless_fuel: bool) -> Hit {
        let rho = w.density(self.y);
        let pro = inp.btn & BTN_PRO != 0;
        // Pitch folgt dem Hebel mit kleiner Verzögerung
        self.col = approach(self.col, clamp(inp.col, 0.0, 1.0), if pro { 4.5 } else { 2.2 } * dt);
        if inp.col > 0.04 && self.fuel > 0.0 && !self.dmg.dead_engine() {
            self.engine = true;
        }
        if self.fuel <= 0.0 || self.dmg.dead_engine() {
            self.engine = false;
        }

        // Turbine: läuft träge hoch und erst dann liefert sie Leistung
        let target = if self.engine { 1.0 } else { 0.0 };
        self.n1 += (target - self.n1) * dt * if self.engine { 0.5 } else { 0.4 };
        self.n1 = clamp(self.n1, 0.0, 1.0);
        let tq = self.thrust / T_HOVER;
        let trans = 1.0 - 0.28 * smooth(6.0, 22.0, self.vx.abs());
        let lift = self.dmg.lift();
        let need = 0.25 * rho * self.n.powi(3) + 0.75 * tq.max(0.0).powf(1.5) / rho.sqrt() * trans / lift.max(0.3);
        let pmax = 1.75 * rho.sqrt() * smooth(0.25, 0.95, self.n1) * self.dmg.power();
        let want = clamp(need + (1.0 - self.n) * 9.0, 0.0, pmax);
        self.power += (want - self.power) * (dt / 0.3).min(1.0);
        // Autorotation: Ohne volle Turbinenleistung treibt der Luftstrom von unten den Rotor an. Am Schwebepfeil
        // stellen sich 8 m/s Sinken ein; der Schwung im Rotor reicht dann zum Abfangen kurz vor dem Boden.
        let free = if self.contacts > 0 { 0.0 } else { self.dmg.windmill(self.engine, self.n1) };
        let mut blow = 0.0;
        if free > 0.0 {
            let (s, c) = self.th.sin_cos();
            let up = -((self.vx - w.wind_at(self.y, t)) * s + self.vy * c);
            blow = free * up.max(0.0) / 8.0 * tq.max(0.0);
        }
        self.n += (self.power + blow - need) * (0.36 - 0.14 * free) * dt;
        if !self.engine {
            self.n -= self.n * 0.05 * dt;
        }
        // Beim Hochlaufen begrenzt der Anlasser das Tempo
        self.n = if self.dmg.gone { 0.0 } else { clamp(self.n, 0.0, 1.05) };
        if !endless_fuel && self.engine {
            self.fuel = (self.fuel - self.power.max(0.25) * dt / 280.0).max(0.0);
        }

        // Auftrieb
        let (s, c) = self.th.sin_cos();
        let wind = w.wind_at(self.y, t);
        let (ax, ay) = (self.vx - wind, self.vy);
        let v_axial = ax * s + ay * c;
        self.agl = self.y + SKID_Y - w.surface(self.x, self.y);
        let ge = 1.0 + 0.16 * (1.0 - clamp(self.agl / 9.0, 0.0, 1.0)).powi(2);
        let sink = smooth(6.5, 11.0, -v_axial) * (1.0 - smooth(4.0, 11.0, ax.abs())) * (1.0 - free);
        let in_ring = sink * smooth(0.2, 0.45, self.col);
        self.vrs += (in_ring - self.vrs) * 3.0 * dt;
        let trans_lift = 1.0 + 0.1 * smooth(5.0, 16.0, ax.abs());
        let base = T_MAX * self.n * self.n * rho * ge * trans_lift * clamp(1.0 - 0.028 * v_axial, 0.3, 1.3)
            * (1.0 - 0.22 * self.vrs)
            * lift;
        self.thrust = base * (T_IDLE + (1.0 - T_IDLE) * self.col);
        let m = self.mass();
        let full = T_MAX * rho * ge * trans_lift * lift.max(0.1);
        self.hover = clamp(((m * G - self.load.1) / full / c.max(0.5) - T_IDLE) / (1.0 - T_IDLE), 0.0, 1.0);

        let spd = len(ax, ay);
        let drag = 0.06 * m / 2300.0 + 0.0042 * spd * rho;
        let wide = if pro { self.broadside(ax) } else { 1.0 };
        let mut fx = self.thrust * s - drag * wide * 2300.0 * ax + self.load.0;
        let mut fy = self.thrust * c - drag * 2300.0 * ay * 1.3 + self.load.1 - m * G;

        // Lage: der Knüppel gibt den Neigungswinkel vor
        let auth = smooth(0.35, 0.9, self.n);
        let mut want = clamp(inp.cyc, -1.0, 1.0) * 0.46;
        let air = if self.contacts > 0 { 0.35 } else { 1.0 };
        if self.contacts > 0 {
            want += self.lean() / air;
        }
        if self.dmg.spin {
            want += 0.07 * self.yaw;
        }
        let mut tq_b = ((want * air - self.th) * 15.0 * auth - self.om * (6.4 * auth + 0.6)) * INERTIA;
        if pro && self.contacts == 0 {
            tq_b = self.stick(inp.cyc, ax, auth) * INERTIA;
        }
        tq_b += self.vrs * (t * 17.0).sin() * 1.6 * INERTIA;
        // Ungleiche Blätter rütteln
        tq_b += (1.0 - self.dmg.blade) * self.n * (t * 13.0).sin() * 1.3 * INERTIA;

        // Ohne Heckrotor helfen auch die Pedale nicht mehr
        if pro && self.dmg.tail > crate::damage::TAIL_LOST {
            self.dmg.spin = false;
            self.pedals(inp.aux, ax, dt);
        } else {
            self.turn(inp.cyc, dt);
        }

        // Kufen
        let mut hit = Hit::None;
        self.contacts = 0;
        for side in [-SKID_X, SKID_X] {
            let (px, py) = self.to_world(side, self.leg_y(side));
            let (rx, ry) = (px - self.x, py - self.y);
            let (mut vx, mut vy) = (self.vx + self.om * ry, self.vy - self.om * rx);
            let mut top = f32::MIN;
            let mut nrm = (0.0, 1.0);
            let mut on = None;
            let g = w.ground(px);
            if py < g {
                top = g;
                let sl = w.slope(px);
                let l = (1.0 + sl * sl).sqrt();
                nrm = (-sl / l, 1.0 / l);
            }
            for b in &w.solids {
                let (x0, _, x1, y1) = b.b();
                // Nur von oben: Wer seitlich in die Wand rutscht, würde sonst schlagartig aufs Dach geschoben
                let above = py > y1 - 0.5 && self.leg_on(side) || py - vy * dt > y1 - 0.12;
                if px > x0 && px < x1 && py < y1 && above && y1 > top {
                    top = y1;
                    nrm = (0.0, 1.0);
                    on = Some(b);
                }
            }
            if let Some(b) = on {
                let v = crate::damage::drift(b, t);
                vx -= v.0;
                vy -= v.1;
            }
            if top == f32::MIN {
                self.leg_free(side, dt);
                continue;
            }
            self.contacts += 1;
            let vn = vx * nrm.0 + vy * nrm.1;
            let vt = vx * nrm.1 - vy * nrm.0;
            if self.air_t > 0.25 {
                hit = Hit::Touch(-vn);
            }
            self.leg_hit(side, vn, vt, px, py, dt);
            let pen = ((top - py) * nrm.1).min(0.5);
            let fnn = (pen * 150_000.0 - vn * 13_000.0).max(0.0);
            // Ohne Rotor oder Triebwerk hält er auch am Hang fest, statt langsam wegzurutschen
            let grip = if self.dmg.gone || self.dmg.dead_engine() { 40_000.0 } else { 6_000.0 };
            let ft = -clamp(vt * grip, -0.8 * fnn, 0.8 * fnn);
            let (cx, cy) = (nrm.0 * fnn + nrm.1 * ft, nrm.1 * fnn - nrm.0 * ft);
            fx += cx;
            fy += cy;
            // positives Drehmoment = nach rechts kippen
            tq_b -= (rx * cy - ry * cx) * 0.8;
        }
        if self.contacts > 0 {
            self.air_t = 0.0;
            self.ground_t += dt;
        } else {
            self.air_t += dt;
            self.ground_t = 0.0;
        }

        let (wx, wy) = self.water(w, m, dt);
        self.vx += (fx + wx) / m * dt;
        self.vy += (fy + wy) / m * dt;
        self.om += tq_b / INERTIA * dt;
        self.x += self.vx * dt;
        self.y += self.vy * dt;
        self.th += self.om * dt;

        self.fence(w, dt);
        self.collide(w, t, dt, m, false);
        if self.health <= 0.0 || self.dmg.dunk > 1.2 {
            return Hit::Crash;
        }

        // Knapp vorbei?
        let mut near = f32::MAX;
        for (i, (bx, by, r)) in HULL.iter().enumerate() {
            let k = if i < 2 { self.yaw } else { 1.0 };
            let (px, py) = self.to_world(bx * k, *by);
            near = near.min(w.clearance(px, py) - r);
        }
        let quick = len(self.vx, self.vy) > 7.0;
        self.near_cool -= dt;
        if near <= 0.0 || self.dmg.hull_t < 0.1 {
            // Berührt ist nicht haarscharf
            self.near_t = 0.0;
            self.near_cool = self.near_cool.max(1.5);
        }
        if near < 1.7 && quick && self.near_cool <= 0.0 {
            self.near_t = 0.5;
        }
        hit
    }

    /// Blickrichtung. Mit krankem Heckrotor dreht er träge und eiert; fällt er ganz aus, dreht das Drehmoment
    /// des Hauptrotors den Rumpf. Weniger Schub oder Fahrt voraus bremst die Drehung.
    fn turn(&mut self, cyc: f32, dt: f32) {
        if cyc * self.dir < -0.15 {
            self.against += dt;
        } else {
            self.against = 0.0;
        }
        let air = self.contacts == 0 && self.dmg.hull_t > 0.1;
        let lost = 1.0 - smooth(0.0, crate::damage::TAIL_LOST, self.dmg.tail);
        let rate = lost * (0.25 + 1.0 * self.power.min(1.6)) * (1.0 - 0.9 * smooth(7.0, 17.0, self.vx.abs()));
        self.dmg.spin = air && rate > 0.12;
        if self.dmg.spin {
            self.yaw = approach(self.yaw, self.dir, rate * dt);
            if self.yaw == self.dir {
                self.dir = -self.dir;
                self.dmg.half = self.dir > 0.0;
            }
            return;
        }
        if self.contacts == 0 && (self.vx * self.dir < -5.0 || (self.against > 0.55 && self.vx * self.dir < 1.5)) {
            self.dir = -self.dir;
            self.against = 0.0;
        }
        self.yaw = approach(self.yaw, self.dir, 2.6 * (1.0 - 0.75 * (1.0 - self.dmg.tail)) * dt);
        if self.yaw.abs() == 1.0 {
            self.dmg.half = false;
        }
    }
    pub(crate) fn fence(&mut self, w: &World, dt: f32) {
        // Weiche Weltgrenzen
        if self.x < w.x0 + 8.0 && w.mission != crate::world::M_TUNNEL {
            self.vx += (w.x0 + 8.0 - self.x) * dt * 6.0;
        }
        if self.x > w.x1 - 8.0 {
            self.vx -= (self.x - w.x1 + 8.0) * dt * 6.0;
        }
        if self.y > w.top {
            self.vy -= (self.y - w.top) * dt * 3.0;
        }
    }

    /// Verlet-Seil mit Haken; gibt die Last an den Hubschrauber zurück.
    pub fn rope(&mut self, w: &World, t: f32, dt: f32, rate: f32) {
        let goal = if self.rope_out { self.rope_max } else { 0.0 };
        let a = self.attach();
        let was = self.rope_l;
        // Beim Einholen bremst die Winde sanfter als der freie Fall, sonst fliegt der Haken mit Schwung weiter nach oben
        let want = if goal > was { rate } else if goal < was { -rate } else { 0.0 };
        self.winch = approach(self.winch, want, if self.winch < 0.0 && want > self.winch { 8.0 } else { 40.0 } * dt);
        self.rope_l = clamp(was + self.winch * dt, 0.0, self.rope_max);
        if self.rope_l > was && !self.rest {
            // Die Winde gibt nur so viel Seil nach, wie der fallende Haken strafft. Sonst verknäuelt es sich.
            let h = self.hook();
            let taut = len(h.0 - a.0, h.1 - a.1) * 1.03 + 0.6;
            self.rope_l = self.rope_l.min(taut.max(was));
        }
        self.winch = (self.rope_l - was) / dt;
        if self.rope_l < 0.5 {
            for i in 0..NODES {
                self.p[i] = a;
                self.q[i] = (a.0 - self.vx * dt, a.1 - self.vy * dt);
            }
            self.hook_v = (self.vx, self.vy);
            self.load = (0.0, 0.0);
            self.body = HOOK_R;
            self.rest = false;
            return;
        }
        let full = if self.hang.is_some() { 1.9 } else { HOOK_R };
        self.body = approach(self.body, full, 6.0 * dt);
        let body = self.body;
        let wind = w.wind_at(a.1, t);
        for i in 1..NODES {
            let last = i == NODES - 1;
            let (px, py) = self.p[i];
            let k = if last { 0.45 } else { 0.9 };
            let vx = (px - self.q[i].0) / dt;
            let vy = (py - self.q[i].1) / dt;
            let mut ax = (wind - vx) * k * 0.5;
            let ay = -G - vy * k * 0.3;
            if last {
                ax += self.swing * 6.0;
            }
            self.q[i] = self.p[i];
            self.p[i] = (px + vx * dt + ax * dt * dt, py + vy * dt + ay * dt * dt);
        }
        let seg = self.rope_l / (NODES - 1) as f32;
        let hook_w = if self.hang.is_some() { 0.05 } else { 0.15 };
        for _ in 0..22 {
            self.p[0] = a;
            for i in 0..NODES - 1 {
                let (p, q) = (self.p[i], self.p[i + 1]);
                let (dx, dy) = (q.0 - p.0, q.1 - p.1);
                let d = len(dx, dy).max(1e-4);
                if d <= seg {
                    continue;
                }
                let w0 = if i == 0 { 0.0 } else { 1.0 };
                let w1 = if i + 1 == NODES - 1 { hook_w } else { 1.0 };
                let e = (d - seg) / d / (w0 + w1);
                self.p[i] = (p.0 + dx * e * w0, p.1 + dy * e * w0);
                self.p[i + 1] = (q.0 - dx * e * w1, q.1 - dy * e * w1);
            }
        }
        for i in 1..NODES {
            let r = if i == NODES - 1 { body } else { 0.05 };
            let (mut x, mut y) = self.p[i];
            let (vx, vy) = (x - self.q[i].0, y - self.q[i].1);
            // Herausschieben ist kein Schwung: quer zur Fläche bleibt nur Tempo, das ohnehin von ihr weg führt.
            let (mut side, mut touch) = (0.0f32, false);
            let g = w.ground(x) + r;
            if y < g {
                y = g;
                touch = true;
            }
            if w.mission == crate::world::M_TUNNEL {
                let c = w.ceiling(x) - 0.05;
                if y > c {
                    y = c;
                    self.q[i].1 = y - vy.min(0.0);
                }
            }
            for b in &w.solids {
                let (x0, y0, x1, y1) = b.b();
                if x > x0 && x < x1 && y > y0 && y < y1 + r {
                    let up = y1 + r - y;
                    let l = x - x0;
                    let rr = x1 - x;
                    if up <= l && up <= rr {
                        y = y1 + r;
                        touch = true;
                    } else if l < rr {
                        x = x0;
                        side = -1.0;
                    } else {
                        x = x1;
                        side = 1.0;
                    }
                }
            }
            // Quer zur Fläche kein Rückprall, längs dazu Reibung
            if side != 0.0 {
                self.q[i].0 = x - side * (vx * side).max(0.0);
                self.q[i].1 = y - vy * 0.65;
            }
            if touch {
                self.q[i].1 = y - vy.max(0.0);
                if side == 0.0 {
                    self.q[i].0 = x - vx * 0.65;
                }
            }
            self.p[i] = (x, y);
            self.rest = touch;
        }
        let h = self.hook();
        let v = ((h.0 - self.q[NODES - 1].0) / dt, (h.1 - self.q[NODES - 1].1) / dt);
        let acc = ((v.0 - self.hook_v.0) / dt, (v.1 - self.hook_v.1) / dt);
        self.hook_v = (lerp(self.hook_v.0, v.0, 0.6), lerp(self.hook_v.1, v.1, 0.6));
        let taut = len(h.0 - a.0, h.1 - a.1) > self.rope_l * 0.96;
        let ml = if self.hang.is_some() { 180.0 } else { 30.0 };
        let (lx, ly) = if taut {
            (clamp(-ml * acc.0, -2500.0, 2500.0), clamp(-ml * (G + acc.1), -5000.0, 0.0))
        } else {
            (0.0, 0.0)
        };
        self.load.0 += (lx - self.load.0) * 0.12;
        self.load.1 += (ly - self.load.1) * 0.12;
    }
}
