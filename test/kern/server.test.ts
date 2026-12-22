import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import WebSocket from 'ws';
import { starteKern, type Kern } from '../../src/kern/server.ts';
import type { ServerNachricht, ZustandNachricht } from '../../src/kern/typen.ts';
import { BEISPIELE, tempOrdner } from './hilfen.ts';

let kern: Kern;
let basis: string;
let t: Awaited<ReturnType<typeof tempOrdner>>;

before(async () => {
  t = await tempOrdner();
  const oberflaeche = path.join(t.pfad, 'oberflaeche');
  await fs.mkdir(oberflaeche);
  await fs.writeFile(path.join(oberflaeche, 'bedienung.html'), '<h1>Bedienung</h1>');
  await fs.writeFile(path.join(oberflaeche, 'ausgabe.html'), '<h1>Ausgabe</h1>');
  await fs.writeFile(path.join(oberflaeche, 'ausgabe.js'), '// js');
  await fs.writeFile(path.join(t.pfad, 'geheim.txt'), 'geheim');
  kern = await starteKern({
    produktionenOrdner: path.join(t.pfad, 'Produktionen'),
    oberflaecheOrdner: oberflaeche,
    beispielOrdner: BEISPIELE,
    beispielProduktion: true,
    einstellungenDatei: path.join(t.pfad, 'einstellungen.json'),
    port: 0,
    host: '127.0.0.1',
    version: 'test',
  });
  basis = `http://127.0.0.1:${kern.port}`;
});

after(async () => {
  await kern.stoppen();
  await t.weg();
});

async function json(pfad: string, methode = 'GET', koerper?: unknown) {
  const res = await fetch(basis + pfad, { method: methode, body: koerper === undefined ? undefined : JSON.stringify(koerper), headers: { 'Content-Type': 'application/json' } });
  return { status: res.status, daten: (await res.json()) as Record<string, unknown> & unknown[] };
}

test('beim ersten Start gibt es eine Beispiel-Produktion, und sie ist ausgewählt', async () => {
  const { daten } = await json('/api/zustand');
  const z = daten as unknown as ZustandNachricht;
  assert.equal(z.produktion?.id, 'Beispiel-Produktion');
  assert.equal(z.produktion?.vorlagen.length, 3);
  const e = JSON.parse(await fs.readFile(path.join(t.pfad, 'einstellungen.json'), 'utf8'));
  assert.equal(e.produktion, 'Beispiel-Produktion', 'die Auswahl wird gemerkt');
});

test('Seiten und Vorlagendateien werden ausgeliefert, sonst nichts', async () => {
  assert.match(await (await fetch(basis + '/')).text(), /Bedienung/);
  assert.match(await (await fetch(basis + '/ausgabe?ebene=2')).text(), /Ausgabe/);
  assert.equal((await fetch(basis + '/ausgabe.js')).headers.get('content-type'), 'text/javascript; charset=utf-8');
  const html = await fetch(basis + '/p/Beispiel-Produktion/vorlagen/bauchbinde/index.html');
  assert.equal(html.status, 200);
  assert.equal(html.headers.get('cache-control'), 'no-store');
  const schrift = await fetch(basis + '/p/Beispiel-Produktion/vorlagen/bauchbinde/schrift/archivo-latin-wdth-normal.woff2');
  assert.equal(schrift.headers.get('content-type'), 'font/woff2');

  const teil = await fetch(basis + '/p/Beispiel-Produktion/vorlagen/bauchbinde/vorlage.json', { headers: { Range: 'bytes=0-9' } });
  assert.equal(teil.status, 206);
  assert.equal((await teil.text()).length, 10);

  for (const pfad of [
    '/p/Beispiel-Produktion/produktion.json',
    '/p/Beispiel-Produktion/vorlagen/../produktion.json',
    '/p/Beispiel-Produktion/vorlagen/%2e%2e/produktion.json',
    '/p/Beispiel-Produktion/vorlagen/..%2f..%2f..%2fgeheim.txt',
    '/p/..%2f/vorlagen/x',
    '/..%2fgeheim.txt',
    '/%2e%2e/geheim.txt',
    '/p/Beispiel-Produktion/vorlagen/%E0%A4%A',
  ]) {
    const res = await fetch(basis + pfad);
    assert.ok(res.status === 404 || res.status === 400, `${pfad} → ${res.status}`);
    assert.doesNotMatch(await res.text(), /geheim|"format"/, pfad);
  }
});

