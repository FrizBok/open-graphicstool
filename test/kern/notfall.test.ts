// Zwei Kerne in einem Prozess: der eine sendet, der andere läuft als Notfall-PC mit. Dazwischen liegt ein Kabel, das sich ziehen lässt.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { afterEach, test } from 'node:test';
import { WebSocket } from 'ws';
import { leseAdresse } from '../../src/kern/notfall.ts';
import { netzwerkAdressen, starteKern, type Kern } from '../../src/kern/server.ts';
import type { NotfallStand, RolleAntwort, Uhrwert, ZustandNachricht } from '../../src/kern/typen.ts';
import { verschiebeAblauf, verschiebeEbenen } from '../../src/kern/zeitversatz.ts';
import { BEISPIELE, schreibeVorlage, steckeKabel, tempOrdner } from './hilfen.ts';

const aufraeumen: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const fn of aufraeumen.splice(0).reverse()) await fn();
});

interface Pc {
  kern: Kern;
  ordner: string;
  /** Datei in "Produktionen". */
  datei: (...teile: string[]) => string;
  api: (pfad: string, methode?: string, koerper?: unknown, kopf?: Record<string, string>) => Promise<{ status: number; daten: any }>;
  /** Wie `api`, aber ein Fehler bricht den Test ab. */
  tu: (pfad: string, methode?: string, koerper?: unknown) => Promise<any>;
  zustand: () => Promise<ZustandNachricht>;
  notfall: () => Promise<NotfallStand>;
  neustart: () => Promise<void>;
}

async function pc(name: string, o: { beispiel?: boolean; host?: string } = {}): Promise<Pc> {
  const t = await tempOrdner();
  let port = 0;
  const starte = async () => {
    p.kern = await starteKern({
      produktionenOrdner: path.join(t.pfad, 'Produktionen'),
      oberflaecheOrdner: t.pfad,
      beispielOrdner: BEISPIELE,
      beispielProduktion: o.beispiel ?? false,
      einstellungenDatei: path.join(t.pfad, 'einstellungen.json'),
      port,
      host: o.host ?? '127.0.0.1',
      version: 'test',
      pcName: name,
    });
    port = p.kern.port;
  };
  const p = {
    ordner: t.pfad,
    datei: (...teile) => path.join(t.pfad, 'Produktionen', ...teile),
    api: async (pfad, methode = 'GET', koerper, kopf = {}) => {
      const res = await fetch(`http://127.0.0.1:${port}/api/${pfad}`, { method: methode, headers: kopf, body: koerper === undefined ? undefined : typeof koerper === 'string' ? koerper : JSON.stringify(koerper) });
      return { status: res.status, daten: await res.json() };
    },
    tu: async (pfad, methode = 'POST', koerper = methode === 'GET' ? undefined : {}) => {
      const r = await p.api(pfad, methode, koerper);
      assert.ok(r.status < 300, `${name}: ${methode} ${pfad} → ${r.status} ${JSON.stringify(r.daten)}`);
      return r.daten;
    },
    zustand: async () => (await p.api('zustand')).daten,
    notfall: async () => (await p.api('notfall')).daten,
    neustart: async () => {
      await p.kern.stoppen();
      await starte();
    },
  } as Pc;
  await starte();
  aufraeumen.push(async () => {
    await p.kern.stoppen().catch(() => {});
    await t.weg();
  });
  return p;
}

async function kabel(zu: number) {
  const k = await steckeKabel(zu);
  aufraeumen.push(k.weg);
  return k;
}

async function bis(fn: () => Promise<unknown> | unknown, was: string, max = 8000): Promise<void> {
  const ende = Date.now() + max;
  for (;;) {
    if (await fn()) return;
    if (Date.now() > ende) assert.fail(`Zeit abgelaufen: ${was}`);
    await new Promise((ok) => setTimeout(ok, 20));
  }
}

