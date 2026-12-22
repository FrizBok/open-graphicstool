import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bereinigeDaten, beispielDaten, leseJson, normalisiereWert, pruefeDateiinhalt, pruefeVorlage } from '../../src/kern/vorlage.ts';
import type { Feld } from '../../src/kern/typen.ts';

const gut = {
  format: 1,
  name: 'Bauchbinde',
  ebene: 2,
  aufloesung: { breite: 1920, hoehe: 1080 },
  felder: [
    { id: 'name', typ: 'text', label: 'Name', beispiel: 'Anna' },
    { id: 'punkte', typ: 'zahl', label: 'Punkte', min: 0, beispiel: 3 },
    { id: 'seite', typ: 'auswahl', optionen: ['links', { wert: 'rechts', label: 'Rechts' }] },
    { id: 'farbe', typ: 'farbe', beispiel: '#ABC' },
  ],
};

test('eine gültige Vorlage wird mit Standardwerten übernommen', () => {
  const e = pruefeVorlage(gut);
  assert.deepEqual(e.fehler, []);
  assert.deepEqual(e.warnungen, []);
  assert.ok(e.vorlage);
  assert.equal(e.vorlage.ebene, 2);
  assert.equal(e.vorlage.anpassbar, false);
  assert.equal(e.vorlage.ausblendDauer, 800);
  assert.equal(e.vorlage.beschreibung, '');
  assert.deepEqual(e.vorlage.felder[2]?.optionen, [{ wert: 'links', label: 'links' }, { wert: 'rechts', label: 'Rechts' }]);
  assert.equal(e.vorlage.felder[2]?.label, 'seite', 'ohne label gilt die id');
  assert.deepEqual(beispielDaten(e.vorlage), { name: 'Anna', punkte: 3, seite: 'links', farbe: '#aabbcc' });
});

test('fehlende Angaben werden als Warnung gemeldet, nicht als Fehler', () => {
  const e = pruefeVorlage({ name: 'Nur Name' });
  assert.deepEqual(e.fehler, []);
  assert.equal(e.warnungen.length, 4);
  assert.deepEqual(e.vorlage?.aufloesung, { breite: 1920, hoehe: 1080 });
  assert.equal(e.vorlage?.ebene, 1);
});

test('Fehler machen die Vorlage unbenutzbar und sind verständlich', () => {
  const faelle: [unknown, RegExp][] = [
    [[], /JSON-Objekt/],
    [{ ...gut, name: '' }, /"name" fehlt/],
    [{ ...gut, format: 2 }, /nur "format": 1/],
    [{ ...gut, ebene: 0 }, /"ebene" muss/],
    [{ ...gut, ebene: 2.5 }, /"ebene" muss/],
    [{ ...gut, aufloesung: { breite: 10, hoehe: 1080 } }, /breite muss eine ganze Zahl/],
    [{ ...gut, aufloesung: '1920x1080' }, /muss ein Objekt/],
    [{ ...gut, anpassbar: 'ja' }, /"anpassbar" muss true oder false/],
    [{ ...gut, ausblendDauer: -1 }, /"ausblendDauer"/],
    [{ ...gut, felder: {} }, /"felder" muss eine Liste/],
    [{ ...gut, felder: [{ typ: 'text' }] }, /"id" fehlt/],
    [{ ...gut, felder: [{ id: 'größe', typ: 'text' }] }, /"id" fehlt oder ist ungültig/],
    [{ ...gut, felder: [{ id: 'a', typ: 'text' }, { id: 'a', typ: 'text' }] }, /mehrfach/],
    [{ ...gut, felder: [{ id: 'a', typ: 'video' }] }, /"typ" muss einer dieser Werte/],
    [{ ...gut, felder: [{ id: 'a', typ: 'auswahl' }] }, /braucht "optionen"/],
    [{ ...gut, felder: [{ id: 'a', typ: 'auswahl', optionen: ['x', 'x'] }] }, /kommt mehrfach vor/],
    [{ ...gut, felder: [{ id: 'a', typ: 'zahl', min: 5, max: 1 }] }, /"min" ist größer/],
    [{ ...gut, felder: [{ id: 'a', typ: 'zahl', schritt: 0 }] }, /"schritt" muss größer/],
  ];
  for (const [roh, muster] of faelle) {
    const e = pruefeVorlage(roh);
    assert.equal(e.vorlage, null, JSON.stringify(roh));
    assert.ok(e.fehler.some((f) => muster.test(f)), `${JSON.stringify(roh)} → ${e.fehler.join(' | ')}`);
  }
});

test('ein unpassender Beispielwert ist nur eine Warnung', () => {
  const e = pruefeVorlage({ ...gut, felder: [{ id: 'n', typ: 'zahl', beispiel: 'viele' }] });
  assert.ok(e.vorlage);
  assert.equal(e.vorlage.felder[0]?.beispiel, 0);
  assert.ok(e.warnungen.some((w) => /"beispiel" passt nicht/.test(w)));
});

