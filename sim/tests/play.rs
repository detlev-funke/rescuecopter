//! Ein einfacher Autopilot spielt die Missionen durch. Er belegt, dass jede Stufe
//! schaffbar ist und dass die Flugphysik beherrschbar bleibt.
use sim::drama::*;
use sim::game::*;
use sim::heli::*;
use sim::world::*;

const NO: Input = Input { col: 0.0, cyc: 0.0, aux: 0.0, btn: 0 };

fn steer(g: &Game, i: usize, tx: f32, ty: f32, vmax: f32) -> Input {
    let h = &g.h[i];
    let dvx = ((tx - h.x) * 0.45).clamp(-vmax, vmax);
    let dvy = ((ty - h.y) * 0.7).clamp(-4.5, 7.0);
    let near = if h.agl < 5.0 && ty < h.y { dvy.max(-0.4 - h.agl * 0.45) } else { dvy };
    Input {
        col: (h.hover + (near - h.vy) * 0.09).clamp(0.05, 1.0),
        cyc: ((dvx - h.vx) * 0.22).clamp(-1.0, 1.0),
        aux: 0.0,
        btn: 0,
    }
}

#[derive(Default)]
struct Bot {
    low_fuel: bool,
    press: bool,
    hold: f32,
    legs: u32,
    low: f32,
    area: f32,
}
impl Bot {
    fn drive(&mut self, g: &Game) -> Input {
        let h = &g.h[0];
        let mut fuel_pad = None;
        if h.fuel < 0.35 {
            self.low_fuel = true;
        }
        if h.fuel > 0.97 {
            self.low_fuel = false;
        }
        if self.low_fuel {
            fuel_pad = g
                .w
                .pads
                .iter()
                .filter(|p| p.kind & P_FUEL != 0)
                .min_by(|a, b| (a.x0 - h.x).abs().total_cmp(&(b.x0 - h.x).abs()));
        }
        let (kind, ox, oy) = g.obj;
        let hanging = h.hang.is_some();
        if !hanging {
            self.hold = h.x;
        }
        if kind == 4.0 && !hanging && fuel_pad.is_none() && h.rope_l < 0.5 {
            return self.sweep(g, ox, oy);
        }
        let (tx, ty, rope) = if hanging && h.rope_l > 2.0 {
            (self.hold, h.y + 3.0, false)
        } else if let Some(p) = fuel_pad {
            ((p.x0 + p.x1) / 2.0, p.y - 1.0, false)
        } else if kind == 1.0 {
            // Platz für den Rotor suchen und den Seilversatz durch Wind ausgleichen
            let hy = oy + 13.0 + 1.2 + 1.4;
            let room = |x: f32| {
                let mut d: f32 = 9.0;
                for dy in [0.0, 6.0, 14.0] {
                    d = d.min(g.w.clearance(x - ROTOR_R, hy + dy)).min(g.w.clearance(x + ROTOR_R, hy + dy));
                }
                d
            };
            let mut best = (f32::MIN, ox);
            for k in -8..=8 {
                let x = ox + k as f32;
                let v = room(x).min(4.0) - (k as f32).abs() * 0.35;
                if v > best.0 {
                    best = (v, x);
                }
            }
            let drift = if h.rope_l > 12.0 { (h.hook().0 - h.x).clamp(-5.0, 5.0) } else { 0.0 };
            (best.1 - drift * 0.8, hy, true)
        } else if kind == 3.0 {
            (ox, oy + 13.0 + 3.0, true)
        } else {
            (ox, oy - 1.0, false)
        };
        let far = (tx - h.x).abs() > 5.0;
        let (a, b) = (h.x.min(tx) - 9.0, h.x.max(tx) + 9.0);
        let safe = g.w.roof(a, b) + 16.0;
        let mut inp = if far {
            // erst steigen, dann reisen
            let v = if h.y < safe - 5.0 { 0.0 } else { 17.0 };
            let l = g.w.clearance(h.x - ROTOR_R, h.y + 2.0).min(6.0);
            let r = g.w.clearance(h.x + ROTOR_R, h.y + 2.0).min(6.0);
            let x = if v == 0.0 { h.x + (r - l) } else { tx };
            steer(g, 0, x, safe, 17.0)
        } else {
            steer(g, 0, tx, ty, 6.0)
        };
        // Schon mit einer Kufe am Boden Schub weg, sonst balanciert er bei Wind darauf, bis der Tank leer ist
        if h.contacts > 0 && !far && h.fuel < 0.97 && self.low_fuel {
            inp.col = 0.0;
        }
        if h.landed() && !far && kind == 2.0 {
            inp.col = 0.0;
        }
        let want = rope && !far;
        self.press = !self.press && h.rope_out != want;
        if self.press {
            inp.btn = BTN_ROPE;
        }
        inp
    }
}

