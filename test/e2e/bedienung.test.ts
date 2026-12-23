// Ende-zu-Ende: die Bedienoberfläche im Browser, vom Vorbereiten bis zum Live-Betrieb.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import type { Browser, BrowserContext, Page } from 'playwright';
import type { Info, ZustandNachricht } from '../../src/kern/typen.ts';
import { netzwerkAdressen } from '../../src/kern/server.ts';
import { WURZEL, baueZip, tempOrdner } from '../kern/hilfen.ts';
import { befehl, bis, offlineBrowser, starteServer, type Server } from './hilfen.ts';

let server: Server;
let browser: Browser;
let kontext: (v?: { width: number; height: number }) => Promise<BrowserContext>;
let nachAussen: string[];
let t: Awaited<ReturnType<typeof tempOrdner>>;
let ui: Page;
let fehler: string[];

const LOGO = path.join(WURZEL, 'src/ui/logo.png');
const stand = async () => (await (await fetch(server.url + '/api/zustand')).json()) as ZustandNachricht;
const lege = async (vorlage: string, daten: object, rest: object = {}) => (await befehl(server, '/api/eintraege', { vorlage, daten, ...rest })) as unknown as { id: string };
const tab = (name: string) => ui.getByRole('tab', { name, exact: true });
/** Öffnet „Produktion und Ausgabe“ und darin ein Thema. */
const thema = async (seite: Page, name: string) => {
  await seite.getByTitle('Produktion und Ausgabe').click();
  await seite.getByRole('navigation', { name: 'Themen' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
};
const zeile = (text: string) => ui.locator('.zeile').filter({ hasText: text });
const vorschau = (vorlage: string) => ui.frames().find((f) => f.parentFrame() === ui.mainFrame() && f.url().includes(`/vorlagen/${vorlage}/`));

before(async () => {
  t = await tempOrdner();
  server = await starteServer(path.join(t.pfad, 'Produktionen'), ['--host', '0.0.0.0']);
  ({ browser, kontext, nachAussen } = await offlineBrowser());
});
after(async () => {
  await browser?.close();
  await server?.stoppen();
  await t?.weg();
});

// Jeder Test beginnt mit einer leeren Produktion und einer frisch geladenen Oberfläche.
beforeEach(async () => {
  await befehl(server, '/api/sendung/aus');
  await befehl(server, '/api/sendung/produktion', { id: 'Beispiel-Produktion' });
  for (const e of (await stand()).produktion!.eintraege) await befehl(server, `/api/eintraege/${e.id}`, undefined, 'DELETE');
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

test('neue Grafik anlegen, ausfüllen, einblenden, ändern und ausblenden', async () => {
  await ui.goto(server.url);
  await ui.getByText('Noch keine Grafik vorbereitet').waitFor();
  await ui.getByRole('button', { name: 'Neue Grafik' }).first().click();
  await ui.locator('.kachel').filter({ hasText: 'Bauchbinde' }).click();
  const name = ui.getByLabel('Name', { exact: true });
  await name.fill('Über Öffentlichkeit');
  await bis(async () => (await stand()).produktion!.eintraege[0]?.daten.name === 'Über Öffentlichkeit');
  assert.equal((await stand()).ebenen.length, 0, 'Vorbereiten bringt nichts auf Sendung');
  // Die Vorschau zeigt die echte Vorlage mit dem neuen Text.
  await bis(() => vorschau('bauchbinde')?.evaluate(() => document.getElementById('name')!.textContent === 'Über Öffentlichkeit'));

  await tab('Live').click();
  await ui.locator('.kachel').filter({ hasText: 'Über Öffentlichkeit' }).click();
  const instanz = (await bis(async () => (await stand()).ebenen[0])).instanz;
  await ui.getByText('1 auf Sendung').waitFor();

  // Ändern in der Regie: wirksam erst mit "Übernehmen", ohne neue Einblendung.
  await ui.getByRole('button', { name: 'Ändern' }).click();
  await ui.locator('.lauf').getByLabel('Name', { exact: true }).fill('Zweiter Name');
  assert.equal((await stand()).ebenen[0]!.daten.name, 'Über Öffentlichkeit');
  await ui.getByRole('button', { name: 'Übernehmen' }).click();
  await bis(async () => (await stand()).ebenen[0]!.daten.name === 'Zweiter Name');
  const z = await stand();
  assert.equal(z.ebenen[0]!.instanz, instanz);
  assert.equal(z.produktion!.eintraege[0]!.daten.name, 'Zweiter Name', 'auch die vorbereitete Grafik ist geändert');

  await ui.getByRole('button', { name: 'Alles ausblenden' }).click();
  await ui.getByText('Nichts auf Sendung').waitFor();
});

test('eine laufende Grafik ändert sich beim Vorbereiten erst auf Knopfdruck', async () => {
  const { id } = await lege('bauchbinde', { name: 'Auf Sendung' });
  await befehl(server, `/api/eintraege/${id}/zeigen`);
  await ui.goto(server.url + '/#vorbereiten');
  await ui.getByText('Diese Grafik ist auf Sendung.', { exact: true }).waitFor();
  await ui.getByLabel('Name', { exact: true }).fill('Geändert');
  await ui.getByText('Deine Änderung sieht dort noch niemand').waitFor();
  await bis(async () => (await stand()).produktion!.eintraege[0]!.daten.name === 'Geändert');
  assert.equal((await stand()).ebenen[0]!.daten.name, 'Auf Sendung');
  await ui.getByRole('button', { name: 'Auf Sendung übernehmen' }).click();
  await bis(async () => (await stand()).ebenen[0]!.daten.name === 'Geändert');
});

test('Eingaben bleiben stehen, auch wenn ein anderer Bedienplatz etwas ändert', async () => {
  const { id } = await lege('bauchbinde', { name: 'Anfang', funktion: 'Alt' });
  await ui.goto(server.url + '/#vorbereiten');
  const name = ui.getByLabel('Name', { exact: true });
  await name.fill('Angefangen');
  await befehl(server, `/api/eintraege/${id}`, { daten: { funktion: 'Vom anderen Platz' } }, 'PUT');
  await bis(async () => (await ui.getByLabel(/^Ort oder Funktion/).inputValue()) === 'Vom anderen Platz');
  assert.equal(await name.inputValue(), 'Angefangen');
  // Sofort danach die Grafik wechseln: Die letzte Eingabe geht nicht verloren.
  await lege('spielstand', {}, { name: 'Andere' });
  await name.fill('Fertig');
  await zeile('Andere').click();
  await bis(async () => (await stand()).produktion!.eintraege[0]!.daten.name === 'Fertig');
  assert.equal((await stand()).produktion!.eintraege[0]!.daten.funktion, 'Vom anderen Platz');
});

test('Ablauf: Leertaste schaltet weiter, Grafiken außerhalb des Ablaufs bleiben stehen', async () => {
  await lege('bauchbinde', { name: 'Eins' });
  await lege('vollbild-titel', { ueberschrift: 'Zwei' });
  await lege('spielstand', {}, { name: 'Dauergast', imAblauf: false });
  await ui.goto(server.url + '/#ablauf');
  await ui.locator('.jederzeit').getByRole('button', { name: 'Dauergast', exact: true }).click();
  await bis(async () => (await stand()).ebenen.length === 1);
  const namen = async () => (await stand()).ebenen.map((e) => e.vorlage).sort().join();
  await ui.keyboard.press('Space');
  await bis(async () => (await namen()) === 'bauchbinde,spielstand', 5000);
  await ui.locator('.schritt.dran').filter({ hasText: 'Als Nächstes' }).waitFor();
  await ui.getByRole('button', { name: /^Weiter/ }).click();
  await bis(async () => (await namen()) === 'spielstand,vollbild-titel');
  await ui.getByText('Ablauf zu Ende').waitFor();
  // In einem Textfeld ist die Leertaste ein Leerzeichen.
  await ui.getByRole('button', { name: 'Von vorn beginnen' }).click();
  await ui.getByText('Ablauf zu Ende').waitFor({ state: 'detached' });
  await ui.getByLabel('Grafik suchen').press('Space');
  assert.equal(await namen(), 'spielstand,vollbild-titel');
});

test('Schnellknöpfe: Punkte zählen und Countdown stellen', async () => {
  const ordner = path.join(t.pfad, 'Produktionen', 'Beispiel-Produktion', 'vorlagen', 'pause');
  await fs.mkdir(ordner);
  await fs.writeFile(path.join(ordner, 'vorlage.json'), JSON.stringify({ format: 1, name: 'Pause', ebene: 3, aufloesung: { breite: 1920, hoehe: 1080 }, felder: [{ id: 'zeit', typ: 'uhr', label: 'Weiter in', beispiel: 600 }] }));
  await fs.writeFile(path.join(ordner, 'index.html'), '<script>window.update = window.play = window.stop = () => {};</script>');
  await befehl(server, '/api/sendung/neu-einlesen');
  try {
    for (const { id } of [await lege('spielstand', {}), await lege('pause', {})]) await befehl(server, `/api/eintraege/${id}/zeigen`);
    await ui.goto(server.url);
    const spiel = ui.locator('.lauf').filter({ hasText: 'Spielstand' });
    await spiel.getByRole('button', { name: '+1' }).first().click();
    await spiel.getByRole('button', { name: '+1' }).first().click();
    await bis(async () => (await stand()).ebenen.find((e) => e.vorlage === 'spielstand')!.daten.heimPunkte === 2);

    const pause = ui.locator('.lauf').filter({ hasText: 'Pause' });
    const uhr = async () => (await stand()).ebenen.find((e) => e.vorlage === 'pause')!.daten.zeit as { ziel: number | null; rest: number; dauer: number };
    await pause.getByText('10:00').waitFor();
    await pause.getByRole('button', { name: '5 Minuten später' }).click();
    await pause.getByText('15:00').waitFor();
    await pause.getByRole('button', { name: 'Start' }).click();
    await bis(async () => (await uhr()).ziel !== null);
    await pause.getByRole('button', { name: '30 Min.' }).click();
    await bis(async () => (await uhr()).dauer === 1800 && (await uhr()).ziel! > Date.now() + 1790_000);
    await pause.getByRole('button', { name: 'Anhalten' }).click();
    await bis(async () => (await uhr()).ziel === null);
  } finally {
    await befehl(server, '/api/sendung/aus');
    await fs.rm(ordner, { recursive: true });
    await befehl(server, '/api/sendung/neu-einlesen');
  }
});

test('in Live eine Grafik ändern, bevor sie auf Sendung geht', async () => {
  const ordner = path.join(t.pfad, 'Produktionen', 'Beispiel-Produktion', 'vorlagen', 'start');
  await fs.mkdir(ordner);
  const felder = [
    { id: 'zeile1', typ: 'text', label: 'Zeile 1', beispiel: 'Tagung' },
    { id: 'zeile2', typ: 'text', label: 'Zeile 2', beispiel: 'Saal' },
    { id: 'zeit', typ: 'uhr', label: 'Beginn (HH:MM, leer = ohne)', beispiel: '09:00' },
    { id: 'anzeige', typ: 'auswahl', label: 'Anzeige des Countdowns', optionen: [{ wert: 'beides', label: 'Uhrzeit und Countdown' }, { wert: 'uhrzeit', label: 'Nur Uhrzeit' }, { wert: 'countdown', label: 'Nur Countdown' }] },
    { id: 'noch', typ: 'text', label: 'Wort vor dem Countdown', beispiel: 'noch' },
    { id: 'sponsoren_text', typ: 'text', label: 'Zeile über den Logos', beispiel: 'Unterstützt von' },
    { id: 'sponsoren', typ: 'liste', label: 'Sponsoren' },
  ];
  await fs.writeFile(path.join(ordner, 'vorlage.json'), JSON.stringify({ format: 1, name: 'Startbild', ebene: 3, aufloesung: { breite: 1920, hoehe: 1080 }, felder }));
  await fs.writeFile(path.join(ordner, 'index.html'), '<script>window.update = window.play = window.stop = () => {};</script>');
  await befehl(server, '/api/sendung/neu-einlesen');
  try {
    await lege('start', { zeile1: 'Tagung', zeile2: 'Saal', noch: 'noch', anzeige: 'beides' });
    const daten = async () => (await stand()).produktion!.eintraege[0]!.daten as unknown as { zeile1: string; zeit: { uhrzeit: string } };
    await ui.goto(server.url + '/#live');
    const stift = ui.getByRole('button', { name: 'Startbild bearbeiten' });
    const vorab = ui.getByRole('region', { name: 'Vor dem Einblenden ändern' });
    await stift.click();
    await vorab.getByRole('button', { name: '5 Minuten später' }).click();
    await bis(async () => (await daten()).zeit.uhrzeit === '09:05');

    // Nur die erste Gruppe ist offen, zugeklappt steht der Inhalt darunter.
    await vorab.getByLabel('Zeile 1').fill('Kongress');
    await vorab.getByText('09:05, Uhrzeit und Countdown').click();
    await vorab.getByLabel('Beginn').fill('10:30');
    await vorab.getByLabel('Wort vor dem Countdown').waitFor();
    await vorab.getByLabel('Anzeige des Countdowns').selectOption('uhrzeit');
    await vorab.getByLabel('Wort vor dem Countdown').waitFor({ state: 'detached' });
    await bis(async () => (await daten()).zeit.uhrzeit === '10:30' && (await daten()).zeile1 === 'Kongress');
    assert.equal((await stand()).ebenen.length, 0, 'Ändern bringt nichts auf Sendung');

    // Einblenden nimmt auch mit, was gerade erst getippt ist.
    await vorab.getByLabel('Zeile 1').fill('Letzte Fassung');
    await vorab.getByRole('button', { name: 'Einblenden' }).click();
    await bis(async () => (await stand()).ebenen[0]?.daten.zeile1 === 'Letzte Fassung');
    await vorab.waitFor({ state: 'detached' });

    // Läuft die Grafik, öffnet der Stift ihr Formular bei „Auf Sendung“. Dort gilt weiter „Übernehmen“.
    await stift.click();
    await ui.locator('.lauf').getByRole('button', { name: 'Übernehmen' }).waitFor();
    await ui.locator('.lauf').getByRole('button', { name: 'Ausblenden' }).click();
    await bis(async () => (await stand()).ebenen.length === 0);
    await ui.getByText('Gerade ist nichts eingeblendet.').waitFor();
    assert.equal(await vorab.count(), 0, 'nach dem Ausblenden geht nichts von selbst auf');
  } finally {
    await befehl(server, '/api/sendung/aus');
    await fs.rm(ordner, { recursive: true });
    await befehl(server, '/api/sendung/neu-einlesen');
  }
});

test('Reihenfolge ändern, duplizieren und löschen', async () => {
  for (const name of ['A1', 'B2', 'C3']) await lege('bauchbinde', { name });
  const reihe = async () => (await stand()).produktion!.eintraege.map((e) => e.daten.name).join();
  await ui.goto(server.url + '/#vorbereiten');
  await zeile('C3').focus();
  await ui.keyboard.press('Alt+ArrowUp');
  await bis(async () => (await reihe()) === 'A1,C3,B2');
  await zeile('A1').dragTo(zeile('B2'), { targetPosition: { x: 100, y: 45 } });
  await bis(async () => (await reihe()) === 'C3,B2,A1');
  await zeile('B2').click();
  await ui.getByRole('button', { name: 'Duplizieren' }).click();
  await bis(async () => (await reihe()) === 'C3,B2,B2,A1');
  await ui.getByRole('button', { name: 'Löschen' }).click();
  assert.equal(await reihe(), 'C3,B2,B2,A1', 'erst nach der Rückfrage');
  await ui.getByRole('button', { name: 'Wirklich löschen?' }).click();
  await bis(async () => (await reihe()) === 'C3,B2,A1');
});

test('Logos: Liste anlegen, hochladen, umbenennen, ausschalten, entfernen', async () => {
  await ui.goto(server.url + '/#logos');
  await ui.getByRole('button', { name: 'Neue Liste' }).click();
  await ui.getByLabel('Name der neuen Liste').fill('Partner & Förderer');
  await ui.getByRole('button', { name: 'Anlegen' }).click();
  await ui.locator('.logos input[type=file]').setInputFiles([LOGO, LOGO]);
  const liste = async () => (await stand()).produktion!.listen.find((l) => l.id === 'partner-foerderer');
  await bis(async () => (await liste())?.eintraege.length === 2);
  assert.deepEqual((await liste())!.eintraege.map((e) => e.bild), ['partner-foerderer/logo.png', 'partner-foerderer/logo-2.png']);
  const karte = ui.locator('.lkarte').first();
  assert.ok(await bis(() => karte.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)));
  await karte.getByLabel('Name des Logos').fill('Firma Eins');
  await karte.getByLabel('Name des Logos').press('Enter');
  await karte.getByLabel('Anzeigen').click();
  await bis(async () => (await liste())!.eintraege[0]!.name === 'Firma Eins' && !(await liste())!.eintraege[0]!.aktiv);
  await ui.locator('.lkarte').nth(1).getByRole('button', { name: 'Entfernen' }).click();
  await bis(async () => (await liste())!.eintraege.length === 1);
  await ui.getByRole('button', { name: 'Liste löschen' }).click();
  await ui.getByRole('dialog').getByRole('button', { name: 'Löschen' }).click();
  await bis(async () => !(await liste()));
});

test('Importieren: ZIP mit Rückfrage vor dem Ersetzen, Tabelle mit Spaltenzuordnung', async () => {
  const zip = { name: 'paket.zip', mimeType: 'application/zip', buffer: baueZip({ 'bauchbinde/vorlage.json': JSON.stringify({ format: 1, name: 'Bauchbinde neu', ebene: 2, aufloesung: { breite: 1920, hoehe: 1080 }, felder: [{ id: 'name', typ: 'text', label: 'Name' }, { id: 'ort', typ: 'text', label: 'Klinik (leer = ohne)' }] }), 'bauchbinde/index.html': '<script>window.update = window.play = () => {};</script>' }) };
  const alt = path.join(t.pfad, 'Produktionen', 'Beispiel-Produktion', 'vorlagen', 'bauchbinde');
  const sicherung = path.join(t.pfad, 'bauchbinde');
  await fs.cp(alt, sicherung, { recursive: true });
  try {
    await ui.goto(server.url);
    await ui.getByRole('button', { name: 'Importieren' }).click();
    const dateien = ui.locator('dialog input[type=file]');
    await dateien.setInputFiles(zip);
    await ui.getByRole('dialog', { name: 'Vorhandene Vorlagen ersetzen?' }).getByRole('button', { name: 'Abbrechen' }).click();
    await ui.getByText('wurde nicht importiert').waitFor();
    assert.equal((await stand()).produktion!.vorlagen.find((v) => v.id === 'bauchbinde')!.vorlage!.name, 'Bauchbinde');
    await dateien.setInputFiles(zip);
    await ui.getByRole('button', { name: 'Ersetzen' }).click();
    // Unter Windows kann der Virenscanner den Ordner ein paar Sekunden festhalten.
    assert.match((await ui.getByText(/ist importiert\.|„paket\.zip“: /).textContent({ timeout: 25_000 }))!, /^Die Vorlage „bauchbinde“ ist importiert\./);
    await bis(async () => (await stand()).produktion!.vorlagen.find((v) => v.id === 'bauchbinde')!.vorlage!.name === 'Bauchbinde neu');

    await dateien.setInputFiles({ name: 'referenten.csv', mimeType: 'text/csv', buffer: Buffer.from('Raum;Klinik;Name\n1;Musterstadt;Dr. Müller\n2;;Dr. Weiß\n') });
    await ui.getByRole('button', { name: '2 Grafiken übernehmen' }).click();
    await ui.getByRole('button', { name: 'Grafiken ansehen' }).click();
    await zeile('Dr. Weiß').waitFor();
    assert.deepEqual((await stand()).produktion!.eintraege.map((e) => [e.daten.name, e.daten.ort]), [['Dr. Müller', 'Musterstadt'], ['Dr. Weiß', '']]);
  } finally {
    await fs.rm(alt, { recursive: true });
    await fs.cp(sicherung, alt, { recursive: true });
    await befehl(server, '/api/sendung/neu-einlesen');
  }
});

test('Produktionswechsel fragt nach, solange etwas auf Sendung ist', async () => {
  await befehl(server, '/api/produktionen', { name: 'Zweite', aufloesung: { breite: 1080, hoehe: 1920 }, auswaehlen: false });
  await befehl(server, '/api/sendung/zeigen', { vorlage: 'bauchbinde', daten: { name: 'Bleibt' } });
  await ui.goto(server.url);
  await ui.getByRole('button', { name: 'Beispiel-Produktion' }).click();
  await ui.getByRole('button', { name: 'Zweite öffnen' }).click();
  const frage = ui.getByRole('dialog', { name: 'Produktion wechseln?' });
  await frage.getByRole('button', { name: 'Abbrechen' }).click();
  assert.equal((await stand()).ebenen.length, 1, 'nach Abbrechen läuft die Grafik weiter');
  await ui.getByRole('button', { name: 'Zweite öffnen' }).click();
  await frage.getByRole('button', { name: 'Wechseln, alles ausblenden' }).click();
  await bis(async () => (await stand()).produktion!.id === 'Zweite');
  assert.equal((await stand()).ebenen.length, 0);
  // Der neue Stand kann vor dem Schließen des Dialogs ankommen.
  await ui.getByRole('dialog').waitFor({ state: 'hidden' });
  await ui.getByRole('button', { name: 'Zweite', exact: true }).waitFor();
});

test('Produktionen archivieren, zurückholen und löschen, auch die offene und die letzte', async () => {
  const aufloesung = { breite: 1920, hoehe: 1080 };
  const vorhanden = (await (await fetch(server.url + '/api/produktionen')).json()) as { id: string }[];
  for (const p of vorhanden) if (p.id !== 'Beispiel-Produktion') await befehl(server, `/api/produktionen/${p.id}`, undefined, 'DELETE');
  for (const name of ['Messe', 'Turnier']) await befehl(server, '/api/produktionen', { name, aufloesung, auswaehlen: false });
  const da = (id: string) => fs.access(path.join(t.pfad, 'Produktionen', id)).then(() => true, () => false);
  const dialog = ui.getByRole('dialog', { name: 'Produktion und Ausgabe' });
  const knopf = (name: string) => ui.getByRole('button', { name, exact: true });
  /** Öffnet das Menü „⋯“ einer Produktion und klickt darin. */
  const mehr = async (name: string, was: string) => {
    await knopf(`Mehr zu ${name}`).click();
    await knopf(`${name} ${was}`).click();
  };
  const { id } = await lege('bauchbinde', { name: 'Läuft' });
  await befehl(server, `/api/eintraege/${id}/zeigen`);
  await ui.goto(server.url);
  await ui.getByTitle('Produktion und Ausgabe').click();
  await knopf('Mehr zu Beispiel-Produktion').click();
  await knopf('Beispiel-Produktion löschen').waitFor();
  assert.ok(await knopf('Beispiel-Produktion löschen').isDisabled(), 'was auf Sendung ist, lässt sich nicht löschen');
  assert.ok(await knopf('Beispiel-Produktion archivieren').isDisabled());
  await ui.keyboard.press('Escape');
  await knopf('Beispiel-Produktion löschen').waitFor({ state: 'hidden' });
  assert.ok(await dialog.isVisible(), 'Esc schließt nur das Menü');
  await befehl(server, '/api/sendung/aus');

  await mehr('Messe', 'archivieren');
  await dialog.getByText('Archiv (1)').click();
  await mehr('Messe', 'zurückholen');
  await knopf('Messe öffnen').waitFor();

  await mehr('Turnier', 'löschen');
  const frage = ui.getByRole('dialog', { name: 'Produktion „Turnier“ löschen?' });
  await frage.getByText('nicht rückgängig').waitFor();
  await frage.getByRole('button', { name: 'Abbrechen' }).click();
  assert.ok(await da('Turnier'));
  await mehr('Turnier', 'löschen');
  await frage.getByRole('button', { name: 'Löschen' }).click();
  await knopf('Turnier öffnen').waitFor({ state: 'detached' });
  assert.equal(await da('Turnier'), false);

  // Die offene archivieren: Die nächste öffnet sich, der Dialog bleibt.
  await mehr('Beispiel-Produktion', 'archivieren');
  await dialog.getByRole('heading', { name: 'Messe' }).waitFor();
  await mehr('Messe', 'löschen');
  await ui.getByRole('dialog', { name: 'Produktion „Messe“ löschen?' }).getByRole('button', { name: 'Löschen' }).click();

  // Keine mehr offen: Das Archiv ist trotzdem erreichbar.
  const leer = ui.getByRole('dialog', { name: 'Neue Produktion' });
  await leer.getByText('Archiv (1)').click();
  await mehr('Beispiel-Produktion', 'zurückholen');
  await leer.getByRole('button', { name: 'Beispiel-Produktion öffnen' }).click();
  await bis(async () => (await stand()).produktion?.id === 'Beispiel-Produktion');
  await leer.waitFor({ state: 'detached' });
});

test('Produktion und Ausgabe zeigt immer nur ein Thema, Umbenennen und Adressen gehen', async () => {
  await ui.goto(server.url);
  const dialog = ui.getByRole('dialog', { name: 'Produktion und Ausgabe' });
  await thema(ui, 'OBS und vMix');
  await dialog.getByText(`http://localhost:${server.port}/ausgabe`, { exact: true }).waitFor();
  assert.equal(await dialog.getByText('Andere Produktionen').count(), 0);
  // Der reine Server hat keine Bildschirme und kein NDI, also fehlen diese Themen.
  assert.equal(await dialog.getByText('NDI', { exact: true }).count(), 0);

  await dialog.getByRole('navigation').getByRole('button', { name: 'Produktion' }).first().click();
  await dialog.getByRole('button', { name: 'Name und Auflösung ändern' }).click();
  await ui.getByLabel('Name der Produktion').fill('Umbenannt');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  try {
    await dialog.getByRole('heading', { name: 'Umbenannt' }).waitFor();
    await dialog.getByRole('button', { name: 'Name und Auflösung ändern' }).waitFor();
    await dialog.getByRole('button', { name: 'Neue Produktion' }).click();
    await bis(() => ui.evaluate(() => document.activeElement?.id === 'prod-name'));
    await ui.getByRole('dialog', { name: 'Neue Produktion' }).getByRole('button', { name: 'Abbrechen' }).click();
    await dialog.waitFor();
    await ui.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
  } finally {
    await befehl(server, '/api/produktionen/Beispiel-Produktion', { name: 'Beispiel-Produktion' }, 'PUT');
  }
});

test('Fehler einer Vorlage erscheinen verständlich in der Bedienoberfläche', async () => {
  const ordner = path.join(t.pfad, 'Produktionen', 'Beispiel-Produktion', 'vorlagen');
  await fs.mkdir(path.join(ordner, 'kaputt'));
  await fs.writeFile(path.join(ordner, 'kaputt', 'vorlage.json'), JSON.stringify({ format: 1, name: 'Kaputt', ebene: 4, aufloesung: { breite: 1920, hoehe: 1080 }, felder: [] }));
  await fs.writeFile(path.join(ordner, 'kaputt', 'index.html'), '<script>window.update = () => {}; window.play = () => { throw new Error("Absicht"); };</script>');
  await fs.mkdir(path.join(ordner, 'leer'));
  await befehl(server, '/api/sendung/neu-einlesen');
  try {
    // Die Ausgabe meldet Fehler, der Monitor in der Oberfläche schweigt.
    const ausgabe = await ui.context().newPage();
    await ausgabe.goto(server.url + '/ausgabe');
    await ui.goto(server.url + '/#vorbereiten');
    await ui.getByText('Noch keine Grafik vorbereitet').waitFor();
    await befehl(server, '/api/sendung/zeigen', { vorlage: 'kaputt' });
    await ui.locator('.hinweis').filter({ hasText: 'play() ist fehlgeschlagen: Absicht' }).waitFor();
    await ui.getByRole('button', { name: 'Neue Grafik' }).first().click();
    await ui.locator('.kachel').filter({ hasText: 'Kaputt' }).getByText('Fehler in der Vorlage').waitFor();
    await ui.getByText('Die Vorlage „leer“ ist noch nicht fertig').waitFor();
    await ui.getByRole('button', { name: 'Ansehen' }).click();
    await ui.getByRole('heading', { name: 'leer' }).waitFor();
    await ui.locator('.zeile').filter({ hasText: 'Kaputt' }).click();
    await ui.getByText('Fehler beim Abspielen: Absicht').waitFor();
  } finally {
    await befehl(server, '/api/sendung/aus');
    for (const n of ['kaputt', 'leer']) await fs.rm(path.join(ordner, n), { recursive: true });
    await befehl(server, '/api/sendung/neu-einlesen');
  }
});

test('Tastenkürzel blenden Grafiken ein und aus, aber nicht beim Tippen', async () => {
  await lege('bauchbinde', { name: 'Anna' });
  await lege('spielstand', {}, { name: 'Finale', taste: '2' });
  await ui.goto(server.url + '/#vorbereiten');
  await ui.getByText('Weitere Einstellungen').click();
  await ui.getByLabel('Taste im Bereich „Live“').selectOption('A');
  await bis(async () => (await stand()).produktion!.eintraege[0]!.taste === 'A');
  await ui.keyboard.press('2');
  await tab('Live').click();
  await ui.locator('.kachel kbd').getByText('A', { exact: true }).waitFor();
  assert.equal((await stand()).ebenen.length, 0, 'in "Vorbereiten" schalten die Tasten nichts');

  const laufend = async () => (await stand()).ebenen.map((e) => e.vorlage).join();
  await ui.keyboard.press('a');
  await bis(async () => (await laufend()) === 'bauchbinde');
  await ui.keyboard.press('2');
  await bis(async () => (await laufend()) === 'spielstand,bauchbinde');
  await ui.getByText('2 auf Sendung').waitFor();
  await ui.keyboard.press('a');
  await bis(async () => (await laufend()) === 'spielstand');

  await ui.getByLabel('Grafik suchen').pressSequentially('a2');
  await ui.keyboard.press('Delete');
  await ui.keyboard.press('Control+2');
  await ui.getByLabel('Grafik suchen').fill('');
  await ui.getByLabel('Grafik suchen').blur();
  assert.equal(await laufend(), 'spielstand', 'Tippen im Suchfeld schaltet nichts');
  await ui.keyboard.press('Delete');
  await bis(async () => (await laufend()) === '');
});

test('Tasten wirken, sobald „Live“ zu sehen ist', async () => {
  await lege('bauchbinde', { name: 'Anna' }, { taste: 'A' });
  await ui.goto(server.url + '/#vorbereiten');
  await zeile('Anna').waitFor();
  // Drückt die Taste im selben Augenblick, in dem die Grafik in "Live" erscheint.
  await ui.evaluate(() => {
    const beobachter = new MutationObserver(() => {
      if (!document.querySelector('.kachel')) return;
      beobachter.disconnect();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    });
    beobachter.observe(document.body, { childList: true, subtree: true });
  });
  await tab('Live').click();
  await bis(async () => (await stand()).ebenen.length === 1);
});

test('ein Formular springt nicht mehr um, wenn man schon hineingeklickt hat', async () => {
  // Klickt im selben Augenblick in das Feld "Name", in dem es erscheint, und meldet, welches Feld danach den Fokus hat.
  const klickeSofort = (feld: string) =>
    ui.evaluate((feld) => {
      const beobachter = new MutationObserver(() => {
        const el = document.querySelector<HTMLElement>(feld);
        if (!el || document.querySelector('dialog')) return;
        beobachter.disconnect();
        el.focus();
        setTimeout(() => (document.body.dataset.fokus = document.activeElement?.id || 'nichts'), 300);
      });
      delete document.body.dataset.fokus;
      beobachter.observe(document.body, { childList: true, subtree: true });
    }, feld);
  const fokus = () => bis(() => ui.evaluate(() => document.body.dataset.fokus));

  await ui.goto(server.url);
  await ui.getByRole('button', { name: 'Neue Grafik' }).first().click();
  await klickeSofort('#feld-name');
  await ui.locator('.kachel').filter({ hasText: 'Bauchbinde' }).click();
  assert.equal(await fokus(), 'feld-name', 'neue Grafik');

  await tab('Live').click();
  await ui.locator('.kachel').click();
  await klickeSofort('#live-2-name');
  await ui.getByRole('button', { name: 'Ändern' }).click();
  assert.equal(await fokus(), 'live-2-name', 'Ändern auf Sendung');

  // Ohne Klick steht der Cursor bei einer neuen Grafik im ersten Textfeld.
  await tab('Vorbereiten').click();
  await ui.getByRole('button', { name: 'Neue Grafik' }).first().click();
  await ui.locator('dialog .kachel').filter({ hasText: 'Bauchbinde' }).click();
  await bis(() => ui.evaluate(() => document.activeElement?.id === 'feld-bezeichnung'));
});

test('ein anderes Gerät braucht die PIN, und am Grafik-PC lässt sich der Zugang ausschalten', async () => {
  const ip = netzwerkAdressen()[0]?.ip;
  assert.ok(ip, 'dieser Test braucht einen Netzwerkanschluss');
  await ui.goto(server.url);
  await thema(ui, 'Andere Geräte');
  const wahl = ui.getByRole('radiogroup', { name: 'Bedienung von anderen Geräten' });
  await wahl.getByRole('radio', { name: 'Mit PIN' }).click();
  const pin = await ui.getByLabel('PIN', { exact: true }).inputValue();
  assert.match(pin, /^\d{6}$/);
  await ui.getByRole('img', { name: `QR-Code für http://${ip}:${server.port}/` }).waitFor();

  const handy = await (await kontext({ width: 390, height: 800 })).newPage();
  try {
    await handy.goto(`http://${ip}:${server.port}/`);
    await handy.getByLabel('PIN').fill('0000');
    await handy.getByRole('button', { name: 'Verbinden' }).click();
    await handy.getByText('Diese PIN stimmt nicht.').waitFor();
    await handy.getByLabel('PIN').fill(pin);
    await handy.keyboard.press('Enter');
    await handy.getByText('Noch keine Grafik vorbereitet').waitFor();
    await handy.reload();
    await handy.getByText('Noch keine Grafik vorbereitet').waitFor();
    await thema(handy, 'Andere Geräte');
    await handy.getByRole('img', { name: /^QR-Code/ }).waitFor();
    assert.equal(await handy.getByRole('radiogroup').count(), 0, 'einstellen geht nur am Grafik-PC');

    await wahl.getByRole('radio', { name: 'Aus' }).click();
    await ui.getByRole('img', { name: /^QR-Code/ }).waitFor({ state: 'detached' });
    await handy.getByText('Bedienung ausgeschaltet').waitFor();
    await wahl.getByRole('radio', { name: 'Frei' }).click();
    await handy.getByText('Noch keine Grafik vorbereitet').waitFor();
  } finally {
    await handy.context().close();
    await befehl(server, '/api/zugriff', { modus: 'frei' }, 'PUT');
  }
});

test('Companion-Modul lässt sich herunterladen, wenn es eingebaut ist', async (k) => {
  await ui.goto(server.url);
  const { companionModul } = (await (await fetch(server.url + '/api/info')).json()) as Info;
  if (!companionModul) {
    await ui.getByTitle('Produktion und Ausgabe').click();
    await ui.getByText('Andere Geräte').waitFor();
    assert.equal(await ui.getByText('Stream Deck').count(), 0);
    return k.skip('ohne „npm run companion“ gebaut');
  }
  await thema(ui, 'Stream Deck');
  const knopf = ui.getByRole('link', { name: 'Modul herunterladen' });
  const [datei] = await Promise.all([ui.waitForEvent('download'), knopf.click()]);
  assert.equal(datei.suggestedFilename(), 'Offline-Grafiktool-Companion-Modul.tgz');
  assert.deepEqual([...(await fs.readFile(await datei.path())).subarray(0, 2)], [0x1f, 0x8b], 'gzip-Datei');
});
