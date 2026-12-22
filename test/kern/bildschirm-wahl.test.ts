import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leseWuensche, ordneZu } from '../../src/main/bildschirm-wahl.ts';
import type { BildschirmWunsch } from '../../src/kern/typen.ts';

const w = (id: string, name: string): BildschirmWunsch => ({ id, name, art: 'schwarz' });
const ziele = (wuensche: BildschirmWunsch[], da: { id: string; name: string }[]) => {
  const m = ordneZu(wuensche, da);
  return wuensche.map((x) => m.get(x)?.id ?? null);
};

test('ein gemerkter Bildschirm wird an Kennung und Name wiedererkannt', () => {
  const da = [{ id: '1', name: 'Laptop' }, { id: '2', name: 'ATEM Mini' }];
  assert.deepEqual(ziele([w('2', 'ATEM Mini')], da), ['2']);
  assert.deepEqual(ziele([w('7', 'ATEM Mini')], da), ['2'], 'andere Buchse, derselbe Name');
  assert.deepEqual(ziele([w('2', 'Beamer')], da), [null], 'anderes Gerät an derselben Buchse bekommt kein Bild');
  assert.deepEqual(ziele([w('2', '')], da), [null]);
  assert.deepEqual(ziele([w('3', '')], [{ id: '3', name: '' }]), ['3'], 'ohne Namen zählt die Kennung');
  assert.deepEqual(ziele([w('4', '')], [{ id: '3', name: '' }]), [null]);
});

test('bei gleichen Namen entscheidet nur die Kennung, damit Bild und Maske nie vertauscht sind', () => {
  const da = [{ id: '2', name: 'ATEM' }, { id: '3', name: 'ATEM' }];
  assert.deepEqual(ziele([w('3', 'ATEM'), w('2', 'ATEM')], da), ['3', '2']);
  assert.deepEqual(ziele([w('8', 'ATEM'), w('9', 'ATEM')], da), [null, null]);
  assert.deepEqual(ziele([w('8', 'ATEM')], da), [null], 'zwei passen, also keiner');
  assert.deepEqual(ziele([w('2', 'ATEM'), w('9', 'ATEM')], da), ['2', '3'], 'nur noch einer übrig');
});

test('unlesbare Einstellungen fallen weg', () => {
  assert.deepEqual(leseWuensche(undefined), []);
  assert.deepEqual(leseWuensche([null, 5, { id: '1' }, { id: '1', name: 'A', art: 'bunt' }, { id: '2', name: 'B', art: 'maske', mehr: 1 }, { id: '2', name: 'C', art: 'blau' }]), [{ id: '2', name: 'B', art: 'maske' }]);
});