impl Bot {
    /// Suchen wie ein Mensch, der nur Pfeil und Lichtkegel kennt: das Gebiet zweimal überfliegen, dann an der tiefsten
    /// Stelle hinuntergehen und den Scheinwerfer im Schweben kreisen lassen.
    fn sweep(&mut self, g: &Game, c: f32, half: f32) -> Input {
        let h = &g.h[0];
        if (c - self.area).abs() > 60.0 {
            self.legs = 0;
            self.low = 0.0;
        }
        self.area = c;
        let (a, b) = ((c - half).max(g.w.x0 + 40.0), (c + half).min(g.w.x1 - 40.0));
        let mut tx = if self.legs % 2 == 0 { b } else { a };
        if self.legs >= 2 {
            let n = ((b - a) / 2.0) as i32;
            let deep = |x: f32| g.w.surface(x, 1e3).max(g.w.surface(x - 7.0, 1e3)).max(g.w.surface(x + 7.0, 1e3));
            tx = (0..=n).map(|i| a + i as f32 * 2.0).min_by(|p, q| deep(*p).total_cmp(&deep(*q))).unwrap_or(c);
        }
        let far = (tx - h.x).abs() > 4.0;
        if !far && self.legs < 2 {
            self.legs += 1;
        }
        if far || self.legs < 2 {
            let safe = g.w.roof(h.x.min(tx) - 9.0, h.x.max(tx) + 9.0) + 15.0;
            let l = g.w.clearance(h.x - ROTOR_R, h.y + 2.0).min(6.0);
            let r = g.w.clearance(h.x + ROTOR_R, h.y + 2.0).min(6.0);
            return if h.y < safe - 5.0 { steer(g, 0, h.x + (r - l), safe, 6.0) } else { steer(g, 0, tx, safe, 8.0) };
        }
        let ty = g.w.surface(tx, 1e3) + 16.0;
        if h.y < ty + 3.0 {
            self.low += DT;
        }
        if self.low > 14.0 {
            self.low = 0.0;
            self.legs = 0;
        }
        steer(g, 0, tx, ty, 6.0)
    }
}

fn play(mission: u32, stage: u32, seed: u32) -> (bool, f32, f32) {
    run(mission, stage, seed, false)
}

fn run(mission: u32, stage: u32, seed: u32, flak: bool) -> (bool, f32, f32) {
    solo(mission, stage, seed, flak, None)
}

fn solo(mission: u32, stage: u32, seed: u32, flak: bool, mut hands: Option<Hands>) -> (bool, f32, f32) {
    let mut g = Game::new(mission, stage, MODE_SOLO, seed);
    let mut b = Bot::default();
    let mut minf: f32 = 1.0;
    for i in 0..60 * 1500 {
        let mut inp = b.drive(&g);
        // Der Bot weicht nicht aus, deshalb wird nur im eigenen Test geschossen
        if !flak {
            g.w.guns.clear();
        } else {
            // wie ein Mensch: Tempo ständig ändern und Jets erst nahe am Geschütz rufen
            let h = &g.h[0];
            let near = g.w.guns.iter().any(|q| q.alive && (q.x - h.x).abs() < 210.0);
            if near && g.jets.is_empty() && i % 30 == 0 {
                inp.btn |= BTN_JETS;
            }
            if near && h.agl > 9.0 && (g.obj.1 - h.x).abs() > 60.0 {
                inp.cyc = if (i / 75) % 3 == 0 { -0.6 } else { 1.0 } * (g.obj.1 - h.x).signum();
            }
        }
        if g.h[0].n < 0.9 && g.level_t < 15.0 {
            inp.col = 0.1;
        }
        if let Some(h) = &mut hands {
            inp = h.fly(inp, &g.h[0]);
        }
        g.step([inp, NO]);
        minf = minf.min(g.h[0].fuel);
        if g.phase == PH_CRASH {
            let h = &g.h[0];
            println!(
                "CRASH m{mission} s{stage} seed{seed} t={:.0} x={:.1} y={:.1} v=({:.1},{:.1}) agl={:.1} n={:.2} obj={:?} fuel={:.2}",
                i as f32 / 60.0, h.x, h.y, h.vx, h.vy, h.agl, h.n, g.obj, h.fuel
            );
            for (bx, by) in [(0.7, -0.1), (-4.2, 0.5), (ROTOR_R, ROTOR_Y), (-ROTOR_R, ROTOR_Y)] {
                let (px, py) = h.to_world(bx, by);
                let d = g.w.clearance(px, py);
                if d < 0.6 {
                    let s: Vec<_> = g.w.solids.iter().filter(|s| s.dist(px, py) < 0.6).map(|s| (s.kind, s.b())).collect();
                    println!("   Treffer bei ({bx},{by}): Boden {:.1} {s:?} Seil {:.1} haengt {:?} wind {:.1}", py - g.w.ground(px), h.rope_l, h.hang, g.w.wind_at(h.y, g.level_t));
                }
            }
            return (false, i as f32 / 60.0, minf);
        }
        if g.phase == PH_CLEAR {
            return (true, i as f32 / 60.0, minf);
        }
    }
    let h = &g.h[0];
    println!(
        "TIMEOUT m{mission} s{stage} seed{seed} x={:.1} y={:.1} n={:.2} obj={:?} fuel={:.2} rope={:.1} saved={}/{} cabin={}",
        h.x, h.y, h.n, g.obj, h.fuel, h.rope_l, g.saved, g.total, h.cabin.len()
    );
    (false, 900.0, minf)
}

