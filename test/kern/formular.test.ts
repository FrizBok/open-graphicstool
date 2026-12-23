// Das Formular einer Grafik: Gruppen, Kurzfassungen und Felder, die gerade nichts bewirken.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AusgabenStand, Felddaten, Vorlage } from '../../src/kern/typen.ts';
import { beispielDaten, pruefeVorlage } from '../../src/kern/vorlage.ts';
import { formular } from '../../src/ui/formular.ts';
import { tonKommtAn } from '../../src/ui/helfer.ts';

const vorlage = (felder: object[]): Vorlage => {
  const e = pruefeVorlage({ format: 1, name: 'Test', ebene: 3, aufloesung: { breite: 1920, hoehe: 1080 }, felder });
  assert.deepEqual([...e.fehler, ...e.warnungen], []);
  return e.vorlage!;
};
const ANZEIGE = [
  { wert: 'beides', label: 'Uhrzeit und Countdown' },
  { wert: 'uhrzeit', label: 'Nur Uhrzeit' },
  { wert: 'countdown', label: 'Nur Countdown' },
];
/** Startbild, wie es ohne Gruppen in vorhandenen Produktionen liegt. */
const START = vorlage([
  { id: 'zeile1', typ: 'text', label: 'Zeile 1', beispiel: 'Tagung' },
  { id: 'zeile2', typ: 'text', label: 'Zeile 2', beispiel: 'Musterstadt' },
  { id: 'kreis', typ: 'text', label: 'Text im Kreis', beispiel: 'Beginn um' },
  { id: 'uhrzeit', typ: 'uhr', label: 'Beginn (HH:MM, leer = kein Kreis)', beispiel: '09:00' },
  { id: 'anzeige', typ: 'auswahl', label: 'Im Kreis zeigen', optionen: ANZEIGE, beispiel: 'beides' },
  { id: 'kreis_countdown', typ: 'text', label: 'Text im Kreis bei nur Countdown', beispiel: 'Beginn in' },
  { id: 'noch', typ: 'text', label: 'Wort vor dem Countdown', beispiel: 'noch' },
  { id: 'danach', typ: 'text', label: 'Text im Kreis, wenn die Zeit um ist', beispiel: 'Gleich geht es los' },
  { id: 'sponsoren_text', typ: 'text', label: 'Zeile über den Logos', beispiel: 'Mit freundlicher Unterstützung von' },
  { id: 'sponsoren', typ: 'liste', label: 'Sponsoren', beispiel: 'sponsoren' },
  { id: 'sekunden', typ: 'zahl', label: 'Sekunden je Logo', beispiel: 6 },
  { id: 'farbe1', typ: 'farbe', label: 'Farbe 1', gruppe: 'Gestaltung', beispiel: '#b01020' },
]);
const bau = (v: Vorlage, daten: Felddaten = {}) => formular(v, { ...beispielDaten(v), ...daten });
const uebersicht = (v: Vorlage, daten: Felddaten = {}) => Object.fromEntries(bau(v, daten).gruppen.map((g) => [g.name, g.felder.map((f) => f.id)]));

test('viele Felder ohne Gruppe werden von selbst sortiert', () => {
  assert.deepEqual(bau(START).frei, []);
  assert.deepEqual(uebersicht(START), {
    Titel: ['zeile1', 'zeile2'],
    Countdown: ['kreis', 'uhrzeit', 'anzeige', 'noch', 'danach'],
    Sponsoren: ['sponsoren_text', 'sponsoren', 'sekunden'],
    Gestaltung: ['farbe1'],
  });
});

