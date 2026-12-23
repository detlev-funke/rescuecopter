//! Spielregeln: Missionen, Personen, Punkte, Geschütze, Koop-Rollen.
use crate::drama::Drama;
use crate::damage::*;
use crate::heli::*;
use crate::math::*;
use crate::search::*;
use crate::world::*;

pub const DT: f32 = 1.0 / 60.0;
const SUB: usize = 4;

pub const MODE_SOLO: u32 = 0;
pub const MODE_DUO: u32 = 1;
pub const MODE_RUNNER: u32 = 2;
pub const MODE_WINCH: u32 = 3;

pub const BTN_ROPE: u32 = 1;
pub const BTN_JETS: u32 = 2;
pub const BTN_JUMP: u32 = 4;
pub const BTN_AGAIN: u32 = 8;
pub const BTN_LIGHT: u32 = 16;

pub const PH_FLY: u32 = 1;
pub const PH_CLEAR: u32 = 2;
pub const PH_CRASH: u32 = 3;
pub const PH_OVER: u32 = 4;

// Ereignisse für Ton, Partikel und Meldungen (Zahlen auch in src/sim.ts)
pub const E_CRASH: f32 = 1.0;
pub const E_GRAB: f32 = 2.0;
pub const E_ABOARD: f32 = 3.0;
pub const E_SAVED: f32 = 4.0;
pub const E_FELL: f32 = 5.0;
pub const E_REFUEL: f32 = 6.0;
pub const E_NEAR: f32 = 7.0;
pub const E_SOFT: f32 = 8.0;
pub const E_SHOT: f32 = 9.0;
pub const E_HIT: f32 = 10.0;
pub const E_JET: f32 = 11.0;
pub const E_BOOM: f32 = 12.0;
pub const E_GUN: f32 = 13.0;
pub const E_DROP: f32 = 14.0;
pub const E_CLEAR: f32 = 15.0;
pub const E_LIFE: f32 = 16.0;
pub const E_TOUCH: f32 = 17.0;
pub const E_JUMP: f32 = 18.0;
pub const E_SECURE: f32 = 19.0;
pub const E_STORM: f32 = 20.0;
// Dramaturgie, siehe drama.rs
pub const E_WINDOW: f32 = 29.0;
pub const E_INTIME: f32 = 30.0;
pub const E_LATE: f32 = 31.0;
pub const E_EVENT: f32 = 32.0;
// Nachtsuche: Person gefunden, Spur entdeckt (Wert: Art), Peilton (Wert: Nähe), Leuchtrakete
pub const E_FOUND: f32 = 25.0;
pub const E_CLUE: f32 = 26.0;
pub const E_BEEP: f32 = 27.0;
pub const E_FLARE: f32 = 28.0;
pub const E_SCRAPE: f32 = 21.0;
pub const E_BUMP: f32 = 22.0;
pub const E_BLADE: f32 = 23.0;
pub const E_PART: f32 = 24.0;

pub const S_WAIT: u8 = 0;
pub const S_HANG: u8 = 2;
pub const S_ABOARD: u8 = 3;
pub const S_WALK: u8 = 4;
pub const S_GONE: u8 = 5;
pub const S_CHUTE: u8 = 6;
pub const S_HURT: u8 = 8;
pub const S_DEPLOY: u8 = 9;
pub const S_HIDDEN: u8 = 10;
/// vermisst: steht irgendwo im Dunkeln, bis ein Scheinwerfer hinzeigt
pub const S_LOST: u8 = 11;

pub const T_CIVIL: u8 = 0;
pub const T_TROOP: u8 = 1;
pub const T_RUNNER: u8 = 2;

pub struct Person {
    pub kind: u8,
    pub st: u8,
    pub x: f32,
    pub y: f32,
    pub vx: f32,
    pub vy: f32,
    pub r0: f32,
    pub r1: f32,
    pub t: f32,
    pub heli: usize,
    pub face: f32,
    pub cool: f32,
}
pub struct Shot {
    pub x: f32,
    pub y: f32,
    pub vx: f32,
    pub vy: f32,
    pub t: f32,
}
pub struct Jet {
    pub x: f32,
    pub y: f32,
    pub tx: f32,
    pub ty: f32,
    pub gun: usize,
    pub bomb: Option<(f32, f32, f32)>,
}

pub struct Game {
    pub mission: u32,
    pub stage: u32,
    pub first_stage: u32,
    pub mode: u32,
    pub seed: u32,
    pub w: World,
    pub h: Vec<Heli>,
    pub people: Vec<Person>,
    pub runner: Option<usize>,
    pub grounded: bool,
    pub shots: Vec<Shot>,
    pub jets: Vec<Jet>,
    pub jets_left: u32,
    pub phase: u32,
    pub ptime: f32,
    pub t: f32,
    pub score: f32,
    pub stage_score: f32,
    pub lives: u32,
    pub next_life: f32,
    pub saved: u32,
    pub total: u32,
    pub troops: u32,
    pub storm: f32,
    pub chaser: f32,
    pub dist: f32,
    pub level_version: u32,
    pub ev: Vec<[f32; 4]>,
    pub prev: [u32; 2],
    pub refuel: [bool; 2],
    pub obj: (f32, f32, f32),
    pub exit_t: f32,
    pub level_t: f32,
    pub rng: Rng,
    pub dr: Drama,
    pub lamps: [Lamp; 2],
    pub s: Search,
}