#[test]
fn every_stage_can_be_finished() {
    let jobs: Vec<_> = [M_SCHOOL, M_CITY, M_EVEREST, M_COMMANDO]
        .into_iter()
        .map(|m| {
            std::thread::spawn(move || {
                let mut bad = 0;
                for s in 1..=8 {
                    for seed in [1, 2] {
                        let (ok, t, f) = play(m, s, seed);
                        println!("m{m} s{s} seed{seed}: ok={ok} t={t:.0}s minfuel={f:.2}");
                        bad += !ok as u32;
                    }
                }
                bad
            })
        })
        .collect();
    let bad: u32 = jobs.into_iter().map(|j| j.join().unwrap()).sum();
    assert_eq!(bad, 0, "{bad} Stufen nicht geschafft");
}

/// Fliegt dieselben Wünsche mit der Profi-Steuerung: hält die Neigung selbst und dreht die Nase mit den Pedalen.
/// `lag` Schritte Verzögerung stehen für Reaktionszeit und Finger.
struct Hands {
    lag: usize,
    past: std::collections::VecDeque<Input>,
}
impl Hands {
    fn new(lag: usize) -> Hands {
        Hands { lag, past: Default::default() }
    }
    fn fly(&mut self, want: Input, h: &Heli) -> Input {
        let gain = 2.6 - 0.07 * self.lag as f32;
        // Vorausschauen gleicht einen Teil der Verzögerung aus, wie es ein geübter Mensch tut
        let ahead = h.th + h.om * (0.12 + self.lag as f32 / 60.0);
        let rate = (want.cyc * 0.46 - ahead) * gain + 0.0055 * h.vx + 0.14 * h.th;
        let nose = if h.vx.abs() > 4.0 { h.vx.signum() } else { h.dir };
        let q = |v: f32| (v.clamp(-1.0, 1.0) * 100.0).round() / 100.0;
        self.past.push_back(Input {
            cyc: q(rate / 0.7),
            aux: q((nose - h.yaw) * 1.2),
            ..want
        });
        let old = if self.past.len() > self.lag { self.past.pop_front().unwrap() } else { NO };
        // Knöpfe schaltet der Autopilot im Wechsel, verspätet kämen sie doppelt an
        Input { btn: want.btn | BTN_PRO, ..old }
    }
}

#[test]
fn hover_and_droop() {
    let mut g = Game::new(M_SCHOOL, 1, MODE_SOLO, 1);
    let mut t_ready = 0.0;
    for i in 0..60 * 20 {
        g.step([Input { col: 0.1, ..NO }, NO]);
        if t_ready == 0.0 && g.h[0].n > 0.95 {
            t_ready = i as f32 / 60.0;
        }
    }
    println!("Rotor bereit nach {t_ready:.1}s, Schwebe-Pitch {:.2}", g.h[0].hover);
    assert!(t_ready > 2.5 && t_ready < 8.0);
    assert!(g.h[0].hover > 0.35 && g.h[0].hover < 0.6);
    // Vollgas: steigt schnell, aber die Drehzahl sackt ab
    let mut nmin: f32 = 1.0;
    for i in 0..240 {
        g.step([Input { col: 1.0, ..NO }, NO]);
        nmin = nmin.min(g.h[0].n);
        if i % 60 == 59 {
            println!("Vollgas {}s: vy={:.1} n={:.2} y={:.0}", (i + 1) / 60, g.h[0].vy, g.h[0].n, g.h[0].y);
        }
    }
    assert!(nmin < 0.97 && nmin > 0.6, "{nmin}");
}

#[test]
fn hard_landing_breaks_the_helicopter() {
    let mut g = Game::new(M_SCHOOL, 1, MODE_SOLO, 1);
    for i in 0..60 * 30 {
        let up = i < 60 * 12;
        let c = if i < 360 { 0.1 } else if up { 0.62 } else { 0.0 };
        g.step([Input { col: c, ..NO }, NO]);
        if g.phase == PH_CRASH {
            return;
        }
    }
    panic!("hätte zerschellen müssen");
}

#[test]
fn tunnel_is_flyable() {
    for seed in 1..=6 {
        let mut g = Game::new(M_TUNNEL, 1, MODE_SOLO, seed);
        for _ in 0..60 * 240 {
            let h = &g.h[0];
            // Lücke an der nächsten Engstelle suchen
            let (mut lo, mut hi) = (f32::MIN, f32::MAX);
            let mut k = h.x - 7.0;
            let ahead = 9.0 + h.vx.abs() * 1.2;
            while k < h.x + ahead {
                lo = lo.max(g.w.ground(k));
                hi = hi.min(g.w.ceiling(k));
                k += 1.0;
            }
            for s in &g.w.solids {
                let (x0, y0, x1, y1) = s.b();
                if x1 > h.x - 7.0 && x0 < h.x + ahead {
                    if y0 < g.w.ground((x0 + x1) / 2.0) { lo = lo.max(y1) } else { hi = hi.min(y0) }
                }
            }
            let ty = (lo + hi) / 2.0 - 0.3;
            let want = (15.0 - (ty - h.y).abs() * 3.6).clamp(0.0, 15.0);
            let mut inp = steer(&g, 0, h.x + 60.0, ty, want);
            if h.n < 0.9 && g.level_t < 15.0 {
                inp = Input { col: 0.1, ..NO };
            }
            g.step([inp, NO]);
            if g.phase != PH_FLY {
                let h = &g.h[0];
                println!("  Ende x={:.1} y={:.1} v=({:.1},{:.1}) Ziel {ty:.1} lo={lo:.1} hi={hi:.1} Boden {:.1} Decke {:.1}", h.x, h.y, h.vx, h.vy, g.w.ground(h.x), g.w.ceiling(h.x));
                break;
            }
        }
        println!("Tunnel seed {seed}: {:.0} m, Feuer bei {:.0}, t={:.0}", g.dist, g.chaser, g.level_t);
        assert!(g.dist > 300.0);
    }
}

