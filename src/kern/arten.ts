// Arten von Produktionen: welche Grafiken beim Anlegen schon dabei sind.
// Die Vorlagen liegen in vorlagen-arten/. Mehrere teilen sich basis.css und basis.js,
// beim Anlegen wird beides eingesetzt, damit jeder Vorlagenordner für sich allein funktioniert.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { lege } from './ablauf.ts';
import { EingabeFehler } from './fehler.ts';
import { kopiereOrdner, ladeVorlage } from './produktionen.ts';
import type { Eintrag, Feldwert, VorlagenInfo } from './typen.ts';

/** Eine Vorlage der Art. `als` ist der Ordner in der Produktion, `datei` die Feldbeschreibung daraus. */
interface Teil {
  von: string;
  als?: string;
  datei?: string;
  /** Kommt aus den mitgelieferten Beispielvorlagen und wird unverändert kopiert. */
  beispiel?: boolean;
}
interface Vorbereitet {
  vorlage: string;
  name: string;
  gruppe?: string;
  /** false: steht unter „Jederzeit“ statt im Ablauf. */
  imAblauf?: boolean;
  daten?: Record<string, Feldwert>;
}
export interface Art {
  id: string;
  name: string;
  text: string;
  /** Überschrift in der Auswahl, zum Beispiel „Sport“. */
  gruppe?: string;
  teile: Teil[];
  grafiken: Vorbereitet[];
}

const BINDE: Teil = { von: 'bauchbinde', beispiel: true };
const TAFEL: Teil = { von: 'vollbild-titel', beispiel: true };
const COUNTDOWN: Teil = { von: 'countdown', als: 'start-und-pause' };
const SPONSOREN: Teil = { von: 'sponsoren' };

const start = (titel = 'Gleich geht es los'): Vorbereitet => ({ vorlage: 'start-und-pause', name: 'Start', daten: { titel, nachher: 'Jetzt geht es los' } });
const pause = (daten: Record<string, Feldwert> = {}): Vorbereitet => ({ vorlage: 'start-und-pause', name: 'Pause', daten: { titel: 'Pause', nachher: 'Gleich geht es weiter', zusatz: 'Wir sind gleich zurück.', zeit: 900, ...daten } });
const jederzeit = (vorlage: string, name: string, daten?: Record<string, Feldwert>): Vorbereitet => ({ vorlage, name, imAblauf: false, ...(daten && { daten }) });
const person = jederzeit('bauchbinde', 'Bauchbinde');
const zwei = jederzeit('zwei-personen', 'Zwei Personen');
const sponsoren = jederzeit('sponsoren', 'Sponsoren');
const werbepause = jederzeit('werbepause', 'Pause mit Werbung');

/** Alle Sportarten haben dieselben Grafiken um den Spielstand herum. */
function sport(id: string, name: string, text: string, stand: Teil, zwischenstand: string, dazu: { teile?: Teil[]; grafiken?: Vorbereitet[] } = {}): Art {
  return {
    id,
    name,
    text,
    gruppe: 'Sport',
    teile: [{ ...stand, als: 'spielstand' }, { von: 'zwischenstand', datei: zwischenstand }, { von: 'werbepause', datei: zwischenstand }, ...(dazu.teile ?? []), BINDE, COUNTDOWN, SPONSOREN],
    grafiken: [start(), pause(), jederzeit('spielstand', 'Spielstand'), jederzeit('zwischenstand', 'Zwischenstand'), werbepause, ...(dazu.grafiken ?? []), person, sponsoren],
  };
}

