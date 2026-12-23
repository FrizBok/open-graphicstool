// Alles, was in eine Produktion hinein- oder aus ihr herauskommt: ZIP-Dateien, Vorlagen als Text, HTML-Seiten, Videos, Bilder.

import { randomUUID } from 'node:crypto';
import { createWriteStream, promises as fs } from 'node:fs';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { EingabeFehler } from './fehler.ts';
import { dateiName, gueltigeKennung, ordnerName } from './namen.ts';
import { ABLAUF_DATEI, alleDateien, BILD_ENDUNGEN, kopiereOrdner, LISTEN_ORDNER, MEDIEN_ORDNER, ORDNER_GEDULD, PRODUKTION_DATEI, schreibeSicher, verschiebe, VORLAGE_DATEI, VORLAGE_HTML, VORLAGEN_ORDNER, type Produktionen } from './produktionen.ts';
import { untersucheVideo, VIDEO_ENDUNGEN } from './videodatei.ts';
import { leseJson, pruefeVorlage, verweise } from './vorlage.ts';
import { fuegeZusammen, zerlegeText } from './vorlagentext.ts';
import { leseZip, MAX_DATEIEN, schreibeZip, type ZipDatei } from './zip.ts';

/** "einrichten": eine HTML-Seite ohne Feldbeschreibung. Sie liegt im Vorlagenordner, die Oberfläche fragt nach den Feldern. */
export type ImportErgebnis = { art: 'produktionen'; produktionen: { id: string; name: string }[] } | { art: 'vorlagen'; vorlagen: string[] } | { art: 'einrichten'; vorlage: string };

/** Die Vorlage ist unbrauchbar. `meldungen` gehen als Liste an die Oberfläche und von dort an Claude zurück. */
export class VorlagenFehler extends EingabeFehler {
  readonly meldungen: string[];
  constructor(meldungen: string[]) {
    super(meldungen.join(' '));
    this.meldungen = meldungen;
  }
}

/** Vorlagen aus der ZIP-Datei gibt es schon. Die Bedienung fragt nach und schickt den Import mit `ersetzen` noch einmal. */
export class KonfliktFehler extends Error {
  readonly vorhanden: string[];
  constructor(vorhanden: string[]) {
    super(vorhanden.length === 1 ? `Die Vorlage "${vorhanden[0]}" gibt es in dieser Produktion schon.` : `Diese Vorlagen gibt es in der Produktion schon: ${vorhanden.join(', ')}.`);
    this.vorhanden = vorhanden;
  }
}

const elternOrdner = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const unterhalb = (p: string, ordner: string) => ordner === '' || p.startsWith(ordner + '/');
const relativ = (p: string, ordner: string) => (ordner === '' ? p : p.slice(ordner.length + 1));

/** Ordner, in denen `datei` liegt. Treffer innerhalb eines anderen Treffers zählen nicht. */
function wurzeln(dateien: ZipDatei[], datei: string): string[] {
  const alle = dateien.filter((d) => d.pfad.split('/').at(-1) === datei).map((d) => elternOrdner(d.pfad));
  return alle.filter((w) => !alle.some((x) => x !== w && unterhalb(w, x)));
}