impl Game {
    pub fn new(mission: u32, stage: u32, mode: u32, seed: u32) -> Game {
        let stage = stage.max(1);
        let mut g = Game {
            mission,
            stage,
            first_stage: stage,
            mode,
            seed,
            w: World::new(mission, stage, seed & 0xffff),
            h: vec![],
            people: vec![],
            runner: None,
            grounded: false,
            shots: vec![],
            jets: vec![],
            jets_left: 0,
            phase: PH_FLY,
            ptime: 0.0,
            t: 0.0,
            score: 0.0,
            stage_score: 0.0,
            lives: if mission == M_TUNNEL { 1 } else { 3 },
            next_life: 1500.0,
            saved: 0,
            total: 0,
            troops: 0,
            storm: 0.0,
            chaser: -70.0,
            dist: 0.0,
            level_version: 0,
            ev: vec![],
            prev: [0; 2],
            refuel: [false; 2],
            obj: (0.0, 0.0, 0.0),
            exit_t: 0.0,
            level_t: 0.0,
            rng: Rng::new(seed ^ 55),
            dr: Drama::idle(),
            lamps: [Lamp::new(dark(mission)), Lamp::new(dark(mission))],
            s: Search::default(),
        };
        g.load();
        g
    }

    fn load(&mut self) {
        // Nur die unteren 16 Bit formen das Gelände, die oberen wählen die Störung (drama.rs)
        self.w = World::new(self.mission, self.stage, self.seed & 0xffff);
        self.level_version += 1;
        self.phase = PH_FLY;
        self.ptime = 0.0;
        self.level_t = 0.0;
        self.people.clear();
        self.shots.clear();
        self.jets.clear();
        self.saved = 0;
        self.troops = 0;
        self.storm = 0.0;
        self.chaser = -70.0;
        self.dist = 0.0;
        self.runner = None;
        self.refuel = [true; 2];
        self.stage_score = self.score;
        let (sx, sy) = self.w.start;
        self.h.clear();
        if self.mode == MODE_DUO {
            self.h.push(Heli::new(sx + 6.8, sy));
            self.h.push(Heli::new(sx - 6.8, sy));
        } else {
            self.h.push(Heli::new(sx, sy));
        }
        if self.mode == MODE_WINCH {
            self.h[0].rope_max = ROPE_COOP;
        }
        let hurt = self.mode == MODE_RUNNER;
        for s in &self.w.spots {
            self.people.push(Person {
                kind: T_CIVIL,
                st: if self.mission == M_COMMANDO { S_HIDDEN } else if hurt { S_HURT } else { S_WAIT },
                x: s.x,
                y: s.y,
                vx: 0.0,
                vy: 0.0,
                r0: s.r0,
                r1: s.r1,
                t: s.x,
                heli: 0,
                face: 1.0,
                cool: 0.0,
            });
        }
        if self.mission == M_COMMANDO {
            // Geiseln warten im Bunker, bis das Team sie befreit
            let s = &self.w.spots[0];
            let (x, y, r0, r1) = (s.x, s.y, s.r0, s.r1);
            for i in 0..(self.stage as usize).min(3) {
                self.people.push(blank(T_CIVIL, S_HIDDEN, x + 3.0 * (i as f32 + 1.0), y, r0, r1));
            }
            self.troops = 4;
            for i in 0..4 {
                let hi = i % self.h.len();
                self.h[hi].cabin.push(T_TROOP);
                let mut p = blank(T_TROOP, S_ABOARD, sx, sy, r0, r1);
                p.heli = hi;
                self.people.push(p);
            }
            self.jets_left = 2 + self.stage / 4;
        } else {
            self.jets_left = 0;
        }
        if self.mission == M_SEARCH {
            self.hide_people();
        }
        self.total = self.people.iter().filter(|p| p.kind == T_CIVIL).count() as u32;
        if self.mode == MODE_RUNNER {
            self.runner = Some(self.people.len());
            self.people.push(blank(T_RUNNER, S_ABOARD, sx, sy, -1e9, 1e9));
        }
        self.plan();
    }

    pub(crate) fn emit(&mut self, k: f32, x: f32, y: f32, v: f32) {
        if self.ev.len() < 32 {
            self.ev.push([k, x, y, v]);
        }
    }
    pub(crate) fn points(&mut self, v: f32) {
        self.score = (self.score + v).max(0.0);
        if self.score >= self.next_life && self.mission != M_TUNNEL {
            self.next_life += 2500.0;
            self.lives += 1;
            self.emit(E_LIFE, self.h[0].x, self.h[0].y, self.lives as f32);
        }
    }

    pub fn step(&mut self, inp: [Input; 2]) {
        self.ev.clear();
        let edge = [inp[0].btn & !self.prev[0], inp[1].btn & !self.prev[1]];
        self.prev = [inp[0].btn, inp[1].btn];
        self.t += DT;
        self.ptime += DT;
        self.level_t += DT;
        self.w.animate(self.level_t);
        self.sink();

        let nh = self.h.len();
        for i in 0..nh {
            if self.h[i].alive {
                self.fly(i, inp, edge);
            } else {
                for s in 0..SUB {
                    let h = &mut self.h[i];
                    h.wreck_step(&self.w, self.level_t + s as f32 * DT / SUB as f32, DT / SUB as f32);
                }
                self.marks(i);
            }
        }
        self.brush();
        if self.phase == PH_FLY || self.phase == PH_CLEAR {
            self.run_people(inp, edge);
        }
        self.aim_lamps(inp, edge);
        if self.mission == M_SEARCH {
            self.search();
        }
        self.war(edge);
        if self.mission == M_TUNNEL {
            self.tunnel();
        }
        self.drama();
        self.objective();

        match self.phase {
            PH_FLY => {
                let civil_left = self.people.iter().any(|p| p.kind == T_CIVIL && p.st != S_GONE && p.st != S_WALK);
                if self.mission != M_TUNNEL && !civil_left {
                    let f: f32 = self.h.iter().map(|h| h.fuel).sum::<f32>() / nh as f32;
                    let bonus = 150.0 + (f * 100.0).round() + 50.0 * self.stage as f32 + self.goal_bonus() + self.s.clock.round();
                    self.points(bonus);
                    self.phase = PH_CLEAR;
                    self.ptime = 0.0;
                    self.emit(E_CLEAR, self.h[0].x, self.h[0].y, bonus);
                }
            }
            // Nach der Auswertung geht es auf Knopfdruck weiter
            PH_CLEAR if self.ptime > 5.0 || (self.ptime > 1.0 && (edge[0] | edge[1]) & BTN_AGAIN != 0) => {
                self.stage += 1;
                self.load();
            }
            PH_CRASH if self.ptime > 3.2 => {
                if self.lives == 0 {
                    self.phase = PH_OVER;
                    self.ptime = 0.0;
                } else {
                    self.score = self.stage_score;
                    self.load();
                }
            }
            PH_OVER if (edge[0] | edge[1]) & BTN_AGAIN != 0 => {
                self.score = 0.0;
                self.next_life = 1500.0;
                self.lives = if self.mission == M_TUNNEL { 1 } else { 3 };
                self.stage = self.first_stage;
                if self.mission == M_TUNNEL {
                    self.seed = self.seed.wrapping_add(1);
                }
                self.load();
            }
            _ => {}
        }
    }

