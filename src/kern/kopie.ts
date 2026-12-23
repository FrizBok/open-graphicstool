// Kopiert die Produktionen des Haupt-PCs auf den Notfall-PC und hält sie aktuell.
// Kleine Dateien (Texte, Ablauf, Vorlagen, Logos) gehen sofort hinüber, Videos auf einer eigenen Spur daneben, damit eine
// Textänderung nie auf ein Video wartet. Gelöscht wird nur, was selbst kopiert wurde. Was auf diesem PC entstanden ist,
// kommt vor dem Ersetzen in den Ordner "Sicherungen".

import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, promises as fs, type Stats } from 'node:fs';
import path from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { gueltigeKennung } from './namen.ts';
import { ABLAUF_DATEI, PRODUKTION_DATEI, verschiebe } from './produktionen.ts';
import { sichererPfad } from './statisch.ts';
import type { KopieStand, Menge } from './typen.ts';

/** Eine Datei auf dem Haupt-PC. `zeit` = letzte Änderung, in Millisekunden. */
export interface FernDatei {
  pfad: string;
  groesse: number;
  zeit: number;
}

/** Der Weg zum Haupt-PC. */
export interface KopieQuelle {
  produktionen(abbruch: AbortSignal): Promise<string[]>;
  /** Produktionen, die dort gelöscht wurden. */
  geloescht(abbruch: AbortSignal): Promise<string[]>;
  dateien(produktion: string, abbruch: AbortSignal): Promise<FernDatei[]>;
  lade(produktion: string, pfad: string, abbruch: AbortSignal): Promise<Readable>;
}

/** Merkt sich je Produktion, welche Dateien Kopien sind. Der Punkt am Anfang hält die Datei aus Export und Medienliste heraus. */
const VERZEICHNIS = '.abgleich.json';
/** Ab dieser Größe wartet eine Datei auf der zweiten Spur. */
const GROSS = 4 * 1024 * 1024;
/** Bytes pro Sekunde für große Dateien. Über ein Gigabit-Netz läuft vielleicht gerade NDI, das braucht seinen Platz. */
const TEMPO = 30 * 1024 * 1024;
/** So oft höchstens werden alle Produktionen verglichen. */
const RUNDE = 10_000;
const NEUER_VERSUCH = 3000;
/** Spätestens dann wird alles noch einmal verglichen, falls eine Änderung nicht gemeldet wurde (Netzlaufwerke). */
const NACHSCHAU = 60_000;

/** So viel bleibt auf der Festplatte immer frei. */
const RESERVE = 200 * 1024 * 1024;

type Verzeichnis = Record<string, { fern: string; hier: string }>;
interface Auftrag {
  id: string;
  datei: FernDatei;
}

const marke = (groesse: number, zeit: number) => `${groesse}|${Math.floor(zeit)}`;
const markeVon = (s: Stats) => marke(s.size, s.mtimeMs);
const statOder = (p: string) => fs.stat(p).catch(() => null);
const LEER: Menge = { dateien: 0, bytes: 0 };
const zusammen = (dateien: FernDatei[]): Menge => ({ dateien: dateien.length, bytes: dateien.reduce((n, d) => n + d.groesse, 0) });

async function pruefsumme(datei: string, signal: AbortSignal): Promise<string> {
  const h = createHash('sha256');
  for await (const teil of createReadStream(datei, { signal })) h.update(teil as Buffer);
  return h.digest('hex');
}

/** Lässt höchstens `tempo` Bytes pro Sekunde durch. */
function bremse(tempo: number): Transform {
  const beginn = performance.now();
  let bytes = 0;
  return new Transform({
    transform(teil: Buffer, _art, weiter) {
      bytes += teil.length;
      const voraus = (bytes / tempo) * 1000 - (performance.now() - beginn);
      if (voraus > 5) setTimeout(() => weiter(null, teil), voraus);
      else weiter(null, teil);
    },
  });
}

