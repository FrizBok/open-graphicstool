// Produktionen archivieren, zurückholen und löschen.
import assert from 'node:assert/strict';
import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { starteKern, type Kern } from '../../src/kern/server.ts';
import type { ProduktionKurz, ZustandNachricht } from '../../src/kern/typen.ts';
import { baueZip, tempOrdner } from './hilfen.ts';

let kern: Kern;
let t: Awaited<ReturnType<typeof tempOrdner>>;
let papierkorb: ((pfad: string) => Promise<void>) | undefined;
const ordner = (...teile: string[]) => path.join(t.pfad, 'Produktionen', ...teile);

async function starte(): Promise<void> {
  kern = await starteKern({ produktionenOrdner: ordner(), oberflaecheOrdner: t.pfad, einstellungenDatei: path.join(t.pfad, 'einstellungen.json'), papierkorb, port: 0, host: '127.0.0.1', version: 'test' });
}
async function api(pfad: string, methode = 'GET', koerper?: unknown): Promise<{ status: number; daten: any }> {
  const res = await fetch(`http://127.0.0.1:${kern.port}/api/${pfad}`, { method: methode, body: koerper === undefined ? undefined : koerper instanceof Buffer ? koerper : JSON.stringify(koerper) });
  return { status: res.status, daten: await res.json() };
}
const gewaehlt = async () => ((await api('zustand')).daten as ZustandNachricht).produktion?.id ?? null;
const liste = async () => ((await api('produktionen')).daten as ProduktionKurz[]).map((p) => (p.archiviert ? `(${p.id})` : p.id));
const archiviere = (id: string, archiviert = true) => api(`produktionen/${id}`, 'PUT', { archiviert });
const inCompanion = async () => JSON.stringify((await api('steuerung')).daten.beschreibung);

// Drei Produktionen, "Berlin" ist gewählt.
beforeEach(async () => {
  t = await tempOrdner();
  papierkorb = undefined;
  await starte();
  for (const name of ['Aachen', 'Celle', 'Berlin']) assert.equal((await api('produktionen', 'POST', { name, aufloesung: { breite: 1920, hoehe: 1080 } })).status, 201);
});
afterEach(async () => {
  await kern.stoppen();
  await t.weg();
});

async function aufSendung(): Promise<void> {
  const v = ordner('Berlin', 'vorlagen', 'titel');
  await fs.mkdir(v, { recursive: true });
  await fs.writeFile(path.join(v, 'vorlage.json'), JSON.stringify({ format: 1, name: 'Titel', felder: [] }));
  await fs.writeFile(path.join(v, 'index.html'), '<!DOCTYPE html><html></html>');
  await api('sendung/neu-einlesen', 'POST', {});
  assert.equal((await api('sendung/zeigen', 'POST', { vorlage: 'titel' })).status, 200);
}

test('archivieren und zurückholen, die Dateien bleiben unverändert', async () => {
  await fs.writeFile(ordner('Aachen', 'medien', 'logo.png'), 'x');
  assert.equal((await archiviere('Aachen')).status, 200);
  assert.deepEqual(await liste(), ['(Aachen)', 'Berlin', 'Celle']);
  assert.equal(await gewaehlt(), 'Berlin', 'die offene Produktion bleibt offen');
  assert.ok(existsSync(ordner('Aachen', 'medien', 'logo.png')));
  assert.equal((await archiviere('Aachen', false)).status, 200);
  assert.deepEqual(await liste(), ['Aachen', 'Berlin', 'Celle']);
  assert.equal('archiviert' in JSON.parse(await fs.readFile(ordner('Aachen', 'produktion.json'), 'utf8')), false);
});

test('Umbenennen lässt eine archivierte Produktion im Archiv', async () => {
  await archiviere('Aachen');
  await api('produktionen/Aachen', 'PUT', { name: 'Neu' });
  assert.deepEqual(await liste(), ['Berlin', 'Celle', '(Aachen)']);
});

