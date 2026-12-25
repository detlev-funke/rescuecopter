//! Rescuecopter-Simulation. Läuft als WASM-Modul mit festem 60-Hz-Takt.
//! JavaScript liest den Zustand aus einem flachen f32-Puffer (Aufbau: src/sim.ts).
pub mod damage;
pub mod drama;
pub mod pro;
pub mod game;
pub mod heli;
pub mod math;
pub mod search;
pub mod world;

use game::*;
use heli::*;
use search::MAX_CLUES;
use std::ptr::addr_of_mut;

pub const O_HELI: usize = 64;
pub const HELI_STRIDE: usize = 32;
pub const O_ROPE: usize = 128;
pub const O_PEOPLE: usize = O_ROPE + 2 * NODES * 2;
pub const PEOPLE_STRIDE: usize = 8;
pub const MAX_PEOPLE: usize = 32;
pub const O_GUNS: usize = O_PEOPLE + MAX_PEOPLE * PEOPLE_STRIDE;
pub const MAX_GUNS: usize = 8;
pub const O_SHOTS: usize = O_GUNS + MAX_GUNS * 4;
pub const MAX_SHOTS: usize = 96;
pub const O_JETS: usize = O_SHOTS + MAX_SHOTS * 4;
pub const MAX_JETS: usize = 4;
pub const O_EV: usize = O_JETS + MAX_JETS * 5;
pub const OUT_LEN: usize = O_EV + 32 * 4;
pub const SOLID_STRIDE: usize = 10;
pub const MAX_SOLIDS: usize = 128;

static mut GAME: Option<Game> = None;
static mut OUT: [f32; OUT_LEN] = [0.0; OUT_LEN];
static mut SOLIDS: [f32; MAX_SOLIDS * SOLID_STRIDE] = [0.0; MAX_SOLIDS * SOLID_STRIDE];
static mut PADS: [f32; 32] = [0.0; 32];
/// Spuren der Nachtsuche: Art (0 = leer), x, y, entdeckt, Zeit seitdem, Person oder -1, Richtung, Anteil der Blickzeit
pub const CLUE_STRIDE: usize = 8;
static mut CLUES: [f32; MAX_CLUES * CLUE_STRIDE] = [0.0; MAX_CLUES * CLUE_STRIDE];

// WASM ist hier einfädig; es gibt immer nur einen Zugriff gleichzeitig.
fn game() -> &'static mut Game {
    unsafe { (*addr_of_mut!(GAME)).as_mut().expect("init fehlt") }
}

#[no_mangle]
pub extern "C" fn init(mission: u32, stage: u32, mode: u32, seed: u32) {
    unsafe { *addr_of_mut!(GAME) = Some(Game::new(mission, stage, mode, seed)) };
    write();
}
#[no_mangle]
pub extern "C" fn out_ptr() -> *const f32 {
    addr_of_mut!(OUT) as *const f32
}
#[no_mangle]
pub extern "C" fn solids_ptr() -> *const f32 {
    addr_of_mut!(SOLIDS) as *const f32
}
#[no_mangle]
pub extern "C" fn pads_ptr() -> *const f32 {
    addr_of_mut!(PADS) as *const f32
}
#[no_mangle]
pub extern "C" fn clues_ptr() -> *const f32 {
    addr_of_mut!(CLUES) as *const f32
}
/// Wie weit reicht ein Lichtstrahl von (x, y) in Richtung a? Für Schatten und Länge des Scheinwerferkegels.
#[no_mangle]
pub extern "C" fn ray(x: f32, y: f32, a: f32, max: f32) -> f32 {
    game().w.ray(x, y, a, max)
}
#[no_mangle]
pub extern "C" fn ground(x: f32) -> f32 {
    game().w.ground(x)
}
#[no_mangle]
pub extern "C" fn ceiling(x: f32) -> f32 {
    game().w.ceiling(x)
}
/// Eingaben kommen quantisiert (Bytes), damit beide Koop-Geräte exakt gleich rechnen.
#[no_mangle]
pub extern "C" fn step(c0: i32, s0: i32, a0: i32, b0: u32, c1: i32, s1: i32, a1: i32, b1: u32) {
    let f = |c: i32, s: i32, a: i32, b: u32| Input {
        col: c as f32 / 255.0,
        cyc: s as f32 / 100.0,
        aux: a as f32 / 100.0,
        btn: b,
    };
    game().step([f(c0, s0, a0, b0), f(c1, s1, a1, b1)]);
    write();
}
/// Prüfsumme des Zustands, um Abweichungen zwischen Koop-Geräten zu bemerken.
#[no_mangle]
pub extern "C" fn checksum() -> u32 {
    digest(game())
}
pub fn digest(g: &Game) -> u32 {
    let mut h: u32 = 2166136261;
    let mut mix = |v: f32| h = (h ^ v.to_bits()).wrapping_mul(16777619);
    for c in &g.h {
        mix(c.x);
        mix(c.y);
        mix(c.th);
        mix(c.fuel);
        for v in [c.health, c.dmg.blade, c.dmg.tail, c.dmg.engine, c.dmg.skid[0], c.dmg.skid[1], c.dmg.fire, c.yaw] {
            mix(v);
        }
    }
    for p in &g.people {
        mix(p.x);
        mix(p.y);
    }
    mix(g.score);
    mix(g.dr.left);
    mix(g.dr.clock);
    for l in &g.lamps {
        mix(l.a);
        mix(l.on as u32 as f32);
    }
    mix(g.s.clock);
    mix(g.s.heat);
    h
}

