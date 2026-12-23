// Standardordner und eigener Speicherort je Produktion.
import assert from 'node:assert/strict';
import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { starteKern, type Kern } from '../../src/kern/server.ts';
import type { ProduktionKurz, ZustandNachricht } from '../../src/kern/typen.ts';
import { baueZip, tempOrdner } from './hilfen.ts';

let kern: Kern;
let t: Awaited<ReturnType<typeof tempOrdner>>;
const p = (...teile: string[]) => path.join(t.pfad, ...teile);
const GROESSE = { breite: 1920, hoehe: 1080 };

async function starte(): Promise<void> {
  kern = await starteKern({ produktionenOrdner: p('Urspruenglich'), oberflaecheOrdner: t.pfad, einstellungenDatei: p('einstellungen.json'), beispielProduktion: true, port: 0, host: '127.0.0.1', version: 'test' });
}
async function api(pfad: string, methode = 'GET', koerper?: unknown, kopf: Record<string, string> = {}): Promise<{ status: number; daten: any }> {
  const res = await fetch(`http://127.0.0.1:${kern.port}/api/${pfad}`, { method: methode, headers: kopf, body: koerper === undefined ? undefined : koerper instanceof Buffer ? koerper : JSON.stringify(koerper) });
  return { status: res.status, daten: await res.json() };
}
const liste = async () => (await api('produktionen')).daten as ProduktionKurz[];
const ids = async () => (await liste()).map((x) => x.id);
const gewaehlt = async () => ((await api('zustand')).daten as ZustandNachricht).produktion?.id ?? null;
const lege = (name: string, ordner?: string) => api('produktionen', 'POST', { name, aufloesung: GROESSE, ordner });
const standard = (ordner: string | null) => api('speicherort', 'PUT', { ordner });
const verschiebe = (id: string, ordner: string | null) => api(`produktionen/${id}/verschieben`, 'POST', { ordner });
const gut = (r: { status: number; daten: any }) => assert.ok(r.status < 300, JSON.stringify(r.daten));
async function vorlage(id: string): Promise<void> {
  gut(await api('import?name=x.zip&ersetzen=1', 'POST', baueZip({ [`${id}/vorlage.json`]: JSON.stringify({ format: 1, name: id, felder: [] }), [`${id}/index.html`]: '<!DOCTYPE html><html></html>' }), { 'x-grafiktool-platz': 'a' }));
}

beforeEach(async () => {
  t = await tempOrdner();
  await fs.mkdir(p('Neu'));
  await fs.mkdir(p('Stick'));
  await starte();
});
afterEach(async () => {
  await kern.stoppen();
  await t.weg();
});

test('neuer Standardordner: Neues entsteht dort, Vorhandenes bleibt liegen und in der Liste, auch nach einem Neustart', async () => {
  gut(await standard(p('Neu')));
  assert.equal(await gewaehlt(), 'Beispiel-Produktion', 'die offene Produktion bleibt offen');
  gut(await lege('Berlin'));
  assert.ok(existsSync(p('Neu', 'Berlin', 'produktion.json')));
  for (let i = 0; i < 2; i++) {
    const l = await liste();
    assert.deepEqual(l.map((x) => [x.id, x.ordner]), [['Beispiel-Produktion', p('Urspruenglich')], ['Berlin', undefined]]);
    await kern.stoppen();
    await starte();
  }
  assert.equal(await gewaehlt(), 'Berlin');
  gut(await standard(null));
  assert.deepEqual((await liste()).map((x) => [x.id, x.ordner]), [['Beispiel-Produktion', undefined], ['Berlin', p('Neu')]]);
});

test('je Produktion ein eigener Ort beim Anlegen, der Name bleibt eindeutig', async () => {
  gut(await lege('Berlin'));
  const r = await lege('Berlin', p('Stick'));
  gut(r);
  assert.equal(r.daten.id, 'Berlin-2');
  assert.ok(existsSync(p('Stick', 'Berlin-2', 'produktion.json')));
  await fs.writeFile(p('Stick', 'Berlin-2', 'medien', 'a.png'), 'x');
  assert.equal((await fetch(`http://127.0.0.1:${kern.port}/p/Berlin-2/medien/a.png`)).status, 200);
});

