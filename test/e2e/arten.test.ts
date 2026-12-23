// Ende-zu-Ende: Produktion nach Art anlegen, dann Spieluhr, Tore und Darts in „Live“ bedienen.
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import type { Browser, BrowserContext, Page } from 'playwright';
import type { Dartswert, Spielwert, ZustandNachricht } from '../../src/kern/typen.ts';
import { tempOrdner } from '../kern/hilfen.ts';
import { befehl, bis, offlineBrowser, starteServer, type Server } from './hilfen.ts';

let server: Server;
let browser: Browser;
let kontext: (v?: { width: number; height: number }) => Promise<BrowserContext>;
let nachAussen: string[];
let t: Awaited<ReturnType<typeof tempOrdner>>;
let ui: Page;
let fehler: string[];

const stand = async () => (await (await fetch(server.url + '/api/zustand')).json()) as ZustandNachricht;
const spiel = async () => (await stand()).produktion!.eintraege.find((e) => e.name === 'Spielstand')!.daten;
const uhr = async () => (await spiel()).zeit as Spielwert;
/** Für Bilder zum Ansehen: BILDER=/pfad node --test test/e2e/arten.test.ts */
const bild = async (name: string) => void (process.env.BILDER && (await ui.screenshot({ path: path.join(process.env.BILDER, `${name}.png`) })));

before(async () => {
  t = await tempOrdner();
  server = await starteServer(path.join(t.pfad, 'Produktionen'));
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

async function live(art: string): Promise<void> {
  await befehl(server, '/api/produktionen', { name: `Probe ${art}`, aufloesung: { breite: 1920, hoehe: 1080 }, art });
  await ui.goto(server.url + '/#live');
}

test('Beim Anlegen Sport und Handball wählen, danach ist alles vorbereitet', async () => {
  await ui.goto(server.url);
  await ui.getByRole('button', { name: 'Beispiel-Produktion' }).click();
  await ui.getByRole('button', { name: 'Neue Produktion' }).click();
  const dialog = ui.getByRole('dialog', { name: 'Neue Produktion' });
  assert.equal(await dialog.getByRole('radio', { name: 'Gespräch' }).isChecked(), true);
  await bild('art-gespraech');
  await dialog.getByLabel('Name der Produktion').fill('Pokalspiel');
  await dialog.getByRole('radio', { name: 'Sport', exact: true }).check();
  await dialog.getByLabel('Sportart').selectOption('Handball');
  await dialog.getByText('Zeitstrafen').waitFor();
  await bild('art-sport');
  await dialog.getByRole('button', { name: 'Anlegen' }).click();
  await ui.locator('.zeile', { hasText: 'Spielstand' }).waitFor();
  const p = (await stand()).produktion!;
  assert.equal(p.name, 'Pokalspiel');
  assert.deepEqual(p.vorlagen.map((v) => v.id).sort(), ['bauchbinde', 'spielstand', 'sponsoren', 'start-und-pause', 'werbepause', 'zwischenstand']);
  await ui.locator('.zeile', { hasText: 'Spielstand' }).click();
  await bild('vorbereiten-handball');
});

test('Handball: Uhr, Tor und Zeitstrafe, ohne dass der Spielstand auf Sendung ist', async () => {
  await live('handball');
  const kasten = ui.getByRole('group', { name: 'Spiel', exact: true });
  await kasten.getByRole('button', { name: 'Start', exact: true }).click();
  await bis(async () => (await uhr()).start !== null);
  await kasten.getByLabel('Zeit stellen').fill('12:30');
  await kasten.getByLabel('Zeit stellen').press('Enter');
  await kasten.getByRole('button', { name: 'Zeitstrafe 2 Minuten für HEIM' }).click();
  await bis(async () => (await uhr()).strafen.length === 1);
  await kasten.locator('.schnell.zahl', { hasText: 'Tore links' }).getByRole('button', { name: '+1' }).click();
  await bis(async () => (await spiel()).heimPunkte === 1);
  await kasten.getByText(/^12:3\d$/).waitFor();
  await bild('live-handball');
  assert.equal((await stand()).ebenen.length, 0);
  await ui.getByRole('button', { name: /^Spielstand/ }).first().click();
  await bis(async () => (await stand()).ebenen.length === 1);
  await ui.waitForTimeout(800);
  await bild('live-handball-auf-sendung');
  await ui.getByRole('button', { name: 'Anhalten', exact: true }).click();
  await bis(async () => (await uhr()).start === null);
});

test('Volleyball: Ein gewonnener Satz stellt die Punkte auf null', async () => {
  await live('volleyball');
  const zeile = (name: string) => ui.locator('.schnell.zahl', { hasText: name });
  await zeile('Punkte links').getByRole('button', { name: '+1' }).click();
  await bis(async () => (await spiel()).heimPunkte === 1);
  await zeile('Sätze links').getByRole('button', { name: 'Satz gewonnen' }).click();
  await bis(async () => (await spiel()).heimSaetze === 1);
  assert.equal((await spiel()).heimPunkte, 0);
  await bild('live-volleyball');
});

test('Darts: Aufnahme eintippen, der andere ist dran, zurücknehmen', async () => {
  await live('darts');
  const darts = async () => (await spiel()).spiel as Dartswert;
  await ui.getByLabel('Punkte von Spieler 1').fill('140');
  await ui.keyboard.press('Enter');
  await ui.getByLabel('Punkte von Spieler 2').waitFor();
  assert.equal((await darts()).spieler[0]!.rest, 361);
  await ui.keyboard.type('60');
  await ui.keyboard.press('Enter');
  await bis(async () => (await darts()).spieler[1]!.rest === 441);
  await bild('live-darts');
  await ui.getByRole('button', { name: 'Letzte Eingabe zurück' }).click();
  await bis(async () => (await darts()).spieler[1]!.rest === 501);
});

for (const art of ['fussball', 'esport']) {
  test(`${art}: Knöpfe in Live passen auch auf ein Tablet`, async () => {
    await live(art);
    await ui.getByRole('group', { name: 'Spiel', exact: true }).waitFor();
    await bild(`live-${art}`);
    await ui.setViewportSize({ width: 900, height: 1100 });
    const raus = await ui.locator('.schnell').evaluateAll((alle) => alle.filter((e) => e.scrollWidth > e.clientWidth + 1).length);
    assert.equal(raus, 0);
    await bild(`live-${art}-tablet`);
  });
}