    /// Hubschrauber verloren. Ob er explodiert, entscheiden Feuer, Tempo und Sprit; sonst bleibt nur ein Wrack.
    fn crash(&mut self, i: usize, boom: bool) {
        let h = &mut self.h[i];
        h.alive = false;
        h.rope_l = 0.0;
        h.engine = false;
        h.dmg.exploded = boom;
        h.dmg.repairing = false;
        if boom {
            h.break_rotor(0.0, 4.0);
            h.om += 1.2 * h.dir;
        }
        let (x, y) = (h.x, h.y);
        self.emit(E_CRASH, x, y, boom as u32 as f32);
        if self.phase == PH_FLY {
            self.phase = PH_CRASH;
            self.ptime = 0.0;
            self.lives = self.lives.saturating_sub(1);
        }
    }

    fn fly(&mut self, i: usize, inp: [Input; 2], edge: [u32; 2]) {
        let me = if self.mode == MODE_DUO { inp[i] } else { inp[0] };
        let press = if self.mode == MODE_DUO { edge[i] } else { edge[0] };
        let winch = self.mode == MODE_WINCH;
        let mut rate = if self.h[i].hang.is_some() { 5.0 } else { 9.0 };
        if winch {
            let a = clamp(inp[1].aux, -1.0, 1.0);
            self.h[i].rope_out = a > 0.0;
            rate = a.abs() * 7.0;
            self.h[i].swing = clamp(inp[1].cyc, -1.0, 1.0);
        } else {
            self.h[i].swing = match self.runner {
                Some(r) if self.h[i].hang == Some(r) => clamp(inp[1].cyc, -1.0, 1.0) * 0.8,
                _ => 0.0,
            };
            if press & BTN_ROPE != 0 {
                self.h[i].rope_out = !self.h[i].rope_out;
            }
        }
        let endless = self.mission == M_TUNNEL;
        let (mut touch, mut crash) = (None, false);
        self.h[i].dmg.shock = 0.0;
        for s in 0..SUB {
            let t = self.level_t + s as f32 * DT / SUB as f32;
            match self.h[i].step(&self.w, me, t, DT / SUB as f32, endless) {
                Hit::Crash => {
                    crash = true;
                    break;
                }
                Hit::Touch(v) => touch = Some(v),
                Hit::None => {}
            }
        }
        self.marks(i);
        let h = &self.h[i];
        if crash || h.health <= 0.0 {
            let hot = h.dmg.fire > 0.0 || (h.dmg.shock > 13.0 && h.fuel > 0.04);
            let boom = hot && !h.dmg.wet;
            if h.dmg.dunk > 1.2 {
                self.warn(i, W_DROWN, 0.0);
            }
            self.crash(i, boom);
            return;
        }
        if self.burn(i) {
            self.crash(i, true);
            return;
        }
        self.h[i].rope(&self.w, self.level_t, DT, rate);

        let (x, y) = (self.h[i].x, self.h[i].y);
        let feet = y + SKID_Y;
        let pad = self.w.pad_at(x, feet);
        if let Some(v) = touch {
            self.emit(E_TOUCH, x, feet, v);
            if v < 1.1 && pad & (P_BASE | P_FUEL) != 0 && self.phase == PH_FLY && self.level_t > 12.0 {
                self.points(20.0);
                self.emit(E_SOFT, x, y, 20.0);
            }
        }
        let h = &mut self.h[i];
        if h.near_t > 0.0 {
            h.near_t -= DT;
            if h.near_t <= 0.0 {
                h.near_cool = 2.5;
                if self.phase == PH_FLY {
                    self.points(25.0);
                    self.emit(E_NEAR, x, y, 25.0);
                }
            }
        }
        // Tanken und ausbessern
        self.care(i, pad);
        if !self.h[i].alive {
            return;
        }
        let h = &mut self.h[i];
        if h.landed() && pad & P_FUEL != 0 && h.fuel < 1.0 {
            h.fuel = (h.fuel + DT / 5.0).min(1.0);
            if !self.refuel[i] {
                self.refuel[i] = true;
                self.emit(E_REFUEL, x, y, 0.0);
            }
        } else if h.contacts == 0 {
            self.refuel[i] = false;
        }
    }