const bereit = async (r: Pc) => {
  const { verbunden, kopie } = await r.notfall();
  return verbunden && kopie?.geprueft && !kopie.aktiv.dateien && !kopie.andere.dateien && !kopie.fehler;
};
async function verbinde(reserve: Pc, port: number, pin?: string) {
  await reserve.tu('notfall', 'PUT', { adresse: `127.0.0.1:${port}`, pin });
  await bis(() => bereit(reserve), 'alles kopiert');
}
async function paar() {
  const a = await pc('Regie', { beispiel: true });
  const b = await pc('Ersatz');
  const k = await kabel(a.kern.port);
  await verbinde(b, k.port);
  return { a, b, k };
}

/** Was eine Ausgabeseite (OBS, vMix, HDMI, NDI, SDI) an diesem PC zu sehen bekommt. */
function ausgabe(p: Pc, frage = '') {
  const ws = new WebSocket(`ws://127.0.0.1:${p.kern.port}/ws${frage}`);
  const a = { letzte: null as ZustandNachricht | null, ebenen: () => a.letzte?.ebenen.map((e) => e.daten.name) ?? null };
  ws.on('message', (d) => {
    const n = JSON.parse(String(d));
    if (n.art === 'zustand') a.letzte = n;
  });
  aufraeumen.push(async () => ws.terminate());
  return a;
}
const zeige = (p: Pc, name: string) => p.tu('sendung/zeigen', 'POST', { vorlage: 'bauchbinde', daten: { name } });
const namen = async (p: Pc) => (await p.zustand()).ebenen.map((e) => e.daten.name);

test('der Notfall-PC bekommt Produktion und Sendung, gibt aber nichts aus und nimmt keine Befehle an', async () => {
  const { a, b } = await paar();
  assert.equal((await b.zustand()).produktion?.id, 'Beispiel-Produktion');
  assert.deepEqual(await fs.readFile(b.datei('Beispiel-Produktion', 'vorlagen', 'bauchbinde', 'index.html')), await fs.readFile(a.datei('Beispiel-Produktion', 'vorlagen', 'bauchbinde', 'index.html')));

  const obs = ausgabe(b);
  const monitor = ausgabe(b, '?vorschau');
  await zeige(a, 'Anna');
  await bis(async () => (await namen(b))[0] === 'Anna', 'Sendung kommt an');
  await bis(() => monitor.ebenen()?.[0] === 'Anna', 'der Monitor zeigt, was der Notfall-PC senden würde');
  assert.deepEqual(obs.ebenen(), [], 'die Ausgabe bleibt leer');
  assert.equal(obs.letzte?.rolle, 'reserve');
  assert.equal(b.kern.sendet(), false);

  for (const [pfad, methode] of [['sendung/aus', 'POST'], ['eintraege', 'POST'], ['zugriff', 'PUT'], ['sendung/produktion', 'POST'], ['listen/x', 'PUT']] as const) {
    const r = await b.api(pfad, methode, {});
    assert.equal(r.status, 409, pfad);
    assert.match(r.daten.fehler, /Regie/, pfad);
  }
  assert.equal((await b.api('steuerung', 'POST', { befehl: 'alles-aus' })).status, 409);
  const s = await a.notfall();
  assert.deepEqual([s.rolle, s.verbunden, s.partner?.name], ['haupt', true, 'Ersatz']);
});

