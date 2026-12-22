// Welcher angeschlossene Bildschirm ist der gemerkte? Reine Logik ohne Electron, damit sie sich testen lässt.

import { BILD_ARTEN, type BildArt, type BildschirmWunsch } from '../kern/typen.ts';

export interface Angeschlossen {
  id: string;
  name: string;
}

/** Liest die gespeicherten Bildschirme. Unlesbares fällt weg, je Bildschirm bleibt höchstens ein Eintrag. */
export function leseWuensche(roh: unknown): BildschirmWunsch[] {
  const liste: BildschirmWunsch[] = [];
  for (const x of Array.isArray(roh) ? (roh as unknown[]) : []) {
    const w = (typeof x === 'object' && x !== null ? x : {}) as Record<string, unknown>;
    if (typeof w.id !== 'string' || !w.id || typeof w.name !== 'string' || !istBildArt(w.art) || liste.some((y) => y.id === w.id)) continue;
    liste.push({ id: w.id, name: w.name, art: w.art });
  }
  return liste;
}

export const istBildArt = (x: unknown): x is BildArt => BILD_ARTEN.some((a) => a.art === x);

/**
 * Ordnet jedem gemerkten Bildschirm einen angeschlossenen zu. Die Kennung kann sich ändern, wenn ein Kabel in einer
 * anderen Buchse steckt, dann zählt der Name. Im Zweifel bleibt ein Wunsch offen: Lieber kein Bild als eins auf dem falschen Bildschirm.
 */
export function ordneZu(wuensche: BildschirmWunsch[], da: Angeschlossen[]): Map<BildschirmWunsch, Angeschlossen> {
  const ergebnis = new Map<BildschirmWunsch, Angeschlossen>();
  const frei = new Set(da);
  const nimm = (w: BildschirmWunsch, b: Angeschlossen | undefined) => {
    if (!b) return;
    ergebnis.set(w, b);
    frei.delete(b);
  };
  for (const w of wuensche) nimm(w, da.find((b) => b.id === w.id && b.name === w.name));
  for (const w of wuensche) {
    if (ergebnis.has(w) || !w.name) continue;
    const gleiche = [...frei].filter((b) => b.name === w.name);
    const offene = wuensche.filter((x) => !ergebnis.has(x) && x.name === w.name);
    if (gleiche.length === 1 && offene.length === 1) nimm(w, gleiche[0]);
  }
  return ergebnis;
}