    fn run_people(&mut self, inp: [Input; 2], edge: [u32; 2]) {
        self.exit_t -= DT;
        for k in 0..self.people.len() {
            let (kind, st) = (self.people[k].kind, self.people[k].st);
            self.people[k].t += DT;
            self.people[k].cool -= DT;
            match st {
                S_WAIT => self.wait(k),
                S_HANG => self.hang(k, edge[1]),
                S_ABOARD => self.aboard(k, edge[1]),
                S_CHUTE => {
                    let wind = self.w.wind_at(self.people[k].y, self.level_t);
                    let p = &mut self.people[k];
                    p.vy = approach(p.vy, -3.6, 22.0 * DT);
                    p.vx = approach(p.vx, wind * 0.25, 8.0 * DT);
                    p.x = clamp(p.x + p.vx * DT, self.w.x0 + 12.0, self.w.x1 - 12.0);
                    let y0 = p.y;
                    p.y += p.vy * DT;
                    let (x, y) = (p.x, p.y);
                    let s = self.w.surface(x, y0);
                    let p = &mut self.people[k];
                    if y <= s {
                        p.y = s;
                        p.st = S_WAIT;
                        p.r0 = x - 2.0;
                        p.r1 = x + 2.0;
                        p.vx = 0.0;
                        p.cool = 0.5;
                    }
                }
                S_WALK | S_DEPLOY => {
                    let p = &mut self.people[k];
                    p.x += p.face * 3.4 * DT;
                    p.vx = p.face * 3.4;
                    let y = self.w.surface(p.x, p.y + 0.5);
                    let p = &mut self.people[k];
                    p.y = y;
                    p.cool -= DT;
                    if p.cool < -7.0 {
                        p.st = S_GONE;
                    }
                }
                S_HURT => {
                    if let Some(r) = self.runner {
                        let (rx, ry, rs) = (self.people[r].x, self.people[r].y, self.people[r].st);
                        let p = &mut self.people[k];
                        if rs == S_WAIT && (rx - p.x).abs() < 1.8 && (ry - p.y).abs() < 1.5 {
                            p.st = S_WAIT;
                            p.cool = 0.6;
                            let (x, y) = (p.x, p.y);
                            self.points(40.0);
                            self.emit(E_SECURE, x, y, 40.0);
                        }
                    }
                }
                _ => {}
            }
            if kind == T_RUNNER && self.people[k].st == S_WAIT {
                self.run_runner(k, inp[1], edge[1]);
            }
        }
    }

    /// Wartende Person: läuft zum Haken oder zu einem gelandeten Hubschrauber.
    fn wait(&mut self, k: usize) {
        let runner = self.people[k].kind == T_RUNNER;
        let (x, y) = (self.people[k].x, self.people[k].y);
        let mut goal: Option<f32> = None;
        for i in 0..self.h.len() {
            let h = &self.h[i];
            if !h.alive {
                continue;
            }
            let room = h.cabin.len() < CABIN || runner;
            // Einsteigen am Boden
            if h.landed() && (h.y + SKID_Y - y).abs() < 1.6 && (h.x - x).abs() < 15.0 && room {
                goal = Some(h.x);
                if (h.x - x).abs() < 2.4 && self.people[k].cool <= 0.0 {
                    self.enter(k, i);
                    return;
                }
            }
            if h.hang.is_some() || h.rope_l < 3.0 || !room {
                continue;
            }
            let (hx, hy) = h.hook();
            if (hx - x).abs() < 10.0 && hy - y > -1.5 && hy - y < 7.0 {
                goal = Some(hx);
            }
            let reach = if self.mode == MODE_WINCH { 1.7 } else { 1.9 };
            let near = len(hx - x, clamp(hy - y - 1.5, -9.0, 9.0)) < reach;
            let slow = len(h.hook_v.0, h.hook_v.1) < 8.0;
            if near && slow && self.people[k].cool <= 0.0 {
                self.h[i].hang = Some(k);
                self.people[k].st = S_HANG;
                self.people[k].heli = i;
                if !runner {
                    self.points(25.0);
                }
                self.emit(E_GRAB, x, y, k as f32);
                return;
            }
        }
        if runner {
            return;
        }
        let p = &mut self.people[k];
        let want = match goal {
            Some(g) => {
                p.face = if g > p.x { 1.0 } else { -1.0 };
                if (g - p.x).abs() > 0.3 { p.face * 3.2 } else { 0.0 }
            }
            None => 0.0,
        };
        p.vx = approach(p.vx, want, 14.0 * DT);
        let nx = clamp(p.x + p.vx * DT, p.r0, p.r1);
        if nx == p.x {
            p.vx = 0.0;
        }
        p.x = nx;
        p.y = self.w.surface(nx, y + 0.4);
    }

    fn enter(&mut self, k: usize, i: usize) {
        let kind = self.people[k].kind;
        self.people[k].st = S_ABOARD;
        self.people[k].heli = i;
        if self.h[i].hang == Some(k) {
            self.h[i].hang = None;
        }
        if kind != T_RUNNER {
            self.h[i].cabin.push(kind);
            self.points(25.0);
        }
        self.emit(E_ABOARD, self.h[i].x, self.h[i].y, kind as f32);
    }

