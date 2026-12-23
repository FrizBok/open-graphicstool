import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import WebSocket from 'ws';
import { starteKern, type Kern } from '../../src/kern/server.ts';
import type { ServerNachricht, VerlaufNachricht, ZustandNachricht } from '../../src/kern/typen.ts';
import { BEISPIELE, tempOrdner } from './hilfen.ts';

let kern: Kern;
let basis: string;
let t: Awaited<ReturnType<typeof tempOrdner>>;
let nummer = 0;

const starte = () =>
  starteKern({ produktionenOrdner: path.join(t.pfad, 'Produktionen'), oberflaecheOrdner: t.pfad, beispielOrdner: BEISPIELE, einstellungenDatei: path.join(t.pfad, 'e.json'), port: 0, host: '127.0.0.1', version: 'test' });

before(async () => {
  t = await tempOrdner();
  kern = await starte();
  basis = `http://127.0.0.1:${kern.port}`;
});
after(async () => {
  await kern.stoppen();
  await t.weg();
});
beforeEach(async () => {
  await ruf('/api/sendung/aus', 'POST', {});
  await gut('/api/produktionen', 'POST', { name: `P${++nummer}`, aufloesung: { breite: 1920, hoehe: 1080 } });
});

async function ruf(pfad: string, methode = 'GET', koerper?: unknown, platz: string | null = 'platz-a') {
  const res = await fetch(basis + pfad, { method: methode, body: koerper === undefined ? undefined : JSON.stringify(koerper), headers: { 'Content-Type': 'application/json', ...(platz ? { 'X-Grafiktool-Platz': platz } : {}) } });
  return { status: res.status, daten: (await res.json()) as Record<string, any> };
}
async function gut(...a: Parameters<typeof ruf>) {
  const r = await ruf(...a);
  assert.ok(r.status < 300, JSON.stringify(r.daten));
  return r.daten;
}
const zustand = async () => (await gut('/api/zustand')) as unknown as ZustandNachricht & { produktion: NonNullable<ZustandNachricht['produktion']> };
const eintraege = async () => (await zustand()).produktion.eintraege;
const zurueck = (platz = 'platz-a') => gut('/api/verlauf/zurueck', 'POST', {}, platz);
const vor = (platz = 'platz-a') => gut('/api/verlauf/vor', 'POST', {}, platz);
const lege = async (name: string, platz = 'platz-a') => (await gut('/api/eintraege', 'POST', { vorlage: 'bauchbinde', name }, platz)).id as string;

test('Gelöschte Grafik kommt an ihrer Stelle mit allen Texten zurück', async () => {
  const a = await lege('A');
  const b = await lege('B');
  await lege('C');
  await gut(`/api/eintraege/${b}`, 'PUT', { daten: { name: 'Dr. Beispiel' } });
  await gut(`/api/eintraege/${b}`, 'DELETE');
  const r = await zurueck();
  assert.equal(r.eintrag, b);
  assert.match(r.text, /„B“ gelöscht/);
  const da = await eintraege();
  assert.deepEqual(da.map((e) => e.name), ['A', 'B', 'C']);
  assert.equal(da[1]!.daten.name, 'Dr. Beispiel');
  await vor();
  assert.deepEqual((await eintraege()).map((e) => e.name), ['A', 'C']);
  assert.ok(a);
});

test('Überschriebener Text kommt zurück, ein Tor von Companion bleibt', async () => {
  const id = (await gut('/api/eintraege', 'POST', { vorlage: 'spielstand' })).id;
  const [vorher] = await eintraege();
  await gut(`/api/eintraege/${id}`, 'PUT', { daten: { heim: 'Falsch' } });
  await gut('/api/zahl', 'POST', { eintrag: id, feld: 'heimPunkte', plus: 1 }, null);
  await zurueck();
  const [e] = await eintraege();
  assert.equal(e!.daten.heim, vorher!.daten.heim);
  assert.equal(e!.daten.heimPunkte, Number(vorher!.daten.heimPunkte) + 1);
});

test('Jeder Bedienplatz nimmt nur seine eigenen Änderungen zurück und sieht nur seine', async () => {
  const lies = async (platz: string) => {
    const ws = new WebSocket(`${basis.replace('http', 'ws')}/ws?bedienung&platz=${platz}`);
    const stand: { letzte?: VerlaufNachricht } = {};
    await new Promise<void>((ok) => ws.on('message', (m) => {
      const n = JSON.parse(String(m)) as ServerNachricht;
      if (n.art === 'verlauf') { stand.letzte = n; ok(); }
    }));
    return { ws, stand };
  };
  await lege('A', 'platz-a');
  const [a, b] = [await lies('platz-a'), await lies('platz-b')];
  assert.match(a.stand.letzte!.zurueck!, /„A“ angelegt/);
  assert.equal(b.stand.letzte!.zurueck, null);
  await lege('B', 'platz-b');
  await zurueck('platz-a');
  assert.deepEqual((await eintraege()).map((e) => e.name), ['B']);
  assert.equal((await ruf('/api/verlauf/zurueck', 'POST', {}, 'platz-a')).status, 400);
  for (const x of [a, b]) x.ws.close();
});