test('zeigen, aktualisieren, weiter, ausblenden über die API', async () => {
  let r = await json('/api/sendung/zeigen', 'POST', { vorlage: 'bauchbinde', daten: { name: 'Anna', funktion: 'Ärztin', unbekannt: 1 } });
  assert.equal(r.status, 200);
  assert.equal(r.daten.ebene, 2, 'Standard-Ebene der Vorlage');
  r = await json('/api/sendung/zeigen', 'POST', { vorlage: 'spielstand', daten: { heimPunkte: '3' }, ebene: 5 });
  assert.equal(r.daten.ebene, 5);

  let z = (await json('/api/zustand')).daten as unknown as ZustandNachricht;
  assert.deepEqual(z.ebenen.map((e) => e.ebene), [2, 5]);
  const bb = z.ebenen[0]!;
  assert.equal(bb.url, '/p/Beispiel-Produktion/vorlagen/bauchbinde/index.html');
  assert.equal(bb.ausblendDauer, 500);
  assert.deepEqual(bb.daten, { bezeichnung: '', name: 'Anna', funktion: 'Ärztin', ausrichtung: 'links', akzent: '#2fd4ec' });
  assert.equal(z.ebenen[1]!.daten.heimPunkte, 3);

  await json('/api/sendung/aktualisieren', 'POST', { ebene: 2, daten: { name: 'Berta' } });
  await json('/api/sendung/weiter', 'POST', { ebene: 2 });
  z = (await json('/api/zustand')).daten as unknown as ZustandNachricht;
  assert.equal(z.ebenen[0]!.daten.name, 'Berta');
  assert.equal(z.ebenen[0]!.instanz, bb.instanz);
  assert.equal(z.ebenen[0]!.schritt, 1);

  await json('/api/sendung/ausblenden', 'POST', { ebene: 5 });
  await json('/api/sendung/aus', 'POST');
  z = (await json('/api/zustand')).daten as unknown as ZustandNachricht;
  assert.deepEqual(z.ebenen, []);
});

test('falsche Befehle bekommen eine verständliche Antwort', async () => {
  const faelle: [string, unknown, number, RegExp][] = [
    ['/api/sendung/zeigen', { vorlage: 'gibts-nicht' }, 400, /gibt es in dieser Produktion nicht/],
    ['/api/sendung/zeigen', { vorlage: 'bauchbinde', ebene: 99 }, 400, /Ebene muss/],
    ['/api/sendung/aktualisieren', { ebene: 3, daten: {} }, 400, /keine Grafik/],
    ['/api/sendung/produktion', { id: '../x' }, 400, /gibt es nicht/],
    ['/api/produktionen', { name: '' }, 400, /Namen/],
    ['/api/ordner-oeffnen', {}, 403, /Grafik-PC/],
    ['/api/gibts-nicht', {}, 404, /gibt es nicht/],
  ];
  for (const [pfad, koerper, status, muster] of faelle) {
    const r = await json(pfad, 'POST', koerper);
    assert.equal(r.status, status, pfad);
    assert.match(String(r.daten.fehler), muster, pfad);
  }
  const kaputt = await fetch(basis + '/api/sendung/zeigen', { method: 'POST', body: '{kein json' });
  assert.equal(kaputt.status, 400);
});

test('Zahlen per Knopfdruck: gespeichert, begrenzt und sofort auf Sendung', async () => {
  const { id } = (await json('/api/eintraege', 'POST', { vorlage: 'spielstand', daten: { heim: 'A', heimPunkte: 1 } })).daten;
  const zaehle = (k: object) => json('/api/zahl', 'POST', { feld: 'heimPunkte', ...k });
  // Nicht auf Sendung: nur gespeichert
  assert.equal((await zaehle({ eintrag: id, plus: 1 })).daten, 2 as never);
  await json(`/api/eintraege/${id}/zeigen`, 'POST', {});
  // Zwei Bedienplätze gleichzeitig: beide Treffer zählen
  await Promise.all([zaehle({ ebene: 1, plus: 1 }), zaehle({ eintrag: id, plus: 1 })]);
  const z = (await json('/api/zustand')).daten as unknown as ZustandNachricht;
  assert.equal(z.ebenen[0]!.daten.heimPunkte, 4);
  assert.equal(z.produktion!.eintraege.find((e) => e.id === (id as unknown))!.daten.heimPunkte, 4);
  assert.equal((await zaehle({ ebene: 1, plus: -10 })).daten, 0 as never, 'nicht unter "min"');
  assert.match(String((await zaehle({ ebene: 1, plus: 'x' })).daten.fehler), /muss eine Zahl sein/);
  assert.match(String((await json('/api/zahl', 'POST', { ebene: 1, feld: 'heim', plus: 1 })).daten.fehler), /kein Feld "heim" vom Typ "zahl"/);
  await json('/api/sendung/aus', 'POST', {});
  await json(`/api/eintraege/${id}`, 'DELETE');
});

