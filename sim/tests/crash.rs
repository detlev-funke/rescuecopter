//! Schadensmodell: Fehler sollen weh tun, aber nur echte Unfälle beenden den Flug.
use sim::damage::*;
use sim::game::*;
use sim::heli::*;
use sim::math::Rng;
use sim::world::*;

const NO: Input = Input { col: 0.0, cyc: 0.0, aux: 0.0, btn: 0 };

/// Hubschrauber mit laufendem Rotor an diese Stelle setzen
fn airborne(g: &mut Game, i: usize, x: f32, y: f32, vx: f32, vy: f32) {
    let h = &mut g.h[i];
    (h.x, h.y, h.vx, h.vy, h.th, h.om) = (x, y, vx, vy, 0.0, 0.0);
    (h.n, h.n1, h.engine, h.col, h.power, h.contacts, h.air_t) = (1.0, 1.0, true, 0.45, 1.0, 0, 1.0);
}
fn hover(g: &Game, i: usize, vx: f32, vy: f32) -> Input {
    let h = &g.h[i];
    Input { col: (h.hover + (vy - h.vy) * 0.12).clamp(0.0, 1.0), cyc: ((vx - h.vx) * 0.22).clamp(-1.0, 1.0), ..NO }
}
fn state(g: &Game, i: usize) -> String {
    let h = &g.h[i];
    let d = &h.dmg;
    format!(
        "x {:.1} y {:.2} v ({:.2},{:.2}) th {:.2} n {:.2} | Zelle {:.2} Kufen {:.2}/{:.2} Rotor {:.2}{} Heck {:.2} Triebwerk {:.2} Feuer {:.0} Phase {}{}",
        h.x, h.y, h.vx, h.vy, h.th, h.n, h.health, d.skid[0], d.skid[1], d.blade, if d.gone { " ab" } else { "" }, d.tail, d.engine, d.fire, g.phase,
        if d.exploded { " explodiert" } else { "" }
    )
}
/// Setzt mit dieser Sinkrate auf dem Startplatz auf, danach ohne Schub
fn land_at(v: f32) -> Game {
    let mut g = Game::new(M_SCHOOL, 1, MODE_SOLO, 1);
    let (x, y) = g.w.start;
    airborne(&mut g, 0, x, y - SKID_Y + 0.05, 0.0, -v);
    for _ in 0..30 {
        g.step([NO, NO]);
    }
    println!("Aufsetzen mit {v}: {}", state(&g, 0));
    g
}

#[test]
fn soft_landing_costs_nothing_and_hard_landing_hurts() {
    for v in [1.0, 3.0, 4.2] {
        let g = land_at(v);
        assert_eq!(g.h[0].dmg.worst(g.h[0].health), 1.0, "Schaden bei {v} m/s");
    }
    let mut last = 2.0;
    for v in [5.0, 6.0, 7.0] {
        let g = land_at(v);
        let w = g.h[0].dmg.skid[0] + g.h[0].dmg.skid[1];
        assert!(g.phase == PH_FLY && g.h[0].alive, "{v} m/s überlebt man");
        assert!(w < last && g.h[0].health > 0.7, "{v} m/s: {}", state(&g, 0));
        last = w;
    }
    assert!(land_at(9.0).h[0].alive);
    assert!(!land_at(14.0).h[0].alive);
}

fn wall(v: f32, back: bool) -> Game {
    let mut g = Game::new(M_CITY, 1, MODE_SOLO, 3);
    let s = g.w.solids.iter().find(|s| s.kind == K_BUILDING && s.x0 > 60.0).unwrap().clone();
    airborne(&mut g, 0, s.x0 - ROTOR_R - 0.8, s.y1 - 14.0, v, 0.0);
    for i in 0..240 {
        let inp = hover(&g, 0, if back && i > 10 { -4.0 } else { 0.0 }, 0.5);
        g.step([inp, NO]);
        if g.phase != PH_FLY {
            break;
        }
    }
    println!("Wand mit {v}: {}", state(&g, 0));
    g
}
#[test]
fn walls_punish_by_speed() {
    let a = wall(4.0, true);
    assert!(a.h[0].alive && a.h[0].dmg.blade > 0.6 && a.h[0].health > 0.9);
    let b = wall(8.0, true);
    assert!(b.h[0].alive && b.h[0].dmg.blade < a.h[0].dmg.blade);
    let c = wall(25.0, false);
    assert!(!c.h[0].alive, "25 m/s gegen die Wand ist ein Totalschaden");
}