test('verschieben nimmt alle Dateien mit, die Produktion bleibt offen und bearbeitbar', async () => {
  gut(await lege('Berlin'));
  await vorlage('titel');
  const datei = p('Urspruenglich', 'Berlin', 'medien', 'a.png');
  await fs.writeFile(datei, 'inhalt');
  await fs.utimes(datei, 1000, 1000);
  gut(await verschiebe('Berlin', p('Stick')));
  assert.equal(await gewaehlt(), 'Berlin');
  assert.equal(existsSync(p('Urspruenglich', 'Berlin')), false);
  assert.equal((await fs.stat(p('Stick', 'Berlin', 'medien', 'a.png'))).mtimeMs, 1000_000, 'Änderungszeit bleibt, sonst lädt der Notfall-PC alles neu');
  assert.deepEqual((await fs.readdir(p('Stick'))), ['Berlin'], 'keine Reste');
  await vorlage('zweite');
  assert.ok(existsSync(p('Stick', 'Berlin', 'vorlagen', 'zweite', 'index.html')));
  const zurueck = () => api('verlauf/zurueck', 'POST', {}, { 'x-grafiktool-platz': 'a' });
  gut(await zurueck());
  assert.equal(existsSync(p('Stick', 'Berlin', 'vorlagen', 'zweite')), false);
  assert.equal((await zurueck()).status, 400, 'was vor dem Verschieben war, ist nicht mehr aufgehoben');
  gut(await verschiebe('Berlin', null));
  assert.ok(existsSync(p('Urspruenglich', 'Berlin', 'produktion.json')));
  assert.equal((await liste()).find((x) => x.id === 'Berlin')!.ordner, undefined);
});

test('verschieben auf ein anderes Laufwerk', { skip: !existsSync('/dev/shm') }, async () => {
  const anderes = await fs.mkdtemp('/dev/shm/grafiktool-');
  try {
    gut(await lege('Berlin'));
    await vorlage('titel');
    gut(await verschiebe('Berlin', anderes));
    assert.ok(existsSync(path.join(anderes, 'Berlin', 'vorlagen', 'titel', 'index.html')));
    assert.deepEqual((await fs.readdir(p('Urspruenglich'))).filter((n) => n.startsWith('.') || n === 'Berlin'), []);
    // Einspielen, Ersetzen und Löschen dürfen nicht über Laufwerksgrenzen umbenennen.
    await vorlage('titel');
    await vorlage('zweite');
    assert.equal((await api('vorlagen/titel', 'DELETE', undefined, { 'x-grafiktool-platz': 'a' })).status, 200);
    gut(await api('produktionen/Berlin', 'DELETE'));
    assert.deepEqual(await ids(), ['Beispiel-Produktion']);
    assert.equal(existsSync(path.join(anderes, 'Berlin')), false);
  } finally {
    await fs.rm(anderes, { recursive: true, force: true });
  }
});

test('was auf Sendung ist, wird nicht verschoben', async () => {
  gut(await lege('Berlin'));
  await vorlage('titel');
  gut(await api('sendung/zeigen', 'POST', { vorlage: 'titel' }));
  const r = await verschiebe('Berlin', p('Stick'));
  assert.equal(r.status, 400);
  assert.match(r.daten.fehler, /auf Sendung/);
  gut(await verschiebe('Beispiel-Produktion', p('Stick')));
  assert.equal(((await api('zustand')).daten as ZustandNachricht).ebenen.length, 1);
});

test('unpassende Ordner werden abgelehnt, nichts ändert sich', async () => {
  gut(await lege('Berlin'));
  await fs.mkdir(p('Stick', 'Berlin'));
  await fs.writeFile(p('datei.txt'), 'x');
  for (const [ordner, text] of [
    ['relativ', /vollständig/],
    [p('gibt-es-nicht'), /nicht erreichbar/],
    [p('datei.txt'), /nicht erreichbar/],
    [p('Urspruenglich', 'Beispiel-Produktion'), /Produktion/],
    [p('Urspruenglich', 'Beispiel-Produktion', 'medien'), /Produktion/],
  ] as const) {
    for (const r of [await verschiebe('Berlin', ordner), await standard(ordner), await lege('Neu', ordner)]) {
      assert.equal(r.status, 400, ordner);
      assert.match(r.daten.fehler, text);
    }
  }
  const r = await verschiebe('Berlin', p('Stick'));
  assert.equal(r.status, 400);
  assert.match(r.daten.fehler, /schon/);
  assert.deepEqual(await ids(), ['Beispiel-Produktion', 'Berlin']);
  // Gleiche Kennung im neuen Standardordner: sonst wäre eine der beiden unsichtbar.
  await fs.cp(p('Urspruenglich', 'Berlin'), p('Neu', 'Berlin'), { recursive: true });
  const s = await standard(p('Neu'));
  assert.equal(s.status, 400);
  assert.match(s.daten.fehler, /Berlin/);
});