#[test]
fn two_devices_stay_in_sync() {
    let mk = || Game::new(M_CITY, 2, MODE_DUO, 7);
    let (mut a, mut b) = (mk(), mk());
    for i in 0..3000u32 {
        let c = if i < 400 { 0.1 } else { 0.5 + 0.1 * ((i as f32) * 0.02).sin() };
        let inp = [Input { col: c, cyc: 0.1, ..NO }, Input { col: c, cyc: -0.1, btn: (i / 50) & 1, ..NO }];
        a.step(inp);
        b.step(inp);
        assert_eq!(a.h[1].x.to_bits(), b.h[1].x.to_bits());
        assert_eq!(a.score.to_bits(), b.score.to_bits());
    }
}

#[test]
fn runner_can_leave_and_return() {
    let mut g = Game::new(M_SCHOOL, 1, MODE_RUNNER, 1);
    for i in 0..400 {
        // auf dem Landeplatz aussteigen und rausrennen
        let btn = if i == 100 { BTN_JUMP } else { 0 };
        let cyc = if i > 110 && i < 300 { 1.0 } else { 0.0 };
        g.step([NO, Input { cyc, btn, ..NO }]);
    }
    let r = &g.people[g.runner.unwrap()];
    assert_eq!(r.st, S_WAIT);
    assert!(r.x > g.h[0].x + 12.0, "x={}", r.x);
    for _ in 0..500 {
        g.step([NO, Input { cyc: -1.0, ..NO }]);
        if g.people[g.runner.unwrap()].st == S_ABOARD {
            return;
        }
    }
    panic!("nicht wieder eingestiegen");
}

/// Mit etwas Ausweichen, aber ohne Deckung: Stufe 1 klappt meist, Stufe 6 selten ohne Risiko.
#[test]
fn flak_is_dangerous_but_fair() {
    let ok = |s: u32| (1..=10).filter(|seed| run(M_COMMANDO, s, *seed, true).0).count();
    let (a, b, c) = (ok(1), ok(3), ok(6));
    println!("Kommando mit Flak geschafft: Stufe 1 {a}/10, Stufe 3 {b}/10, Stufe 6 {c}/10");
    assert!(a >= 6, "Stufe 1 zu schwer: {a}/10");
    assert!(b >= 3, "Stufe 3 zu schwer: {b}/10");
    assert!(c < 10, "Stufe 6 zu leicht");
}

/// Aus einem Fehlerbericht: Beim Einhängen schoss der Haken mit über 60 m/s hoch und schwang über dem Rotor.
#[test]
fn rope_hangs_like_a_rope() {
    let mut grabs = 0;
    for mission in [M_SCHOOL, M_CITY, M_EVEREST, M_COMMANDO] {
        let mut g = Game::new(mission, 1, MODE_SOLO, 5);
        let mut bot = Bot::default();
        let mut hung = 0;
        for t in 0..60 * 240 {
            g.w.guns.clear();
            let inp = bot.drive(&g);
            g.step([inp, NO]);
            let h = &g.h[0];
            if !h.alive || h.rope_l < 1.0 {
                hung = 0;
                continue;
            }
            let (a, k) = (h.attach(), h.hook());
            let v = ((h.hook_v.0 - h.vx).powi(2) + (h.hook_v.1 - h.vy).powi(2)).sqrt();
            assert!(v < 16.0, "Mission {mission}, Schritt {t}: Haken {v} m/s gegen den Hubschrauber");
            if h.hang.is_some() {
                grabs += (hung == 0) as u32;
                hung += 1;
                assert!(k.1 < a.1 + 0.3, "Mission {mission}, Schritt {t}: Last {} m über dem Hubschrauber", k.1 - a.1);
            } else if h.rope_out && !h.rest && h.rope_l < 12.0 && h.agl > 16.0 {
                let d = ((k.0 - a.0).powi(2) + (k.1 - a.1).powi(2)).sqrt();
                assert!(h.rope_l < d * 1.2 + 2.5, "Mission {mission}, Schritt {t}: {} m Seil auf {d} m Strecke", h.rope_l);
            }
        }
    }
    assert!(grabs > 8, "nur {grabs} Mal eingehängt");
}

// ---------- Dramaturgie (drama.rs) ----------
/// Der Bot fliegt eine Stufe; mit `first` holt er zuerst, wer eine Frist hat. Liefert Spiel, gesehene Ereignisse und Erfolg.
fn story(mission: u32, stage: u32, seed: u32, first: bool) -> (Game, Vec<[f32; 4]>, bool) {
    let mut g = Game::new(mission, stage, MODE_SOLO, seed);
    let mut b = Bot::default();
    let mut ev = vec![];
    for _ in 0..60 * 1500 {
        g.w.guns.clear();
        if first && matches!(g.dr.win, W_MEDIC | W_ROCK) && g.h[0].hang.is_none() && g.h[0].cabin.len() < CABIN {
            let p = &g.people[g.dr.who];
            if matches!(p.st, S_WAIT) {
                g.obj = (1.0, p.x, p.y);
            }
        }
        let mut inp = b.drive(&g);
        if g.h[0].n < 0.9 && g.level_t < 15.0 {
            inp.col = 0.1;
        }
        g.step([inp, NO]);
        ev.extend(g.ev.iter().copied());
        if g.phase == PH_CLEAR {
            return (g, ev, true);
        }
        if g.phase == PH_CRASH {
            return (g, ev, false);
        }
    }
    (g, ev, false)
}
fn has(ev: &[[f32; 4]], k: f32, v: u8) -> bool {
    ev.iter().any(|e| e[0] == k && e[3] == v as f32)
}

