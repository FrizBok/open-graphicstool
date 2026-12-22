// Liest Tabellen aus Excel (.xlsx) und CSV. Alle Zellen kommen als Text heraus, so wie man sie in der Tabelle sieht.

import { EingabeFehler } from './fehler.ts';
import { leseZip } from './zip.ts';

export interface Blatt {
  name: string;
  zeilen: string[][];
}

export const MAX_ZEILEN = 5000;
export const MAX_SPALTEN = 200;

/** Leere Zeilen und leere Spalten am Rand fallen weg, alle Zeilen werden gleich lang. */
function aufraeumen(zeilen: string[][]): string[][] {
  const voll = zeilen.map((z) => z.map((x) => (x ?? '').trim())).filter((z) => z.some(Boolean));
  if (voll.length > MAX_ZEILEN) throw new EingabeFehler(`Die Tabelle hat mehr als ${MAX_ZEILEN} Zeilen.`);
  const breite = Math.max(0, ...voll.map((z) => z.findLastIndex(Boolean) + 1));
  if (breite > MAX_SPALTEN) throw new EingabeFehler(`Die Tabelle hat mehr als ${MAX_SPALTEN} Spalten.`);
  return voll.map((z) => Array.from({ length: breite }, (_, i) => z[i] ?? ''));
}

// ----- CSV -----

/** Excel speichert CSV je nach Version als UTF-8, UTF-16 oder in der alten Windows-Kodierung. */
function dekodiere(b: Buffer): string {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return new TextDecoder('windows-1252').decode(b);
  }
}

export function leseCsv(text: string): string[][] {
  let quelle = text.replace(/^\uFEFF/, '');
  // Erste Zeile "sep=;" gibt bei Excel das Trennzeichen an.
  const vorgabe = /^sep=(.)\r?\n/i.exec(quelle);
  if (vorgabe) quelle = quelle.slice(vorgabe[0].length);
  const ohneTexte = (quelle.split(/\r?\n/).find((z) => z.trim()) ?? '').replace(/"[^"]*"/g, '');
  const anzahl = (z: string) => ohneTexte.split(z).length;
  const trenner = vorgabe?.[1] ?? [';', '\t', ','].reduce((a, b) => (anzahl(b) > anzahl(a) ? b : a));

  const zeilen: string[][] = [[]];
  let feld = '';
  let imText = false;
  for (let i = 0; i < quelle.length; i++) {
    const c = quelle[i]!;
    if (imText) {
      if (c !== '"') feld += c;
      else if (quelle[i + 1] === '"') {
        feld += '"';
        i++;
      } else imText = false;
    } else if (c === '"' && !feld.trim()) {
      feld = '';
      imText = true;
    } else if (c === trenner) {
      zeilen.at(-1)!.push(feld);
      feld = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && quelle[i + 1] === '\n') i++;
      zeilen.at(-1)!.push(feld);
      feld = '';
      zeilen.push([]);
    } else feld += c;
  }
  zeilen.at(-1)!.push(feld);
  return zeilen;
}

// ----- Excel -----

const ZEICHEN: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function entschluessele(s: string): string {
  return s
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (ganz, k: string) => {
      if (k[0] !== '#') return ZEICHEN[k] ?? ganz;
      const nr = k[1]?.toLowerCase() === 'x' ? parseInt(k.slice(2), 16) : Number(k.slice(1));
      return nr > 0 && nr <= 0x10ffff ? String.fromCodePoint(nr) : ganz;
    })
    .replace(/_x([0-9A-F]{4})_/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
}

const attribut = (tag: string, name: string) => {
  const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag);
  return m ? entschluessele(m[1]!) : undefined;
};
/** Alle Vorkommen eines Elements: [Attribute, Inhalt]. */
const elemente = (xml: string, name: string): [string, string][] => [...xml.matchAll(new RegExp(`<${name}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</${name}>)`, 'g'))].map((m) => [m[1] ?? '', m[2] ?? '']);
/** Text aus <t>-Elementen, ohne Lautschrift-Zusätze. */
const texte = (xml: string) => entschluessele(elemente(xml.replace(/<rPh[\s\S]*?<\/rPh>/g, ''), 't').map(([, t]) => t).join(''));

const zz = (n: number) => String(n).padStart(2, '0');
/** Excel speichert Datum und Uhrzeit als Zahl: Tage seit Ende 1899, die Uhrzeit als Bruchteil. */
function zeitText(wert: number, ab1904: boolean): string {
  const minuten = Math.round(wert * 1440);
  const tage = Math.floor(minuten / 1440);
  const rest = minuten - tage * 1440;
  const uhrzeit = `${zz(Math.floor(rest / 60))}:${zz(rest % 60)}`;
  if (tage === 0) return uhrzeit;
  const d = new Date(Date.UTC(ab1904 ? 1904 : 1899, ab1904 ? 0 : 11, (ab1904 ? 1 : 30) + tage));
  const datum = `${zz(d.getUTCDate())}.${zz(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`;
  return rest === 0 ? datum : `${datum} ${uhrzeit}`;
}