    fn hang(&mut self, k: usize, edge1: u32) {
        let i = self.people[k].heli;
        let runner = self.people[k].kind == T_RUNNER;
        let (hx, hy) = self.h[i].hook();
        let hv = self.h[i].hook_v;
        let p = &mut self.people[k];
        p.x = hx;
        // Beim Einhängen steht er noch, bis ihn der Haken anhebt
        p.y = (hy - 1.9).max(self.w.surface(hx, hy));
        p.vx = hv.0;
        p.vy = hv.1;
        if !self.h[i].alive {
            p.st = S_CHUTE;
            return;
        }
        if self.h[i].rope_l < 2.3 && !self.h[i].rope_out {
            self.enter(k, i);
            return;
        }
        let s = self.w.surface(hx, hy);
        let low = hy - 1.9 - s < 0.8;
        // Abseilen direkt an der Basis zählt auch
        if low && !runner && self.w.pad_at(hx, s) & P_BASE != 0 && len(hv.0, hv.1) < 4.5 {
            self.h[i].hang = None;
            self.people[k].y = s;
            self.save(k, 25.0);
            return;
        }
        if runner && edge1 & BTN_JUMP != 0 {
            self.h[i].hang = None;
            let p = &mut self.people[k];
            p.st = S_WAIT;
            p.cool = 0.9;
            p.vy = p.vy.max(-2.0) + 3.0;
            self.emit(E_JUMP, hx, hy, 0.0);
            return;
        }
        // Gegen ein Hindernis geschleudert? Dann reißt der Griff, der Schirm geht auf.
        let mut slam = false;
        for (px, py) in [(hx, hy - 0.5), (hx, hy - 1.4)] {
            if self.w.clearance(px, py) < 0.45 && len(hv.0, hv.1) > 9.0 {
                slam = true;
            }
        }
        if slam {
            self.h[i].hang = None;
            let p = &mut self.people[k];
            p.vx = -hv.0 * 0.3;
            p.vy = 2.0;
            if runner {
                p.st = S_WAIT;
                p.cool = 0.9;
            } else {
                p.st = S_CHUTE;
                self.points(-50.0);
                self.emit(E_FELL, hx, hy, -50.0);
            }
        }
    }

    fn aboard(&mut self, k: usize, edge1: u32) {
        let i = self.people[k].heli;
        let (hx, hy) = (self.h[i].x, self.h[i].y);
        self.people[k].x = hx;
        self.people[k].y = hy;
        if !self.h[i].alive {
            return;
        }
        let kind = self.people[k].kind;
        let feet = hy + SKID_Y;
        let landed = self.h[i].landed() && self.h[i].ground_t > 0.5;
        let pad = self.w.pad_at(hx, feet);
        if kind == T_RUNNER {
            let out = self.h[i].rope_l > 4.0 && self.h[i].hang.is_none();
            if edge1 & BTN_JUMP != 0 {
                if out {
                    self.h[i].hang = Some(k);
                    self.people[k].st = S_HANG;
                    self.emit(E_GRAB, hx, hy, k as f32);
                } else if landed {
                    let y = self.w.surface(hx, feet + 0.5);
                    let p = &mut self.people[k];
                    p.st = S_WAIT;
                    p.y = y;
                    p.vx = 0.0;
                    p.vy = 0.0;
                    p.cool = 1.6;
                }
            }
            return;
        }
        if self.exit_t > 0.0 || self.phase != PH_FLY {
            return;
        }
        if kind == T_CIVIL && landed && pad & P_BASE != 0 {
            self.leave(k, i, T_CIVIL);
            self.people[k].y = feet;
            self.exit_t = 0.4;
            self.save(k, 0.0);
        }
        if kind == T_TROOP {
            let (rx, ry) = self.h[i].hook();
            let s = self.w.surface(rx, ry);
            let by_rope = self.h[i].rope_l > 6.0
                && ry - s < 4.5
                && self.w.pad_at(rx, s) & P_LZ != 0
                && self.h[i].vx.abs() < 5.0;
            if by_rope || (landed && pad & P_LZ != 0) {
                self.leave(k, i, T_TROOP);
                let x = if by_rope { rx } else { hx };
                let p = &mut self.people[k];
                p.st = S_DEPLOY;
                p.x = x;
                p.y = s;
                p.cool = 0.0;
                p.face = if self.troops % 2 == 0 { 1.0 } else { -1.0 };
                self.troops -= 1;
                self.exit_t = 0.8;
                self.points(50.0);
                self.emit(E_DROP, x, s, self.troops as f32);
                if self.troops == 0 {
                    self.storm = 7.0;
                }
            }
        }
    }
    fn leave(&mut self, _k: usize, i: usize, kind: u8) {
        if let Some(j) = self.h[i].cabin.iter().position(|c| *c == kind) {
            self.h[i].cabin.remove(j);
        }
    }
    fn save(&mut self, k: usize, extra: f32) {
        let hx = self.people[k].x;
        let c = self.w.pads[0].x0;
        let p = &mut self.people[k];
        p.st = S_WALK;
        p.cool = 0.0;
        p.face = if hx - c < 12.0 { -1.0 } else { 1.0 };
        let y = p.y;
        self.saved += 1;
        let v = 100.0 + extra;
        self.points(v);
        self.emit(E_SAVED, hx, y, v);
    }

    /// Die Bodenfigur im Koop-Modus: laufen, springen, ans Seil.
    fn run_runner(&mut self, k: usize, inp: Input, edge: u32) {
        let p = &self.people[k];
        let (mut x, mut y, mut vx, mut vy) = (p.x, p.y, p.vx, p.vy);
        let s = self.w.surface(x, y);
        let on = y <= s + 0.06 && vy <= 0.1;
        let want = clamp(inp.cyc, -1.0, 1.0) * 6.8;
        vx = approach(vx, want, if on { 60.0 } else { 26.0 } * DT);
        if on {
            vy = 0.0;
            if edge & BTN_JUMP != 0 {
                vy = 9.4;
                self.emit(E_JUMP, x, y, 1.0);
            }
        }
        vy -= if inp.btn & BTN_JUMP != 0 && vy > 0.0 { 17.0 } else { 25.0 } * DT;
        // waagerecht: Kästen und steile Hänge halten auf
        let nx = clamp(x + vx * DT, self.w.x0 + 4.0, self.w.x1 - 4.0);
        let side = nx + vx.signum() * 0.35;
        let wall = self.w.solids.iter().any(|b| {
            let (x0, y0, x1, y1) = b.b();
            side > x0 && side < x1 && y + 0.45 < y1 && y + 1.7 > y0
        });
        if wall {
            vx = 0.0;
        } else {
            x = nx;
        }
        let y0 = y;
        y += vy * DT;
        let s = self.w.surface(x, y0.max(y));
        if y <= s || (on && vy <= 0.0 && y - s < 0.35) {
            if vy < -19.0 {
                // zu tief gesprungen: zurück in den Hubschrauber
                self.points(-50.0);
                self.emit(E_FELL, x, s, -50.0);
                let p = &mut self.people[k];
                p.st = S_ABOARD;
                p.heli = 0;
                return;
            }
            y = s;
            vy = 0.0;
        }
        if self.w.water > -900.0 && y <= self.w.water + 0.01 {
            vx *= 0.9;
        }
        self.grounded = vy == 0.0;
        let p = &mut self.people[k];
        if vx.abs() > 0.4 {
            p.face = vx.signum();
        }
        p.x = x;
        p.y = y;
        p.vx = vx;
        p.vy = vy;
    }

