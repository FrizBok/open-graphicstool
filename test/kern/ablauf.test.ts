import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { pruefeAblauf, sortiere } from '../../src/kern/ablauf.ts';
import { Sendung } from '../../src/kern/sendung.ts';
import { starteKern, type Kern } from '../../src/kern/server.ts';
import type { Eintrag, ZustandNachricht } from '../../src/kern/typen.ts';
import { BEISPIELE, tempOrdner } from './hilfen.ts';

let kern: Kern;
let t: Awaited<ReturnType<typeof tempOrdner>>;
let datei: string;

const starte = () =>
  starteKern({ produktionenOrdner: path.join(t.pfad, 'P'), oberflaecheOrdner: t.pfad, beispielOrdner: BEISPIELE, beispielProduktion: true, port: 0, host: '127.0.0.1', version: 'test' });

before(async () => {
  t = await tempOrdner();
  kern = await starte();
  datei = path.join(t.pfad, 'P', 'Beispiel-Produktion', 'ablauf.json');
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
const liste = async () => (await zustand()).produktion!.eintraege;
const lege = async (koerper: unknown) => (await api('eintraege', 'POST', koerper)).daten.id as string;
async function leeren() {
  await api('sendung/aus');
  for (const e of await liste()) await api(`eintraege/${e.id}`, 'DELETE');
}

test('vorbereiten: anlegen, ändern, duplizieren, sortieren, löschen, und alles steht nach einem Neustart noch da', async () => {
  const a = await lege({ vorlage: 'bauchbinde', daten: { name: 'Anna', funktion: 'Ärztin' }, gruppe: ' Vormittag ' });
  const b = await lege({ vorlage: 'spielstand', name: 'Finale', ebene: 5, standzeit: 8 });
  const c = await lege({ vorlage: 'bauchbinde', daten: { name: 'Zwischen' }, nach: a });
  assert.deepEqual((await liste()).map((e) => e.id), [a, c, b]);
  assert.equal((await liste())[0]!.gruppe, 'Vormittag');

  const r = await api(`eintraege/${a}`, 'PUT', { daten: { name: 'Anna Neu' } });
  assert.equal(r.daten.daten.name, 'Anna Neu');
  assert.equal(r.daten.daten.funktion, 'Ärztin', 'nicht mitgeschickte Felder bleiben');

  const kopie = (await api(`eintraege/${a}/duplizieren`)).daten.id;
  assert.deepEqual((await liste()).map((e) => e.id), [a, kopie, c, b]);
  await api('eintraege/reihenfolge', 'PUT', { ids: [b, a, kopie, c] });
  await api(`eintraege/${kopie}`, 'DELETE');
  const vorher = await liste();
  assert.deepEqual(vorher.map((e) => e.id), [b, a, c]);

  await kern.stoppen();
  kern = await starte();
  assert.deepEqual(await liste(), vorher);
  await leeren();
});

test('gleichzeitige Änderungen gehen nicht verloren', async () => {
  await Promise.all(Array.from({ length: 25 }, (_, i) => lege({ vorlage: 'bauchbinde', daten: { name: `P${i}` } })));
  assert.equal((await liste()).length, 25);
  assert.equal(JSON.parse(await fs.readFile(datei, 'utf8')).eintraege.length, 25);
  await leeren();
});

test('live: ein- und ausblenden, umschalten, Änderung nur auf Wunsch auf Sendung', async () => {
  const a = await lege({ vorlage: 'bauchbinde', daten: { name: 'Anna' } });
  const b = await lege({ vorlage: 'spielstand', daten: { heim: 'FCM' } });
  await api(`eintraege/${a}/zeigen`);
  await api(`eintraege/${b}/umschalten`);
  assert.deepEqual((await zustand()).ebenen.map((e) => e.eintrag), [b, a]);

  const instanz = (await zustand()).ebenen[1]!.instanz;
  await api(`eintraege/${a}`, 'PUT', { daten: { name: 'Berta' } });
  assert.equal((await zustand()).ebenen[1]!.daten.name, 'Anna', 'Speichern allein ändert nichts auf Sendung');
  await api(`eintraege/${a}`, 'PUT', { aufSendung: true });
  assert.equal((await zustand()).ebenen[1]!.daten.name, 'Berta');
  assert.equal((await zustand()).ebenen[1]!.instanz, instanz, 'ohne neue Einblendung');

  await api(`eintraege/${b}/umschalten`);
  assert.deepEqual((await zustand()).ebenen.map((e) => e.eintrag), [a]);
  await api(`eintraege/${a}`, 'DELETE');
  assert.equal((await zustand()).ebenen.length, 1, 'Löschen nimmt eine laufende Grafik nicht von der Sendung');
  await api(`eintraege/${a}/ausblenden`);
  assert.equal((await zustand()).ebenen.length, 0);
  await leeren();
});

test('Weiter im Ablauf: vorige Grafik geht aus, alles außerhalb des Ablaufs bleibt stehen', async () => {
  const sponsoren = await lege({ vorlage: 'spielstand', imAblauf: false });
  const a = await lege({ vorlage: 'bauchbinde', daten: { name: 'A' } });
  const b = await lege({ vorlage: 'vollbild-titel' });
  const c = await lege({ vorlage: 'bauchbinde', daten: { name: 'C' } });
  await api(`eintraege/${sponsoren}/zeigen`);
  const weiter = async () => {
    const r = await api('sendung/ablauf-weiter');
    const z = await zustand();
    return [r.daten.eintrag, z.ablaufPosition, z.ebenen.map((e) => e.eintrag)];
  };
  assert.deepEqual(await weiter(), [a, a, [sponsoren, a]]);
  assert.deepEqual(await weiter(), [b, b, [sponsoren, b]]);
  await api(`eintraege/${b}`, 'DELETE');
  assert.equal((await zustand()).ablaufPosition, a, 'nach dem Löschen geht es an derselben Stelle weiter');
  assert.equal((await weiter())[0], c);
  const ende = await api('sendung/ablauf-weiter');
  assert.match(ende.daten.fehler, /letzte Grafik/);

  // Ein Klick auf einen Eintrag setzt die Position, einer außerhalb des Ablaufs nicht.
  await api(`eintraege/${a}/zeigen`);
  await api(`eintraege/${sponsoren}/zeigen`);
  assert.equal((await zustand()).ablaufPosition, a);
  await api('sendung/ablauf-position', 'POST', { eintrag: null });
  assert.equal((await weiter())[0], a);
  await leeren();
  await api('sendung/ablauf-position', 'POST', { eintrag: null });
  assert.match((await api('sendung/ablauf-weiter')).daten.fehler, /leer/);
});

test('Tabelle übernehmen und später erneut einlesen: aktualisiert statt verdoppelt, löscht nichts', async () => {
  const zeile = (name: string, funktion: string) => ({ schluessel: name, daten: { name, funktion } });
  const lies = async (zeilen: unknown[], probe = false) => (await api('eintraege/tabelle', 'POST', { vorlage: 'bauchbinde', quelle: 'referenten.xlsx', gruppe: 'Referenten', zeilen, probe })).daten;
  const erste = [zeile('Anna', 'Ärztin'), zeile('Max', 'Vortrag 1'), zeile('Max', 'Vortrag 2')];
  assert.deepEqual(await lies(erste, true), { neu: 3, geaendert: 0, gleich: 0, fehlend: [] });
  assert.equal((await liste()).length, 0, 'die Probe ändert nichts');
  await lies(erste);
  const vorher = await liste();
  assert.deepEqual(vorher.map((e) => [e.daten.funktion, e.gruppe]), [['Ärztin', 'Referenten'], ['Vortrag 1', 'Referenten'], ['Vortrag 2', 'Referenten']]);
  await api(`eintraege/${vorher[0]!.id}`, 'PUT', { daten: { ausrichtung: 'rechts' }, name: 'Eröffnung' });

  assert.deepEqual(await lies([zeile('Anna', 'Chefärztin'), zeile('Max', 'Vortrag 1'), zeile('Neu', '')]), { neu: 1, geaendert: 1, gleich: 1, fehlend: ['max #2'] });
  const nachher = await liste();
  assert.deepEqual(nachher.map((e) => e.id).slice(0, 3), vorher.map((e) => e.id));
  assert.deepEqual([nachher[0]!.daten.funktion, nachher[0]!.daten.ausrichtung, nachher[0]!.name], ['Chefärztin', 'rechts', 'Eröffnung'], 'eigene Änderungen an anderen Feldern bleiben');
  assert.match((await lies([{ schluessel: ' ', daten: {} }])).fehler, /Schlüssel/);
  assert.match((await lies([])).fehler, /keine Zeilen/);
  await leeren();
});

test('Standzeit: die Grafik geht von selbst aus', async () => {
  const kurz = await lege({ vorlage: 'bauchbinde', standzeit: 0.2 });
  await api(`eintraege/${kurz}/zeigen`);
  await api('sendung/zeigen', 'POST', { vorlage: 'spielstand' });
  assert.equal((await zustand()).ebenen.length, 2);
  await new Promise((ok) => setTimeout(ok, 450));
  assert.deepEqual((await zustand()).ebenen.map((e) => e.vorlage), ['spielstand']);
  await leeren();
});

test('Standzeit gilt nur für ihre eigene Einblendung', () => {
  let uhr = 0;
  const s = new Sendung(() => uhr);
  s.setzeProduktion('P');
  s.zeigen(2, 'v', {}, { eintrag: 'a', standzeit: 5 });
  uhr = 3000;
  s.zeigen(2, 'v', {}, { eintrag: 'a', standzeit: 5 });
  uhr = 6000;
  assert.equal(s.abgelaufeneAusblenden(), 8000, 'neu eingeblendet zählt von vorn');
  assert.equal(s.stand().ebenen.length, 1);
  uhr = 8000;
  assert.equal(s.abgelaufeneAusblenden(), null);
  assert.equal(s.stand().ebenen.length, 0);
});

test('falsche Eingaben geben verständliche Fehler', async () => {
  for (const [k, muster] of [
    [{ vorlage: 'gibtsnicht' }, /gibt es in dieser Produktion nicht/],
    [{}, /gibt es in dieser Produktion nicht/],
    [{ vorlage: 'bauchbinde', ebene: 99 }, /Ebene/],
    [{ vorlage: 'bauchbinde', standzeit: -1 }, /Standzeit/],
    [{ vorlage: 'bauchbinde', name: 5 }, /Name/],
    [{ vorlage: 'bauchbinde', nach: 'x' }, /gibt es nicht mehr/],
  ] as const) {
    const r = await api('eintraege', 'POST', k);
    assert.equal(r.status, 400, JSON.stringify(k));
    assert.match(r.daten.fehler, muster);
  }
  assert.equal((await api('eintraege/x/zeigen')).status, 400);
  assert.equal((await liste()).length, 0);
});

test('eine beschädigte ablauf.json wird gemeldet und nie überschrieben', async () => {
  await fs.writeFile(datei, '{ "format": 1, "eintraege": [ ');
  await api('sendung/neu-einlesen');
  assert.match((await zustand()).produktion!.ablaufFehler[0]!, /ablauf\.json ist kein gültiges JSON/);
  const r = await api('eintraege', 'POST', { vorlage: 'bauchbinde' });
  assert.equal(r.status, 400);
  assert.match(r.daten.fehler, /nicht überschrieben/);
  assert.equal(await fs.readFile(datei, 'utf8'), '{ "format": 1, "eintraege": [ ');
  await fs.rm(datei);
  await api('sendung/neu-einlesen');
  assert.deepEqual((await zustand()).produktion!.ablaufFehler, []);
});

test('Einträge mit fehlender Vorlage bleiben erhalten, lassen sich aber nicht zeigen', async () => {
  await fs.writeFile(datei, JSON.stringify({ format: 1, eintraege: [{ id: 'alt', vorlage: 'weg', daten: { x: 'bleibt' } }] }));
  await api('sendung/neu-einlesen');
  const r = await api('eintraege/alt/zeigen');
  assert.equal(r.status, 400);
  assert.match(r.daten.fehler, /"weg" gibt es in dieser Produktion nicht/);
  await api('eintraege/alt', 'PUT', { name: 'Umbenannt' });
  assert.deepEqual((await liste())[0]!.daten, { x: 'bleibt' });
  await leeren();
});

test('pruefeAblauf und sortiere: doppelte Kennungen, fremde Kennungen', () => {
  const { eintraege, fehler } = pruefeAblauf({ format: 1, eintraege: [{ id: 'a', vorlage: 'v' }, { id: 'a', vorlage: 'v' }, { id: 'b' }] });
  assert.equal(eintraege.length, 2);
  assert.notEqual(eintraege[0]!.id, eintraege[1]!.id);
  assert.equal(fehler.length, 1);
  const l = [{ id: 'a' }, { id: 'b' }, { id: 'c' }] as Eintrag[];
  assert.deepEqual(sortiere(l, ['c', 'x', 'a', 'c']).map((e) => e.id), ['c', 'a', 'b'], 'nichts geht verloren, nichts verdoppelt sich');
});

test('eine Taste gehört immer nur zu einer Grafik', async () => {
  await leeren();
  const tasten = async () => (await liste()).map((e) => e.taste);
  const a = await lege({ vorlage: 'bauchbinde', taste: 'q' });
  const b = await lege({ vorlage: 'spielstand' });
  assert.deepEqual(await tasten(), ['Q', '']);
  await api(`eintraege/${b}`, 'PUT', { taste: 'Q' });
  assert.deepEqual(await tasten(), ['', 'Q'], 'die zuletzt gewählte Grafik bekommt die Taste');
  await api(`eintraege/${b}/duplizieren`);
  assert.deepEqual(await tasten(), ['', 'Q', ''], 'die Kopie hat keine Taste');
  await api(`eintraege/${b}`, 'PUT', { taste: '' });
  assert.deepEqual(await tasten(), ['', '', '']);
  for (const taste of ['ä', 'F1', ' ', 5]) assert.equal((await api(`eintraege/${a}`, 'PUT', { taste })).status, 400, String(taste));

  const { eintraege, fehler } = pruefeAblauf({ format: 1, eintraege: [{ vorlage: 'x', taste: '1' }, { vorlage: 'x', taste: '1' }, { vorlage: 'x' }] });
  assert.deepEqual(eintraege.map((e) => e.taste), ['1', '', ''], 'doppelte Tasten in der Datei stören nicht');
  assert.deepEqual(fehler, []);
});
