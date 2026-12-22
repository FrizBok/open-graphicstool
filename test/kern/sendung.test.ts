import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Sendung } from '../../src/kern/sendung.ts';

test('Ebenen: zeigen, ersetzen, aktualisieren, weiter, ausblenden', () => {
  let uhr = 1000;
  const s = new Sendung(() => uhr);
  const meldungen: number[] = [];
  s.beobachten((st) => meldungen.push(st.version));

  assert.throws(() => s.zeigen(1, 'a', {}), /keine Produktion/);
  s.setzeProduktion('P');
  const a = s.zeigen(2, 'bauchbinde', { name: 'A' });
  uhr = 2000;
  s.zeigen(1, 'spielstand', { heim: 'X' });
  assert.deepEqual(s.stand().ebenen.map((e) => e.ebene), [1, 2], 'sortiert nach Ebene');

  const b = s.zeigen(2, 'bauchbinde', { name: 'B' });
  assert.notEqual(a.instanz, b.instanz, 'erneutes Zeigen ist eine neue Einblendung');
  assert.equal(s.stand().ebenen.length, 2, 'eine Ebene zeigt höchstens eine Grafik');

  s.aktualisieren(2, { name: 'C' });
  assert.equal(s.ebene(2)?.instanz, b.instanz, 'Aktualisieren behält die Einblendung');
  assert.equal(s.ebene(2)?.daten.name, 'C');
  const v = s.stand().version;
  s.aktualisieren(2, { name: 'C' });
  assert.equal(s.stand().version, v, 'gleiche Daten lösen keine Meldung aus');

  s.weiter(2);
  s.weiter(2);
  assert.equal(s.ebene(2)?.schritt, 2);

  assert.throws(() => s.aktualisieren(5, {}), /keine Grafik/);
  assert.throws(() => s.zeigen(0, 'x', {}), /Ebene muss/);
  assert.throws(() => s.zeigen(21, 'x', {}), /Ebene muss/);

  s.ausblenden(1);
  s.ausblenden(1);
  assert.deepEqual(s.stand().ebenen.map((e) => e.ebene), [2]);
  s.allesAus();
  assert.deepEqual(s.stand().ebenen, []);
  const vorher = meldungen.length;
  s.allesAus();
  assert.equal(meldungen.length, vorher, 'leeres Ausblenden meldet nichts');
});

test('Produktionswechsel leert die Sendung', () => {
  const s = new Sendung();
  s.setzeProduktion('A');
  s.zeigen(1, 'x', {});
  s.setzeProduktion('A');
  assert.equal(s.stand().ebenen.length, 1, 'gleiche Produktion ändert nichts');
  s.setzeProduktion('B');
  assert.equal(s.stand().ebenen.length, 0);
  assert.equal(s.aktiveProduktion(), 'B');
});

test('stand() gibt Kopien heraus', () => {
  const s = new Sendung();
  s.setzeProduktion('A');
  s.zeigen(1, 'x', { t: 'a' });
  const st = s.stand();
  st.ebenen[0]!.daten.t = 'verändert';
  assert.equal(s.ebene(1)?.daten.t, 'a');
});
