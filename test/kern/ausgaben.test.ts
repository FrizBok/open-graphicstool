import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import WebSocket from 'ws';
import type { AusgabeDienst } from '../../src/kern/ausgaben.ts';
import { starteKern } from '../../src/kern/server.ts';
import type { AusgabenStand, BildArt, SdiWunsch, TonStand } from '../../src/kern/typen.ts';
import { BEISPIELE, tempOrdner } from './hilfen.ts';

function attrappe() {
  const s = { basis: '', gespeichert: undefined as unknown, aufloesung: '', art: null as BildArt | null, an: false, rate: 50, sdi: { geraet: null, art: 'bildmaske', format: '1080p50' } as SdiWunsch, gesucht: 0, ton: null as boolean | null, geaendert: () => {} };
  const dienst: AusgabeDienst = {
    bereite: (basis, gespeichert, geaendert) => Object.assign(s, { basis, gespeichert, geaendert }),
    stand: () => ({
      bildschirme: [{ id: '2', name: 'ATEM', angeschlossen: true, breite: 1920, hoehe: 1080, hertz: 50, bedienung: false, art: s.art }],
      ndi: { an: s.an, rate: s.rate, name: 'Grafiktool', installiert: true, empfaenger: 0, fehler: null },
      sdi: { ...s.sdi, name: '', installiert: true, geraete: [], laeuft: false, fehler: null },
    }),
    setzeBildschirm: (_id, art) => ((s.art = art), s.geaendert()),
    setzeNdi: (w) => ((s.an = w.an ?? s.an), (s.rate = w.rate ?? s.rate), s.geaendert()),
    setzeSdi: (w) => (Object.assign(s.sdi, w), s.geaendert()),
    sucheSdi: () => void s.gesucht++,
    setzeAufloesung: (a) => (s.aufloesung = `${a.breite}x${a.hoehe}`),
    tonGeraete: async () => [{ id: 'x1', name: 'Focusrite' }],
    setzeTon: (an) => (s.ton = an),
    zumSpeichern: () => ({ art: s.art, an: s.an, rate: s.rate, sdi: { ...s.sdi } }),
  };
  return { s, dienst };
}

