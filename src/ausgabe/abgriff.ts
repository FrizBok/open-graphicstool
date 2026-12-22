// Greift den Ton der Videos ab, damit ihn das Programm über NDI oder SDI schicken kann. Nur im unsichtbaren Fenster dafür.
// Das Fenster selbst ist vom Programm stummgeschaltet, hier kommt der Ton trotzdem an.
// Chromium gibt den Ton eines Videos nur an den letzten captureStream() weiter. Deshalb misst hier nicht messer.ts mit.

import type { Werte } from './messer.ts';

type MitStrom = HTMLMediaElement & { captureStream(): MediaStream };

const RATE = 48000;
/** So viele Werte gehen auf einmal ans Programm, 10 ms. */
const STUECK = 480;

const SAMMLER = `registerProcessor('sammler', class extends AudioWorkletProcessor {
  n = 0; l = new Float32Array(${STUECK}); r = new Float32Array(${STUECK});
  process([e]) {
    for (let i = 0; i < 128; i++) {
      this.l[this.n] = e[0] ? e[0][i] : 0;
      this.r[this.n] = e[1] ? e[1][i] : this.l[this.n];
      if (++this.n < ${STUECK}) continue;
      this.port.postMessage([this.l, this.r]);
      this.n = 0;
    }
    return true;
  }
});`;

export class Abgriff {
  #ctx = new AudioContext({ sampleRate: RATE, sinkId: { type: 'none' } } as AudioContextOptions);
  #summe = this.#ctx.createGain();
  #quellen = new Map<HTMLMediaElement, { regler: GainNode; verbinde: () => void }>();
  #spitzen: Werte = [0, 0];

  constructor(gib: (links: Float32Array, rechts: Float32Array) => void) {
    const misstMit = (...seiten: [Float32Array, Float32Array]) => {
      seiten.forEach((werte, i) => (this.#spitzen[i] = werte.reduce((s, w) => Math.max(s, Math.abs(w)), this.#spitzen[i]!)));
      gib(...seiten);
    };
    void this.#beginne(misstMit).catch((e: unknown) => console.error('Ton für NDI und SDI:', e));
  }

  async #beginne(gib: (links: Float32Array, rechts: Float32Array) => void): Promise<void> {
    const adresse = URL.createObjectURL(new Blob([SAMMLER], { type: 'text/javascript' }));
    await this.#ctx.audioWorklet.addModule(adresse);
    URL.revokeObjectURL(adresse);
    const sammler = new AudioWorkletNode(this.#ctx, 'sammler', { channelCount: 2, channelCountMode: 'explicit' });
    sammler.port.onmessage = (e: MessageEvent<[Float32Array, Float32Array]>) => gib(...e.data);
    this.#summe.connect(sammler).connect(this.#ctx.destination);
    await this.#ctx.resume();
  }

  /** Übernimmt den Ton eines Videos und seine Lautstärke. Bei jeder Änderung daran aufrufen. */
  nimm(el: HTMLMediaElement): void {
    const laut = el.muted ? 0 : el.volume;
    let q = this.#quellen.get(el);
    if (!q) {
      const regler = new GainNode(this.#ctx, { gain: laut });
      regler.connect(this.#summe);
      const strom = (el as MitStrom).captureStream();
      const bekannt = new Set<string>();
      const verbinde = () => {
        // Nur der Ton zählt. Das Bild mitzunehmen würde bei jedem Bild Rechenzeit kosten.
        for (const bild of strom.getVideoTracks()) bild.stop();
        for (const spur of strom.getAudioTracks()) {
          if (bekannt.has(spur.id) || spur.readyState !== 'live') continue;
          bekannt.add(spur.id);
          this.#ctx.createMediaStreamSource(new MediaStream([spur])).connect(regler);
        }
      };
      // Die Spuren kommen erst, wenn das Video geladen ist, und nach einem Neustart noch einmal.
      strom.addEventListener('addtrack', verbinde);
      this.#quellen.set(el, (q = { regler, verbinde }));
    }
    q.verbinde();
    // Weich statt sofort, sonst knackt es beim Ziehen am Lautstärkeregler.
    q.regler.gain.setTargetAtTime(laut, this.#ctx.currentTime, 0.005);
  }

  /** Die Spitzen seit der letzten Frage, 1 = Vollaussteuerung. */
  spitzen(): Werte {
    const s = this.#spitzen;
    this.#spitzen = [0, 0];
    return s;
  }

  lasse(el: HTMLMediaElement): void {
    this.#quellen.get(el)?.regler.disconnect();
    this.#quellen.delete(el);
  }
}
