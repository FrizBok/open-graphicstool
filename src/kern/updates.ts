// Neue Versionen des Programms: bei GitHub suchen, herunterladen, prüfen und an das Programm zum Installieren geben.
// Das Repo ist öffentlich, ein Zugang ist nicht nötig. Geschickt wird nur die Anfrage selbst, nichts über den PC oder die Produktion.
// Ohne Internet bleibt die Suche still, und während etwas auf Sendung ist, wird nichts geladen oder installiert.

import { createHash } from 'node:crypto';
import { createWriteStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { EingabeFehler } from './fehler.ts';
import type { UpdateStand } from './typen.ts';

export const UPDATE_REPO = 'FrizBok/open-graphicstool';

/** Was nur das installierte Programm kann, nicht der reine Server. */
export interface UpdateProgramm {
  /** Ordner für heruntergeladene Dateien. Wird bei jedem Start geleert. */
  ordner: string;
  /** Adresse der GitHub-API. Tests setzen eine eigene ein. */
  quelle: string;
  /** Welche Datei einer Version zu dieser Installation passt, zum Beispiel "Windows-Installer.exe". */
  endung: string;
  /** Bereitet die Installation vor. Unmittelbar bevor es kein Zurück gibt, fragt es `darf`. Danach beendet sich das Programm. */
  installiere(datei: string, darf: () => void): Promise<void>;
}

interface Fund {
  version: string;
  datum: string;
  text: string;
  groesse: number;
  url: string;
  pruefsumme: string;
}

const ERSTE_SUCHE = 5_000;
const PAUSE = 6 * 3600_000;
/** So lange darf die Leitung beim Herunterladen schweigen. */
const STILLE = 60_000;
const OHNE_INTERNET = 'GitHub ist nicht erreichbar. Hat dieser PC gerade Internet?';

const zahlen = (v: string) => v.split('.').map(Number);
/** Größer als 0, wenn `a` neuer ist als `b`. */
export function vergleiche(a: string, b: string): number {
  const [x, y] = [zahlen(a), zahlen(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

/** Version aus dem Dateinamen, null wenn die Datei nicht zu dieser Installation passt. Browser hängen beim zweiten Laden " (1)" an. */
export function versionAus(name: string, endung: string): string | null {
  const punkt = endung.lastIndexOf('.');
  const m = /^Offline-Grafiktool-(\d+\.\d+\.\d+)-(.+?)(?: ?\(\d+\))?(\.[a-z]+)$/.exec(name);
  return m && m[2] === endung.slice(0, punkt) && m[3] === endung.slice(punkt) ? m[1]! : null;
}

export class Updates {
  readonly #programm: UpdateProgramm;
  readonly #version: string;
  readonly #aufSendung: () => boolean;
  readonly #speichere: (wert: unknown) => Promise<void>;
  readonly #geaendert: () => void;
  #automatisch = true;
  #phase: UpdateStand['phase'] = 'bereit';
  #anteil = 0;
  #fund: Fund | null = null;
  #zuletzt: number | null = null;
  #fehler: string | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #abbruch: AbortController | null = null;
  #geleert: Promise<void> = Promise.resolve();

  constructor(opt: { programm: UpdateProgramm; version: string; aufSendung: () => boolean; speichere: (wert: unknown) => Promise<void>; geaendert: () => void }) {
    this.#programm = opt.programm;
    this.#version = opt.version;
    this.#aufSendung = opt.aufSendung;
    this.#speichere = opt.speichere;
    this.#geaendert = opt.geaendert;
  }

  /** Einmal beim Start, bevor jemand anfragen kann: liest, was gespeichert war. */
  async bereite(gespeichert: unknown): Promise<void> {
    const g = (typeof gespeichert === 'object' && gespeichert !== null ? gespeichert : {}) as Record<string, unknown>;
    this.#automatisch = g.automatisch !== false;
    if (typeof g.versuch === 'string') {
      if (g.versuch !== this.#version) this.#fehler = `Version ${g.versuch} wurde nicht installiert, es läuft weiter ${this.#version}. Vielleicht hat ein Virenschutz die Installation verhindert. Versuch es noch einmal oder installiere die Datei von Hand.`;
      await this.#merke();
    }
  }

  starte(): void {
    // Reste der letzten Installation. Läuft der Installer noch, bleibt seine Datei bis zum nächsten Start liegen.
    this.#geleert = fs.rm(this.#programm.ordner, { recursive: true, force: true }).catch(() => {});
    this.#plane(ERSTE_SUCHE);
  }
  stoppe(): void {
    clearTimeout(this.#timer);
    this.#abbruch?.abort();
  }

  stand(): UpdateStand {
    const f = this.#fund;
    return {
      version: this.#version,
      automatisch: this.#automatisch,
      phase: this.#phase,
      anteil: this.#anteil,
      neu: f && { version: f.version, datum: f.datum, text: f.text, groesse: f.groesse },
      zuletzt: this.#zuletzt,
      fehler: this.#fehler,
      endung: this.#programm.endung,
    };
  }

  /** Bei jeder Änderung an der Sendung aufrufen: Ein laufender Download gibt die Leitung sofort für den Stream frei. */
  sendungGeaendert(): void {
    if (this.#phase === 'laedt' && this.#aufSendung()) this.#abbruch?.abort(new EingabeFehler('Das Herunterladen wurde abgebrochen, weil eine Grafik auf Sendung ging.'));
  }

  async setze(roh: Record<string, unknown>): Promise<void> {
    if (typeof roh.automatisch !== 'boolean') throw new EingabeFehler('"automatisch" muss true oder false sein.');
    this.#automatisch = roh.automatisch;
    this.#plane(ERSTE_SUCHE);
    await this.#merke();
    this.#geaendert();
  }

  /** Per Knopf. Anders als die Suche von selbst sagt sie auch, wenn kein Internet da ist. */
  async suche(): Promise<void> {
    await this.#suche();
  }

  /** Lädt die gefundene Version herunter, prüft sie und installiert sie. */
  async ladeUndInstalliere(): Promise<void> {
    this.#frei();
    const f = this.#fund;
    if (!f) throw new EingabeFehler('Es gibt gerade keine neue Version.');
    const datei = path.join(this.#programm.ordner, `Offline-Grafiktool-${f.version}-${this.#programm.endung}`);
    await this.#installiere(f.version, datei, (abbruch) => this.#lade(f, datei, abbruch));
  }

  /** Installiert eine Datei, die von Hand auf diesen PC kam, zum Beispiel vom USB-Stick. Auch eine ältere Version ist erlaubt. */
  async ausDatei(name: string, inhalt: Readable): Promise<void> {
    this.#frei();
    const { endung } = this.#programm;
    const version = versionAus(name, endung);
    if (!version) throw new EingabeFehler(`Diese Datei passt nicht. Gebraucht wird „Offline-Grafiktool-…-${endung}“ mit ihrem ursprünglichen Namen.`);
    const datei = path.join(this.#programm.ordner, `Offline-Grafiktool-${version}-${endung}`);
    await this.#installiere(version, datei, (signal) => pipeline(inhalt, createWriteStream(datei), { signal }));
  }

  // ----- innen -----

  #frei(): void {
    if (this.#phase === 'laedt' || this.#phase === 'installiert') throw new EingabeFehler('Es läuft schon ein Update.');
    this.#pruefeSendung();
  }
  #pruefeSendung(): void {
    if (this.#aufSendung()) throw new EingabeFehler('Gerade ist etwas auf Sendung. Blende zuerst alle Grafiken aus.');
  }

  async #merke(versuch?: string): Promise<void> {
    await this.#speichere({ automatisch: this.#automatisch, ...(versuch && { versuch }) });
  }

  #plane(pause: number): void {
    clearTimeout(this.#timer);
    if (!this.#automatisch) return;
    this.#timer = setTimeout(() => {
      this.#plane(PAUSE);
      // Kein Internet ist hier der Normalfall. Den Grund sagt erst die Suche per Knopf.
      if (this.#phase === 'bereit') this.#suche().catch(() => {});
    }, pause);
    this.#timer.unref();
  }

  async #frage(url: string, art: string, signal: AbortSignal): Promise<Response> {
    let r: Response;
    try {
      r = await fetch(url, { headers: { Accept: art, 'User-Agent': 'Offline-Grafiktool', 'X-GitHub-Api-Version': '2022-11-28' }, signal });
    } catch (e) {
      if (signal.aborted && signal.reason instanceof EingabeFehler) throw signal.reason;
      console.warn('GitHub ist nicht erreichbar:', String((e as Error).cause ?? e));
      throw new EingabeFehler(OHNE_INTERNET);
    }
    if (r.ok) return r;
    await r.body?.cancel();
    if (r.status === 404) throw new EingabeFehler('Bei GitHub ist keine Version zu finden. Ist das Repo open-graphicstool öffentlich?');
    if (r.status === 403 || r.status === 429) throw new EingabeFehler('Über diesen Internetanschluss gingen gerade zu viele Anfragen an GitHub. Versuch es in einer Stunde noch einmal.');
    throw new EingabeFehler(`GitHub antwortet mit Fehler ${r.status}. Versuch es später noch einmal.`);
  }

  async #suche(): Promise<void> {
    if (this.#phase !== 'bereit') throw new EingabeFehler('Einen Moment, es läuft schon eine Suche oder ein Update.');
    this.#phase = 'sucht';
    this.#geaendert();
    try {
      const signal = AbortSignal.timeout(20_000);
      const r = await this.#frage(`${this.#programm.quelle}/repos/${UPDATE_REPO}/releases?per_page=20`, 'application/vnd.github+json', signal);
      const liste: unknown = await r.json().catch(() => {
        throw new EingabeFehler(OHNE_INTERNET);
      });
      // In WLANs mit Anmeldeseite kommt statt GitHub irgendetwas anderes.
      if (!Array.isArray(liste)) throw new EingabeFehler(OHNE_INTERNET);
      this.#fund = this.#neueste(liste as Record<string, unknown>[]);
      this.#zuletzt = Date.now();
      this.#fehler = null;
    } finally {
      this.#phase = 'bereit';
      this.#geaendert();
    }
  }

  /** Neueste fertige Version mit einer Datei für diese Installation, null wenn sie schon läuft. */
  #neueste(liste: Record<string, unknown>[]): Fund | null {
    let beste: Fund | null = null;
    for (const r of liste) {
      const version = /^v(\d+\.\d+\.\d+)$/.exec(String(r.tag_name))?.[1];
      if (!version || r.draft || r.prerelease || vergleiche(version, beste?.version ?? this.#version) <= 0) continue;
      const a = (Array.isArray(r.assets) ? (r.assets as Record<string, unknown>[]) : []).find((x) => x.name === `Offline-Grafiktool-${version}-${this.#programm.endung}` && x.state === 'uploaded');
      const pruefsumme = /^sha256:([0-9a-f]{64})$/.exec(String(a?.digest))?.[1];
      if (!a || !pruefsumme) continue;
      beste = { version, datum: String(r.published_at ?? ''), text: String(r.body ?? '').slice(0, 5000), groesse: Number(a.size), url: `${this.#programm.quelle}/repos/${UPDATE_REPO}/releases/assets/${Number(a.id)}`, pruefsumme };
    }
    return beste;
  }

  async #installiere(version: string, datei: string, hole: (signal: AbortSignal) => Promise<void>): Promise<void> {
    const abbruch = new AbortController();
    this.#abbruch = abbruch;
    this.#phase = 'laedt';
    this.#anteil = 0;
    this.#fehler = null;
    this.#geaendert();
    let gemerkt = false;
    try {
      await this.#geleert;
      await fs.mkdir(this.#programm.ordner, { recursive: true });
      await hole(abbruch.signal);
      this.#pruefeSendung();
      this.#phase = 'installiert';
      this.#geaendert();
      await this.#merke(version);
      gemerkt = true;
      await this.#programm.installiere(datei, () => this.#pruefeSendung());
    } catch (e) {
      this.#phase = 'bereit';
      // Eine geprüfte Datei bleibt bis zum nächsten Start liegen, am Mac ist sie dann zum Installieren von Hand geöffnet.
      if (gemerkt) await this.#merke();
      else await fs.rm(datei, { force: true }).catch(() => {});
      const grund: unknown = abbruch.signal.aborted ? abbruch.signal.reason : e;
      const code = (grund as NodeJS.ErrnoException | undefined)?.code;
      const fehler = grund instanceof EingabeFehler ? grund : new EingabeFehler(code === 'ENOSPC' ? 'Auf der Festplatte ist nicht genug Platz für das Update.' : 'Das Update hat nicht geklappt. Das Programm läuft unverändert weiter.');
      if (fehler !== grund) console.error('Update:', grund);
      this.#fehler = fehler.message;
      this.#geaendert();
      throw fehler;
    } finally {
      this.#abbruch = null;
    }
  }

  async #lade(f: Fund, datei: string, abbruch: AbortSignal): Promise<void> {
    const stille = new AbortController();
    let wache: ReturnType<typeof setTimeout> | undefined;
    const lebt = () => {
      clearTimeout(wache);
      wache = setTimeout(() => stille.abort(new EingabeFehler('Die Verbindung zu GitHub ist abgerissen. Versuch es noch einmal.')), STILLE);
    };
    const signal = AbortSignal.any([abbruch, stille.signal]);
    const summe = createHash('sha256');
    let da = 0;
    const zaehler = new Transform({
      transform: (teil: Buffer, _, weiter) => {
        lebt();
        summe.update(teil);
        da += teil.length;
        const anteil = Math.min(1, Math.floor((da / f.groesse) * 100) / 100);
        if (anteil !== this.#anteil) {
          this.#anteil = anteil;
          this.#geaendert();
        }
        weiter(null, teil);
      },
    });
    try {
      lebt();
      const r = await this.#frage(f.url, 'application/octet-stream', signal);
      await pipeline(Readable.fromWeb(r.body as never), zaehler, createWriteStream(datei), { signal });
    } catch (e) {
      if (signal.aborted) throw signal.reason;
      if (e instanceof EingabeFehler || (e as NodeJS.ErrnoException).code === 'ENOSPC') throw e;
      console.warn('Download:', e);
      throw new EingabeFehler('Die Verbindung zu GitHub ist abgerissen. Versuch es noch einmal.');
    } finally {
      clearTimeout(wache);
    }
    if (da !== f.groesse || summe.digest('hex') !== f.pruefsumme) throw new EingabeFehler('Die heruntergeladene Datei ist beschädigt und wurde gelöscht. Versuch es noch einmal.');
  }
}
