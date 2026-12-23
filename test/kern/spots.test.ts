import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { pruefeListe } from '../../src/kern/listen.ts';
import { VORLAUF } from '../../src/kern/maz.ts';
import { starteKern } from '../../src/kern/server.ts';
import { naechsterSpot, spotsAus, stelleSpot } from '../../src/kern/spots.ts';
import type { Liste, ListenEintrag, VideoInfo, ZustandNachricht } from '../../src/kern/typen.ts';
import { verschiebeEbenen } from '../../src/kern/zeitversatz.ts';
import { BEIGABEN, BEISPIELE, tempOrdner, WURZEL } from './hilfen.ts';

const video = (pfad: string, dauer: number, fehler = ''): VideoInfo => ({ pfad, dauer, fehler, hinweis: '', groesse: 1, breite: 16, hoehe: 9, ton: true, transparent: false });
const eintrag = (id: string, mehr: Partial<ListenEintrag>): ListenEintrag => ({ id, name: id, text: '', bild: '', aktiv: true, ...mehr });
const p = { listen: [], videos: [video('videos/a.mp4', 3000), video('videos/kaputt.mp4', 0, 'geht nicht')] };

test('Es laufen nur eingeschaltete Einträge, die es wirklich gibt', () => {
  const eintraege = [
    eintrag('a', { video: 'videos/a.mp4' }),
    eintrag('aus', { video: 'videos/a.mp4', aktiv: false }),
    eintrag('weg', { video: 'videos/weg.mp4' }),
    eintrag('kaputt', { video: 'videos/kaputt.mp4' }),
    eintrag('leer', {}),
    eintrag('b', { bild: 'werbung/b.png' }),
  ];
  assert.deepEqual(spotsAus(p, { eintraege }, 5).map((s) => [s.id, s.dauer]), [['a', 3000], ['b', 5000]]);
  assert.equal(spotsAus(p, { eintraege }, '')[1]!.dauer, 8000);
});

test('Nach dem Ende kommt lückenlos der Nächste, nach dem Letzten wieder der Erste', () => {
  const spots = spotsAus(p, { eintraege: [eintrag('a', { video: 'videos/a.mp4' }), eintrag('b', { bild: 'b.png' })] }, 5);
  const erster = stelleSpot(spots, null, 1000)!;
  assert.deepEqual(erster, { id: 'a', nr: 0, start: 1000 + VORLAUF, dauer: 3000 });
  assert.equal(stelleSpot(spots, erster, 2000), erster);
  const ende = erster.start + 3000;
  const zweiter = stelleSpot(spots, erster, ende + 7)!;
  assert.deepEqual(zweiter, { id: 'b', nr: 1, start: ende, dauer: 5000 });
  assert.equal(stelleSpot(spots, zweiter, ende + 5000)!.id, 'a');
  assert.equal(stelleSpot(spots, zweiter, ende + 60000)!.start, ende + 60000 + VORLAUF, 'nach langer Pause von vorn statt mittendrin');
});

test('Ein einzelner Eintrag wiederholt sich, ein entfernter macht Platz für den nächsten', () => {
  const alle = spotsAus(p, { eintraege: ['a', 'b', 'c'].map((id) => eintrag(id, { bild: `${id}.png` })) }, 5);
  const b = { id: 'b', nr: 1, start: 0, dauer: 5000 };
  assert.equal(stelleSpot([alle[0]!, alle[2]!], b, 100)!.id, 'c');
  assert.equal(stelleSpot([alle[0]!], b, 100)!.id, 'a');
  assert.equal(stelleSpot([], b, 100), null);
  assert.equal(naechsterSpot([alle[1]!], b, 700)!.start, 700);
});

test('Eine Liste merkt sich Videos, aber nur aus dem Medienordner', () => {
  assert.equal(pruefeListe({ eintraege: [{ name: 'A', video: 'videos\\a.mp4' }] }).eintraege[0]!.video, 'videos/a.mp4');
  assert.ok(!('video' in pruefeListe({ eintraege: [{ name: 'A', bild: 'a.png' }] }).eintraege[0]!));
  for (const falsch of ['../a.mp4', 'http://x/a.mp4', '/a.mp4']) assert.throws(() => pruefeListe({ eintraege: [{ video: falsch }] }), /"video"/);
});

