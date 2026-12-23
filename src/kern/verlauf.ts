// Rückgängig und Wiederholen: merkt sich, was ein Bedienplatz geändert hat, und nimmt genau das zurück.
// Reine Logik ohne Dateien und Netzwerk.

import type { Eintrag, Liste } from './typen.ts';

interface Kopf {
  /** Kennung des Bedienplatzes. Jeder nimmt nur zurück, was er selbst geändert hat. */
  platz: string;
  produktion: string;
  /** Für den Knopf, zum Beispiel „Dr. Beispiel“ löschen. */
  text: string;
  /** Änderungen mit demselben Schlüssel kurz hintereinander sind ein Schritt, zum Beispiel beim Tippen. Leer = nie. */
  schluessel: string;
  zeit: number;
}
export type NeuerSchritt = Kopf &
  (
    | { art: 'eintraege'; alt: Eintrag[]; neu: Eintrag[] }
    /** null = gab es nicht. */
    | { art: 'liste'; id: string; alt: Liste | null; neu: Liste | null }
    /** In `ablage` liegt der jeweils andere Stand dieser Vorlagen. Fehlt dort ein Ordner, gab es die Vorlage nicht. */
    | { art: 'vorlagen'; ablage: string; ids: string[] }
  );
export type Schritt = NeuerSchritt;

const MAX_SCHRITTE = 50;
const ZUSAMMEN = 5000;

const gleich = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const istObjekt = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** Setzt zurück, was sich von `alt` nach `neu` geändert hat und seitdem gleich geblieben ist. `daten` zählt Feld für Feld. */
function felderZurueck<T extends object>(jetzt: T, alt: T, neu: T): T {
  const [j, a, n] = [jetzt, alt, neu] as unknown as Record<string, unknown>[];
  const ergebnis: Record<string, unknown> = { ...j };
  for (const k of new Set([...Object.keys(a!), ...Object.keys(n!)])) {
    if (gleich(a![k], n![k])) continue;
    if (k === 'daten' && istObjekt(a![k]) && istObjekt(n![k]) && istObjekt(j![k])) ergebnis[k] = felderZurueck(j![k], a![k], n![k]);
    else if (!gleich(j![k], n![k])) continue;
    else if (a![k] === undefined) delete ergebnis[k];
    else ergebnis[k] = a![k];
  }
  return ergebnis as T;
}

/**
 * Nimmt die Änderung von `alt` nach `neu` in `jetzt` zurück. Alles, was danach dazugekommen ist, bleibt: ein Tor, das
 * inzwischen gefallen ist, oder eine Grafik von einem anderen Bedienplatz. Vertauscht man `alt` und `neu`, ist es Wiederholen.
 */
export function kehreUm<T extends { id: string }>(jetzt: T[], alt: T[], neu: T[]): T[] {
  const vorher = new Map(alt.map((x) => [x.id, x]));
  const nachher = new Map(neu.map((x) => [x.id, x]));
  let liste = jetzt
    .filter((x) => vorher.has(x.id) || !nachher.has(x.id))
    .map((x) => {
      const [a, n] = [vorher.get(x.id), nachher.get(x.id)];
      return a && n && a !== n ? felderZurueck(x, a, n) : x;
    });
  alt.forEach((x, i) => {
    if (nachher.has(x.id) || liste.some((y) => y.id === x.id)) return;
    const davor = alt.slice(0, i).findLast((y) => liste.some((z) => z.id === y.id));
    liste.splice(davor ? liste.findIndex((y) => y.id === davor.id) + 1 : 0, 0, x);
  });
  const ordnung = (l: T[]) => l.filter((x) => vorher.has(x.id) && nachher.has(x.id)).map((x) => x.id);
  if (!gleich(ordnung(alt), ordnung(neu))) {
    const bekannt = alt.map((x) => liste.find((y) => y.id === x.id)).filter((x): x is T => !!x);
    liste = liste.map((x) => (vorher.has(x.id) ? bekannt.shift()! : x));
  }
  return liste;
}

export class Verlauf {
  #zurueck: Schritt[] = [];
  #vor: Schritt[] = [];
  #raeumeWeg: (ablage: string) => void;

  /** `raeumeWeg` bekommt die Ablage jedes Schritts, der nicht mehr gebraucht wird. */
  constructor(raeumeWeg: (ablage: string) => void) {
    this.#raeumeWeg = raeumeWeg;
  }

  #vergiss(liste: Schritt[], passt: (s: Schritt) => boolean): Schritt[] {
    for (const s of liste) if (passt(s) && s.art === 'vorlagen') this.#raeumeWeg(s.ablage);
    return liste.filter((s) => !passt(s));
  }

  /** Die Produktion liegt jetzt woanders. Aufgehobene Vorlagen blieben auf dem alten Laufwerk und passen nicht mehr. */
  vergissVorlagen(produktion: string): void {
    const passt = (s: Schritt) => s.produktion === produktion && s.art === 'vorlagen';
    this.#zurueck = this.#vergiss(this.#zurueck, passt);
    this.#vor = this.#vergiss(this.#vor, passt);
  }

  merke(s: NeuerSchritt): void {
    if (s.art !== 'vorlagen' && gleich(s.alt, s.neu)) return;
    this.#vor = this.#vergiss(this.#vor, (x) => x.platz === s.platz);
    const letzter = this.#zurueck.findLast((x) => x.platz === s.platz);
    // Nur wenn dazwischen niemand sonst etwas geändert hat. Sonst nähme ein Schritt auch dessen Änderung zurück.
    if (letzter && s.schluessel && letzter.schluessel === s.schluessel && letzter.art !== 'vorlagen' && s.art !== 'vorlagen' && letzter.neu === s.alt) {
      if (gleich(letzter.alt, s.neu)) {
        this.#zurueck = this.#zurueck.filter((x) => x !== letzter);
        return;
      }
      if (s.zeit - letzter.zeit < ZUSAMMEN) {
        this.#zurueck = this.#zurueck.map((x) => (x === letzter ? ({ ...s, alt: letzter.alt } as Schritt) : x));
        return;
      }
    }
    this.#zurueck.push(s);
    const eigene = this.#zurueck.filter((x) => x.platz === s.platz);
    if (eigene.length > MAX_SCHRITTE) this.#zurueck = this.#vergiss(this.#zurueck, (x) => x === eigene[0]);
  }

  letzter(platz: string, produktion: string, richtung: 'zurueck' | 'vor'): Schritt | null {
    return (richtung === 'zurueck' ? this.#zurueck : this.#vor).findLast((s) => s.platz === platz && s.produktion === produktion) ?? null;
  }

  /** Der Schritt ist zurückgenommen oder wiederholt und wechselt die Seite. */
  verschiebe(s: Schritt): void {
    if (this.#zurueck.includes(s)) {
      this.#zurueck = this.#zurueck.filter((x) => x !== s);
      this.#vor.push(s);
    } else {
      this.#vor = this.#vor.filter((x) => x !== s);
      this.#zurueck.push(s);
    }
  }

  stand(platz: string, produktion: string | null): { zurueck: string | null; vor: string | null } {
    const text = (r: 'zurueck' | 'vor') => (produktion === null ? null : this.letzter(platz, produktion, r)?.text ?? null);
    return { zurueck: text('zurueck'), vor: text('vor') };
  }
}
