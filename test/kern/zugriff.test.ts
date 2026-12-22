import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import WebSocket from 'ws';
import { netzwerkAdressen, starteKern, type Kern } from '../../src/kern/server.ts';
import type { ZustandNachricht } from '../../src/kern/typen.ts';
import { fremdeHerkunft, istLokal, Zugriff } from '../../src/kern/zugriff.ts';
import { BEISPIELE, tempOrdner } from './hilfen.ts';

const anfrage = (ip: string, headers: Record<string, string> = {}, url = '/') => ({ headers, url, socket: { remoteAddress: ip } });
const FERN = '192.168.1.50';

test('der Grafik-PC selbst darf immer, andere Geräte je nach Einstellung', () => {
  for (const ip of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) assert.equal(istLokal(anfrage(ip)), true, ip);
  for (const ip of [FERN, '::ffff:192.168.1.50', 'fe80::1', '']) assert.equal(istLokal(anfrage(ip)), false, ip);

  const z = new Zugriff(undefined);
  assert.equal(z.einstellung().modus, 'frei', 'ohne Einstellung bleibt alles wie bisher');
  assert.equal(z.pruefe(anfrage(FERN)).grund, null);
  z.aendere({ modus: 'aus' });
  assert.equal(z.pruefe(anfrage(FERN)).grund, 'aus');
  assert.equal(z.pruefe(anfrage(FERN, { 'x-grafiktool-pin': z.einstellung().pin })).grund, 'aus', 'auch nicht mit PIN');
  assert.equal(z.pruefe(anfrage('127.0.0.1')).grund, null);
  z.aendere({ modus: 'pin' });
  assert.equal(z.pruefe(anfrage(FERN)).grund, 'pin');
  assert.equal(z.pruefe(anfrage('127.0.0.1')).grund, null);
  assert.throws(() => z.aendere({ modus: 'offen' }), /Zugriff/);
  for (const pin of ['123', '123456789', '12a4', 1234]) assert.throws(() => z.aendere({ pin }), /4 bis 8 Ziffern/);
});

test('die PIN gilt als Anmeldung im Browser, als Kopfzeile und in der Adresse', () => {
  const z = new Zugriff({ modus: 'pin', pin: '4711' });
  const { zugang, cookie } = z.anmelden(anfrage(FERN), '4711');
  assert.equal(zugang.grund, null);
  assert.match(cookie!, /HttpOnly; SameSite=Strict/);
  assert.ok(!cookie!.includes('4711'));
  const mitCookie = anfrage(FERN, { cookie: `anderes=1; ${cookie!.split(';')[0]}` });
  assert.equal(z.pruefe(mitCookie).grund, null);
  assert.equal(new Zugriff(JSON.parse(JSON.stringify(z.zumSpeichern()))).pruefe(mitCookie).grund, null, 'gilt nach einem Neustart weiter');
  assert.equal(z.pruefe(anfrage(FERN, { 'x-grafiktool-pin': '4711' })).grund, null);
  assert.equal(z.pruefe(anfrage(FERN, {}, '/steuerung?pin=4711')).grund, null);
  assert.equal(z.pruefe(anfrage(FERN, { cookie: 'grafiktool-zugang=abcdef' })).grund, 'pin');
  z.aendere({ pin: '4712' });
  assert.equal(z.pruefe(mitCookie).grund, 'pin', 'eine neue PIN meldet alle ab');
});

