# Rescuecopter

Rettungshubschrauber-Geschicklichkeitsspiel fürs Handy. 2D-Flug mit echter Physik in einer 3D-Landschaft,
läuft im Browser und als installierte App auch ohne Internet (PWA, WebGL2, WASM).

## Spielen

- **Schub:** Hebel links, stufenlos. Er bleibt stehen, wo du ihn loslässt. Der gelbe Pfeil zeigt den Schub zum Schweben.
- **Neigen:** rechts, wahlweise Tasten oder analoger Regler (Einstellungen).
- **Seil:** aus- und einfahren. Wer am Haken hängt, wird beim Einholen an Bord gezogen.
- **Tastatur:** W/S oder ↑/↓ Schub, A/D oder ←/→ neigen, Leertaste/Enter Seil, Q/J Kampfjets, Esc Pause.

| Mission | Worum es geht |
| --- | --- |
| Bergsee | Einstieg mit Tipps: Inseln und Felsnadeln |
| Häuserschlucht | Dächer, Gerüste, Straßenschluchten, Kräne |
| Mount Everest | dünne Luft, Böen, Eistürme |
| Tunnel | endlos, die Feuerwalze kommt von hinten |
| Kommando | Team absetzen, Flak umfliegen, Kampfjets rufen, Geiseln heimbringen |

Zu zweit: zwei Hubschrauber, Pilot und Sanitäter oder Pilot und Winde, an einem Gerät oder mit zwei Handys.
Zwei Handys verbinden sich direkt per WLAN/Hotspot (WebRTC, Kopplung über QR-Code). Bluetooth zwischen zwei
Handys können Browser nicht.

## Entwickeln

Benötigt Node 22+ und Rust über rustup. Version und WASM-Ziel stehen in `rust-toolchain.toml`.

```sh
npm install
npm run dev     # baut und liefert unter http://localhost:8080 aus
npm run build   # fertiges Spiel nach dist/web (beliebiger statischer HTTPS-Webspace genügt)
npm run check   # TypeScript prüfen
npm test        # Physik- und Spieltests, ein Autopilot fliegt die Stufen durch
```

- `sim/` – Physik und Spielregeln in Rust, fester 60-Hz-Takt, deterministisch, ohne Abhängigkeiten.
  `heli.rs` enthält Turbine, Rotor, Auftrieb und Seil, `world.rs` die Level, `game.rs` die Regeln.
- `src/gfx/` – Darstellung mit Three.js. Alle Modelle und Oberflächen entstehen im Code.
- `src/sim.ts` – Brücke zur Simulation. Die Offsets müssen zu `sim/src/lib.rs` passen.
- `src/net.ts` – Koop über zwei Geräte: Es werden nur Eingaben übertragen, beide Seiten rechnen dasselbe Spiel.

## Flüssig bleiben

Shader übersetzen, Texturen und Puffer anlegen kostet auf dem Handy sofort sichtbare Hänger. Darum entsteht alles beim Laden
(`View.compile()` und `View.warm()`), im Flug wird nur noch gezeichnet und in vorhandene Puffer geschrieben. Für neue Effekte heißt das:

- Alles beim Laden in die Szene hängen, dann mit `visible`, `count` oder `setDrawRange` steuern. Auflösung und Güte ändern keine Shader (`uTier`).
- Lichter nie hinzufügen, entfernen oder unsichtbar schalten, nur `intensity = 0`: Ihre Zahl steckt in jedem beleuchteten Shader.
- Materialien aus `plain()`, `glow()`, `rockMaterial()`, `keep()` teilen sich alle: vor dem Verändern `clone()`. Ein Material nicht zugleich für `Mesh` und `InstancedMesh`.
- Schattenwerfer bekommen ihr Tiefenmaterial aus `src/gfx/shadow.ts` (`assignDepth`, `casterDepth`).

„Auto“ beginnt am Handy auf Stufe 1, am Rechner auf 2. Im Flug ändert sich nur die Auflösung (`src/gfx/governor.ts`), die Stufe erst beim nächsten Level.

## Veröffentlichen

`.github/workflows/pages.yml` prüft, testet und baut bei jedem Push. Von `main` aus landet das Spiel danach auf GitHub Pages:
<https://detlev-funke.github.io/rescuecopter/>. Einmalig nötig: Settings → Pages → Source „GitHub Actions“.
Die Seite ist öffentlich. Für ein privates Repository verlangt GitHub dafür einen Bezahltarif (Pro oder höher).

Installierte Apps prüfen beim Start, beim Zurückkehren, im Menü und sobald wieder Netz da ist, ob es eine neue Version gibt.
Sie wird im Hintergrund geladen, jede Datei mit Prüfsumme, und im Menü angeboten („Neue Version, jetzt laden“).
Ein laufender Flug wird nie unterbrochen. Code: `src/update.ts` und `src/sw.js`.

## Fehler melden

Der Käfer-Knopf im Flug (auch in Pause und Menü) hält das Spiel an, zeigt die letzten 30 Sekunden zum Zurückspulen
und fragt: Was lief falsch? Was hätte passieren sollen? In der Claude-Vorschau landet der Bericht in der Datenbank der
Seite und als Kommentar bei Claude, in der installierten App wird er als Datei geteilt oder heruntergeladen.

Die Simulation ist deterministisch. Der Bericht enthält darum nur Startwerte und Eingaben des ganzen Flugs, dazu
Berührungen, Bildraten, Skriptfehler, Gerätedaten und ein Bild. Nachspielen:

```sh
node scripts/replay.mjs bericht.txt --last 10 --every 0.25 --shot bild.jpg
```

- Vorschau-Berichte: `reports/<id>` (Text, Gerät) und `reports/<id>/parts/data` (Eingaben, Bild) speichern und beide Dateien angeben.
- `build` im Bericht nennt Commit und Prüfsumme der Simulation. Exakt ist das Nachspielen nur mit genau diesem Stand.
- Ansehen im Spiel: in der Konsole `rescuecopter.reporter.load(bericht.flight)`.
- Aufzeichnung und Rückspulen: `src/flight.ts`, Oberfläche und Versand: `src/report.ts`.

Schrift: Barlow Condensed (SIL Open Font License 1.1).
