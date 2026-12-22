import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';
import { starteKern, type Kern } from '../../src/kern/server.ts';
import { varId, type Beschreibung, type Werte } from '../../src/kern/steuerung.ts';
import type { Uhrwert, ZustandNachricht } from '../../src/kern/typen.ts';
import { BEISPIELE, schreibeVorlage, tempOrdner, WURZEL } from './hilfen.ts';

let kern: Kern;
let t: Awaited<ReturnType<typeof tempOrdner>>;

before(async () => {
  t = await tempOrdner();
  kern = await starteKern({ produktionenOrdner: path.join(t.pfad, 'P'), oberflaecheOrdner: t.pfad, beispielOrdner: BEISPIELE, beispielProduktion: true, port: 0, host: '127.0.0.1', version: 'test' });
  await schreibeVorlage(path.join(t.pfad, 'P', 'Beispiel-Produktion', 'vorlagen'), 'pause', {
    format: 1,
    name: 'Pause',
    ebene: 3,
    felder: [
      { id: 'titel', typ: 'text', label: 'Titel', beispiel: '' },
      { id: 'zeit', typ: 'uhr', label: 'Zeit', beispiel: 600 },
      { id: 'seite', typ: 'auswahl', label: 'Seite', optionen: [{ wert: 'l', label: 'Links' }, { wert: 'r', label: 'Rechts' }], beispiel: 'l' },
      { id: 'logos', typ: 'liste', label: 'Logos', beispiel: 'sponsoren' },
    ],
  });
  await api('sendung/neu-einlesen');
});
after(async () => {
  await kern.stoppen();
  await t.weg();
});

async function api(pfad: string, methode = 'POST', koerper: unknown = {}) {
  const res = await fetch(`http://127.0.0.1:${kern.port}/api/${pfad}`, { method: methode, body: methode === 'GET' ? undefined : JSON.stringify(koerper) });
  return { status: res.status, daten: (await res.json()) as any };
}
const zustand = async () => (await api('zustand', 'GET')).daten as ZustandNachricht;
const steuerung = async () => (await api('steuerung', 'GET')).daten as { beschreibung: Beschreibung; werte: Werte };
const befehl = async (befehl: string, werte: Record<string, unknown> = {}) => {
  const r = await api('steuerung', 'POST', { befehl, werte });
  assert.equal(r.status, 200, r.daten.fehler);
};
const abgelehnt = async (befehl: string, werte: Record<string, unknown>, fehler: RegExp) => {
  const r = await api('steuerung', 'POST', { befehl, werte });
  assert.equal(r.status, 400);
  assert.match(r.daten.fehler, fehler);
};
const lege = async (koerper: unknown) => (await api('eintraege', 'POST', koerper)).daten.id as string;
const aufSendung = async () => (await zustand()).ebenen.map((e) => e.eintrag);
async function leeren() {
  await api('sendung/aus');
  for (const e of (await zustand()).produktion!.eintraege) await api(`eintraege/${e.id}`, 'DELETE');
}

test('jede Taste passt zu einem Befehl, einer Rückmeldung und einer Variablen', async () => {
  await api('listen/sponsoren', 'PUT', { name: 'Sponsoren', eintraege: [{ id: 'a', name: 'Firma A' }] });
  await lege({ vorlage: 'spielstand', imAblauf: false });
  await lege({ vorlage: 'pause' });
  await lege({ vorlage: '@maz' });
  const { beschreibung: b, werte } = await steuerung();
  const variablen = new Set(b.variablen.map((v) => v.id));
  assert.equal(variablen.size, b.variablen.length, 'keine Variable doppelt');
  assert.equal(new Set(b.tasten.map((x) => x.id)).size, b.tasten.length, 'keine Taste doppelt');
  assert.deepEqual(Object.keys(werte.variablen).sort(), [...variablen].sort(), 'jede Variable hat einen Wert');
  for (const v of variablen) assert.match(v, /^\w+$/);
  const passt = (def: { id: string; optionen: { id: string; optionen?: { wert: string }[] }[] } | undefined, w: Record<string, unknown>, wo: string) => {
    assert.ok(def, wo);
    assert.deepEqual(Object.keys(w), def.optionen.map((o) => o.id), `${wo}: alle Optionen in derselben Reihenfolge`);
    for (const o of def.optionen) if (o.optionen) assert.ok(o.optionen.some((x) => x.wert === w[o.id]), `${wo}: ${o.id}`);
  };
  for (const x of b.tasten) {
    assert.ok(b.gruppen.some((g) => g.id === x.gruppe));
    if (x.symbol) assert.ok(b.symbole[x.symbol], x.symbol);
    for (const a of [...x.druecken, ...(x.links ?? []), ...(x.rechts ?? [])]) passt(b.befehle.find((y) => y.id === a.befehl), a.werte, x.id);
    for (const l of x.leuchtet) passt(b.rueckmeldungen.find((y) => y.id === l.rueckmeldung), l.werte, x.id);
    for (const [, v] of x.text.matchAll(/\{(\w+)\}/g)) assert.ok(variablen.has(v!), `${x.id}: {${v}}`);
  }
  assert.equal(b.tasten.filter((x) => x.gruppe === 'zahlen').length, 4, 'Punkte links und rechts, je plus und minus');
  await leeren();
});

