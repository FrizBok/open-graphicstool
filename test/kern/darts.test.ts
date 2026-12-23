import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalisiereDarts, schalteDarts } from '../../src/kern/darts.ts';
import type { Dartswert } from '../../src/kern/typen.ts';

const neu = (mehr: Partial<Dartswert> = {}): Dartswert => ({ ...normalisiereDarts(501)!, ...mehr });
const tu = (w: Dartswert, ...befehle: Record<string, unknown>[]) => befehle.reduce<Dartswert>((x, b) => schalteDarts(x, b), w);
const wurf = (punkte: number) => ({ aktion: 'wurf', punkte });
const reste = (w: Dartswert) => w.spieler.map((s) => s.rest);

test('Geworfene Punkte gehen vom Rest ab, danach ist der andere dran', () => {
  const w = tu(neu(), wurf(180), wurf(60), wurf(140));
  assert.deepEqual(reste(w), [181, 441]);
  assert.equal(w.dran, 1);
  assert.equal(w.letzter, 140);
});

test('Überworfen: Der Rest bleibt, der andere ist dran. Rest 1 geht wegen Double Out nicht', () => {
  for (const punkte of [41, 39]) {
    const w = tu(neu({ spieler: [{ rest: 40, legs: 0, saetze: 0 }, { rest: 100, legs: 0, saetze: 0 }] }), wurf(punkte));
    assert.deepEqual(reste(w), [40, 100]);
    assert.equal(w.dran, 1);
  }
});

test('Auf genau 0 ist das Leg gewonnen: beide wieder auf 501, der andere fängt an. Genug Legs sind ein Satz', () => {
  let w = tu(neu({ legsProSatz: 2, spieler: [{ rest: 40, legs: 0, saetze: 0 }, { rest: 100, legs: 1, saetze: 0 }] }), wurf(40));
  assert.deepEqual(w.spieler, [{ rest: 501, legs: 1, saetze: 0 }, { rest: 501, legs: 1, saetze: 0 }]);
  assert.equal(w.dran, 1);
  w = tu({ ...w, dran: 0, spieler: [{ rest: 32, legs: 1, saetze: 0 }, { rest: 9, legs: 1, saetze: 0 }] }, wurf(32));
  assert.deepEqual(w.spieler.map((s) => [s.legs, s.saetze]), [[0, 1], [0, 0]]);
});

test('Ohne Sätze zählen die Legs einfach weiter', () => {
  const w = tu(neu({ legsProSatz: 0, spieler: [{ rest: 2, legs: 4, saetze: 0 }, { rest: 9, legs: 1, saetze: 0 }] }), wurf(2));
  assert.deepEqual(w.spieler[0], { rest: 501, legs: 5, saetze: 0 });
});

test('Falsch eingetippt: letzte Aufnahmen zurücknehmen, auch über ein gewonnenes Leg hinweg', () => {
  const start = neu({ spieler: [{ rest: 40, legs: 0, saetze: 0 }, { rest: 100, legs: 0, saetze: 0 }] });
  const w = tu(start, wurf(40), wurf(26), { aktion: 'zurueck' }, { aktion: 'zurueck' });
  assert.deepEqual([w.spieler, w.dran, w.anwurf], [start.spieler, start.dran, start.anwurf]);
  assert.throws(() => tu(w, { aktion: 'zurueck' }), /nichts/);
});

test('Unmögliche Punkte werden abgelehnt', () => {
  for (const p of [181, -1, 179, 163, 2.5, 'x']) assert.throws(() => tu(neu(), { aktion: 'wurf', punkte: p }), /Punkte|Aufnahme/, String(p));
});

test('301 einstellen stellt nur um, solange im Leg noch nicht geworfen ist', () => {
  assert.deepEqual(reste(tu(neu(), { aktion: 'regeln', punkte: 301, legsProSatz: 3 })), [301, 301]);
  assert.deepEqual(reste(tu(neu(), wurf(60), { aktion: 'regeln', punkte: 301 })), [441, 501]);
  assert.deepEqual(reste(tu(neu(), wurf(60), { aktion: 'zuruecksetzen' })), [501, 501]);
});

test('Gespeicherter Stand kommt unverändert zurück, Unsinn nicht', () => {
  const w = tu(neu(), wurf(60), wurf(45));
  assert.deepEqual(normalisiereDarts(JSON.parse(JSON.stringify(w))), w);
  assert.equal(normalisiereDarts('501'), null);
  assert.equal(normalisiereDarts({ punkte: 501 }), null);
});
