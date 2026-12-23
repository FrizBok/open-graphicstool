import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { MAZ_ID, mazEnde, mazPosition, neueMaz, schalteMaz, VORLAUF } from '../../src/kern/maz.ts';
import { starteKern, type Kern } from '../../src/kern/server.ts';
import type { MazStand, Produktion, ZustandNachricht } from '../../src/kern/typen.ts';
import { untersucheVideo } from '../../src/kern/videodatei.ts';
import { BEISPIELE, tempOrdner, WURZEL } from './hilfen.ts';

const DATEN = path.join(WURZEL, 'test', 'daten');

test('MAZ: Start, Pause, Springen, Ende', () => {
  const m = neueMaz(10000, 1000);
  assert.deepEqual(m, { dauer: 10000, start: 1000 + VORLAUF, position: 0 });
  assert.equal(mazPosition(m, false, 1000), 0, 'vor dem Beginn steht das erste Bild');
  const t0 = m.start!;
  assert.equal(mazPosition(m, false, t0 + 2500), 2500);
  assert.equal(mazPosition(m, false, t0 + 99999), 10000);
  assert.equal(mazPosition(m, true, t0 + 12500), 2500, 'Schleife');
  assert.equal(mazEnde({ maz: m, daten: {} }), t0 + 10000);
  assert.equal(mazEnde({ maz: m, daten: { ende: 'schleife' } }), null);

  const p = schalteMaz(m, { aktion: 'umschalten' }, false, t0 + 3000);
  assert.deepEqual([p.start, p.position], [null, 3000]);
  assert.equal(schalteMaz(p, { aktion: 'pause' }, false, t0 + 4000), p);
  assert.equal(mazEnde({ maz: p, daten: {} }), null);
  const w = schalteMaz(p, { aktion: 'umschalten' }, false, t0 + 60000);
  assert.equal(mazPosition(w, false, t0 + 61000), 4000, 'läuft an derselben Stelle weiter');
  assert.equal(mazPosition(schalteMaz(w, { aktion: 'springen', plus: -10 }, false, t0 + 61000), false, t0 + 61000), 0, 'nicht vor den Anfang');
  assert.equal(schalteMaz(p, { aktion: 'springen', sekunden: 7 }, false, 0).position, 7000, 'auch angehalten');
  assert.equal(schalteMaz(p, { aktion: 'springen', plus: 99 }, false, 0).position, 10000, 'nicht hinter das Ende');
  assert.equal(schalteMaz({ ...p, position: 10000 }, { aktion: 'start' }, false, 5000).start, 5000 + VORLAUF, 'am Ende beginnt Start von vorn');
  assert.throws(() => schalteMaz(p, { aktion: 'springen' }, false, 0), /sekunden/);
  assert.throws(() => schalteMaz(p, { aktion: 'tanzen' }, false, 0), /aktion/);
});

test('Videodateien: Länge, Größe, Ton und verständliche Fehler', async () => {
  const mp4 = await untersucheVideo(path.join(DATEN, 'maz.mp4'));
  assert.deepEqual(mp4, { dauer: 3000, breite: 320, hoehe: 180, ton: true, transparent: false, fehler: '', hinweis: '' });
  const webm = await untersucheVideo(path.join(DATEN, 'maz.webm'));
  assert.ok(webm.ton && !webm.transparent && Math.abs(webm.dauer - 3000) < 30);
  assert.equal((await untersucheVideo(path.join(DATEN, 'video.webm'))).transparent, true);
  assert.match((await untersucheVideo(path.join(DATEN, 'prores.mov'))).fehler, /ProRes.*MP4/);
  const stueckweise = await untersucheVideo(path.join(DATEN, 'aufnahme.mp4'));
  assert.ok(!stueckweise.fehler && Math.abs(stueckweise.dauer - 3000) < 150, `Aufnahme in Stücken: ${stueckweise.dauer}`);
  const t = await tempOrdner();
  const halb = path.join(t.pfad, 'halb.mp4');
  await fs.writeFile(halb, (await fs.readFile(path.join(DATEN, 'maz.mp4'))).subarray(0, 3000));
  assert.match((await untersucheVideo(halb)).fehler, /nicht vollständig/);
  // Dieselben drei Sekunden, aber mit 15 MB: Das Ende einer MP4-Datei darf Daten enthalten, die niemand braucht.
  const frei = Buffer.alloc(15_000_000);
  frei.writeUInt32BE(frei.length, 0);
  frei.write('free', 4);
  await fs.writeFile(halb, Buffer.concat([await fs.readFile(path.join(DATEN, 'maz.mp4')), frei]));
  const schwer = await untersucheVideo(halb);
  assert.equal(schwer.fehler, '');
  assert.match(schwer.hinweis, /40 Mbit\/s.*Ton/);
  await fs.writeFile(halb, '');
  assert.match((await untersucheVideo(halb)).fehler, /nicht vollständig/);
  await t.weg();
});

