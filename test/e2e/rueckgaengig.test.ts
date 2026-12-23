// Ende-zu-Ende: Rückgängig in „Vorbereiten“ und Vorlagen aus einer anderen Produktion.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import type { Browser, BrowserContext, Page } from 'playwright';
import type { ZustandNachricht } from '../../src/kern/typen.ts';
import { tempOrdner } from '../kern/hilfen.ts';
import { befehl, bis, offlineBrowser, starteServer, type Server } from './hilfen.ts';

let server: Server;
let browser: Browser;
let kontext: (v?: { width: number; height: number }) => Promise<BrowserContext>;
let nachAussen: string[];
let t: Awaited<ReturnType<typeof tempOrdner>>;
let ui: Page;
let fehler: string[];
let nummer = 0;

const stand = async () => (await (await fetch(server.url + '/api/zustand')).json()) as ZustandNachricht;
const namen = async () => (await stand()).produktion!.eintraege.map((e) => String(e.daten.name));
const zurueck = () => ui.getByRole('button', { name: 'Rückgängig', exact: true });
const vor = () => ui.getByRole('button', { name: 'Wiederholen', exact: true });
const feld = () => ui.getByLabel('Name', { exact: true });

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
  await befehl(server, '/api/produktionen', { name: `Test ${++nummer}`, aufloesung: { breite: 1920, hoehe: 1080 } });
  for (const name of ['Anna', 'Bert', 'Cara']) await befehl(server, '/api/eintraege', { vorlage: 'bauchbinde', daten: { name } });
  ui = await (await kontext({ width: 1440, height: 900 })).newPage();
  ui.setDefaultTimeout(10000);
  fehler = [];
  ui.on('pageerror', (e) => fehler.push(e.message));
  await ui.goto(server.url + '/#vorbereiten');
  await feld().waitFor();
});
afterEach(async () => {
  await ui.context().close();
  assert.deepEqual(fehler, [], 'keine Fehler in der Oberfläche');
  assert.deepEqual(nachAussen, [], 'die Oberfläche lädt nichts aus dem Internet');
});

test('Gelöschte Grafik mit dem Knopf zurückholen und wieder löschen', async () => {
  assert.equal(await zurueck().isDisabled(), true, 'was andere geändert haben, gehört nicht hierher');
  await ui.locator('.zeile', { hasText: 'Bert' }).click();
  await ui.getByRole('button', { name: 'Löschen', exact: true }).click();
  await ui.getByRole('button', { name: 'Wirklich löschen?' }).click();
  await bis(async () => (await namen()).join() === 'Anna,Cara');
  await zurueck().click();
  await bis(async () => (await namen()).join() === 'Anna,Bert,Cara');
  await bis(async () => (await feld().inputValue()) === 'Bert');
  await vor().click();
  await bis(async () => (await namen()).join() === 'Anna,Cara');
});

test('Strg + Z: im Feld erst das Getippte, danach die Schritte davor, auch ohne Pause nach dem Tippen', async () => {
  await feld().fill('Anna Beispiel');
  await ui.keyboard.press('Tab');
  await bis(async () => (await namen())[0] === 'Anna Beispiel');
  // Gleich nach dem Tippen, bevor von selbst gespeichert ist
  await ui.getByLabel(/Funktion|Titel|Zeile 2/).first().fill('Sprecherin');
  await zurueck().click();
  await bis(async () => (await stand()).produktion!.eintraege[0]!.daten.name === 'Anna Beispiel');
  await bis(async () => (await ui.getByLabel(/Funktion|Titel|Zeile 2/).first().inputValue()) !== 'Sprecherin');
  await ui.keyboard.press('Control+z');
  await bis(async () => (await feld().inputValue()) === 'Anna');
  await ui.keyboard.press('Control+y');
  await bis(async () => (await feld().inputValue()) === 'Anna Beispiel');
  await feld().focus();
  await ui.keyboard.press('End');
  await ui.keyboard.type('!');
  await ui.keyboard.press('Control+z');
  assert.equal(await feld().inputValue(), 'Anna Beispiel', 'das Feld nimmt erst das Getippte zurück');
  await ui.keyboard.press('Control+z');
  await bis(async () => (await feld().inputValue()) === 'Anna');
});

test('In Live macht Strg + Z nichts', async () => {
  await feld().fill('Neu');
  await ui.keyboard.press('Tab');
  await bis(async () => (await namen())[0] === 'Neu');
  // Die Taste kommt, sobald Live zu sehen ist, noch vor dem nächsten Bild.
  await ui.getByRole('tab', { name: 'Live' }).evaluate(async (tab: HTMLElement) => {
    tab.click();
    while (tab.getAttribute('aria-selected') !== 'true') await Promise.resolve();
    dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }));
  });
  await ui.keyboard.press('Control+z');
  await ui.waitForTimeout(300);
  assert.equal((await namen())[0], 'Neu');
});

test('Vorlagen aus einer anderen Produktion übernehmen, vorhandene nach Rückfrage, und wieder rückgängig', async () => {
  const quelle = (await stand()).produktion!.id;
  const datei = (p: string) => path.join(t.pfad, 'Produktionen', p, 'vorlagen', 'bauchbinde', 'index.html');
  const eigene = (await fs.readFile(datei(quelle), 'utf8')).replace('</body>', '<!-- vom letzten Mal --></body>');
  await fs.writeFile(datei(quelle), eigene);
  await befehl(server, '/api/produktionen', { name: `Ziel ${nummer}`, aufloesung: { breite: 1920, hoehe: 1080 } });
  const ziel = (await stand()).produktion!.id;
  const alt = await fs.readFile(datei(ziel), 'utf8');
  await ui.getByRole('tab', { name: 'Vorlagen' }).click();
  await ui.getByRole('button', { name: 'Aus anderer Produktion' }).click();
  const dialog = ui.getByRole('dialog', { name: 'Vorlagen aus einer anderen Produktion' });
  await dialog.getByLabel('Produktion').selectOption(quelle);
  await dialog.locator('.kachel', { hasText: 'Bauchbinde' }).click();
  await dialog.getByRole('button', { name: '1 Vorlage übernehmen' }).click();
  await ui.getByRole('button', { name: 'Ersetzen' }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await fs.readFile(datei(ziel), 'utf8'), eigene);
  await zurueck().click();
  await bis(async () => (await fs.readFile(datei(ziel), 'utf8').catch(() => '')) === alt);
});
