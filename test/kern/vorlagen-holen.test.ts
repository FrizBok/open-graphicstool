// Vorlagen aus dem Claude-Chat, aus HTML-Dateien und Videos, Änderungen im Ordner, Export und gemeinsame Felder.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { starteKern, type Kern } from '../../src/kern/server.ts';
import type { ZustandNachricht } from '../../src/kern/typen.ts';
import { pruefeDateiinhalt, pruefeZusammenspiel, verweise } from '../../src/kern/vorlage.ts';
import { fuegeZusammen, zerlegeText } from '../../src/kern/vorlagentext.ts';
import { leseZip } from '../../src/kern/zip.ts';
import { baueZip, BEIGABEN, BEISPIELE, schreibeVorlage, tempOrdner } from './hilfen.ts';

let kern: Kern;
let t: Awaited<ReturnType<typeof tempOrdner>>;
const P = (...teile: string[]) => path.join(t.pfad, 'P', ...teile);
const V = (...teile: string[]) => P('Beispiel-Produktion', 'vorlagen', ...teile);

before(async () => {
  t = await tempOrdner();
  kern = await starteKern({ produktionenOrdner: P(), oberflaecheOrdner: t.pfad, beispielOrdner: BEISPIELE, beigaben: BEIGABEN, beispielProduktion: true, port: 0, host: '127.0.0.1', version: 'test' });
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
const vorlage = async (id: string) => (await zustand()).produktion!.vorlagen.find((v) => v.id === id);
async function bis<T>(fn: () => Promise<T>, was: string): Promise<NonNullable<T>> {
  for (const ende = Date.now() + 8000; Date.now() < ende; await new Promise((ok) => setTimeout(ok, 50))) {
    const r = await fn();
    if (r) return r as NonNullable<T>;
  }
  throw new Error(`Nicht eingetreten: ${was}`);
}

const beschreibung = (mehr: object = {}) => ({ format: 1, name: 'Bauchbinde Gäste', ebene: 2, aufloesung: { breite: 1920, hoehe: 1080 }, felder: [{ id: 'name', typ: 'text', label: 'Name', beispiel: 'Anna' }], ...mehr });
const seite = (json: string | null, rest = '') => `<!DOCTYPE html>
<html lang="de">
<head>
${json === null ? '' : `<script type="application/json" id="vorlage">\n${json}\n</script>\n`}<title>Test</title>
<link rel="stylesheet" href="schrift/schrift.css">${rest}
</head>
<body><p id="name"></p><script>window.update = (d) => {}; window.play = () => {}; window.stop = () => {};</script></body>
</html>`;

test('zerlegt eine Chat-Antwort und setzt sie wieder zusammen', () => {
  const json = JSON.stringify(beschreibung({ beschreibung: 'mit </script> im Text' }), null, 2);
  const text = fuegeZusammen(seite(null), json);
  const r = zerlegeText(`Gerne! Hier ist deine Vorlage:\n\n\`\`\`html\n${text}\n\`\`\`\n\nViel Erfolg {und} Spaß!`);
  assert.deepEqual(JSON.parse(r.beschreibung!), JSON.parse(json));
  assert.equal(r.html.trim(), seite(null).trim());

  const einzeln = zerlegeText(`**vorlage.json**\n\`\`\`json\n${json}\n\`\`\`\n**index.html**\n\`\`\`html\n${seite(null)}\n\`\`\``);
  assert.equal(JSON.parse(einzeln.beschreibung!).name, 'Bauchbinde Gäste');
  assert.equal(zerlegeText(seite(null)).beschreibung, null);
  assert.throws(() => zerlegeText('Hallo'), /keine HTML-Seite/);
  assert.throws(() => zerlegeText(seite(json).slice(0, -20)), /fehlt <\/html>/);
});

test('findet fehlende Dateien, fehlende Befehle und CSS, das alte OBS-Browser nicht kennen', () => {
  assert.deepEqual(verweise('css/stil.css', "/* url(weg.png) */ a{background:url('../bild%201.png?x=1')} @import \"mehr.css\"; b{background:url(data:image/png;base64,AA)}"), ['bild 1.png', 'css/mehr.css']);
  assert.deepEqual(verweise('index.html', '<img alt="a > b" src="a.png"><a href="seite.html">x</a><script src="s.js">var x = \'<img src="b.png">\'</script><img src="https://x.de/c.png">'), ['a.png', 's.js']);
  const w = pruefeZusammenspiel([{ datei: 'index.html', inhalt: '<img src="Logo.png"><img src="fehlt.png"><script>window.update=1</script>' }], ['index.html', 'logo.png']);
  assert.equal(w.length, 2);
  assert.match(w[0]!, /"fehlt.png"/);
  assert.match(w[1]!, /window.play\(\) und window.stop\(\)/);
  assert.match(pruefeDateiinhalt('a.css', 'a{color:color-mix(in srgb, red, blue)}')[0]!, /color-mix/);
  assert.match(pruefeDateiinhalt('index.html', '<img src="/bild.png">')[0]!, /relative Pfade/);
  assert.deepEqual(pruefeDateiinhalt('index.html', '<p>oklch( ist eine Farbe</p><a href="#x">a</a>'), []);
});

test('die mitgelieferten Vorlagen haben keine Hinweise', async () => {
  for (const v of (await zustand()).produktion!.vorlagen) assert.deepEqual([v.id, v.fehler, v.warnungen], [v.id, [], []]);
});

test('Text von Claude: wird zur Vorlage mit Schrift, zweites Mal nur mit Nachfrage, Fehler als Liste', async () => {
  const text = 'Hier:\n```html\n' + seite(JSON.stringify(beschreibung())) + '\n```';
  let r = await api('vorlagen/text', 'POST', { text });
  assert.deepEqual([r.status, r.daten], [201, { art: 'vorlagen', vorlagen: ['bauchbinde-gaeste'] }]);
  const v = (await vorlage('bauchbinde-gaeste'))!;
  assert.deepEqual([v.fehler, v.warnungen], [[], []]);
  assert.ok((await fs.stat(V('bauchbinde-gaeste', 'schrift', 'schrift.css'))).size);
  assert.doesNotMatch(await fs.readFile(V('bauchbinde-gaeste', 'index.html'), 'utf8'), /application\/json/);

  // Eigene Dateien im Ordner überstehen das Ersetzen.
  await fs.writeFile(V('bauchbinde-gaeste', 'schrift', 'eigene.txt'), 'x');
  const neu = seite(JSON.stringify(beschreibung({ ebene: 5 })));
  r = await api('vorlagen/text', 'POST', { text: neu });
  assert.deepEqual([r.status, r.daten.vorhanden], [409, ['Bauchbinde Gäste']]);
  r = await api('vorlagen/text', 'POST', { text: neu, ersetzen: true });
  assert.deepEqual(r.daten.vorlagen, ['bauchbinde-gaeste']);
  assert.equal((await vorlage('bauchbinde-gaeste'))!.vorlage!.ebene, 5);
  assert.equal(await fs.readFile(V('bauchbinde-gaeste', 'schrift', 'eigene.txt'), 'utf8'), 'x');

  r = await api('vorlagen/text', 'POST', { text: seite(JSON.stringify({ format: 1, felder: [{ id: 'ä', typ: 'text' }] })) });
  assert.equal(r.status, 400);
  assert.equal(r.daten.meldungen.length, 2);
  r = await api('vorlagen/text', 'POST', { text: seite('{ "format": 1, }') });
  assert.match(r.daten.meldungen[0], /kein gültiges JSON/);
});

test('Bauanleitung: enthält Format, Auflösung und auf Wunsch die vorhandene Vorlage', async () => {
  const neu = (await api('bauanleitung', 'GET')).daten.text as string;
  assert.match(neu, /1920 × 1080/);
  assert.match(neu, /## Vorlagenformat|# Das Format/);
  assert.match(neu, /window\.sofort/);
  assert.doesNotMatch(neu, /\]\(\.\.?\//, 'keine Verweise ins Repo');
  const alt = (await api('bauanleitung?vorlage=bauchbinde', 'GET')).daten.text as string;
  assert.match(alt, /Ändere die Vorlage „Bauchbinde“/);
  // Was in der Anleitung steht, lässt sich unverändert wieder einfügen.
  const zurueck = zerlegeText(alt.slice(alt.lastIndexOf('```html')));
  assert.deepEqual(JSON.parse(zurueck.beschreibung!), JSON.parse(await fs.readFile(V('bauchbinde', 'vorlage.json'), 'utf8')));
  assert.equal((await api('bauanleitung?vorlage=gibtsnicht', 'GET')).status, 400);
  assert.equal((await api('bauanleitung?vorlage=..', 'GET')).status, 400);
});

test('CLAUDE.md liegt bei den Produktionen, eine eigene wird nicht überschrieben', async () => {
  assert.match(await fs.readFile(P('CLAUDE.md'), 'utf8'), /Vorlagen für das Offline-Grafiktool/);
  const o = await tempOrdner();
  try {
    await fs.writeFile(path.join(o.pfad, 'CLAUDE.md'), 'Meine Regeln');
    const k = await starteKern({ produktionenOrdner: o.pfad, oberflaecheOrdner: o.pfad, beigaben: BEIGABEN, port: 0, host: '127.0.0.1', version: 'test' });
    await k.stoppen();
    assert.equal(await fs.readFile(path.join(o.pfad, 'CLAUDE.md'), 'utf8'), 'Meine Regeln');
  } finally {
    await o.weg();
  }
});

test('eigene HTML-Seite: einzeln oder als ZIP, danach Felder festlegen, löschen', async () => {
  let r = await api('vorlagen/text', 'POST', { text: seite(null), name: 'Meine Seite' });
  assert.deepEqual(r.daten, { art: 'einrichten', vorlage: 'meine-seite' });
  let v = (await vorlage('meine-seite'))!;
  assert.deepEqual([v.vorlage, v.einrichten], [null, true]);

  r = await api('import?name=Grafik.zip', 'POST', baueZip({ 'Grafik/seite.html': seite(null), 'Grafik/css/a.css': 'a{}', 'Grafik/teile/kopf.html': 'x' }));
  assert.deepEqual(r.daten, { art: 'einrichten', vorlage: 'grafik' });
  assert.deepEqual((await fs.readdir(V('grafik'))).sort(), ['css', 'index.html', 'teile']);
  r = await api('import', 'POST', baueZip({ 'a.html': 'x', 'b.html': 'y' }));
  assert.match(r.daten.fehler, /mehrere HTML-Seiten/);

  assert.equal((await api('vorlagen/meine-seite', 'PUT', { beschreibung: { format: 1 } })).daten.meldungen.length, 1);
  assert.equal((await api('vorlagen/meine-seite', 'PUT', { beschreibung: beschreibung(), html: '<p>halb' })).status, 400);
  assert.equal((await api('vorlagen/meine-seite', 'PUT', { beschreibung: beschreibung({ name: 'Meine Seite' }), html: seite(null, '<!-- neu -->') })).status, 200);
  v = (await vorlage('meine-seite'))!;
  assert.equal(v.vorlage!.name, 'Meine Seite');
  assert.match(await fs.readFile(V('meine-seite', 'index.html'), 'utf8'), /neu/);

  await api('sendung/zeigen', 'POST', { vorlage: 'meine-seite' });
  assert.match((await api('vorlagen/meine-seite', 'DELETE')).daten.fehler, /auf Sendung/);
  await api('sendung/aus');
  assert.equal((await api('vorlagen/meine-seite', 'DELETE')).status, 200);
  assert.equal(await vorlage('meine-seite'), undefined);
  assert.equal((await api('vorlagen/..', 'DELETE')).status, 404);
  assert.deepEqual((await fs.readdir(P())).filter((x) => x.startsWith('.')), [], 'keine Reste');
});

test('Video-Vorlage: nur WebM, Standzeit gilt als Vorschlag für neue Grafiken', async () => {
  const { id } = (await api('vorlagen/video', 'POST', { name: 'Intro' })).daten;
  assert.equal(id, 'intro');
  const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(20)]);
  assert.match((await api('vorlagen/intro/video?name=ein.webm', 'POST', Buffer.from('kein video'))).daten.fehler, /WebM/);
  assert.equal((await api('vorlagen/intro/video?name=..%2Fein.webm', 'POST', webm)).status, 400);
  assert.equal((await api('vorlagen/intro/video?name=ein.webm', 'POST', webm)).status, 201);
  assert.equal((await api('vorlagen/intro', 'PUT', { beschreibung: beschreibung({ name: 'Intro', standzeit: 12.5, felder: [] }) })).status, 200);
  assert.deepEqual((await vorlage('intro'))!.warnungen, []);
  const e = (await api('eintraege', 'POST', { vorlage: 'intro' })).daten.id;
  const eintrag = async () => (await zustand()).produktion!.eintraege.find((x) => x.id === e)!;
  assert.equal((await eintrag()).standzeit, 12.5);
  await api(`eintraege/${e}`, 'DELETE');
  const ohne = (await api('eintraege', 'POST', { vorlage: 'intro', standzeit: null })).daten.id;
  assert.equal((await zustand()).produktion!.eintraege.find((x) => x.id === ohne)!.standzeit, null);
  await api(`eintraege/${ohne}`, 'DELETE');
});

test('Änderungen im Ordner erscheinen von selbst, und nichts geht dadurch von der Sendung', async () => {
  const stand = (await zustand()).vorlagenStand;
  await schreibeVorlage(V(), 'von-claude-code', beschreibung({ name: 'Von Claude Code' }));
  await bis(async () => (await vorlage('von-claude-code'))?.vorlage, 'neue Vorlage erkannt');
  assert.ok((await zustand()).vorlagenStand > stand);

  await api('sendung/zeigen', 'POST', { vorlage: 'von-claude-code', daten: { name: 'A' } });
  await fs.writeFile(V('von-claude-code', 'vorlage.json'), '{ "format": 1, "na');
  await bis(async () => (await vorlage('von-claude-code'))!.fehler.length, 'halbe Datei erkannt');
  assert.equal((await zustand()).ebenen.length, 1, 'bleibt auf Sendung');
  await fs.writeFile(V('von-claude-code', 'vorlage.json'), JSON.stringify(beschreibung({ name: 'Fertig' })));
  await bis(async () => (await vorlage('von-claude-code'))!.vorlage?.name === 'Fertig', 'fertige Datei erkannt');
  assert.equal((await zustand()).ebenen.length, 1);
  await api('sendung/aus');

  const vorher = await zustand();
  await fs.mkdir(P('Beispiel-Produktion', 'medien', 'neu'), { recursive: true });
  await fs.writeFile(P('Beispiel-Produktion', 'medien', 'neu', 'a.png'), 'x');
  await bis(async () => (await zustand()).medienStand > vorher.medienStand, 'neues Bild erkannt');
  assert.equal((await zustand()).vorlagenStand, vorher.vorlagenStand, 'Vorschaubilder laden dafür nicht neu');
});

test('eigene Änderungen am Ablauf lösen kein Neueinlesen der Vorlagen aus', async () => {
  const vorher = (await zustand()).vorlagenStand;
  const { id } = (await api('eintraege', 'POST', { vorlage: 'bauchbinde', daten: { name: 'X' } })).daten;
  await new Promise((ok) => setTimeout(ok, 900));
  const z = await zustand();
  assert.equal(z.vorlagenStand, vorher);
  assert.equal(z.produktion!.eintraege.find((e) => e.id === id)!.daten.name, 'X');
  await api(`eintraege/${id}`, 'DELETE');
});

test('Export: die ZIP-Datei ergibt importiert dieselbe Produktion', async () => {
  await api('eintraege', 'POST', { vorlage: 'bauchbinde', daten: { name: 'Übernommen' } });
  await fs.writeFile(P('Beispiel-Produktion', 'notiz.txt'), 'gehört nicht dazu');
  const res = await fetch(`http://127.0.0.1:${kern.port}/api/produktionen/Beispiel-Produktion/export`);
  assert.match(res.headers.get('content-disposition')!, /filename="Beispiel-Produktion.zip"/);
  const zip = Buffer.from(await res.arrayBuffer());
  const pfade = leseZip(zip).map((d) => d.pfad);
  assert.ok(pfade.includes('produktion.json') && pfade.includes('ablauf.json') && !pfade.includes('notiz.txt'));

  const { id } = (await api('import?name=x.zip', 'POST', zip)).daten.produktionen[0];
  for (const d of ['ablauf.json', 'vorlagen/bauchbinde/index.html', 'vorlagen/bauchbinde/schrift/archivo-latin-wdth-normal.woff2']) {
    assert.deepEqual(await fs.readFile(P(id, d)), await fs.readFile(P('Beispiel-Produktion', d)), d);
  }
  assert.equal((await fetch(`http://127.0.0.1:${kern.port}/api/produktionen/gibtsnicht/export`)).status, 400);
});

test('gemeinsame Felder: einmal ändern gilt überall, auf Sendung erst mit Übernehmen', async () => {
  const stand = { id: 'betrag', typ: 'zahl', label: 'Spendenstand', beispiel: 0, gemeinsam: 'spendenstand' };
  await schreibeVorlage(V(), 'ecke', beschreibung({ name: 'Ecke', ebene: 4, felder: [stand, { id: 'text', typ: 'text' }] }));
  await schreibeVorlage(V(), 'tafel', beschreibung({ name: 'Tafel', ebene: 3, felder: [{ ...stand, id: 'summe', knoepfe: { minus: 'Weniger', plus: 'Mehr' } }] }));
  await api('sendung/neu-einlesen');
  const ecke = (await api('eintraege', 'POST', { vorlage: 'ecke', daten: { betrag: 0 } })).daten.id;
  const tafel = (await api('eintraege', 'POST', { vorlage: 'tafel', daten: { summe: 0 } })).daten.id;
  const wert = async (id: string, feld: string) => (await zustand()).produktion!.eintraege.find((e) => e.id === id)!.daten[feld];
  const live = async (ebene: number) => (await zustand()).ebenen.find((e) => e.ebene === ebene)!.daten;
  await api(`eintraege/${ecke}/zeigen`);
  await api(`eintraege/${tafel}/zeigen`);

  await api(`eintraege/${ecke}`, 'PUT', { daten: { betrag: 1500, text: 'nur hier' } });
  assert.equal(await wert(tafel, 'summe'), 1500);
  assert.deepEqual([(await live(4)).betrag, (await live(3)).summe], [0, 0], 'gespeichert, aber noch nicht auf Sendung');
  await api(`eintraege/${ecke}`, 'PUT', { aufSendung: true });
  assert.deepEqual([(await live(4)).betrag, (await live(3)).summe], [1500, 1500]);

  await api('zahl', 'POST', { eintrag: tafel, feld: 'summe', plus: 100 });
  assert.deepEqual([(await live(4)).betrag, (await live(3)).summe, await wert(ecke, 'betrag')], [1600, 1600, 1600]);

  const neu = (await api('eintraege', 'POST', { vorlage: 'tafel', daten: { summe: 0 } })).daten.id;
  assert.equal(await wert(neu, 'summe'), 1600, 'eine neue Grafik übernimmt den Stand');
  assert.equal(await wert(ecke, 'betrag'), 1600);
  await api('sendung/aus');
});
