// Liest und schreibt ZIP-Dateien. Entpackt wird mit dem eingebauten zlib in einem eigenen Thread,
// damit eine große Datei laufende Grafiken nicht aufhält.

import { promisify } from 'node:util';
import { crc32, deflateRaw, inflateRaw } from 'node:zlib';
import { EingabeFehler } from './fehler.ts';
import { gueltigeKennung } from './namen.ts';

const packe = promisify(deflateRaw) as (daten: Uint8Array) => Promise<Buffer>;
const entpacke = promisify(inflateRaw) as (daten: Uint8Array, optionen: { maxOutputLength: number }) => Promise<Buffer>;

export interface ZipDatei {
  /** Pfad mit "/", ohne "..", ohne versteckte Teile. */
  pfad: string;
  groesse: number;
  lesen(): Promise<Buffer>;
}

export const MAX_ENTPACKT = 1024 * 1024 * 1024;
export const MAX_DATEIEN = 5000;

function dekodiere(b: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return b.toString('latin1');
  }
}

/** Inhaltsverzeichnis der ZIP-Datei. Ordner, versteckte Dateien und Beigaben von macOS werden ausgelassen. */
export function leseZip(zip: Buffer): ZipDatei[] {
  const kaputt = () => new EingabeFehler('Die Datei ist keine lesbare ZIP-Datei oder beschädigt.');
  let ende = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 65535); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      ende = i;
      break;
    }
  }
  if (ende < 0) throw kaputt();
  const anzahl = zip.readUInt16LE(ende + 10);
  let p = zip.readUInt32LE(ende + 16);
  if (anzahl === 0xffff || p === 0xffffffff) throw new EingabeFehler('Dieses ZIP-Format (ZIP64) wird nicht unterstützt. Packe weniger oder kleinere Dateien ein.');
  if (anzahl > MAX_DATEIEN) throw new EingabeFehler(`Die ZIP-Datei enthält mehr als ${MAX_DATEIEN} Dateien.`);

  const dateien: ZipDatei[] = [];
  const pfade = new Set<string>();
  let gesamt = 0;
  try {
    for (let i = 0; i < anzahl; i++) {
      if (zip.readUInt32LE(p) !== 0x02014b50) throw kaputt();
      const merker = zip.readUInt16LE(p + 8);
      const verfahren = zip.readUInt16LE(p + 10);
      const pruefsumme = zip.readUInt32LE(p + 16);
      const gepackt = zip.readUInt32LE(p + 20);
      const groesse = zip.readUInt32LE(p + 24);
      const nameLaenge = zip.readUInt16LE(p + 28);
      const beginn = zip.readUInt32LE(p + 42);
      const name = dekodiere(zip.subarray(p + 46, p + 46 + nameLaenge)).replace(/\\/g, '/');
      p += 46 + nameLaenge + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32);

      const teile = name.split('/').filter((t) => t && t !== '.');
      if (teile.includes('..') || /^[a-z]:/i.test(name) || name.startsWith('/')) throw new EingabeFehler(`Die ZIP-Datei enthält einen unerlaubten Pfad: ${name.slice(0, 100)}`);
      if (name.endsWith('/') || !teile.length || teile[0] === '__MACOSX' || teile.some((t) => t.startsWith('.')) || teile.at(-1) === 'Thumbs.db') continue;
      if (!teile.every(gueltigeKennung)) throw new EingabeFehler(`Der Dateiname "${name.slice(0, 200)}" ist zu lang oder unter Windows nicht erlaubt.`);
      if (merker & 1) throw new EingabeFehler('Die ZIP-Datei ist mit einem Passwort geschützt. Packe sie bitte ohne Passwort.');
      if (verfahren !== 0 && verfahren !== 8) throw new EingabeFehler('Die ZIP-Datei benutzt ein ungewöhnliches Packverfahren. Packe sie bitte mit dem Explorer oder Finder.');
      gesamt += groesse;
      if (gesamt > MAX_ENTPACKT) throw new EingabeFehler('Der Inhalt der ZIP-Datei ist zu groß (höchstens 1 GB).');
      const pfad = teile.join('/');
      if (pfade.has(pfad.toLowerCase())) throw new EingabeFehler(`Die Datei "${pfad}" kommt in der ZIP-Datei doppelt vor.`);
      pfade.add(pfad.toLowerCase());

      const daten = beginn + 30 + zip.readUInt16LE(beginn + 26) + zip.readUInt16LE(beginn + 28);
      if (zip.readUInt32LE(beginn) !== 0x04034b50 || daten + gepackt > zip.length) throw kaputt();
      dateien.push({
        pfad,
        groesse,
        async lesen() {
          const roh = zip.subarray(daten, daten + gepackt);
          let inhalt: Buffer;
          try {
            inhalt = verfahren === 0 ? roh : await entpacke(roh, { maxOutputLength: Math.max(1, groesse) });
          } catch {
            throw kaputt();
          }
          if (inhalt.length !== groesse || crc32(inhalt) !== pruefsumme) throw kaputt();
          return inhalt;
        },
      });
    }
  } catch (e) {
    throw e instanceof RangeError ? kaputt() : e;
  }
  return dateien;
}

