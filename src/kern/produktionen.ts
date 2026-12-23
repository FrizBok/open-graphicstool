// Produktionen als Ordner auf der Festplatte.

import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { pruefeAblauf } from './ablauf.ts';
import { EingabeFehler } from './fehler.ts';
import { pruefeListe } from './listen.ts';
import { gueltigeKennung, ordnerName } from './namen.ts';
import { STANDARD_AUFLOESUNG, type Aufloesung, type Eintrag, type Liste, type Produktion, type ProduktionDatei, type ProduktionKurz, type SpeicherortStand, type VideoInfo, type VorlagenInfo } from './typen.ts';
import { untersucheVideo, VIDEO_ENDUNGEN } from './videodatei.ts';
import { leseJson, pruefeAufloesung, pruefeDateiinhalt, pruefeVorlage, pruefeZusammenspiel } from './vorlage.ts';

export const PRODUKTION_DATEI = 'produktion.json';
export const ABLAUF_DATEI = 'ablauf.json';
export const VORLAGEN_ORDNER = 'vorlagen';
export const MEDIEN_ORDNER = 'medien';
export const LISTEN_ORDNER = 'listen';
export const VORLAGE_DATEI = 'vorlage.json';
export const VORLAGE_HTML = 'index.html';

/** Dateien, die beim Durchsuchen einer Vorlage auf Internet-Adressen geprüft werden. */
const PRUEFBARE_DATEIEN = /\.(html?|css|js|mjs)$/i;
const MAX_PRUEFGROESSE = 2 * 1024 * 1024;

export const BILD_ENDUNGEN = /\.(png|jpe?g|gif|webp|svg|avif)$/i;

/**
 * Umbenennen mit etwas Geduld: Unter Windows geht es nicht, solange der Virenscanner oder ein anderes Programm die Datei festhält.
 * Ganze Ordner brauchen mehr Geduld (`ORDNER_GEDULD`), denn der Virenscanner geht frisch entpackte Dateien einzeln durch.
 */