/// Jede Störung kommt vor, jede Frist ist zu schaffen, und keine Störung macht eine Stufe unlösbar.
#[test]
fn drama_is_fair() {
    let jobs: Vec<_> = [M_SCHOOL, M_CITY, M_EVEREST, M_COMMANDO]
        .into_iter()
        .flat_map(|m| (2..=5).map(move |s| (m, s)))
        .map(|(m, s)| {
            std::thread::spawn(move || {
                let mut r = vec![];
                for v in 0..5u32 {
                    let (g, ev, ok) = story(m, s, 1 + (v << 16), true);
                    let fail = ev.iter().filter(|e| e[0] == E_LATE && e[3] < 0.0).count();
                    println!("m{m} s{s} v{v} Störung {} ok={ok} Uhr {:.0}/{:.0} Ziele {} zu spät {fail} rechtzeitig {}", g.dr.event(), g.dr.clock, g.dr.par, g.dr.goals(), ev.iter().filter(|e| e[0] == E_INTIME).count());
                    r.push((ok, g.dr.event(), fail == 0));
                }
                r
            })
        })
        .collect();
    let all: Vec<_> = jobs.into_iter().flat_map(|j| j.join().unwrap()).collect();
    assert!(all.iter().all(|r| r.0), "eine Störung macht die Stufe unlösbar");
    for v in [V_CALL, V_GUST, V_ROCK, V_PAD] {
        assert!(all.iter().any(|r| r.1 == v), "Störung {v} kam nie vor");
    }
    let late = all.iter().filter(|r| !r.2).count();
    assert!(late * 10 <= all.len(), "Fristen zu knapp: {late} von {}", all.len());
}

/// Stufe 1 am See lehrt nur das Fliegen, auf Stufe 1 anderswo kostet eine verpasste Frist nichts.
#[test]
fn first_stages_stay_friendly() {
    let (g, ev, ok) = story(M_SCHOOL, 1, 1, false);
    assert!(ok && g.dr.event() == V_NONE && !has(&ev, E_WINDOW, W_MEDIC) && !has(&ev, E_WINDOW, W_ROCK));
    for m in [M_CITY, M_EVEREST, M_COMMANDO] {
        let (g, ev, ok) = story(m, 1, 1, false);
        assert!(ok && g.dr.event() == V_NONE, "m{m}");
        assert!(ev.iter().all(|e| e[0] != E_LATE || e[3] == 0.0), "m{m} zieht Punkte ab");
    }
    for m in [M_TUNNEL, 5] {
        assert_eq!(Game::new(m, 2, MODE_SOLO, 1).dr.par, 0.0);
    }
}

/// Wer eine Frist verstreichen lässt, verliert Punkte, aber weder den Menschen noch den Hubschrauber.
#[test]
fn a_missed_window_costs_points_only() {
    let mut seen = (false, false);
    for seed in 1..=12 {
        let mut g = Game::new(M_SCHOOL, 3, MODE_SOLO, seed);
        let (lives, total) = (g.lives, g.total);
        let mut top = 0.0;
        for i in 0..60 * 260 {
            // aufsteigen und über dem Platz stehen bleiben
            let ty = g.w.start.1 + 30.0;
            let mut inp = steer(&g, 0, g.w.start.0, ty, 6.0);
            if g.h[0].n < 0.9 && g.level_t < 15.0 {
                inp.col = 0.1;
            }
            g.h[0].fuel = 1.0;
            g.score = g.score.max(100.0);
            let before = g.score;
            g.step([inp, NO]);
            for e in g.ev.clone() {
                if e[0] == E_WINDOW && e[3] == W_ROCK as f32 {
                    top = e[2];
                }
                if e[0] == E_LATE {
                    assert_eq!(g.score, before - 50.0);
                    seen.0 = true;
                }
            }
            assert_eq!(g.phase, PH_FLY, "Schritt {i}");
        }
        assert_eq!((g.lives, g.total), (lives, total));
        assert_eq!(g.dr.goals() & G_CARE, 0);
        if g.dr.event() == V_ROCK {
            let p = &g.people[g.dr.who];
            println!("seed {seed}: Fels von {top:.1} auf {:.1}, Wasser {:.1}, Person auf {:.1}", g.w.solids.iter().filter(|s| s.mv[2] > 0.0).map(|s| s.b().3).sum::<f32>(), g.w.water, p.y);
            assert!(p.y < top - 1.0 && p.y > g.w.ground(p.x).max(g.w.water) + 1.0 && p.st == S_WAIT);
            seen.1 = true;
        }
    }
    assert!(seen.0 && seen.1, "{seen:?}");
}