/// Autorotation: Schub am Schwebepfeil lassen, Fahrt klein halten, kurz vor dem Boden ziehen.
fn autorotate(flare: bool) -> Game {
    let mut g = Game::new(M_COMMANDO, 1, MODE_SOLO, 1);
    g.w.guns.clear();
    let (x, y) = g.w.start;
    airborne(&mut g, 0, x, y + 60.0, 0.0, 0.0);
    g.h[0].dmg.engine = 0.0;
    let mut touch = 0.0;
    for _ in 0..60 * 20 {
        let h = &g.h[0];
        let mut inp = hover(&g, 0, 0.0, 0.0);
        inp.col = if flare && h.agl < 9.0 { (h.hover + (-1.2 - h.agl * 0.5 - h.vy) * 0.25).clamp(0.0, 1.0) } else { h.hover * 0.95 };
        if h.contacts > 0 {
            inp.col = 0.0;
        } else {
            touch = h.vy;
        }
        g.step([inp, NO]);
        if g.phase != PH_FLY || g.h[0].ground_t > 1.0 {
            break;
        }
    }
    println!("Autorotation, Abfangen {flare}: Aufsetzen {touch:.1} m/s, {}", state(&g, 0));
    g
}
#[test]
fn autorotation_is_survivable() {
    let g = autorotate(true);
    assert!(g.h[0].alive && g.h[0].health > 0.9 && g.h[0].dmg.skid[0] > 0.6, "{}", state(&g, 0));
    // Ohne Abfangen kostet es die Kufen, aber nicht das Leben
    let g = autorotate(false);
    assert!(g.h[0].alive && g.h[0].dmg.skid[0] < 0.6, "{}", state(&g, 0));
}

#[test]
fn burning_engine_can_be_put_out_on_the_ground() {
    let mut g = Game::new(M_SCHOOL, 1, MODE_SOLO, 1);
    let x = 120.0;
    let y = g.w.ground(x);
    airborne(&mut g, 0, x, y + 20.0, 0.0, 0.0);
    g.h[0].dmg.engine = 0.2;
    g.h[0].dmg.fire = FIRE_T;
    for _ in 0..60 * 20 {
        let agl = g.h[0].agl;
        let mut inp = hover(&g, 0, 0.0, -(0.8 + agl * 0.25));
        if g.h[0].contacts > 0 {
            inp.col = 0.0;
        }
        g.step([inp, NO]);
        if g.h[0].dmg.fire == 0.0 {
            break;
        }
    }
    println!("Gelöscht: {}", state(&g, 0));
    assert!(g.h[0].alive && g.h[0].dmg.fire == 0.0 && g.h[0].flyable(&g.w, false));
    // und er hebt wieder ab
    for _ in 0..60 * 8 {
        g.step([Input { col: 0.62, ..NO }, NO]);
    }
    println!("Danach: {}", state(&g, 0));
    assert!(g.h[0].agl > 2.0);
    // In der Luft brennt es dagegen aus
    let mut g = Game::new(M_SCHOOL, 1, MODE_SOLO, 1);
    airborne(&mut g, 0, 74.0, 80.0, 0.0, 0.0);
    g.h[0].dmg.engine = 0.29;
    g.h[0].dmg.fire = FIRE_T;
    let mut end = 0;
    for t in 0..60 * 24 {
        let inp = hover(&g, 0, 0.0, 1.5);
        g.step([inp, NO]);
        if g.phase != PH_FLY {
            end = t;
            break;
        }
    }
    println!("Ausgebrannt nach {:.1} s: {}", end as f32 / 60.0, state(&g, 0));
    assert!(end > 60 * 18 && g.h[0].dmg.exploded);
}

#[test]
fn a_pad_repairs_everything_and_a_field_strands() {
    let hurt = |x: f32| {
        let mut g = Game::new(M_SCHOOL, 1, MODE_SOLO, 1);
        let y = g.w.ground(x);
        airborne(&mut g, 0, x, y - SKID_Y + 0.05, 0.0, -0.5);
        let h = &mut g.h[0];
        h.health = 0.4;
        h.dmg.skid = [0.0, 0.5];
        (h.dmg.tail, h.dmg.engine) = (0.1, 0.0);
        h.break_rotor(0.0, 0.0);
        g
    };
    let mut g = hurt(74.0);
    for _ in 0..60 * 18 {
        g.step([NO, NO]);
    }
    println!("Am Platz: {}", state(&g, 0));
    assert!(g.h[0].alive && g.h[0].dmg.worst(g.h[0].health) == 1.0 && g.lives == 3);
    let mut g = hurt(120.0);
    for _ in 0..60 * 9 {
        g.step([NO, NO]);
        if g.phase != PH_FLY {
            break;
        }
    }
    println!("Im Feld: {}", state(&g, 0));
    assert!(g.phase == PH_CRASH && g.lives == 2 && !g.h[0].dmg.exploded);
}