test('nach fünf falschen Versuchen ist ein Gerät 30 Sekunden gesperrt', () => {
  let jetzt = 1000;
  const z = new Zugriff({ modus: 'pin', pin: '4711' }, () => jetzt);
  for (let i = 0; i < 20; i++) assert.equal(z.pruefe(anfrage(FERN)).grund, 'pin', 'ohne PIN zählt nichts');
  for (let i = 0; i < 20; i++) assert.equal(z.anmelden(anfrage(FERN), '0000').zugang.grund, 'pin', 'dieselbe falsche PIN zählt einmal');
  for (const pin of ['0001', '0002', '0003', '0004']) assert.equal(z.anmelden(anfrage(FERN), pin).zugang.grund, 'pin');
  assert.equal(z.anmelden(anfrage(FERN), '4711').zugang.grund, 'gesperrt');
  assert.equal(z.pruefe(anfrage(FERN, { 'x-grafiktool-pin': '4711' })).grund, 'gesperrt', 'kein Umweg über die Kopfzeile');
  assert.equal(z.anmelden(anfrage('192.168.1.51'), '4711').zugang.grund, null, 'andere Geräte sind nicht betroffen');
  jetzt += 30_001;
  assert.equal(z.anmelden(anfrage(FERN), '4711').zugang.grund, null);
});

test('Anfragen von fremden Webseiten werden erkannt', () => {
  const host = 'localhost:8090';
  assert.equal(fremdeHerkunft(anfrage(FERN, { host })), false);
  assert.equal(fremdeHerkunft(anfrage(FERN, { host, origin: 'http://localhost:8090' })), false);
  assert.equal(fremdeHerkunft(anfrage(FERN, { host, origin: 'https://boese.example' })), true);
  assert.equal(fremdeHerkunft(anfrage(FERN, { host, origin: 'null' })), true);
});

// ----- Am laufenden Kern. Die eigene Netzwerkadresse spielt das andere Gerät. -----

let kern: Kern;
let t: Awaited<ReturnType<typeof tempOrdner>>;
let fern: string;
let lokal: string;
const starte = () =>
  starteKern({ produktionenOrdner: path.join(t.pfad, 'P'), oberflaecheOrdner: t.pfad, beispielOrdner: BEISPIELE, beispielProduktion: true, einstellungenDatei: path.join(t.pfad, 'e.json'), port: 0, host: '0.0.0.0', version: 'test' });
const adressen = () => {
  const ip = netzwerkAdressen()[0]?.ip;
  assert.ok(ip, 'dieser Test braucht einen Netzwerkanschluss');
  fern = `http://${ip}:${kern.port}`;
  lokal = `http://127.0.0.1:${kern.port}`;
};
before(async () => {
  t = await tempOrdner();
  await fs.writeFile(path.join(t.pfad, 'ausgabe.html'), 'Ausgabe');
  kern = await starte();
  adressen();
});
after(async () => {
  await kern.stoppen();
  await t.weg();
});
const ruf = async (basis: string, pfad: string, methode = 'GET', koerper?: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(basis + pfad, { method: methode, headers, body: koerper === undefined ? undefined : JSON.stringify(koerper) });
  return { status: res.status, cookie: res.headers.get('set-cookie')?.split(';')[0], daten: (await res.json()) as any };
};
/** Öffnet eine Verbindung und gibt die erste Nachricht zurück, oder den Status der Ablehnung. */
const verbinde = (basis: string, pfad: string, headers: Record<string, string> = {}) =>
  new Promise<{ ws: WebSocket; status: number; zustand?: ZustandNachricht }>((ok, fehler) => {
    const ws = new WebSocket(basis.replace('http', 'ws') + pfad, { headers });
    ws.on('message', (d) => ok({ ws, status: 101, zustand: JSON.parse(String(d)) }));
    ws.on('unexpected-response', (_, res) => (res.resume(), ok({ ws, status: res.statusCode! })));
    ws.on('error', fehler);
  });