test('Gelöschte Liste und geänderte Liste kommen zurück', async () => {
  await gut('/api/listen/sponsoren', 'PUT', { name: 'Sponsoren', eintraege: [{ id: 'a', name: 'A', bild: 'a.png', aktiv: true }] });
  await gut('/api/listen/sponsoren', 'PUT', { name: 'Partner', eintraege: [] });
  await zurueck();
  let l = (await zustand()).produktion.listen[0]!;
  assert.equal(l.name, 'Sponsoren');
  assert.equal(l.eintraege.length, 1);
  await gut('/api/listen/sponsoren', 'DELETE');
  assert.equal((await zurueck()).liste, 'sponsoren');
  l = (await zustand()).produktion.listen[0]!;
  assert.equal(l.eintraege.length, 1);
});

test('Gelöschte Vorlage kommt mit ihren Dateien zurück und lässt sich wieder löschen', async () => {
  const p = (await zustand()).produktion.id;
  const datei = path.join(t.pfad, 'Produktionen', p, 'vorlagen', 'bauchbinde', 'index.html');
  const vorher = await fs.readFile(datei, 'utf8');
  await gut('/api/vorlagen/bauchbinde', 'DELETE');
  await assert.rejects(fs.access(datei));
  assert.equal((await zurueck()).vorlage, 'bauchbinde');
  assert.equal(await fs.readFile(datei, 'utf8'), vorher);
  assert.equal((await zustand()).produktion.vorlagen.length, 3);
  await vor();
  await assert.rejects(fs.access(datei));
  await zurueck();

  // Geänderte Seite
  await gut('/api/vorlagen/bauchbinde', 'PUT', { beschreibung: JSON.parse(await fs.readFile(path.join(path.dirname(datei), 'vorlage.json'), 'utf8')), html: '<html><body>neu</body></html>' });
  assert.match(await fs.readFile(datei, 'utf8'), /neu/);
  // Auf Sendung ändert sich eine Vorlage nicht unter der laufenden Grafik.
  await gut('/api/sendung/zeigen', 'POST', { vorlage: 'bauchbinde', daten: {} });
  const r = await ruf('/api/verlauf/zurueck', 'POST', {});
  assert.equal(r.status, 400);
  assert.match(r.daten.fehler, /auf Sendung/);
  await ruf('/api/sendung/aus', 'POST', {});
  await zurueck();
  assert.equal(await fs.readFile(datei, 'utf8'), vorher);
});

test('Eine angelegte Grafik verschwindet nicht von der Sendung', async () => {
  const id = await lege('A');
  await gut(`/api/eintraege/${id}/zeigen`, 'POST');
  assert.match((await ruf('/api/verlauf/zurueck', 'POST', {})).daten.fehler, /auf Sendung/);
});

test('Vorlagen aus einer anderen Produktion übernehmen, vorhandene nur nach Rückfrage, rückgängig geht', async () => {
  const quelle = (await zustand()).produktion.id;
  const html = (p: string) => path.join(t.pfad, 'Produktionen', p, 'vorlagen', 'bauchbinde', 'index.html');
  await fs.writeFile(html(quelle), '<html><body>vom letzten Mal</body></html>');
  assert.equal((await gut(`/api/produktionen/${quelle}`)).vorlagen.length, 3);
  await gut('/api/produktionen', 'POST', { name: 'Neu', aufloesung: { breite: 1920, hoehe: 1080 } });
  const ziel = (await zustand()).produktion.id;
  const alt = await fs.readFile(html(ziel), 'utf8');
  const wunsch = { von: quelle, ids: ['bauchbinde'] };
  const r = await ruf('/api/vorlagen/uebernehmen', 'POST', wunsch);
  assert.equal(r.status, 409);
  assert.equal(r.daten.vorhanden.length, 1);
  assert.equal(await fs.readFile(html(ziel), 'utf8'), alt);
  await gut('/api/vorlagen/uebernehmen', 'POST', { ...wunsch, ersetzen: true });
  assert.match(await fs.readFile(html(ziel), 'utf8'), /vom letzten Mal/);
  await zurueck();
  assert.equal(await fs.readFile(html(ziel), 'utf8'), alt);
  await gut('/api/vorlagen/bauchbinde', 'DELETE');
  await gut('/api/vorlagen/uebernehmen', 'POST', wunsch);
  assert.match(await fs.readFile(html(ziel), 'utf8'), /vom letzten Mal/);
  await zurueck();
  await assert.rejects(fs.access(html(ziel)));
  assert.equal((await ruf('/api/vorlagen/uebernehmen', 'POST', { von: quelle, ids: ['../x'] })).status, 400);
  assert.equal((await ruf('/api/vorlagen/uebernehmen', 'POST', { von: 'gibt-es-nicht', ids: ['bauchbinde'] })).status, 400);
});

test('Aufgehobene Vorlagen vom letzten Mal sind nach dem Start weg', async () => {
  const ordner = path.join(t.pfad, 'Produktionen');
  await gut('/api/vorlagen/bauchbinde', 'DELETE');
  const reste = async () => (await fs.readdir(ordner)).filter((x) => x.startsWith('.rueckgaengig-'));
  assert.ok((await reste()).length > 0);
  await kern.stoppen();
  kern = await starte();
  basis = `http://127.0.0.1:${kern.port}`;
  assert.deepEqual(await reste(), []);
});
