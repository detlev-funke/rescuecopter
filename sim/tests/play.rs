//! Ein einfacher Autopilot spielt die Missionen durch. Er belegt, dass jede Stufe
//! schaffbar ist und dass die Flugphysik beherrschbar bleibt.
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

struct Bot {
    low_fuel: bool,
    press: bool,
    hold: f32,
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

fn play(mission: u32, stage: u32, seed: u32) -> (bool, f32, f32) {
    run(mission, stage, seed, false)
}

fn run(mission: u32, stage: u32, seed: u32, flak: bool) -> (bool, f32, f32) {
    let mut g = Game::new(mission, stage, MODE_SOLO, seed);
    let mut b = Bot { low_fuel: false, press: false, hold: 0.0 };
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
        let mut bot = Bot { low_fuel: false, press: false, hold: 0.0 };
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