test('Änderungen laufen mit: Grafiken, Listen, Zahlen, Ablauf, neue Vorlagen, gelöschte Dateien, andere Produktion', async () => {
  const { a, b } = await paar();
  const { id } = await a.tu('eintraege', 'POST', { vorlage: 'spielstand', daten: { heim: 'FCN' } });
  await a.tu('listen/sponsoren', 'PUT', { name: 'Sponsoren', eintraege: [{ id: 'x', name: 'Firma X' }] });
  await a.tu(`eintraege/${id}/zeigen`);
  await a.tu('zahl', 'POST', { eintrag: id, feld: 'heimPunkte', plus: 2 });
  await bis(async () => {
    const z = await b.zustand();
    return z.ebenen[0]?.daten.heimPunkte === 2 && z.produktion?.eintraege[0]?.daten.heimPunkte === 2 && z.produktion.listen[0]?.eintraege[0]?.name === 'Firma X' && z.ablaufPosition === (await a.zustand()).ablaufPosition;
  }, 'Spielstand und Liste');

  await schreibeVorlage(a.datei('Beispiel-Produktion', 'vorlagen'), 'neu', { format: 1, name: 'Neu', felder: [] });
  await bis(async () => (await b.zustand()).produktion?.vorlagen.some((v) => v.id === 'neu' && v.vorlage), 'neue Vorlage');
  await fs.rm(a.datei('Beispiel-Produktion', 'vorlagen', 'neu'), { recursive: true });
  await bis(async () => (await b.zustand()).produktion?.vorlagen.every((v) => v.id !== 'neu'), 'gelöschte Vorlage, ohne leeren Ordner', 15000);

  await a.tu('produktionen', 'POST', { name: 'Zweite', aufloesung: { breite: 1920, hoehe: 1080 } });
  await bis(async () => (await b.zustand()).produktion?.id === 'Zweite' && (await b.zustand()).produktion?.vorlagen.length === 3, 'Wechsel in eine neue Produktion');
  await zeige(a, 'Zwei');
  await bis(async () => (await namen(b))[0] === 'Zwei', 'Sendung in der neuen Produktion');
});

test('eine gelöschte Produktion verschwindet auch auf dem Notfall-PC, eigene Dateien dort bleiben', async () => {
  const { a, b } = await paar();
  const aufloesung = { breite: 1920, hoehe: 1080 };
  for (const name of ['Weg', 'Eigenes', 'Archiv']) await a.tu('produktionen', 'POST', { name, aufloesung, auswaehlen: false });
  const da = (name: string) => fs.access(b.datei(name, 'produktion.json')).then(() => true, () => false);
  await bis(async () => (await da('Weg')) && (await da('Eigenes')) && (await da('Archiv')) && (await bereit(b)), 'kopiert', 20000);
  await fs.writeFile(b.datei('Eigenes', 'notiz.txt'), 'nur hier');

  await a.tu('produktionen/Archiv', 'PUT', { archiviert: true });
  for (const name of ['Weg', 'Eigenes']) await a.tu(`produktionen/${name}`, 'DELETE');
  await bis(async () => !(await da('Weg')) && !(await da('Eigenes')), 'gelöscht', 20000);
  await bis(async () => (await b.tu('produktionen', 'GET')).some((p: { id: string; archiviert: boolean }) => p.id === 'Archiv' && p.archiviert), 'archiviert', 20000);
  await bis(() => fs.access(b.datei('Weg')).then(() => false, () => true), 'kein leerer Ordner');
  assert.equal(await fs.readFile(b.datei('Eigenes', 'notiz.txt'), 'utf8'), 'nur hier');
  assert.equal((await b.api('produktionen/Archiv', 'DELETE')).status, 409, 'gelöscht wird nur am Haupt-PC');
});

test('Ausfall: der Notfall-PC merkt es, übernimmt auf Knopfdruck und macht an derselben Stelle weiter', async () => {
  const { a, b, k } = await paar();
  const ids: string[] = [];
  for (const name of ['Eins', 'Zwei', 'Drei']) ids.push((await a.tu('eintraege', 'POST', { vorlage: 'bauchbinde', daten: { name }, imAblauf: true })).id);
  await a.tu('sendung/ablauf-weiter');
  await a.tu('sendung/ablauf-weiter');
  await bis(async () => (await namen(b))[0] === 'Zwei' && (await b.zustand()).produktion?.eintraege.length === 3, 'mitgelaufen');

  const obs = ausgabe(b);
  k.ziehe();
  await bis(async () => !(await b.notfall()).verbunden, 'Ausfall bemerkt', 5000);
  await a.kern.stoppen();
  assert.deepEqual(obs.ebenen(), [], 'von selbst übernimmt er nicht');
  assert.deepEqual(await namen(b), ['Zwei'], 'der letzte Stand bleibt erhalten');

  const beginn = Date.now();
  await b.tu('notfall/uebernehmen');
  assert.ok(Date.now() - beginn < 1000, 'ohne Verbindung wartet er nicht auf den anderen');
  await bis(() => obs.ebenen()?.[0] === 'Zwei', 'auf Sendung');
  assert.equal(obs.letzte?.rolle, 'haupt');
  await b.tu('sendung/ablauf-weiter');
  assert.deepEqual(await namen(b), ['Drei'], '„Weiter“ macht hinter der letzten Grafik weiter');
  assert.equal((await b.api('notfall/uebernehmen', 'POST', {})).status, 400, 'zweimal übernehmen geht nicht');
});

