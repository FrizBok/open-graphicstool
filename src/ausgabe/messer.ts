// Misst mit, wie laut ein Video gerade ist, links und rechts getrennt und ohne in den Ton einzugreifen.
// Benutzt von der Ausgabeseite (was wirklich herauskommt) und von der Vorschau in "Vorbereiten".

export type Werte = [links: number, rechts: number];
type MitStrom = HTMLMediaElement & { captureStream?: () => MediaStream };

/** So viele Werte schaut jede Messung zurück, bei 48 kHz etwa 170 ms. Wer alle 100 ms misst, verpasst so keine Spitze. */
const FENSTER = 8192;

export class Messer {
  #ctx: AudioContext | null = null;
  #knoten = new WeakMap<HTMLMediaElement, () => Werte>();
  #puffer = new Float32Array(FENSTER);

  /** Safari kann es nicht. */
  static moeglich = 'captureStream' in HTMLMediaElement.prototype;

  /** Spitzen seit gut 100 ms, 1 = Vollaussteuerung. Lautstärke und Stummschaltung des Elements zählen nicht mit. */
  spitzen(el: HTMLMediaElement): Werte {
    let lies = this.#knoten.get(el);
    if (!lies) this.#knoten.set(el, (lies = this.#beginne(el)));
    return lies();
  }

  #beginne(el: MitStrom): () => Werte {
    if (!el.captureStream) return () => [0, 0];
    this.#ctx ??= new AudioContext();
    const ctx = this.#ctx;
    // Mono kommt auf beide Seiten, Mehrkanal wird auf Stereo gemischt, genau wie bei der Wiedergabe.
    const eingang = new GainNode(ctx, { channelCount: 2, channelCountMode: 'explicit' });
    const teiler = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
    eingang.connect(teiler);
    const seiten = [0, 1].map((i) => {
      const a = new AnalyserNode(ctx, { fftSize: FENSTER });
      teiler.connect(a, i);
      return a;
    });
    const strom = el.captureStream();
    const bekannt = new Set<string>();
    // Läuft ein Video nach dem Ende noch einmal, liefert der Browser neue Spuren.
    const verbinde = () => {
      // Nur der Ton zählt. Das Bild mitzunehmen würde bei jedem Bild Rechenzeit kosten.
      for (const bild of strom.getVideoTracks()) bild.stop();
      for (const spur of strom.getAudioTracks()) {
        if (bekannt.has(spur.id) || spur.readyState !== 'live') continue;
        bekannt.add(spur.id);
        ctx.createMediaStreamSource(new MediaStream([spur])).connect(eingang);
      }
    };
    return () => {
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
      verbinde();
      return seiten.map((a) => {
        a.getFloatTimeDomainData(this.#puffer);
        let s = 0;
        for (const w of this.#puffer) s = Math.max(s, Math.abs(w));
        return s;
      }) as Werte;
    };
  }
}
