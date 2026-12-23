// Zwei PCs haben nie genau dieselbe Uhrzeit, ohne Internet erst recht nicht. Alles, was als Zeitpunkt gespeichert ist
// (Countdown, MAZ, Standzeit), wird deshalb beim Wechsel auf den anderen PC umgerechnet. Reine Logik.

import type { EbeneZustand, Felddaten } from './typen.ts';

const istObjekt = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** Verschiebt laufende Countdowns und Spieluhren um `ms`. Andere Felder bleiben, wie sie sind. */
export function verschiebeUhren(daten: Felddaten, ms: number): Felddaten {
  return Object.fromEntries(
    Object.entries(daten).map(([feld, w]) => {
      if (typeof w !== 'object' || w === null) return [feld, w];
      if ('abschnitt' in w) return [feld, { ...w, start: typeof w.start === 'number' ? w.start + ms : null, auszeit: w.auszeit ? { ...w.auszeit, ende: w.auszeit.ende + ms } : null }];
      return [feld, 'ziel' in w && typeof w.ziel === 'number' ? { ...w, ziel: w.ziel + ms } : w];
    }),
  );
}

export function verschiebeEbenen(ebenen: EbeneZustand[], ms: number): EbeneZustand[] {
  return ebenen.map((e) => ({
    ...e,
    daten: verschiebeUhren(e.daten, ms),
    seit: e.seit + ms,
    bis: e.bis === null ? null : e.bis + ms,
    maz: e.maz && { ...e.maz, start: e.maz.start === null ? null : e.maz.start + ms },
    ...(e.spot && { spot: { ...e.spot, start: e.spot.start + ms } }),
  }));
}

/** Dasselbe für den Inhalt von ablauf.json. Eine beschädigte Datei bleibt unverändert, damit der Fehler auf beiden PCs gleich aussieht. */
export function verschiebeAblauf(text: string, ms: number): string {
  if (!ms) return text;
  try {
    const wert: unknown = JSON.parse(text);
    if (!istObjekt(wert) || !Array.isArray(wert.eintraege)) return text;
    const eintraege = wert.eintraege.map((e: unknown) => (istObjekt(e) && istObjekt(e.daten) ? { ...e, daten: verschiebeUhren(e.daten as Felddaten, ms) } : e));
    return JSON.stringify({ ...wert, eintraege }, null, 2) + '\n';
  } catch {
    return text;
  }
}
