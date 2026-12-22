// SDI-Ausgabe über eine DeckLink-Karte. Die Ausgabeseite läuft in einem unsichtbaren Fenster, jedes Bild davon geht an den
// SDI-Thread. Bild und Maske kommen aus demselben Bild, deshalb passen sie auf den beiden Anschlüssen immer genau zueinander.

import type { BrowserWindow } from 'electron';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { SDI_ARTEN, SDI_FORMATE, type SdiGeraet, type SdiStand, type SdiWunsch } from '../../kern/typen.ts';
import { oeffneUnsichtbar } from '../unsichtbar.ts';
import type { AnSdi, SdiAuftrag, VonSdi } from './worker.ts';

/** Nach einem Fehler versucht es das Programm von selbst wieder, zum Beispiel bis ein anderes Programm die Karte freigibt. */
const NOCHMAL = 3000;

interface Lauf {
  wunsch: string;
  fenster: BrowserWindow;
  worker: Worker;
  beendet: Promise<void>;
}

const starte = (auftrag: SdiAuftrag) => new Worker(path.join(__dirname, 'sdi-worker.cjs'), { workerData: auftrag });
const fehlertext = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class SdiAusgabe {
  #basis = '';
  #offen = false;
  #wunsch: SdiWunsch = { geraet: null, art: 'bildmaske', format: '1080p50' };
  #name = '';
  #installiert: boolean | null = null;
  #geraete: SdiGeraet[] = [];
  #sucht = false;
  #laeuft = false;
  #fehler: string | null = null;
  #lauf: Lauf | null = null;
  #nochmal: ReturnType<typeof setTimeout> | undefined;
  #schlange: Promise<void> = Promise.resolve();
  #geaendert: () => void = () => {};

  bereite(basis: string, gespeichert: unknown, geaendert: () => void): void {
    const g = (typeof gespeichert === 'object' && gespeichert !== null ? gespeichert : {}) as Record<string, unknown>;
    this.#basis = basis;
    this.#wunsch = {
      geraet: typeof g.geraet === 'string' ? g.geraet : null,
      art: SDI_ARTEN.find((a) => a.art === g.art)?.art ?? 'bildmaske',
      format: SDI_FORMATE.find((f) => f.format === g.format)?.format ?? '1080p50',
    };
    this.#name = typeof g.name === 'string' ? g.name : '';
    this.#geaendert = geaendert;
  }

  starte(): void {
    this.#offen = true;
    this.suche();
    this.#gleicheAb();
  }

  stoppe(): Promise<void> {
    this.#offen = false;
    this.#gleicheAb();
    return this.#schlange;
  }

  stand(): SdiStand {
    return { ...this.#wunsch, name: this.#name, installiert: this.#installiert, geraete: this.#geraete, laeuft: this.#laeuft, fehler: this.#fehler };
  }

  zumSpeichern() {
    return { ...this.#wunsch, name: this.#name };
  }

  setze(wunsch: Partial<SdiWunsch>): void {
    this.#wunsch = { ...this.#wunsch, ...wunsch };
    this.#name = this.#geraete.find((g) => g.id === this.#wunsch.geraet)?.name ?? (this.#wunsch.geraet ? this.#name : '');
    this.#fehler = null;
    this.#gleicheAb();
    this.#geaendert();
  }

  /** Sucht in einem eigenen Thread, damit ein langsamer Treiber die Bedienung nicht anhält. */
  suche(): void {
    if (this.#sucht) return;
    this.#sucht = true;
    const worker = starte({ art: 'suche' });
    const fertig = (installiert: boolean, geraete: SdiGeraet[]) => {
      this.#installiert = installiert;
      this.#geraete = geraete;
      this.#geaendert();
    };
    worker.on('message', (n: VonSdi) => {
      if (n.art === 'geraete') return fertig(n.installiert, n.geraete);
      if (n.art === 'fehler') console.error('SDI-Suche:', n.text);
      fertig(false, []);
    });
    worker.on('error', (e) => {
      console.error('SDI-Suche:', fehlertext(e));
      fertig(false, []);
    });
    worker.once('exit', () => (this.#sucht = false));
  }

  /** Startet und stoppt nacheinander: Die Karte nimmt immer nur eine Ausgabe an. */
  #gleicheAb(): void {
    clearTimeout(this.#nochmal);
    this.#schlange = this.#schlange
      .then(async () => {
        const soll = this.#offen && this.#wunsch.geraet !== null && !this.#fehler;
        if (this.#lauf && (!soll || this.#lauf.wunsch !== JSON.stringify(this.#wunsch))) await this.#beende(this.#lauf);
        if (soll && !this.#lauf) this.#beginne(this.#wunsch, this.#wunsch.geraet!);
      })
      .catch((e: unknown) => this.#scheitert(fehlertext(e)));
  }

  #beginne(wunsch: SdiWunsch, geraet: string): void {
    const { breite, hoehe, rate } = SDI_FORMATE.find((f) => f.format === wunsch.format)!;
    const mitMaske = wunsch.art === 'bildmaske';
    const worker = starte({ art: 'ausgabe', geraet, format: wunsch.format, mitMaske });
    // Weicht die Auflösung der Produktion ab, passt die Ausgabeseite das Bild selbst in das SDI-Format ein.
    const fenster = oeffneUnsichtbar(`${this.#basis}/ausgabe?fenster=${mitMaske ? 'durchsichtig' : wunsch.art}&ton=sdi`, breite, hoehe, rate, {
      gefragt: () => this.#lauf === lauf,
      bild: (b) => worker.postMessage(b satisfies AnSdi, [b.daten]),
      ton: (t) => worker.postMessage(t satisfies AnSdi, [t.links.buffer, t.rechts.buffer]),
    });
    const lauf: Lauf = { wunsch: JSON.stringify(wunsch), fenster, worker, beendet: new Promise((ok) => worker.once('exit', () => ok())) };
    this.#lauf = lauf;
    worker.on('message', (n: VonSdi) => {
      if (this.#lauf !== lauf) return;
      if (n.art === 'fehler') return this.#scheitert(n.text);
      this.#laeuft = true;
      this.#fehler = null;
      this.#geaendert();
    });
    worker.on('error', (e) => this.#lauf === lauf && this.#scheitert(fehlertext(e)));
  }

  async #beende(lauf: Lauf): Promise<void> {
    this.#lauf = null;
    this.#laeuft = false;
    if (!lauf.fenster.isDestroyed()) lauf.fenster.destroy();
    lauf.worker.postMessage('stopp' satisfies AnSdi);
    await lauf.beendet;
  }

  #scheitert(text: string): void {
    console.error('SDI:', text);
    this.#fehler = text;
    this.#gleicheAb();
    this.#geaendert();
    if (!this.#offen) return;
    this.#nochmal = setTimeout(() => {
      // Die Meldung bleibt stehen, bis es wieder läuft. Sonst würde sie alle paar Sekunden blinken.
      this.#schlange = this.#schlange.then(() => {
        if (this.#offen && this.#wunsch.geraet !== null && !this.#lauf) this.#beginne(this.#wunsch, this.#wunsch.geraet);
      });
    }, NOCHMAL);
  }
}
