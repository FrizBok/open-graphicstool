// Ende-zu-Ende: neue Vorlagen holen, von Claude, aus eigenen HTML-Seiten und aus Videos.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import type { Browser, BrowserContext, Page } from 'playwright';
import type { ZustandNachricht } from '../../src/kern/typen.ts';
import { netzwerkAdressen } from '../../src/kern/server.ts';
import { WURZEL, tempOrdner } from '../kern/hilfen.ts';
import { befehl, bis, deckkraft, offlineBrowser, starteServer, type Server } from './hilfen.ts';

let server: Server;
let browser: Browser;
let kontext: (v?: { width: number; height: number }) => Promise<BrowserContext>;
let nachAussen: string[];
let t: Awaited<ReturnType<typeof tempOrdner>>;
let ui: Page;
let fehler: string[];
let ordner: string;

const stand = async () => (await (await fetch(server.url + '/api/zustand')).json()) as ZustandNachricht;
const vorlage = async (name: string) => (await stand()).produktion!.vorlagen.find((v) => v.vorlage?.name === name);
/** Bild der großen Vorschau in der Mitte. */
const mitte = () => ui.frameLocator('.mitte iframe');
const seiteMit = (felder: object[], koerper: string, rest: object = {}) =>
  `<!DOCTYPE html>\n<html lang="de">\n<head>\n<meta charset="utf-8">\n<script type="application/json" id="vorlage">\n${JSON.stringify({ format: 1, name: 'Zitat', ebene: 2, aufloesung: { breite: 1920, hoehe: 1080 }, felder, ...rest })}\n</script>\n</head>\n<body>\n${koerper}\n</body>\n</html>`;
const ZITAT = seiteMit(
  [{ id: 'text', typ: 'text', label: 'Zitat', beispiel: 'Musik verbindet' }],
  `<p id="z" style="position:absolute;left:300px;top:700px;font:60px sans-serif"></p><script>window.update = (d) => { document.getElementById('z').textContent = JSON.parse(d).text; }; window.play = window.stop = window.next = () => {};</script>`,
);

before(async () => {
  t = await tempOrdner();
  server = await starteServer(path.join(t.pfad, 'Produktionen'), ['--host', '0.0.0.0']);
  ordner = path.join(t.pfad, 'Produktionen', 'Beispiel-Produktion', 'vorlagen');
  ({ browser, kontext, nachAussen } = await offlineBrowser());
});
after(async () => {
  await browser?.close();
  await server?.stoppen();
  await t?.weg();
});
beforeEach(async () => {
  await befehl(server, '/api/sendung/aus');
  ui = await (await kontext({ width: 1440, height: 900 })).newPage();
  ui.setDefaultTimeout(10000);
  fehler = [];
  ui.on('pageerror', (e) => fehler.push(e.message));
});
afterEach(async () => {
  await ui.context().close();
  assert.deepEqual(fehler, [], 'keine Fehler in der Oberfläche');
  assert.deepEqual(nachAussen, [], 'die Oberfläche lädt nichts aus dem Internet');
});

