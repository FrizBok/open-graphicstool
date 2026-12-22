import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Bildpuffer, entmultipliziere } from '../../src/main/bildpuffer.ts';

const bild = (...bgra: number[]) => new Uint8Array(bgra);

test('Farben werden aus der Deckkraft herausgerechnet', () => {
  const roh = bild(0, 0, 128, 128, 10, 20, 30, 255, 0, 0, 0, 0, 1, 0, 1, 1, 50, 25, 0, 100);
  const ziel = new Uint8Array(roh.length);
  entmultipliziere(roh, ziel);
  assert.deepEqual([...ziel], [0, 0, 255, 128, 10, 20, 30, 255, 0, 0, 0, 0, 255, 0, 255, 1, 128, 64, 0, 100]);
});

test('jedes Bild kommt einmal dran, danach bleibt das letzte stehen', () => {
  const p = new Bildpuffer(1, 1);
  const farbe = () => p.naechstes().daten[0];
  assert.equal(farbe(), 0, 'am Anfang durchsichtig');
  p.nimm(1, 1, bild(1, 0, 0, 255));
  p.nimm(1, 1, bild(1, 0, 0, 255));
  p.nimm(1, 1, bild(2, 0, 0, 255));
  assert.deepEqual([farbe(), farbe(), farbe()], [1, 2, 2], 'das doppelte zählt nicht');
  for (const f of [3, 4, 5]) p.nimm(1, 1, bild(f, 0, 0, 255));
  assert.deepEqual([farbe(), farbe(), farbe()], [4, 5, 5], 'zu viele: das älteste fällt weg');
});

test('das vorige Bild bleibt unverändert, solange NDI es noch liest', () => {
  const p = new Bildpuffer(1, 1);
  let vorher = p.naechstes();
  for (let f = 1; f < 60; f++) {
    p.nimm(1, 1, bild(f, 0, 0, 255));
    if (f % 3 === 0) p.nimm(1, 1, bild(f + 100, 0, 0, 255));
    const alt = vorher.daten[0];
    const jetzt = p.naechstes();
    p.nimm(1, 1, bild(f + 200 - (f % 2), 1, 0, 255));
    assert.equal(vorher.daten[0], alt);
    assert.notEqual(jetzt.daten, vorher.daten);
    vorher = jetzt;
  }
});

test('für SDI: Farben bleiben verrechnet, größerer Vorrat für Halbbilder', () => {
  const p = new Bildpuffer(1, 1, { vorrat: 4, verrechnet: true });
  for (const f of [1, 2, 3, 4, 5]) p.nimm(1, 1, bild(0, 0, f, 128));
  assert.deepEqual([1, 2, 3, 4, 5].map(() => p.naechstes().daten[2]), [2, 3, 4, 5, 5]);
  assert.deepEqual([...p.naechstes().daten], [0, 0, 5, 128]);
});

test('falsche Größen werden nie weitergegeben, neue Auflösungen schon', () => {
  const p = new Bildpuffer(1, 1);
  p.nimm(2, 1, bild(1, 1, 1, 255));
  assert.deepEqual([p.naechstes().breite, p.naechstes().daten.length], [1, 4]);
  p.nimm(2, 1, bild(7, 0, 0, 255, 8, 0, 0, 255));
  const b = p.naechstes();
  assert.deepEqual([b.breite, b.hoehe, b.daten.length, b.daten[4]], [2, 1, 8, 8]);
  p.leere();
  assert.deepEqual([...p.naechstes().daten], [0, 0, 0, 0, 0, 0, 0, 0]);
  p.nimm(2, 1, bild(7, 0, 0, 255, 8, 0, 0, 255));
  assert.equal(p.naechstes().daten[0], 7, 'nach dem Leeren kommt auch dasselbe Bild wieder an');
});

test('misst, wie lange Bilder warten, stehende Bilder zählen nicht', () => {
  const p = new Bildpuffer(1, 1, { wartezeit: 20 });
  assert.equal(p.wartezeit, 20);
  for (let f = 0; f < 500; f++) {
    p.nimm(1, 1, bild(f % 256, 0, 0, 255), 1000 + f * 20);
    p.naechstes(1000 + f * 20 + 35);
    p.naechstes(1000 + f * 20 + 900);
  }
  assert.ok(Math.abs(p.wartezeit - 35) < 0.1, `${p.wartezeit} ms`);
});
