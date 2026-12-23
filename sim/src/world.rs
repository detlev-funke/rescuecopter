//! Level: Gelände, Hindernisse, Landeplätze, Personen und Geschütze.
use crate::math::*;

pub const M_SCHOOL: u32 = 0;
pub const M_CITY: u32 = 1;
pub const M_EVEREST: u32 = 2;
pub const M_TUNNEL: u32 = 3;
pub const M_COMMANDO: u32 = 4;
pub const M_SEARCH: u32 = 5;

// Arten von Hindernissen; die Zahlen kennt auch src/sim.ts.
pub const K_BUILDING: u8 = 0;
pub const K_HOSPITAL: u8 = 1;
pub const K_CRANE_MAST: u8 = 2;
pub const K_CRANE_JIB: u8 = 3;
pub const K_LOAD: u8 = 4;
pub const K_ANTENNA: u8 = 5;
pub const K_BRIDGE: u8 = 6;
pub const K_ROOFBOX: u8 = 7;
pub const K_PILLAR: u8 = 8;
pub const K_PISTON: u8 = 9;
pub const K_BUNKER: u8 = 10;
pub const K_SCAFFOLD: u8 = 11;
pub const K_ROCK: u8 = 12;
pub const K_ICE: u8 = 13;
// Nachtsuche: Felsdach an der Klammwand, Hütte, einzeln stehender Baum
pub const K_OVERHANG: u8 = 14;
pub const K_HUT: u8 = 15;
pub const K_TREE: u8 = 16;

pub const P_BASE: u8 = 1;
pub const P_FUEL: u8 = 2;
pub const P_LZ: u8 = 4;

#[derive(Clone)]
pub struct Solid {
    pub kind: u8,
    pub x0: f32,
    pub y0: f32,
    pub x1: f32,
    pub y1: f32,
    pub seed: f32,
    /// Bewegung: Amplitude x/y, Kreisfrequenz, Phase (0 = steht still)
    pub mv: [f32; 4],
    pub off: (f32, f32),
}
impl Solid {
    pub fn new(kind: u8, x0: f32, y0: f32, x1: f32, y1: f32, seed: f32) -> Self {
        Solid { kind, x0, y0, x1, y1, seed, mv: [0.0; 4], off: (0.0, 0.0) }
    }
    pub fn b(&self) -> (f32, f32, f32, f32) {
        (self.x0 + self.off.0, self.y0 + self.off.1, self.x1 + self.off.0, self.y1 + self.off.1)
    }
    /// Abstand eines Punkts zum Rechteck (0 im Inneren).
    pub fn dist(&self, x: f32, y: f32) -> f32 {
        let (x0, y0, x1, y1) = self.b();
        len(x - clamp(x, x0, x1), y - clamp(y, y0, y1))
    }
}

pub struct Pad {
    pub x0: f32,
    pub x1: f32,
    pub y: f32,
    pub kind: u8,
}
pub struct Spot {
    pub x: f32,
    pub y: f32,
    pub r0: f32,
    pub r1: f32,
}
pub struct Gun {
    pub x: f32,
    pub y: f32,
    pub alive: bool,
    pub cool: f32,
    pub burst: u32,
    pub aim: f32,
}

pub struct World {
    pub mission: u32,
    pub seed: u32,
    pub x0: f32,
    pub x1: f32,
    pub top: f32,
    pub water: f32,
    pub h: Vec<f32>,
    pub solids: Vec<Solid>,
    pub pads: Vec<Pad>,
    pub spots: Vec<Spot>,
    pub guns: Vec<Gun>,
    pub wind: f32,
    pub gust: f32,
    pub start: (f32, f32),
    pub solids_version: u32,
    gen_x: f32,
    gen_i: u32,
}
const DX: f32 = 2.0;
pub const TUNNEL_PAD: f32 = 16.0;

