import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Eintrag } from '../../src/kern/typen.ts';
import { kehreUm, Verlauf, type NeuerSchritt } from '../../src/kern/verlauf.ts';

const e = (id: string, daten: Eintrag['daten'] = {}, rest: Partial<Eintrag> = {}): Eintrag => ({ id, vorlage: 'v', name: '', gruppe: '', ebene: null, standzeit: null, imAblauf: true, taste: '', herkunft: null, daten, ...rest });
const ids = (l: { id: string }[]) => l.map((x) => x.id).join('');

test('Rückgängig nimmt nur die eigene Änderung zurück, nicht die der anderen', () => {
  const alt = [e('a', { name: 'Alt', tore: 0 }), e('b')];
  const neu = [e('a', { name: 'Neu', tore: 0 }), e('b')];
  // Inzwischen ist ein Tor gefallen, und jemand hat eine Grafik angelegt.
  const jetzt = [e('a', { name: 'Neu', tore: 1 }), e('b'), e('c')];
  assert.deepEqual(kehreUm(jetzt, alt, neu), [e('a', { name: 'Alt', tore: 1 }), e('b'), e('c')]);
  // Hat ein anderer denselben Text schon wieder geändert, bleibt seiner stehen.
  assert.equal(kehreUm([e('a', { name: 'Vom anderen', tore: 0 })], alt, neu)[0]!.daten.name, 'Vom anderen');
});

test('Rückgängig holt Gelöschtes an seine Stelle zurück und nimmt Angelegtes wieder weg', () => {
  const alt = [e('a'), e('b'), e('c')];
  assert.equal(ids(kehreUm([e('a'), e('c')], alt, [e('a'), e('c')])), 'abc');
  assert.equal(ids(kehreUm([e('b'), e('c')], alt, [e('b'), e('c')])), 'abc');
  assert.equal(ids(kehreUm([e('a'), e('c'), e('x')], alt, [e('a'), e('c')])), 'abcx');
  assert.equal(ids(kehreUm([e('a'), e('n'), e('x')], [e('a')], [e('a'), e('n')])), 'ax');
});

test('Rückgängig stellt die alte Reihenfolge her, neue Grafiken behalten ihren Platz', () => {
  assert.equal(ids(kehreUm([e('c'), e('a'), e('b'), e('x')], [e('a'), e('b'), e('c')], [e('c'), e('a'), e('b')])), 'abcx');
});

test('Verlauf: jeder Bedienplatz für sich, schnelles Tippen ist ein Schritt, Wiederholen geht bis zur nächsten Änderung', () => {
  const v = new Verlauf(() => {});
  const L = (name: string) => [e('a', { name })];
  const [l0, l1, l2, l3] = [L('0'), L('1'), L('2'), L('3')];
  const s = (alt: Eintrag[], neu: Eintrag[], zeit: number, platz = 'p1'): NeuerSchritt => ({ platz, produktion: 'P', text: 'Text', schluessel: 'a/name', zeit, art: 'eintraege', alt, neu });
  v.merke(s(l0, l1, 0));
  v.merke(s(l1, l2, 1000));
  v.merke(s(l2, l3, 20_000));
  assert.deepEqual(v.stand('p2', 'P'), { zurueck: null, vor: null });
  assert.deepEqual(v.stand('p1', 'andere'), { zurueck: null, vor: null });
  const eins = v.letzter('p1', 'P', 'zurueck')!;
  assert.equal(eins.art === 'eintraege' && eins.alt, l2);
  v.verschiebe(eins);
  const zwei = v.letzter('p1', 'P', 'zurueck')!;
  assert.equal(zwei.art === 'eintraege' && zwei.alt, l0, 'die ersten beiden Eingaben sind zusammengefasst');
  v.verschiebe(zwei);
  assert.deepEqual(v.stand('p1', 'P'), { zurueck: null, vor: 'Text' });
  assert.equal(v.letzter('p1', 'P', 'vor'), zwei);
  v.merke(s(l0, l3, 40_000));
  assert.deepEqual(v.stand('p1', 'P'), { zurueck: 'Text', vor: null });
  // Wer im Feld selbst alles zurücknimmt, hat nichts mehr rückgängig zu machen.
  v.merke(s(l3, L('0'), 90_000));
  assert.deepEqual(v.stand('p1', 'P'), { zurueck: null, vor: null });
});

test('Verlauf: Was herausfällt, räumt seine aufgehobenen Dateien weg', () => {
  const weg: string[] = [];
  const v = new Verlauf((ablage) => weg.push(ablage));
  for (let i = 0; i < 60; i++) v.merke({ platz: 'p1', produktion: 'P', text: 'x', schluessel: '', zeit: i, art: 'vorlagen', ablage: `ablage-${i}`, ids: ['v'] });
  assert.equal(weg.length, 10);
  assert.equal(weg[0], 'ablage-0');
  const letzter = v.letzter('p1', 'P', 'zurueck')!;
  v.verschiebe(letzter);
  v.merke({ platz: 'p1', produktion: 'P', text: 'y', schluessel: '', zeit: 99, art: 'eintraege', alt: [], neu: [e('a')] });
  assert.equal(weg.at(-1), 'ablage-59');
});
