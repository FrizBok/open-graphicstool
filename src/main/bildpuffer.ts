// Macht aus den Bildern des unsichtbaren Fensters gleichmäßige Bilder für NDI und SDI. Ohne Electron, damit es sich testen lässt.

export interface Bild {
  breite: number;
  hoehe: number;
  daten: Uint8Array;
  /** Wann es aus dem Fenster kam, siehe `uhr()`. */
  zeit?: number;
}

/** Millisekunden, in allen Threads dieselben. */
export const uhr = (): number => Number(process.hrtime.bigint()) / 1e6;

/** Farbe geteilt durch Deckkraft, für jede Kombination vorab berechnet: Index = Deckkraft * 256 + Farbe. */
const TABELLE = new Uint8Array(65536);
for (let a = 1; a < 256; a++) for (let c = 0; c < 256; c++) TABELLE[(a << 8) | c] = Math.min(255, Math.round((c * 255) / a));

/** Chromium liefert Farben schon mit der Deckkraft verrechnet, NDI will sie unverrechnet. Sonst bekommen weiche Kanten einen dunklen Rand. */
export function entmultipliziere(quelle: Uint8Array, ziel: Uint8Array): void {
  const q = new Uint32Array(quelle.buffer, quelle.byteOffset, quelle.byteLength >> 2);
  const z = new Uint32Array(ziel.buffer, ziel.byteOffset, ziel.byteLength >> 2);
  for (let i = 0; i < q.length; i++) {
    const p = q[i]!;
    const a = p >>> 24;
    if (a === 255 || p === 0) z[i] = p;
    else {
      const t = a << 8;
      z[i] = ((a << 24) | (TABELLE[t | ((p >>> 16) & 255)]! << 16) | (TABELLE[t | ((p >>> 8) & 255)]! << 8) | TABELLE[t | (p & 255)]!) >>> 0;
    }
  }
}

export class Bildpuffer {
  #warten: Bild[] = [];
  #jetzt: Bild;
  #vorher: Bild | null = null;
  #frei: Uint8Array[] = [];
  #letztesRoh: Uint8Array | null = null;
  #vorrat: number;
  #verrechnet: boolean;
  /** So lange wartet ein Bild im Mittel der letzten Sekunden, bis es ausgegeben wird, in Millisekunden. Danach richtet sich der Ton. */
  wartezeit = 0;

  /**
   * `vorrat`: So viele Bilder dürfen warten. Mehr macht die Ausgabe träge, weniger lässt sie bei kleinen Schwankungen ruckeln.
   * `wartezeit`: Schätzung, bis die ersten Bilder gemessen sind.
   * `verrechnet`: Farben bleiben mit der Deckkraft verrechnet, wie Chromium sie liefert.
   */
  constructor(breite: number, hoehe: number, { vorrat = 2, verrechnet = false, wartezeit = 0 } = {}) {
    this.wartezeit = wartezeit;
    this.#jetzt = { breite, hoehe, daten: new Uint8Array(breite * hoehe * 4) };
    this.#vorrat = vorrat;
    this.#verrechnet = verrechnet;
  }

  /** Nimmt ein Bild an. Chromium schickt manche doppelt, die zählen nur einmal. */
  nimm(breite: number, hoehe: number, roh: Uint8Array, zeit?: number): void {
    if (roh.byteLength !== breite * hoehe * 4) return;
    if (this.#letztesRoh?.byteLength === roh.byteLength && Buffer.compare(this.#letztesRoh, roh) === 0) return;
    this.#letztesRoh = roh;
    this.#warten.push({ breite, hoehe, daten: this.#verrechnet ? roh : this.#umgerechnet(roh), zeit });
    while (this.#warten.length > this.#vorrat) this.#gibFrei(this.#warten.shift()!);
  }

  #umgerechnet(roh: Uint8Array): Uint8Array {
    let daten: Uint8Array | undefined;
    while ((daten = this.#frei.pop()) && daten.byteLength !== roh.byteLength);
    daten ??= new Uint8Array(roh.byteLength);
    entmultipliziere(roh, daten);
    return daten;
  }

  #gibFrei(b: Bild): void {
    if (!this.#verrechnet) this.#frei.push(b.daten);
  }

  /** Das nächste Bild im Takt. Gibt es kein neues, bleibt das alte stehen. `jetzt`: Wann es zu sehen sein wird, bezogen auf den Ton. */
  naechstes(jetzt?: number): Bild {
    const neu = this.#warten.shift();
    if (neu) {
      // NDI liest das vorige Bild noch, während das neue übergeben wird. Erst das davor ist wirklich frei.
      if (this.#vorher && this.#vorher !== this.#jetzt) this.#gibFrei(this.#vorher);
      this.#vorher = this.#jetzt;
      this.#jetzt = neu;
      if (jetzt && neu.zeit) this.wartezeit += (jetzt - neu.zeit - this.wartezeit) * 0.02;
    }
    return this.#jetzt;
  }

  /** Durchsichtig weiter, zum Beispiel wenn niemand mehr zusieht. Sonst bekäme der nächste Empfänger kurz ein altes Bild. */
  leere(): void {
    this.#letztesRoh = null;
    this.#warten = [{ ...this.#jetzt, daten: new Uint8Array(this.#jetzt.daten.byteLength), zeit: undefined }];
  }
}