test('Grafik und Platz: umschalten, nur ein, nur aus, leerer Platz', async () => {
  const a = await lege({ vorlage: 'bauchbinde', daten: { name: 'A' } });
  const j = await lege({ vorlage: 'spielstand', imAblauf: false });
  await befehl('grafik', { grafik: a, modus: 'umschalten' });
  await befehl('platz', { reihe: 'jederzeit', platz: 1, modus: 'ein' });
  await befehl('platz', { reihe: 'jederzeit', platz: 1, modus: 'ein' });
  assert.deepEqual(await aufSendung(), [j, a]);
  const { werte } = await steuerung();
  for (const x of [`grafik:${a}`, 'platz:ablauf:1', 'platz:jederzeit:1', 'sendung', 'ebene:1', 'ebene:2']) assert.ok(werte.an.includes(x), x);
  assert.equal(werte.variablen.ebene_2, 'A');
  await befehl('platz', { reihe: 'ablauf', platz: 1, modus: 'umschalten' });
  await befehl('platz', { reihe: 'jederzeit', platz: 1, modus: 'aus' });
  await befehl('platz', { reihe: 'ablauf', platz: 30, modus: 'umschalten' });
  assert.deepEqual(await aufSendung(), []);
  await abgelehnt('grafik', { grafik: 'gibtsnicht' }, /nicht/);
  await abgelehnt('gibtsnicht', {}, /gibt es in dieser Version/);
  await leeren();
});

test('Ablauf: Weiter, Anzeige der nächsten Grafik, von vorn', async () => {
  const a = await lege({ vorlage: 'bauchbinde', daten: { name: 'A' } });
  const b = await lege({ vorlage: 'bauchbinde', daten: { name: 'B' } });
  assert.equal((await steuerung()).werte.variablen.weiter, 'A');
  await befehl('ablauf', { aktion: 'weiter' });
  let w = (await steuerung()).werte;
  assert.deepEqual([w.variablen.weiter, w.variablen.ablauf_nr, w.an.includes('platz-dran:2'), w.an.includes(`grafik-dran:${b}`)], ['B', 1, true, true]);
  await befehl('ablauf', { aktion: 'weiter' });
  assert.deepEqual(await aufSendung(), [b]);
  assert.equal((await steuerung()).werte.variablen.weiter, 'Ablauf zu Ende');
  await abgelehnt('ablauf', { aktion: 'weiter' }, /letzte Grafik/);
  await befehl('ablauf', { aktion: 'von-vorn' });
  w = (await steuerung()).werte;
  assert.equal(w.variablen.weiter, 'A');
  assert.deepEqual(await aufSendung(), [b]);
  assert.ok(a);
  await leeren();
});