test('Auf dem Notfall-PC gilt dessen Uhr', () => {
  const e = { ebene: 3, vorlage: 'x', daten: {}, instanz: 1, schritt: 0, seit: 0, eintrag: null, bis: null, maz: null, spot: { id: 'a', nr: 0, start: 1000, dauer: 5 } };
  assert.equal(verschiebeEbenen([e], -300)[0]!.spot!.start, 700);
});

test('Auf Sendung: läuft von selbst durch, „Weiter“ springt, Änderungen gelten sofort, laufende Videos lassen sich nicht löschen', async () => {
  const t = await tempOrdner();
  const kern = await starteKern({ produktionenOrdner: path.join(t.pfad, 'P'), oberflaecheOrdner: t.pfad, beispielOrdner: BEISPIELE, beigaben: BEIGABEN, port: 0, host: '127.0.0.1', version: 'test' });
  try {
    const ruf = async (methode: string, pfad: string, koerper?: unknown): Promise<{ status: number; id?: string; fehler?: string }> => {
      const r = await fetch(`http://127.0.0.1:${kern.port}${pfad}`, { method: methode, ...(koerper !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(koerper) }) });
      return { status: r.status, ...((await r.json()) as Record<string, unknown>) };
    };
    const { id } = await ruf('POST', '/api/produktionen', { name: 'Spiel', art: 'fussball', aufloesung: { breite: 1920, hoehe: 1080 } });
    await ruf('POST', '/api/sendung/produktion', { id });
    const datei = await fs.readFile(path.join(WURZEL, 'test', 'daten', 'maz.mp4'));
    const { pfad } = (await (await fetch(`http://127.0.0.1:${kern.port}/api/produktionen/${String(id)}/videos?name=spot.mp4`, { method: 'POST', body: datei })).json()) as { pfad: string };
    const liste = (eintraege: object[]) => ruf('PUT', '/api/listen/werbung', { name: 'Werbung', eintraege }) as unknown as Promise<Liste>;
    const stand = async () => (await (await fetch(`http://127.0.0.1:${kern.port}/api/zustand`)).json()) as ZustandNachricht;
    const spot = async () => (await stand()).ebenen[0]?.spot ?? null;

    const pause = (await stand()).produktion!.eintraege.find((e) => e.vorlage === 'werbepause')!;
    assert.equal((await ruf('POST', '/api/sendung/zeigen', { vorlage: 'werbepause', daten: { ...pause.daten, sekunden: 1 } })).status, 200);
    assert.equal(await spot(), null, 'ohne Werbung ist es ein normales Pausenbild');

    await liste([{ id: 'eins', name: 'Eins', bild: 'eins.png' }, { id: 'zwei', name: 'Zwei', video: pfad }]);
    await new Promise((ok) => setTimeout(ok, 50));
    const erster = (await spot())!;
    assert.equal(erster.id, 'eins');
    await new Promise((ok) => setTimeout(ok, erster.start + erster.dauer - Date.now() + 100));
    const zweiter = (await spot())!;
    assert.deepEqual([zweiter.id, zweiter.start], ['zwei', erster.start + 1000]);

    const loeschen = await ruf('DELETE', `/api/produktionen/${String(id)}/videos?pfad=${encodeURIComponent(pfad)}`);
    assert.equal(loeschen.status, 400);
    assert.match(String(loeschen.fehler), /auf Sendung/);

    await ruf('POST', '/api/sendung/weiter', { ebene: 3 });
    assert.equal((await spot())!.id, 'eins');
    await liste([{ id: 'zwei', name: 'Zwei', video: pfad }]);
    await new Promise((ok) => setTimeout(ok, 50));
    assert.equal((await spot())!.id, 'zwei');
  } finally {
    await kern.stoppen();
    await t.weg();
  }
});