test('Umschalten im laufenden Betrieb: der bisherige Haupt-PC hört auf und läuft danach selbst mit, und zurück', async () => {
  const { a, b } = await paar();
  await zeige(a, 'Anna');
  await bis(async () => (await namen(b))[0] === 'Anna', 'mitgelaufen');
  const [obsA, obsB] = [ausgabe(a), ausgabe(b)];
  await bis(() => obsA.ebenen()?.[0] === 'Anna' && obsB.letzte, 'Ausgaben offen');

  await b.tu('notfall/uebernehmen');
  assert.deepEqual([a.kern.sendet(), b.kern.sendet()], [false, true]);
  await bis(() => obsA.ebenen()?.length === 0 && obsB.ebenen()?.[0] === 'Anna', 'nur noch einer sendet');
  await bis(() => bereit(a), 'der alte Haupt-PC läuft mit');

  await zeige(b, 'Berta');
  const { id } = await b.tu('eintraege', 'POST', { vorlage: 'bauchbinde', daten: { name: 'Vom Ersatz' } });
  await bis(async () => (await namen(a))[0] === 'Berta' && (await a.zustand()).produktion?.eintraege.some((e) => e.id === id), 'Änderungen kommen zurück');

  await a.tu('notfall/uebernehmen');
  assert.deepEqual([a.kern.sendet(), b.kern.sendet()], [true, false]);
  await bis(() => obsA.ebenen()?.[0] === 'Berta' && obsB.ebenen()?.length === 0, 'zurück');
});

test('Netzaussetzer und Übernahme: beide senden, beide melden es, ein Knopfdruck klärt es', async () => {
  const { a, b, k } = await paar();
  await zeige(a, 'Anna');
  await bis(async () => (await namen(b))[0] === 'Anna', 'mitgelaufen');
  k.ziehe();
  await bis(async () => !(await b.notfall()).verbunden, 'getrennt');
  await b.tu('notfall/uebernehmen');
  assert.deepEqual([a.kern.sendet(), b.kern.sendet()], [true, true], 'solange keiner den anderen sieht, sendet auch der alte weiter');

  k.stecke();
  await bis(async () => (await a.notfall()).konflikt && (await b.notfall()).konflikt, 'beide melden es');
  assert.deepEqual([a.kern.sendet(), b.kern.sendet()], [true, true], 'von selbst geht nichts von der Sendung');
  assert.deepEqual(await namen(a), ['Anna']);

  await b.tu('notfall/uebernehmen');
  assert.deepEqual([a.kern.sendet(), b.kern.sendet()], [false, true]);
  await bis(async () => (await b.notfall()).verbunden && !(await b.notfall()).konflikt, 'wieder ein Paar');
});

test('beide senden, und der andere soll weitermachen', async () => {
  const { a, b, k } = await paar();
  await zeige(a, 'Anna');
  await bis(async () => (await namen(b))[0] === 'Anna', 'mitgelaufen');
  k.ziehe();
  await bis(async () => !(await b.notfall()).verbunden, 'getrennt');
  await b.tu('notfall/uebernehmen');
  await zeige(b, 'Falsch');
  assert.match((await b.api('notfall/zuruecktreten', 'POST', {})).daten.fehler, /antwortet kein Grafiktool/, 'ohne den anderen zu sehen, hört niemand auf');
  assert.equal(b.kern.sendet(), true);
  k.stecke();
  await bis(async () => (await b.notfall()).konflikt, 'gemeldet');
  await b.tu('notfall/zuruecktreten');
  assert.deepEqual([a.kern.sendet(), b.kern.sendet()], [true, false]);
  await bis(async () => (await namen(b))[0] === 'Anna' && (await b.notfall()).verbunden, 'läuft wieder mit');
  assert.equal((await a.notfall()).konflikt, false);
});