impl World {
    pub fn new(mission: u32, stage: u32, seed: u32) -> World {
        let mut w = World {
            mission,
            seed: seed ^ mission.wrapping_mul(7919) ^ stage.wrapping_mul(104_729),
            x0: 0.0,
            x1: 600.0,
            top: 200.0,
            water: -999.0,
            h: vec![],
            solids: vec![],
            pads: vec![],
            spots: vec![],
            guns: vec![],
            wind: 0.0,
            gust: 0.0,
            start: (0.0, 0.0),
            solids_version: 1,
            gen_x: 95.0,
            gen_i: 0,
        };
        let mut r = Rng::new(w.seed);
        match mission {
            M_CITY => w.city(stage, &mut r),
            M_EVEREST => w.everest(stage, &mut r),
            M_TUNNEL => {
                w.x0 = -80.0;
                w.x1 = 1.0e9;
                w.top = 1.0e9;
                w.start = (0.0, w.ground(0.0));
                w.tunnel_extend(0.0);
            }
            M_COMMANDO => w.commando(stage, &mut r),
            M_SEARCH => w.search(stage, &mut r),
            _ => w.school(stage, &mut r),
        }
        w
    }

    // ---------- Gelände ----------
    pub fn ground(&self, x: f32) -> f32 {
        if self.mission == M_TUNNEL {
            let (c, g) = self.tube(x);
            return c - g;
        }
        let f = clamp((x - self.x0) / DX, 0.0, (self.h.len() - 1) as f32 - 0.001);
        let i = f as usize;
        lerp(self.h[i], self.h[i + 1], f - i as f32)
    }
    pub fn ceiling(&self, x: f32) -> f32 {
        if self.mission == M_TUNNEL {
            let (c, g) = self.tube(x);
            return c + g;
        }
        1.0e9
    }
    /// Mitte und halbe Höhe der Tunnelröhre.
    fn tube(&self, x: f32) -> (f32, f32) {
        let d = x.max(0.0);
        let calm = smooth(TUNNEL_PAD, 90.0, x.abs());
        let amp = 8.0 + 16.0 * smooth(0.0, 2500.0, d);
        let c = fbm(self.seed, x / 85.0) * amp * calm;
        let g = lerp(17.5, 11.0, smooth(100.0, 3200.0, d));
        let rough = (noise(self.seed + 9, x / 9.0) * 0.9 + noise(self.seed + 8, x / 3.7) * 0.35) * calm;
        (c, g + rough)
    }
    pub fn slope(&self, x: f32) -> f32 {
        (self.ground(x + 0.7) - self.ground(x - 0.7)) / 1.4
    }
    fn cslope(&self, x: f32) -> f32 {
        (self.ceiling(x + 0.7) - self.ceiling(x - 0.7)) / 1.4
    }
    /// Oberkante der höchsten Fläche unter (x, y).
    pub fn surface(&self, x: f32, y: f32) -> f32 {
        let mut s = self.ground(x);
        for b in &self.solids {
            let (x0, _, x1, y1) = b.b();
            if x >= x0 && x <= x1 && y1 <= y + 0.6 && y1 > s {
                s = y1;
            }
        }
        s.max(self.water)
    }
    /// Höchste Fläche über einen ganzen x-Bereich (für Autopilot und Zielpfeil).
    pub fn roof(&self, a: f32, b: f32) -> f32 {
        let mut m = f32::MIN;
        let mut x = a;
        while x <= b {
            m = m.max(self.ground(x));
            x += 2.0;
        }
        for s in &self.solids {
            if s.x1 + s.mv[0].abs() >= a && s.x0 - s.mv[0].abs() <= b {
                m = m.max(s.y1 + s.mv[1].abs());
            }
        }
        m
    }
    /// Freier Abstand eines Punkts zu allem Festen.
    pub fn clearance(&self, x: f32, y: f32) -> f32 {
        let s = self.slope(x);
        let mut d = (y - self.ground(x)) / (1.0 + s * s).sqrt();
        if self.mission == M_TUNNEL {
            let s = self.cslope(x);
            d = d.min((self.ceiling(x) - y) / (1.0 + s * s).sqrt());
        }
        if self.water > -900.0 {
            d = d.min(y - self.water);
        }
        for b in &self.solids {
            if b.x1 + 30.0 < x || b.x0 - 30.0 > x {
                continue;
            }
            d = d.min(b.dist(x, y));
        }
        d
    }
    pub fn blocked(&self, ax: f32, ay: f32, bx: f32, by: f32) -> bool {
        let n = (len(bx - ax, by - ay) / 3.0) as i32 + 1;
        for i in 1..n {
            let t = i as f32 / n as f32;
            let (x, y) = (lerp(ax, bx, t), lerp(ay, by, t));
            if y < self.ground(x) || self.solids.iter().any(|b| b.dist(x, y) <= 0.0) {
                return true;
            }
        }
        false
    }
    /// Länge eines Strahls von (x, y) in Richtung a bis zum ersten Hindernis, höchstens max.
    pub fn ray(&self, x: f32, y: f32, a: f32, max: f32) -> f32 {
        let (s, c) = a.sin_cos();
        let mut best = max;
        for b in &self.solids {
            let (x0, y0, x1, y1) = b.b();
            let (mut t0, mut t1) = (0.0f32, best);
            for (p, d, lo, hi) in [(x, c, x0, x1), (y, s, y0, y1)] {
                if d.abs() < 1e-5 {
                    if p < lo || p > hi {
                        t1 = -1.0;
                    }
                } else {
                    let (u, v) = ((lo - p) / d, (hi - p) / d);
                    t0 = t0.max(u.min(v));
                    t1 = t1.min(u.max(v));
                }
            }
            if t0 < t1 {
                best = t0;
            }
        }
        let hit = |t: f32| {
            let (px, py) = (x + c * t, y + s * t);
            py < self.ground(px).max(self.water) || py > self.ceiling(px)
        };
        let mut t = 0.0;
        while t < best {
            let n = (t + 1.5).min(best);
            if hit(n) {
                let (mut lo, mut hi) = (t, n);
                for _ in 0..5 {
                    let m = (lo + hi) / 2.0;
                    if hit(m) { hi = m } else { lo = m }
                }
                return hi;
            }
            t = n;
        }
        best
    }
    pub fn pad_at(&self, x: f32, y: f32) -> u8 {
        self.pads
            .iter()
            .filter(|p| x > p.x0 && x < p.x1 && (y - p.y).abs() < 4.0)
            .fold(0, |a, p| a | p.kind)
    }
    pub fn wind_at(&self, y: f32, t: f32) -> f32 {
        let high = 0.45 + 0.55 * smooth(0.0, self.top.min(400.0) * 0.7, y);
        (self.wind + self.gust * fbm(self.seed + 77, t * 0.33)) * high
    }
    /// Luftdichte relativ zur Meereshöhe.
    pub fn density(&self, y: f32) -> f32 {
        if self.mission == M_EVEREST {
            lerp(0.88, 0.62, clamp(y / 330.0, 0.0, 1.2))
        } else {
            lerp(1.0, 0.94, clamp(y / 250.0, 0.0, 1.0))
        }
    }
    pub fn animate(&mut self, t: f32) {
        for s in &mut self.solids {
            if s.mv[2] != 0.0 {
                let p = (t * s.mv[2] + s.mv[3]).sin();
                s.off = (s.mv[0] * p, s.mv[1] * p);
            }
        }
    }