/// Die oberen Bits des Startwerts wählen nur die Störung; Gelände, Leute und Windstärke am Start bleiben gleich.
#[test]
fn surprises_do_not_change_the_level() {
    for m in [M_SCHOOL, M_CITY, M_EVEREST, M_COMMANDO] {
        let a = Game::new(m, 3, MODE_SOLO, 1);
        let mut plans = vec![a.dr.plan];
        for v in 1..6u32 {
            let b = Game::new(m, 3, MODE_SOLO, 1 + (v << 16));
            assert_eq!(a.w.h, b.w.h);
            assert_eq!(a.w.solids.len(), b.w.solids.len());
            assert!(a.people.iter().zip(&b.people).all(|(p, q)| p.x == q.x && p.y == q.y));
            assert_eq!((a.w.wind, a.w.gust, a.dr.par), (b.w.wind, b.w.gust, b.dr.par));
            plans.push(b.dr.plan);
        }
        plans.dedup();
        assert!(m == M_COMMANDO || plans.len() > 1, "m{m} immer dieselbe Störung");
    }
}

/// Zwei Geräte bleiben auch mit Fristen und Störungen gleich, in allen Koop-Arten.
#[test]
fn drama_stays_in_sync() {
    for mode in [MODE_DUO, MODE_RUNNER, MODE_WINCH] {
        for m in [M_SCHOOL, M_CITY, M_EVEREST] {
            let mk = || Game::new(m, 3, mode, 7);
            let (mut a, mut b) = (mk(), mk());
            for i in 0..60 * 150u32 {
                let up = |g: &Game, k: usize| {
                    let j = k.min(g.h.len() - 1);
                    let mut p = steer(g, j, g.w.start.0 + if j == 0 { 8.0 } else { -8.0 }, g.w.start.1 + 25.0, 5.0);
                    if g.level_t < 8.0 {
                        p.col = 0.1;
                    }
                    p
                };
                let inp = [up(&a, 0), Input { btn: (i / 90) & BTN_JUMP, ..up(&a, 1) }];
                a.step(inp);
                b.step(inp);
                assert_eq!((a.dr.left.to_bits(), a.dr.clock.to_bits(), a.score.to_bits()), (b.dr.left.to_bits(), b.dr.clock.to_bits(), b.score.to_bits()));
            }
            assert!(a.dr.clock > 60.0 && (a.dr.event() != V_NONE || a.dr.plan == V_CALL), "m{m} mode{mode} Uhr {} Störung {}", a.dr.clock, a.dr.plan);
        }
    }
}

/// Nach der Auswertung geht es auf Knopfdruck weiter, sonst nach fünf Sekunden von selbst.
#[test]
fn next_stage_on_request() {
    let (mut g, _, ok) = story(M_SCHOOL, 1, 1, false);
    assert!(ok && g.stage == 1);
    for _ in 0..70 {
        g.step([NO, NO]);
    }
    assert_eq!((g.stage, g.phase), (1, PH_CLEAR));
    g.step([Input { btn: BTN_AGAIN, ..NO }, NO]);
    assert_eq!((g.stage, g.phase), (2, PH_FLY));
}

// ---------- Scheinwerfer und Nachtsuche ----------

#[test]
fn night_search_can_be_solved() {
    let jobs: Vec<_> = (1..=8)
        .map(|s| {
            std::thread::spawn(move || {
                let mut bad = 0;
                for seed in 1..=8 {
                    let (ok, t, f) = play(M_SEARCH, s, seed);
                    println!("Nachtsuche s{s} seed{seed}: ok={ok} t={t:.0}s minfuel={f:.2}");
                    bad += (!ok && s <= 6) as u32;
                }
                bad
            })
        })
        .collect();
    let bad: u32 = jobs.into_iter().map(|j| j.join().unwrap()).sum();
    assert_eq!(bad, 0, "{bad} Stufen nicht geschafft");
}

const LIGHT: Input = Input { col: 0.0, cyc: 0.0, aux: 0.0, btn: BTN_LIGHT };

#[test]
fn light_is_switchable() {
    for m in 0..=5 {
        let mut g = Game::new(m, 1, MODE_DUO, 3);
        let on = [M_TUNNEL, M_COMMANDO, M_SEARCH].contains(&m);
        assert_eq!((g.lamps[0].on, g.lamps[1].on), (on, on), "Mission {m}");
        // Gedrückt halten schaltet nur einmal, und zu zweit jeder nur den eigenen
        for _ in 0..30 {
            g.step([LIGHT, NO]);
        }
        assert_eq!((g.lamps[0].on, g.lamps[1].on), (!on, on));
        g.step([NO, LIGHT]);
        assert_eq!((g.lamps[0].on, g.lamps[1].on), (!on, !on));
    }
    // Im selben Hubschrauber darf auch der zweite Spieler schalten
    let mut g = Game::new(M_SEARCH, 1, MODE_WINCH, 3);
    g.step([NO, LIGHT]);
    assert!(!g.lamps[0].on);
}

/// Stellt den Hubschrauber schwebend an eine Stelle und lässt das Licht machen, was es will.
fn park(g: &mut Game, x: f32, y: f32, secs: f32) {
    for _ in 0..(secs * 60.0) as i32 {
        let h = &mut g.h[0];
        (h.x, h.y, h.vx, h.vy, h.th, h.om, h.n, h.fuel) = (x, y, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0);
        g.step([Input { col: 0.45, ..NO }, NO]);
        assert_eq!(g.phase, PH_FLY);
    }
}

