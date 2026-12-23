// Feldtyp "spieluhr": die Uhr eines Spiels mit Halbzeiten, Vierteln oder Dritteln, vorwärts oder rückwärts, dazu
// Nachspielzeit, Zeitstrafen und Auszeit. Reine Logik, die Zeit kommt immer von außen.

import { EingabeFehler } from './fehler.ts';
import type { Feldwert, Spieluhr, Spielwert } from './typen.ts';

export const MAX_ABSCHNITT = 4 * 3600;
const MAX_STRAFEN = 12;

const istObjekt = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const zahl = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const team = (x: unknown): x is 0 | 1 => x === 0 || x === 1;

export const istSpielwert = (w: Feldwert | undefined): w is Spielwert => typeof w === 'object' && 'abschnitt' in w;

/** Zahl = Länge eines Abschnitts in Sekunden, Objekt = gespeicherter Stand. null = passt nicht. */
export function normalisiereSpieluhr(d: Spieluhr, wert: unknown): Spielwert | null {
  if (zahl(wert)) return wert > 0 && wert <= MAX_ABSCHNITT ? { abschnitt: 0, dauer: wert, start: null, stand: 0, nachspiel: 0, strafen: [], auszeit: null } : null;
  const w = liesSpielwert(wert);
  return w && { ...w, abschnitt: Math.min(d.abschnitte.length - 1, w.abschnitt) };
}

/** Gespeicherter Stand, geprüft ohne die Vorlage zu kennen. null = keiner. */
export function liesSpielwert(wert: unknown): Spielwert | null {
  if (!istObjekt(wert) || !Number.isInteger(wert.abschnitt) || !zahl(wert.dauer) || wert.dauer <= 0 || wert.dauer > MAX_ABSCHNITT) return null;
  const a = wert.auszeit;
  return {
    abschnitt: Math.max(0, wert.abschnitt as number),
    dauer: wert.dauer,
    start: zahl(wert.start) ? wert.start : null,
    stand: zahl(wert.stand) ? Math.max(0, wert.stand) : 0,
    nachspiel: zahl(wert.nachspiel) ? Math.max(0, wert.nachspiel) : 0,
    strafen: Array.isArray(wert.strafen) ? wert.strafen.filter((s) => istObjekt(s) && typeof s.id === 'string' && team(s.team) && zahl(s.ende)).slice(0, MAX_STRAFEN) : [],
    auszeit: istObjekt(a) && team(a.team) && zahl(a.ende) ? { team: a.team, ende: a.ende } : null,
  };
}

/** Länge eines Abschnitts in Millisekunden. */
const laenge = (d: Spieluhr, w: Spielwert, i = w.abschnitt) => (d.abschnitte[i]?.dauer ?? w.dauer) * 1000;
/** Alles vor diesem Abschnitt. */
export const vorherMs = (d: Spieluhr, w: Spielwert) => d.abschnitte.slice(0, w.abschnitt).reduce((s, _, i) => s + laenge(d, w, i), 0);

/** Wie lange in diesem Abschnitt schon gespielt ist, mit Nachspielzeit auch darüber hinaus. */
function gespielt(d: Spieluhr, w: Spielwert, jetzt: number): number {
  const ms = Math.max(0, w.start === null ? w.stand : jetzt - w.start);
  return d.nachspielzeit ? ms : Math.min(ms, laenge(d, w));
}

export const spieluhrLaeuft = (d: Spieluhr, w: Spielwert, jetzt: number) => w.start !== null && (d.nachspielzeit || jetzt - w.start < laenge(d, w));

const text = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/** Was die Uhr zeigt. `ueber` ist die laufende Nachspielzeit, sonst leer. */
export function anzeige(d: Spieluhr, w: Spielwert, jetzt: number): { text: string; ueber: string } {
  const ms = gespielt(d, w, jetzt);
  const voll = laenge(d, w);
  const ueber = ms > voll ? text(Math.floor((ms - voll) / 1000)) : '';
  if (d.richtung === 'ab') return { text: text(Math.ceil(Math.max(0, voll - ms) / 1000)), ueber };
  return { text: text(Math.floor((vorherMs(d, w) + Math.min(ms, voll)) / 1000)), ueber };
}

/** Restliche Sekunden einer Zeitstrafe. Sie läuft nur, solange die Spieluhr läuft. */
export const strafRest = (d: Spieluhr, w: Spielwert, s: Spielwert['strafen'][number], jetzt: number) => Math.max(0, Math.ceil((s.ende - vorherMs(d, w) - Math.min(gespielt(d, w, jetzt), laenge(d, w))) / 1000));