    // ---------- Bausteine ----------
    fn fill(&mut self, f: impl Fn(f32) -> f32) {
        let n = ((self.x1 - self.x0) / DX) as usize + 2;
        self.h = (0..n).map(|i| f(self.x0 + i as f32 * DX)).collect();
    }
    /// Ebnet das Gelände zwischen a und b auf Höhe y ein, mit weicher Kante.
    fn flatten(&mut self, a: f32, b: f32, y: f32, edge: f32) {
        for i in 0..self.h.len() {
            let x = self.x0 + i as f32 * DX;
            let d = if x < a { a - x } else if x > b { x - b } else { 0.0 };
            if d < edge {
                self.h[i] = lerp(y, self.h[i], smooth(0.0, 1.0, d / edge));
            }
        }
    }
    fn pad(&mut self, x: f32, half: f32, kind: u8) -> f32 {
        let y = self.ground(x);
        self.flatten(x - half - 3.0, x + half + 3.0, y, 16.0);
        self.pads.push(Pad { x0: x - half, x1: x + half, y, kind });
        y
    }
    fn add(&mut self, k: u8, x0: f32, y0: f32, x1: f32, y1: f32) {
        let s = (x0 * 0.137 + y1 * 0.311).abs().fract();
        self.solids.push(Solid::new(k, x0, y0, x1, y1, s));
    }
    /// Wählt n möglichst gleichmäßig verteilte Einsatzorte aus.
    fn pick(&mut self, n: usize, r: &mut Rng) {
        while self.spots.len() > n {
            // den Ort mit dem kleinsten Abstand zum Nachbarn streichen
            let mut worst = (f32::MAX, 0);
            for i in 0..self.spots.len() {
                let d = self
                    .spots
                    .iter()
                    .enumerate()
                    .filter(|(j, _)| *j != i)
                    .map(|(_, s)| (s.x - self.spots[i].x).abs())
                    .fold(f32::MAX, f32::min)
                    + r.f() * 14.0;
                if d < worst.0 {
                    worst = (d, i);
                }
            }
            self.spots.remove(worst.1);
        }
    }