test('ein Feld ohne passendes Wort mitten im Countdown gehört dazu, Texte danach bekommen eine eigene Gruppe', () => {
  const v = vorlage([
    { id: 'titel', typ: 'text', label: 'Überschrift' },
    { id: 'text', typ: 'text', label: 'Text vor der Uhrzeit' },
    { id: 'zeit', typ: 'uhr', label: 'Weiter um', beispiel: '11:00' },
    { id: 'anzeige', typ: 'auswahl', label: 'Zeigen', optionen: ANZEIGE },
    { id: 'noch', typ: 'text', label: 'Wort vor dem Countdown' },
    { id: 'naechster_titel', typ: 'text', label: 'Zeile über dem nächsten Punkt' },
    { id: 'naechster', typ: 'mehrzeilig', label: 'Als Nächstes' },
    { id: 'zeigeCode', typ: 'auswahl', label: 'Code zeigen', optionen: ['ja', 'nein'] },
    { id: 'zeigeLogo', typ: 'auswahl', label: 'Logo zeigen', optionen: ['ja', 'nein'] },
    { id: 'hintergrund', typ: 'auswahl', label: 'Hintergrund', optionen: ['nacht', 'tag'] },
  ]);
  assert.deepEqual(uebersicht(v), {
    Titel: ['titel'],
    Countdown: ['text', 'zeit', 'anzeige', 'noch'],
    'Weitere Texte': ['naechster_titel', 'naechster'],
    Anzeige: ['zeigeCode', 'zeigeLogo'],
    Gestaltung: ['hintergrund'],
  });
});

test('wenige Felder bleiben eine einfache Liste', () => {
  const v = vorlage([
    { id: 'name', typ: 'text', label: 'Name' },
    { id: 'funktion', typ: 'text', label: 'Funktion' },
    { id: 'farbe', typ: 'farbe', label: 'Farbe', gruppe: 'Gestaltung' },
  ]);
  assert.deepEqual(bau(v).frei.map((f) => f.id), ['name', 'funktion']);
  assert.deepEqual(uebersicht(v), { Gestaltung: ['farbe'] });
});

test('viele gleichartige Felder bleiben eine einfache Liste', () => {
  const v = vorlage(Array.from({ length: 9 }, (_, i) => ({ id: `name${i}`, typ: 'text', label: `Name ${i}` })));
  assert.equal(bau(v).frei.length, 9);
  assert.deepEqual(bau(v).gruppen, []);
});

