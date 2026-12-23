import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { after, before, mock, test } from 'node:test';
import { starteKern, type Kern } from '../../src/kern/server.ts';
import type { Uhrwert, ZustandNachricht } from '../../src/kern/typen.ts';
import { baueZip, BEISPIELE, tempOrdner } from './hilfen.ts';

let kern: Kern;
let t: Awaited<ReturnType<typeof tempOrdner>>;
const P = (...teile: string[]) => path.join(t.pfad, 'P', ...teile);

before(async () => {
  t = await tempOrdner();
  kern = await starteKern({ produktionenOrdner: P(), oberflaecheOrdner: t.pfad, beispielOrdner: BEISPIELE, beispielProduktion: true, port: 0, host: '127.0.0.1', version: 'test' });
});
after(async () => {
  await kern.stoppen();
  await t.weg();
});

async function api(pfad: string, methode = 'POST', koerper: unknown = {}) {
  const body = methode === 'GET' ? undefined : Buffer.isBuffer(koerper) ? new Uint8Array(koerper) : JSON.stringify(koerper);
  const res = await fetch(`http://127.0.0.1:${kern.port}/api/${pfad}`, { method: methode, body });
  return { status: res.status, daten: (await res.json()) as any };
}
const zustand = async () => (await api('zustand', 'GET')).daten as ZustandNachricht;

const STARTSCREEN = JSON.stringify({
  format: 1,
  name: 'Start',
  ebene: 3,
  aufloesung: { breite: 1920, hoehe: 1080 },
  felder: [
    { id: 'zeit', typ: 'uhr', label: 'Beginn', beispiel: 600 },
    { id: 'sponsoren', typ: 'liste', label: 'Sponsoren', beispiel: 'sponsoren', gruppe: 'Gestaltung' },
  ],
});
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('Vorlagen aus einer ZIP-Datei landen in der gewählten Produktion, vorhandene nur mit Nachfrage', async () => {
  const zip = baueZip({ 'Paket/start/vorlage.json': STARTSCREEN, 'Paket/start/index.html': 'eins', 'Paket/start/bilder/größe.png': PNG, '__MACOSX/Paket/start/._index.html': 'x', 'Paket/LIESMICH.txt': 'x' });
  let r = await api('import?name=Paket.zip', 'POST', zip);
  assert.deepEqual([r.status, r.daten], [201, { art: 'vorlagen', vorlagen: ['start'] }]);
  const v = (await zustand()).produktion!.vorlagen.find((x) => x.id === 'start')!;
  assert.deepEqual(v.fehler, []);
  assert.equal(v.vorlage!.felder[1]!.gruppe, 'Gestaltung');
  assert.deepEqual(await fs.readFile(P('Beispiel-Produktion', 'vorlagen', 'start', 'bilder', 'größe.png')), PNG);

  const neu = baueZip({ 'start/vorlage.json': STARTSCREEN, 'start/index.html': 'zwei' });
  r = await api('import', 'POST', neu);
  assert.deepEqual([r.status, r.daten.vorhanden], [409, ['start']]);
  assert.equal(await fs.readFile(P('Beispiel-Produktion', 'vorlagen', 'start', 'index.html'), 'utf8'), 'eins');
  r = await api('import?ersetzen=1', 'POST', neu);
  assert.equal(r.status, 201);
  assert.equal(await fs.readFile(P('Beispiel-Produktion', 'vorlagen', 'start', 'index.html'), 'utf8'), 'zwei');
  assert.deepEqual((await fs.readdir(P())).filter((x) => x.startsWith('.')), [], 'keine Reste');
});

test('Ersetzen klappt auch, wenn der Virenscanner den Ordner zwei Sekunden festhält', async () => {
  const echt = fs.rename;
  const frei = Date.now() + 2000;
  const halt = mock.method(fs, 'rename', async (von: string, nach: string) => {
    if (path.basename(nach) === 'start' && Date.now() < frei) throw Object.assign(new Error('gesperrt'), { code: 'EPERM' });
    return echt(von, nach);
  });
  try {
    const r = await api('import?ersetzen=1', 'POST', baueZip({ 'start/vorlage.json': STARTSCREEN, 'start/index.html': 'drei' }));
    assert.equal(r.status, 201, r.daten.fehler);
  } finally {
    halt.mock.restore();
  }
  assert.equal(await fs.readFile(P('Beispiel-Produktion', 'vorlagen', 'start', 'index.html'), 'utf8'), 'drei');
});