    // ---------- Missionen ----------
    fn school(&mut self, stage: u32, r: &mut Rng) {
        self.x1 = 560.0 + 60.0 * stage.min(5) as f32;
        self.top = 130.0;
        self.water = 8.0;
        let (sd, end) = (self.seed, self.x1);
        self.fill(|x| {
            let hills = 24.0 + fbm(sd, x / 70.0) * 9.0 + noise(sd + 5, x / 11.0) * 0.8;
            let lake = smooth(135.0, 185.0, x) * (1.0 - smooth(320.0, 372.0, x));
            let rise = smooth(360.0, end, x) * 34.0;
            let wall = (smooth(24.0, 0.0, x) + smooth(end - 30.0, end, x)) * 46.0;
            lerp(hills + rise, -4.0, lake) + wall
        });
        let y = self.pad(74.0, 15.0, P_BASE | P_FUEL);
        self.start = (74.0, y);
        // Felsinseln im See
        for (x, w, t) in [(218.0, 7.0, 13.0), (282.0, 5.0, 19.0)] {
            let t = t + r.range(-1.5, 2.5);
            self.add(K_ROCK, x - w, -6.0, x + w, t);
            self.spots.push(Spot { x, y: t, r0: x - w + 1.0, r1: x + w - 1.0 });
        }
        let fx = end - 105.0;
        self.pad(fx, 11.0, P_FUEL);
        // Felsnadeln an Land
        let mut x = 400.0;
        while x < end - 135.0 {
            let g = self.ground(x);
            let t = g + r.range(11.0, 20.0) + stage as f32 * 1.5;
            self.add(K_ROCK, x - 4.0, g - 9.0, x + 4.0, t);
            self.spots.push(Spot { x, y: t, r0: x - 3.0, r1: x + 3.0 });
            x += r.range(42.0, 58.0);
        }
        let g = self.ground(end - 62.0);
        self.spots.push(Spot { x: end - 62.0, y: g, r0: end - 68.0, r1: end - 56.0 });
        if stage >= 2 {
            let g = self.ground(128.0);
            self.add(K_ANTENNA, 127.2, g - 3.0, 128.8, g + 30.0 + stage as f32 * 3.0);
        }
        self.pick((1 + stage as usize).min(6), r);
        self.wind = if stage < 2 { 0.0 } else { r.range(-3.0, 3.0) };
        self.gust = 1.0 + stage as f32;
    }