test('jedes sichtbare Feld steht genau einmal im Formular', () => {
  const { frei, gruppen } = bau(START, { anzeige: 'countdown' });
  const ids = [...frei, ...gruppen.flatMap((g) => g.felder)].map((f) => f.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(START.felder.map((f) => f.id).filter((id) => !ids.includes(id)), ['kreis']);
});

test('Texte zum Countdown erscheinen nur, wenn die Auswahl sie benutzt', () => {
  const countdown = (anzeige: string) => uebersicht(START, { anzeige }).Countdown;
  assert.deepEqual(countdown('beides'), ['kreis', 'uhrzeit', 'anzeige', 'noch', 'danach']);
  assert.deepEqual(countdown('uhrzeit'), ['kreis', 'uhrzeit', 'anzeige', 'danach']);
  assert.deepEqual(countdown('countdown'), ['uhrzeit', 'anzeige', 'kreis_countdown', 'noch', 'danach']);
});

test('bei einer Uhr mit fester Dauer bleibt alles sichtbar, angehalten zeigt sie nur den Countdown', () => {
  const uhr = { ...(beispielDaten(START).uhrzeit as object), modus: 'dauer', dauer: 900 } as Felddaten[string];
  assert.deepEqual(uebersicht(START, { uhrzeit: uhr }).Countdown, ['kreis', 'uhrzeit', 'anzeige', 'kreis_countdown', 'noch', 'danach']);
});

test('„bei …“ in der Beschriftung meint die gleichnamige Auswahl', () => {
  const v = vorlage([
    { id: 'markierung', typ: 'auswahl', label: 'Hervorhebung', optionen: [{ wert: 'aus', label: 'Nicht' }, { wert: 'hand', label: 'Von Hand hervorheben' }] },
    { id: 'aktiv', typ: 'zahl', label: 'Aktueller Punkt bei „Von Hand“ (Nummer der Zeile)' },
    { id: 'seite', typ: 'text', label: 'Seitenangabe (nur bei mehreren Seiten)' },
  ]);
  assert.deepEqual(bau(v).frei.map((f) => f.id), ['markierung', 'seite']);
  assert.deepEqual(bau(v, { markierung: 'hand' }).frei.map((f) => f.id), ['markierung', 'aktiv', 'seite']);
});

test('"wenn" in der Vorlage blendet jedes Feld aus und ein, auch mit mehreren Werten', () => {
  const v = vorlage([
    { id: 'art', typ: 'auswahl', label: 'Art', optionen: ['a', 'b', 'c'] },
    { id: 'eins', typ: 'text', label: 'Eins', wenn: { feld: 'art', wert: 'b' } },
    { id: 'zwei', typ: 'text', label: 'Zwei', wenn: { feld: 'art', wert: ['b', 'c'] } },
    { id: 'drei', typ: 'text', label: 'Drei', wenn: { feld: 'gibtesnicht', wert: 'x' } },
  ]);
  const ids = (art: string) => bau(v, { art }).frei.map((f) => f.id);
  assert.deepEqual(ids('a'), ['art', 'drei']);
  assert.deepEqual(ids('b'), ['art', 'eins', 'zwei', 'drei']);
  assert.deepEqual(ids('c'), ['art', 'zwei', 'drei']);
});

test('unter einer zugeklappten Gruppe steht, was darin eingestellt ist', () => {
  const kurz = (daten: Felddaten = {}) => Object.fromEntries(bau(START, daten).gruppen.map((g) => [g.name, g.kurz]));
  assert.deepEqual(kurz(), { Titel: 'Tagung, Musterstadt', Countdown: '09:00, Uhrzeit und Countdown', Sponsoren: 'Mit freundlicher Unterstützung von', Gestaltung: '' });
  const mitJa = vorlage([
    { id: 'zeit', typ: 'uhr', label: 'Pause', gruppe: 'Pause', beispiel: 600 },
    { id: 'zeigeUhr', typ: 'auswahl', label: 'Countdown zeigen', gruppe: 'Pause', optionen: [{ wert: 'ja', label: 'Ja' }] },
  ]);
  assert.equal(bau(mitJa).gruppen[0]!.kurz, '10:00 Minuten', 'ein bloßes „Ja“ sagt nichts');
  assert.deepEqual(bau(START).gruppen.at(-1)!.farben, ['#b01020']);
  assert.equal(kurz({ zeile1: ' ', zeile2: 'Zeile\nmit  Umbruch' }).Titel, 'Zeile mit Umbruch');
  const uhr = { ...(beispielDaten(START).uhrzeit as object), modus: 'dauer', dauer: 900 } as Felddaten[string];
  assert.equal(kurz({ uhrzeit: uhr }).Countdown, '15:00 Minuten, Uhrzeit und Countdown');
});

test('eine Gruppe ohne Texte nennt ihre Einstellungen mit Namen', () => {
  const v = vorlage([
    { id: 'name', typ: 'text', label: 'Name' },
    { id: 'code', typ: 'auswahl', label: 'Code zeigen (rechts)', gruppe: 'Anzeige', optionen: [{ wert: 'ja', label: 'Ja' }] },
    { id: 'groesse', typ: 'zahl', label: 'Größe', gruppe: 'Anzeige', beispiel: 80 },
  ]);
  assert.equal(bau(v).gruppen[0]!.kurz, 'Code zeigen: Ja, Größe: 80');
});

test('Ton kommt nur dort an, wo auch wirklich etwas läuft', () => {
  const ton = { obs: true, geraet: null, ndi: true, sdi: true, fehler: '' };
  const aus = { ndi: { an: false, fehler: null }, sdi: { laeuft: false, fehler: null } } as unknown as AusgabenStand;
  const an = { ndi: { an: true, fehler: null }, sdi: { laeuft: true, fehler: null } } as unknown as AusgabenStand;
  assert.equal(tonKommtAn({ ton, obsOffen: false }, aus), '');
  assert.equal(tonKommtAn({ ton, obsOffen: false }, null), '');
  assert.equal(tonKommtAn({ ton, obsOffen: true }, null), 'OBS und vMix');
  assert.equal(tonKommtAn({ ton, obsOffen: false }, an), 'NDI, SDI');
  const geraet = { id: 'x', name: 'Klinke' };
  assert.equal(tonKommtAn({ ton: { ...ton, geraet }, obsOffen: false }, aus), 'Klinke');
  assert.equal(tonKommtAn({ ton: { ...ton, geraet, fehler: 'nicht angeschlossen' }, obsOffen: false }, aus), '');
});