test('mit PIN: Bedienung gesperrt, Ausgabe frei, und nach der Anmeldung geht alles', async () => {
  await ruf(lokal, '/api/eintraege', 'POST', { vorlage: 'bauchbinde', daten: { name: 'Geheimer Gast' } });
  const offen = await verbinde(fern, '/ws?bedienung');
  assert.equal(offen.zustand!.produktion!.eintraege.length, 1);

  assert.equal((await ruf(fern, '/api/zugriff', 'PUT', { modus: 'frei' })).status, 403, 'einstellen geht nur am Grafik-PC');
  assert.equal((await ruf(fern, '/api/zugriff')).status, 403, 'die PIN verrät er anderen Geräten nicht');
  const getrennt = new Promise((ok) => offen.ws.on('close', ok));
  assert.deepEqual((await ruf(lokal, '/api/zugriff', 'PUT', { modus: 'pin', pin: '4711' })).daten, { modus: 'pin', pin: '4711' });
  await getrennt;

  for (const [pfad, methode] of [['/api/zustand', 'GET'], ['/api/info', 'GET'], ['/api/produktionen', 'GET'], ['/api/sendung/aus', 'POST'], ['/api/eintraege', 'POST']] as const) {
    const r = await ruf(fern, pfad, methode);
    assert.equal(r.status, 401, pfad);
    assert.equal(r.daten.grund, 'pin');
  }
  assert.equal((await verbinde(fern, '/ws?bedienung')).status, 401);

  // OBS auf einem anderen PC braucht keine PIN, sieht aber nur, was auf Sendung ist.
  assert.equal((await fetch(fern + '/ausgabe')).status, 200);
  assert.equal((await fetch(fern + '/p/Beispiel-Produktion/vorlagen/bauchbinde/index.html')).status, 200);
  assert.equal((await ruf(fern, '/api/produktionen/Beispiel-Produktion/medien')).status, 200);
  const ausgabe = await verbinde(fern, '/ws');
  assert.ok(!JSON.stringify(ausgabe.zustand).includes('Geheimer Gast'));
  ausgabe.ws.terminate();

  assert.deepEqual((await ruf(fern, '/api/zugang')).daten.grund, 'pin');
  assert.equal((await ruf(fern, '/api/zugang', 'POST', { pin: '1111' })).status, 401);
  const { status, cookie } = await ruf(fern, '/api/zugang', 'POST', { pin: '4711' });
  assert.equal(status, 200);
  assert.equal((await ruf(fern, '/api/zustand', 'GET', undefined, { cookie: cookie! })).status, 200);
  assert.equal((await ruf(fern, '/api/sendung/aus', 'POST', {}, { 'X-Grafiktool-Pin': '4711' })).status, 200);
  const drin = await verbinde(fern, '/ws?bedienung', { cookie: cookie! });
  assert.equal(drin.zustand!.produktion!.eintraege.length, 1);
  drin.ws.terminate();

  // Nach einem Neustart gilt beides weiter.
  await kern.stoppen();
  kern = await starte();
  adressen();
  assert.equal((await ruf(fern, '/api/zustand')).status, 401);
  assert.equal((await ruf(fern, '/api/zustand', 'GET', undefined, { cookie: cookie! })).status, 200);

  await ruf(lokal, '/api/zugriff', 'PUT', { modus: 'aus' });
  assert.equal((await ruf(fern, '/api/zustand', 'GET', undefined, { cookie: cookie! })).status, 403);
  assert.equal((await fetch(fern + '/ausgabe')).status, 200);
  assert.equal((await ruf(lokal, '/api/zustand')).status, 200);
  await ruf(lokal, '/api/zugriff', 'PUT', { modus: 'frei' });
});

test('eine fremde Webseite im Browser am Grafik-PC kann nichts schalten', async () => {
  const boese = { Origin: 'https://boese.example' };
  assert.equal((await ruf(lokal, '/api/sendung/zeigen', 'POST', { vorlage: 'bauchbinde' }, boese)).status, 403);
  assert.equal((await ruf(lokal, '/api/zugriff', 'PUT', { modus: 'frei' }, boese)).status, 403);
  assert.equal((await verbinde(lokal, '/ws?bedienung', boese)).status, 403);
  assert.equal((await ruf(lokal, '/api/zustand')).daten.ebenen.length, 0);
});