    fn city(&mut self, stage: u32, r: &mut Rng) {
        self.top = 215.0;
        self.x1 = 560.0 + 70.0 * stage.min(6) as f32;
        let end = self.x1;
        self.fill(|_| 0.0);
        self.add(K_BUILDING, -40.0, -5.0, 14.0, 88.0);
        self.add(K_HOSPITAL, 34.0, -5.0, 80.0, 36.0);
        self.pads.push(Pad { x0: 42.0, x1: 74.0, y: 36.0, kind: P_BASE | P_FUEL });
        self.start = (58.0, 36.0);
        let mut x = 80.0 + 26.0;
        let mut i = 0;
        let mut last_h = 36.0;
        let mut fuel = false;
        while x < end - 60.0 {
            let w = r.range(24.0, 42.0);
            let gap = r.range(30.0, 38.0) - (stage.min(5) as f32);
            let t = (38.0 + 30.0 * (1.0 + noise(self.seed, i as f32 * 0.83)) + r.range(0.0, 26.0)
                + stage.min(5) as f32 * 5.0)
                .min(136.0);
            self.add(K_BUILDING, x, -5.0, x + w, t);
            if !fuel && x > end * 0.52 {
                fuel = true;
                let c = x + w / 2.0;
                self.pads.push(Pad { x0: c - 9.0, x1: c + 9.0, y: t, kind: P_FUEL });
            } else {
                // Dach: Klimakästen links und rechts, die Person dazwischen
                let a = r.range(3.0, 5.0);
                self.add(K_ROOFBOX, x + 1.5, t, x + 1.5 + a, t + r.range(2.0, 3.6));
                if r.f() > 0.35 {
                    let ax = x + w - r.range(2.0, 4.5);
                    self.add(K_ANTENNA, ax - 0.35, t, ax + 0.35, t + r.range(8.0, 17.0));
                }
                self.spots.push(Spot { x: x + w * 0.5, y: t, r0: x + 8.0, r1: x + w - 6.0 });
            }
            // Was passiert in der Straßenschlucht davor?
            let (g0, g1) = (x + w, x + w + gap);
            match r.next() % 4 {
                0 if g1 < end - 60.0 => {
                    // Fassadengerüst: schmale Plattform an der Hauswand
                    let y = t * r.range(0.35, 0.7);
                    self.add(K_SCAFFOLD, g0, y - 0.6, g0 + 8.0, y);
                    self.spots.push(Spot { x: g0 + 5.0, y, r0: g0 + 1.2, r1: g0 + 7.4 });
                }
                1 if g1 < end - 60.0 => {
                    // Straße tief unten
                    let c = (g0 + g1) / 2.0;
                    self.spots.push(Spot { x: c, y: 0.0, r0: c - 6.0, r1: c + 6.0 });
                }
                2 if stage >= 2 && last_h > 30.0 => {
                    // Kran mit pendelnder Last
                    let c = g0 + 5.5;
                    let jy = t + r.range(20.0, 30.0);
                    self.add(K_CRANE_MAST, c - 0.9, 0.0, c + 0.9, jy + 5.0);
                    self.add(K_CRANE_JIB, c - 5.0, jy, g1 + 1.0, jy + 1.5);
                    let ly = jy - r.range(9.0, 14.0);
                    let mid = (c + g1) / 2.0 + 0.5;
                    let mut l = Solid::new(K_LOAD, mid - 2.5, ly, mid + 2.5, ly + 2.6, jy);
                    l.mv = [(g1 - c) / 2.0 - 4.5, 0.0, 0.5 + 0.05 * stage as f32, r.f() * 6.0];
                    self.solids.push(l);
                }
                _ => {}
            }
            last_h = t;
            x += w + gap;
            i += 1;
        }
        self.add(K_BUILDING, x, -5.0, end + 60.0, 105.0);
        self.pick((2 + stage as usize).min(9), r);
        self.wind = r.range(-2.5, 2.5) * (stage as f32).min(3.0);
        self.gust = 1.5 + stage as f32 * 0.9;
    }