test('was im Archiv liegt, lässt sich nicht öffnen und steht nicht in Companion', async () => {
  await archiviere('Aachen');
  const r = await api('sendung/produktion', 'POST', { id: 'Aachen' });
  assert.equal(r.status, 400);
  assert.match(r.daten.fehler, /Archiv/);
  const b = await inCompanion();
  assert.ok(b.includes('Celle') && !b.includes('Aachen'));
  assert.equal((await api('steuerung', 'POST', { befehl: 'produktion', werte: { produktion: 'Aachen', erzwingen: false } })).status, 400);
  assert.equal(await gewaehlt(), 'Berlin');
});

test('die offene Produktion archivieren öffnet eine andere, zuletzt ist keine mehr offen', async () => {
  await archiviere('Berlin');
  assert.equal(await gewaehlt(), 'Aachen');
  await archiviere('Aachen');
  assert.equal(await gewaehlt(), 'Celle');
  await archiviere('Celle');
  assert.equal(await gewaehlt(), null);
  await kern.stoppen();
  await starte();
  assert.equal(await gewaehlt(), null, 'auch nach einem Neustart öffnet sich nichts aus dem Archiv');
});

test('löschen entfernt den Ordner, auch bei der offenen Produktion', async () => {
  assert.equal((await api('produktionen/Aachen', 'DELETE')).status, 200);
  assert.equal(await gewaehlt(), 'Berlin');
  assert.equal((await api('produktionen/Berlin', 'DELETE')).status, 200);
  assert.equal(await gewaehlt(), 'Celle');
  assert.deepEqual((await fs.readdir(ordner())).filter((n) => n !== 'CLAUDE.md'), ['Celle'], 'keine Reste');
  assert.equal((await inCompanion()).includes('Berlin'), false);
  assert.equal((await api('produktionen/Berlin', 'DELETE')).status, 400, 'gibt es nicht mehr');
  assert.equal((await api('produktionen/..%2FCelle', 'DELETE')).status, 404);
});

test('solange etwas auf Sendung ist, bleibt die offene Produktion, andere lassen sich löschen', async () => {
  await aufSendung();
  for (const r of [await archiviere('Berlin'), await api('produktionen/Berlin', 'DELETE')]) {
    assert.equal(r.status, 400);
    assert.match(r.daten.fehler, /auf Sendung/);
  }
  assert.equal((await api('produktionen/Aachen', 'DELETE')).status, 200);
  assert.equal(((await api('zustand')).daten as ZustandNachricht).ebenen.length, 1, 'die Sendung läuft weiter');
  assert.deepEqual(await liste(), ['Berlin', 'Celle']);
});

test('mit Papierkorb kommt der Ordner unter seinem Namen dorthin', async () => {
  await kern.stoppen();
  await fs.mkdir(path.join(t.pfad, 'Papierkorb'));
  papierkorb = (p) => fs.rename(p, path.join(t.pfad, 'Papierkorb', path.basename(p)));
  await starte();
  assert.equal((await api('info')).daten.papierkorb, true);
  assert.equal((await api('produktionen/Berlin', 'DELETE')).status, 200);
  assert.ok(existsSync(path.join(t.pfad, 'Papierkorb', 'Berlin', 'produktion.json')));
  assert.equal(existsSync(ordner('Berlin')), false);
});

test('klappt der Papierkorb nicht, bleibt alles, wie es war', async () => {
  await kern.stoppen();
  papierkorb = () => Promise.reject(new Error('geht nicht'));
  await starte();
  const r = await api('produktionen/Berlin', 'DELETE');
  assert.equal(r.status, 400);
  assert.match(r.daten.fehler, /Papierkorb/);
  assert.equal(await gewaehlt(), 'Berlin');
  assert.ok(existsSync(ordner('Berlin', 'produktion.json')));
});

test('eine importierte Sicherung landet nicht im Archiv', async () => {
  const zip = baueZip({ 'Alt/produktion.json': JSON.stringify({ format: 1, name: 'Alt', archiviert: true }) });
  assert.equal((await api('import?name=Alt.zip', 'POST', zip)).status, 201);
  assert.ok((await liste()).includes('Alt'));
});
