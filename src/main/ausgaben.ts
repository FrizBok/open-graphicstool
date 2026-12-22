// Fasst die Ausgabewege des Programms für den Kern zusammen: Bildschirme an der Grafikkarte, NDI, SDI und Ton.

import type { BrowserWindow } from 'electron';
import type { AusgabeDienst } from '../kern/ausgaben.ts';
import type { Aufloesung, AusgabenStand, BildArt, SdiWunsch, TonGeraet } from '../kern/typen.ts';
import { Bildschirme } from './bildschirme.ts';
import { NdiAusgabe } from './ndi/ndi.ts';
import { SdiAusgabe } from './sdi/sdi.ts';
import { TonAusgabe } from './ton.ts';

export class Ausgaben implements AusgabeDienst {
  readonly #bildschirme: Bildschirme;
  readonly #ndi = new NdiAusgabe();
  readonly #sdi = new SdiAusgabe();
  readonly #ton: TonAusgabe;

  constructor(bedienung: () => BrowserWindow | null) {
    this.#bildschirme = new Bildschirme(bedienung);
    this.#ton = new TonAusgabe(bedienung);
  }

  bereite(basis: string, gespeichert: unknown, geaendert: () => void): void {
    const g = (typeof gespeichert === 'object' && gespeichert !== null ? gespeichert : {}) as Record<string, unknown>;
    this.#bildschirme.bereite(basis, g.bildschirme, geaendert);
    this.#ndi.bereite(basis, g.ndi, geaendert);
    this.#sdi.bereite(basis, g.sdi, geaendert);
    this.#ton.bereite(basis);
  }
  /** Erst aufrufen, wenn die Bedienoberfläche offen ist. */
  starte(): void {
    this.#bildschirme.starte();
    this.#ndi.starte();
    this.#sdi.starte();
    this.#ton.starte();
  }
  async stoppe(): Promise<void> {
    this.#bildschirme.stoppe();
    this.#ton.stoppe();
    await Promise.all([this.#ndi.stoppe(), this.#sdi.stoppe()]);
  }

  stand(): AusgabenStand {
    return { bildschirme: this.#bildschirme.stand(), ndi: this.#ndi.stand(), sdi: this.#sdi.stand() };
  }
  zumSpeichern() {
    return { bildschirme: this.#bildschirme.zumSpeichern(), ndi: this.#ndi.zumSpeichern(), sdi: this.#sdi.zumSpeichern() };
  }
  setzeBildschirm(id: string, art: BildArt | null): void {
    this.#bildschirme.setze(id, art);
  }
  setzeNdi(wunsch: { an?: boolean; rate?: number }): void {
    this.#ndi.setze(wunsch);
  }
  setzeSdi(wunsch: Partial<SdiWunsch>): void {
    this.#sdi.setze(wunsch);
  }
  sucheSdi(): void {
    this.#sdi.suche();
  }
  setzeAufloesung(a: Aufloesung): void {
    this.#ndi.setzeAufloesung(a);
  }
  tonGeraete(): Promise<TonGeraet[]> {
    return this.#ton.geraete();
  }
  setzeTon(an: boolean): void {
    this.#ton.setze(an);
  }
}