test('nach einem Absturz und Neustart läuft der frühere Haupt-PC von selbst mit', async () => {
  const { a, b } = await paar();
  await zeige(a, 'Anna');
  await bis(async () => (await namen(b))[0] === 'Anna', 'mitgelaufen');
  await a.kern.stoppen();
  await bis(async () => !(await b.notfall()).verbunden, 'Ausfall');
  await b.tu('notfall/uebernehmen');
  await zeige(b, 'Berta');
  await a.neustart();
  await bis(async () => !a.kern.sendet() && (await namen(a))[0] === 'Berta', 'läuft mit');
  assert.equal(b.kern.sendet(), true);
  assert.equal((await b.notfall()).konflikt, false);

  await b.neustart();
  assert.equal(b.kern.sendet(), true, 'die Rolle bleibt über einen Neustart erhalten');
  await bis(async () => (await a.notfall()).verbunden, 'wieder verbunden');
});

test('eigene Dateien des Notfall-PCs gehen nie verloren', async () => {
  const a = await pc('Regie', { beispiel: true });
  const b = await pc('Ersatz', { beispiel: true });
  await b.tu('produktionen', 'POST', { name: 'Nur hier', aufloesung: { breite: 1920, hoehe: 1080 }, auswaehlen: false });
  await b.tu('eintraege', 'POST', { vorlage: 'bauchbinde', daten: { name: 'Meine Arbeit' } });
  await fs.writeFile(b.datei('Beispiel-Produktion', 'medien', 'eigenes.png'), 'bild');
  const vorher = await fs.readFile(b.datei('Beispiel-Produktion', 'ablauf.json'), 'utf8');
  await a.tu('eintraege', 'POST', { vorlage: 'bauchbinde', daten: { name: 'Vom Haupt-PC' } });
  await verbinde(b, a.kern.port);

  assert.equal((await b.zustand()).produktion?.eintraege[0]?.daten.name, 'Vom Haupt-PC');
  const { gesichert } = (await b.notfall()).kopie!;
  assert.ok(gesichert.startsWith(path.join(b.ordner, 'Sicherungen')));
  assert.equal(await fs.readFile(path.join(gesichert, 'Beispiel-Produktion', 'ablauf.json'), 'utf8'), vorher);
  assert.deepEqual(await fs.readdir(path.join(gesichert, 'Beispiel-Produktion')), ['ablauf.json'], 'gleiche Dateien werden nicht gesichert');
  assert.ok(await fs.stat(b.datei('Beispiel-Produktion', 'medien', 'eigenes.png')), 'zusätzliche Dateien bleiben');
  assert.ok(await fs.stat(b.datei('Nur-hier', 'produktion.json')), 'andere Produktionen bleiben');

  // Weitere Änderungen ersetzen nur noch Kopien.
  await a.tu('eintraege', 'POST', { vorlage: 'bauchbinde', daten: { name: 'Noch eine' } });
  await bis(async () => (await b.zustand()).produktion?.eintraege.length === 2, 'zweite Änderung');
  assert.equal(await fs.readFile(path.join(gesichert, 'Beispiel-Produktion', 'ablauf.json'), 'utf8'), vorher);
});