test('eine ganze Produktion importieren, ein zweites Mal daneben statt darüber', async () => {
  const zip = baueZip({
    'Kongress-2027/produktion.json': JSON.stringify({ format: 1, name: 'Kongress 2027', aufloesung: { breite: 1280, hoehe: 720 } }),
    'Kongress-2027/vorlagen/start/vorlage.json': STARTSCREEN,
    'Kongress-2027/vorlagen/start/index.html': 'x',
    'Kongress-2027/listen/sponsoren.json': JSON.stringify({ format: 1, name: 'Sponsoren', eintraege: [{ name: 'A' }] }),
    'Kongress-2027/programm.exe': 'gehört nicht dazu',
  });
  const r = await api('import', 'POST', zip);
  assert.deepEqual(r.daten, { art: 'produktionen', produktionen: [{ id: 'Kongress-2027', name: 'Kongress 2027' }] });
  assert.equal((await zustand()).produktion!.id, 'Beispiel-Produktion', 'die gewählte Produktion wechselt nicht von selbst');
  assert.deepEqual((await fs.readdir(P('Kongress-2027'))).sort(), ['listen', 'medien', 'produktion.json', 'vorlagen']);
  assert.equal((await api('import', 'POST', zip)).daten.produktionen[0].name, 'Kongress 2027 (2)');
});

test('kaputte und gefährliche ZIP-Dateien ändern nichts', async () => {
  const gut = baueZip({ 'neu/vorlage.json': STARTSCREEN, 'neu/index.html': 'inhalt inhalt inhalt' });
  const beschaedigt = Buffer.from(gut);
  beschaedigt[beschaedigt.indexOf('inhalt')] = 88;
  for (const [zip, muster] of [
    [Buffer.from('kein zip'), /keine lesbare ZIP/],
    [gut.subarray(0, gut.length - 40), /keine lesbare ZIP/],
    [beschaedigt, /beschädigt/],
    [baueZip({ 'neu/vorlage.json': STARTSCREEN, 'neu/../../../boese.txt': 'x' }), /unerlaubten Pfad/],
    [baueZip({ 'C:/boese/vorlage.json': STARTSCREEN }), /unerlaubten Pfad/],
    [baueZip({ 'neu/vorlage.json': STARTSCREEN, 'neu/con': 'x' }), /unter Windows nicht erlaubt/],
    [baueZip({ 'bild.png': PNG }), /weder eine Produktion/],
  ] as const) {
    const r = await api('import', 'POST', Buffer.from(zip));
    assert.equal(r.status, 400);
    assert.match(r.daten.fehler, muster);
  }
  assert.equal((await fs.readdir(P('Beispiel-Produktion', 'vorlagen'))).includes('neu'), false);
  assert.deepEqual((await fs.readdir(P())).filter((x) => x.startsWith('.')), []);
});

test('Bilder hochladen: Name wird sauber, nichts wird überschrieben, falsche Dateien abgelehnt', async () => {
  const lade = (name: string, inhalt = PNG, ordner = 'sponsoren') => api(`produktionen/Beispiel-Produktion/medien?ordner=${encodeURIComponent(ordner)}&name=${encodeURIComponent(name)}`, 'POST', inhalt);
  assert.deepEqual((await lade('Müller & Söhne.PNG')).daten, { pfad: 'sponsoren/Mueller-Soehne.png' });
  assert.deepEqual((await lade('Müller & Söhne.png')).daten, { pfad: 'sponsoren/Mueller-Soehne-2.png' });
  assert.deepEqual((await api('produktionen/Beispiel-Produktion/medien', 'GET')).daten, ['sponsoren/Mueller-Soehne-2.png', 'sponsoren/Mueller-Soehne.png']);
  assert.match((await lade('foto.jpg')).daten.fehler, /kein gültiges JPG-Bild/);
  assert.match((await lade('programm.exe')).daten.fehler, /Nur Bilder/);
  assert.match((await lade('a.png', PNG, '../..')).daten.fehler, /Ordnername/);
  assert.equal((await api('produktionen/gibtsnicht/medien?name=a.png', 'POST', PNG)).status, 404);
});