test('Mit Claude erstellen: Bauanleitung kopieren, Antwort einfügen, später ändern', async () => {
  await ui.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await ui.goto(server.url + '/#vorlagen');
  await ui.getByRole('button', { name: 'Mit Claude erstellen' }).click();
  await ui.getByRole('button', { name: 'Bauanleitung kopieren' }).click();
  await ui.getByText('Kopiert', { exact: true }).waitFor();
  const anleitung = await ui.evaluate(() => navigator.clipboard.readText());
  assert.match(anleitung, /id="vorlage"/);
  assert.match(anleitung, /1920/);

  const antwort = ui.getByLabel('Antwort von Claude');
  await antwort.fill(ZITAT.slice(0, -20));
  await ui.getByRole('button', { name: 'Vorlage übernehmen' }).click();
  await ui.getByRole('alert').getByText('nicht vollständig').waitFor();
  // Claude schreibt meist noch etwas vor und nach die Datei.
  await antwort.fill(`Hier ist deine Vorlage:\n\n\`\`\`html\n${ZITAT}\n\`\`\`\n\nSag Bescheid, wenn etwas fehlt.`);
  await ui.getByRole('button', { name: 'Vorlage übernehmen' }).click();
  await ui.getByRole('heading', { name: 'Zitat' }).waitFor();
  await mitte().getByText('Musik verbindet').waitFor();

  // Ausprobieren ändert nur das Bild.
  await ui.getByLabel('Zitat', { exact: true }).fill('Nur zur Probe');
  await mitte().getByText('Nur zur Probe').waitFor();
  assert.equal((await vorlage('Zitat'))!.vorlage!.felder[0]!.beispiel, 'Musik verbindet');

  await ui.getByRole('button', { name: 'Mit Claude ändern' }).click();
  await ui.getByRole('button', { name: 'Vorlage kopieren' }).click();
  await ui.getByText('Kopiert', { exact: true }).waitFor();
  assert.match(await ui.evaluate(() => navigator.clipboard.readText()), /Musik verbindet/);
  await antwort.fill(ZITAT.replace('Musik verbindet', 'Zweite Fassung').replace('<body>', '<body><p>Neu dabei</p>'));
  await ui.getByRole('button', { name: 'Vorlage übernehmen' }).click();
  await mitte().getByText('Neu dabei').waitFor();
  await mitte().getByText('Nur zur Probe').waitFor();

  await ui.getByRole('button', { name: 'Grafik daraus anlegen' }).click();
  await bis(async () => (await stand()).produktion!.eintraege.some((e) => e.daten.text === 'Zweite Fassung'));
});

test('Kopieren klappt auch über die Netzwerkadresse in einem offenen Dialog', async (k) => {
  const ip = netzwerkAdressen()[0]?.ip;
  if (!ip) return k.skip('kein Netzwerk');
  await befehl(server, '/api/zugriff', { modus: 'frei' }, 'PUT');
  await ui.goto(`http://${ip}:${server.port}/#vorlagen`);
  assert.equal(await ui.evaluate(() => 'clipboard' in navigator), false, 'ohne HTTPS gibt es keine Zwischenablage-API');
  await ui.getByRole('button', { name: 'Mit Claude erstellen' }).click();
  await ui.getByRole('button', { name: 'Bauanleitung kopieren' }).click();
  await ui.getByText('Kopiert', { exact: true }).waitFor();
  await ui.getByLabel('Antwort von Claude').click();
  await ui.keyboard.press('ControlOrMeta+V');
  assert.match(await ui.getByLabel('Antwort von Claude').inputValue(), /id="vorlage"/);
});

test('eigene HTML-Seite: Texte auswählen, Hintergrund weglassen, ausspielen', async () => {
  await ui.goto(server.url + '/#vorlagen');
  await ui.getByRole('button', { name: 'Importieren' }).click();
  await ui.locator('dialog input[type=file]').setInputFiles({
    name: 'schild.html',
    mimeType: 'text/html',
    buffer: Buffer.from('<!DOCTYPE html><html><head><title>Mein Schild</title><style>body{margin:0;background:#123;color:#fff;font:60px sans-serif}div{position:absolute;left:200px;top:500px;background:#345}</style></head><body><div><h1 class="titel">Hallo Welt</h1><p>Zweite Zeile <b>fett</b></p></div></body></html>'),
  });
  await ui.getByRole('dialog').getByRole('button', { name: 'Einrichten' }).click();
  await ui.getByLabel('Beschriftung für „Hallo Welt“').fill('Überschrift');
  // Im Bild angeklickt: Der fette Text soll fest bleiben.
  await ui.frameLocator('.buehne iframe').getByText('fett').click();
  await ui.getByLabel('Beschriftung für „fett“').waitFor({ state: 'detached' });
  await ui.getByLabel('Hintergrund der Seite weglassen').check();
  await ui.getByRole('button', { name: 'Vorlage speichern' }).click();
  await ui.getByRole('heading', { name: 'Mein Schild' }).waitFor();
  const v = (await vorlage('Mein Schild'))!;
  assert.deepEqual(v.vorlage!.felder.map((f) => [f.id, f.label, f.beispiel]), [['ueberschrift', 'Überschrift', 'Hallo Welt'], ['text', 'Text', 'Zweite Zeile']]);

  const ausgabe = await (await kontext()).newPage();
  try {
    await ausgabe.goto(server.url + '/ausgabe');
    await befehl(server, '/api/sendung/zeigen', { vorlage: v.id, daten: { ueberschrift: 'Guten Abend', text: 'Neue Zeile' } });
    const bild = ausgabe.frameLocator('iframe');
    await bild.getByText('Guten Abend').waitFor();
    assert.equal(await bild.locator('p').textContent(), 'Neue Zeile fett');
    await bis(async () => (await deckkraft(ausgabe, [[250, 540], [1500, 200]])).join() === '255,0');
    await befehl(server, '/api/sendung/aus');
    await bis(async () => (await deckkraft(ausgabe, [[250, 540]]))[0] === 0);
  } finally {
    await ausgabe.context().close();
  }
});