    fn war(&mut self, edge: [u32; 2]) {
        if self.mission != M_COMMANDO {
            return;
        }
        let caller = edge[0] | if self.mode == MODE_DUO || self.mode == MODE_WINCH { edge[1] } else { 0 };
        if caller & BTN_JETS != 0 && self.jets_left > 0 && self.phase == PH_FLY {
            let hx = self.h[0].x;
            let mut best = None;
            for (i, g) in self.w.guns.iter().enumerate() {
                let taken = self.jets.iter().any(|j| j.gun == i);
                let d = g.x - hx;
                if g.alive && !taken && d.abs() < 420.0 {
                    let cost = if d * self.h[0].dir > -20.0 { d.abs() } else { d.abs() * 2.5 };
                    if best.map_or(true, |(b, _)| cost < b) {
                        best = Some((cost, i));
                    }
                }
            }
            if let Some((_, i)) = best {
                self.jets_left -= 1;
                let g = &self.w.guns[i];
                let y = self.w.roof(g.x - 60.0, g.x + 60.0).max(self.h[0].y) + 34.0;
                self.jets.push(Jet { x: hx.min(g.x) - 260.0, y, tx: g.x, ty: g.y, gun: i, bomb: None });
                self.emit(E_JET, hx, y, i as f32);
            }
        }
        let mut booms = vec![];
        for j in &mut self.jets {
            j.x += 130.0 * DT;
            match &mut j.bomb {
                None => {
                    // Bombe so ausklinken, dass sie das Ziel trifft
                    let fall = (2.0 * (j.y - j.ty) / 18.0).max(0.0).sqrt();
                    if j.x + 85.0 * fall >= j.tx && !(j.gun == usize::MAX) {
                        j.bomb = Some((j.x, j.y, 0.0));
                    }
                }
                Some(b) if j.gun != usize::MAX => {
                    b.0 += 85.0 * DT;
                    b.2 -= 18.0 * DT;
                    b.1 += b.2 * DT;
                    if b.1 <= j.ty + 1.0 {
                        booms.push((j.tx, j.ty, j.gun));
                        j.gun = usize::MAX;
                    }
                }
                _ => {}
            }
        }
        for (x, y, g) in booms {
            self.emit(E_BOOM, x, y, 1.0);
            if self.w.guns[g].alive {
                self.w.guns[g].alive = false;
                self.points(50.0);
                self.emit(E_GUN, x, y, 50.0);
            }
        }
        let far = self.h[0].x + 700.0;
        self.jets.retain(|j| j.x < far || j.gun != usize::MAX);

        // Sturm auf den Bunker: danach schweigen die Geschütze, die Geiseln kommen raus
        if self.storm > 0.0 {
            let before = self.storm;
            self.storm -= DT;
            let (lx, ly) = (self.w.spots[0].x, self.w.spots[0].y);
            for (t, dx) in [(4.0, -37.0), (2.5, 38.0), (1.2, -30.0)] {
                if before > t && self.storm <= t {
                    self.emit(E_BOOM, lx + dx, ly + 9.0, 0.6);
                }
            }
            if self.storm <= 0.0 {
                let mut n = 0.0;
                for p in &mut self.people {
                    if p.st == S_HIDDEN {
                        p.st = if self.mode == MODE_RUNNER { S_HURT } else { S_WAIT };
                        n += 1.0;
                    }
                }
                self.emit(E_STORM, lx, ly, n);
            }
        }

        if self.phase == PH_FLY {
            for i in 0..self.w.guns.len() {
                let (gx, gy) = (self.w.guns[i].x, self.w.guns[i].y + 2.2);
                if !self.w.guns[i].alive {
                    continue;
                }
                let mut tgt = None;
                for (j, h) in self.h.iter().enumerate() {
                    let d = len(h.x - gx, h.y - gy);
                    // Ohne Scheinwerfer sieht die Flak den Hubschrauber erst spät
                    let sight = if self.lamps[j].on { 105.0 } else { 74.0 };
                    if h.alive && d < sight && h.agl > 1.0 && tgt.map_or(true, |(b, _)| d < b) {
                        tgt = Some((d, j));
                    }
                }
                let seen = tgt.filter(|(_, j)| !self.w.blocked(gx, gy + 0.5, self.h[*j].x, self.h[*j].y));
                self.w.guns[i].cool -= DT;
                if let Some((d, j)) = seen {
                    let v = 38.0;
                    let tt = d / v * 0.8;
                    let (tx, ty) = (self.h[j].x + self.h[j].vx * tt, self.h[j].y + self.h[j].vy * tt * 0.7);
                    let want = (ty - gy).atan2(tx - gx);
                    let g = &mut self.w.guns[i];
                    g.aim = approach(g.aim, want, 1.5 * DT);
                    if g.cool <= 0.0 && (g.aim - want).abs() < 0.12 {
                        g.burst += 1;
                        g.cool = if g.burst % 3 == 0 { (2.9 - 0.13 * self.stage as f32).max(1.6) } else { 0.2 };
                        let a = g.aim + self.rng.range(-0.1, 0.1);
                        let (c, s) = (a.cos(), a.sin());
                        self.shots.push(Shot { x: gx + c * 3.4, y: gy + s * 3.4, vx: c * v, vy: s * v, t: 0.0 });
                        self.emit(E_SHOT, gx, gy, 0.0);
                    }
                } else {
                    // beim Verlieren des Ziels neu orientieren
                    let g = &mut self.w.guns[i];
                    g.cool = g.cool.max(0.7);
                }
            }
        }
        let mut hits = vec![];
        for s in &mut self.shots {
            s.x += s.vx * DT;
            s.y += s.vy * DT;
            s.t += DT;
            for (j, h) in self.h.iter().enumerate() {
                if h.alive && len(h.x - s.x, (h.y - s.y) * 1.3) < 1.8 {
                    s.t = 99.0;
                    hits.push((j, s.x - h.x, s.y - h.y));
                }
            }
            if self.w.clearance(s.x, s.y) < 0.0 {
                s.t = 99.0;
            }
        }
        self.shots.retain(|s| s.t < 3.2);
        for (j, dx, dy) in hits {
            self.h[j].flak(dx, dy);
            self.h[j].om += self.rng.range(-0.7, 0.7);
            let (x, y) = (self.h[j].x, self.h[j].y);
            self.emit(E_HIT, x, y, self.h[j].health);
        }
    }