let kern: Kern;
let basis: string;
let t: Awaited<ReturnType<typeof tempOrdner>>;

before(async () => {
  t = await tempOrdner();
  await fs.writeFile(path.join(t.pfad, 'maz.html'), '<title>MAZ</title>');
  kern = await starteKern({ produktionenOrdner: path.join(t.pfad, 'P'), oberflaecheOrdner: t.pfad, beispielOrdner: BEISPIELE, beispielProduktion: true, einstellungenDatei: path.join(t.pfad, 'e.json'), port: 0, host: '127.0.0.1', version: 'test' });
  basis = `http://127.0.0.1:${kern.port}`;
});
after(async () => {
  await kern.stoppen();
  await t.weg();
});

const P = '/api/produktionen/Beispiel-Produktion';
async function json(pfad: string, methode = 'GET', koerper?: unknown) {
  const res = await fetch(basis + pfad, { method: methode, body: koerper === undefined ? undefined : JSON.stringify(koerper) });
  return { status: res.status, daten: (await res.json()) as Record<string, unknown> };
}
const lade = async (datei: string, name = datei) => {
  const res = await fetch(`${basis}${P}/videos?name=${encodeURIComponent(name)}`, { method: 'POST', body: await fs.readFile(path.join(DATEN, datei)) });
  return { status: res.status, daten: (await res.json()) as { pfad: string; fehler: string } };
};
const zustand = async () => (await json('/api/zustand')).daten as unknown as ZustandNachricht;
const ebene3 = async () => (await zustand()).ebenen.find((e) => e.ebene === 3);
const warte = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const neuerEintrag = async (daten: object) => {
  const r = await json('/api/eintraege', 'POST', { vorlage: MAZ_ID, daten });
  assert.ok(r.status < 300, JSON.stringify(r.daten));
  const id = r.daten.id as string;
  await json(`/api/eintraege/${id}`, 'PUT', { imAblauf: true });
  return id;
};