/// Ohne Heckrotor dreht er langsam, lässt sich aber noch absetzen
#[test]
fn lost_tail_rotor_can_be_landed() {
    let mut g = Game::new(M_SCHOOL, 1, MODE_SOLO, 1);
    airborne(&mut g, 0, 74.0, 60.0, 0.0, 0.0);
    g.h[0].dmg.tail = 0.0;
    let (mut turns, mut dir) = (0, g.h[0].dir);
    for _ in 0..60 * 30 {
        let agl = g.h[0].agl;
        let mut inp = hover(&g, 0, 0.0, -(0.8 + agl * 0.2).min(4.0));
        if g.h[0].contacts > 0 {
            inp.col = 0.0;
        }
        g.step([inp, NO]);
        if g.h[0].dir != dir {
            dir = g.h[0].dir;
            turns += 1;
        }
        if g.h[0].ground_t > 0.5 {
            break;
        }
    }
    println!("Heckrotor weg: {turns} halbe Drehungen, {}", state(&g, 0));
    assert!(turns >= 3 && g.h[0].alive && g.h[0].health > 0.9);
}

#[test]
fn two_helicopters_bump_and_live() {
    for (v, live) in [(2.0, true), (9.0, false)] {
        let mut g = Game::new(M_COMMANDO, 1, MODE_DUO, 1);
        g.w.guns.clear();
        airborne(&mut g, 0, 90.0, 80.0, -v, 0.0);
        airborne(&mut g, 1, 78.0, 80.0, v, 0.0);
        for _ in 0..60 * 6 {
            let inp = [hover(&g, 0, 2.0, 0.0), hover(&g, 1, -2.0, 0.0)];
            g.step(inp);
        }
        println!("Zu zweit mit je {v}: {}\n   {}", state(&g, 0), state(&g, 1));
        assert_eq!(g.phase == PH_FLY && g.lives == 3, live);
        if live {
            assert!(g.h[0].dmg.blade < 1.0 && g.h[1].dmg.blade < 1.0);
        }
    }
}

#[test]
fn scraping_through_the_tunnel_is_not_the_end() {
    let mut g = Game::new(M_TUNNEL, 1, MODE_SOLO, 2);
    let y = g.w.ceiling(40.0) - 5.0;
    airborne(&mut g, 0, 32.0, y, 9.0, 0.0);
    let (mut scraped, mut lost) = (0, 0);
    for i in 0..60 * 4 {
        let inp = hover(&g, 0, 8.0, if scraped == 0 { 3.0 } else if i % 80 < 60 { 0.5 } else { -2.0 });
        g.step([inp, NO]);
        scraped += g.ev.iter().filter(|e| e[0] == E_SCRAPE || e[0] == E_BLADE).count();
        lost += (g.phase != PH_FLY) as u32;
    }
    println!("Tunnel geschrammt ({scraped}): {}", state(&g, 0));
    assert!(scraped > 0 && lost == 0 && g.h[0].dmg.worst(g.h[0].health) < 1.0);
}

#[test]
fn the_lake_swallows_a_helicopter_but_forgives_a_dip() {
    let mut g = Game::new(M_SCHOOL, 1, MODE_SOLO, 1);
    let y = g.w.water;
    airborne(&mut g, 0, 250.0, y + 2.2, 0.0, -1.5);
    for i in 0..60 * 5 {
        let inp = hover(&g, 0, 0.0, if i < 50 { -1.5 } else { 2.0 });
        g.step([inp, NO]);
    }
    println!("Eingetaucht: {}", state(&g, 0));
    assert!(g.h[0].alive && g.h[0].agl > 1.0);
    airborne(&mut g, 0, 250.0, y + 6.0, 0.0, -2.0);
    for _ in 0..60 * 6 {
        g.step([NO, NO]);
        if g.phase != PH_FLY {
            break;
        }
    }
    println!("Versunken: {}", state(&g, 0));
    assert!(!g.h[0].alive && !g.h[0].dmg.exploded);
}