    fn tunnel(&mut self) {
        let mut front = f32::MIN;
        let mut back = f32::MAX;
        for h in self.h.iter().filter(|h| h.alive) {
            front = front.max(h.x);
            back = back.min(h.x);
        }
        if front > f32::MIN {
            self.w.tunnel_extend(front);
            if self.phase == PH_FLY && front > self.dist {
                self.points(front - self.dist);
                self.dist = front;
            }
        }
        // Die Feuerwalze startet, sobald jemand losfliegt
        if self.dist > 22.0 {
            let v = lerp(8.0, 19.0, smooth(0.0, 2600.0, self.dist));
            self.chaser += v * DT;
            self.chaser = self.chaser.max(front - 120.0);
        }
        if self.phase == PH_FLY && back < self.chaser {
            let i = self.h.iter().position(|h| h.alive && h.x < self.chaser).unwrap_or(0);
            self.crash(i, true);
        }
    }

    /// Nächstes sinnvolles Ziel für den Pfeil im HUD.
    fn objective(&mut self) {
        let h = &self.h[0];
        let base = &self.w.pads.first();
        let civ = h.cabin.iter().filter(|c| **c == T_CIVIL).count();
        let mut o = (0.0, 0.0, 0.0);
        if self.mission == M_COMMANDO && self.troops > 0 {
            o = (3.0, self.w.spots[0].x, self.w.spots[0].y);
        } else {
            let mut best = f32::MAX;
            if civ < CABIN && h.hang.map_or(true, |k| Some(k) == self.runner) {
                for p in &self.people {
                    if p.kind == T_CIVIL && matches!(p.st, S_WAIT | S_HURT | S_CHUTE) {
                        let d = (p.x - h.x).abs() + (p.y - h.y).abs() * 0.4;
                        if d < best {
                            best = d;
                            o = (1.0, p.x, p.y);
                        }
                    }
                }
            }
            if best == f32::MAX {
                if let Some(b) = base {
                    o = (2.0, (b.x0 + b.x1) / 2.0, b.y);
                }
            }
        }
        if self.mission == M_SEARCH && o.0 != 1.0 && civ < CABIN {
            if let Some(a) = self.search_area() {
                o = a;
            }
        }
        self.obj = o;
    }
}