test('ist der Ort einer Produktion nicht erreichbar, bleibt sie in der Liste und geht nicht verloren', async () => {
  gut(await lege('Berlin', p('Stick')));
  await kern.stoppen();
  await fs.rename(p('Stick'), p('abgezogen'));
  await starte();
  assert.equal(await gewaehlt(), 'Beispiel-Produktion');
  const da = async () => (await liste()).find((x) => x.id === 'Berlin');
  assert.equal((await da())?.fehlt, true);
  assert.equal((await da())?.name, 'Berlin');
  for (const r of [await api('sendung/produktion', 'POST', { id: 'Berlin' }), await api('produktionen/Berlin', 'PUT', { name: 'X' }), await verschiebe('Berlin', null)]) {
    assert.equal(r.status, 400);
    assert.match(r.daten.fehler, /nicht erreichbar/);
  }
  assert.equal(existsSync(p('Stick')), false, 'kein Ersatzordner');
  gut(await lege('Berlin'));
  assert.equal(await gewaehlt(), 'Berlin-2');
  await fs.rename(p('abgezogen'), p('Stick'));
  assert.equal((await da())?.fehlt, undefined);
  gut(await api('sendung/produktion', 'POST', { id: 'Berlin' }));
});

const LAUFWERK = { skip: process.platform === 'win32' && 'Windows benennt keinen Ordner um, den das Programm beobachtet' };

test('eine nicht erreichbare Produktion lässt sich aus der Liste nehmen, ihre Dateien bleiben', LAUFWERK, async () => {
  gut(await lege('Berlin', p('Stick')));
  gut(await api('sendung/produktion', 'POST', { id: 'Beispiel-Produktion' }));
  await fs.rename(p('Stick'), p('abgezogen'));
  gut(await api('produktionen/Berlin', 'DELETE'));
  assert.deepEqual(await ids(), ['Beispiel-Produktion']);
  assert.ok(existsSync(p('abgezogen', 'Berlin', 'produktion.json')));
  const e = JSON.parse(await fs.readFile(p('einstellungen.json'), 'utf8'));
  assert.equal((e.geloescht ?? []).includes('Berlin'), false, 'der Notfall-PC behält seine Kopie');
});

test('fehlt der Standardordner beim Start, legt das Programm nichts Falsches an', async () => {
  gut(await standard(p('Neu')));
  await kern.stoppen();
  await fs.rename(p('Neu'), p('abgezogen'));
  await starte();
  assert.equal(existsSync(p('Neu')), false);
  const s = (await api('speicherort')).daten;
  assert.equal(s.erreichbar, false);
  const r = await lege('Berlin');
  assert.equal(r.status, 400);
  assert.match(r.daten.fehler, /nicht erreichbar/);
  gut(await lege('Berlin', p('Stick')));
  assert.deepEqual(await ids(), ['Beispiel-Produktion', 'Berlin']);
});

test('verschwindet der Ort der offenen Produktion, bleibt sie auf Sendung', LAUFWERK, async () => {
  gut(await lege('Berlin', p('Stick')));
  await vorlage('titel');
  gut(await api('sendung/zeigen', 'POST', { vorlage: 'titel' }));
  await fs.rename(p('Stick'), p('abgezogen'));
  const r = await api('sendung/neu-einlesen', 'POST', {});
  assert.equal(r.status, 400);
  assert.match(r.daten.fehler, /nicht erreichbar/);
  assert.equal(((await api('zustand')).daten as ZustandNachricht).ebenen.length, 1);
});

test('Änderungen im Ordner einer Produktion an einem anderen Ort kommen von selbst an', async () => {
  gut(await lege('Berlin', p('Stick')));
  await fs.mkdir(p('Stick', 'Berlin', 'vorlagen', 'neu'));
  await fs.writeFile(p('Stick', 'Berlin', 'vorlagen', 'neu', 'vorlage.json'), JSON.stringify({ format: 1, name: 'Neu', felder: [] }));
  await fs.writeFile(p('Stick', 'Berlin', 'vorlagen', 'neu', 'index.html'), '<!DOCTYPE html><html></html>');
  for (let i = 0; ; i++) {
    if (((await api('zustand')).daten as ZustandNachricht).produktion?.vorlagen.some((v) => v.id === 'neu')) break;
    assert.ok(i < 40, 'nicht bemerkt');
    await new Promise((ok) => setTimeout(ok, 100));
  }
});
