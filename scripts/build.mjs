// Baut Hauptprozess, reinen Server, Bedienoberfläche und Ausgabeseite nach dist/.
import { build } from 'esbuild';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { lizenzen } from './lizenzen.mjs';

const wurzel = path.resolve(import.meta.dirname, '..');
const dist = path.join(wurzel, 'dist');
const oberflaeche = path.join(dist, 'oberflaeche');
const paket = JSON.parse(await fs.readFile(path.join(wurzel, 'package.json'), 'utf8'));

await fs.rm(dist, { recursive: true, force: true });
await fs.mkdir(oberflaeche, { recursive: true });

const gemeinsam = { bundle: true, logLevel: 'warning', legalComments: 'none', metafile: true, define: { __VERSION__: JSON.stringify(paket.version) } };
const node = { ...gemeinsam, platform: 'node', target: 'node22', format: 'cjs', sourcemap: 'linked', external: ['electron', 'koffi', 'bufferutil', 'utf-8-validate'] };
const browser = { ...gemeinsam, platform: 'browser', target: ['chrome103'], format: 'iife', minify: true, sourcemap: 'linked' };

const teile = await Promise.all([
  build({ ...node, entryPoints: [path.join(wurzel, 'src/main/main.ts')], outfile: path.join(dist, 'main.cjs') }),
  build({ ...node, entryPoints: [path.join(wurzel, 'src/main/ndi/worker.ts')], outfile: path.join(dist, 'ndi-worker.cjs') }),
  build({ ...node, entryPoints: [path.join(wurzel, 'src/main/sdi/worker.ts')], outfile: path.join(dist, 'sdi-worker.cjs') }),
  build({ ...node, entryPoints: [path.join(wurzel, 'src/main/ton-bruecke.ts')], outfile: path.join(dist, 'ton-bruecke.cjs') }),
  build({ ...node, entryPoints: [path.join(wurzel, 'src/start-server.ts')], outfile: path.join(dist, 'server.cjs') }),
  build({ ...browser, entryPoints: [path.join(wurzel, 'src/ui/bedienung.tsx')], outfile: path.join(oberflaeche, 'bedienung.js'), jsx: 'automatic', jsxImportSource: 'preact' }),
  build({ ...browser, entryPoints: [path.join(wurzel, 'src/ausgabe/ausgabe.ts')], outfile: path.join(oberflaeche, 'ausgabe.js') }),
  build({ ...browser, entryPoints: [path.join(wurzel, 'src/ausgabe/maz.ts')], outfile: path.join(oberflaeche, 'maz.js') }),
]);

for (const [von, nach] of [
  ['src/ui/bedienung.html', 'bedienung.html'],
  ['src/ui/bedienung.css', 'bedienung.css'],
  ['src/ui/logo.png', 'logo.png'],
  ['src/ausgabe/ausgabe.html', 'ausgabe.html'],
  ['src/ausgabe/maz.html', 'maz.html'],
]) {
  await fs.copyFile(path.join(wurzel, von), path.join(oberflaeche, nach));
}
await fs.writeFile(path.join(oberflaeche, 'lizenzen.txt'), await lizenzen(wurzel, teile.flatMap((t) => Object.keys(t.metafile.inputs)), ['koffi']));
await fs.cp(path.join(wurzel, 'src/ui/schrift'), path.join(oberflaeche, 'schrift'), { recursive: true });

// Beigaben für neue Vorlagen: Beschreibung des Formats, Schriften, die Seite für Videos und die Grafiken der Produktionsarten.
const beigaben = path.join(dist, 'beigaben');
await fs.mkdir(beigaben);
await fs.copyFile(path.join(wurzel, 'docs/vorlagenformat.md'), path.join(beigaben, 'vorlagenformat.md'));
await fs.cp(path.join(wurzel, 'vorlagen-beispiele/bauchbinde/schrift'), path.join(beigaben, 'schrift'), { recursive: true });
await fs.cp(path.join(wurzel, 'src/beigaben/video'), path.join(beigaben, 'video'), { recursive: true });
await fs.cp(path.join(wurzel, 'vorlagen-arten'), path.join(beigaben, 'arten'), { recursive: true });

// Das Companion-Modul entsteht mit „npm run companion“. Ohne es läuft alles, nur der Download fehlt in der Oberfläche.
const modul = path.join(wurzel, 'companion-modul');
const { version } = JSON.parse(await fs.readFile(path.join(modul, 'package.json'), 'utf8'));
const mitModul = await fs.copyFile(path.join(modul, `offline-grafiktool-${version}.tgz`), path.join(oberflaeche, 'companion-modul.tgz')).then(
  () => true,
  () => false,
);
console.log(`Gebaut: dist/ (Version ${paket.version}, ${mitModul ? 'mit' : 'ohne'} Companion-Modul)`);
