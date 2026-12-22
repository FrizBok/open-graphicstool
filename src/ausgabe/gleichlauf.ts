// Bild und Maske laufen in zwei Fenstern. Damit ihre Animationen im selben Moment beginnen, wartet jedes Fenster beim
// Einblenden, bis die Vorlage auch im anderen geladen ist, und beide starten zu einer gemeinsamen Zeit.

type Nachricht = { art: 'hallo' | 'da' | 'weg'; id: string } | { art: 'bereit'; id: string; was: string; zeit: number };

/** So lange wartet ein Fenster höchstens auf die anderen. */
const GEDULD = 1000;
/** Vorlauf, damit die Nachricht vor dem gemeinsamen Start bei allen ist. */
const VORLAUF = 40;

export class Gleichlauf {
  #kanal = new BroadcastChannel('grafiktool-gleichlauf');
  #id = `${Date.now()}-${Math.random()}`;
  #andere = new Set<string>();
  #bereit = new Map<string, Map<string, number>>();
  #warten = new Map<string, () => void>();

  constructor() {
    this.#kanal.onmessage = (ev: MessageEvent<Nachricht>) => {
      const n = ev.data;
      if (n.art === 'weg') this.#andere.delete(n.id);
      else this.#andere.add(n.id);
      if (n.art === 'hallo') this.#sende({ art: 'da', id: this.#id });
      if (n.art === 'bereit') this.#zeiten(n.was).set(n.id, n.zeit);
      for (const pruefe of [...this.#warten.values()]) pruefe();
    };
    this.#sende({ art: 'hallo', id: this.#id });
    addEventListener('pagehide', () => this.#sende({ art: 'weg', id: this.#id }));
  }

  #sende(n: Nachricht): void {
    this.#kanal.postMessage(n);
  }

  #zeiten(was: string): Map<string, number> {
    let m = this.#bereit.get(was);
    if (!m) {
      m = new Map();
      this.#bereit.set(was, m);
      // Alte Einblendungen vergessen.
      if (this.#bereit.size > 50) this.#bereit.delete(this.#bereit.keys().next().value!);
    }
    return m;
  }

  /** Ruft `los` auf, sobald `was` in allen Fenstern bereit ist. */
  treffen(was: string, los: () => void): void {
    const zeit = Date.now();
    const zeiten = this.#zeiten(was);
    zeiten.set(this.#id, zeit);
    this.#sende({ art: 'bereit', id: this.#id, was, zeit });
    const starte = (wann: number) => {
      clearTimeout(geduld);
      this.#warten.delete(was);
      setTimeout(los, Math.max(0, wann - Date.now()));
    };
    const pruefe = () => {
      if ([...this.#andere].every((id) => zeiten.has(id))) starte(Math.max(...zeiten.values()) + (this.#andere.size ? VORLAUF : 0));
    };
    const geduld = setTimeout(() => {
      // Wer sich nicht meldet, hält die Sendung nicht auf. Meldet er sich wieder, zählt er wieder mit.
      for (const id of this.#andere) if (!zeiten.has(id)) this.#andere.delete(id);
      starte(0);
    }, GEDULD);
    this.#warten.set(was, pruefe);
    pruefe();
  }
}
