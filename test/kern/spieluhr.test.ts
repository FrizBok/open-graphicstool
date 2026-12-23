import assert from 'node:assert/strict';
import { test } from 'node:test';
import { datenFuerVorlage } from '../../src/ausgabe/daten.ts';
import { anzeige, normalisiereSpieluhr, schalteSpieluhr, spieluhrLaeuft, strafRest } from '../../src/kern/spieluhr.ts';
import { pruefeAblauf } from '../../src/kern/ablauf.ts';
import type { Produktion, Spieluhr, Spielwert } from '../../src/kern/typen.ts';
import { berechneWerte, fuehreAus, tickt, type SteuerDienste, type SteuerQuelle } from '../../src/kern/steuerung.ts';
import { verschiebeUhren } from '../../src/kern/zeitversatz.ts';
import { bereinigeDaten, pruefeVorlage } from '../../src/kern/vorlage.ts';

const MIN = 60_000;
const T = 1_800_000_000_000;
const def = (mehr: Partial<Spieluhr> = {}): Spieluhr => ({ richtung: 'auf', abschnitte: [{ name: '1. HZ' }, { name: '2. HZ' }], nachspielzeit: false, strafen: [], auszeit: 0, teams: ['', ''], dabeiNull: [], ...mehr });
const neu = (d: Spieluhr, sekunden: number) => normalisiereSpieluhr(d, sekunden)!;
const tu = (d: Spieluhr, w: Spielwert, jetzt: number, ...befehle: Record<string, unknown>[]) => befehle.reduce<Spielwert>((x, b) => schalteSpieluhr(d, x, b, jetzt), w);

test('Fußball: zählt hoch, bleibt bei 45:00 stehen und zeigt die Nachspielzeit daneben, die zweite Halbzeit beginnt bei 45:00', () => {
  const d = def({ nachspielzeit: true });
  let w = tu(d, neu(d, 45 * 60), T, { aktion: 'start' });
  assert.deepEqual(anzeige(d, w, T + 61_500), { text: '1:01', ueber: '' });
  assert.deepEqual(anzeige(d, w, T + 47 * MIN + 13_000), { text: '45:00', ueber: '2:13' });
  assert.equal(spieluhrLaeuft(d, w, T + 47 * MIN), true);
  w = tu(d, w, T + 48 * MIN, { aktion: 'nachspiel', minuten: 3 }, { aktion: 'abschnitt', plus: 1 });
  assert.equal(w.nachspiel, 0);
  assert.deepEqual(anzeige(d, w, T + 60 * MIN), { text: '45:00', ueber: '' }, 'in der Pause steht die Uhr');
  w = tu(d, w, T + 63 * MIN, { aktion: 'start' });
  assert.equal(anzeige(d, w, T + 73 * MIN).text, '55:00');
});

test('Basketball: zählt rückwärts, hält bei 0:00 von selbst und geht nur mit dem nächsten Viertel weiter', () => {
  const d = def({ richtung: 'ab' });
  const w = tu(d, neu(d, 600), T, { aktion: 'start' });
  assert.equal(anzeige(d, w, T).text, '10:00');
  assert.equal(anzeige(d, w, T + 500).text, '10:00');
  assert.equal(anzeige(d, w, T + 11 * MIN).text, '0:00');
  assert.equal(spieluhrLaeuft(d, w, T + 11 * MIN), false);
  assert.throws(() => tu(d, w, T + 11 * MIN, { aktion: 'start' }), /zu Ende/);
  assert.equal(anzeige(d, tu(d, w, T + 11 * MIN, { aktion: 'abschnitt', plus: 1 }), T + 12 * MIN).text, '10:00');
});

test('Anhalten, weiterlaufen, um Sekunden verschieben und auf eine Zeit stellen', () => {
  for (const richtung of ['auf', 'ab'] as const) {
    const d = def({ richtung });
    let w = tu(d, neu(d, 600), T, { aktion: 'umschalten' });
    w = tu(d, w, T + 2 * MIN, { aktion: 'umschalten' });
    const soll = richtung === 'auf' ? '2:00' : '8:00';
    assert.equal(anzeige(d, w, T + 9 * MIN).text, soll);
    assert.equal(anzeige(d, tu(d, w, T, { aktion: 'plus', sekunden: 5 }), T).text, richtung === 'auf' ? '2:05' : '8:05');
    w = tu(d, w, T + 9 * MIN, { aktion: 'stellen', sekunden: 252 });
    assert.equal(anzeige(d, w, T).text, '4:12');
    w = tu(d, w, T, { aktion: 'abschnitt', plus: 1 }, { aktion: 'stellen', sekunden: richtung === 'auf' ? 725 : 125 });
    assert.equal(anzeige(d, w, T).text, richtung === 'auf' ? '12:05' : '2:05');
  }
});

test('Zeitstrafen laufen mit der Spieluhr, stehen mit ihr und gehen über die Halbzeit', () => {
  const d = def({ strafen: [120] });
  let w = tu(d, neu(d, 30 * 60), T, { aktion: 'stellen', sekunden: 29 * 60 }, { aktion: 'strafe', team: 1, sekunden: 120 }, { aktion: 'start' });
  assert.equal(strafRest(d, w, w.strafen[0]!, T + 30_000), 90);
  w = tu(d, w, T + 5 * MIN, { aktion: 'abschnitt', plus: 1 });
  assert.equal(strafRest(d, w, w.strafen[0]!, T + 20 * MIN), 60);
  w = tu(d, w, T + 20 * MIN, { aktion: 'start' });
  assert.equal(strafRest(d, w, w.strafen[0]!, T + 21 * MIN), 0);
  assert.equal(tu(d, w, T + 22 * MIN, { aktion: 'anhalten' }).strafen.length, 0, 'abgelaufene fallen beim nächsten Knopfdruck weg');
});