test('Sponsorenliste: speichern, laden, prüfen, beschädigte Datei bleibt unangetastet', async () => {
  const r = await api('listen/sponsoren', 'PUT', { name: 'Sponsoren', eintraege: [{ name: 'Firma A', bild: 'sponsoren/a.png' }, { name: 'Firma B', aktiv: false }] });
  assert.equal(r.status, 200);
  await api('sendung/neu-einlesen');
  const liste = (await zustand()).produktion!.listen[0]!;
  assert.deepEqual(liste.eintraege.map((e) => [e.name, e.bild, e.aktiv]), [['Firma A', 'sponsoren/a.png', true], ['Firma B', '', false]]);
  assert.deepEqual(liste.eintraege, r.daten.eintraege, 'Kennungen bleiben gleich');
  for (const bild of ['../x.png', '/etc/x.png', 'https://x.de/a.png', 'C:\\x.png']) assert.equal((await api('listen/sponsoren', 'PUT', { eintraege: [{ bild }] })).status, 400, bild);
  await fs.writeFile(P('Beispiel-Produktion', 'listen', 'sponsoren.json'), '{');
  await api('sendung/neu-einlesen');
  assert.match((await api('listen/sponsoren', 'PUT', { eintraege: [] })).daten.fehler, /nicht überschrieben/);
});

test('Countdown: Knöpfe wirken sofort auf Sendung und überstehen das Speichern des Formulars', async () => {
  const id = (await api('eintraege', 'POST', { vorlage: 'start' })).daten.id;
  await api('uhr', 'POST', { eintrag: id, feld: 'zeit', aktion: 'setzen', dauer: 300 });
  await api(`eintraege/${id}/zeigen`);
  const live = async () => (await zustand()).ebenen[0]!.daten.zeit as Uhrwert;
  assert.deepEqual([(await live()).ziel, (await live()).rest], [null, 300000]);

  const vorher = Date.now();
  await api('uhr', 'POST', { ebene: 3, feld: 'zeit', aktion: 'start' });
  const ziel = (await live()).ziel!;
  assert.ok(ziel >= vorher + 300000 && ziel <= Date.now() + 300000);
  assert.equal(((await zustand()).produktion!.eintraege[0]!.daten.zeit as Uhrwert).ziel, ziel, 'auch der vorbereitete Eintrag kennt den Stand');

  await api(`eintraege/${id}`, 'PUT', { daten: { zeit: 60, sponsoren: 'andere' }, aufSendung: true });
  await api('sendung/aktualisieren', 'POST', { ebene: 3, daten: { zeit: 60 } });
  assert.equal((await live()).ziel, ziel, 'ein altes Formular stoppt den Countdown nicht');

  // Ausblenden und wieder einblenden: Der Countdown läuft weiter.
  await api(`eintraege/${id}/umschalten`);
  await api(`eintraege/${id}/umschalten`);
  assert.equal((await live()).ziel, ziel);

  // Spontane Grafik ohne vorbereiteten Eintrag
  await api('sendung/zeigen', 'POST', { vorlage: 'start', ebene: 7, daten: { zeit: 120 } });
  const u = (await api('uhr', 'POST', { ebene: 7, feld: 'zeit', aktion: 'plus', sekunden: 60 })).daten as Uhrwert;
  assert.equal(u.rest, 180000);
  assert.match((await api('uhr', 'POST', { ebene: 9, feld: 'zeit', aktion: 'start' })).daten.fehler, /keine Grafik/);
  assert.match((await api('uhr', 'POST', { ebene: 7, feld: 'sponsoren', aktion: 'start' })).daten.fehler, /kein Feld "sponsoren" vom Typ "uhr"/);
  await api('sendung/aus');
});
