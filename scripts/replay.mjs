// Spielt einen Fehlerbericht nach und druckt, was in den letzten 30 Sekunden geschah.
//   node scripts/replay.mjs bericht.json [daten.json] [--every 0.5] [--last 10] [--shot bild.jpg]
// Berichte aus der Vorschau bestehen aus zwei Teilen (reports/<id> und reports/<id>/parts/data), dann beide angeben.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import * as esbuild from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const { values: o, positionals } = parseArgs({ allowPositionals: true, options: { every: { type: 'string', default: '0.5' }, last: { type: 'string', default: '30' }, shot: { type: 'string' } } });
const parts = await Promise.all(positionals.map(async (p) => { const j = JSON.parse(await readFile(p, 'utf8')); return j.data ?? j; }));
const r = parts.find((p) => p.flight !== undefined), big = parts.find((p) => p.inputs !== undefined);
if (!r) throw new Error('Kein Bericht angegeben');
if (big) { r.shot = big.shot; if (r.flight) r.flight.inputs = big.inputs; }

const js = await esbuild.build({ stdin: { contents: "export * from './src/flight'; export { Sim, H, C, Ev, Phase, O_EV } from './src/sim';", resolveDir: root }, bundle: true, format: 'esm', write: false, target: 'es2022' });
const { Flight, Replay, Sim, H, C, Ev, Phase, O_EV, HZ } = await import(`data:text/javascript;base64,${Buffer.from(js.outputFiles[0].contents).toString('base64')}`);
const wasm = await readFile(join(root, 'sim/target/wasm32-unknown-unknown/release/sim.wasm'));
const sha = createHash('sha256').update(wasm).digest('hex').slice(0, 10);

console.log(`Bericht vom ${r.at}, Version ${r.build}`);
if (!r.build.endsWith(sha)) console.log(`ACHTUNG: Die Simulation hier ist ${sha}. Für ein exaktes Nachspielen den Stand ${r.build.split(/[+/]/)[0]} bauen.`);
console.log('Falsch lief:  ', r.wrong || '–'); console.log('Erwartet war: ', r.want || '–');
console.log('Gerät:', JSON.stringify(r.screen));
console.log('Bilder je Sekunde [Schritt, Bilder, längstes ms]:', JSON.stringify(r.frames));
if (r.errors.length) console.log('Skriptfehler:\n ', r.errors.join('\n  '));
if (o.shot && r.shot) { await writeFile(o.shot, Buffer.from(r.shot.split(',')[1], 'base64')); console.log('Bild:', o.shot); }
if (!r.flight) process.exit();

const f = await Flight.unpack(r.flight), sim = await Sim.load(wasm), p = new Replay(sim, f), name = (e, v) => Object.keys(e).find((k) => e[k] === v) ?? v;
console.log(`Flug: Mission ${f.mission}, Stufe ${f.stage}, Modus ${f.mode}, Zufall ${f.seed}, ${f.n} Schritte. Gemeldete Stelle: ${((r.flight.mark - f.n) / HZ).toFixed(1)} s`);
const step = Math.max(1, Math.round(Number(o.every) * HZ)), rel = (t) => ((t - f.n) / HZ).toFixed(2).padStart(7);
const two = sim.cur[H.helis] > 1;
let marked = false;
while (p.t < f.n) {
  const inp = f.at(p.t), t = p.t; p.step(); sim.interpolate(1);
  if (f.n - t > Number(o.last) * HZ) continue;
  if (!marked && p.t >= r.flight.mark) { marked = true; console.log('------- hier hat der Spieler markiert -------'); }
  for (let i = 0; i < sim.cur[H.events]; i++) { const e = O_EV + i * 4; console.log(`${rel(t)}  * ${name(Ev, sim.cur[e])} bei ${sim.cur[e + 1].toFixed(1)}/${sim.cur[e + 2].toFixed(1)} Wert ${sim.cur[e + 3]}`); }
  if (t % step) continue;
  for (let h = 0; h < (two ? 2 : 1); h++) {
    const g = (k, d = 1) => sim.heli(h, C[k]).toFixed(d), q = inp[h];
    console.log(`${rel(t)} ${two ? `H${h} ` : ''}${name(Phase, sim.cur[H.phase])} x ${g('x')} y ${g('y')} vx ${g('vx')} vy ${g('vy')} Neig ${g('th', 2)} | Schub ${q.col}/255 (Schweben ${(sim.heli(h, C.hover) * 255) | 0}) Steuer ${q.cyc} Winde ${q.aux} Tasten ${q.btn} | Rotor ${g('n', 2)} Sprit ${g('fuel', 2)} Zelle ${g('health', 2)} Boden ${g('agl')} Seil ${g('rope')} Haken ${g('hang', 0)} Kabine ${g('cabin', 0)} Kontakt ${g('contacts', 0)} | Wind ${sim.cur[H.wind].toFixed(1)} Punkte ${sim.cur[H.score]} Leben ${sim.cur[H.lives]}`);
  }
}
const ok = sim.checksum() === r.flight.sum;
console.log(ok ? 'Prüfsumme stimmt: exakt derselbe Flug.' : 'Prüfsumme weicht ab: Diese Simulation rechnet anders als die des Berichts.');