    fn everest(&mut self, stage: u32, r: &mut Rng) {
        self.x1 = 1000.0;
        self.top = 400.0;
        let sd = self.seed;
        self.fill(|x| {
            let t = clamp((x - 90.0) / 740.0, 0.0, 1.0);
            let base = 24.0 + 285.0 * (t * 0.55 + t * t * 0.45);
            let peak = smooth(860.0, 990.0, x) * 130.0;
            let ridge = 1.0 - (noise(sd, x / 58.0)).abs() * 2.0;
            let rough = ridge * 16.0 + noise(sd + 3, x / 17.0) * 5.0 + noise(sd + 4, x / 6.0) * 1.2;
            base - peak + rough * smooth(100.0, 200.0, x) + smooth(30.0, 0.0, x) * 60.0
        });
        let y = self.pad(72.0, 16.0, P_BASE | P_FUEL);
        self.start = (72.0, y);
        self.pad(470.0, 11.0, P_FUEL);
        // Biwaks auf schmalen Absätzen
        let mut x: f32 = 175.0;
        let mut k = 0;
        while x < 850.0 {
            if (x - 470.0).abs() > 45.0 {
                let y = self.ground(x) + 1.0;
                self.flatten(x - 4.0, x + 4.0, y, 7.0);
                self.spots.push(Spot { x, y, r0: x - 3.5, r1: x + 3.5 });
                // Eistürme daneben machen den Anflug eng
                if k % 2 == 1 || stage >= 3 {
                    let sx = x + if r.f() > 0.5 { 16.0 } else { -17.0 };
                    let g = self.ground(sx);
                    self.add(K_ICE, sx - 2.6, g - 8.0, sx + 2.6, g + r.range(10.0, 17.0));
                }
            }
            k += 1;
            x += r.range(52.0, 78.0);
        }
        // Der Gipfel ist immer im Angebot
        let n = (1 + stage as usize).min(8);
        let hi = self.spots.pop();
        self.pick(n.saturating_sub(1).max(1), r);
        if let Some(h) = hi {
            if stage >= 2 {
                self.spots.push(h);
            }
        }
        if stage == 1 {
            self.spots.retain(|s| s.x < 700.0);
            if self.spots.is_empty() {
                let y = self.ground(330.0) + 1.0;
                self.flatten(326.0, 334.0, y, 7.0);
                self.spots.push(Spot { x: 330.0, y, r0: 326.5, r1: 333.5 });
            }
        }
        self.wind = r.range(2.0, 4.0) + stage.min(6) as f32 * 0.7;
        self.gust = 2.5 + stage.min(6) as f32;
    }

    fn commando(&mut self, stage: u32, r: &mut Rng) {
        self.x1 = 820.0 + 60.0 * stage.min(5) as f32;
        self.top = 150.0;
        let (sd, end) = (self.seed, self.x1);
        self.fill(|x| {
            let dune = fbm(sd, x / 62.0) * 17.0 + noise(sd + 4, x / 13.0) * 1.3;
            let mid = smooth(110.0, 190.0, x) * (1.0 - smooth(end - 240.0, end - 190.0, x));
            20.0 + dune * mid + (smooth(26.0, 0.0, x) + smooth(end - 34.0, end, x)) * 50.0
        });
        let y = self.pad(74.0, 16.0, P_BASE | P_FUEL);
        self.start = (74.0, y);
        let lx = end - 118.0;
        let y = self.pad(lx, 17.0, P_LZ);
        self.add(K_BUNKER, lx - 47.0, y - 6.0, lx - 27.0, y + 9.0);
        self.add(K_BUNKER, lx + 25.0, y - 6.0, lx + 52.0, y + 13.0);
        self.add(K_ANTENNA, lx + 47.0, y + 13.0, lx + 47.8, y + 33.0);
        self.spots.push(Spot { x: lx, y, r0: lx - 14.0, r1: lx + 14.0 });
        self.pad(end * 0.5, 10.0, P_FUEL);
        let n = (1 + (stage as usize + 1) / 2).min(6);
        for i in 0..n {
            let mut x = lerp(215.0, end - 215.0, (i as f32 + 0.5) / n as f32) + r.range(-16.0, 16.0);
            if (x - end * 0.5).abs() < 30.0 {
                x += 45.0;
            }
            // Geschütz auf die nächste Kuppe stellen
            let mut best = x;
            let mut k = x - 16.0;
            while k < x + 16.0 {
                if self.ground(k) > self.ground(best) {
                    best = k;
                }
                k += 2.0;
            }
            let g = self.ground(best);
            self.flatten(best - 4.0, best + 4.0, g, 8.0);
            self.guns.push(Gun { x: best, y: g, alive: true, cool: 1.5 + i as f32 * 0.4, burst: 0, aim: 2.4 });
        }
        self.wind = r.range(-2.0, 2.0);
        self.gust = 1.5;
    }

