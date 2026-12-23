// Feldtyp "darts": zwei Spieler zählen von 501 oder 301 auf genau 0 herunter, mit Legs und Sätzen. Reine Logik.

import { EingabeFehler } from './fehler.ts';
import type { Dartsstand, Dartswert, Feldwert } from './typen.ts';

/** So viele Aufnahmen lassen sich zurücknehmen. */
const MERKT = 12;
const MAX_WURF = 180;
/** Mit drei Darts nicht zu werfen. */
const UNMOEGLICH = new Set([163, 166, 169, 172, 173, 175, 176, 178, 179]);

const istObjekt = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const ganz = (x: unknown, von: number, bis: number): x is number => Number.isInteger(x) && (x as number) >= von && (x as number) <= bis;
const platz = (x: unknown): x is 0 | 1 => x === 0 || x === 1;

export const istDartswert = (w: Feldwert | undefined): w is Dartswert => typeof w === 'object' && 'legsProSatz' in w;

function liesStand(x: unknown): Dartsstand | null {
  if (!istObjekt(x) || !Array.isArray(x.spieler) || x.spieler.length !== 2 || !platz(x.dran) || !platz(x.anwurf)) return null;
  const spieler = x.spieler.map((s) => (istObjekt(s) && ganz(s.rest, 0, 1001) && ganz(s.legs, 0, 99) && ganz(s.saetze, 0, 99) ? { rest: s.rest, legs: s.legs, saetze: s.saetze } : null));
  if (!spieler[0] || !spieler[1]) return null;
  return { spieler: [spieler[0], spieler[1]], dran: x.dran, anwurf: x.anwurf, letzter: ganz(x.letzter, 0, MAX_WURF) ? x.letzter : null };
}

/** Zahl = Punkte am Anfang eines Legs, Objekt = gespeicherter Stand. null = passt nicht. */
export function normalisiereDarts(wert: unknown): Dartswert | null {
  if (typeof wert === 'number') {
    if (!ganz(wert, 101, 1001)) return null;
    const s = { rest: wert, legs: 0, saetze: 0 };
    return { punkte: wert, legsProSatz: 0, spieler: [s, { ...s }], dran: 0, anwurf: 0, letzter: null, vorher: [] };
  }
  const stand = liesStand(wert);
  if (!stand || !istObjekt(wert) || !ganz(wert.punkte, 101, 1001)) return null;
  const vorher = Array.isArray(wert.vorher) ? wert.vorher.map(liesStand).filter((x): x is Dartsstand => !!x) : [];
  return { punkte: wert.punkte, legsProSatz: ganz(wert.legsProSatz, 0, 20) ? wert.legsProSatz : 0, ...stand, vorher: vorher.slice(-MERKT) };
}

const anderer = (x: 0 | 1): 0 | 1 => (x === 0 ? 1 : 0);

/** Führt einen Knopfdruck oder eine eingetippte Aufnahme aus. */
export function schalteDarts(w: Dartswert, befehl: Record<string, unknown>): Dartswert {
  const stand = (x: Dartsstand): Dartsstand => ({ spieler: x.spieler, dran: x.dran, anwurf: x.anwurf, letzter: x.letzter });
  const vorher = [...w.vorher, stand(w)].slice(-MERKT);
  const frisch = (x: Dartswert['spieler'], punkte = w.punkte) => x.map((s) => ({ ...s, rest: punkte })) as Dartswert['spieler'];
  switch (befehl.aktion) {
    case 'wurf': {
      const p = befehl.punkte;
      if (!ganz(p, 0, MAX_WURF)) throw new EingabeFehler('Die Punkte einer Aufnahme liegen zwischen 0 und 180.');
      if (UNMOEGLICH.has(p)) throw new EingabeFehler(`${p} Punkte sind mit einer Aufnahme nicht möglich.`);
      const rest = w.spieler[w.dran].rest - p;
      const spieler = w.spieler.map((s) => ({ ...s })) as Dartswert['spieler'];
      const er = spieler[w.dran];
      // Überworfen. Mit Rest 1 geht es auch nicht weiter, denn das letzte Feld muss ein Doppel sein.
      if (rest < 0 || rest === 1) return { ...w, dran: anderer(w.dran), letzter: 0, vorher };
      if (rest > 0) {
        er.rest = rest;
        return { ...w, spieler, dran: anderer(w.dran), letzter: p, vorher };
      }
      er.legs++;
      if (w.legsProSatz && er.legs >= w.legsProSatz) {
        er.saetze++;
        for (const s of spieler) s.legs = 0;
      }
      const anwurf = anderer(w.anwurf);
      return { ...w, spieler: frisch(spieler), dran: anwurf, anwurf, letzter: p, vorher };
    }
    case 'zurueck': {
      const alt = w.vorher.at(-1);
      if (!alt) throw new EingabeFehler('Es gibt nichts mehr zurückzunehmen.');
      return { ...w, ...alt, vorher: w.vorher.slice(0, -1) };
    }
    case 'dran': {
      if (!platz(befehl.spieler)) throw new EingabeFehler('"spieler" muss 0 oder 1 sein.');
      // Vor dem ersten Wurf im Leg legt das auch fest, wer es anfängt.
      const anfang = w.spieler.every((s) => s.rest === w.punkte);
      return { ...w, dran: befehl.spieler, anwurf: anfang ? befehl.spieler : w.anwurf, vorher };
    }
    case 'regeln': {
      const punkte = befehl.punkte ?? w.punkte;
      const legs = befehl.legsProSatz ?? w.legsProSatz;
      if (!ganz(punkte, 101, 1001) || !ganz(legs, 0, 20)) throw new EingabeFehler('Ein Leg beginnt mit 101 bis 1001 Punkten, ein Satz hat höchstens 20 Legs.');
      const anfang = w.spieler.every((s) => s.rest === w.punkte);
      return { ...w, punkte, legsProSatz: legs, spieler: anfang ? frisch(w.spieler, punkte) : w.spieler };
    }
    case 'zuruecksetzen':
      return { ...normalisiereDarts(w.punkte)!, legsProSatz: w.legsProSatz, vorher };
    default:
      throw new EingabeFehler('Diese Aktion kennt der Darts-Spielstand nicht.');
  }
}
