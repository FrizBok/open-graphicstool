// Feldtyp "uhr": Countdown bis zu einer Uhrzeit oder über eine feste Dauer. Reine Logik, die Zeit kommt immer von außen.

import { EingabeFehler } from './fehler.ts';
import type { Felddaten, Uhrwert, Vorlage } from './typen.ts';

const TAG = 24 * 3600 * 1000;
/** So lange gilt eine Uhrzeit nach dem Ablauf noch als "gerade vorbei", danach ist die vom nächsten Tag gemeint. */
const NACHLAUF = 6 * 3600 * 1000;
export const MAX_DAUER = 24 * 3600;

const istObjekt = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** "9:05", "09.05" oder "09:05 Uhr" → "09:05", leer → "", sonst null. */
export function leseUhrzeit(wert: unknown): string | null {
  if (typeof wert !== 'string') return null;
  if (!wert.trim()) return '';
  const m = /^\s*(\d{1,2})\s*[:.]\s*(\d{2})\s*(uhr)?\s*$/i.exec(wert);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return `${m[1]!.padStart(2, '0')}:${m[2]}`;
}

const istDauer = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= MAX_DAUER;

/** Wann diese Uhrzeit das nächste Mal ist (oder bis vor 6 Stunden war), nach der Uhr dieses PCs. */
export function naechsteUhrzeit(uhrzeit: string, jetzt: number): number | null {
  const m = /^(\d\d):(\d\d)$/.exec(uhrzeit);
  if (!m) return null;
  const heute = new Date(jetzt);
  const an = (tag: number) => new Date(heute.getFullYear(), heute.getMonth(), heute.getDate() + tag, Number(m[1]), Number(m[2])).getTime();
  for (const tag of [-1, 0, 1]) if (an(tag) > jetzt - NACHLAUF) return an(tag);
  return jetzt + TAG;
}

/** Text "09:00" = bis zu dieser Uhrzeit, Zahl = Dauer in Sekunden, Objekt = gespeicherter Stand. null = passt nicht. */
export function normalisiereUhr(wert: unknown): Uhrwert | null {
  if (typeof wert === 'number') return istDauer(wert) ? { modus: 'dauer', uhrzeit: '', dauer: wert, ziel: null, rest: wert * 1000 } : null;
  if (typeof wert === 'string') {
    const uhrzeit = leseUhrzeit(wert);
    return uhrzeit === null ? null : { modus: 'uhrzeit', uhrzeit, dauer: 0, ziel: null, rest: 0 };
  }
  if (!istObjekt(wert) || (wert.modus !== 'uhrzeit' && wert.modus !== 'dauer')) return null;
  const uhrzeit = leseUhrzeit(wert.uhrzeit ?? '');
  const dauer = wert.dauer ?? 0;
  if (uhrzeit === null || !istDauer(dauer)) return null;
  const zahl = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  return { modus: wert.modus, uhrzeit, dauer, ziel: zahl(wert.ziel), rest: Math.max(0, zahl(wert.rest) ?? dauer * 1000) };
}

/** Rechnet bei "bis zu einer Uhrzeit" das Ziel neu aus. Nötig vor jedem Einblenden, denn die Grafik kann tagelang vorbereitet sein. */
export function stelleUhr(u: Uhrwert, jetzt: number): Uhrwert {
  return u.modus === 'uhrzeit' ? { ...u, ziel: naechsteUhrzeit(u.uhrzeit, jetzt), rest: 0 } : u;
}

export function stelleUhren(vorlage: Vorlage, daten: Felddaten, jetzt: number): Felddaten {
  const neu = { ...daten };
  for (const f of vorlage.felder) {
    const u = f.typ === 'uhr' ? normalisiereUhr(neu[f.id]) : null;
    if (u) neu[f.id] = stelleUhr(u, jetzt);
  }
  return neu;
}

/** Behält den Stand laufender Uhren bei, wenn ein Formular mit älterem Stand gespeichert wird. Uhren und der Stand beim Darts ändern sich nur über eigene Befehle. */
export function behalteUhren(vorlage: Vorlage, neu: Felddaten, bisher: Felddaten): Felddaten {
  const daten = { ...neu };
  for (const f of vorlage.felder) if ((f.typ === 'uhr' || f.typ === 'spieluhr' || f.typ === 'darts') && bisher[f.id] !== undefined) daten[f.id] = bisher[f.id]!;
  return daten;
}

