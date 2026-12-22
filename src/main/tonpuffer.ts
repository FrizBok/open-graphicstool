// Gleicht den Ton aus dem unsichtbaren Fenster an den Takt von NDI oder SDI an. Ohne Electron, damit es sich testen lässt.
//
// Der Ton kommt in kleinen Stücken im Takt des PCs an, die Karte holt ihn Bild für Bild in ihrem eigenen Takt ab. Die beiden
// Uhren gehen nie ganz gleich, in einer langen MAZ kämen Bild und Ton auseinander. Deshalb liest der Puffer unhörbar
// schneller oder langsamer, sobald sein Vorrat vom Sollwert abweicht.

export const TON_RATE = 48000;

const PLATZ = TON_RATE;
/** Ab hier lohnt kein sanftes Angleichen mehr, zum Beispiel nach einem Hänger. */
const SPRUNG = TON_RATE * 0.1;
/** Kleinere Abweichungen sind nur das Schwanken der Ankunft. */
const RUHIG = TON_RATE * 0.005;
/** Höchstens 0,2 % schneller oder langsamer, das hört niemand. */
const GRENZE = 0.002;

export class Tonpuffer {
  #spuren = [new Float32Array(PLATZ), new Float32Array(PLATZ)] as const;
  #geschrieben = 0;
  #gelesen = 0;
  #laeuft = false;
  #mittel = 0;
  #gleichtAn = false;
  /** So viele Werte liegen beim Abholen bereit. Er bestimmt, wie weit der Ton hinter seiner Ankunft liegt, und darf sich ändern. */
  vorrat: number;

  constructor(vorrat: number) {
    this.vorrat = vorrat;
  }

  get wartend(): number {
    return this.#geschrieben - this.#gelesen;
  }

  nimm(links: Float32Array, rechts: Float32Array): void {
    const anzahl = Math.min(links.length, rechts.length, PLATZ);
    for (let i = 0; i < anzahl; i++) {
      const platz = (this.#geschrieben + i) % PLATZ;
      this.#spuren[0][platz] = links[i]!;
      this.#spuren[1][platz] = rechts[i]!;
    }
    this.#geschrieben += anzahl;
  }

  /** Die nächsten Werte, links und rechts. Stille, solange nicht genug da ist. */
  hole(anzahl: number): [Float32Array, Float32Array] {
    const raus: [Float32Array, Float32Array] = [new Float32Array(anzahl), new Float32Array(anzahl)];
    let da = this.wartend;
    if (!this.#laeuft && da < this.vorrat) return raus;
    if (!this.#laeuft || Math.abs(da - this.vorrat) > SPRUNG) {
      this.#laeuft = true;
      this.#gleichtAn = false;
      this.#gelesen = Math.max(0, this.#geschrieben - this.vorrat);
      da = this.#mittel = this.#geschrieben - this.#gelesen;
    }
    this.#mittel += (da - this.#mittel) * 0.05;
    const abweichung = this.#mittel - this.vorrat;
    if (Math.abs(abweichung) > RUHIG) this.#gleichtAn = true;
    let schritt = this.#gleichtAn ? 1 + Math.max(-GRENZE, Math.min(GRENZE, abweichung / TON_RATE)) : 1;
    if (this.#gleichtAn && Math.abs(abweichung) < RUHIG / 5) {
      // Fertig. Dieses Stück endet noch genau auf einem ganzen Wert, ab dann geht wieder jeder Wert unverändert durch.
      this.#gleichtAn = false;
      schritt = (Math.round(this.#gelesen + anzahl) - this.#gelesen) / anzahl;
    }
    if (da < anzahl * schritt + 3) {
      // Es kommt nichts mehr nach, zum Beispiel weil der PC hängt. Neu ansammeln, sonst wäre es bei jedem Bild knapp.
      this.#laeuft = false;
      return raus;
    }
    for (const nr of [0, 1] as const) this.#lies(this.#spuren[nr], raus[nr], schritt);
    this.#gelesen += anzahl * schritt;
    if (!this.#gleichtAn) this.#gelesen = Math.round(this.#gelesen);
    return raus;
  }

  leere(): void {
    this.#gelesen = this.#geschrieben;
    this.#laeuft = false;
  }

  #lies(spur: Float32Array, ziel: Float32Array, schritt: number): void {
    for (let i = 0; i < ziel.length; i++) {
      const stelle = this.#gelesen + i * schritt;
      const ganz = Math.floor(stelle);
      const t = stelle - ganz;
      const b = spur[ganz % PLATZ]!;
      if (t === 0) {
        ziel[i] = b;
        continue;
      }
      // Kurve durch vier Werte (Catmull-Rom). Eine Gerade zwischen zweien würde die Höhen dämpfen.
      const a = spur[(ganz + PLATZ - 1) % PLATZ]!;
      const c = spur[(ganz + 1) % PLATZ]!;
      const d = spur[(ganz + 2) % PLATZ]!;
      ziel[i] = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
    }
  }
}

/**
 * Vorrat, mit dem Bild und Ton zusammenpassen: Der Ton kommt vor seinem Bild aus dem Fenster, und das Bild wartet danach noch
 * `wartezeit` Millisekunden, bis es an der Reihe ist. Der Vorsprung war gemessen im Mittel 25 bis 65 ms, je nach Bildrate und
 * Auslastung. Im Zweifel lieber etwas zu spät, zu früher Ton fällt viel eher auf.
 */
export const tonVorrat = (wartezeit: number) => Math.round((TON_RATE / 1000) * (60 + wartezeit));