export const ARTEN: Art[] = [
  {
    id: 'gespraech',
    name: 'Gespräch',
    text: 'Bauchbinden für eine und zwei Personen, Thema, Start und Pause mit Countdown',
    teile: [BINDE, { von: 'zwei-personen' }, { von: 'thema' }, COUNTDOWN],
    grafiken: [start(), pause(), jederzeit('thema', 'Thema'), person, zwei],
  },
  {
    id: 'firmen-event',
    name: 'Firmen-Event und Kongress',
    text: 'Wie Gespräch, dazu Tagesablauf, Vortragstitel und Sponsoren',
    teile: [BINDE, { von: 'zwei-personen' }, { von: 'thema' }, COUNTDOWN, { ...TAFEL, als: 'tagesablauf' }, { von: 'vortrag' }, SPONSOREN],
    grafiken: [
      start(),
      { vorlage: 'tagesablauf', name: 'Tagesablauf', daten: { unterzeile: '', ueberschrift: 'Unser Programm', punkte: '09:00 Begrüßung\n09:15 Erster Vortrag\n10:30 Kaffeepause\n11:00 Zweiter Vortrag\n12:30 Ende' } },
      { vorlage: 'vortrag', name: 'Vortrag' },
      pause(),
      jederzeit('thema', 'Thema'),
      person,
      zwei,
      sponsoren,
    ],
  },
  {
    id: 'konzert',
    name: 'Konzert und Show',
    text: 'Titel mit Interpret, Bauchbinde, Programm, Start und Pause mit Countdown',
    teile: [BINDE, { von: 'musiktitel' }, COUNTDOWN, { ...TAFEL, als: 'programm' }, SPONSOREN],
    grafiken: [
      start(),
      { vorlage: 'programm', name: 'Programm', daten: { unterzeile: '', ueberschrift: 'Unser Programm', punkte: 'Erstes Stück\nZweites Stück\nPause\nDrittes Stück' } },
      { vorlage: 'musiktitel', name: 'Erstes Stück', daten: { titel: 'Erstes Stück' } },
      pause(),
      { vorlage: 'musiktitel', name: 'Zweites Stück', daten: { titel: 'Zweites Stück' } },
      person,
      sponsoren,
    ],
  },
  sport('fussball', 'Fußball', 'Uhr mit 2 × 45 Minuten und Nachspielzeit, Tore, Karten', { von: 'spielstand', datei: 'fussball' }, 'punkte', { teile: [{ von: 'karte' }], grafiken: [jederzeit('karte', 'Karte')] }),
  sport('handball', 'Handball', 'Uhr mit 2 × 30 Minuten, Tore, Zeitstrafen, Auszeit', { von: 'spielstand', datei: 'handball' }, 'punkte'),
  sport('basketball', 'Basketball', 'Uhr mit 4 × 10 Minuten rückwärts, Punkte, Teamfouls, Auszeit', { von: 'spielstand', datei: 'basketball' }, 'punkte'),
  sport('eishockey', 'Eishockey', 'Uhr mit 3 × 20 Minuten rückwärts, Tore, Strafzeiten, Auszeit', { von: 'spielstand', datei: 'eishockey' }, 'punkte'),
  sport('volleyball', 'Volleyball', 'Punkte, Sätze und Aufschlag, ohne Uhr', { von: 'satzstand' }, 'saetze'),
  {
    id: 'darts',
    name: 'Darts',
    text: '501 oder 301, Rest, Legs und Sätze, wer gerade wirft',
    gruppe: 'Sport',
    teile: [{ von: 'darts', als: 'spielstand' }, { von: 'werbepause', datei: 'namen' }, BINDE, COUNTDOWN, SPONSOREN],
    grafiken: [start(), pause(), jederzeit('spielstand', 'Spielstand'), werbepause, person, sponsoren],
  },
  {
    id: 'esport',
    name: 'E-Sport',
    text: 'Teams, Spielstand, Best of 3 oder 5, Übersicht der Maps',
    teile: [{ von: 'esport', als: 'spielstand' }, { von: 'esport-maps', als: 'maps' }, { von: 'werbepause', datei: 'maps' }, BINDE, COUNTDOWN, SPONSOREN],
    grafiken: [start(), pause(), jederzeit('spielstand', 'Spielstand'), jederzeit('maps', 'Maps'), werbepause, person, sponsoren],
  },
  { id: 'leer', name: 'Leer', text: 'Ohne Grafiken, du importierst oder übernimmst eigene', teile: [], grafiken: [] },
];

export interface ArtQuellen {
  /** Ordner vorlagen-arten. */
  arten: string;
  /** Ordner vorlagen-beispiele. */
  beispiele: string;
  schrift: string;
}

export function findeArt(id: unknown): Art {
  const art = ARTEN.find((a) => a.id === id);
  if (!art) throw new EingabeFehler('Diese Art von Produktion gibt es nicht.');
  return art;
}

/** Legt die Vorlagen der Art in `ziel` ab und liefert die vorbereiteten Grafiken dazu. */
export async function richteArtEin(art: Art, quellen: ArtQuellen, ziel: string): Promise<Eintrag[]> {
  const lies = (...teile: string[]) => fs.readFile(path.join(quellen.arten, ...teile), 'utf8');
  const [css, js] = art.teile.length ? await Promise.all([lies('basis.css'), lies('basis.js')]) : ['', ''];
  const vorlagen: VorlagenInfo[] = [];
  for (const teil of art.teile) {
    const id = teil.als ?? teil.von;
    const ordner = path.join(ziel, id);
    if (teil.beispiel) await kopiereOrdner(path.join(quellen.beispiele, teil.von), ordner);
    else {
      await kopiereOrdner(quellen.schrift, path.join(ordner, 'schrift'));
      const html = await lies(teil.von, 'index.html');
      // Ersetzen über eine Funktion, sonst würde „$“ im Skript als Platzhalter gelesen.
      await fs.writeFile(path.join(ordner, 'index.html'), html.replace('/*BASIS*/', () => css.trimEnd()).replace('//BASIS', () => js.trimEnd()));
      await fs.writeFile(path.join(ordner, 'vorlage.json'), await lies(teil.von, `${teil.datei ?? 'vorlage'}.json`));
    }
    vorlagen.push(await ladeVorlage(ordner, id));
  }
  let liste: Eintrag[] = [];
  for (const g of art.grafiken) {
    // Mit den Beispieltexten, damit jede Grafik sofort zeigt, was wohin gehört.
    const felder = vorlagen.find((v) => v.id === g.vorlage)?.vorlage?.felder ?? [];
    const beispiele = Object.fromEntries(felder.map((f) => [f.id, f.beispiel]));
    liste = lege(liste, { ...g, daten: { ...beispiele, ...g.daten } }, vorlagen).liste;
  }
  return liste;
}
