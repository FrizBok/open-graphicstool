// Zwei Grafiktools mit echten Seiten: OBS und Bedienung am Haupt-PC, HDMI und Bedienung am Notfall-PC, dazwischen ein Kabel.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { Browser, BrowserContext, Page } from 'playwright';
import { MAZ_ID, mazPosition } from '../../src/kern/maz.ts';
import type { ZustandNachricht } from '../../src/kern/typen.ts';
import { steckeKabel, tempOrdner, WURZEL } from '../kern/hilfen.ts';
import { befehl, bis, offlineBrowser, starteServer, warte, type Server } from './hilfen.ts';

/** Die Uhr des Notfall-PCs geht vor. */
const UHR = 40_000;
const FALSCHE_UHR = `--import=data:text/javascript,${encodeURIComponent(`const j=Date.now;Date.now=()=>j()+${UHR}`)}`;

let regie: Server;
let ersatz: Server;
let kabel: Awaited<ReturnType<typeof steckeKabel>>;
let browser: Browser;
let kontext: (v?: { width: number; height: number }) => Promise<BrowserContext>;
let t: Awaited<ReturnType<typeof tempOrdner>>;
/** OBS erreicht den Haupt-PC über das Kabel, und der Notfall-PC auch. */
let obs: Page;
let hdmi: Page;
let bedienungRegie: Page;
let bedienungErsatz: Page;
let video = '';
const fehler: string[] = [];

before(async () => {
  t = await tempOrdner();
  const starte = (name: string, umgebung?: Record<string, string>) => starteServer(path.join(t.pfad, name), ['--name', name, '--einstellungen', path.join(t.pfad, `${name}.json`)], umgebung);
  regie = await starte('Regie');
  ersatz = await starte('Ersatz', { NODE_OPTIONS: FALSCHE_UHR });
  kabel = await steckeKabel(regie.port);
  ({ browser, kontext } = await offlineBrowser(['--autoplay-policy=no-user-gesture-required']));
  const film = await fs.readFile(path.join(WURZEL, 'test', 'daten', 'maz.webm'));
  const r = await fetch(`${regie.url}/api/produktionen/Beispiel-Produktion/videos?name=film.webm`, { method: 'POST', body: film });
  video = ((await r.json()) as { pfad: string }).pfad;
  obs = await oeffne(`http://127.0.0.1:${kabel.port}/ausgabe`);
  hdmi = await oeffne(`${ersatz.url}/ausgabe?fenster=schwarz`);
  bedienungRegie = await oeffne(regie.url, { width: 1440, height: 900 });
  bedienungErsatz = await oeffne(ersatz.url, { width: 1440, height: 900 });
});
after(async () => {
  await browser?.close();
  await kabel?.weg();
  await regie?.stoppen();
  await ersatz?.stoppen();
  await t?.weg();
});

async function oeffne(adresse: string, groesse?: { width: number; height: number }): Promise<Page> {
  const seite = await (await kontext(groesse)).newPage();
  seite.on('pageerror', (e) => fehler.push(e.message));
  await seite.goto(adresse);
  return seite;
}
const zustand = async (s: Server) => (await (await fetch(`${s.url}/api/zustand`)).json()) as ZustandNachricht;
const ebenen = (seite: Page) => seite.locator('.ebene').count();
const steht = (seite: Page, text: string | RegExp) => seite.getByText(text).first().waitFor({ timeout: 10_000 });
/** Text aller Grafiken, die in dieser Ausgabe zu sehen sind. */
const zuSehen = async (seite: Page) => (await Promise.all(seite.frames().slice(1).map((f) => f.evaluate(() => document.body.innerText)))).join(' ');

test('einrichten: am zweiten PC die Adresse eintragen, danach läuft er mit und zeigt auf seinen Ausgaben nichts', async () => {
  await befehl(regie, '/api/sendung/zeigen', { vorlage: 'bauchbinde', daten: { name: 'Dr. Weber' } });
  await bedienungErsatz.getByRole('button', { name: 'Beispiel-Produktion' }).click();
  await bedienungErsatz.getByRole('button', { name: /^Notfall-PC/ }).click();
  await bedienungErsatz.getByLabel('Adresse des Haupt-PCs').fill('127.0.0.1:1');
  await bedienungErsatz.getByRole('button', { name: 'Als Notfall-PC mitlaufen' }).click();
  await steht(bedienungErsatz, /antwortet kein Grafiktool/);
  await bedienungErsatz.getByLabel('Adresse des Haupt-PCs').fill(`127.0.0.1:${kabel.port}`);
  await bedienungErsatz.getByRole('button', { name: 'Als Notfall-PC mitlaufen' }).click();
  await steht(bedienungErsatz, 'Dieser PC läuft als Notfall-PC mit');
  await steht(bedienungErsatz, /vollständig kopiert/);
  await steht(bedienungErsatz, 'Beispiel-Produktion: Dr. Weber');
  assert.equal(await bedienungErsatz.getByRole('tab', { name: 'Live' }).count(), 0, 'hier lässt sich nichts bedienen');
  const monitor = bedienungErsatz.frames().find((f) => f.url().includes('vorschau'))!;
  await bis(async () => (await monitor.locator('.ebene').count()) === 1);
  assert.equal(await ebenen(hdmi), 0, 'HDMI am Notfall-PC bleibt leer');
  assert.equal(await ebenen(obs), 1);
});

