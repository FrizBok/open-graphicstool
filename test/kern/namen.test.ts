import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dateiName, gueltigeKennung, ordnerName } from '../../src/kern/namen.ts';

test('ordnerName macht aus Anzeigenamen gültige Ordnernamen', () => {
  assert.equal(ordnerName('Medizintagung März 2027'), 'Medizintagung-Maerz-2027');
  assert.equal(ordnerName('  Größe / Test: *?  '), 'Groesse-Test');
  assert.equal(ordnerName('Café Crème'), 'Cafe-Creme');
  assert.equal(ordnerName('E-Sport_Finale'), 'E-Sport_Finale');
  assert.equal(ordnerName('###'), 'Produktion');
  assert.equal(ordnerName('CON'), 'Produktion-CON');
  assert.ok(ordnerName('x'.repeat(200)).length <= 60);
});

test('dateiName behält Umlaute und Leerzeichen', () => {
  assert.equal(dateiName('Müller & Söhne 100%'), 'Müller & Söhne 100%');
  assert.equal(dateiName(' ../a/b: c?. '), '-a-b- c-');
  assert.equal(dateiName('...'), 'Video');
  assert.equal(dateiName('aux'), 'Video-aux');
});

test('gueltigeKennung lehnt gefährliche Namen ab', () => {
  for (const ok of ['Beispiel', 'bauchbinde-2', 'Mehr Wörter']) assert.ok(gueltigeKennung(ok), ok);
  for (const schlecht of ['', '..', '.versteckt', 'a/b', 'a\\b', 'c:', 'nul', 'NUL', 'a\u0000', 42, null, undefined]) {
    assert.equal(gueltigeKennung(schlecht), false, String(schlecht));
  }
});
