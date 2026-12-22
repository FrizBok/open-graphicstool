// Ende-zu-Ende: Server starten, ohne Internet eine Grafik ausspielen, so wie OBS es tut.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { Browser, BrowserContext, Page } from 'playwright';
import { tempOrdner } from '../kern/hilfen.ts';
import { befehl, bis, deckkraft, offlineBrowser, starteServer, warte, type Server } from './hilfen.ts';

let server: Server;
let browser: Browser;
let kontext: (v?: { width: number; height: number }) => Promise<BrowserContext>;
let nachAussen: string[];
let t: Awaited<ReturnType<typeof tempOrdner>>;
let ausgabe: Page;

// Punkte im Bild (1920 × 1080): Namensfeld der Bauchbinde und eine Stelle, an der nichts sein darf.
const BAUCHBINDE: [number, number] = [300, 885]; // im Namensfeld, mit und ohne zweite Zeile
const LEER: [number, number] = [1500, 300];

before(async () => {
  t = await tempOrdner();
  server = await starteServer(path.join(t.pfad, 'Produktionen'));
  ({ browser, kontext, nachAussen } = await offlineBrowser());
  ausgabe = await (await kontext()).newPage();
  await ausgabe.goto(server.url + '/ausgabe');
});

after(async () => {
  await browser?.close();
  await server?.stoppen();
  await t?.weg();
});

const rahmen = (seite: Page) => seite.frames().find((f) => f.url().includes('/vorlagen/bauchbinde/'));

test('spielt eine Bauchbinde ohne Internet aus', async () => {
  assert.deepEqual(await deckkraft(ausgabe, [BAUCHBINDE, LEER]), [0, 0], 'am Anfang ist die Ausgabe leer und durchsichtig');
  await befehl(server, '/api/sendung/zeigen', { vorlage: 'bauchbinde', daten: { name: 'Dr. Anna Beispiel', funktion: 'Kardiologie' } });

  const f = await bis(() => rahmen(ausgabe));
  await bis(() => f.evaluate(() => document.getElementById('binde')!.classList.contains('an')));
  await warte(1200); // Einblendanimation
  const [an, leer] = await deckkraft(ausgabe, [BAUCHBINDE, LEER]);
  assert.ok(an! > 200, `die Bauchbinde ist zu sehen (Deckkraft ${an})`);
  assert.equal(leer, 0, 'der Rest bleibt durchsichtig');
  assert.equal(await f.evaluate(() => document.getElementById('name')!.textContent), 'Dr. Anna Beispiel');
  assert.ok(await f.evaluate(() => document.fonts.check('700 64px Archivo')), 'die Schrift kommt aus dem Vorlagenordner');
  assert.deepEqual(nachAussen, [], 'keine Anfrage ins Internet');
});

test('Text ändern während der Sendung: gleiche Einblendung, neuer Text', async () => {
  const vorher = await rahmen(ausgabe)!.frameElement();
  await befehl(server, '/api/sendung/aktualisieren', { ebene: 2, daten: { name: 'Prof. Berta Muster', funktion: '' } });
  const f = rahmen(ausgabe)!;
  await bis(() => f.evaluate(() => document.getElementById('name')!.textContent === 'Prof. Berta Muster'));
  assert.ok(await f.evaluate(() => document.getElementById('binde')!.classList.contains('ohne-funktion')));
  const nachher = await f.frameElement();
  assert.ok(await vorher.evaluate((a, b) => a === b, nachher), 'kein neues Laden der Vorlage');
});

test('neu geladene Ausgabe zeigt die laufende Grafik sofort, ohne Animation', async () => {
  await ausgabe.reload();
  const f = await bis(() => rahmen(ausgabe));
  await bis(() => f.evaluate(() => document.getElementById('binde')!.classList.contains('an')));
  const transform = await f.evaluate(() => getComputedStyle(document.getElementById('name')!).transform);
  assert.match(transform, /^(none|matrix\(1, 0, 0, 1, 0, 0\))$/, 'steht sofort an seinem Platz');
});

test('eine zweite Ausgabe nur für Ebene 1 zeigt die Bauchbinde nicht', async () => {
  const nurEbene1 = await (await kontext()).newPage();
  await nurEbene1.goto(server.url + '/ausgabe?ebene=1');
  await befehl(server, '/api/sendung/zeigen', { vorlage: 'spielstand', daten: { heim: 'FCB', heimPunkte: 2 } });
  await bis(() => nurEbene1.frames().some((f) => f.url().includes('/spielstand/')));
  await warte(300);
  assert.equal(nurEbene1.frames().some((f) => f.url().includes('/bauchbinde/')), false);
  assert.ok(ausgabe.frames().some((f) => f.url().includes('/spielstand/')), 'die volle Ausgabe zeigt beide Ebenen');
  await nurEbene1.close();
});

test('Alles aus: Grafiken blenden aus und verschwinden', async () => {
  await befehl(server, '/api/sendung/aus');
  await bis(() => ausgabe.evaluate(() => document.querySelectorAll('iframe').length === 0), 3000);
  assert.deepEqual(await deckkraft(ausgabe, [BAUCHBINDE, LEER]), [0, 0]);
});