    /// Nachtsuche: bewaldetes Tal mit einer tiefen Klamm und einem Bergsee. Die Einsatzorte sind Verstecke,
    /// wer dort sitzt und welche Spuren hinführen, legt search.rs fest.
    fn search(&mut self, stage: u32, r: &mut Rng) {
        let st = stage.min(6) as f32;
        self.x1 = 690.0 + 40.0 * st;
        self.top = 150.0;
        self.water = 8.0;
        let (sd, end) = (self.seed, self.x1);
        // Klamm: Mitte und halbe Breite des Grunds, mit jeder Stufe enger; dahinter der See
        let gx = 318.0 + r.range(-14.0, 14.0);
        let gw = 27.0 - st;
        let tx = end - 212.0;
        self.fill(|x| {
            let hills = 43.0 + fbm(sd, x / 74.0) * 12.0 + noise(sd + 5, x / 13.0) * 1.0;
            let rise = smooth(end - 165.0, end - 20.0, x) * 26.0;
            let wall = (smooth(26.0, 0.0, x) + smooth(end - 26.0, end, x)) * 44.0;
            let d = (x - gx).abs();
            // Am Grund ein Fluss, auf beiden Seiten eine Kiesbank bis zur Wand
            let floor = 3.0 + 7.4 * smooth(gw - 18.0, gw - 13.0, d) + noise(sd + 6, x / 5.0) * 0.25;
            let h = lerp(hills + rise, floor, 1.0 - smooth(gw, gw + 15.0, d));
            lerp(h, 0.0, 1.0 - smooth(20.0, 74.0, (x - tx).abs())) + wall
        });
        let y = self.pad(74.0, 15.0, P_BASE | P_FUEL);
        self.start = (74.0, y);
        self.pad(lerp(gx + gw + 15.0, tx - 74.0, 0.55), 11.0, P_FUEL);

        let deep = stage >= 2;
        // Felsdächer: rechts erst ab Stufe 2, darunter wird es eng
        let by = 24.0 + r.range(0.0, 2.0);
        self.add(K_OVERHANG, gx - gw - 13.0, by, gx - gw + 6.0, by + 3.6);
        self.spots.push(Spot { x: gx - gw + 1.0, y: by + 3.6, r0: gx - gw - 5.0, r1: gx - gw + 5.0 });
        if deep {
            let cy = 26.0 + r.range(0.0, 3.0);
            self.add(K_OVERHANG, gx + gw - 6.5, cy, gx + gw + 13.0, cy + 4.0);
            for s in [-1.0, 1.0] {
                let x = gx + s * (gw - 2.0);
                let y = self.ground(x);
                self.spots.push(Spot { x, y, r0: x.min(x - s * 11.0), r1: x.max(x - s * 11.0) });
            }
            let t = 12.0 + r.range(0.0, 3.0);
            self.add(K_ROCK, tx - 6.0, -6.0, tx + 6.0, t);
            self.spots.push(Spot { x: tx, y: t, r0: tx - 5.0, r1: tx + 5.0 });
        }
        // Wald: Lichtungen zwischen einzelnen hohen Bäumen
        let wood = |w: &mut World, x: f32, r: &mut Rng| {
            let y = w.ground(x);
            w.flatten(x - 5.0, x + 5.0, y, 9.0);
            w.spots.push(Spot { x, y, r0: x - 6.0, r1: x + 6.0 });
            for s in [-1.0, 1.0] {
                if stage >= 2 || s > 0.0 {
                    let tx = x + s * r.range(14.0, 19.0);
                    let g = w.ground(tx);
                    w.add(K_TREE, tx - 0.9, g - 2.0, tx + 0.9, g + r.range(12.0, 15.0 + st));
                }
            }
        };
        wood(self, 142.0 + r.range(-6.0, 10.0), r);
        wood(self, 222.0 + r.range(-10.0, 12.0), r);
        // Hinter dem See: verlassene Hütte, dahinter der Hang zum Grat
        let hx = end - 122.0;
        let y = self.ground(hx + 4.0);
        self.flatten(hx - 6.0, hx + 24.0, y, 12.0);
        self.add(K_HUT, hx - 4.5, y - 1.0, hx + 4.5, y + 5.6);
        self.spots.push(Spot { x: hx + 13.0, y, r0: hx + 6.5, r1: hx + 20.0 });
        if deep {
            wood(self, end - 62.0 + r.range(-6.0, 6.0), r);
        }
        self.pick((2 + stage as usize / 2).min(5), r);
        // In der Klamm sitzt ab Stufe 2 immer jemand, sonst fehlte das Herzstück
        if deep && !self.spots.iter().any(|s| s.y < 13.0 && s.y > 9.0 && (s.x - gx).abs() < gw) {
            let s = if r.f() < 0.5 { -1.0 } else { 1.0 };
            let x = gx + s * (gw - 2.0);
            let y = self.ground(x);
            let near = (0..self.spots.len()).min_by(|a, b| (self.spots[*a].x - x).abs().total_cmp(&(self.spots[*b].x - x).abs())).unwrap_or(0);
            self.spots[near] = Spot { x, y, r0: x.min(x - s * 11.0), r1: x.max(x - s * 11.0) };
        }
        self.wind = r.range(1.2, 2.2) * if r.f() < 0.5 { -1.0 } else { 1.0 };
        self.gust = 1.0 + 0.3 * st;
    }