test('Ausfall ohne Abmeldung: Knopf drücken, OBS wechselt von selbst, Text und Video laufen an derselben Stelle weiter', async () => {
  await befehl(regie, '/api/sendung/zeigen', { vorlage: MAZ_ID, daten: { video, ende: 'schleife' } });
  await bis(async () => (await zustand(ersatz)).ebenen.length === 2);
  kabel.ziehe();
  await steht(bedienungErsatz, '„Regie“ antwortet nicht');
  await steht(bedienungRegie, 'Notfall-PC fehlt');
  await warte(2500);
  assert.equal(new URL(obs.url()).port, String(kabel.port), 'solange niemand übernimmt, bleibt OBS, wo es ist');
  assert.equal(await ebenen(obs), 2, 'und die Grafiken bleiben stehen');

  await bedienungErsatz.getByRole('button', { name: /^Übernehmen/ }).click();
  await bis(() => new URL(obs.url()).port === String(ersatz.port), 8000);
  await bis(async () => (await ebenen(obs)) === 2 && (await ebenen(hdmi)) === 2);
  await bis(async () => /Dr\. Weber/.test(await zuSehen(obs)));
  await bedienungErsatz.getByRole('tab', { name: 'Live' }).waitFor();

  await warte(1500);
  const m = (await zustand(ersatz)).ebenen.find((e) => e.maz)!.maz!;
  const vomNotfallPc = obs.frames().find((f) => f.url().includes('%40maz'))!;
  const film = await vomNotfallPc.evaluate(() => ({ stelle: document.querySelector('video')!.currentTime * 1000, jetzt: Date.now() }));
  const ab = film.stelle - mazPosition(m, true, film.jetzt + UHR);
  assert.ok(Math.abs(ab - Math.round(ab / m.dauer) * m.dauer) < 150, `das Video läuft an der richtigen Stelle weiter (${Math.round(ab)} ms)`);
});

test('der Haupt-PC ist wieder da: beide senden, beide sagen es, ein Klick klärt es', async () => {
  kabel.stecke();
  for (const seite of [bedienungErsatz, bedienungRegie]) await steht(seite, /Beide PCs senden gerade/);
  assert.equal(await ebenen(obs), 2, 'OBS bleibt bei dem PC, der übernommen hat');
  await bedienungRegie.getByRole('button', { name: '„Ersatz“', exact: true }).click();
  await steht(bedienungRegie, 'Dieser PC läuft als Notfall-PC mit');
  await bis(async () => (await bedienungErsatz.getByText(/Beide PCs senden gerade/).count()) === 0);
  assert.deepEqual([(await zustand(regie)).rolle, (await zustand(ersatz)).rolle], ['reserve', 'haupt']);
});

test('zurück im laufenden Betrieb: erst nach Rückfrage, OBS wechselt mit, HDMI am anderen PC wird dunkel', async () => {
  await steht(bedienungRegie, /vollständig kopiert/);
  await bedienungRegie.getByRole('button', { name: /^Übernehmen/ }).click();
  await steht(bedienungRegie, /sendet gerade und antwortet/);
  assert.equal((await zustand(regie)).rolle, 'reserve');
  await bedienungRegie.getByRole('dialog').getByRole('button', { name: 'Übernehmen' }).click();
  await bis(() => new URL(obs.url()).port !== String(ersatz.port));
  await bis(async () => (await ebenen(obs)) === 2 && (await ebenen(hdmi)) === 0);
  await steht(bedienungErsatz, 'Dieser PC läuft als Notfall-PC mit');
  await befehl(regie, '/api/sendung/aus');
  await bis(async () => (await ebenen(obs)) === 0);
  assert.deepEqual(fehler, []);
});
