import assert from 'node:assert/strict';
import { test } from 'node:test';
import { naechsteUhrzeit, normalisiereUhr, schalteUhr, stelleUhr } from '../../src/kern/uhr.ts';

const um = (h: number, m = 0, tag = 10) => new Date(2027, 5, tag, h, m).getTime();
const uhr = (w: unknown) => normalisiereUhr(w)!;

test('Uhrzeit: heute, morgen, oder gerade vorbei', () => {
  assert.equal(naechsteUhrzeit('09:00', um(8, 30)), um(9));
  assert.equal(naechsteUhrzeit('09:00', um(9, 5)), um(9), 'kurz nach Beginn ist sie vorbei, nicht erst morgen');
  assert.equal(naechsteUhrzeit('09:00', um(20)), um(9, 0, 11), 'am Vorabend ist der nächste Morgen gemeint');
  assert.equal(naechsteUhrzeit('23:58', um(0, 1)), um(23, 58, 9), 'kurz nach Mitternacht');
  assert.equal(naechsteUhrzeit('', um(8)), null);
});

test('Eingaben: Uhrzeit als Text, Dauer als Zahl, Unsinn abgelehnt', () => {
  assert.equal(uhr('9.05 Uhr').uhrzeit, '09:05');
  assert.deepEqual(uhr(900), { modus: 'dauer', uhrzeit: '', dauer: 900, ziel: null, rest: 900000 });
  assert.equal(uhr('').uhrzeit, '');
  for (const w of ['25:00', 'bald', -1, NaN, null, {}, { modus: 'dauer', dauer: 'x' }]) assert.equal(normalisiereUhr(w), null, JSON.stringify(w));
});

test('Dauer: starten, anhalten, weiter, verlängern, zurücksetzen', () => {
  let u = schalteUhr(uhr(600), { aktion: 'start' }, 1000);
  assert.equal(u.ziel, 601000);
  assert.deepEqual(schalteUhr(u, { aktion: 'start' }, 5000), u, 'zweimal Start startet nicht neu');
  u = schalteUhr(u, { aktion: 'anhalten' }, 101000);
  assert.deepEqual([u.ziel, u.rest], [null, 500000]);
  u = schalteUhr(u, { aktion: 'plus', sekunden: 60 }, 0);
  assert.equal(u.rest, 560000);
  u = schalteUhr(u, { aktion: 'start' }, 200000);
  assert.equal(u.ziel, 760000);
  assert.equal(schalteUhr(u, { aktion: 'plus', sekunden: -60 }, 200000).ziel, 700000);
  assert.equal(schalteUhr(u, { aktion: 'plus', sekunden: 60 }, 900000).ziel, 960000, 'nach dem Ablauf zählt die Verlängerung ab jetzt');
  u = schalteUhr(u, { aktion: 'zuruecksetzen' }, 0);
  assert.deepEqual([u.ziel, u.rest], [null, 600000]);
});

test('Uhrzeit verschieben, umstellen, und verständliche Fehler', () => {
  const u = stelleUhr(uhr('23:50'), um(20));
  const spaeter = schalteUhr(u, { aktion: 'plus', sekunden: 900 }, um(20));
  assert.equal(spaeter.uhrzeit, '00:05');
  assert.equal(spaeter.ziel, um(0, 5, 11));
  const dauer = schalteUhr(u, { aktion: 'setzen', dauer: 300 }, 0);
  assert.deepEqual([dauer.modus, dauer.dauer, dauer.uhrzeit], ['dauer', 300, '23:50']);
  assert.equal(schalteUhr(u, { aktion: 'setzen', dauer: 600, starten: true }, 5000).ziel, 605000, 'ab jetzt 10 Minuten');
  assert.throws(() => schalteUhr(u, { aktion: 'start' }, 0), /läuft von selbst/);
  assert.throws(() => schalteUhr(u, { aktion: 'setzen', uhrzeit: 'x' }, 0), /wie 09:30/);
  assert.throws(() => schalteUhr(u, { aktion: 'setzen' }, 0), /entweder/);
  assert.throws(() => schalteUhr(uhr(0), { aktion: 'start' }, 0), /Dauer einstellen/);
  assert.throws(() => schalteUhr(u, { aktion: 'x' }, 0), /"aktion"/);
});
