# Rescuecopter

Rettungshubschrauber-Geschicklichkeitsspiel fürs Handy. 2D-Flug mit echter Physik in einer 3D-Landschaft,
läuft im Browser und als installierte App auch ohne Internet (PWA, WebGL2, WASM).

## Spielen

- **Schub:** Hebel links, stufenlos. Er bleibt stehen, wo du ihn loslässt. Der gelbe Pfeil zeigt den Schub zum Schweben.
- **Neigen:** rechts, wahlweise Tasten oder analoger Regler (Einstellungen).
- **Profi-Steuerung** (Einstellungen): Der Stick rechts gibt eine Drehrate vor, die Neigung bleibt stehen, bis man gegensteuert. Den Schubhebel seitlich ziehen tritt die Pedale; ruckartiger Schub dreht die Nase mit, ab etwa 30 km/h hält das Leitwerk sie im Fahrtwind.
- **Seil:** aus- und einfahren. Wer am Haken hängt, wird beim Einholen an Bord gezogen.
- **Licht:** schaltet den Suchscheinwerfer. Er zielt von selbst: im Flug voraus, im Schweben schwenkt er und hält fest, was er streift. Zu zweit zielt mit links/rechts, wer an der Winde das Seil eingeholt hat oder als Sanitäter an Bord sitzt.
- **Tastatur:** W/S oder ↑/↓ Schub, A/D oder ←/→ neigen, Leertaste/Enter Seil, L/K Licht, Q/J Kampfjets, Esc Pause.

| Mission | Worum es geht |
| --- | --- |
| Bergsee | Einstieg mit Tipps: Inseln und Felsnadeln |
| Häuserschlucht | Dächer, Gerüste, Straßenschluchten, Kräne |
| Mount Everest | dünne Luft, Böen, Eistürme |
| Tunnel | endlos, die Feuerwalze kommt von hinten |
| Kommando | Team absetzen, Flak umfliegen, Kampfjets rufen, Geiseln heimbringen. Ohne Licht entdeckt dich die Flak später |
| Nachtsuche | Vermisste im dunklen Tal: Spuren folgen, Leute anleuchten, dann per Seil holen, bevor der Sturm da ist |

Anecken kostet, beendet den Flug aber nicht gleich: Kufen, Rotorblätter, Heckrotor, Triebwerk und Zelle nehmen einzeln
Schaden und wirken sich aufs Fliegen aus. Am Tankplatz wird ausgebessert. Brennt das Triebwerk, bleiben 22 Sekunden zum Landen;
ohne Triebwerk trägt die Autorotation, wenn man erst kurz vor dem Boden zieht.

Zu zweit: zwei Hubschrauber, Pilot und Sanitäter oder Pilot und Winde, an einem Gerät oder mit zwei Handys.
Zwei Handys verbinden sich direkt per WLAN/Hotspot (WebRTC, Kopplung über QR-Code). Bluetooth zwischen zwei
Handys können Browser nicht.

Die Einsätze hängen lose zusammen: Station Kaltenjoch, eine Warn-App und die Frage, was ihr Grün bedeutet. Fliegen darf man
immer alles, die Handlung schlägt nur den nächsten Einsatz vor. Texte: `src/story.ts`, Auslöser der Funksprüche: `src/radio.ts`,
Einweisung und Auswertung: `src/briefing.ts`. Ab Stufe 2 gibt es Notfälle mit Frist, eine Störung je Stufe und drei Ziele
(`sim/src/drama.rs`). Das kostet höchstens Punkte, nie einen Hubschrauber.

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
  `heli.rs` enthält Turbine, Rotor, Auftrieb und Seil, `pro.rs` die Profi-Steuerung, `damage.rs` Stöße und Schäden, `world.rs` die Level, `game.rs` die Regeln, `drama.rs` Fristen und Störungen,
  `search.rs` Scheinwerfer und Nachtsuche.
  Vom Startwert formen die unteren 16 Bit das Gelände, die oberen wählen nur die Störung.
- `src/gfx/` – Darstellung mit Three.js. Alle Modelle und Oberflächen entstehen im Code.
- `src/audio.ts` – alle Klänge live erzeugt, je Gruppe ein Regler. Ein neues Ereignis ist eine Zeile in der Tabelle `FX`.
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