    /// Legt neue Tunnelhindernisse vor dem Spieler an und räumt hinter ihm auf.
    pub fn tunnel_extend(&mut self, x: f32) {
        let mut changed = false;
        while self.gen_x < x + 280.0 {
            let mut r = Rng::new(self.seed ^ self.gen_i.wrapping_mul(0x9E37));
            self.gen_i += 1;
            let g = self.gen_x;
            let d = smooth(100.0, 3000.0, g);
            let hw = r.range(1.6, 3.4);
            // engste Stelle der Röhre über der Hindernisbreite
            let (mut lo, mut hi) = (f32::MIN, f32::MAX);
            let mut k = g - hw - 5.0;
            while k <= g + hw + 5.0 {
                lo = lo.max(self.ground(k));
                hi = hi.min(self.ceiling(k));
                k += 1.0;
            }
            let open = lerp(17.0, 10.5, d).min(hi - lo - 1.0);
            let free = (hi - lo - open).max(1.0);
            let s = r.f();
            match r.next() % 5 {
                0 | 1 => {
                    self.solids.push(Solid::new(K_PILLAR, g - hw, lo - 30.0, g + hw, lo + free, s));
                }
                2 | 3 => {
                    self.solids.push(Solid::new(K_PILLAR, g - hw, hi - free, g + hw, hi + 30.0, s));
                }
                _ => {
                    let sway = (free * 0.5).min(4.5);
                    let c = lerp(lo + open / 2.0 + sway, hi - open / 2.0 - sway, 0.5);
                    let mut a = Solid::new(K_PISTON, g - 1.7, lo - 40.0, g + 1.7, c - open / 2.0 - 0.6, s);
                    let mut b = Solid::new(K_PISTON, g - 1.7, c + open / 2.0 + 0.6, g + 1.7, hi + 40.0, s);
                    let m = [0.0, sway, lerp(0.6, 1.15, d), s * 6.0];
                    a.mv = m;
                    b.mv = m;
                    self.solids.push(a);
                    self.solids.push(b);
                }
            }
            self.gen_x += lerp(66.0, 40.0, d) + r.range(0.0, 14.0);
            changed = true;
        }
        let n = self.solids.len();
        self.solids.retain(|s| s.x1 > x - 160.0);
        if changed || n != self.solids.len() {
            self.solids_version += 1;
        }
    }
}