test('große Dateien laufen nebenher, kleine Änderungen warten nicht auf sie, und ein Abriss hinterlässt nichts Halbes', async () => {
  const { a, b, k } = await paar();
  const inhalt = Buffer.alloc(90 * 1024 * 1024, 7);
  await fs.writeFile(a.datei('Beispiel-Produktion', 'medien', 'gross.mp4'), inhalt);
  await bis(async () => (await b.notfall()).kopie!.aktiv.dateien === 1, 'große Datei steht an');
  await a.tu('eintraege', 'POST', { vorlage: 'bauchbinde', daten: { name: 'Schnell' } });
  await bis(async () => (await b.zustand()).produktion?.eintraege.length === 1, 'kleine Änderung', 1000);
  await bis(async () => (await b.notfall()).kopie!.aktiv.dateien === 1, 'die große ist noch unterwegs', 1000);
  await bis(async () => (await a.notfall()).kopie?.aktiv.dateien === 1, 'auch der Haupt-PC sieht, was fehlt', 1000);

  k.ziehe();
  await bis(async () => !(await b.notfall()).verbunden, 'getrennt');
  assert.equal((await b.notfall()).kopie!.aktiv.dateien, 1, 'auch ohne Verbindung ist klar, dass etwas fehlt');
  const medien = b.datei('Beispiel-Produktion', 'medien');
  await bis(async () => (await fs.readdir(medien)).length === 0, 'keine halbe Datei');
  k.stecke();
  await bis(() => bereit(b), 'nachgeholt', 15000);
  assert.ok(inhalt.equals(await fs.readFile(path.join(medien, 'gross.mp4'))));
});

test('Trennen: ein Notfall-PC geht dabei nicht auf Sendung, und beide sind wieder allein', async () => {
  const { a, b } = await paar();
  await zeige(a, 'Anna');
  await bis(async () => (await namen(b))[0] === 'Anna', 'mitgelaufen');
  const obs = ausgabe(b);
  let gesehen = false;
  await bis(() => obs.letzte, 'Ausgabe offen');
  const wache = setInterval(() => (gesehen ||= !!obs.ebenen()?.length), 1);
  await b.tu('notfall', 'DELETE');
  await bis(async () => (await a.notfall()).partner === null, 'auch der andere weiß es');
  await new Promise((ok) => setTimeout(ok, 100));
  clearInterval(wache);
  assert.equal(gesehen, false);
  assert.deepEqual([await namen(a), await namen(b)], [['Anna'], []]);
  assert.equal(b.kern.sendet(), true);
  await zeige(b, 'Eigenes');
});

test('Einrichten: falsche Adressen, sich selbst, ein Notfall-PC, etwas auf Sendung, ein dritter PC', async () => {
  const { a, b } = await paar();
  const c = await pc('Dritter', { beispiel: true });
  const versuch = async (p: Pc, port: number) => (await p.api('notfall', 'PUT', { adresse: `127.0.0.1:${port}` })).daten.fehler as string;
  assert.match(await versuch(c, 1), /antwortet kein Grafiktool/);
  assert.match(await versuch(c, c.kern.port), /Adresse dieses PCs/);
  assert.match(await versuch(c, b.kern.port), /selbst als Notfall-PC/);
  assert.match(await versuch(c, a.kern.port), /schon „Ersatz“/);
  await zeige(c, 'Läuft');
  assert.match(await versuch(c, a.kern.port), /auf Sendung/);
  assert.equal(c.kern.sendet(), true);

  assert.equal(leseAdresse(' 192.168.0.10 '), '192.168.0.10:8090');
  assert.equal(leseAdresse('http://grafik-pc:8091/#live'), 'grafik-pc:8091');
  assert.equal(leseAdresse('192.168.0.10:80'), '192.168.0.10:80');
  for (const falsch of ['', 'a b', '://']) assert.throws(() => leseAdresse(falsch), /Adresse/, falsch);
});