test('Ausgaben: schalten, an Bedienplätze verteilen, merken', async () => {
  const t = await tempOrdner();
  const datei = path.join(t.pfad, 'e.json');
  const optionen = { produktionenOrdner: path.join(t.pfad, 'P'), oberflaecheOrdner: t.pfad, beispielOrdner: BEISPIELE, beispielProduktion: true, einstellungenDatei: datei, port: 0, host: '127.0.0.1', version: 'test' };
  const { s, dienst } = attrappe();
  const kern = await starteKern({ ...optionen, ausgaben: dienst });
  const url = `http://127.0.0.1:${kern.port}`;
  const setze = async (was: string, k: unknown) => {
    const r = await fetch(`${url}/api/ausgaben/${was}`, { method: 'PUT', body: JSON.stringify(k) });
    return { status: r.status, daten: (await r.json()) as AusgabenStand & { fehler?: string } };
  };
  const nachrichten = { bedienung: [] as string[], ausgabe: [] as string[] };
  const verbinde = (wer: keyof typeof nachrichten, pfad: string) =>
    new Promise<WebSocket>((ok) => {
      const ws = new WebSocket(`${url.replace('http', 'ws')}${pfad}`);
      ws.on('message', (d) => (nachrichten[wer].push((JSON.parse(String(d)) as { art: string }).art), nachrichten[wer].length === 1 && ok(ws)));
    });
  try {
    assert.equal(s.basis, `http://localhost:${kern.port}`);
    assert.equal(s.aufloesung, '1920x1080');
    const offen = [await verbinde('bedienung', '/ws?bedienung'), await verbinde('ausgabe', '/ws')];

    assert.equal((await setze('bildschirm', { id: '2', art: 'maske' })).daten.bildschirme[0]!.art, 'maske');
    assert.match((await setze('bildschirm', { id: '2', art: 'rot' })).daten.fehler!, /schwarz, gruen, blau, maske/);
    assert.equal((await setze('bildschirm', { id: '2' })).status, 400);
    assert.equal((await setze('ndi', { an: true, rate: 25 })).daten.ndi.rate, 25);
    assert.equal((await setze('ndi', { rate: 13 })).status, 400);
    assert.equal((await setze('ndi', { an: 'ja' })).status, 400);
    assert.equal((await setze('sdi', { geraet: '101', format: '1080i50' })).daten.sdi.format, '1080i50');
    assert.deepEqual(s.sdi, { geraet: '101', art: 'bildmaske', format: '1080i50' });
    assert.match((await setze('sdi', { format: '1080p51' })).daten.fehler!, /1080p50, 1080i50/);
    assert.match((await setze('sdi', { art: 'rot' })).daten.fehler!, /bildmaske, schwarz/);
    assert.equal((await setze('sdi', { geraet: 101 })).status, 400);
    assert.equal((await setze('sdi', { suchen: true })).status, 200);
    assert.equal(s.gesucht, 1);
    const p = await fetch(`${url}/api/produktionen/Beispiel-Produktion`, { method: 'PUT', body: JSON.stringify({ aufloesung: { breite: 1280, hoehe: 720 } }) });
    assert.equal(p.status, 200);
    assert.equal(s.aufloesung, '1280x720');

    assert.ok(nachrichten.bedienung.filter((a) => a === 'ausgaben').length >= 3);
    assert.ok(!nachrichten.ausgabe.includes('ausgaben'));
    // Tongerät wählen, merken, und die Anzeige am Bedienplatz, wenn es nicht da ist.
    const ton = async (k?: unknown) => (await (await fetch(`${url}/api/ton`, k ? { method: 'PUT', body: JSON.stringify(k) } : {})).json()) as TonStand & { geraete: unknown };
    assert.deepEqual(await ton(), { obs: true, geraet: null, ndi: false, sdi: false, fehler: '', geraete: [{ id: 'x1', name: 'Focusrite' }] });
    assert.equal(s.ton, false);
    await ton({ obs: false, geraet: { id: 'x1', name: 'Focusrite' } });
    assert.equal(s.ton, true);
    offen[1]!.send(JSON.stringify({ art: 'ton', fehler: 'nicht angeschlossen' }));
    await new Promise((ok) => setTimeout(ok, 50));
    assert.equal((await ton()).fehler, 'nicht angeschlossen');
    offen[1]!.send(JSON.stringify({ art: 'pegel', weg: 'geraet', werte: [0.5, 1.2] }));
    offen[1]!.send(JSON.stringify({ art: 'pegel', weg: 'geraet', werte: [0.5, 99] }));
    await new Promise((ok) => setTimeout(ok, 50));
    assert.equal(nachrichten.bedienung.filter((a) => a === 'pegel').length, 1, 'nur gültige Pegel, nur an Bedienplätze');
    assert.ok(!nachrichten.ausgabe.includes('pegel'));

    for (const ws of offen) ws.close();
    await new Promise((ok) => setTimeout(ok, 100));
    assert.deepEqual((JSON.parse(await fs.readFile(datei, 'utf8')) as { ausgaben: unknown }).ausgaben, { art: 'maske', an: true, rate: 25, sdi: { geraet: '101', art: 'bildmaske', format: '1080i50' } });
  } finally {
    await kern.stoppen();
  }

  const zweiter = attrappe();
  const wieder = await starteKern({ ...optionen, ausgaben: zweiter.dienst });
  assert.deepEqual(zweiter.s.gespeichert, { art: 'maske', an: true, rate: 25, sdi: { geraet: '101', art: 'bildmaske', format: '1080i50' } });
  assert.equal(zweiter.s.ton, true, 'das Tongerät ist gemerkt');
  await wieder.stoppen();
  const ohne = await starteKern(optionen);
  assert.equal((await fetch(`http://127.0.0.1:${ohne.port}/api/ausgaben`)).status, 404, 'der reine Server hat keine Bildschirme');
  await ohne.stoppen();
  await t.weg();
});
