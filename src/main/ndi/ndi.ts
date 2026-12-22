// NDI-Ausgabe: Die Ausgabeseite läuft in einem unsichtbaren Fenster. Jedes Bild davon geht mit Transparenz an den NDI-Thread.

import type { BrowserWindow } from 'electron';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { NDI_RATEN, STANDARD_AUFLOESUNG, type Aufloesung, type NdiStand } from '../../kern/typen.ts';
import { oeffneUnsichtbar } from '../unsichtbar.ts';
import { findeNdi } from './bibliothek.ts';
import type { AnWorker, NdiStart, VomWorker } from './worker.ts';

const NAME = 'Grafiktool';

interface Lauf {
  rate: number;
  fenster: BrowserWindow;
  worker: Worker;
  beendet: Promise<void>;
}

export class NdiAusgabe {
  #basis = '';
  #offen = false;
  #an = false;
  #rate = 50;
  #aufloesung: Aufloesung = STANDARD_AUFLOESUNG;
  #empfaenger = 0;
  #fehler: string | null = null;
  #lauf: Lauf | null = null;
  #schlange: Promise<void> = Promise.resolve();
  #geaendert: () => void = () => {};

  bereite(basis: string, gespeichert: unknown, geaendert: () => void): void {
    const g = (typeof gespeichert === 'object' && gespeichert !== null ? gespeichert : {}) as Record<string, unknown>;
    this.#basis = basis;
    this.#an = g.an === true;
    this.#rate = NDI_RATEN.find((r) => r === g.rate) ?? 50;
    this.#geaendert = geaendert;
  }

  starte(): void {
    this.#offen = true;
    this.#gleicheAb();
  }

  stoppe(): Promise<void> {
    this.#offen = false;
    this.#gleicheAb();
    return this.#schlange;
  }

  stand(): NdiStand {
    return { an: this.#an, rate: this.#rate, name: NAME, installiert: findeNdi() !== null, empfaenger: this.#empfaenger, fehler: this.#fehler };
  }

  zumSpeichern() {
    return { an: this.#an, rate: this.#rate };
  }

  setze(wunsch: { an?: boolean; rate?: number }): void {
    this.#an = wunsch.an ?? this.#an;
    this.#rate = wunsch.rate ?? this.#rate;
    this.#fehler = null;
    this.#gleicheAb();
    this.#geaendert();
  }

  setzeAufloesung(a: Aufloesung): void {
    if (a.breite === this.#aufloesung.breite && a.hoehe === this.#aufloesung.hoehe) return;
    this.#aufloesung = a;
    if (this.#lauf && !this.#lauf.fenster.isDestroyed()) this.#lauf.fenster.setContentSize(a.breite, a.hoehe);
  }

  /** Startet und stoppt nacheinander, damit nie zwei Quellen mit demselben Namen senden. */
  #gleicheAb(): void {
    this.#schlange = this.#schlange
      .then(async () => {
        const soll = this.#offen && this.#an && !this.#fehler;
        if (this.#lauf && (!soll || this.#lauf.rate !== this.#rate)) await this.#beende(this.#lauf);
        const bibliothek = soll && !this.#lauf ? findeNdi() : null;
        if (bibliothek) this.#beginne(bibliothek);
      })
      .catch((e: unknown) => this.#scheitert(e instanceof Error ? e.message : String(e)));
  }

  #beginne(bibliothek: string): void {
    const { breite, hoehe } = this.#aufloesung;
    const start: NdiStart = { bibliothek, name: NAME, rate: this.#rate, breite, hoehe };
    const worker = new Worker(path.join(__dirname, 'ndi-worker.cjs'), { workerData: start });
    const fenster = oeffneUnsichtbar(`${this.#basis}/ausgabe?fenster=durchsichtig&ton=ndi`, breite, hoehe, this.#rate, {
      // Ohne Empfänger spart sich der PC die Arbeit.
      gefragt: () => !!this.#empfaenger && this.#lauf === lauf,
      bild: (b) => worker.postMessage(b satisfies AnWorker, [b.daten]),
      ton: (t) => worker.postMessage(t satisfies AnWorker, [t.links.buffer, t.rechts.buffer]),
    });
    const lauf: Lauf = { rate: this.#rate, fenster, worker, beendet: new Promise((ok) => worker.once('exit', () => ok())) };
    this.#lauf = lauf;
    worker.on('message', (n: VomWorker) => {
      if (this.#lauf !== lauf) return;
      if (n.art === 'fehler') return this.#scheitert(n.text);
      this.#empfaenger = n.anzahl;
      if (n.anzahl) fenster.webContents.invalidate();
      this.#geaendert();
    });
    worker.on('error', (e) => this.#lauf === lauf && this.#scheitert(e instanceof Error ? e.message : String(e)));
  }

  async #beende(lauf: Lauf): Promise<void> {
    this.#lauf = null;
    this.#empfaenger = 0;
    if (!lauf.fenster.isDestroyed()) lauf.fenster.destroy();
    lauf.worker.postMessage('stopp' satisfies AnWorker);
    await lauf.beendet;
  }

  #scheitert(text: string): void {
    console.error('NDI:', text);
    this.#fehler = text;
    this.#gleicheAb();
    this.#geaendert();
  }
}