test('andere Auflösung: die Vorlage wird passend skaliert', async () => {
  await befehl(server, '/api/produktionen/Beispiel-Produktion', { aufloesung: { breite: 1280, hoehe: 720 } }, 'PUT');
  const klein = await (await kontext({ width: 1280, height: 720 })).newPage();
  try {
    await klein.goto(server.url + '/ausgabe');
    await befehl(server, '/api/sendung/zeigen', { vorlage: 'bauchbinde', daten: { name: 'Skaliert' } });
    const f = await bis(() => rahmen(klein));
    await bis(() => f.evaluate(() => document.getElementById('binde')!.classList.contains('an')));
    await warte(1200);
    const groesse = await klein.evaluate(() => {
      const r = document.querySelector('iframe')!.getBoundingClientRect();
      return [Math.round(r.width), Math.round(r.height)];
    });
    assert.deepEqual(groesse, [1280, 720]);
    const [an] = await deckkraft(klein, [[Math.round((BAUCHBINDE[0] * 2) / 3), Math.round((BAUCHBINDE[1] * 2) / 3)]]);
    assert.ok(an! > 200, `Bauchbinde an der skalierten Stelle (Deckkraft ${an})`);
  } finally {
    await befehl(server, '/api/sendung/aus');
    await befehl(server, '/api/produktionen/Beispiel-Produktion', { aufloesung: { breite: 1920, hoehe: 1080 } }, 'PUT');
    await klein.close();
  }
});

test('Countdown und Sponsorenliste ändern sich live, auch wenn die Uhr des Ausgabe-PCs falsch geht', async () => {
  const ordner = path.join(t.pfad, 'Produktionen', 'Beispiel-Produktion', 'vorlagen', 'start');
  await fs.mkdir(ordner);
  const felder = [
    { id: 'zeit', typ: 'uhr', label: 'Beginn', beispiel: 600 },
    { id: 'sponsoren', typ: 'liste', label: 'Sponsoren', beispiel: 'sponsoren' },
  ];
  await fs.writeFile(path.join(ordner, 'vorlage.json'), JSON.stringify({ format: 1, name: 'Start', ebene: 6, aufloesung: { breite: 1920, hoehe: 1080 }, felder }));
  await fs.writeFile(path.join(ordner, 'index.html'), '<script>window.anzahl = 0; window.update = (d) => { window.anzahl++; window.d = JSON.parse(d); }; window.play = () => {};</script>');
  await befehl(server, '/api/sendung/neu-einlesen');
  await befehl(server, '/api/listen/sponsoren', { eintraege: [{ name: 'A', bild: 'sponsoren/a b.png' }, { name: 'B', aktiv: false }] }, 'PUT');

  const seite = await (await kontext()).newPage();
  try {
    // Dieser PC geht eine Stunde vor.
    await seite.addInitScript(() => {
      const echt = Date.now;
      Date.now = () => echt() + 3600_000;
    });
    await seite.goto(server.url + '/ausgabe');
    await befehl(server, '/api/sendung/zeigen', { vorlage: 'start' });
    const f = await bis(() => seite.frames().find((x) => x.url().includes('/vorlagen/start/')));
    const daten = () => f.evaluate(() => (window as any).d);
    const erste = await bis(daten);
    assert.deepEqual([erste.zeit.laeuft, erste.zeit.rest, erste.zeit.ziel], [false, 600, null]);
    assert.deepEqual(erste.sponsoren.map((x: any) => [x.name, x.bild]), [['A', '/p/Beispiel-Produktion/medien/sponsoren/a%20b.png']]);

    await befehl(server, '/api/uhr', { ebene: 6, feld: 'zeit', aktion: 'start' });
    await bis(async () => (await daten()).zeit.laeuft);
    const rest = await f.evaluate(() => ((window as any).d.zeit.ziel - Date.now()) / 1000);
    assert.ok(rest > 596 && rest <= 600.6, `Restzeit ${rest}`);

    const vorher = await f.evaluate(() => (window as any).anzahl);
    await befehl(server, '/api/sendung/zeigen', { vorlage: 'spielstand' });
    await warte(300);
    assert.equal(await f.evaluate(() => (window as any).anzahl), vorher, 'andere Ebenen stören die Vorlage nicht');
    const liste = (await (await fetch(server.url + '/api/zustand')).json()).produktion.listen[0];
    await befehl(server, '/api/listen/sponsoren', { eintraege: liste.eintraege.map((x: any) => ({ ...x, aktiv: true })).reverse() }, 'PUT');
    await bis(async () => (await daten()).sponsoren.map((x: any) => x.name).join() === 'B,A');
  } finally {
    await befehl(server, '/api/sendung/aus');
    await fs.rm(ordner, { recursive: true });
    await befehl(server, '/api/sendung/neu-einlesen');
    await seite.close();
  }
});