function fehlerText(e: unknown): string {
  const code = (e as NodeJS.ErrnoException).code;
  if (code === 'ENOSPC') return 'Auf der Festplatte dieses PCs ist nicht genug Platz für alle Dateien.';
  if (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY') return 'Eine Datei auf diesem PC lässt sich nicht ersetzen, weil ein anderes Programm sie gerade benutzt.';
  return e instanceof Error ? e.message : String(e);
}

/** Der Haupt-PC kommt selbst gerade nicht an diese Produktion heran, zum Beispiel weil er sie verschiebt. */
export class NichtDa extends Error {}

export class Kopie {
  readonly #wo: (produktion: string) => string;
  readonly #weggeraeumt: (produktion: string) => Promise<void>;
  readonly #quelle: KopieQuelle;
  readonly #wandleAblauf: (text: string) => string;
  readonly #fertig: (produktion: string) => Promise<void>;
  readonly #geaendert: () => void;
  readonly #abbruch = new AbortController();
  readonly #sicherung: string;
  #gesichert = false;
  #verzeichnisse = new Map<string, Verzeichnis>();
  #aktiv: string | null = null;
  #aktivFaellig = false;
  #allesFaellig = true;
  /** Produktionen, die in dieser Runde noch fehlen. */
  #runde: string[] = [];
  #letzteRunde = -Infinity;
  #geprueft = false;
  #kleine = new Map<string, Menge>();
  #grosse = new Map<string, Auftrag[]>();
  #geradeGross: { auftrag: Auftrag; abbruch: AbortController } | null = null;
  #lauf: Promise<void> | null = null;
  #grosserLauf: Promise<void> | null = null;
  #wecker: { bis: number; timer: ReturnType<typeof setTimeout> } | null = null;
  /** true, bis die letzte gemeldete Änderung der gewählten Produktion verglichen und kopiert ist. */
  #aktivOffen = false;
  #fehler = '';
  #fehlerGross = '';
  /** Produktionen, deren Ordner auf diesem PC gerade fehlt. */
  #unerreichbar = new Map<string, string>();

  /**
   * `ordner`: die Produktionen auf diesem PC, `wo` nennt den Ordner einer einzelnen, falls sie woanders liegt. `wandleAblauf` passt ablauf.json an die Uhr dieses PCs an.
   * `fertig` wird aufgerufen, sobald sich Dateien einer Produktion geändert haben.
   */
  constructor(ordner: string, quelle: KopieQuelle, o: { wandleAblauf: (text: string) => string; fertig: (produktion: string) => Promise<void>; geaendert: () => void; wo: (produktion: string) => string; weggeraeumt: (produktion: string) => Promise<void> }) {
    this.#weggeraeumt = o.weggeraeumt;
    this.#wo = o.wo;
    this.#quelle = quelle;
    this.#wandleAblauf = o.wandleAblauf;
    this.#fertig = o.fertig;
    this.#geaendert = o.geaendert;
    const jetzt = new Date();
    const zwei = (n: number) => String(n).padStart(2, '0');
    const name = `${jetzt.getFullYear()}-${zwei(jetzt.getMonth() + 1)}-${zwei(jetzt.getDate())} ${zwei(jetzt.getHours())}.${zwei(jetzt.getMinutes())}.${zwei(jetzt.getSeconds())}`;
    this.#sicherung = path.join(path.dirname(ordner), 'Sicherungen', name);
  }

  stand(): KopieStand {
    const aktiv = { ...LEER };
    const andere = { ...LEER };
    const dazu = (id: string, m: Menge) => {
      const ziel = id === this.#aktiv ? aktiv : andere;
      ziel.dateien += m.dateien;
      ziel.bytes += m.bytes;
    };
    for (const [id, m] of this.#kleine) dazu(id, m);
    for (const [id, a] of this.#grosse) dazu(id, zusammen(a.map((x) => x.datei)));
    return { geprueft: this.#geprueft, aktiv, andere, fehler: this.#fehler || this.#fehlerGross, gesichert: this.#gesichert ? this.#sicherung : '' };
  }

  /** Auf dem Haupt-PC hat sich etwas geändert: in der gewählten Produktion, und mit `alles` vielleicht auch in anderen. */
  melde(aktiv: string | null, alles: boolean): void {
    this.#aktiv = aktiv;
    this.#aktivFaellig = this.#aktivOffen = true;
    this.#allesFaellig ||= alles;
    this.#los();
  }

  /** Wartet, bis alle gemeldeten Änderungen an kleinen Dateien hier sind, aber nicht länger als `hoechstens` Millisekunden. */
  async kleineFertig(hoechstens: number): Promise<void> {
    const ende = performance.now() + hoechstens;
    while (this.#aktivOffen && performance.now() < ende) {
      await new Promise((ok) => setTimeout(ok, 10));
    }
  }

  /** Schon ab dem Aufruf ersetzt die Kopie keine Datei mehr. Fertig ist sie, wenn auch die letzte halbe Datei weggeräumt ist. */
  async stoppe(): Promise<void> {
    clearTimeout(this.#wecker?.timer);
    this.#abbruch.abort();
    this.#geradeGross?.abbruch.abort();
    await Promise.all([this.#lauf, this.#grosserLauf]);
  }

  get #aus(): boolean {
    return this.#abbruch.signal.aborted;
  }

  #los(): void {
    if (this.#lauf || this.#aus) return;
    this.#lauf = this.#schleife().finally(() => {
      this.#lauf = null;
      this.#geaendert();
      if (this.#aktivFaellig && !this.#fehler) this.#los();
    });
  }

  async #schleife(): Promise<void> {
    let warten = NACHSCHAU;
    try {
      while (!this.#aus) {
        if (this.#aktivFaellig) {
          this.#aktivFaellig = false;
          if (this.#aktiv !== null) await this.#vergleiche(this.#aktiv);
          this.#aktivOffen = this.#aktivFaellig;
        } else if (this.#runde.length) {
          await this.#vergleiche(this.#runde[0]!).catch((e: unknown) => {
            // Die übrigen warten nicht darauf. In der nächsten Runde ist sie wieder dran, wenn es sie noch gibt.
            if (!(e instanceof NichtDa)) throw e;
            this.#allesFaellig = true;
          });
          this.#runde.shift();
          if (!this.#runde.length) this.#geprueft = true;
        } else if (this.#allesFaellig) {
          const bis = this.#letzteRunde + RUNDE - performance.now();
          if (bis > 0) {
            warten = bis;
            break;
          }
          this.#allesFaellig = false;
          this.#letzteRunde = performance.now();
          this.#runde = (await this.#quelle.produktionen(this.#abbruch.signal)).filter((id) => gueltigeKennung(id) && id !== this.#aktiv);
          for (const id of await this.#quelle.geloescht(this.#abbruch.signal)) {
            if (gueltigeKennung(id) && id !== this.#aktiv && !this.#runde.includes(id)) await this.#raeumeWeg(id);
          }
          if (!this.#runde.length) this.#geprueft = true;
        } else break;
      }
      const [fehlt] = this.#unerreichbar.values();
      this.#fehler = fehlt ? `Der Ordner „${fehlt}“ ist auf diesem PC gerade nicht erreichbar.` : '';
    } catch (e) {
      if (this.#aus) return;
      this.#fehler = fehlerText(e);
      this.#aktivFaellig = true;
      warten = NEUER_VERSUCH;
    }
    this.#weckeIn(warten);
  }

  /** Vergleicht nach dieser Zeit alles noch einmal. Ist schon ein früherer Termin gestellt, bleibt es bei dem. */
  #weckeIn(ms: number): void {
    const bis = performance.now() + ms;
    if (this.#aus || (this.#wecker && this.#wecker.bis <= bis)) return;
    clearTimeout(this.#wecker?.timer);
    const timer = setTimeout(() => {
      this.#wecker = null;
      this.#allesFaellig = this.#aktivFaellig = true;
      this.#los();
    }, ms);
    this.#wecker = { bis, timer };
  }

  async #verzeichnis(id: string): Promise<Verzeichnis> {
    let v = this.#verzeichnisse.get(id);
    if (!v) {
      v = {};
      try {
        const roh = JSON.parse(await fs.readFile(path.join(this.#wo(id), VERZEICHNIS), 'utf8')) as { format: number; dateien: Verzeichnis };
        if (roh.format === 1) v = { ...roh.dateien };
      } catch {
        // Noch nie kopiert, oder unlesbar. Dann gilt jede vorhandene Datei als eigene und wird vor dem Ersetzen gesichert.
      }
      this.#verzeichnisse.set(id, v);
    }
    return v;
  }

  async #speichereVerzeichnis(id: string): Promise<void> {
    const ziel = path.join(this.#wo(id), VERZEICHNIS);
    const tmp = `${ziel}.${randomUUID()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify({ format: 1, dateien: this.#verzeichnisse.get(id) }));
    await verschiebe(tmp, ziel);
  }

  /** Vergleicht eine Produktion mit dem Haupt-PC, holt die kleinen Dateien und stellt die großen an. */
  async #vergleiche(id: string): Promise<void> {
    // Fehlt ein Laufwerk, bekommt es keinen Ersatzordner. Die übrigen Produktionen gehen trotzdem weiter.
    const ort = path.dirname(this.#wo(id));
    if (!(await statOder(ort))) {
      this.#unerreichbar.set(id, ort);
      return;
    }
    this.#unerreichbar.delete(id);
    const fern = (await this.#quelle.dateien(id, this.#abbruch.signal)).filter((d) => this.#ziel(id, d.pfad));
    const v = await this.#verzeichnis(id);
    const fehlt: FernDatei[] = [];
    let verzeichnisNeu = false;
    for (const d of fern) {
      const da = await statOder(this.#ziel(id, d.pfad)!);
      const soll = marke(d.groesse, d.zeit);
      const bekannt = v[d.pfad];
      if (da && bekannt?.fern === soll && bekannt.hier === markeVon(da)) continue;
      // Dieselbe Datei, nur nicht von hier kopiert, zum Beispiel nach einem Tausch der Rollen. Uhren stehen in ablauf.json, die zählt nie als gleich.
      if (da && !bekannt && d.pfad !== ABLAUF_DATEI && da.size === d.groesse && Math.abs(da.mtimeMs - d.zeit) < 2) {
        v[d.pfad] = { fern: soll, hier: markeVon(da) };
        verzeichnisNeu = true;
        continue;
      }
      fehlt.push(d);
    }

    let geaendert = false;
    const namen = new Set(fern.map((d) => d.pfad));
    for (const pfad of Object.keys(v)) {
      if (namen.has(pfad)) continue;
      const ziel = this.#ziel(id, pfad);
      const da = ziel && (await statOder(ziel));
      if (ziel && da && markeVon(da) === v[pfad]!.hier) {
        await fs.rm(ziel, { force: true });
        await this.#leereOrdnerWeg(id, path.dirname(ziel));
        geaendert = true;
      }
      delete v[pfad];
      verzeichnisNeu = true;
    }

    // produktion.json zuletzt: Erst mit ihr gibt es die Produktion auf diesem PC, und dann ist sie schon vollständig bis auf die Videos.
    const rang = (d: FernDatei) => (d.pfad === PRODUKTION_DATEI ? 3 : d.pfad === ABLAUF_DATEI ? 0 : d.pfad.startsWith('medien/') ? 2 : 1);
    const kleine = fehlt.filter((d) => d.groesse <= GROSS).sort((a, b) => rang(a) - rang(b));
    this.#stelleAn(id, fehlt.filter((d) => d.groesse > GROSS));
    this.#kleine.set(id, zusammen(kleine));
    if (kleine.length) this.#geaendert();
    try {
      for (let i = 0; i < kleine.length; i++) {
        this.#abbruch.signal.throwIfAborted();
        await this.#hole(id, kleine[i]!, this.#abbruch.signal);
        geaendert = verzeichnisNeu = true;
        this.#kleine.set(id, zusammen(kleine.slice(i + 1)));
        if (i % 20 === 19) this.#geaendert();
      }
    } finally {
      if (verzeichnisNeu) await this.#speichereVerzeichnis(id).catch(() => {});
      if (geaendert && !this.#aus) await this.#fertig(id);
    }
  }

  /** Diese Produktion wurde auf dem Haupt-PC gelöscht. Weg kommt nur, was von dort kopiert und hier nicht geändert wurde. */
  async #raeumeWeg(id: string): Promise<void> {
    const ordner = this.#wo(id);
    if (!(await statOder(path.join(ordner, VERZEICHNIS)))) return;
    // Auf dem Haupt-PC gibt es keine Dateien mehr, also verschwinden hier alle Kopien.
    await this.#vergleiche(id);
    if (Object.keys(await this.#verzeichnis(id)).length) return;
    await fs.rm(path.join(ordner, VERZEICHNIS), { force: true });
    this.#verzeichnisse.delete(id);
    // Leere Ordner wie "medien" werden nicht kopiert, können aber hier entstanden sein.
    for (const e of await fs.readdir(ordner, { withFileTypes: true })) if (e.isDirectory()) await fs.rmdir(path.join(ordner, e.name)).catch(() => {});
    if (await fs.rmdir(ordner).then(() => true, () => false)) await this.#weggeraeumt(id);
  }

  /** Pfad auf diesem PC, null bei allem, was aus dem Ordner hinausführen würde. */
  #ziel(id: string, pfad: string): string | null {
    return sichererPfad(this.#wo(id), encodeURIComponent(pfad));
  }

  async #hole(id: string, d: FernDatei, abbruch: AbortSignal): Promise<void> {
    const ziel = this.#ziel(id, d.pfad)!;
    await fs.mkdir(path.dirname(ziel), { recursive: true });
    const tmp = path.join(path.dirname(ziel), `.abgleich-${randomUUID()}.tmp`);
    // Vorher nachsehen, sonst liefe ein großes Video immer wieder bis zur vollen Platte durchs Netz.
    const { bavail, bsize } = await fs.statfs(path.dirname(ziel));
    if (bavail * bsize < d.groesse + RESERVE) throw Object.assign(new Error(), { code: 'ENOSPC' });
    try {
      const strom = await this.#quelle.lade(id, d.pfad, abbruch);
      if (d.groesse > GROSS) await pipeline(strom, bremse(TEMPO), createWriteStream(tmp), { signal: abbruch });
      else await pipeline(strom, createWriteStream(tmp), { signal: abbruch });
      if ((await fs.stat(tmp)).size !== d.groesse) throw new Error(`„${d.pfad}“ hat sich beim Kopieren geändert.`);
      if (d.pfad === ABLAUF_DATEI) await fs.writeFile(tmp, this.#wandleAblauf(await fs.readFile(tmp, 'utf8')));
      await fs.utimes(tmp, new Date(), d.zeit / 1000);

      const v = await this.#verzeichnis(id);
      const alt = await statOder(ziel);
      const eigene = alt && v[d.pfad]?.hier !== markeVon(alt);
      if (eigene && !(alt.size === (await fs.stat(tmp)).size && (await pruefsumme(ziel, abbruch)) === (await pruefsumme(tmp, abbruch)))) await this.#sichere(id, d.pfad, ziel);
      abbruch.throwIfAborted();
      await verschiebe(tmp, ziel);
      v[d.pfad] = { fern: marke(d.groesse, d.zeit), hier: markeVon(await fs.stat(ziel)) };
    } finally {
      await fs.rm(tmp, { force: true }).catch(() => {});
    }
  }

  async #sichere(id: string, pfad: string, datei: string): Promise<void> {
    const ziel = path.join(this.#sicherung, id, ...pfad.split('/'));
    await fs.mkdir(path.dirname(ziel), { recursive: true });
    // Kopieren statt verschieben: Reißt der Vorgang hier ab, fehlt die Datei trotzdem nirgends.
    await fs.copyFile(datei, ziel);
    this.#gesichert = true;
  }

  /** Ein leerer Vorlagenordner sähe aus wie eine kaputte Vorlage. */
  async #leereOrdnerWeg(id: string, ordner: string): Promise<void> {
    const wurzel = this.#wo(id);
    for (let o = ordner; o.startsWith(wurzel + path.sep); o = path.dirname(o)) {
      try {
        await fs.rmdir(o);
      } catch {
        return;
      }
    }
  }

  // ----- Große Dateien -----

  #stelleAn(id: string, dateien: FernDatei[]): void {
    this.#grosse.set(id, dateien.sort((a, b) => a.groesse - b.groesse).map((datei) => ({ id, datei })));
    const g = this.#geradeGross;
    if (g?.auftrag.id === id && !dateien.some((d) => d.pfad === g.auftrag.datei.pfad && d.groesse === g.auftrag.datei.groesse && d.zeit === g.auftrag.datei.zeit)) g.abbruch.abort();
    if (this.#grosserLauf || this.#aus) return;
    this.#grosserLauf = this.#grosseSpur().finally(() => {
      this.#grosserLauf = null;
      this.#geaendert();
    });
  }

  #naechsterGrosser(): Auftrag | undefined {
    const erste = this.#aktiv === null ? undefined : this.#grosse.get(this.#aktiv)?.[0];
    return erste ?? [...this.#grosse.values()].find((l) => l.length)?.[0];
  }

  async #grosseSpur(): Promise<void> {
    for (let auftrag = this.#naechsterGrosser(); auftrag && !this.#aus; auftrag = this.#naechsterGrosser()) {
      const { id, datei } = auftrag;
      const abbruch = new AbortController();
      this.#geradeGross = { auftrag, abbruch };
      try {
        await this.#hole(id, datei, abbruch.signal);
        await this.#speichereVerzeichnis(id);
        this.#fehlerGross = '';
        this.#grosse.set(id, (this.#grosse.get(id) ?? []).filter((a) => a.datei.pfad !== datei.pfad || a.datei.zeit !== datei.zeit));
        if (!this.#aus) await this.#fertig(id);
      } catch (e) {
        // Abgebrochen, weil sich die Datei auf dem Haupt-PC geändert hat: gleich mit der neuen Fassung weiter.
        if (abbruch.signal.aborted && !this.#aus) continue;
        if (this.#aus) return;
        // Der nächste Vergleich stellt alles neu an, was noch fehlt.
        this.#fehlerGross = fehlerText(e);
        this.#weckeIn(NEUER_VERSUCH);
        return;
      } finally {
        this.#geradeGross = null;
      }
      this.#geaendert();
    }
  }
}
