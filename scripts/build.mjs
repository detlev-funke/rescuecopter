// Baut Simulation (Rust → WASM) und Oberfläche nach dist/.
//   --serve    danach lokal unter http://localhost:8080 ausliefern
//   --preview  Variante ohne Service Worker und Geräteverbindung (für eingebettete Vorschau)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const preview = process.argv.includes('--preview');
const out = join(root, preview ? 'dist/preview' : 'dist/web');
const T = 'wasm32-unknown-unknown';

execFileSync('cargo', ['build', '--release', '--lib', '--target', T], { cwd: join(root, 'sim'), stdio: 'inherit' });
await rm(out, { recursive: true, force: true });
await mkdir(join(out, 'fonts'), { recursive: true });
const wasm = join(root, `sim/target/${T}/release/sim.wasm`);
const sha = createHash('sha256').update(await readFile(wasm)).digest('hex').slice(0, 10);
let git = 'ohne-git';
try { const g = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim(); git = g('rev-parse', '--short', 'HEAD') + (g('status', '--porcelain') ? '+' : ''); } catch { /* Quelltext ohne Repository */ }
await esbuild.build({
  entryPoints: [join(root, 'src/main.ts')], outfile: join(out, 'app.js'), bundle: true, format: 'esm', minify: true, target: 'es2022',
  define: { PREVIEW: String(preview), BUILD: JSON.stringify(`${git}/${sha}`) }, legalComments: 'linked', logLevel: 'info',
  plugins: [{ name: 'wasm', setup(b) {
    b.onResolve({ filter: /sim\.wasm$/ }, () => ({ path: 'sim.wasm', namespace: 'wasm' }));
    b.onLoad({ filter: /.*/, namespace: 'wasm' }, () => ({ contents: 'export default "sim.wasm"' }));
  } }],
});
await cp(wasm, join(out, 'sim.wasm'));
await cp(join(root, 'src/style.css'), join(out, 'style.css'));
for (const w of [500, 700]) await cp(join(root, `node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-${w}-normal.woff2`), join(out, `fonts/bc-${w}.woff2`));
let html = await readFile(join(root, 'src/index.html'), 'utf8');
if (preview) html = html.replace(/<!--pwa-->[\s\S]*<!--\/pwa-->\n/, '');
await writeFile(join(out, 'index.html'), html);

if (!preview) {
  await cp(join(root, 'public'), out, { recursive: true });
  const files = (await readdir(out, { recursive: true, withFileTypes: true })).filter((f) => f.isFile())
    .map((f) => relative(out, join(f.parentPath, f.name)).replaceAll('\\', '/')).filter((f) => !f.endsWith('.txt')).sort();
  const sri = new Map();
  for (const f of files) sri.set(f, `sha256-${createHash('sha256').update(await readFile(join(out, f))).digest('base64')}`);
  const list = [['./', sri.get('index.html')], ...sri], hash = createHash('sha256').update(JSON.stringify(list));
  const sw = (await readFile(join(root, 'src/sw.js'), 'utf8')).replace('__VERSION__', hash.digest('hex').slice(0, 12)).replace('__FILES__', JSON.stringify(list));
  await writeFile(join(out, 'sw.js'), sw);
}
console.log('fertig:', relative(root, out));

if (process.argv.includes('--serve')) {
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
  createServer(async (q, r) => {
    const p = decodeURIComponent(new URL(q.url, 'http://x').pathname);
    if (p.includes('..')) { r.writeHead(400).end(); return; }
    try { const b = await readFile(join(out, p.endsWith('/') ? p + 'index.html' : p)); r.writeHead(200, { 'content-type': types[extname(p)] ?? types['.html'], 'cache-control': 'no-store' }).end(b); } catch { r.writeHead(404).end('nicht gefunden'); }
  }).listen(8080, () => console.log('http://localhost:8080'));
}