test('PIN: nötig zum Einrichten, danach gilt sie auf beiden PCs, und der Abgleich braucht sie nicht mehr', async () => {
  const ip = netzwerkAdressen()[0]?.ip;
  assert.ok(ip, 'dieser Test braucht einen Netzwerkanschluss');
  const a = await pc('Regie', { beispiel: true, host: '0.0.0.0' });
  const b = await pc('Ersatz', { host: '0.0.0.0' });
  await a.tu('zugriff', 'PUT', { modus: 'pin', pin: '4711' });
  const adresse = `${ip}:${a.kern.port}`;
  assert.match((await b.api('notfall', 'PUT', { adresse })).daten.fehler, /PIN/);
  assert.match((await b.api('notfall', 'PUT', { adresse, pin: '0000' })).daten.fehler, /PIN/);
  await b.tu('notfall', 'PUT', { adresse, pin: '4711' });
  await bis(() => bereit(b), 'mit PIN verbunden');
  assert.deepEqual((await b.api('zugriff')).daten, { modus: 'pin', pin: '4711' });

  await a.tu('zugriff', 'PUT', { modus: 'aus', pin: '1234' });
  await bis(async () => (await b.api('zugriff')).daten.pin === '1234', 'neue PIN kommt an');
  await zeige(a, 'Anna');
  await bis(async () => (await namen(b))[0] === 'Anna', 'der Abgleich läuft weiter');

  // Fremde Geräte kommen an den Abgleich nicht heran, die Frage nach der Rolle ist offen.
  const fremd = (pfad: string, o: RequestInit = {}) => fetch(`http://${adresse}/api/${pfad}`, o);
  assert.equal((await fremd('abgleich/produktionen')).status, 401);
  assert.equal((await fremd('abgleich/produktionen', { headers: { 'X-Grafiktool-Partner': 'x'.repeat(48) } })).status, 401);
  assert.equal((await fremd('notfall/abloesen', { method: 'POST', body: '{"amtszeit":99}' })).status, 401);
  assert.equal((await fremd('notfall/getrennt', { method: 'POST' })).status, 401);
  assert.equal((await fremd('notfall')).status, 403);
  const rolle = await fremd('notfall/rolle');
  assert.equal(rolle.headers.get('access-control-allow-origin'), '*');
  assert.equal(((await rolle.json()) as RolleAntwort).rolle, 'haupt');
  assert.doesNotMatch(JSON.stringify([(await a.notfall()), (await a.zustand())]), /schluessel/);
});

test('der Abgleich gibt nur Dateien der Produktionen her', async () => {
  const { a, b } = await paar();
  const { partner } = JSON.parse(await fs.readFile(path.join(b.ordner, 'einstellungen.json'), 'utf8')).notfall;
  const kopf = { 'X-Grafiktool-Partner': partner.schluessel };
  assert.equal((await a.api('abgleich/produktionen', 'GET', undefined, kopf)).status, 200);
  for (const pfad of ['../../einstellungen.json', '..%2f..%2feinstellungen.json', '.abgleich.json', '/etc/passwd', '']) {
    assert.equal((await a.api(`abgleich/datei/Beispiel-Produktion?pfad=${encodeURIComponent(pfad)}`, 'GET', undefined, kopf)).status, 404, pfad);
  }
  assert.equal((await a.api('abgleich/datei/..?pfad=einstellungen.json', 'GET', undefined, kopf)).status, 404);
});

test('Companion: Stand des Notfall-PCs, und die Taste übernimmt nur dort, wo es etwas zu übernehmen gibt', async () => {
  const { a, b, k } = await paar();
  await zeige(a, 'Anna');
  await bis(async () => (await namen(b))[0] === 'Anna', 'mitgelaufen');
  const werte = async (p: Pc) => (await p.api('steuerung')).daten.werte;
  let w = await werte(a);
  assert.equal(w.variablen.notfall, 'Notfall-PC bereit');
  assert.ok(w.an.includes('notfall-bereit'));
  assert.equal((await a.api('steuerung', 'POST', { befehl: 'notfall-uebernehmen' })).status, 400);
  w = await werte(b);
  assert.equal(w.variablen.notfall, 'Übernehmen');
  assert.ok(w.an.includes('notfall-wartet') && !w.an.includes('sendung'), 'nichts leuchtet rot, solange dieser PC nicht sendet');
  k.ziehe();
  await b.tu('steuerung', 'POST', { befehl: 'notfall-uebernehmen' });
  assert.equal(b.kern.sendet(), true);
  assert.ok((await werte(b)).an.includes('sendung'));
});

