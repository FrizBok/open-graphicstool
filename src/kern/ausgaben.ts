// Ausgabewege, die nur das Programm mit Fenstern kann, nicht der reine Server: Bildschirme an der Grafikkarte, NDI und SDI.
// Der Kern reicht die Befehle durch, verteilt den Stand an alle Bedienplätze und merkt sich die Einstellung.

import type { Aufloesung, AusgabenStand, BildArt, SdiWunsch, TonGeraet } from './typen.ts';

export interface AusgabeDienst {
  /** Der Kern läuft: `basis` ist seine Adresse, `gespeichert` der Wert aus der Einstellungsdatei. `geaendert` bei jeder Änderung aufrufen. */
  bereite(basis: string, gespeichert: unknown, geaendert: () => void): void;
  stand(): AusgabenStand;
  /** null schaltet den Bildschirm ab. */
  setzeBildschirm(id: string, art: BildArt | null): void;
  setzeNdi(wunsch: { an?: boolean; rate?: number }): void;
  /** `geraet: null` schaltet SDI ab. */
  setzeSdi(wunsch: Partial<SdiWunsch>): void;
  /** Sucht neu nach SDI-Karten. Das Ergebnis kommt über `geaendert`. */
  sucheSdi(): void;
  /** Größe des Sendebilds, bei jedem Wechsel der Produktion oder ihrer Auflösung. */
  setzeAufloesung(a: Aufloesung): void;
  /** Lautsprecher, HDMI-Töne und Audio-Interfaces an diesem PC. */
  tonGeraete(): Promise<TonGeraet[]>;
  /** Öffnet oder schließt das unsichtbare Fenster, das den Ton der Videos auf dem gewählten Gerät abspielt. */
  setzeTon(an: boolean): void;
  zumSpeichern(): unknown;
}
