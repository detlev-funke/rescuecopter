//! Profi-Steuerung: Der Stick gibt eine Drehrate vor statt eines Winkels, die Blickrichtung liegt auf den Pedalen.
//! Das Kennzeichen steckt in jeder Eingabe (BTN_PRO), so gilt es je Spieler und auch beim Nachspielen eines Berichts.
use crate::heli::*;
use crate::math::*;

/// Größte Kipprate in rad/s bei vollem Ausschlag
const RATE: f32 = 1.25;
/// Größte Drehrate der Pedale: 2 = halbe Drehung je Sekunde
const PEDAL: f32 = 2.0;

impl Heli {
    /// Drehmoment des Sticks je Trägheit. Losgelassen bleibt die Neigung fast stehen: Nur der Fahrtwind hebt die Nase
    /// (die vorlaufende Blattseite trägt mehr), und der Rumpf pendelt sehr langsam unter den Rotor zurück.
    pub(crate) fn stick(&self, cyc: f32, ax: f32, auth: f32) -> f32 {
        let c = clamp(cyc, -1.0, 1.0);
        // Um die Mitte feinfühlig, außen kräftig
        let push = c * (0.5 + 0.5 * c * c) * RATE;
        // Über 50 Grad schlüge der Mast an: weiter kippen geht nicht, zurück immer
        let stop = 1.0 - smooth(0.7, 1.0, self.th * c.signum());
        let want = push * stop - 0.0055 * ax - 0.14 * self.th;
        ((want - self.om) * 6.0) * auth - self.om * 0.6
    }

    /// Pedale. Mehr Leistung schiebt die Nase in eine Richtung, weniger in die andere; der Heckrotor gleicht das erst
    /// nach einem Moment aus. Ab etwa 30 km/h richtet das Leitwerk die Nase in den Fahrtwind.
    pub(crate) fn pedals(&mut self, ped: f32, ax: f32, dt: f32) {
        self.trim += (self.power - self.trim) * dt / 0.7;
        if self.contacts > 0 {
            self.yaw_v = 0.0;
            return;
        }
        let tail = 0.25 + 0.75 * self.dmg.tail;
        let side = ((1.0 - self.yaw) * core::f32::consts::FRAC_PI_2).sin();
        let fin = ax.signum() * smooth(6.0, 18.0, ax.abs()) * (0.35 + 1.5 * side);
        let want = clamp(ped, -1.0, 1.0) * PEDAL * tail - (self.power - self.trim) * 1.3 + fin;
        self.yaw_v += (want - self.yaw_v) * (dt * 7.0).min(1.0);
        let y = self.yaw + self.yaw_v * dt;
        self.yaw = clamp(y, -1.0, 1.0);
        if self.yaw != y {
            self.yaw_v = 0.0;
        }
        if self.yaw.abs() > 0.1 {
            self.dir = self.yaw.signum();
        }
    }

    /// Quer oder rückwärts zum Fahrtwind bremst der Rumpf stärker
    pub(crate) fn broadside(&self, ax: f32) -> f32 {
        let along = self.yaw * ax.signum();
        1.0 + 0.25 * (1.0 - along) + 0.6 * (1.0 - along * along)
    }
}
