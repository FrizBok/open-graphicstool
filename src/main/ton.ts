// Ton der Videos auf einem Gerät am Grafik-PC: Lautsprecher, Klinke, Audio-Interface oder HDMI.
// Ein unsichtbares Fenster zeigt dafür dieselbe Ausgabeseite wie OBS, nur ohne Bild. Es spielt nie auf einem anderen
// Gerät als dem gewählten, siehe src/ausgabe/ton.ts.

import { BrowserWindow } from 'electron';
import type { TonGeraet } from '../kern/typen.ts';

const LISTE = `navigator.mediaDevices.enumerateDevices().then((l) => l.filter((d) => d.kind === 'audiooutput').map((d) => ({ id: d.deviceId, name: d.label })))`;

export class TonAusgabe {
  readonly #bedienung: () => BrowserWindow | null;
  #basis = '';
  #an = false;
  #offen = false;
  #fenster: BrowserWindow | null = null;

  constructor(bedienung: () => BrowserWindow | null) {
    this.#bedienung = bedienung;
  }

  bereite(basis: string): void {
    this.#basis = basis;
  }
  /** Erst aufrufen, wenn die Bedienoberfläche offen ist. */
  starte(): void {
    this.#offen = true;
    this.#gleicheAb();
  }
  stoppe(): void {
    this.#offen = false;
    this.#gleicheAb();
  }
  setze(an: boolean): void {
    this.#an = an;
    this.#gleicheAb();
  }

  async geraete(): Promise<TonGeraet[]> {
    const f = this.#bedienung();
    if (!f || f.isDestroyed()) return [];
    const liste = (await f.webContents.executeJavaScript(LISTE)) as TonGeraet[];
    // „communications“ ist unter Windows nur ein zweiter Name für ein Gerät, das schon in der Liste steht.
    return liste.filter((g) => g.id && g.id !== 'communications').map((g) => (g.id === 'default' ? { id: g.id, name: 'Standardgerät des PCs' } : g));
  }

  #gleicheAb(): void {
    const soll = this.#an && this.#offen;
    if (!soll) {
      if (this.#fenster && !this.#fenster.isDestroyed()) this.#fenster.destroy();
      this.#fenster = null;
      return;
    }
    if (this.#fenster && !this.#fenster.isDestroyed()) return;
    const f = new BrowserWindow({
      show: false,
      width: 320,
      height: 180,
      skipTaskbar: true,
      focusable: false,
      title: 'Grafiktool Ton',
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' },
    });
    f.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    f.webContents.on('render-process-gone', () => setTimeout(() => !f.isDestroyed() && f.webContents.reload(), 200));
    void f.loadURL(`${this.#basis}/ausgabe?fenster=ton`).catch(() => {});
    this.#fenster = f;
  }
}
