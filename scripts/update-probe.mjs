// Spielt ein echtes Update durch: installiert die Version aus release/, bietet ihr über ein nachgebautes GitHub die aus
// release-probe/ (99.0.0) an und wartet, bis sich das Programm selbst ausgetauscht hat und wieder läuft.
// Nur für die CI, denn es installiert und beendet das Grafiktool auf diesem Rechner. Aufruf ohne Angaben unter Windows oder macOS.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, promises as fs, readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { starteGithub } from '../test/kern/github.ts';

if (!process.env.CI) throw new Error('Nur für die CI: Das Skript installiert das Grafiktool und beendet laufende Fassungen.');
const windows = process.platform === 'win32';
const NEU = '99.0.0';
const BASIS = 'http://127.0.0.1:8090';
const alt = JSON.parse(readFileSync('package.json', 'utf8')).version;
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'update-probe-'));
const github = await starteGithub();
const warte = (ms) => new Promise((ok) => setTimeout(ok, ms));

const datei = (ordner, endung) => {
  const name = readdirSync(ordner).find((n) => n.endsWith(endung));
  if (!name) throw new Error(`In ${ordner} fehlt eine Datei mit der Endung ${endung}: ${readdirSync(ordner).join(', ')}`);
  return path.resolve(ordner, name);
};
const version = async () => (await fetch(`${BASIS}/api/info`, { signal: AbortSignal.timeout(2000) }).then((r) => r.json(), () => null))?.version ?? null;
async function bis(soll, sekunden) {
  for (const ende = Date.now() + sekunden * 1000; Date.now() < ende; await warte(250)) if ((await version()) === soll) return;
  throw new Error(`Nach ${sekunden} Sekunden läuft nicht ${soll ?? 'nichts'}, sondern ${await version()}.`);
}
async function api(methode, pfad, koerper, soll = 200) {
  const r = await fetch(`${BASIS}/api/${pfad}`, { method: methode, body: koerper && JSON.stringify(koerper) });
  const text = await r.text();
  if (r.status !== soll) throw new Error(`${pfad}: ${r.status} statt ${soll}: ${text}`);
}
function beende() {
  try {
    if (windows) execFileSync('taskkill', ['/F', '/IM', 'Offline-Grafiktool.exe'], { stdio: 'ignore' });
    else execFileSync('pkill', ['-f', 'Offline-Grafiktool.app/Contents/MacOS']);
  } catch {
    // Es lief keins mehr.
  }
}

async function probe(name, programm, endung) {
  github.setze(path.basename(datei('release-probe', endung)), readFileSync(datei('release-probe', endung)));
  const env = { ...process.env, GRAFIKTOOL_UPDATES: github.url, GRAFIKTOOL_PORT: '8090', GRAFIKTOOL_DATEN: path.join(temp, name) };
  // Neu gestartet wird das Programm vom System und nicht von hier. Am Mac bekommt es den Ordner sonst nicht mit und fragt nach „Dokumente“.
  if (!windows) execFileSync('launchctl', ['setenv', 'GRAFIKTOOL_DATEN', env.GRAFIKTOOL_DATEN]);
  spawn(programm, [], { env, detached: true, stdio: 'inherit' }).unref();
  await bis(alt, 90);
  await api('PUT', 'updates', { automatisch: false });
  await api('POST', 'updates/suchen');
  await api('POST', 'sendung/zeigen', { vorlage: 'bauchbinde' });
  await api('POST', 'updates/installieren', undefined, 400);
  await api('POST', 'sendung/aus');
  await api('POST', 'updates/installieren');
  const start = Date.now();
  await bis(NEU, 180);
  console.log(`${name}: Nach ${Math.round((Date.now() - start) / 1000)} Sekunden läuft ${NEU}.`);
  // Die Einstellungen überleben das Update. Der Windows-Installer startet das Programm ohne den Ordner dieser Probe, dort lässt sich das nicht sehen.
  if (name !== 'installiert' && (await fetch(`${BASIS}/api/updates`).then((r) => r.json())).automatisch !== false) throw new Error('Nach dem Update fehlen die Einstellungen.');
  beende();
  await bis(null, 30);
}

try {
  if (windows) {
    execFileSync(datei('release', 'Windows-Installer.exe'), ['/S']);
    const orte = readdirSync(path.join(process.env.LOCALAPPDATA, 'Programs')).map((n) => path.join(process.env.LOCALAPPDATA, 'Programs', n, 'Offline-Grafiktool.exe'));
    await probe('installiert', orte.find((o) => existsSync(o)), 'Windows-Installer.exe');

    const stick = path.join(temp, 'stick');
    await fs.mkdir(stick);
    const lose = path.join(stick, path.basename(datei('release', 'Windows-ohne-Installation.exe')));
    await fs.copyFile(datei('release', 'Windows-ohne-Installation.exe'), lose);
    await probe('ohne-installation', lose, 'Windows-ohne-Installation.exe');
    const da = readdirSync(stick);
    if (da.length !== 2 || !da.some((n) => n.includes(NEU))) throw new Error(`Neben der alten Datei sollte die neue liegen: ${da.join(', ')}`);
  } else {
    const endung = `macOS-${process.arch}.dmg`;
    const abbild = path.join(temp, 'abbild');
    await fs.mkdir(abbild);
    execFileSync('hdiutil', ['attach', datei('release', endung), '-nobrowse', '-readonly', '-mountpoint', abbild]);
    execFileSync('ditto', [path.join(abbild, 'Offline-Grafiktool.app'), '/Applications/Offline-Grafiktool.app']);
    execFileSync('hdiutil', ['detach', abbild, '-force']);
    await probe('mac', '/Applications/Offline-Grafiktool.app/Contents/MacOS/Offline-Grafiktool', endung);
    const reste = readdirSync('/Applications').filter((n) => n.includes('Grafiktool'));
    if (reste.length !== 1) throw new Error(`Im Ordner „Programme“ sind Reste: ${reste.join(', ')}`);
  }
  console.log('Update-Probe bestanden.');
} finally {
  beende();
  await github.stoppen();
}
process.exit(0);