/// Größtes Eindringen von Rumpf und Rotor in Festes
fn depth(g: &Game, i: usize) -> f32 {
    let h = &g.h[i];
    let r = if h.dmg.gone || !h.alive { 0.0 } else { h.blade_r() };
    let mut d: f32 = 0.0;
    let pts = [(0.7 * h.yaw, -0.1, 1.2), (-0.9 * h.yaw, 0.0, 1.1), (r, ROTOR_Y, 0.2), (-r, ROTOR_Y, 0.2), (0.5 * r, ROTOR_Y, 0.2)];
    for (x, y, rad) in pts {
        let (px, py) = h.to_world(x, y);
        let s = g.w.slope(px);
        d = d.max(rad - (py - g.w.ground(px)) / (1.0 + s * s).sqrt());
        d = d.max(rad - (g.w.ceiling(px) - py));
        for b in &g.w.solids {
            let (x0, y0, x1, y1) = b.b();
            let q = b.dist(px, py);
            let p = if q > 0.0 { rad - q } else { rad + (px - x0).min(x1 - px).min(y1 - py).min(py - y0) };
            d = d.max(p);
        }
    }
    d
}

/// Wildes Steuern über alle Missionen: nichts explodiert numerisch, nichts dringt tief ein, alles bleibt wiederholbar
#[test]
fn wild_flying_stays_sane_and_repeats() {
    let jobs: Vec<_> = (0..5u32)
        .map(|m| {
            std::thread::spawn(move || {
                let mut worst: (f32, u32, u32) = (0.0, 0, 0);
                let (mut lost, mut hurt, mut deep) = (0, 0.0, 0);
                for seed in 0..14u32 {
                    let mode = if seed % 4 == 3 { MODE_DUO } else { MODE_SOLO };
                    let (mut a, mut b) = (Game::new(m, 1 + seed % 4, mode, seed), Game::new(m, 1 + seed % 4, mode, seed));
                    let mut r = Rng::new(seed * 31 + m);
                    let mut inp = [NO, NO];
                    let mut deaths = 0;
                    for t in 0..60 * 90u32 {
                        if t % 600 == 599 && a.phase == PH_FLY {
                            // an beliebiger Stelle mit beliebigem Tempo weiter
                            for i in 0..a.h.len() {
                                let x = if m == M_TUNNEL { a.h[i].x + 9.0 } else { r.range(a.w.x0 + 30.0, a.w.x1 - 30.0) } + 14.0 * i as f32;
                                let y = if m == M_TUNNEL { (a.w.ground(x) + a.w.ceiling(x)) / 2.0 } else { a.w.roof(x - 9.0, x + 9.0) + r.range(4.0, 25.0) };
                                let (vx, vy) = (r.range(-38.0, 38.0), r.range(-16.0, 6.0));
                                if m != M_TUNNEL || a.w.clearance(x, y) > 6.0 {
                                    airborne(&mut a, i, x, y, vx, vy);
                                    airborne(&mut b, i, x, y, vx, vy);
                                }
                            }
                        }
                        if t % 25 == 0 {
                            for q in &mut inp {
                                let calm = t % 900 < 330;
                                q.col = if calm { r.range(0.3, 0.7) } else { r.f() };
                                q.cyc = r.range(-1.0, 1.0);
                                q.btn = r.next() & 3;
                            }
                        }
                        a.step(inp);
                        b.step(inp);
                        if t % 64 == 0 {
                            assert_eq!(sim::digest(&a), sim::digest(&b));
                        }
                        for i in 0..a.h.len() {
                            let h = &a.h[i];
                            assert!((h.x + h.y + h.vx + h.vy + h.th + h.om + h.n + h.health).is_finite(), "NaN in Mission {m}, Zufall {seed}, Schritt {t}");
                            assert!(h.vx.abs() < 90.0 && h.vy.abs() < 90.0 && h.om.abs() < 40.0, "Mission {m} Zufall {seed} Schritt {t}: {}", state(&a, i));
                            let d = depth(&a, i);
                            deep += (d > 0.3) as u32;
                            if d > worst.0 {
                                worst = (d, seed, t);
                            }
                        }
                        deaths += (a.phase == PH_CRASH && a.ptime == 0.0) as u32;
                        if a.phase == PH_OVER {
                            inp[0].btn ^= BTN_AGAIN;
                        }
                    }
                    lost += deaths;
                    hurt += 1.0 - a.h[0].dmg.worst(a.h[0].health);
                }
                println!("Mission {m}: tiefstes Eindringen {:.2} m (Zufall {}, Schritt {}), über 0,3 m: {deep} Schritte, verloren {lost}, Schaden zuletzt {hurt:.1}", worst.0, worst.1, worst.2);
                worst.0
            })
        })
        .collect();
    for j in jobs {
        let d = j.join().unwrap();
        assert!(d < 0.55, "{d} m eingedrungen");
    }
}