const weg = (ordner: string) => fs.rm(ordner, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

async function entpackeNach(ziel: string, dateien: ZipDatei[], wurzel: string, erlaubt: (rel: string) => boolean): Promise<void> {
  await fs.mkdir(ziel, { recursive: true });
  for (const d of dateien) {
    if (!unterhalb(d.pfad, wurzel)) continue;
    const rel = relativ(d.pfad, wurzel);
    if (!erlaubt(rel)) continue;
    const datei = path.join(ziel, ...rel.split('/'));
    await fs.mkdir(path.dirname(datei), { recursive: true });
    await fs.writeFile(datei, await d.lesen());
  }
}

async function existiert(p: string): Promise<boolean> {
  return fs.access(p).then(
    () => true,
    () => false,
  );
}

const PRODUKTIONS_TEILE = [VORLAGEN_ORDNER, MEDIEN_ORDNER, LISTEN_ORDNER];

async function importiereProduktion(produktionen: Produktionen, dateien: ZipDatei[], wurzel: string, dateiname: string): Promise<{ id: string; name: string }> {
  const vorlaeufig = path.join(produktionen.ordner, `.import-${randomUUID()}`);
  try {
    await entpackeNach(vorlaeufig, dateien, wurzel, (rel) => rel === PRODUKTION_DATEI || rel === ABLAUF_DATEI || PRODUKTIONS_TEILE.some((t) => rel.startsWith(t + '/')));
    for (const t of [VORLAGEN_ORDNER, MEDIEN_ORDNER]) await fs.mkdir(path.join(vorlaeufig, t), { recursive: true });

    const datei = path.join(vorlaeufig, PRODUKTION_DATEI);
    const { wert, fehler } = leseJson(await fs.readFile(datei, 'utf8'), PRODUKTION_DATEI);
    if (fehler || typeof wert !== 'object' || wert === null || Array.isArray(wert)) throw new EingabeFehler(fehler ?? `${PRODUKTION_DATEI} muss ein JSON-Objekt sein.`);
    // Wer eine Sicherung einliest, will damit arbeiten. Sie kommt deshalb nie ins Archiv.
    const { archiviert: _, ...inhalt } = wert as Record<string, unknown>;
    const grundname = typeof inhalt.name === 'string' && inhalt.name.trim() ? inhalt.name.trim() : wurzel.split('/').at(-1) || dateiname || 'Produktion';

    // Eine vorhandene Produktion wird nie überschrieben, die neue bekommt eine Nummer.
    const namen = new Set((await produktionen.liste()).map((p) => p.name));
    let name = grundname;
    for (let i = 2; namen.has(name); i++) name = `${grundname} (${i})`;
    const basis = ordnerName(name);
    let id = basis;
    for (let i = 2; await existiert(path.join(produktionen.ordner, id)); i++) id = `${basis}-${i}`;

    await fs.writeFile(datei, JSON.stringify({ ...inhalt, name }, null, 2) + '\n');
    await verschiebe(vorlaeufig, path.join(produktionen.ordner, id), ORDNER_GEDULD);
    return { id, name };
  } finally {
    await weg(vorlaeufig);
  }
}

/**
 * Legt Vorlagen an oder ersetzt sie. Erst entsteht alles in einem Ordner daneben, dann wird getauscht: Geht dabei etwas
 * schief, bleiben die vorhandenen Vorlagen unberührt. Ersetzte landen in `ablage`, ohne `ablage` sind sie weg.
 */
async function tauscheEin<T extends { id: string }>(produktionen: Produktionen, produktion: string, ziele: T[], fuelle: (z: T, ordner: string) => Promise<unknown>, ablage?: string): Promise<void> {
  const ordner = produktionen.pfad(produktion, VORLAGEN_ORDNER);
  const vorlaeufig = path.join(produktionen.ordner, `.import-${randomUUID()}`);
  const alte = ablage ?? path.join(vorlaeufig, 'alt');
  try {
    for (const z of ziele) await fuelle(z, path.join(vorlaeufig, 'neu', z.id));
    await fs.mkdir(alte, { recursive: true });
    await fs.mkdir(ordner, { recursive: true });
    for (const z of ziele) {
      const ziel = path.join(ordner, z.id);
      const alt = path.join(alte, z.id);
      const gabEs = await existiert(ziel);
      if (gabEs) await verschiebe(ziel, alt, ORDNER_GEDULD);
      try {
        await verschiebe(path.join(vorlaeufig, 'neu', z.id), ziel, ORDNER_GEDULD);
      } catch (e) {
        if (gabEs) await verschiebe(alt, ziel, ORDNER_GEDULD);
        throw e;
      }
    }
  } finally {
    await weg(vorlaeufig);
  }
}

/** Tauscht Vorlagen mit dem Stand, der in `ablage` liegt. Fehlt eine auf einer Seite, wechselt nur die andere. Zweimal getauscht ist alles wie vorher. */
export async function tauscheVorlagen(produktionen: Produktionen, produktion: string, ids: string[], ablage: string): Promise<void> {
  for (const id of ids) {
    const da = produktionen.pfad(produktion, VORLAGEN_ORDNER, id);
    const dort = path.join(ablage, id);
    const zwischen = path.join(ablage, `.${randomUUID()}`);
    const gabEs = await existiert(da);
    if (gabEs) await verschiebe(da, zwischen, ORDNER_GEDULD);
    try {
      if (await existiert(dort)) await verschiebe(dort, da, ORDNER_GEDULD);
    } catch (e) {
      if (gabEs) await verschiebe(zwischen, da, ORDNER_GEDULD);
      throw e;
    }
    if (gabEs) await verschiebe(zwischen, dort, ORDNER_GEDULD);
  }
}

/** Kopiert Vorlagen aus einer anderen Produktion, dazu die Bilder, die ihre Beispiele zeigen. Vorhandene Bilder bleiben. */
export async function uebernehmeVorlagen(produktionen: Produktionen, von: string, nach: string, ids: string[], opt: { ersetzen: boolean; ablage?: string }): Promise<ImportErgebnis> {
  const quelle = await produktionen.vorlagen(von);
  const gewaehlt = ids.map((id) => quelle.find((v) => v.id === id && gueltigeKennung(id)));
  if (!gewaehlt.length || gewaehlt.some((v) => !v)) throw new EingabeFehler('Diese Vorlage gibt es in der anderen Produktion nicht mehr.');
  const vorhanden: string[] = [];
  for (const v of gewaehlt) if (await existiert(produktionen.pfad(nach, VORLAGEN_ORDNER, v!.id))) vorhanden.push(v!.vorlage?.name ?? v!.id);
  if (vorhanden.length && !opt.ersetzen) throw new KonfliktFehler(vorhanden);
  await tauscheEin(produktionen, nach, gewaehlt.map((v) => ({ id: v!.id })), (z, ordner) => kopiereOrdner(produktionen.pfad(von, VORLAGEN_ORDNER, z.id), ordner), opt.ablage);

  const medien = await produktionen.medien(von);
  for (const f of gewaehlt.flatMap((v) => v!.vorlage?.felder ?? [])) {
    if (f.typ !== 'bild' || typeof f.beispiel !== 'string' || !medien.includes(f.beispiel)) continue;
    const ziel = produktionen.pfad(nach, MEDIEN_ORDNER, ...f.beispiel.split('/'));
    if (await existiert(ziel)) continue;
    await fs.mkdir(path.dirname(ziel), { recursive: true });
    await fs.copyFile(produktionen.pfad(von, MEDIEN_ORDNER, ...f.beispiel.split('/')), ziel);
  }
  return { art: 'vorlagen', vorlagen: ids };
}

export async function importiereZip(produktionen: Produktionen, zip: Buffer, opt: { dateiname: string; produktion: string | null; ersetzen: boolean; ablage?: string }): Promise<ImportErgebnis> {
  const dateien = leseZip(zip);
  const dateiname = opt.dateiname.replace(/\.zip$/i, '');

  const prods = wurzeln(dateien, PRODUKTION_DATEI);
  if (prods.length) {
    const fertig: { id: string; name: string }[] = [];
    for (const w of prods) fertig.push(await importiereProduktion(produktionen, dateien, w, dateiname));
    return { art: 'produktionen', produktionen: fertig };
  }

  const vorlagen = wurzeln(dateien, VORLAGE_DATEI);
  const seite = vorlagen.length ? null : hauptseite(dateien);
  if (!vorlagen.length && !seite) throw new EingabeFehler(`In der ZIP-Datei ist weder eine Produktion (${PRODUKTION_DATEI}) noch eine Vorlage (${VORLAGE_DATEI}) noch eine HTML-Seite.`);
  if (!opt.produktion) throw new EingabeFehler('Bitte zuerst eine Produktion auswählen, in die die Vorlagen sollen.');
  if (seite) return importiereSeite(produktionen, opt.produktion, dateien, seite, dateiname);
  const ordner = produktionen.pfad(opt.produktion, VORLAGEN_ORDNER);
  const ziele = vorlagen.map((wurzel) => {
    const name = wurzel.split('/').at(-1) || dateiname;
    return { wurzel, id: gueltigeKennung(name) ? name : ordnerName(name) };
  });
  const doppelt = ziele.find((z, i) => ziele.some((y, j) => j < i && y.id.toLowerCase() === z.id.toLowerCase()));
  if (doppelt) throw new EingabeFehler(`Die ZIP-Datei enthält zwei Vorlagen mit dem Ordnernamen "${doppelt.id}".`);
  const vorhanden: string[] = [];
  for (const z of ziele) if (await existiert(path.join(ordner, z.id))) vorhanden.push(z.id);
  if (vorhanden.length && !opt.ersetzen) throw new KonfliktFehler(vorhanden);

  await tauscheEin(produktionen, opt.produktion, ziele, (z, ordner) => entpackeNach(ordner, dateien, z.wurzel, () => true), opt.ablage);
  return { art: 'vorlagen', vorlagen: ziele.map((z) => z.id) };
}

// ----- Bilder -----

/** Passt der Inhalt zur Endung? Fängt zum Beispiel umbenannte iPhone-Fotos (HEIC) ab, die kein Browser zeigt. */
function istBild(endung: string, b: Buffer): boolean {
  const text = (von: number, bis: number) => b.toString('latin1', von, bis);
  switch (endung) {
    case '.png':
      return text(1, 4) === 'PNG';
    case '.jpg':
    case '.jpeg':
      return b[0] === 0xff && b[1] === 0xd8;
    case '.gif':
      return text(0, 3) === 'GIF';
    case '.webp':
      return text(8, 12) === 'WEBP';
    case '.avif':
      return text(4, 8) === 'ftyp' && /avi[fs]/.test(text(8, 40));
    case '.svg':
      return /<svg[\s>]/i.test(b.toString('utf8'));
    default:
      return false;
  }
}

// ----- Vorlagen als Text, eigene HTML-Seiten, Videos -----

/** "Bauchbinde Gäste" → "bauchbinde-gaeste". */
const vorlagenKennung = (name: string) => (/[a-z0-9]/i.test(name.normalize('NFKD')) ? ordnerName(name).toLowerCase() : 'vorlage');

async function freieKennung(ordner: string, name: string): Promise<string> {
  const basis = vorlagenKennung(name);
  let id = basis;
  for (let i = 2; await existiert(path.join(ordner, id)); i++) id = `${basis}-${i}`;
  return id;
}

/** Legt die mitgelieferte Schrift dazu, wenn eine Seite sie benutzt und sie noch fehlt. */
async function ergaenzeSchrift(ordner: string, html: string, schrift: string | undefined): Promise<void> {
  if (!schrift || !verweise(VORLAGE_HTML, html).includes('schrift/schrift.css')) return;
  if (!(await existiert(path.join(ordner, 'schrift')))) await kopiereOrdner(schrift, path.join(ordner, 'schrift'));
}

/** Übernimmt eine Vorlage, die als ein Text kommt, zum Beispiel eine Antwort aus dem Claude-Chat oder eine einzelne HTML-Datei. */
export async function importiereText(produktionen: Produktionen, text: string, opt: { name: string; produktion: string; ersetzen: boolean; schrift?: string; ablage?: string }): Promise<ImportErgebnis> {
  const { html, beschreibung } = zerlegeText(text);
  const ordner = produktionen.pfad(opt.produktion, VORLAGEN_ORDNER);
  await fs.mkdir(ordner, { recursive: true });
  if (beschreibung === null) {
    const id = await freieKennung(ordner, opt.name || /<title[^>]*>([^<]*)</i.exec(html)?.[1] || 'vorlage');
    await fs.mkdir(path.join(ordner, id));
    await fs.writeFile(path.join(ordner, id, VORLAGE_HTML), html);
    await ergaenzeSchrift(path.join(ordner, id), html, opt.schrift);
    return { art: 'einrichten', vorlage: id };
  }

  const { wert, fehler } = leseJson(beschreibung, 'Die Feldbeschreibung (id="vorlage")');
  if (fehler) throw new VorlagenFehler([fehler]);
  const geprueft = pruefeVorlage(wert);
  if (!geprueft.vorlage) throw new VorlagenFehler(geprueft.fehler);

  // Dieselbe Vorlage noch einmal: am Namen erkannt, auch wenn ihr Ordner anders heißt.
  const name = geprueft.vorlage.name;
  const gleich = (await produktionen.vorlagen(opt.produktion)).find((v) => v.vorlage?.name.toLowerCase() === name.toLowerCase() || v.id.toLowerCase() === vorlagenKennung(name));
  if (gleich && !opt.ersetzen) throw new KonfliktFehler([gleich.vorlage?.name ?? gleich.id]);
  const id = gleich?.id ?? (await freieKennung(ordner, name));
  const ziel = path.join(ordner, id);
  if (gleich && opt.ablage) await kopiereOrdner(ziel, path.join(opt.ablage, id));
  await fs.mkdir(ziel, { recursive: true });
  // Schriften und Bilder im Ordner bleiben liegen. Die Beschreibung kommt zuletzt, damit nie eine halbe Vorlage gilt.
  await ergaenzeSchrift(ziel, html, opt.schrift);
  await schreibeSicher(path.join(ziel, VORLAGE_HTML), html);
  await schreibeSicher(path.join(ziel, VORLAGE_DATEI), JSON.stringify(wert, null, 2) + '\n');
  return { art: 'vorlagen', vorlagen: [id] };
}

/** Eine Vorlage als ein Text, so wie importiereText ihn wieder annimmt. */
export async function vorlageAlsText(produktionen: Produktionen, produktion: string, id: string): Promise<string> {
  const lies = (datei: string) => fs.readFile(produktionen.pfad(produktion, VORLAGEN_ORDNER, id, datei), 'utf8');
  try {
    return fuegeZusammen(await lies(VORLAGE_HTML), await lies(VORLAGE_DATEI));
  } catch {
    throw new EingabeFehler('Diese Vorlage gibt es nicht mehr.');
  }
}

/** Die Seite, die in einer ZIP-Datei ohne Feldbeschreibung die Grafik ist: möglichst weit oben, am liebsten index.html. */
function hauptseite(dateien: ZipDatei[]): ZipDatei | null {
  const seiten = dateien.filter((d) => /\.html?$/i.test(d.pfad));
  if (!seiten.length) return null;
  const tiefe = (d: ZipDatei) => d.pfad.split('/').length;
  const oben = seiten.filter((d) => tiefe(d) === Math.min(...seiten.map(tiefe)));
  const index = oben.filter((d) => /(^|\/)index\.html?$/i.test(d.pfad));
  if (index.length === 1) return index[0]!;
  if (oben.length === 1) return oben[0]!;
  throw new EingabeFehler(`In der ZIP-Datei sind mehrere HTML-Seiten (${oben.slice(0, 4).map((d) => d.pfad.split('/').at(-1)).join(', ')}). Packe jede Grafik mit ihren Dateien in eine eigene ZIP-Datei.`);
}

async function importiereSeite(produktionen: Produktionen, produktion: string, dateien: ZipDatei[], seite: ZipDatei, name: string): Promise<ImportErgebnis> {
  const ordner = produktionen.pfad(produktion, VORLAGEN_ORDNER);
  await fs.mkdir(ordner, { recursive: true });
  const wurzel = elternOrdner(seite.pfad);
  const id = await freieKennung(ordner, wurzel.split('/').at(-1) || name);
  const vorlaeufig = path.join(produktionen.ordner, `.import-${randomUUID()}`);
  try {
    await entpackeNach(vorlaeufig, dateien, wurzel, () => true);
    const alt = path.join(vorlaeufig, seite.pfad.split('/').at(-1)!);
    if (path.basename(alt) !== VORLAGE_HTML) await verschiebe(alt, path.join(vorlaeufig, VORLAGE_HTML));
    await verschiebe(vorlaeufig, path.join(ordner, id), ORDNER_GEDULD);
  } finally {
    await weg(vorlaeufig);
  }
  return { art: 'einrichten', vorlage: id };
}

/** Legt eine leere Video-Vorlage an. Danach kommen die Videos und zuletzt die Feldbeschreibung. */
export async function neueVideoVorlage(produktionen: Produktionen, produktion: string, name: string, quelle: string, schrift?: string): Promise<string> {
  const ordner = produktionen.pfad(produktion, VORLAGEN_ORDNER);
  await fs.mkdir(ordner, { recursive: true });
  const id = await freieKennung(ordner, name);
  await kopiereOrdner(quelle, path.join(ordner, id));
  if (schrift) await kopiereOrdner(schrift, path.join(ordner, id, 'schrift'));
  return id;
}

/** Schreibt Beschreibung und Seite einer vorhandenen Vorlage. Geprüft wird vorher, eine fehlerhafte kommt nicht auf die Platte. */
export async function speichereVorlage(produktionen: Produktionen, produktion: string, id: string, beschreibung: unknown, html: unknown, ablage?: string): Promise<void> {
  const ordner = produktionen.pfad(produktion, VORLAGEN_ORDNER, id);
  if (!(await existiert(path.join(ordner, VORLAGE_HTML)))) throw new EingabeFehler('Diese Vorlage gibt es nicht mehr.');
  const { vorlage, fehler } = pruefeVorlage(beschreibung);
  if (!vorlage) throw new VorlagenFehler(fehler);
  if (html !== undefined && (typeof html !== 'string' || !/<\/html>\s*$/i.test(html))) throw new EingabeFehler('Die HTML-Seite ist nicht vollständig.');
  if (ablage) await kopiereOrdner(ordner, path.join(ablage, id));
  if (html !== undefined) {
    await schreibeSicher(path.join(ordner, VORLAGE_HTML), html as string);
  }
  await schreibeSicher(path.join(ordner, VORLAGE_DATEI), JSON.stringify(beschreibung, null, 2) + '\n');
}

/** Nimmt eine Vorlage samt Dateien weg. Mit `ablage` liegt sie danach dort. */
export async function loescheVorlage(produktionen: Produktionen, produktion: string, id: string, ablage?: string): Promise<void> {
  const ordner = produktionen.pfad(produktion, VORLAGEN_ORDNER, id);
  if (!(await existiert(ordner))) throw new EingabeFehler('Diese Vorlage gibt es nicht mehr.');
  if (ablage) {
    await fs.mkdir(ablage, { recursive: true });
    return verschiebe(ordner, path.join(ablage, id), ORDNER_GEDULD);
  }
  // Erst beiseite, dann löschen: Hält Windows eine Datei fest, bleibt keine halbe Vorlage übrig.
  const beiseite = path.join(produktionen.ordner, `.geloescht-${randomUUID()}`);
  await verschiebe(ordner, beiseite, ORDNER_GEDULD);
  await weg(beiseite);
}

/** WebM und Matroska beginnen immer mit diesen vier Bytes. */
const istWebm = (b: Buffer) => b.length > 4 && b.readUInt32BE(0) === 0x1a45dfa3;

/** Legt ein Video in den Ordner einer Vorlage. Eine vorhandene Datei mit diesem Namen wird ersetzt. */
export async function speichereVideo(produktionen: Produktionen, produktion: string, id: string, name: string, inhalt: Buffer): Promise<void> {
  if (!/^[a-z0-9-]{1,40}\.webm$/.test(name) || !istWebm(inhalt)) throw new EingabeFehler('Das ist kein WebM-Video. Nur WebM kann in OBS durchsichtig sein. Exportiere das Video bitte als WebM (VP9 mit Alphakanal).');
  const ordner = produktionen.pfad(produktion, VORLAGEN_ORDNER, id);
  if (!(await existiert(path.join(ordner, VORLAGE_HTML)))) throw new EingabeFehler('Diese Vorlage gibt es nicht mehr.');
  await fs.writeFile(path.join(ordner, name), inhalt);
}

// ----- Produktion als ZIP -----

export const MAX_EXPORT = 1024 * 1024 * 1024;

/** Die Dateien, die zu einer Produktion gehören. Alles andere im Ordner bleibt beim Sichern und Abgleichen außen vor. */
export const produktionsDateien = async (ordner: string): Promise<string[]> =>
  (await alleDateien(ordner)).filter((p) => p === PRODUKTION_DATEI || p === ABLAUF_DATEI || PRODUKTIONS_TEILE.some((t) => p.startsWith(t + '/'))).filter((p) => !p.endsWith('.tmp') && !p.endsWith('/Thumbs.db'));

/** Die ganze Produktion als ZIP-Datei, so wie importiereZip sie wieder annimmt. */
export async function exportiere(produktionen: Produktionen, id: string): Promise<AsyncGenerator<Buffer>> {
  if (!(await produktionen.existiert(id))) throw new EingabeFehler('Diese Produktion gibt es nicht.');
  const ordner = produktionen.pfad(id);
  const pfade = await produktionsDateien(ordner);
  let gesamt = 0;
  for (const p of pfade) gesamt += (await fs.stat(path.join(ordner, p))).size;
  if (gesamt > MAX_EXPORT || pfade.length > MAX_DATEIEN) throw new EingabeFehler('Die Produktion ist zu groß für eine ZIP-Datei (höchstens 1 GB). Kopiere stattdessen ihren Ordner.');
  return schreibeZip(pfade.map((pfad) => ({ pfad, lesen: () => fs.readFile(path.join(ordner, pfad)) })));
}

/** Speichert ein Bild im Medienordner und gibt seinen Pfad darin zurück. Vorhandene Dateien werden nie überschrieben. */
export async function speichereBild(produktionen: Produktionen, produktion: string, ordner: string, dateiname: string, inhalt: Buffer): Promise<string> {
  const endung = path.extname(dateiname).toLowerCase();
  if (!BILD_ENDUNGEN.test(dateiname)) throw new EingabeFehler('Nur Bilder lassen sich hochladen: PNG, JPG, SVG, WebP, GIF oder AVIF.');
  if (!istBild(endung, inhalt)) throw new EingabeFehler(`"${dateiname}" ist kein gültiges ${endung.slice(1).toUpperCase()}-Bild. Speichere es bitte als PNG oder JPG und versuche es noch einmal.`);
  const teile = ordner.split(/[\\/]+/).filter(Boolean);
  if (teile.length > 4 || !teile.every(gueltigeKennung)) throw new EingabeFehler('Der Ordnername ist nicht erlaubt.');
  const ziel = produktionen.pfad(produktion, MEDIEN_ORDNER, ...teile);
  await fs.mkdir(ziel, { recursive: true });
  const stamm = ordnerName(path.basename(dateiname, path.extname(dateiname)));
  for (let i = 1; ; i++) {
    const name = `${stamm}${i > 1 ? `-${i}` : ''}${endung}`;
    try {
      await fs.writeFile(path.join(ziel, name), inhalt, { flag: 'wx' });
      return [...teile, name].join('/');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
  }
}

// ----- Videos für MAZen -----

const VIDEO_ORDNER = 'videos';
/** Vorläufige Dateien, die gerade geschrieben werden. */
const imGang = new Set<string>();

/**
 * Schreibt ein Video beim Hochladen direkt auf die Festplatte, deshalb darf es beliebig groß sein.
 * Zurück kommt sein Pfad im Medienordner. Vorhandene Dateien werden nie überschrieben.
 */
export async function speichereMaz(produktionen: Produktionen, produktion: string, dateiname: string, inhalt: Readable): Promise<string> {
  const endung = path.extname(dateiname).toLowerCase();
  if (!VIDEO_ENDUNGEN.test(dateiname)) throw new EingabeFehler('Als MAZ gehen MP4, MOV und WebM. Speichere das Video bitte als MP4 (H.264 mit AAC-Ton).');
  const ordner = produktionen.pfad(produktion, MEDIEN_ORDNER, VIDEO_ORDNER);
  await fs.mkdir(ordner, { recursive: true });
  // Reste von einem Hochladen, das mitten im Programmende steckte.
  for (const d of await fs.readdir(ordner)) if (/^\.maz-.*\.tmp$/.test(d) && !imGang.has(d)) await weg(path.join(ordner, d));

  const vorlaeufig = `.maz-${randomUUID()}.tmp`;
  const tmp = path.join(ordner, vorlaeufig);
  imGang.add(vorlaeufig);
  try {
    await pipeline(inhalt, createWriteStream(tmp));
    const { fehler } = await untersucheVideo(tmp);
    if (fehler) throw new EingabeFehler(`„${dateiname}“: ${fehler}`);
    const stamm = dateiName(path.basename(dateiname, path.extname(dateiname)));
    let name = stamm + endung;
    for (let i = 2; await existiert(path.join(ordner, name)); i++) name = `${stamm} ${i}${endung}`;
    await verschiebe(tmp, path.join(ordner, name));
    return `${VIDEO_ORDNER}/${name}`;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOSPC') throw new EingabeFehler('Auf der Festplatte des Grafik-PCs ist nicht genug Platz für dieses Video.');
    throw e;
  } finally {
    await weg(tmp);
    imGang.delete(vorlaeufig);
  }
}

export async function loescheMaz(produktionen: Produktionen, produktion: string, pfad: string): Promise<void> {
  if (!(await produktionen.videos(produktion)).some((v) => v.pfad === pfad)) throw new EingabeFehler('Dieses Video gibt es nicht mehr.');
  await weg(produktionen.pfad(produktion, MEDIEN_ORDNER, ...pfad.split('/')));
}
