//! Kleine Mathe-Helfer. Alles f32 und ohne Plattform-Abhängigkeiten, damit zwei
//! Geräte im Koop-Modus bitgenau dasselbe rechnen.

pub fn clamp(v: f32, a: f32, b: f32) -> f32 {
    if v < a { a } else if v > b { b } else { v }
}
pub fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}
pub fn smooth(a: f32, b: f32, v: f32) -> f32 {
    let t = clamp((v - a) / (b - a), 0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}
pub fn approach(v: f32, target: f32, step: f32) -> f32 {
    if v < target { (v + step).min(target) } else { (v - step).max(target) }
}
pub fn len(x: f32, y: f32) -> f32 {
    (x * x + y * y).sqrt()
}

#[derive(Clone)]
pub struct Rng(pub u32);
impl Rng {
    pub fn new(seed: u32) -> Self {
        let mut r = Rng(seed.wrapping_mul(2654435761) ^ 0x9E37_79B9);
        if r.0 == 0 {
            r.0 = 1;
        }
        for _ in 0..4 {
            r.next();
        }
        r
    }
    pub fn next(&mut self) -> u32 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        self.0 = x;
        x
    }
    pub fn f(&mut self) -> f32 {
        (self.next() >> 8) as f32 / 16_777_216.0
    }
    pub fn range(&mut self, a: f32, b: f32) -> f32 {
        a + (b - a) * self.f()
    }
}

fn hash(seed: u32, i: i32) -> f32 {
    let mut h = seed ^ (i as u32).wrapping_mul(0x27d4_eb2d);
    h = (h ^ (h >> 15)).wrapping_mul(0x85eb_ca6b);
    h = (h ^ (h >> 13)).wrapping_mul(0xc2b2_ae35);
    h ^= h >> 16;
    (h >> 8) as f32 / 16_777_216.0 * 2.0 - 1.0
}
/// Glattes 1D-Rauschen in [-1, 1].
pub fn noise(seed: u32, x: f32) -> f32 {
    let i = x.floor();
    let t = x - i;
    let u = t * t * (3.0 - 2.0 * t);
    lerp(hash(seed, i as i32), hash(seed, i as i32 + 1), u)
}
pub fn fbm(seed: u32, x: f32) -> f32 {
    noise(seed, x) * 0.55 + noise(seed + 1, x * 2.1) * 0.28 + noise(seed + 2, x * 4.3) * 0.17
}