/** Führt einen Knopfdruck aus. */
export function schalteSpieluhr(d: Spieluhr, alt: Spielwert, befehl: Record<string, unknown>, jetzt: number): Spielwert {
  const w = { ...alt, strafen: alt.strafen.filter((s) => strafRest(d, alt, s, jetzt) > 0) };
  const ms = gespielt(d, w, jetzt);
  const laeuft = spieluhrLaeuft(d, w, jetzt);
  /** Die Uhr steht danach auf dieser Stelle und läuft weiter, wenn sie vorher lief. */
  const auf = (neu: number): Spielwert => {
    const stand = Math.max(0, d.nachspielzeit ? neu : Math.min(neu, laenge(d, w)));
    return { ...w, stand, start: laeuft ? jetzt - stand : null };
  };
  const angehalten = { ...w, start: null, stand: ms };
  const sekunden = () => {
    if (!zahl(befehl.sekunden) || Math.abs(befehl.sekunden) > MAX_ABSCHNITT * 10) throw new EingabeFehler('"sekunden" muss eine Zahl sein.');
    return befehl.sekunden;
  };
  const welches = () => {
    if (!team(befehl.team)) throw new EingabeFehler('"team" muss 0 oder 1 sein.');
    return befehl.team;
  };
  switch (befehl.aktion) {
    case 'umschalten':
      return schalteSpieluhr(d, w, { aktion: laeuft ? 'anhalten' : 'start' }, jetzt);
    case 'start':
      if (laeuft) return w;
      if (!d.nachspielzeit && ms >= laenge(d, w)) throw new EingabeFehler(w.abschnitt + 1 < d.abschnitte.length ? `„${d.abschnitte[w.abschnitt]!.name}“ ist zu Ende. Gehe zuerst zum nächsten Abschnitt.` : 'Die Spielzeit ist zu Ende.');
      return { ...w, start: jetzt - ms, stand: ms, auszeit: null };
    case 'anhalten':
      return angehalten;
    case 'plus':
      return auf(ms + sekunden() * 1000 * (d.richtung === 'auf' ? 1 : -1));
    case 'stellen':
      return auf(d.richtung === 'auf' ? sekunden() * 1000 - vorherMs(d, w) : laenge(d, w) - sekunden() * 1000);
    case 'abschnitt': {
      const ziel = w.abschnitt + (zahl(befehl.plus) ? befehl.plus : 1);
      if (!d.abschnitte[ziel]) throw new EingabeFehler(ziel < 0 ? 'Das ist schon der erste Abschnitt.' : 'Das ist schon der letzte Abschnitt.');
      // Zurück geht es an das Ende des Abschnitts, zum Beispiel nach einem Druck zu viel.
      return { ...w, abschnitt: ziel, start: null, stand: ziel < w.abschnitt ? laenge(d, w, ziel) : 0, nachspiel: 0, auszeit: null };
    }
    case 'nachspiel':
      if (!zahl(befehl.minuten) || befehl.minuten < 0 || befehl.minuten > 60) throw new EingabeFehler('Die Nachspielzeit muss zwischen 0 und 60 Minuten liegen.');
      return { ...w, nachspiel: Math.round(befehl.minuten) };
    case 'strafe': {
      const s = sekunden();
      if (!d.strafen.includes(s)) throw new EingabeFehler('Diese Zeitstrafe gibt es hier nicht.');
      if (w.strafen.length >= MAX_STRAFEN) throw new EingabeFehler('Es laufen schon zu viele Zeitstrafen.');
      const nummer = Math.max(0, ...w.strafen.map((x) => Number(x.id) || 0)) + 1;
      return { ...w, strafen: [...w.strafen, { id: String(nummer), team: welches(), ende: vorherMs(d, w) + Math.min(ms, laenge(d, w)) + s * 1000 }] };
    }
    case 'strafe-weg':
      return { ...w, strafen: w.strafen.filter((s) => s.id !== befehl.id) };
    case 'auszeit':
      if (!d.auszeit) throw new EingabeFehler('Eine Auszeit gibt es hier nicht.');
      return { ...angehalten, auszeit: { team: welches(), ende: jetzt + d.auszeit * 1000 } };
    case 'auszeit-ende':
      return { ...w, auszeit: null };
    case 'setzen': {
      if (!zahl(befehl.dauer) || befehl.dauer <= 0 || befehl.dauer > MAX_ABSCHNITT) throw new EingabeFehler('Die Spielzeit muss zwischen 1 Sekunde und 4 Stunden liegen.');
      return { ...w, dauer: befehl.dauer };
    }
    case 'zuruecksetzen':
      return normalisiereSpieluhr(d, w.dauer)!;
    default:
      throw new EingabeFehler('Diese Aktion kennt die Spieluhr nicht.');
  }
}

/** Was eine Vorlage bekommt. Zeiten in Sekunden, `start` und das Ende der Auszeit passend zu Date.now() auf diesem PC. */
export function spieluhrFuerVorlage(d: Spieluhr, w: Spielwert, uhrVersatz: number): Record<string, unknown> {
  return {
    laeuft: w.start !== null,
    start: w.start === null ? null : Math.round(w.start - uhrVersatz),
    stand: w.stand / 1000,
    dauer: laenge(d, w) / 1000,
    vorher: vorherMs(d, w) / 1000,
    richtung: d.richtung,
    nachspielzeit: d.nachspielzeit,
    abschnitt: d.abschnitte[w.abschnitt]?.name ?? '',
    nummer: w.abschnitt + 1,
    nachspiel: w.nachspiel,
    strafen: w.strafen.map((s) => ({ team: s.team, ende: s.ende / 1000 })),
    auszeit: w.auszeit && { team: w.auszeit.team, ende: Math.round(w.auszeit.ende - uhrVersatz) },
  };
}