test('Video mit Transparenz: Vorlage mit Text darüber, danach noch einmal einrichten', async () => {
  await ui.goto(server.url + '/#vorlagen');
  await ui.getByRole('button', { name: 'Importieren' }).click();
  const datei = ui.locator('dialog input[type=file]');
  await datei.setInputFiles({ name: 'film.avi', mimeType: 'video/x-msvideo', buffer: Buffer.from('x') });
  await ui.getByText('„film.avi“ kann das Grafiktool nicht abspielen').waitFor();
  await datei.setInputFiles(path.join(WURZEL, 'test/daten/video.webm'));
  await ui.getByRole('button', { name: /^Grafik Mit Transparenz/ }).click();
  await ui.getByLabel('Name der Vorlage').fill('Roter Balken');
  await ui.getByLabel('Wenn das Video zu Ende ist').selectOption('stehen');
  await ui.getByRole('button', { name: 'Text hinzufügen' }).click();
  await ui.getByLabel('Beispieltext').fill('Anna');
  await ui.getByRole('button', { name: 'Vorlage anlegen' }).click();
  await ui.getByRole('heading', { name: 'Roter Balken' }).waitFor();
  const v = (await vorlage('Roter Balken'))!;
  assert.equal(v.video, true);
  assert.deepEqual(v.warnungen, []);

  const ausgabe = await (await kontext()).newPage();
  try {
    await ausgabe.goto(server.url + '/ausgabe');
    await befehl(server, '/api/sendung/zeigen', { vorlage: v.id, daten: { name: 'Berta' } });
    await ausgabe.frameLocator('iframe').getByText('Berta').waitFor();
    const halb = await bis(async () => (await deckkraft(ausgabe, [[1800, 100]]))[0]);
    assert.ok(halb > 120 && halb < 185, `das Video ist halb durchsichtig (${halb})`);
    await befehl(server, '/api/sendung/aus');
    await bis(async () => (await deckkraft(ausgabe, [[1800, 100]]))[0] === 0);
  } finally {
    await ausgabe.context().close();
  }

  await ui.getByRole('button', { name: 'Video und Texte einrichten' }).click();
  await ui.getByLabel('Beispieltext').fill('Clara');
  await ui.getByLabel('Beschriftung im Formular').fill('Gast');
  await ui.getByRole('button', { name: 'Speichern' }).click();
  await mitte().getByText('Clara').waitFor();
  assert.deepEqual((await vorlage('Roter Balken'))!.vorlage!.felder.map((f) => [f.id, f.label]), [['name', 'Gast']], 'die Kennung bleibt, damit ausgefüllte Grafiken weiter passen');
});

