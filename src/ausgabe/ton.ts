// Entscheidet für jedes Video und jeden Ton in einer Ausgabeseite, ob er zu hören ist. Vorlagen kümmern sich nicht darum.
//
// Regel: Zu hören ist nur, was im Fenster „Produktion und Ausgabe“ unter „Ton“ gewählt ist.
//   Seite in OBS oder vMix (/ausgabe)    → wenn „OBS und vMix“ an ist
//   unsichtbares Tonfenster (?fenster=ton) → auf dem gewählten Gerät
//   unsichtbare Fenster für NDI und SDI    → wenn NDI oder SDI an ist, siehe abgriff.ts
//   Vorschau, Bildschirme, Maske           → nie

import { MAX_PEGEL, type TonWunsch } from '../kern/typen.ts';
import { Abgriff } from './abgriff.ts';
import { Messer, type Werte } from './messer.ts';

export type TonSeite = 'stumm' | 'obs' | 'geraet' | 'ndi' | 'sdi';
type MitGeraet = HTMLMediaElement & { setSinkId?: (id: string) => Promise<void> };

/** So oft geht die gemessene Lautstärke an die Bedienung. */
const TAKT = 100;

export class Tonregie {
  readonly #seite: TonSeite;
  readonly #sende: (n: object) => void;
  #ton: TonWunsch = { obs: true, geraet: null, ndi: false, sdi: false };
  /** Kennung, unter der dieser Browser das gewählte Gerät kennt. null = nicht da. */
  #geraet: string | null = null;
  #medien = new Set<HTMLMediaElement>();
  /** Elemente, die diese Regel stummgeschaltet hat und nicht die Vorlage selbst. */
  #erzwungen = new WeakSet<HTMLMediaElement>();
  #messer: Messer | null = null;
  #abgriff: Abgriff | null = null;

  constructor(seite: TonSeite, sende: (n: object) => void, gibTon?: (links: Float32Array, rechts: Float32Array) => void) {
    this.#seite = seite;
    this.#sende = sende;
    if (seite === 'stumm') return;
    if (gibTon && (seite === 'ndi' || seite === 'sdi')) this.#abgriff = new Abgriff(gibTon);
    else this.#messer = new Messer();
    setInterval(() => this.#messe(), TAKT);
    if (seite === 'geraet') navigator.mediaDevices?.addEventListener('devicechange', () => void this.#sucheGeraet());
  }

  setze(ton: TonWunsch): void {
    const neu = JSON.stringify(ton.geraet) !== JSON.stringify(this.#ton.geraet);
    // Dasselbe Gerät bleibt dasselbe Objekt, daran erkennt eine laufende Suche, ob sie noch gilt.
    this.#ton = neu ? ton : { ...ton, geraet: this.#ton.geraet };
    if (this.#seite === 'geraet' && neu) void this.#sucheGeraet();
    else this.#alle();
  }

  /** Nach dem (Neu-)Verbinden sagen, ob das Gerät spielt. */
  melde(): void {
    if (this.#seite === 'geraet' && this.#ton.geraet) this.#sende({ art: 'ton', fehler: this.#geraet === null ? `„${this.#ton.geraet.name}“ ist nicht angeschlossen.` : '' });
  }

  /** Übernimmt alle Videos und Töne einer Vorlage, auch solche, die erst später entstehen. */
  haenge(fenster: Window): void {
    const { prototype } = (fenster as Window & typeof globalThis).HTMLMediaElement;
    const regie = this;
    const play = prototype.play;
    // Vor dem ersten Ton, sonst wäre ein kurzer Knacks zu hören.
    prototype.play = function (this: HTMLMediaElement) {
      regie.#medien.add(this);
      regie.#wende(this);
      return play.call(this);
    };
    const nimm = (e: Event) => {
      const el = e.target as HTMLMediaElement;
      this.#medien.add(el);
      this.#wende(el);
    };
    fenster.document.addEventListener('play', nimm, true);
    fenster.document.addEventListener('volumechange', nimm, true);
  }

  #alle(): void {
    for (const el of this.#medien) {
      if (el.ownerDocument.defaultView) this.#wende(el);
      else {
        // Die Grafik ist weg.
        this.#medien.delete(el);
        this.#abgriff?.lasse(el);
      }
    }
  }

  #istLaut(): boolean {
    if (this.#seite === 'stumm') return false;
    return this.#seite === 'geraet' ? this.#geraet !== null : this.#ton[this.#seite];
  }

  #wende(el: MitGeraet): void {
    this.#stelle(el);
    this.#abgriff?.nimm(el);
  }

  #stelle(el: MitGeraet): void {
    const laut = this.#istLaut();
    if (!laut) {
      if (el.muted) return;
      this.#erzwungen.add(el);
      el.muted = true;
      return;
    }
    if (this.#seite === 'geraet' && el.setSinkId && (el as { sinkId?: string }).sinkId !== this.#geraet) {
      void el.setSinkId(this.#geraet!).catch(() => this.#sende({ art: 'ton', fehler: `„${this.#ton.geraet?.name}“ lässt sich gerade nicht benutzen.` }));
    }
    if (this.#erzwungen.delete(el)) el.muted = false;
  }

  /** Kennungen von Geräten können sich ändern, zum Beispiel an einem anderen USB-Anschluss. Dann zählt der Name. */
  async #sucheGeraet(): Promise<void> {
    const wunsch = this.#ton.geraet;
    const da = (await navigator.mediaDevices?.enumerateDevices().catch(() => []))?.filter((d) => d.kind === 'audiooutput') ?? [];
    if (wunsch !== this.#ton.geraet) return;
    const treffer = wunsch && (da.find((d) => d.deviceId === wunsch.id) ?? da.find((d) => d.label === wunsch.name));
    this.#geraet = treffer ? (treffer.deviceId === 'default' ? '' : treffer.deviceId) : null;
    this.melde();
    this.#alle();
  }

  #messe(): void {
    let summe: Werte | null = null;
    for (const el of this.#medien) {
      if (el.paused || el.muted || !el.ownerDocument.defaultView) continue;
      if (!this.#messer) {
        // Der Abgriff misst alles zusammen, mit Lautstärke.
        summe = this.#abgriff!.spitzen();
        break;
      }
      const w = this.#messer.spitzen(el);
      summe = [0, 1].map((i) => Math.max(summe?.[i] ?? 0, w[i]! * el.volume)) as Werte;
    }
    if (summe) this.#sende({ art: 'pegel', weg: this.#seite, werte: summe.map((w) => Math.min(MAX_PEGEL, Math.round(w * 10000) / 10000)) });
  }
}