test('MAZ hochladen, zeigen, bedienen, löschen', async () => {
  const eins = await lade('maz.mp4', 'Müller & Söhne.MP4');
  assert.equal(eins.status, 201, JSON.stringify(eins.daten));
  assert.equal(eins.daten.pfad, 'videos/Müller & Söhne.mp4');
  const zwei = await lade('maz.mp4', 'Müller & Söhne.MP4');
  assert.notEqual(zwei.daten.pfad, eins.daten.pfad, 'überschreibt nichts');
  assert.match((await lade('prores.mov')).daten.fehler, /ProRes/);
  assert.match((await lade('programm.xlsx')).daten.fehler, /MP4/);
  const ordner = path.join(t.pfad, 'P', 'Beispiel-Produktion', 'medien', 'videos');
  assert.equal((await fs.readdir(ordner)).length, 2, 'keine halben Dateien');

  const p = (await zustand()).produktion as Produktion;
  assert.equal(p.vorlagen.length, 3, 'die eingebaute Vorlage zählt nicht zu denen der Produktion');
  assert.deepEqual(p.videos.map((v) => v.dauer), [3000, 3000]);
  const video = eins.daten.pfad;

  const ohne = await json('/api/sendung/zeigen', 'POST', { vorlage: MAZ_ID, daten: {} });
  assert.match(String(ohne.daten.fehler), /noch kein Video/);
  const vorher = Date.now();
  assert.equal((await json('/api/sendung/zeigen', 'POST', { vorlage: MAZ_ID, daten: { video, ende: 'stehen' } })).status, 200);
  const e = (await ebene3())!;
  assert.ok(e.maz!.start! >= vorher + VORLAUF);
  assert.equal(e.ausblendDauer, 0, 'harter Schnitt');
  assert.match(await (await fetch(basis + e.url)).text(), /<title>MAZ/);
  const teil = await fetch(`${basis}/p/Beispiel-Produktion/medien/${video.split('/').map(encodeURIComponent).join('/')}`, { headers: { Range: 'bytes=0-99' } });
  assert.deepEqual([teil.status, teil.headers.get('content-type')], [206, 'video/mp4']);

  const m = (await json('/api/maz', 'POST', { ebene: 3, aktion: 'pause' })).daten as unknown as MazStand;
  assert.equal(m.start, null);
  assert.equal((await json('/api/maz', 'POST', { ebene: 3, aktion: 'springen', sekunden: 2.9 })).daten.position, 2900);
  assert.match(String((await json(`${P}/videos?pfad=${encodeURIComponent(video)}`, 'DELETE')).daten.fehler), /auf Sendung/);
  await json('/api/maz', 'POST', { ebene: 3, aktion: 'start' });
  await warte(300);
  assert.deepEqual((await ebene3())!.maz, { dauer: 3000, start: null, position: 3000 }, 'letztes Bild bleibt stehen');

  // Anderes Video in der laufenden MAZ: beginnt von vorn.
  await json('/api/sendung/aktualisieren', 'POST', { ebene: 3, daten: { video: zwei.daten.pfad } });
  assert.ok((await ebene3())!.maz!.start! > Date.now());
  await json('/api/maz', 'POST', { ebene: 3, aktion: 'springen', sekunden: 2.8 });
  await warte(400);
  assert.equal(await ebene3(), undefined, 'geht am Ende von selbst aus');
  assert.match(String((await json('/api/maz', 'POST', { ebene: 3, aktion: 'start' })).daten.fehler), /nicht auf Sendung/);

  assert.equal((await json(`${P}/videos?pfad=${encodeURIComponent(zwei.daten.pfad)}`, 'DELETE')).status, 200);
  assert.equal((await zustand()).produktion!.videos.length, 1);
  assert.equal((await json(`${P}/videos?pfad=${encodeURIComponent('../../e.json')}`, 'DELETE')).status, 400);
});

test('MAZ im Ablauf: die nächste beginnt genau am Ende der vorigen', async () => {
  const { pfad: video } = (await lade('maz.webm')).daten;
  const a = await neuerEintrag({ video, ende: 'weiter' });
  const b = await neuerEintrag({ video, ende: 'weiter' });
  await json(`/api/eintraege/${a}/zeigen`, 'POST', {});
  await json('/api/maz', 'POST', { eintrag: a, aktion: 'springen', sekunden: 2 });
  const erste = (await ebene3())!;
  assert.equal(erste.eintrag, a);
  await warte(1100);
  const zweite = (await ebene3())!;
  assert.equal(zweite.eintrag, b);
  const naht = zweite.maz!.start! - (erste.maz!.start! + erste.maz!.dauer);
  assert.ok(Math.abs(naht) < 60, `Naht ${naht} ms`);
  // Nach der letzten gibt es kein „weiter“ mehr, sie geht aus.
  await json('/api/maz', 'POST', { eintrag: b, aktion: 'springen', sekunden: 2.9 });
  await warte(400);
  assert.equal(await ebene3(), undefined);
});

test('Ohne Programmfenster gibt es keine Tongeräte', async () => {
  assert.deepEqual((await json('/api/ton')).daten, { obs: true, geraet: null, ndi: false, sdi: false, fehler: '', geraete: null });
  assert.equal((await json('/api/ton', 'PUT', { geraet: { id: 'x', name: 'y' } })).status, 400);
  assert.equal((await json('/api/ton', 'PUT', { obs: false })).daten.obs, false);
  await json('/api/ton', 'PUT', { obs: true });
});