#[test]
fn people_are_found_by_light_only() {
    // Die Person mit freiem Blick von oben
    let open = |g: &Game| {
        (0..g.people.len()).find(|&k| {
            let p = &g.people[k];
            p.st == S_LOST && (g.w.ground(p.x) - p.y).abs() < 0.5 && !g.w.blocked(p.x, p.y + 25.0, p.x, p.y + 1.2)
        })
    };
    let mut g = Game::new(M_SEARCH, 1, MODE_SOLO, 1);
    let k = open(&g).expect("jemand im Freien");
    let (x, y) = (g.people[k].x, g.people[k].y);
    assert_ne!(g.obj.0, 1.0, "der Pfeil verrät niemanden");
    g.lamps[0].on = false;
    park(&mut g, x - 4.0, y + 25.0, 12.0);
    assert_eq!(g.people[k].st, S_LOST, "ohne Licht bleibt es dunkel");
    g.lamps[0].on = true;
    // Ein kurzer Streifer genügt nicht, der Schwenk hält aber von selbst fest
    park(&mut g, x - 4.0, y + 25.0, 0.2);
    assert_eq!(g.people[k].st, S_LOST);
    park(&mut g, x - 4.0, y + 25.0, 10.0);
    assert_eq!(g.people[k].st, S_WAIT);
    assert_eq!(g.s.found, 1);
    assert_eq!(g.obj.0, 1.0, "jetzt zeigt der Pfeil hin");

    // Unter dem Felsdach hilft Licht von oben nicht
    let mut n = 0;
    for seed in 1..30 {
        let mut g = Game::new(M_SEARCH, 3, MODE_SOLO, seed);
        let roof = |g: &Game, p: &Person| g.w.solids.iter().find(|b| b.kind == K_OVERHANG && p.x > b.x0 && p.x < b.x1 && b.y0 > p.y + 2.0).map(|b| b.y1);
        let Some((k, top)) = (0..g.people.len()).find_map(|k| roof(&g, &g.people[k]).map(|t| (k, t))) else { continue };
        let x = g.people[k].x;
        park(&mut g, x, top + 22.0, 10.0);
        assert_eq!(g.people[k].st, S_LOST, "seed {seed}");
        n += 1;
    }
    assert!(n > 3, "zu wenige Felsdächer: {n}");
}

#[test]
fn search_is_deterministic_in_every_mode() {
    for mode in [MODE_SOLO, MODE_DUO, MODE_RUNNER, MODE_WINCH] {
        let mk = || Game::new(M_SEARCH, 5, mode, 11);
        let (mut a, mut b) = (mk(), mk());
        for i in 0..5000u32 {
            let c = if i < 400 { 0.1 } else { 0.5 + 0.1 * ((i as f32) * 0.02).sin() };
            let btn = if (i / 400) & 1 == 1 { BTN_LIGHT } else { 0 };
            let inp = [Input { col: c, cyc: 0.25, ..NO }, Input { col: c, cyc: ((i as f32) * 0.01).sin(), btn, ..NO }];
            a.step(inp);
            b.step(inp);
            assert_eq!(a.lamps[0].a.to_bits(), b.lamps[0].a.to_bits());
            assert_eq!(a.s.clock.to_bits(), b.s.clock.to_bits());
            assert_eq!(a.s.heat.to_bits(), b.s.heat.to_bits());
            assert!(a.lamps[0].a.is_finite() && a.h[0].x.is_finite());
        }
    }
}

#[test]
fn storm_ends_the_search() {
    let mut g = Game::new(M_SEARCH, 1, MODE_SOLO, 2);
    g.s.clock = 0.5;
    for _ in 0..60 {
        g.step([NO, NO]);
    }
    assert_eq!((g.phase, g.lives), (PH_CRASH, 2));
}

#[test]
fn darkness_hides_from_flak() {
    let mut g = Game::new(M_COMMANDO, 1, MODE_SOLO, 1);
    let (gx, gy) = (g.w.guns[0].x, g.w.guns[0].y);
    let shots = |g: &mut Game| {
        let mut n = 0;
        for _ in 0..300 {
            let h = &mut g.h[0];
            (h.x, h.y, h.vx, h.vy, h.th, h.om, h.n) = (gx - 70.0, gy + 55.0, 0.0, 0.0, 0.0, 0.0, 1.0);
            g.step([Input { col: 0.45, ..NO }, NO]);
            n += g.shots.len();
        }
        n
    };
    g.w.guns.truncate(1);
    g.lamps[0].on = false;
    assert_eq!(shots(&mut g), 0, "dunkel bleibt man unbemerkt");
    g.lamps[0].on = true;
    assert!(shots(&mut g) > 0, "mit Licht wird geschossen");
}