test('Countdown auf Sendung und vorbereitet bedienen', async () => {
  await abgelehnt('uhr', { uhr: 'laufend', aktion: 'plus', minuten: 1 }, /kein Countdown auf Sendung/);
  const id = await lege({ vorlage: 'pause' });
  const uhr = async () => (await zustand()).produktion!.eintraege[0]!.daten.zeit as Uhrwert;
  await befehl('uhr', { uhr: `${id}/zeit`, aktion: 'plus', minuten: 5 });
  assert.equal((await uhr()).rest, 900_000);
  await befehl('grafik', { grafik: id, modus: 'ein' });
  assert.equal((await steuerung()).werte.variablen.countdown, '15:00');
  await befehl('uhr', { uhr: 'laufend', aktion: 'start-stopp' });
  let w = (await steuerung()).werte;
  assert.ok(w.an.includes('uhr:laufend') && w.an.includes(`uhr:${id}/zeit`));
  assert.match(String(w.variablen[varId('uhr', id, 'zeit')]), /^1[45]:\d\d$/);
  await befehl('uhr', { uhr: 'laufend', aktion: 'start-stopp' });
  assert.equal((await uhr()).ziel, null);
  await befehl('uhr', { uhr: 'laufend', aktion: 'ab-jetzt', minuten: 5 });
  assert.ok(Math.abs((await uhr()).ziel! - Date.now() - 300_000) < 2000);
  await befehl('uhr', { uhr: 'laufend', aktion: 'uhrzeit', uhrzeit: '18:30' });
  assert.equal((await uhr()).uhrzeit, '18:30');
  await befehl('schritt', { grafik: 'laufend' });
  assert.equal((await zustand()).ebenen[0]!.schritt, 1);
  await befehl('ebene-aus', { ebene: 3 });
  assert.deepEqual(await aufSendung(), []);
  await abgelehnt('schritt', { grafik: id }, /nicht auf Sendung/);
  await leeren();
});

test('Zahlen und Inhalte ändern, sofort auf Sendung und gespeichert', async () => {
  const s = await lege({ vorlage: 'spielstand' });
  const p = await lege({ vorlage: 'pause' });
  await befehl('grafik', { grafik: s, modus: 'ein' });
  await befehl('zahl', { feld: `${s}/heimPunkte`, aktion: 'plus', wert: 3 });
  await befehl('zahl', { feld: `${s}/heimPunkte`, aktion: 'plus', wert: -1 });
  await befehl('zahl', { feld: `${s}/gastPunkte`, aktion: 'setzen', wert: -5 });
  await befehl('feld', { feld: `${s}/heim`, wert: 'Musterstadt' });
  const z = await zustand();
  for (const d of [z.ebenen[0]!.daten, z.produktion!.eintraege[0]!.daten]) assert.deepEqual([d.heimPunkte, d.gastPunkte, d.heim], [2, 0, 'Musterstadt']);
  assert.equal((await steuerung()).werte.variablen[varId('zahl', s, 'heimPunkte')], 2);

  await befehl('feld', { feld: `${p}/seite`, wert: 'rechts' });
  assert.equal((await zustand()).produktion!.eintraege[1]!.daten.seite, 'r');
  await abgelehnt('feld', { feld: `${p}/seite`, wert: 'oben' }, /passt nicht in das Feld „Seite“/);
  await abgelehnt('feld', { feld: `${p}/zeit`, wert: '5' }, /Countdown/);
  await abgelehnt('feld', { feld: '', wert: '5' }, /Feld auswählen/);
  await leeren();
});

test('MAZ: Pause, springen, Restzeit', async () => {
  await leeren();
  await fs.mkdir(path.join(t.pfad, 'P', 'Beispiel-Produktion', 'medien'), { recursive: true });
  await fs.copyFile(path.join(WURZEL, 'test', 'daten', 'maz.mp4'), path.join(t.pfad, 'P', 'Beispiel-Produktion', 'medien', 'Einspieler.mp4'));
  await api('sendung/neu-einlesen');
  const id = await lege({ vorlage: '@maz', daten: { video: 'Einspieler.mp4', ende: 'stehen' } });
  const { beschreibung } = await steuerung();
  assert.ok(beschreibung.befehle.find((b) => b.id === 'maz')!.optionen[0]!.optionen!.some((o) => o.wert === id && o.label === 'Einspieler'));
  await abgelehnt('maz', { maz: 'laufend', aktion: 'pause' }, /keine MAZ/);

  await befehl('grafik', { grafik: id, modus: 'ein' });
  assert.ok((await steuerung()).werte.an.includes(`maz:${id}`));
  await befehl('maz', { maz: 'laufend', aktion: 'umschalten' });
  await befehl('maz', { maz: id, aktion: 'springen', sekunden: '2' });
  const { werte } = await steuerung();
  assert.deepEqual([werte.variablen.maz_rest, werte.variablen.maz_position], ['0:01', '0:02']);
  assert.ok(!werte.an.some((x) => x.startsWith('maz:')), 'angehalten');
  await befehl('maz', { maz: 'laufend', aktion: 'springen', sekunden: -1 });
  assert.equal((await steuerung()).werte.variablen.maz_rest, '0:02');
  await api('sendung/aus');
  assert.equal((await steuerung()).werte.variablen.maz_rest, '');
});