const istZeitformat = (code: string) => /[dmyhs]/i.test(code.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '')) || /\[(h+|m+|s+)\]/i.test(code);

function spalte(bezug: string): number {
  let n = 0;
  for (const c of bezug.replace(/[^A-Z]/g, '')) n = n * 26 + c.charCodeAt(0) - 64;
  return n - 1;
}

async function leseExcel(datei: Buffer): Promise<Blatt[]> {
  const teile = new Map(leseZip(datei).map((d) => [d.pfad, d]));
  // Manche Programme setzen vor jedes Element ein Kürzel (<x:row>). Ohne Kürzel ist alles einheitlich.
  const xml = async (pfad: string) => ((await teile.get(pfad)?.lesen())?.toString('utf8') ?? '').replace(/<(\/?)[A-Za-z]\w*:/g, '<$1');
  const mappe = await xml('xl/workbook.xml');
  if (!mappe) throw new EingabeFehler('Die Datei ist keine lesbare Excel-Tabelle.');
  const ab1904 = /<workbookPr[^>]*date1904="(1|true)"/.test(mappe);
  const ziele = new Map(elemente(await xml('xl/_rels/workbook.xml.rels'), 'Relationship').map(([a]) => [attribut(a, 'Id'), attribut(a, 'Target') ?? '']));
  const gemeinsam = elemente(await xml('xl/sharedStrings.xml'), 'si').map(([, inhalt]) => texte(inhalt));

  const stile = await xml('xl/styles.xml');
  const formate = new Map(elemente(stile, 'numFmt').map(([a]) => [Number(attribut(a, 'numFmtId')), attribut(a, 'formatCode') ?? '']));
  const istZeit = elemente(elemente(stile, 'cellXfs')[0]?.[1] ?? '', 'xf').map(([a]) => {
    const nr = Number(attribut(a, 'numFmtId') ?? 0);
    return (nr >= 14 && nr <= 22) || (nr >= 45 && nr <= 47) || istZeitformat(formate.get(nr) ?? '');
  });

  const blaetter: Blatt[] = [];
  for (const [a] of elemente(elemente(mappe, 'sheets')[0]?.[1] ?? '', 'sheet')) {
    if ((attribut(a, 'state') ?? 'visible') !== 'visible') continue; // ausgeblendetes Blatt
    const ziel = ziele.get(attribut(a, 'r:id')) ?? '';
    const inhalt = await xml(ziel.startsWith('/') ? ziel.slice(1) : `xl/${ziel}`);
    const zeilen: string[][] = [];
    for (const [, zeile] of elemente(inhalt, 'row')) {
      const zellen: string[] = [];
      for (const [z, wert] of elemente(zeile, 'c')) {
        const nr = attribut(z, 'r') ? spalte(attribut(z, 'r')!) : zellen.length;
        if (nr < 0 || nr >= MAX_SPALTEN) continue;
        const roh = entschluessele(elemente(wert, 'v')[0]?.[1] ?? '');
        const zahl = Number(roh);
        let text: string;
        switch (attribut(z, 't')) {
          case 's':
            text = gemeinsam[zahl] ?? '';
            break;
          case 'inlineStr':
            text = texte(wert);
            break;
          case 'str':
            text = roh;
            break;
          case 'b':
            text = roh === '1' ? 'ja' : 'nein';
            break;
          case 'e':
            text = '';
            break;
          default:
            if (roh === '' || !Number.isFinite(zahl)) text = roh;
            else if (zahl >= 0 && istZeit[Number(attribut(z, 's') ?? 0)]) text = zeitText(zahl, ab1904);
            else text = String(Number(zahl.toPrecision(15))).replace('.', ',');
        }
        zellen[nr] = text;
      }
      zeilen.push(Array.from(zellen, (x) => x ?? ''));
      if (zeilen.length > 100_000) throw new EingabeFehler(`Die Tabelle hat mehr als ${MAX_ZEILEN} Zeilen.`);
    }
    blaetter.push({ name: attribut(a, 'name') ?? 'Tabelle', zeilen: aufraeumen(zeilen) });
  }
  return blaetter;
}

export async function leseTabelle(dateiname: string, datei: Buffer): Promise<Blatt[]> {
  if (/\.(csv|txt|tsv)$/i.test(dateiname)) return [{ name: dateiname.replace(/\.\w+$/, ''), zeilen: aufraeumen(leseCsv(dekodiere(datei))) }];
  if (/\.xls$/i.test(dateiname)) throw new EingabeFehler('Das alte Excel-Format .xls geht nicht. Speichere die Tabelle in Excel als .xlsx oder CSV.');
  if (/\.xls[xm]$/i.test(dateiname)) return leseExcel(datei);
  throw new EingabeFehler('Tabellen gehen als Excel-Datei (.xlsx) oder CSV.');
}