test('Auszeit hält die Uhr an und endet mit dem Weiterspielen', () => {
  const d = def({ auszeit: 60 });
  const w = tu(d, tu(d, neu(d, 1800), T, { aktion: 'start' }), T + 1 * MIN, { aktion: 'auszeit', team: 0 });
  assert.equal(w.start, null);
  assert.deepEqual(w.auszeit, { team: 0, ende: T + 2 * MIN });
  assert.equal(tu(d, w, T + 2 * MIN, { aktion: 'start' }).auszeit, null);
  assert.throws(() => tu(def(), neu(def(), 60), T, { aktion: 'auszeit', team: 0 }), /Auszeit/);
});

test('vorlage.json: Spieluhr mit Abschnitten, Vorlage bekommt fertige Zeiten in der Uhr dieses PCs', () => {
  const { vorlage, fehler, warnungen } = pruefeVorlage({
    format: 1, name: 'Spielstand', ebene: 1, aufloesung: { breite: 1920, hoehe: 1080 },
    felder: [
      { id: 'heim', typ: 'text' }, { id: 'gast', typ: 'text' }, { id: 'fouls', typ: 'zahl' },
      { id: 'zeit', typ: 'spieluhr', label: 'Spielzeit', richtung: 'ab', abschnitte: ['1. Viertel', { name: 'Verlängerung', dauer: 300 }], auszeit: 60, strafen: [120, 300], teams: ['heim', 'gast'], dabeiNull: ['fouls'], beispiel: 600 },
    ],
  });
  assert.deepEqual([fehler, warnungen], [[], []]);
  const f = vorlage!.felder[3]!;
  assert.deepEqual(f.spieluhr!.abschnitte, [{ name: '1. Viertel' }, { name: 'Verlängerung', dauer: 300 }]);
  const w = tu(f.spieluhr!, f.beispiel as Spielwert, T, { aktion: 'start' }, { aktion: 'strafe', team: 0, sekunden: 120 });
  const daten = bereinigeDaten(vorlage!, { zeit: JSON.parse(JSON.stringify(w)) });
  assert.deepEqual(daten.zeit, w);
  const p = { id: 'P', vorlagen: [{ id: 's', vorlage }], listen: [], videos: [] } as unknown as Produktion;
  assert.deepEqual(JSON.parse(datenFuerVorlage(p, 's', daten, 1000)).zeit, {
    laeuft: true, start: T - 1000, stand: 0, dauer: 600, vorher: 0, richtung: 'ab', nachspielzeit: false, abschnitt: '1. Viertel', nummer: 1, nachspiel: 0, strafen: [{ team: 0, ende: 120 }], auszeit: null,
  });
  const ohne = pruefeVorlage({ format: 1, name: 'x', ebene: 1, aufloesung: { breite: 1920, hoehe: 1080 }, felder: [{ id: 'z', typ: 'spieluhr' }] });
  assert.match(ohne.fehler.join(), /abschnitte/);
});

test('Companion: Spieluhr starten, Spielzeit als Variable, und beim Wechsel auf den Notfall-PC stimmt die Zeit', async () => {
  const feld = { id: 'zeit', typ: 'spieluhr', label: 'Spielzeit', gruppe: '', beispiel: neu(def(), 60), spieluhr: def() };
  const w = tu(def(), neu(def(), 1800), T, { aktion: 'start' });
  const produktion = { id: 'P', name: 'P', vorlagen: [{ id: 's', vorlage: { name: 'Stand', felder: [feld] } }], eintraege: [{ id: 'e', vorlage: 's', name: '', gruppe: '', imAblauf: false, daten: { zeit: w } }], listen: [], videos: [] };
  const q = { produktion, produktionen: [], ebenen: [], ablaufPosition: null } as unknown as SteuerQuelle;
  const { variablen, an } = berechneWerte(q, T + 65_000);
  assert.equal(variablen.spieluhr_e_zeit, '1:05');
  assert.ok(an.includes('spieluhr:e/zeit'));
  assert.equal(tickt(q, T), true);
  const befehle: unknown[] = [];
  await fuehreAus({ quelle: () => q, uhr: async (b: unknown) => befehle.push(b) } as unknown as SteuerDienste, 'spieluhr', { spieluhr: 'e/zeit', aktion: 'umschalten' });
  assert.deepEqual(befehle, [{ eintrag: 'e', feld: 'zeit', aktion: 'umschalten' }]);
  assert.equal((verschiebeUhren({ zeit: w }, 500).zeit as Spielwert).start, T + 500);
});

test('der Stand übersteht das Speichern und Einlesen', () => {
  const zeit = { abschnitt: 1, dauer: 1800, start: 123456, stand: 0, nachspiel: 2, strafen: [{ id: 'x', team: 1, ende: 90000 }], auszeit: { team: 0, ende: 5000 } };
  const darts = { punkte: 501, legsProSatz: 3, spieler: [{ rest: 361, legs: 1, saetze: 0 }, { rest: 441, legs: 0, saetze: 1 }], dran: 1, anwurf: 0, letzter: 60, vorher: [] };
  const roh = JSON.parse(JSON.stringify({ format: 1, eintraege: [{ id: 'a', vorlage: 'spielstand', daten: { zeit, darts, unsinn: { a: 1 } } }] }));
  const { eintraege, fehler } = pruefeAblauf(roh);
  assert.deepEqual(fehler, []);
  assert.deepEqual(eintraege[0]!.daten, { zeit, darts });
});