/** Schon gepackte Formate noch einmal zu packen kostet nur Zeit. */
const GEPACKT = /\.(png|jpe?g|gif|webp|avif|webm|mp4|mov|mp3|ogg|woff2?|zip)$/i;

/** Schreibt eine ZIP-Datei Stück für Stück. Immer nur eine Datei liegt im Speicher. */
export async function* schreibeZip(dateien: { pfad: string; lesen: () => Promise<Buffer> }[], jetzt = new Date()): AsyncGenerator<Buffer> {
  const zeit = (jetzt.getHours() << 11) | (jetzt.getMinutes() << 5) | (jetzt.getSeconds() >> 1);
  const datum = ((jetzt.getFullYear() - 1980) << 9) | ((jetzt.getMonth() + 1) << 5) | jetzt.getDate();
  const verzeichnis: Buffer[] = [];
  let stelle = 0;
  for (const d of dateien) {
    const roh = await d.lesen();
    const gepackt = GEPACKT.test(d.pfad) ? null : await packe(roh);
    const daten = gepackt && gepackt.length < roh.length ? gepackt : roh;
    const name = Buffer.from(d.pfad, 'utf8');
    // Diese 26 Bytes stehen gleich in beiden Köpfen.
    const angaben = Buffer.alloc(26);
    angaben.writeUInt16LE(20, 0);
    angaben.writeUInt16LE(0x800, 2); // Namen in UTF-8
    angaben.writeUInt16LE(daten === roh ? 0 : 8, 4);
    angaben.writeUInt16LE(zeit, 6);
    angaben.writeUInt16LE(datum, 8);
    angaben.writeUInt32LE(crc32(roh), 10);
    angaben.writeUInt32LE(daten.length, 14);
    angaben.writeUInt32LE(roh.length, 18);
    angaben.writeUInt16LE(name.length, 22);
    const ende = Buffer.alloc(14);
    ende.writeUInt32LE(stelle, 10);
    verzeichnis.push(Buffer.concat([Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), angaben, ende, name]));
    const kopf = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), angaben, name]);
    yield kopf;
    yield daten;
    stelle += kopf.length + daten.length;
  }
  const alles = Buffer.concat(verzeichnis);
  const schluss = Buffer.alloc(22);
  schluss.writeUInt32LE(0x06054b50, 0);
  schluss.writeUInt16LE(dateien.length, 8);
  schluss.writeUInt16LE(dateien.length, 10);
  schluss.writeUInt32LE(alles.length, 12);
  schluss.writeUInt32LE(stelle, 16);
  yield Buffer.concat([alles, schluss]);
}