export async function verschiebe(von: string, nach: string, geduld = 1000): Promise<void> {
  for (const ende = Date.now() + geduld; ; ) {
    try {
      return await fs.rename(von, nach);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (Date.now() >= ende || (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')) throw e;
      await new Promise((ok) => setTimeout(ok, 100));
    }
  }
}

/** Für `verschiebe()` mit einem ganzen Ordner, in Millisekunden. */
export const ORDNER_GEDULD = 10_000;

/** Schreibt eine Datei so, dass bei einem Absturz nie eine halbe Datei übrig bleibt. */
export async function schreibeSicher(datei: string, inhalt: string): Promise<void> {
  const tmp = `${datei}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, inhalt, 'utf8');
  try {
    await verschiebe(tmp, datei);
  } catch (e) {
    await fs.rm(tmp, { force: true });
    throw e;
  }
}

const ablaufText = (eintraege: Eintrag[]) => JSON.stringify({ format: 1, eintraege }, null, 2) + '\n';

async function existiert(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/** Kopiert einen Ordner rekursiv. Absichtlich ohne fs.cp, damit es auch aus einem Electron-Archiv heraus funktioniert. */
export async function kopiereOrdner(von: string, nach: string): Promise<void> {
  await fs.mkdir(nach, { recursive: true });
  for (const eintrag of await fs.readdir(von, { withFileTypes: true })) {
    const q = path.join(von, eintrag.name);
    const z = path.join(nach, eintrag.name);
    if (eintrag.isDirectory()) await kopiereOrdner(q, z);
    else if (eintrag.isFile()) await fs.writeFile(z, await fs.readFile(q));
  }
}

export async function alleDateien(ordner: string, basis = ordner, tiefe = 0): Promise<string[]> {
  if (tiefe > 6) return [];
  const ergebnis: string[] = [];
  for (const e of await fs.readdir(ordner, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const p = path.join(ordner, e.name);
    if (e.isDirectory()) ergebnis.push(...(await alleDateien(p, basis, tiefe + 1)));
    else if (e.isFile()) ergebnis.push(path.relative(basis, p).split(path.sep).join('/'));
  }
  return ergebnis;
}

/** Liest und prüft eine Vorlage aus ihrem Ordner. */
export async function ladeVorlage(ordner: string, id: string): Promise<VorlagenInfo> {
  const info: VorlagenInfo = { id, vorlage: null, fehler: [], warnungen: [] };
  let text: string;
  try {
    text = await fs.readFile(path.join(ordner, VORLAGE_DATEI), 'utf8');
  } catch {
    info.fehler.push(`Im Ordner "${id}" fehlt die Datei ${VORLAGE_DATEI} mit der Feldbeschreibung.`);
    if (await existiert(path.join(ordner, VORLAGE_HTML))) info.einrichten = true;
    return info;
  }
  const { wert, fehler } = leseJson(text, VORLAGE_DATEI);
  if (fehler) {
    info.fehler.push(fehler);
    return info;
  }
  const ergebnis = pruefeVorlage(wert);
  info.fehler.push(...ergebnis.fehler);
  info.warnungen.push(...ergebnis.warnungen);
  if (!(await existiert(path.join(ordner, VORLAGE_HTML)))) {
    info.fehler.push(`Im Ordner "${id}" fehlt die Datei ${VORLAGE_HTML}, die die Grafik enthält.`);
  }
  try {
    const dateien = await alleDateien(ordner);
    const texte: { datei: string; inhalt: string }[] = [];
    for (const datei of dateien) {
      if (!PRUEFBARE_DATEIEN.test(datei)) continue;
      const voll = path.join(ordner, datei);
      if ((await fs.stat(voll)).size > MAX_PRUEFGROESSE) continue;
      const inhalt = await fs.readFile(voll, 'utf8');
      texte.push({ datei, inhalt });
      info.warnungen.push(...pruefeDateiinhalt(datei, inhalt));
    }
    const seite = texte.find((t) => t.datei === VORLAGE_HTML)?.inhalt;
    if (seite && /<script type="application\/json" id="einstellungen">\s*\{\s*"videos"/.test(seite)) info.video = true;
    if (seite !== undefined) info.warnungen.push(...pruefeZusammenspiel(texte, dateien));
  } catch {
    // Ordner verschwindet gerade (zum Beispiel beim Umbenennen). Die nächste Prüfung holt das nach.
  }
  info.vorlage = info.fehler.length ? null : ergebnis.vorlage;
  return info;
}

/** Vorläufige Ordner des Programms neben den Produktionen. Bleiben sie nach einem Absturz liegen, räumt der nächste Start sie weg. */
export const ABLAGE = '.rueckgaengig-';
const UMZUG = '.umzug-';

const gleicherOrdner = (a: string, b: string) => path.relative(a, b) === '';
const nichtErreichbar = (ordner: string) => `Der Ordner „${ordner}“ ist gerade nicht erreichbar.`;

/** Eine Produktion, die nicht im Standardordner liegt. Name und Archiv stehen dabei, damit sie auch ohne ihr Laufwerk richtig in der Liste steht. */
interface Woanders {
  ordner: string;
  name: string;
  archiviert: boolean;
}
export interface GemerkteOrte {
  standard: string | null;
  produktionen: Record<string, Woanders>;
}

/** Größe aller Dateien, um eine Kopie mit dem Original zu vergleichen. */
async function dateigroessen(ordner: string): Promise<Map<string, number>> {
  const m = new Map<string, number>();
  for (const e of await fs.readdir(ordner, { withFileTypes: true, recursive: true })) {
    if (!e.isFile()) continue;
    const voll = path.join(e.parentPath, e.name);
    m.set(path.relative(ordner, voll), (await fs.stat(voll)).size);
  }
  return m;
}

export class Produktionen {
  /** Der Standardordner: Hier entstehen neue Produktionen, und alles, was darin liegt, steht in der Liste. */
  ordner: string;
  readonly #urspruenglich: string;
  #woanders = new Map<string, Woanders>();
  #umzug = new Set<string>();
  #speichere: (orte: GemerkteOrte) => Promise<void>;
  /** Schon untersuchte Videos, damit nicht jede Änderung alle Dateien noch einmal öffnet. */
  #videos = new Map<string, { stand: string; info: VideoInfo }>();

  /** `gemerkt` ist, was `speichere` zuletzt bekommen hat. */
  constructor(ordner: string, gemerkt?: unknown, speichere: (orte: GemerkteOrte) => Promise<void> = async () => {}) {
    this.#urspruenglich = this.ordner = path.resolve(ordner);
    this.#speichere = speichere;
    const g = (typeof gemerkt === 'object' && gemerkt !== null ? gemerkt : {}) as Partial<GemerkteOrte>;
    if (typeof g.standard === 'string' && path.isAbsolute(g.standard)) this.ordner = path.resolve(g.standard);
    for (const [id, w] of Object.entries(g.produktionen ?? {})) {
      if (gueltigeKennung(id) && typeof w?.ordner === 'string' && path.isAbsolute(w.ordner)) this.#woanders.set(id, { ordner: path.resolve(w.ordner), name: String(w.name ?? id), archiviert: w.archiviert === true });
    }
  }

  pfad(id: string, ...teile: string[]): string {
    if (!gueltigeKennung(id)) throw new EingabeFehler('Ungültiger Name einer Produktion.');
    return path.join(this.#woanders.get(id)?.ordner ?? this.ordner, id, ...teile);
  }

  /** Vorläufiger Ordner neben einer Produktion. Er liegt immer auf demselben Laufwerk, sonst ließe er sich nicht umbenennen. */
  neben(id: string, name: string): string {
    return path.join(path.dirname(this.pfad(id)), name);
  }

  /** Legt nur den ursprünglichen Ordner selbst an. Ein gewählter liegt vielleicht auf einem Laufwerk, das gerade fehlt. */
  async bereitstellen(): Promise<void> {
    if (gleicherOrdner(this.ordner, this.#urspruenglich)) await fs.mkdir(this.ordner, { recursive: true });
    else if (!(await existiert(this.ordner))) throw new EingabeFehler(`${nichtErreichbar(this.ordner)} Schließe das Laufwerk an oder wähle einen anderen Speicherort.`);
  }

  // ----- Speicherorte -----

  async speicherort(): Promise<SpeicherortStand> {
    return { standard: this.ordner, erreichbar: await existiert(this.ordner), urspruenglich: gleicherOrdner(this.ordner, this.#urspruenglich) };
  }

  /** Alle Ordner, in denen Produktionen liegen. */
  alleOrdner(): string[] {
    return [...new Set([this.ordner, ...[...this.#woanders.values()].map((w) => w.ordner)])];
  }

  /** Die Ordner der Produktionen, die nicht im Standardordner liegen. */
  einzelne(): string[] {
    return [...this.#woanders.keys()].filter((id) => !this.#umzug.has(id)).map((id) => this.pfad(id));
  }

  async raeumeAuf(): Promise<void> {
    for (const ordner of this.alleOrdner()) {
      for (const name of await fs.readdir(ordner).catch(() => [])) if (name.startsWith(ABLAGE) || name.startsWith(UMZUG)) await fs.rm(path.join(ordner, name), { recursive: true, force: true }).catch(() => {});
    }
  }

  /** Liegt sie an einem Ort, der gerade fehlt, oder zieht sie um? Dann der Text dazu, sonst null. */
  async gesperrt(id: string): Promise<string | null> {
    if (this.#umzug.has(id)) return 'Diese Produktion wird gerade verschoben. Warte, bis das fertig ist.';
    const w = this.#woanders.get(id);
    return w && !(await this.existiert(id)) ? `Die Produktion „${w.name}“ ist gerade nicht erreichbar. Sie liegt in „${w.ordner}“.` : null;
  }

  #merkeOrte(): Promise<void> {
    return this.#speichere({ standard: gleicherOrdner(this.ordner, this.#urspruenglich) ? null : this.ordner, produktionen: Object.fromEntries(this.#woanders) });
  }

  /** Prüft einen gewählten Ordner. null = der Standardordner. */
  async #pruefeOrdner(roh: unknown): Promise<string> {
    if (roh === null || roh === undefined) {
      await this.bereitstellen();
      return this.ordner;
    }
    if (typeof roh !== 'string' || !path.isAbsolute(roh) || roh.includes('\0')) throw new EingabeFehler('Der Speicherort muss ein vollständiger Pfad sein.');
    const ordner = path.resolve(roh);
    if (!(await fs.stat(ordner).catch(() => null))?.isDirectory()) throw new EingabeFehler(nichtErreichbar(ordner));
    for (let o = ordner; ; o = path.dirname(o)) {
      if (await existiert(path.join(o, PRODUKTION_DATEI))) throw new EingabeFehler(`„${o}“ gehört selbst zu einer Produktion. Wähle einen Ordner außerhalb davon.`);
      if (o === path.dirname(o)) break;
    }
    const probe = path.join(ordner, `.probe-${randomUUID()}`);
    try {
      await fs.mkdir(probe);
      await fs.rmdir(probe);
    } catch {
      throw new EingabeFehler(`In „${ordner}“ darf das Programm nichts speichern. Wähle einen anderen Ordner.`);
    }
    return ordner;
  }

  async #inOrdner(ordner: string): Promise<string[]> {
    const ids: string[] = [];
    for (const e of await fs.readdir(ordner, { withFileTypes: true }).catch(() => [])) {
      if (e.isDirectory() && gueltigeKennung(e.name) && (await existiert(path.join(ordner, e.name, PRODUKTION_DATEI)))) ids.push(e.name);
    }
    return ids;
  }

  /** Neuer Standardordner, null = der ursprüngliche. Vorhandene Produktionen bleiben, wo sie sind, und in der Liste. */
  async setzeStandard(roh: unknown): Promise<void> {
    if (this.#umzug.size) throw new EingabeFehler('Gerade wird eine Produktion verschoben. Warte, bis das fertig ist.');
    if (roh === null) await fs.mkdir(this.#urspruenglich, { recursive: true });
    const neu = await this.#pruefeOrdner(roh ?? this.#urspruenglich);
    if (gleicherOrdner(neu, this.ordner)) return;
    const woanders = new Map(this.#woanders);
    for (const id of await this.#inOrdner(this.ordner)) {
      if (woanders.has(id)) continue;
      const { name, archiviert } = await this.kurz(id);
      woanders.set(id, { ordner: this.ordner, name, archiviert });
    }
    for (const [id, w] of woanders) if (gleicherOrdner(w.ordner, neu)) woanders.delete(id);
    // Zwei Produktionen mit derselben Kennung: Eine davon wäre nicht mehr zu sehen.
    const doppelt = (await this.#inOrdner(neu)).filter((id) => woanders.has(id));
    if (doppelt.length) throw new EingabeFehler(`In „${neu}“ gibt es schon einen Ordner mit demselben Namen wie eine deiner Produktionen: ${doppelt.join(', ')}. Benenne ihn dort um oder wähle einen anderen Ordner.`);
    this.ordner = neu;
    this.#woanders = woanders;
    await this.#merkeOrte();
  }

  #liegtIn(id: string, ordner: string, name: string, archiviert: boolean): void {
    if (gleicherOrdner(ordner, this.ordner)) this.#woanders.delete(id);
    else this.#woanders.set(id, { ordner, name, archiviert });
  }

  /** Nimmt eine nicht erreichbare Produktion aus der Liste. Ihre Dateien bleiben, wo sie sind. */
  async vergiss(id: string): Promise<void> {
    if (this.#woanders.delete(id)) await this.#merkeOrte();
  }

  /** `fn` läuft, während niemand sonst diese Produktion öffnen oder ändern kann. */
  async waehrendUmzug<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const grund = await this.gesperrt(id);
    if (grund) throw new EingabeFehler(grund);
    if (!(await this.existiert(id))) throw new EingabeFehler('Diese Produktion gibt es nicht mehr.');
    this.#umzug.add(id);
    try {
      return await fn();
    } finally {
      this.#umzug.delete(id);
    }
  }

  /** Prüft das Ziel eines Umzugs. null = sie liegt schon dort. */
  async pruefeZiel(id: string, roh: unknown): Promise<string | null> {
    const ordner = await this.#pruefeOrdner(roh);
    if (gleicherOrdner(ordner, path.dirname(this.pfad(id)))) return null;
    if (await existiert(path.join(ordner, id))) throw new EingabeFehler(`In „${ordner}“ gibt es schon einen Ordner „${id}“. Wähle einen anderen Ordner.`);
    return ordner;
  }

  /**
   * Verschiebt eine Produktion mit allen Dateien. Auf ein anderes Laufwerk wird erst kopiert und verglichen, das Original
   * geht zuletzt. Klappt etwas nicht, bleibt alles, wie es war.
   */
  async ziehUm(id: string, ordner: string): Promise<void> {
    const von = this.pfad(id);
    const nach = path.join(ordner, id);
    const { name, archiviert } = await this.kurz(id);
    const vorher = this.#woanders.get(id);
    const zurueck = () => (vorher ? this.#woanders.set(id, vorher) : this.#woanders.delete(id));
    const benutzt = 'Die Produktion ließ sich nicht verschieben. Vielleicht benutzt ein anderes Programm gerade eine ihrer Dateien.';
    try {
      await verschiebe(von, nach, ORDNER_GEDULD);
      this.#liegtIn(id, ordner, name, archiviert);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EXDEV') {
        console.error('Produktion konnte nicht verschoben werden:', e);
        throw new EingabeFehler(benutzt);
      }
      const vorlaeufig = path.join(ordner, `${UMZUG}${randomUUID()}`);
      const alt = path.join(path.dirname(von), `${UMZUG}${randomUUID()}`);
      try {
        const soll = await dateigroessen(von);
        const { bavail, bsize } = await fs.statfs(ordner);
        if (bavail * bsize < [...soll.values()].reduce((a, b) => a + b, 0)) throw new EingabeFehler('Am neuen Speicherort ist nicht genug Platz frei.');
        await fs.cp(von, vorlaeufig, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true, errorOnExist: true });
        const ist = await dateigroessen(vorlaeufig);
        if (ist.size !== soll.size || [...soll].some(([d, g]) => ist.get(d) !== g)) throw new EingabeFehler('Beim Kopieren hat sich etwas geändert. Die Produktion liegt noch am alten Ort. Versuche es noch einmal.');
        await verschiebe(vorlaeufig, nach, ORDNER_GEDULD);
      } catch (f) {
        await fs.rm(vorlaeufig, { recursive: true, force: true }).catch(() => {});
        if (f instanceof EingabeFehler) throw f;
        console.error('Produktion konnte nicht kopiert werden:', f);
        throw new EingabeFehler('Die Produktion ließ sich nicht an den neuen Speicherort kopieren. Sie liegt noch am alten Ort.');
      }
      this.#liegtIn(id, ordner, name, archiviert);
      try {
        await verschiebe(von, alt, ORDNER_GEDULD);
      } catch (f) {
        console.error('Produktion konnte am alten Ort nicht entfernt werden:', f);
        zurueck();
        await fs.rm(nach, { recursive: true, force: true }).catch(() => {});
        throw new EingabeFehler(benutzt);
      }
      // Was jetzt noch festhängt, räumt der nächste Start weg.
      await fs.rm(alt, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch((f: unknown) => console.warn('Alter Ordner konnte nicht ganz gelöscht werden:', f));
    }
    await this.#merkeOrte();
  }

  async existiert(id: string): Promise<boolean> {
    return gueltigeKennung(id) && existiert(this.pfad(id, PRODUKTION_DATEI));
  }

  /** Alle Produktionen im Standardordner und an anderen Orten, alphabetisch. Nicht erreichbare sind mit `fehlt` dabei. */
  async liste(): Promise<ProduktionKurz[]> {
    const liste: ProduktionKurz[] = [];
    for (const id of await this.#inOrdner(this.ordner)) if (!this.#woanders.has(id)) liste.push(await this.kurz(id));
    let neu = false;
    for (const [id, w] of [...this.#woanders]) {
      if (!(await this.existiert(id))) {
        liste.push({ id, name: w.name, aufloesung: { ...STANDARD_AUFLOESUNG }, archiviert: w.archiviert, fehler: [], ordner: w.ordner, fehlt: true });
        continue;
      }
      const k = await this.kurz(id);
      liste.push(k);
      if (this.#woanders.get(id) !== w || (w.name === k.name && w.archiviert === k.archiviert)) continue;
      this.#woanders.set(id, { ...w, name: k.name, archiviert: k.archiviert });
      neu = true;
    }
    if (neu) await this.#merkeOrte();
    return liste.sort((a, b) => a.name.localeCompare(b.name, 'de'));
  }

  async kurz(id: string): Promise<ProduktionKurz> {
    const fehler: string[] = [];
    let name = id;
    let aufloesung: Aufloesung = { ...STANDARD_AUFLOESUNG };
    let archiviert = false;
    let text: string | null = null;
    try {
      text = await fs.readFile(this.pfad(id, PRODUKTION_DATEI), 'utf8');
    } catch {
      fehler.push(`${PRODUKTION_DATEI} fehlt oder ist nicht lesbar.`);
    }
    if (text !== null) {
      const { wert, fehler: jsonFehler } = leseJson(text, PRODUKTION_DATEI);
      if (jsonFehler) fehler.push(jsonFehler);
      else if (typeof wert === 'object' && wert !== null && !Array.isArray(wert)) {
        const w = wert as Record<string, unknown>;
        if (typeof w.name === 'string' && w.name.trim()) name = w.name.trim();
        archiviert = w.archiviert === true;
        if (w.aufloesung !== undefined) {
          const f: string[] = [];
          const a = pruefeAufloesung(w.aufloesung, '"aufloesung"', f);
          if (a) aufloesung = a;
          else fehler.push(...f.map((t) => `${PRODUKTION_DATEI}: ${t} Benutzt wird 1920 × 1080.`));
        }
      } else fehler.push(`${PRODUKTION_DATEI} muss ein JSON-Objekt sein.`);
    }
    const w = this.#woanders.get(id);
    return { id, name, aufloesung, archiviert, fehler, ...(w && { ordner: w.ordner }) };
  }

  async lade(id: string): Promise<Produktion> {
    if (!(await this.existiert(id))) throw new EingabeFehler(`Die Produktion "${id}" gibt es nicht.`);
    const kurz = await this.kurz(id);
    return { ...kurz, vorlagen: await this.vorlagen(id), listen: await this.listen(id), videos: await this.videos(id), ...(await this.ablauf(id)) };
  }

  async ablauf(id: string): Promise<{ eintraege: Eintrag[]; ablaufFehler: string[] }> {
    let text: string;
    try {
      text = await fs.readFile(this.pfad(id, ABLAUF_DATEI), 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { eintraege: [], ablaufFehler: [] };
      return { eintraege: [], ablaufFehler: [`${ABLAUF_DATEI} ist nicht lesbar.`] };
    }
    const { wert, fehler } = leseJson(text, ABLAUF_DATEI);
    if (fehler) return { eintraege: [], ablaufFehler: [fehler] };
    const e = pruefeAblauf(wert);
    return { eintraege: e.eintraege, ablaufFehler: e.fehler };
  }

  async listen(id: string): Promise<Liste[]> {
    const ordner = this.pfad(id, LISTEN_ORDNER);
    let namen: string[];
    try {
      namen = await fs.readdir(ordner);
    } catch {
      return [];
    }
    const listen: Liste[] = [];
    for (const datei of namen) {
      const kennung = datei.replace(/\.json$/i, '');
      if (kennung === datei || !gueltigeKennung(kennung)) continue;
      const liste: Liste = { id: kennung, name: kennung, eintraege: [], fehler: [] };
      try {
        const { wert, fehler } = leseJson(await fs.readFile(path.join(ordner, datei), 'utf8'), `${LISTEN_ORDNER}/${datei}`);
        if (fehler) liste.fehler.push(fehler);
        else {
          const l = pruefeListe(wert);
          liste.eintraege = l.eintraege;
          if (l.name) liste.name = l.name;
        }
      } catch (e) {
        liste.fehler.push(`${LISTEN_ORDNER}/${datei}: ${e instanceof EingabeFehler ? e.message : 'nicht lesbar.'}`);
      }
      listen.push(liste);
    }
    return listen.sort((a, b) => a.name.localeCompare(b.name, 'de'));
  }

  async speichereListe(id: string, liste: Liste): Promise<void> {
    if (!gueltigeKennung(liste.id)) throw new EingabeFehler('Der Name der Liste ist nicht erlaubt.');
    const ordner = this.pfad(id, LISTEN_ORDNER);
    await fs.mkdir(ordner, { recursive: true });
    await schreibeSicher(path.join(ordner, `${liste.id}.json`), JSON.stringify({ format: 1, name: liste.name, eintraege: liste.eintraege }, null, 2) + '\n');
  }

  async loescheListe(id: string, liste: string): Promise<void> {
    if (!gueltigeKennung(liste)) throw new EingabeFehler('Der Name der Liste ist nicht erlaubt.');
    await fs.rm(this.pfad(id, LISTEN_ORDNER, `${liste}.json`), { force: true });
  }

  async speichereAblauf(id: string, eintraege: Eintrag[]): Promise<void> {
    await schreibeSicher(this.pfad(id, ABLAUF_DATEI), ablaufText(eintraege));
  }

  async vorlagen(id: string): Promise<VorlagenInfo[]> {
    const ordner = this.pfad(id, VORLAGEN_ORDNER);
    let eintraege;
    try {
      eintraege = await fs.readdir(ordner, { withFileTypes: true });
    } catch {
      return [];
    }
    const liste: VorlagenInfo[] = [];
    for (const e of eintraege) {
      if (!e.isDirectory() || e.name.startsWith('.')) continue;
      if (!gueltigeKennung(e.name)) {
        liste.push({ id: e.name, vorlage: null, fehler: [`Der Ordnername "${e.name}" enthält Zeichen, die nicht erlaubt sind.`], warnungen: [] });
        continue;
      }
      liste.push(await ladeVorlage(path.join(ordner, e.name), e.name));
    }
    return liste.sort((a, b) => (a.vorlage?.name ?? a.id).localeCompare(b.vorlage?.name ?? b.id, 'de'));
  }

  async medien(id: string): Promise<string[]> {
    try {
      const dateien = await alleDateien(this.pfad(id, MEDIEN_ORDNER));
      return dateien.filter((d) => BILD_ENDUNGEN.test(d)).sort((a, b) => a.localeCompare(b, 'de'));
    } catch {
      return [];
    }
  }

  async videos(id: string): Promise<VideoInfo[]> {
    const ordner = this.pfad(id, MEDIEN_ORDNER);
    const liste: VideoInfo[] = [];
    for (const pfad of (await alleDateien(ordner).catch(() => [])).filter((d) => VIDEO_ENDUNGEN.test(d))) {
      const voll = path.join(ordner, pfad);
      try {
        const { size, mtimeMs } = await fs.stat(voll);
        const stand = `${size}|${mtimeMs}`;
        let bekannt = this.#videos.get(voll);
        if (bekannt?.stand !== stand) {
          bekannt = { stand, info: { pfad, groesse: size, ...(await untersucheVideo(voll)) } };
          this.#videos.set(voll, bekannt);
        }
        liste.push(bekannt.info);
      } catch {
        // Wird gerade kopiert oder gelöscht. Ist die Datei fertig, meldet sich der Ordner noch einmal.
      }
    }
    return liste.sort((a, b) => a.pfad.localeCompare(b.pfad, 'de'));
  }

  /** Legt eine neue Produktion an, ohne `ort` im Standardordner. `inhalt` ist ein Ordner mit Vorlagen oder füllt den Vorlagenordner selbst und liefert vorbereitete Grafiken. */
  async anlegen(name: string, aufloesung: Aufloesung, inhalt?: string | ((vorlagenOrdner: string) => Promise<Eintrag[]>), ort: unknown = null): Promise<string> {
    const anzeigename = name.trim();
    if (!anzeigename) throw new EingabeFehler('Bitte einen Namen für die Produktion eingeben.');
    if (anzeigename.length > 100) throw new EingabeFehler('Der Name ist zu lang (höchstens 100 Zeichen).');
    const f: string[] = [];
    const a = pruefeAufloesung(aufloesung, 'Die Auflösung', f);
    if (!a) throw new EingabeFehler(f.join(' '));

    const ordner = await this.#pruefeOrdner(ort);
    const id = await this.freieKennung(anzeigename, ordner);
    const ziel = path.join(ordner, id);
    await fs.mkdir(path.join(ziel, VORLAGEN_ORDNER), { recursive: true });
    await fs.mkdir(path.join(ziel, MEDIEN_ORDNER), { recursive: true });
    if (typeof inhalt === 'function') {
      try {
        const eintraege = await inhalt(path.join(ziel, VORLAGEN_ORDNER));
        if (eintraege.length) await schreibeSicher(path.join(ziel, ABLAUF_DATEI), ablaufText(eintraege));
      } catch (e) {
        // Der Ordner ist gerade erst entstanden. Eine halbe Produktion soll nicht liegen bleiben.
        await fs.rm(ziel, { recursive: true, force: true });
        throw e;
      }
    } else if (inhalt && (await existiert(inhalt))) {
      await kopiereOrdner(inhalt, path.join(ziel, VORLAGEN_ORDNER));
    }
    const datei: ProduktionDatei = { format: 1, name: anzeigename, aufloesung: a };
    await schreibeSicher(path.join(ziel, PRODUKTION_DATEI), JSON.stringify(datei, null, 2) + '\n');
    this.#liegtIn(id, ordner, anzeigename, false);
    if (this.#woanders.has(id)) await this.#merkeOrte();
    return id;
  }

  /** Eine Kennung, die weder in diesem Ordner noch bei einer anderen Produktion vorkommt. */
  async freieKennung(name: string, ordner = this.ordner): Promise<string> {
    const basis = ordnerName(name);
    let id = basis;
    for (let i = 2; this.#woanders.has(id) || (await existiert(path.join(ordner, id))) || (await existiert(path.join(this.ordner, id))); i++) id = `${basis}-${i}`;
    return id;
  }

  /** Ändert Name oder Auflösung, legt ins Archiv oder holt zurück. Andere Einträge in produktion.json bleiben erhalten. */
  async aendern(id: string, aenderung: { name?: unknown; aufloesung?: unknown; archiviert?: boolean }): Promise<void> {
    if (!(await this.existiert(id))) throw new EingabeFehler(`Die Produktion "${id}" gibt es nicht.`);
    const datei = this.pfad(id, PRODUKTION_DATEI);
    const { wert } = leseJson(await fs.readFile(datei, 'utf8'), PRODUKTION_DATEI);
    const inhalt: Record<string, unknown> = typeof wert === 'object' && wert !== null && !Array.isArray(wert) ? { ...(wert as object) } : {};
    inhalt.format = 1;
    if (aenderung.name !== undefined) {
      if (typeof aenderung.name !== 'string' || !aenderung.name.trim()) throw new EingabeFehler('Bitte einen Namen für die Produktion eingeben.');
      if (aenderung.name.trim().length > 100) throw new EingabeFehler('Der Name ist zu lang (höchstens 100 Zeichen).');
      inhalt.name = aenderung.name.trim();
    }
    if (aenderung.aufloesung !== undefined) {
      const f: string[] = [];
      const a = pruefeAufloesung(aenderung.aufloesung, 'Die Auflösung', f);
      if (!a) throw new EingabeFehler(f.join(' '));
      inhalt.aufloesung = a;
    }
    if (aenderung.archiviert === true) inhalt.archiviert = true;
    else if (aenderung.archiviert === false) delete inhalt.archiviert;
    if (typeof inhalt.name !== 'string') inhalt.name = id;
    await schreibeSicher(datei, JSON.stringify(inhalt, null, 2) + '\n');
  }

  /** Nimmt eine Produktion mit allen Dateien weg. Mit `papierkorb` landet ihr Ordner dort, sonst ist er endgültig gelöscht. */
  async loesche(id: string, papierkorb?: (pfad: string) => Promise<void>): Promise<void> {
    if (!(await this.existiert(id))) throw new EingabeFehler(`Die Produktion "${id}" gibt es nicht.`);
    const ordner = this.pfad(id);
    if (papierkorb) {
      // Unter Windows kann eine Vorschau, die gerade zugeht, noch einen Moment lang eine Datei festhalten.
      for (let versuch = 1; ; versuch++) {
        try {
          await papierkorb(ordner);
          return await this.vergiss(id);
        } catch (e) {
          if (versuch < 5) {
            await new Promise((ok) => setTimeout(ok, 500));
            continue;
          }
          console.error('Produktion konnte nicht in den Papierkorb gelegt werden:', e);
          throw new EingabeFehler('Die Produktion ließ sich nicht in den Papierkorb legen. Vielleicht benutzt ein anderes Programm gerade eine ihrer Dateien. Sonst kannst du ihren Ordner auch selbst löschen.');
        }
      }
    }
    // Erst beiseite, dann löschen: Hält Windows eine Datei fest, bleibt keine halbe Produktion übrig.
    const beiseite = this.neben(id, `.geloescht-${randomUUID()}`);
    try {
      await verschiebe(ordner, beiseite, ORDNER_GEDULD);
    } catch (e) {
      console.error('Produktion konnte nicht gelöscht werden:', e);
      throw new EingabeFehler('Die Produktion ließ sich nicht löschen. Vielleicht benutzt ein anderes Programm gerade eine ihrer Dateien.');
    }
    await this.vergiss(id);
    await fs.rm(beiseite, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