test('Vorlagen aus dem Ordner erscheinen von selbst, mit Hinweisen für Claude', async () => {
  await ui.goto(server.url + '/#vorlagen');
  await ui.getByRole('heading', { name: 'Bauchbinde' }).waitFor();
  await fs.mkdir(path.join(ordner, 'randtext'));
  const seite = seiteMit([{ id: 'text', typ: 'text', label: 'Zeile', beispiel: 'Ganz am Rand' }], `<p id="z" style="position:absolute;left:0;top:0;margin:0;font:60px sans-serif;color:color-mix(in srgb, red, blue)"></p><script>window.update = (d) => { document.getElementById('z').textContent = JSON.parse(d).text; }; window.play = window.stop = window.next = () => {};</script>`);
  await fs.writeFile(path.join(ordner, 'randtext', 'index.html'), seite);
  await fs.writeFile(path.join(ordner, 'randtext', 'vorlage.json'), JSON.stringify({ format: 1, name: 'Randtext', ebene: 4, aufloesung: { breite: 1920, hoehe: 1080 }, felder: [{ id: 'text', typ: 'text', label: 'Zeile', beispiel: 'Ganz am Rand' }] }));
  await ui.getByText('Neue Vorlage: „Randtext“').waitFor();
  await ui.locator('.zeile').filter({ hasText: 'Randtext' }).click();
  await ui.getByText('steht sehr nah am Bildrand').waitFor();
  await ui.locator('.hinweise').getByText('color-mix').waitFor();

  await ui.getByRole('button', { name: 'Vorlage löschen' }).click();
  await ui.getByRole('dialog').getByRole('button', { name: 'Löschen' }).click();
  await ui.locator('.zeile').filter({ hasText: 'Randtext' }).waitFor({ state: 'detached' });
  await assert.rejects(fs.stat(path.join(ordner, 'randtext')));
});

test('ganze Produktion als ZIP sichern und wieder einlesen', async () => {
  await ui.goto(server.url);
  await ui.getByRole('button', { name: 'Beispiel-Produktion' }).click();
  await ui.getByRole('button', { name: /^Mehr zu/ }).first().click();
  const [laden] = await Promise.all([ui.waitForEvent('download'), ui.getByRole('link', { name: 'Als ZIP sichern' }).click()]);
  assert.match(laden.suggestedFilename(), /\.zip$/);
  const datei = path.join(t.pfad, 'sicherung.zip');
  await laden.saveAs(datei);
  await ui.getByRole('dialog').getByRole('button', { name: 'Schließen' }).click();
  await ui.getByRole('button', { name: 'Importieren' }).click();
  await ui.locator('dialog input[type=file]').setInputFiles(datei);
  await bis(async () => ((await (await fetch(server.url + '/api/produktionen')).json()) as unknown[]).length === 2 || (await ui.locator('.ergebnis').count()) > 0);
  await ui.locator('.ergebnis').waitFor();
});

test('mitgelieferte Vorlagen sind fertig ausgeblendet, bevor das Programm sie wegnimmt', async () => {
  const seite = await (await kontext()).newPage();
  for (const name of ['bauchbinde', 'spielstand', 'vollbild-titel']) {
    const ordner = path.join(WURZEL, 'vorlagen-beispiele', name);
    const { ausblendDauer } = JSON.parse(await fs.readFile(path.join(ordner, 'vorlage.json'), 'utf8')) as { ausblendDauer: number };
    await seite.goto(`${server.url}/p/Beispiel-Produktion/vorlagen/${name}/index.html`);
    const laengste = await seite.evaluate(() => {
      const w = window as unknown as Record<'update' | 'sofort' | 'stop', (d?: string) => void>;
      w.update('{"name":"Anna","ueberschrift":"Titel"}');
      w.sofort();
      w.stop();
      return Math.max(...document.getAnimations().map((a) => Number(a.effect!.getComputedTiming().endTime)));
    });
    assert.ok(laengste > 0 && laengste <= ausblendDauer, `${name}: ${laengste} ms, erlaubt ${ausblendDauer} ms`);
  }
  await seite.context().close();
});