impl Game {
    /// Stärkste Berührungen des Schritts melden, höchstens alle paar Zehntel, damit es nicht rattert
    fn marks(&mut self, i: usize) {
        let d = &mut self.h[i].dmg;
        let got = [d.scrape.take(), d.bump.take(), d.strike.take()];
        for (k, m) in got.into_iter().enumerate() {
            let cool = &mut self.h[i].dmg.cool[k];
            *cool -= DT;
            let Some(m) = m else { continue };
            if *cool <= 0.0 || (k == 2 && m.v >= 2.0) {
                *cool = [0.09, 0.2, 0.1][k];
                self.emit([E_SCRAPE, E_BUMP, E_BLADE][k], m.x, m.y, m.v);
            }
        }
    }
    /// Meldung zu Hubschrauber i: Lage plus Punkte * 100 (Strafe) oder * 100000 (Prämie)
    fn warn(&mut self, i: usize, code: f32, pts: f32) {
        let (x, y) = (self.h[i].x, self.h[i].y);
        let v = if pts < 0.0 { -pts * 100.0 } else { pts * 100_000.0 };
        if pts != 0.0 && self.phase == PH_FLY {
            self.points(pts);
        }
        self.emit(E_PART, x, y, code + v);
    }
    /// Feuer zählt herunter; gelandet löscht die Besatzung es in ein paar Sekunden. true = ausgebrannt.
    fn burn(&mut self, i: usize) -> bool {
        let h = &mut self.h[i];
        if h.dmg.fire <= 0.0 {
            return false;
        }
        if h.touching() && len(h.vx, h.vy) < 0.8 {
            h.dmg.douse += DT;
            if h.dmg.douse > 2.2 {
                h.dmg.fire = 0.0;
                h.dmg.douse = 0.0;
                // genug für den Heimflug, wenn man vorsichtig ist
                h.dmg.engine = h.dmg.engine.max(0.4);
                self.warn(i, W_FIRE_OUT, 0.0);
            }
            return false;
        }
        h.dmg.douse = 0.0;
        h.dmg.engine = (h.dmg.engine - DT * 0.25 / FIRE_T).max(0.0);
        h.dmg.fire -= DT;
        h.dmg.fire <= 0.0
    }
    /// Zustand der Bauteile melden, ausbessern, heimbringen, stranden
    fn care(&mut self, i: usize, pad: u8) {
        let tunnel = self.mission == M_TUNNEL;
        for p in 0..6 {
            let h = &mut self.h[i];
            let v = h.dmg.part(p, h.health);
            let now = if v < 0.3 { 2 } else if v < if p == CELL { 0.6 } else { 0.85 } { 1 } else { 0 };
            if now > h.dmg.level[p] {
                h.dmg.level[p] = now;
                if p == ENGINE && now == 2 {
                    // meldet schon das Feuer
                    continue;
                }
                let code = if p == ROTOR && h.dmg.gone { W_ROTOR_OFF } else { p as f32 * 2.0 + now as f32 - 1.0 };
                let pts = match p {
                    _ if tunnel => 0.0,
                    SKID_F | SKID_R => -5.0,
                    _ => -10.0,
                } * now as f32;
                self.warn(i, code, pts);
            } else if v > 0.95 {
                h.dmg.level[p] = 0;
            }
        }
        let h = &mut self.h[i];
        let hot = h.dmg.fire > 0.0;
        if hot != h.dmg.told {
            h.dmg.told = hot;
            if hot {
                self.warn(i, W_FIRE, if tunnel { 0.0 } else { -20.0 });
            }
        }
        let h = &self.h[i];
        let rest = h.touching() && len(h.vx, h.vy) < 0.7 && h.om.abs() < 0.3;
        let hurt = 1.0 - h.dmg.worst(h.health);
        // Nur was er schon in der Luft hatte, zählt als heimgebracht, nicht der Schaden vom Aufsetzen
        if h.air_t > 1.0 {
            self.h[i].dmg.carried = hurt;
        }
        let (h, was) = (&self.h[i], self.h[i].dmg.carried);
        if rest && h.landed() && pad & P_BASE != 0 && was > 0.3 && !h.dmg.homed && self.level_t > 12.0 {
            self.h[i].dmg.homed = true;
            self.warn(i, W_HOME, (20.0 + 6.0 * (was * 10.0).round()).min(80.0));
        }
        let h = &mut self.h[i];
        h.dmg.repairing &= rest;
        if rest && pad & P_FUEL != 0 && h.th.abs() < 1.0 {
            h.dmg.strand = 0.0;
            if hurt > 0.0 && h.repair(DT) {
                self.warn(i, W_REPAIRED, 0.0);
            }
        } else if rest && self.phase == PH_FLY && !h.flyable(&self.w, tunnel) {
            if h.dmg.strand == 0.0 {
                self.warn(i, W_STRAND, 0.0);
            }
            self.h[i].dmg.strand += DT;
            if self.h[i].dmg.strand > 3.5 {
                self.crash(i, false);
            }
        } else {
            h.dmg.strand = 0.0;
        }
    }
    /// Zwei Hubschrauber berühren sich: beide federn auseinander, beide tragen Schaden davon
    fn brush(&mut self) {
        if self.h.len() < 2 || !self.h[0].alive || !self.h[1].alive {
            return;
        }
        let (a, b) = self.h.split_at_mut(1);
        let (a, b) = (&mut a[0], &mut b[0]);
        let (dx, dy) = (b.x - a.x, b.y - a.y);
        let (px, py) = (a.blade_r().min(5.2) + b.blade_r().min(5.2) - 0.8 - dx.abs(), 3.0 - dy.abs());
        if px <= 0.0 || py <= 0.0 {
            return;
        }
        // Auf dem Weg des geringsten Überlapps trennen
        let (nx, ny) = if px < py * 2.5 { (if dx < 0.0 { -1.0 } else { 1.0 }, 0.0) } else { (0.0, if dy < 0.0 { -1.0 } else { 1.0 }) };
        let hit = -((b.vx - a.vx) * nx + (b.vy - a.vy) * ny);
        let shove = 0.5 * (hit.max(0.0) * 1.35 + if nx != 0.0 { px } else { py } * 1.5);
        for (h, s) in [(&mut *a, -1.0), (&mut *b, 1.0)] {
            h.vx += nx * s * shove;
            h.vy += ny * s * shove;
            h.om += nx * s * 0.05 * shove;
        }
        let (mx, my) = ((a.x + b.x) / 2.0, (a.y + b.y) / 2.0 + ROTOR_Y);
        let v = hit.max(0.0);
        for h in [&mut *a, &mut *b] {
            if v > 11.0 {
                h.break_rotor(0.0, 0.0);
            } else if !h.dmg.gone && h.n > 0.15 {
                h.dmg.blade = (h.dmg.blade - 0.3 * DT - 0.012 * v.powf(1.5)).max(0.0);
                if h.dmg.blade < 0.1 {
                    h.break_rotor(0.0, 0.0);
                }
            }
            h.dmg.hull_t = 0.0;
            h.health -= (v / 14.0).powi(2);
            h.dmg.shock = h.dmg.shock.max(v);
        }
        if a.dmg.cool[2] <= 0.0 {
            a.dmg.cool[2] = 0.1;
            self.emit(E_BLADE, mx, my, clamp(0.25 + v / 9.0, 0.0, 1.0));
        }
    }
}

pub(crate) fn blank(kind: u8, st: u8, x: f32, y: f32, r0: f32, r1: f32) -> Person {
    Person { kind, st, x, y, vx: 0.0, vy: 0.0, r0, r1, t: x, heli: 0, face: 1.0, cool: 0.0 }
}