fn write() {
    let g = game();
    let o = unsafe { &mut *addr_of_mut!(OUT) };
    let head = [
        g.phase as f32,
        g.level_t,
        g.score,
        g.lives as f32,
        g.stage as f32,
        g.mission as f32,
        g.mode as f32,
        g.level_version as f32,
        g.w.solids_version as f32,
        g.people.len().min(MAX_PEOPLE) as f32,
        g.total as f32 - g.saved as f32,
        g.saved as f32,
        g.total as f32,
        g.w.wind_at(g.h[0].y, g.level_t),
        g.chaser,
        g.w.guns.len().min(MAX_GUNS) as f32,
        g.shots.len().min(MAX_SHOTS) as f32,
        g.jets.len().min(MAX_JETS) as f32,
        g.ev.len().min(32) as f32,
        g.jets_left as f32,
        g.ptime,
        g.w.solids.len().min(MAX_SOLIDS) as f32,
        g.w.pads.len().min(8) as f32,
        g.w.x0,
        g.w.x1.min(1.0e9),
        g.w.water,
        g.h.len() as f32,
        g.runner.map_or(-1.0, |r| r as f32),
        g.dist,
        g.obj.0,
        g.obj.1,
        g.obj.2,
        g.troops as f32,
        g.storm.max(0.0),
        g.w.top.min(1.0e9),
        (g.seed % 65536) as f32,
        g.s.found as f32,
        g.s.clock.max(0.0),
        g.s.heat,
        g.s.front,
    ];
    o[..head.len()].copy_from_slice(&head);
    // Dramaturgie: wer hat eine Frist, wie viel Zeit bleibt, was ist passiert, Zielzeit und Ziele
    let d = &g.dr;
    let who = match d.win {
        drama::W_NONE => -1.0,
        drama::W_HOME => -2.0,
        _ => d.who as f32,
    };
    o[44..50].copy_from_slice(&[who, d.left, d.max, d.event() as f32, d.par, d.goals() as f32]);
    for (i, h) in g.h.iter().enumerate() {
        let v = [
            h.x,
            h.y,
            h.vx,
            h.vy,
            h.th,
            h.yaw,
            h.n,
            h.n1,
            h.col,
            h.fuel,
            h.health,
            h.rope_l,
            h.cabin.len() as f32,
            h.hang.map_or(-1.0, |k| k as f32),
            h.landed() as u32 as f32,
            h.alive as u32 as f32,
            h.hover,
            g.w.density(h.y),
            h.agl,
            h.thrust / 22_600.0,
            h.power,
            h.engine as u32 as f32,
            h.vrs,
            h.rope_out as u32 as f32,
            h.dir,
            h.contacts as f32,
            h.dmg.pack(h.health),
            h.dmg.flags(),
            h.dmg.fire,
        ];
        let b = O_HELI + i * HELI_STRIDE;
        o[b..b + v.len()].copy_from_slice(&v);
        o[b + 29] = (g.lamps[i].on && h.alive) as u32 as f32;
        o[b + 30] = g.lamps[i].a;
        for (j, p) in h.p.iter().enumerate() {
            let b = O_ROPE + (i * NODES + j) * 2;
            o[b] = p.0;
            o[b + 1] = p.1;
        }
    }
    for (i, p) in g.people.iter().take(MAX_PEOPLE).enumerate() {
        let b = O_PEOPLE + i * PEOPLE_STRIDE;
        o[b..b + 8].copy_from_slice(&[p.x, p.y, p.vx, p.vy, p.st as f32, p.kind as f32, p.face, p.t]);
    }
    for (i, p) in g.w.guns.iter().take(MAX_GUNS).enumerate() {
        let b = O_GUNS + i * 4;
        o[b..b + 4].copy_from_slice(&[p.x, p.y, p.aim, p.alive as u32 as f32]);
    }
    for (i, p) in g.shots.iter().take(MAX_SHOTS).enumerate() {
        let b = O_SHOTS + i * 4;
        o[b..b + 4].copy_from_slice(&[p.x, p.y, p.vx, p.vy]);
    }
    for (i, p) in g.jets.iter().take(MAX_JETS).enumerate() {
        let b = O_JETS + i * 5;
        let (bx, by) = match p.bomb {
            Some(k) if p.gun != usize::MAX => (k.0, k.1),
            _ => (0.0, -999.0),
        };
        o[b..b + 5].copy_from_slice(&[p.x, p.y, bx, by, 0.0]);
    }
    for (i, e) in g.ev.iter().take(32).enumerate() {
        o[O_EV + i * 4..O_EV + i * 4 + 4].copy_from_slice(e);
    }
    let s = unsafe { &mut *addr_of_mut!(SOLIDS) };
    for (i, k) in g.w.solids.iter().take(MAX_SOLIDS).enumerate() {
        let b = i * SOLID_STRIDE;
        let moving = (k.mv[2] != 0.0) as u32 as f32;
        s[b..b + SOLID_STRIDE]
            .copy_from_slice(&[k.kind as f32, k.x0, k.y0, k.x1, k.y1, k.seed, moving, k.off.0, k.off.1, 0.0]);
    }
    let c = unsafe { &mut *addr_of_mut!(CLUES) };
    for i in 0..MAX_CLUES {
        let v = g.s.clues.get(i).map_or([0.0; CLUE_STRIDE], |k| {
            [k.kind as f32, k.x, k.y, k.st as f32, k.t, k.who as f32, k.dir, k.seen]
        });
        c[i * CLUE_STRIDE..(i + 1) * CLUE_STRIDE].copy_from_slice(&v);
    }
    let q = unsafe { &mut *addr_of_mut!(PADS) };
    for (i, p) in g.w.pads.iter().take(8).enumerate() {
        q[i * 4..i * 4 + 4].copy_from_slice(&[p.x0, p.x1, p.y, p.kind as f32]);
    }
}