test('Zeiten werden auf die Uhr des anderen PCs umgerechnet', () => {
  const uhr: Uhrwert = { modus: 'dauer', uhrzeit: '', dauer: 60, ziel: 10_000, rest: 0 };
  const e = { ebene: 1, vorlage: 'v', instanz: 1, schritt: 0, eintrag: null, seit: 1000, bis: 5000, daten: { zeit: uhr, name: 'x', steht: { ...uhr, ziel: null } }, maz: { dauer: 9, start: 2000, position: 0 } };
  const [n] = verschiebeEbenen([e], -500);
  assert.deepEqual([n!.seit, n!.bis, n!.maz!.start, (n!.daten.zeit as Uhrwert).ziel, (n!.daten.steht as Uhrwert).ziel, n!.daten.name], [500, 4500, 1500, 9500, null, 'x']);
  assert.equal(e.maz.start, 2000, 'das Original bleibt');
  const [o] = verschiebeEbenen([{ ...e, bis: null, maz: null }], 5);
  assert.deepEqual([o!.bis, o!.maz], [null, null]);
  const ablauf = JSON.parse(verschiebeAblauf(JSON.stringify({ format: 1, eintraege: [{ id: 'a', daten: { zeit: uhr } }, { id: 'b' }] }), 1000));
  assert.equal(ablauf.eintraege[0].daten.zeit.ziel, 11_000);
  assert.equal(verschiebeAblauf('{kaputt', 1000), '{kaputt');
});

test('Produktionen an anderen Orten: der Notfall-PC kopiert sie, und ein fehlendes Laufwerk löscht dort nichts', { skip: process.platform === 'win32' && 'Windows benennt keinen Ordner um, den das Programm beobachtet' }, async () => {
  const { a, b } = await paar();
  const stick = path.join(a.ordner, 'Stick');
  await fs.mkdir(stick);
  await a.tu('produktionen/Beispiel-Produktion/verschieben', 'POST', { ordner: stick });
  await bis(() => bereit(b), 'nach dem Verschieben abgeglichen');
  const seite = b.datei('Beispiel-Produktion', 'vorlagen', 'bauchbinde', 'index.html');
  await fs.access(seite);

  await fs.rename(stick, path.join(a.ordner, 'abgezogen'));
  await a.tu('produktionen', 'POST', { name: 'Berlin', aufloesung: { breite: 1920, hoehe: 1080 } });
  await bis(async () => (await b.zustand()).produktion?.id === 'Berlin', 'die neue ist drüben offen');
  await new Promise((ok) => setTimeout(ok, 1500));
  await fs.access(seite);

  // Am Notfall-PC ein anderer Standardordner: Vorhandene Kopien werden an ihrem Ort weiter aktualisiert.
  const neu = path.join(b.ordner, 'Neu');
  await fs.mkdir(neu);
  await b.tu('speicherort', 'PUT', { ordner: neu });
  await fs.writeFile(a.datei('Berlin', 'medien', 'logo.png'), 'x');
  await bis(() => fs.access(b.datei('Berlin', 'medien', 'logo.png')).then(() => true, () => false), 'Kopie am alten Ort aktualisiert');
  assert.deepEqual((await fs.readdir(neu)).filter((n) => n !== 'CLAUDE.md'), []);
});

test('fehlt der Ordner der offenen Produktion am Haupt-PC, behält der Notfall-PC seine Kopie', async () => {
  const { a, b } = await paar();
  const seite = b.datei('Beispiel-Produktion', 'vorlagen', 'bauchbinde', 'index.html');
  await fs.access(seite);
  await fs.rm(a.datei('Beispiel-Produktion'), { recursive: true, maxRetries: 5, retryDelay: 100 });
  await new Promise((ok) => setTimeout(ok, 2000));
  await fs.access(seite);
  // Andere Produktionen gehen trotzdem weiter.
  await a.tu('produktionen', 'POST', { name: 'Berlin', aufloesung: { breite: 1920, hoehe: 1080 } });
  await bis(() => fs.access(b.datei('Berlin', 'produktion.json')).then(() => true, () => false), 'die neue kommt an');
  await fs.access(seite);
});
