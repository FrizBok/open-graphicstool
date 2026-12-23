// Zustand der Sendung: welche Grafik auf welcher Ebene zu sehen ist.
// Reine Logik ohne Dateien und Netzwerk, damit sie sich gut testen lässt.

import { MAX_EBENE, type EbeneZustand, type Felddaten, type MazStand, type SpotStand } from './typen.ts';
import { EingabeFehler } from './fehler.ts';

export interface SendungsStand {
  produktion: string | null;
  version: number;
  ebenen: EbeneZustand[];
}

type Beobachter = (stand: SendungsStand) => void;

export function pruefeEbene(ebene: unknown): number {
  if (typeof ebene !== 'number' || !Number.isInteger(ebene) || ebene < 1 || ebene > MAX_EBENE) {
    throw new EingabeFehler(`Die Ebene muss eine ganze Zahl von 1 bis ${MAX_EBENE} sein.`);
  }
  return ebene;
}

export class Sendung {
  private produktion: string | null = null;
  private ebenen = new Map<number, EbeneZustand>();
  private version = 0;
  private naechsteInstanz = 1;
  private beobachter = new Set<Beobachter>();
  private readonly uhr: () => number;

  constructor(uhr: () => number = Date.now) {
    this.uhr = uhr;
  }

  stand(): SendungsStand {
    return {
      produktion: this.produktion,
      version: this.version,
      ebenen: [...this.ebenen.values()].sort((a, b) => a.ebene - b.ebene).map((e) => ({ ...e, daten: { ...e.daten } })),
    };
  }

  beobachten(fn: Beobachter): () => void {
    this.beobachter.add(fn);
    return () => this.beobachter.delete(fn);
  }

  private geaendert(): void {
    this.version++;
    const s = this.stand();
    for (const fn of this.beobachter) fn(s);
  }

  aktiveProduktion(): string | null {
    return this.produktion;
  }

  ebene(nr: number): EbeneZustand | undefined {
    const e = this.ebenen.get(nr);
    return e && { ...e, daten: { ...e.daten } };
  }

  /** Wechselt die Produktion. Alles, was auf Sendung ist, verschwindet dabei. */
  setzeProduktion(id: string | null): void {
    if (id === this.produktion) return;
    this.produktion = id;
    this.ebenen.clear();
    this.geaendert();
  }

  /** Übernimmt den Stand eines anderen PCs unverändert. Spätere Einblendungen zählen dahinter weiter. */
  uebernehme(produktion: string | null, ebenen: EbeneZustand[]): void {
    this.produktion = produktion;
    this.ebenen = new Map(ebenen.map((e) => [e.ebene, { ...e, daten: { ...e.daten } }]));
    this.naechsteInstanz = Math.max(this.naechsteInstanz, ...ebenen.map((e) => e.instanz + 1));
    this.geaendert();
  }

  /** Blendet eine Vorlage auf einer Ebene ein. Was dort lief, wird ausgeblendet. */
  zeigen(ebene: number, vorlage: string, daten: Felddaten, vorbereitet?: { eintrag: string; standzeit: number | null } | null, maz: MazStand | null = null, spot: SpotStand | null = null): EbeneZustand {
    pruefeEbene(ebene);
    if (!this.produktion) throw new EingabeFehler('Es ist keine Produktion ausgewählt.');
    const seit = this.uhr();
    const e: EbeneZustand = {
      ebene,
      vorlage,
      daten: { ...daten },
      instanz: this.naechsteInstanz++,
      schritt: 0,
      seit,
      eintrag: vorbereitet?.eintrag ?? null,
      bis: vorbereitet?.standzeit ? seit + vorbereitet.standzeit * 1000 : null,
      maz,
      spot,
    };
    this.ebenen.set(ebene, e);
    this.geaendert();
    return { ...e, daten: { ...e.daten } };
  }

  /** Ändert die Inhalte einer laufenden Grafik, ohne sie neu einzublenden. */
  aktualisieren(ebene: number, daten: Felddaten, maz?: MazStand): void {
    const e = this.ebenen.get(pruefeEbene(ebene));
    if (!e) throw new EingabeFehler(`Auf Ebene ${ebene} läuft gerade keine Grafik.`);
    if (!maz && JSON.stringify(e.daten) === JSON.stringify(daten)) return;
    e.daten = { ...daten };
    if (maz) e.maz = maz;
    this.geaendert();
  }

  /** Startet, hält an oder springt in der laufenden MAZ. */
  setzeMaz(ebene: number, maz: MazStand): void {
    const e = this.ebenen.get(pruefeEbene(ebene));
    if (!e?.maz) throw new EingabeFehler(`Auf Ebene ${ebene} läuft gerade keine MAZ.`);
    e.maz = maz;
    this.geaendert();
  }

  /** Der nächste Eintrag einer Werbeliste, null = die Liste ist leer. */
  setzeSpot(ebene: number, spot: SpotStand | null): void {
    const e = this.ebenen.get(pruefeEbene(ebene));
    if (!e) throw new EingabeFehler(`Auf Ebene ${ebene} läuft gerade keine Grafik.`);
    e.spot = spot;
    this.geaendert();
  }

  /** Schaltet eine mehrstufige Grafik einen Schritt weiter. */
  weiter(ebene: number): void {
    const e = this.ebenen.get(pruefeEbene(ebene));
    if (!e) throw new EingabeFehler(`Auf Ebene ${ebene} läuft gerade keine Grafik.`);
    e.schritt++;
    this.geaendert();
  }

  /** Blendet eine Ebene aus. Ist sie schon leer, passiert nichts. */
  ausblenden(ebene: number): void {
    if (this.ebenen.delete(pruefeEbene(ebene))) this.geaendert();
  }

  /** Blendet eine vorbereitete Grafik aus, egal auf welcher Ebene sie läuft. */
  ausblendenEintrag(id: string): void {
    let weg = false;
    for (const e of [...this.ebenen.values()]) if (e.eintrag === id) weg = this.ebenen.delete(e.ebene) || weg;
    if (weg) this.geaendert();
  }

  /** Blendet alles aus, dessen Standzeit vorbei ist. Gibt den nächsten Zeitpunkt zurück, zu dem etwas ausgeht. */
  abgelaufeneAusblenden(): number | null {
    const jetzt = this.uhr();
    let weg = false;
    let naechster: number | null = null;
    for (const e of [...this.ebenen.values()]) {
      if (e.bis === null) continue;
      if (e.bis <= jetzt) weg = this.ebenen.delete(e.ebene) || weg;
      else naechster = Math.min(naechster ?? Infinity, e.bis);
    }
    if (weg) this.geaendert();
    return naechster;
  }

  allesAus(): void {
    if (this.ebenen.size === 0) return;
    this.ebenen.clear();
    this.geaendert();
  }
}