/**
 * Führt einen Knopfdruck aus: start, anhalten, zuruecksetzen, plus (mit `sekunden`, auch negativ)
 * oder setzen (mit `uhrzeit` oder `dauer`; mit `starten: true` läuft die Dauer sofort los, "ab jetzt 10 Minuten").
 */
export function schalteUhr(u: Uhrwert, befehl: Record<string, unknown>, jetzt: number): Uhrwert {
  switch (befehl.aktion) {
    case 'start': {
      if (u.modus === 'uhrzeit') throw new EingabeFehler('Ein Countdown bis zu einer Uhrzeit läuft von selbst. Zum Starten per Knopf eine Dauer einstellen.');
      if (u.ziel !== null) return u;
      const rest = u.rest > 0 ? u.rest : u.dauer * 1000;
      if (rest <= 0) throw new EingabeFehler('Bitte zuerst eine Dauer einstellen.');
      return { ...u, ziel: jetzt + rest, rest };
    }
    case 'anhalten':
      if (u.modus === 'uhrzeit') throw new EingabeFehler('Ein Countdown bis zu einer Uhrzeit lässt sich nicht anhalten. Ändere die Uhrzeit oder stelle eine Dauer ein.');
      return u.ziel === null ? u : { ...u, ziel: null, rest: Math.max(0, u.ziel - jetzt) };
    case 'zuruecksetzen':
      return u.modus === 'uhrzeit' ? stelleUhr(u, jetzt) : { ...u, ziel: null, rest: u.dauer * 1000 };
    case 'plus': {
      const s = befehl.sekunden;
      if (typeof s !== 'number' || !Number.isFinite(s) || Math.abs(s) > MAX_DAUER) throw new EingabeFehler('"sekunden" muss eine Zahl sein.');
      if (u.modus === 'uhrzeit') {
        if (!u.uhrzeit) throw new EingabeFehler('Bitte zuerst eine Uhrzeit einstellen.');
        const [h, m] = u.uhrzeit.split(':').map(Number) as [number, number];
        const minuten = (((h * 60 + m + Math.round(s / 60)) % 1440) + 1440) % 1440;
        return stelleUhr({ ...u, uhrzeit: `${String(Math.floor(minuten / 60)).padStart(2, '0')}:${String(minuten % 60).padStart(2, '0')}` }, jetzt);
      }
      const hoechstens = MAX_DAUER * 1000;
      // Ist die Zeit schon um, zählt die Verlängerung ab jetzt.
      if (u.ziel !== null) return { ...u, ziel: Math.min(jetzt + hoechstens, Math.max(jetzt, Math.max(u.ziel, jetzt) + s * 1000)) };
      return { ...u, rest: Math.min(hoechstens, Math.max(0, u.rest + s * 1000)) };
    }
    case 'setzen': {
      if ((befehl.uhrzeit === undefined) === (befehl.dauer === undefined)) throw new EingabeFehler('Zum Einstellen entweder eine Uhrzeit oder eine Dauer angeben.');
      const neu = normalisiereUhr(befehl.uhrzeit !== undefined ? String(befehl.uhrzeit) : befehl.dauer);
      if (!neu) throw new EingabeFehler(befehl.uhrzeit !== undefined ? 'Die Uhrzeit muss wie 09:30 aussehen.' : `Die Dauer muss eine Zahl in Sekunden von 0 bis ${MAX_DAUER} sein.`);
      // Die jeweils andere Angabe bleibt gemerkt, damit man hin und her wechseln kann.
      const gestellt = stelleUhr({ ...neu, uhrzeit: neu.modus === 'uhrzeit' ? neu.uhrzeit : u.uhrzeit, dauer: neu.modus === 'dauer' ? neu.dauer : u.dauer }, jetzt);
      return befehl.starten === true && gestellt.modus === 'dauer' ? schalteUhr(gestellt, { aktion: 'start' }, jetzt) : gestellt;
    }
    default:
      throw new EingabeFehler('"aktion" muss start, anhalten, zuruecksetzen, plus oder setzen sein.');
  }
}