// ---------- Profi-Steuerung ----------
#[test]
fn pro_controls_can_finish_every_stage() {
    let jobs: Vec<_> = [M_SCHOOL, M_CITY, M_EVEREST, M_COMMANDO]
        .into_iter()
        .flat_map(|m| [0, 10].map(|lag| (m, lag)))
        .map(|(m, lag)| {
            std::thread::spawn(move || {
                let mut bad = 0;
                for s in 1..=8 {
                    let (ok, t, f) = solo(m, s, 1, false, Some(Hands::new(lag)));
                    println!("Profi m{m} s{s} lag{lag}: ok={ok} t={t:.0}s minfuel={f:.2}");
                    bad += !ok as u32;
                }
                bad
            })
        })
        .collect();
    let bad: u32 = jobs.into_iter().map(|j| j.join().unwrap()).sum();
    assert_eq!(bad, 0, "{bad} Stufen nicht geschafft");
}

/// Ruhige Hände: halten mit `lag` Schritten Reaktionszeit eine Stelle in der Luft
fn calm(g: &Game, tx: f32, ty: f32, lag: usize) -> Input {
    let h = &g.h[0];
    let th = (((tx - h.x) * 0.3).clamp(-8.0, 8.0) - h.vx) * 0.035;
    let ahead = h.th + h.om * (lag as f32 / 60.0 + 0.1);
    Input {
        col: if h.n < 0.9 && g.level_t < 15.0 { 0.1 } else { (h.hover + (((ty - h.y) * 0.5).clamp(-3.0, 5.0) - h.vy) * 0.09).clamp(0.05, 1.0) },
        cyc: ((th.clamp(-0.35, 0.35) - ahead) * 2.0).clamp(-1.0, 1.0),
        aux: ((h.dir - h.yaw) * 1.2).clamp(-1.0, 1.0),
        btn: BTN_PRO,
    }
}

#[test]
fn pro_hover_survives_slow_hands() {
    for lag in [0, 9, 18] {
        let mut g = Game::new(M_SCHOOL, 1, MODE_SOLO, 1);
        let mut q = std::collections::VecDeque::new();
        let (mut worst, mut low, mut tilt) = (0.0f32, 99.0f32, 0.0f32);
        for k in 0..60 * 90 {
            q.push_back(calm(&g, if k > 60 * 40 { 25.0 } else { 0.0 }, 90.0, lag));
            let i = if q.len() > lag { q.pop_front().unwrap() } else { NO };
            g.step([i, NO]);
            if k > 60 * 60 {
                worst = worst.max((g.h[0].x - 25.0).abs());
                low = low.min(g.h[0].agl);
                tilt = tilt.max(g.h[0].th.abs());
            }
        }
        println!("Schweben mit {lag} Schritten Verzögerung: höchstens {worst:.2} m daneben, Neigung bis {tilt:.2}, Höhe ab {low:.0} m");
        assert!(g.h[0].alive && low > 15.0 && worst < 3.0);
    }
}

/// Schwebt still in der Luft und führt dann `f` aus: Neigung und Nase je Schritt
fn aloft(f: impl Fn(usize, &Heli) -> Input, secs: f32) -> Vec<(f32, f32)> {
    let mut g = Game::new(M_SCHOOL, 1, MODE_SOLO, 1);
    for _ in 0..60 * 40 {
        let i = calm(&g, 0.0, 90.0, 0);
        g.step([i, NO]);
    }
    assert!(g.h[0].alive && g.h[0].agl > 20.0 && g.h[0].th.abs() < 0.12);
    (0..(secs * 60.0) as usize)
        .map(|k| {
            let i = f(k, &g.h[0]);
            g.step([i, NO]);
            (g.h[0].th, g.h[0].yaw)
        })
        .collect()
}

#[test]
fn pro_stick_holds_attitude_and_pedals_turn_the_nose() {
    let col = |h: &Heli| (h.hover - h.vy * 0.09).clamp(0.0, 1.0);
    // Kurz drücken, loslassen: Die Neigung bleibt, die einfache Steuerung stellt sich gerade
    let tap = |bit: u32| {
        aloft(move |k, h| Input { col: col(h), cyc: if k < 24 { 0.8 } else { 0.0 }, aux: 0.0, btn: bit }, 2.0)
    };
    let (pro, easy) = (tap(BTN_PRO), tap(0));
    println!("Neigung nach 0,4 s {:.2} und 2 s {:.2}, einfach {:.2}", pro[24].0, pro[119].0, easy[119].0);
    assert!(pro[24].0 > 0.12 && pro[119].0 > 0.6 * pro[24].0);
    assert!(easy[119].0.abs() < 0.05);
    // Voller Ausschlag überschlägt ihn nicht
    let hard = aloft(|_, h| Input { col: col(h), cyc: 1.0, aux: 0.0, btn: BTN_PRO }, 3.0);
    assert!(hard.iter().all(|s| s.0 < 1.05));
    // Pedal links dreht die Nase nach links, ohne dass er wegkippt; der Stick allein dreht sie im Schweben nicht
    let left = aloft(|k, h| Input { col: col(h), cyc: 0.0, aux: if k < 90 { -1.0 } else { 0.0 }, btn: BTN_PRO }, 2.0);
    println!("Nase nach Pedal {:.2}", left[119].1);
    assert!(left[119].1 < -0.9);
    // Schub aufreißen stößt die Nase an, danach fängt der Heckrotor sie
    let pull = aloft(|_, _| Input { col: 1.0, cyc: 0.0, aux: 0.0, btn: BTN_PRO }, 1.0);
    let min = pull.iter().map(|s| s.1).fold(1.0, f32::min);
    println!("Nase beim Schubaufreißen {min:.2}");
    assert!(min < 0.93 && min > 0.2);
}