test('Schnellknöpfe an Zahlenfeldern werden übernommen, unvollständige ergeben eine Warnung', () => {
  const zahl = (extra: object) => pruefeVorlage({ format: 1, name: 'X', ebene: 1, aufloesung: { breite: 1920, hoehe: 1080 }, felder: [{ id: 'aktiv', typ: 'zahl', label: 'Punkt', ...extra }] });
  const { vorlage, warnungen } = zahl({ knoepfe: { minus: 'Voriger', plus: 'Nächster' }, wenn: { feld: 'markierung', wert: 'hand' } });
  assert.deepEqual([vorlage!.felder[0]!.knoepfe, vorlage!.felder[0]!.wenn, warnungen], [{ minus: 'Voriger', plus: 'Nächster' }, { feld: 'markierung', wert: 'hand' }, []]);
  const falsch = zahl({ knoepfe: { plus: 'Nur einer' }, wenn: 'immer' });
  assert.equal(falsch.vorlage!.felder[0]!.knoepfe, undefined);
  assert.equal(falsch.warnungen.length, 2);
});

test('leseJson nennt Zeile und Spalte', () => {
  const r = leseJson('{\n  "name": "x",\n  "ebene": 2,\n}', 'vorlage.json');
  assert.equal(r.wert, null);
  assert.match(r.fehler ?? '', /vorlage\.json ist kein gültiges JSON \(Zeile 4, Spalte 1\)/);
  assert.deepEqual(leseJson('\uFEFF{"a":1}', 'x.json').wert, { a: 1 }, 'BOM von Windows-Editoren stört nicht');
});

test('Werte werden in die Form des Felds gebracht', () => {
  const zahl: Feld = { id: 'z', typ: 'zahl', label: 'z', gruppe: '', beispiel: 0 };
  assert.equal(normalisiereWert(zahl, '3,5'), 3.5);
  assert.equal(normalisiereWert(zahl, ''), null);
  assert.equal(normalisiereWert(zahl, 'abc'), null);
  const text: Feld = { id: 't', typ: 'text', label: 't', gruppe: '', beispiel: '' };
  assert.equal(normalisiereWert(text, 'a\nb'), 'a b', 'einzeiliger Text bleibt einzeilig');
  assert.equal(normalisiereWert(text, 12), '12');
  assert.equal(normalisiereWert({ ...text, typ: 'mehrzeilig' }, 'a\nb'), 'a\nb');
  const farbe: Feld = { id: 'f', typ: 'farbe', label: 'f', gruppe: '', beispiel: '' };
  assert.equal(normalisiereWert(farbe, '#FFF'), '#ffffff');
  assert.equal(normalisiereWert(farbe, 'red'), null);
});

test('bereinigeDaten verwirft Unbekanntes und füllt Fehlendes mit Standardwerten', () => {
  const v = pruefeVorlage(gut).vorlage!;
  assert.deepEqual(bereinigeDaten(v, { name: 'Bob', punkte: '7', seite: 'mitte', extra: '<script>' }), { name: 'Bob', punkte: 7, seite: 'links', farbe: '#aabbcc' });
  assert.deepEqual(bereinigeDaten(v, null), { name: '', punkte: 3, seite: 'links', farbe: '#aabbcc' }, 'Texte leer, sonst Standardwerte der Vorlage');
});

test('Vorlagendateien werden auf Internet-Adressen und CSS translate geprüft', () => {
  const html = `<link href="https://fonts.googleapis.com/css2?family=Inter" rel="stylesheet">
<script src="//cdn.example.com/gsap.js"></script><img src="logo.png"><a href="https://example.com">Link</a>
<style>.a{ translate: 10px 0; } .b { transform: translate(10px); }</style>`;
  const w = pruefeDateiinhalt('index.html', html);
  assert.equal(w.filter((x) => /aus dem Internet/.test(x)).length, 3);
  assert.ok(w.some((x) => /"translate:"/.test(x)));
  assert.deepEqual(pruefeDateiinhalt('stil.css', '.a { transform: translate(1px) scale(2); background: url(bild.png) }'), []);
  assert.deepEqual(pruefeDateiinhalt('stil.css', '/* scale: klappt auf, kein color-mix() */ .a { opacity: 1 }'), [], 'Kommentare lösen nichts aus');
  assert.equal(pruefeDateiinhalt('stil.css', '@import "https://x.de/a.css"; .a{scale:2}').length, 2);
  assert.equal(pruefeDateiinhalt('app.js', 'fetch("https://api.example.com/x")').length, 1);
  assert.deepEqual(pruefeDateiinhalt('index.html', '<p>Wir skalieren mit scale: 2 im Text.</p>'), [], 'Fließtext außerhalb von CSS löst nichts aus');
});