test('Sponsoren schalten, auch zwei Tasten gleichzeitig', async () => {
  await api('listen/sponsoren', 'PUT', { name: 'Sponsoren', eintraege: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B', aktiv: false }] });
  await Promise.all([befehl('listeneintrag', { eintrag: 'sponsoren/a', modus: 'umschalten' }), befehl('listeneintrag', { eintrag: 'sponsoren/b', modus: 'ein' })]);
  assert.deepEqual((await zustand()).produktion!.listen[0]!.eintraege.map((x) => x.aktiv), [false, true]);
  const { werte } = await steuerung();
  assert.ok(werte.an.includes('listeneintrag:sponsoren/b') && !werte.an.includes('listeneintrag:sponsoren/a'));
  await abgelehnt('listeneintrag', { eintrag: 'sponsoren/weg' }, /nicht mehr/);
});

test('Produktion wechseln nur mit leerer Sendung oder ausdrücklich, neue Produktion erscheint in der Auswahl', async () => {
  await steuerung();
  const { status, daten } = await api('produktionen', 'POST', { name: 'Zweite', aufloesung: { breite: 1920, hoehe: 1080 }, auswaehlen: false });
  assert.equal(status, 201, daten.fehler);
  const id = daten.id as string;
  assert.ok((await steuerung()).beschreibung.tasten.some((x) => x.id === `produktion-${id}`));
  const a = await lege({ vorlage: 'bauchbinde' });
  await befehl('grafik', { grafik: a });
  await abgelehnt('produktion', { produktion: id, erzwingen: false }, /noch Grafiken auf Sendung/);
  assert.deepEqual(await aufSendung(), [a]);
  await befehl('produktion', { produktion: id, erzwingen: true });
  assert.equal((await steuerung()).werte.variablen.produktion, 'Zweite');
  await befehl('produktion', { produktion: 'Beispiel-Produktion' });
  await leeren();
});

test('Leitung: erst alles, dann nur Änderungen, und die Restzeit läuft mit', async () => {
  const id = await lege({ vorlage: 'pause', daten: { titel: 'Pause' } });
  const nachrichten: any[] = [];
  const verbinde = async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${kern.port}/steuerung`);
    ws.on('message', (d) => nachrichten.push(JSON.parse(String(d))));
    await new Promise((ok) => ws.once('open', ok));
    return ws;
  };
  const warte = async (fn: (n: any) => boolean) => {
    for (const ende = Date.now() + 5000; Date.now() < ende; await new Promise((ok) => setTimeout(ok, 10))) {
      const i = nachrichten.findIndex(fn);
      if (i >= 0) return nachrichten.splice(0, i + 1).at(-1);
    }
    assert.fail('Nachricht fehlt');
  };
  const ws = await verbinde();
  await warte((n) => n.art === 'beschreibung');
  const alles = await warte((n) => n.art === 'werte');
  assert.equal(alles.variablen.ablauf_1, 'Pause');

  await befehl('grafik', { grafik: id });
  const n = await warte((x) => x.art === 'werte');
  assert.ok(n.an.includes(`grafik:${id}`));
  assert.equal(n.variablen.auf_sendung, 'Pause');
  assert.equal(n.variablen.ablauf_1, undefined, 'nur, was sich geändert hat');

  await befehl('uhr', { uhr: 'laufend', aktion: 'start' });
  await warte((x) => x.variablen?.countdown === '9:59');
  await warte((x) => x.variablen?.countdown === '9:58');

  // Ein zweites Companion bekommt trotzdem sofort alles.
  nachrichten.length = 0;
  const zwei = await verbinde();
  await warte((x) => x.art === 'beschreibung');
  assert.equal((await warte((x) => x.art === 'werte')).variablen.ablauf_1, 'Pause');
  ws.terminate();
  zwei.terminate();
  await leeren();
});

test('Namen von Variablen bleiben eindeutig', () => {
  assert.equal(varId('grafik', 'a1b2'), 'grafik_a1b2');
  assert.notEqual(varId('grafik', 'jörg'), varId('grafik', 'järg'));
  assert.match(varId('grafik', 'Größe 1/2'), /^\w+$/);
});