/// Herausschieben ist kein Schwung: Nach dem Anstoßen ist er nie schneller als vorher
#[test]
fn contacts_never_add_energy() {
    for k in 0..24 {
        let mut g = Game::new(M_CITY, 1, MODE_SOLO, 3);
        let s = g.w.solids.iter().find(|s| s.kind == K_BUILDING && s.x0 > 60.0).unwrap().clone();
        airborne(&mut g, 0, s.x0 - 4.0 + k as f32 * 0.3, s.y1 + 6.0, 3.0, -4.0);
        g.h[0].th = k as f32 * 0.27;
        g.h[0].health = 9.0;
        g.h[0].break_rotor(0.0, 0.0);
        let e = |h: &Heli| 0.5 * (h.vx * h.vx + h.vy * h.vy) + 0.5 * h.om * h.om * INERTIA / h.mass() + G * h.y;
        let mut last = e(&g.h[0]);
        for t in 0..150 {
            g.step([NO, NO]);
            let now = e(&g.h[0]);
            assert!(now < last + 1.5, "Lage {k}, Schritt {t}: Energie {last:.1} -> {now:.1}, {}", state(&g, 0));
            last = now;
        }
    }
}

/// Ein liegendes Wrack und ein Hubschrauber mit verbogenen Kufen kommen zur Ruhe, statt zu zittern
#[test]
fn things_at_rest_stay_at_rest() {
    for (m, x) in [(M_SCHOOL, 100.0), (M_SCHOOL, 440.0), (M_EVEREST, 250.0), (M_EVEREST, 600.0), (M_CITY, 58.0)] {
        let mut g = Game::new(m, 1, MODE_SOLO, 1);
        let y = g.w.surface(x, 1e6);
        airborne(&mut g, 0, x, y + 12.0, 9.0, -13.0);
        g.h[0].health = 0.2;
        for _ in 0..60 * 20 {
            g.step([NO, NO]);
            if g.phase != PH_FLY {
                break;
            }
        }
        assert!(!g.h[0].alive);
        // Das Level nicht neu laden, nur das Wrack weiterrechnen
        g.phase = PH_OVER;
        for _ in 0..60 * 12 {
            g.step([NO, NO]);
        }
        let (x0, y0) = (g.h[0].x, g.h[0].y);
        for _ in 0..60 {
            g.step([NO, NO]);
        }
        println!("Wrack Mission {m} bei {x}: {} Tiefe {:.2}", state(&g, 0), depth(&g, 0));
        assert!((g.h[0].x - x0).abs() < 0.02 && (g.h[0].y - y0).abs() < 0.02);
    }
    // Eine Kufe eingeknickt, kein Platz zum Ausbessern in der Nähe
    let mut g = land_at(1.0);
    g.w.pads.clear();
    g.h[0].dmg.skid = [0.0, 1.0];
    let mut span = (f32::MAX, f32::MIN);
    for i in 0..240 {
        g.step([NO, NO]);
        if i > 120 {
            span = (span.0.min(g.h[0].th), span.1.max(g.h[0].th));
        }
    }
    println!("Eine Kufe eingeknickt: {} Schwankung {:.4}", state(&g, 0), span.1 - span.0);
    assert!(g.h[0].alive && g.h[0].th.abs() > 0.05 && span.1 - span.0 < 0.01 && g.h[0].landed());
}

#[test]
fn a_step_stays_cheap() {
    let mut g = Game::new(M_TUNNEL, 1, MODE_DUO, 1);
    // Bester von 30 Abschnitten, damit andere Last auf dem Rechner nicht mitzählt
    let mut us = f32::MAX;
    for _ in 0..30 {
        let t = std::time::Instant::now();
        for _ in 0..200 {
            g.step([Input { col: 0.5, ..NO }, Input { col: 0.5, ..NO }]);
        }
        us = us.min(t.elapsed().as_micros() as f32 / 200.0);
    }
    println!("{us:.1} µs je Schritt");
    assert!(us < 400.0);
}