test('Listen lassen sich löschen', async () => {
  await json('/api/listen/kurz', 'PUT', { eintraege: [{ name: 'A' }] });
  assert.equal((await json('/api/listen/kurz', 'DELETE')).status, 200);
  const z = (await json('/api/zustand')).daten as unknown as ZustandNachricht;
  assert.deepEqual(z.produktion!.listen, []);
  assert.deepEqual(await fs.readdir(path.join(t.pfad, 'Produktionen', z.produktion!.id, 'listen')), []);
  assert.equal((await json('/api/listen/kurz', 'DELETE')).status, 400);
});

test('neue Produktion anlegen wählt sie aus; Auflösung ändern', async () => {
  const r = await json('/api/produktionen', 'POST', { name: 'Hochformat Test', aufloesung: { breite: 1080, hoehe: 1920 } });
  assert.equal(r.status, 201);
  assert.equal(r.daten.id, 'Hochformat-Test');
  let z = (await json('/api/zustand')).daten as unknown as ZustandNachricht;
  assert.equal(z.produktion?.id, 'Hochformat-Test');
  assert.deepEqual(z.produktion?.aufloesung, { breite: 1080, hoehe: 1920 });
  assert.equal(z.produktion?.vorlagen.length, 3, 'Beispielvorlagen sind drin');

  const p = await json('/api/produktionen/Hochformat-Test', 'PUT', { aufloesung: { breite: 2560, hoehe: 1440 } });
  assert.equal(p.status, 200);
  z = (await json('/api/zustand')).daten as unknown as ZustandNachricht;
  assert.deepEqual(z.produktion?.aufloesung, { breite: 2560, hoehe: 1440 });

  const liste = (await json('/api/produktionen')).daten as unknown as { id: string }[];
  assert.deepEqual(liste.map((x) => x.id).sort(), ['Beispiel-Produktion', 'Hochformat-Test']);
  await json('/api/sendung/produktion', 'POST', { id: 'Beispiel-Produktion' });
});

test('neu einlesen nimmt Grafiken mit entfernten Vorlagen von der Sendung', async () => {
  await json('/api/sendung/zeigen', 'POST', { vorlage: 'spielstand' });
  const ordner = path.join(t.pfad, 'Produktionen', 'Beispiel-Produktion', 'vorlagen');
  await fs.rename(path.join(ordner, 'spielstand'), path.join(ordner, '.spielstand-weg'));
  try {
    await json('/api/sendung/neu-einlesen', 'POST');
    const z = (await json('/api/zustand')).daten as unknown as ZustandNachricht;
    assert.deepEqual(z.ebenen, []);
    assert.equal(z.produktion?.vorlagen.length, 2);
  } finally {
    await fs.rename(path.join(ordner, '.spielstand-weg'), path.join(ordner, 'spielstand'));
    await json('/api/sendung/neu-einlesen', 'POST');
  }
});

test('die Live-Verbindung schickt den Zustand und jede Änderung', async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${kern.port}/ws`);
  const nachrichten: ServerNachricht[] = [];
  const warte = (bedingung: () => boolean) =>
    new Promise<void>((ok, fehler) => {
      const start = Date.now();
      const pruefe = () => (bedingung() ? ok() : Date.now() - start > 3000 ? fehler(new Error('Zeitüberschreitung')) : setTimeout(pruefe, 20));
      pruefe();
    });
  ws.on('message', (d) => nachrichten.push(JSON.parse(String(d))));
  await warte(() => nachrichten.length === 1);
  assert.equal(nachrichten[0]!.art, 'zustand');

  await json('/api/sendung/zeigen', 'POST', { vorlage: 'bauchbinde' });
  await warte(() => nachrichten.length === 2);
  const z = nachrichten[1] as ZustandNachricht;
  assert.equal(z.ebenen[0]?.vorlage, 'bauchbinde');
  assert.equal(z.ebenen[0]?.daten.name, '', 'ohne Daten sind die Felder leer');

  // Fehlermeldungen aus der Ausgabe werden an alle verteilt; Steuerbefehle über die Verbindung nicht.
  ws.send(JSON.stringify({ art: 'vorlagenfehler', ebene: 2, vorlage: 'bauchbinde', text: 'kaputt' }));
  ws.send(JSON.stringify({ art: 'zeigen', vorlage: 'spielstand' }));
  ws.send('kein json');
  await warte(() => nachrichten.some((n) => n.art === 'vorlagenfehler'));
  assert.equal(kern.sendung.stand().ebenen.length, 1);

  await json('/api/sendung/aus', 'POST');
  ws.close();
});
