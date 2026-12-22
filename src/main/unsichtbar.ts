// Ein unsichtbares Fenster mit der Ausgabeseite. Es liefert jedes neue Bild als Bitmap und den Ton, für NDI und SDI.

import { BrowserWindow } from 'electron';
import path from 'node:path';
import { uhr } from './bildpuffer.ts';

export interface FensterBild {
  breite: number;
  hoehe: number;
  /** Blau, Grün, Rot, Deckkraft. Die Farben sind mit der Deckkraft verrechnet. */
  daten: ArrayBuffer;
  /** Wann es fertig war, siehe `uhr()`. */
  zeit: number;
}

/** Ein kurzes Stück Ton, 48 kHz. */
export interface FensterTon {
  links: Float32Array<ArrayBuffer>;
  rechts: Float32Array<ArrayBuffer>;
}

export function oeffneUnsichtbar(adresse: string, breite: number, hoehe: number, rate: number, ziel: { gefragt: () => boolean; bild: (b: FensterBild) => void; ton: (t: FensterTon) => void }): BrowserWindow {
  const fenster = new BrowserWindow({
    show: false,
    frame: false,
    transparent: true,
    width: breite,
    height: hoehe,
    // Sonst wäre das Bild höchstens so groß wie der Bildschirm des PCs.
    enableLargerThanScreen: true,
    webPreferences: { offscreen: { useSharedTexture: false, deviceScaleFactor: 1 }, contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required', preload: path.join(__dirname, 'ton-bruecke.cjs') },
  });
  fenster.setContentSize(breite, hoehe);
  const inhalt = fenster.webContents;
  inhalt.setFrameRate(rate);
  // Am PC selbst ist dieses Fenster nie zu hören. Die Seite greift den Ton vorher ab.
  inhalt.setAudioMuted(true);
  inhalt.setWindowOpenHandler(() => ({ action: 'deny' }));
  // Bevor die Ausgabeseite steht, zeigt Chromium unter Windows eine weiße Fläche. Die darf nie auf Sendung gehen, und ein
  // weißes Bild kann noch unterwegs sein, wenn die Seite schon fertig ist. Deshalb zeigt die Seite zuerst eine Marke in der
  // Ecke: Bilder kommen der Reihe nach, also ist jedes Bild nach der Marke sicher von der Seite.
  let stand: 'laedt' | 'marke' | 'ohne-marke' | 'bereit' = 'laedt';
  const marke = (an: boolean) =>
    inhalt
      .executeJavaScript(
        an
          ? `{ const m = document.createElement('div'); m.id = 'marke'; m.style.cssText = 'position:fixed;left:0;top:0;width:16px;height:16px;background:#f0f;z-index:2147483647'; document.documentElement.append(m); }`
          : `document.getElementById('marke')?.remove()`,
      )
      .catch(() => {});
  inhalt.on('render-process-gone', () => {
    stand = 'laedt';
    setTimeout(() => !fenster.isDestroyed() && inhalt.reload(), 200);
  });
  inhalt.on('did-finish-load', () => {
    stand = 'marke';
    void marke(true);
  });
  inhalt.on('paint', (_ev, _bereich, bild) => {
    if (stand === 'laedt' || (stand === 'bereit' && !ziel.gefragt())) return;
    const zeit = uhr();
    const { width, height } = bild.getSize();
    const roh = bild.toBitmap();
    if (stand !== 'bereit') {
      const markiert = roh[0]! > 200 && roh[1]! < 60 && roh[2]! > 200 && roh[3]! > 200;
      if (stand === 'marke' && markiert) {
        stand = 'ohne-marke';
        void marke(false);
      }
      if (stand === 'marke' || markiert) return;
      stand = 'bereit';
      if (!ziel.gefragt()) return;
    }
    ziel.bild({ breite: width, hoehe: height, daten: roh.buffer.slice(roh.byteOffset, roh.byteOffset + roh.byteLength) as ArrayBuffer, zeit });
  });
  inhalt.ipc.on('ton', (_ev, links: unknown, rechts: unknown) => {
    if (stand !== 'bereit' || !ziel.gefragt() || !(links instanceof Float32Array) || !(rechts instanceof Float32Array)) return;
    ziel.ton({ links: links.slice(), rechts: rechts.slice() });
  });
  void fenster.loadURL(adresse).catch(() => {});
  return fenster;
}
