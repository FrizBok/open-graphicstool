// Prüfung von vorlage.json. Alle Meldungen sind auf Deutsch und so formuliert,
// dass man sie direkt an Claude zurückgeben kann.

import { gueltigeKennung } from './namen.ts';
import { normalisiereDarts } from './darts.ts';
import { MAX_ABSCHNITT, normalisiereSpieluhr } from './spieluhr.ts';
import { normalisiereUhr } from './uhr.ts';
import {
  FELDTYPEN,
  MAX_EBENE,
  MAX_STANDZEIT,
  MAX_SEITE,
  MIN_SEITE,
  STANDARD_AUFLOESUNG,
  type Aufloesung,
  type AuswahlOption,
  type Feld,
  type Feldtyp,
  type Feldwert,
  type Felddaten,
  type Spieluhr,
  type Vorlage,
} from './typen.ts';

export interface Pruefergebnis {
  vorlage: Vorlage | null;
  fehler: string[];
  warnungen: string[];
}

const FELD_ID = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
export const STANDARD_AUSBLENDDAUER = 800;
export const MAX_AUSBLENDDAUER = 10000;

const istObjekt = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const istGanzzahl = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x);

/** Zeile und Spalte zu einer Zeichenposition, für verständliche JSON-Fehler. */
function zeileSpalte(text: string, pos: number): string {
  const davor = text.slice(0, pos);
  const zeile = davor.split('\n').length;
  const spalte = pos - davor.lastIndexOf('\n');
  return `Zeile ${zeile}, Spalte ${spalte}`;
}

/** Liest JSON und übersetzt Fehler in einen deutschen Satz mit Zeilenangabe. */
export function leseJson(text: string, dateiname: string): { wert: unknown; fehler: string | null } {
  const ohneBom = text.replace(/^\uFEFF/, '');
  try {
    return { wert: JSON.parse(ohneBom), fehler: null };
  } catch (e) {
    const meldung = e instanceof Error ? e.message : String(e);
    let ort = '';
    const pos = /position (\d+)/.exec(meldung);
    const zs = /line (\d+) column (\d+)/.exec(meldung);
    if (zs) ort = ` (Zeile ${zs[1]}, Spalte ${zs[2]})`;
    else if (pos) ort = ` (${zeileSpalte(ohneBom, Number(pos[1]))})`;
    return { wert: null, fehler: `${dateiname} ist kein gültiges JSON${ort}. Häufige Ursachen: fehlendes Komma, Komma nach dem letzten Eintrag, einfache statt doppelte Anführungszeichen.` };
  }
}

export function pruefeAufloesung(wert: unknown, wo: string, fehler: string[]): Aufloesung | null {
  if (!istObjekt(wert)) {
    fehler.push(`${wo} muss ein Objekt wie {"breite": 1920, "hoehe": 1080} sein.`);
    return null;
  }
  const { breite, hoehe } = wert;
  let ok = true;
  for (const [name, x] of [['breite', breite], ['hoehe', hoehe]] as const) {
    if (!istGanzzahl(x) || x < MIN_SEITE || x > MAX_SEITE) {
      fehler.push(`${wo}.${name} muss eine ganze Zahl zwischen ${MIN_SEITE} und ${MAX_SEITE} sein.`);
      ok = false;
    }
  }
  return ok ? { breite: breite as number, hoehe: hoehe as number } : null;
}

function pruefeFeld(roh: unknown, nr: number, ids: Set<string>, fehler: string[], warnungen: string[]): Feld | null {
  const wo = `Feld ${nr}`;
  if (!istObjekt(roh)) {
    fehler.push(`${wo} in "felder" muss ein Objekt sein, zum Beispiel {"id": "name", "typ": "text", "label": "Name"}.`);
    return null;
  }
  const id = roh.id;
  if (typeof id !== 'string' || !FELD_ID.test(id)) {
    fehler.push(`${wo}: "id" fehlt oder ist ungültig. Erlaubt sind Buchstaben ohne Umlaute, Ziffern, "_" und "-", am Anfang ein Buchstabe.`);
    return null;
  }
  const name = `Feld "${id}"`;
  if (ids.has(id)) {
    fehler.push(`${name} kommt mehrfach vor. Jede "id" darf nur einmal vorkommen.`);
    return null;
  }
  ids.add(id);
  const typ = roh.typ;
  if (typeof typ !== 'string' || !(FELDTYPEN as readonly string[]).includes(typ)) {
    fehler.push(`${name}: "typ" muss einer dieser Werte sein: ${FELDTYPEN.join(', ')}.`);
    return null;
  }
  const label = typeof roh.label === 'string' && roh.label.trim() ? roh.label.trim() : id;
  if (roh.label !== undefined && typeof roh.label !== 'string') warnungen.push(`${name}: "label" sollte ein Text sein.`);

  const feld: Feld = { id, typ: typ as Feldtyp, label, gruppe: typeof roh.gruppe === 'string' ? roh.gruppe.trim() : '', beispiel: '' };

  if (typ === 'auswahl') {
    const optionen = pruefeOptionen(roh.optionen, name, fehler);
    if (!optionen) return null;
    feld.optionen = optionen;
  }
  if (typ === 'zahl') {
    for (const k of ['min', 'max', 'schritt'] as const) {
      const v = roh[k];
      if (v === undefined) continue;
      if (typeof v !== 'number' || !Number.isFinite(v)) fehler.push(`${name}: "${k}" muss eine Zahl sein.`);
      else feld[k] = v;
    }
    if (feld.min !== undefined && feld.max !== undefined && feld.min > feld.max) fehler.push(`${name}: "min" ist größer als "max".`);
    if (feld.schritt !== undefined && feld.schritt <= 0) fehler.push(`${name}: "schritt" muss größer als 0 sein.`);
    if (roh.knoepfe !== undefined) {
      const k = istObjekt(roh.knoepfe) ? roh.knoepfe : {};
      const text = (x: unknown) => (typeof x === 'string' ? x.trim().slice(0, 40) : '');
      if (text(k.minus) && text(k.plus)) feld.knoepfe = { minus: text(k.minus), plus: text(k.plus) };
      else warnungen.push(`${name}: "knoepfe" muss wie {"minus": "Zurück", "plus": "Weiter"} aussehen und wird ignoriert.`);
    }
    if (texte(roh.dabeiNull).length) feld.dabeiNull = texte(roh.dabeiNull);
  }
  if (typ === 'liste' && roh.videos === true) feld.videos = true;
  if (typ === 'darts') feld.spieler = [texte(roh.spieler)[0] ?? '', texte(roh.spieler)[1] ?? ''];
  if (typ === 'spieluhr') {
    const spieluhr = pruefeSpieluhr(roh, name, fehler);
    if (!spieluhr) return null;
    feld.spieluhr = spieluhr;
  }
  if (roh.wenn !== undefined) {
    const w = istObjekt(roh.wenn) ? roh.wenn : {};
    const mehrere = Array.isArray(w.wert) && w.wert.length > 0 && w.wert.every((x) => typeof x === 'string');
    if (typeof w.feld === 'string' && (typeof w.wert === 'string' || mehrere)) feld.wenn = { feld: w.feld, wert: w.wert as string | string[] };
    else warnungen.push(`${name}: "wenn" muss wie {"feld": "markierung", "wert": "hand"} aussehen und wird ignoriert.`);
  }

  if (roh.gemeinsam !== undefined) {
    if (typ === 'uhr' || typ === 'spieluhr' || typ === 'darts') warnungen.push(`${name}: "gemeinsam" gibt es nicht für Uhren und Darts und wird ignoriert.`);
    else if (typeof roh.gemeinsam === 'string' && roh.gemeinsam.trim()) feld.gemeinsam = roh.gemeinsam.trim().toLowerCase();
    else warnungen.push(`${name}: "gemeinsam" muss ein Name wie "spendenstand" sein und wird ignoriert.`);
  }

  const beispiel = normalisiereWert(feld, roh.beispiel);
  if (roh.beispiel !== undefined && beispiel === null) {
    warnungen.push(`${name}: "beispiel" passt nicht zum Typ "${typ}" und wird ignoriert.`);
  }
  feld.beispiel = beispiel ?? leererWert(feld);
  return feld;
}

const texte = (x: unknown): string[] => (Array.isArray(x) ? x.filter((t): t is string => typeof t === 'string') : []);

function pruefeSpieluhr(roh: Record<string, unknown>, name: string, fehler: string[]): Spieluhr | null {
  const dauer = (x: unknown): x is number => typeof x === 'number' && x > 0 && x <= MAX_ABSCHNITT;
  const abschnitte = (Array.isArray(roh.abschnitte) ? roh.abschnitte : []).map((a) => (typeof a === 'string' ? { name: a } : a) as unknown);
  if (!abschnitte.length || !abschnitte.every((a) => istObjekt(a) && typeof a.name === 'string' && a.name.trim() && (a.dauer === undefined || dauer(a.dauer)))) {
    fehler.push(`${name}: Typ "spieluhr" braucht "abschnitte", zum Beispiel ["1. HZ", "2. HZ"] oder [{"name": "Verlängerung", "dauer": 300}] mit der Dauer in Sekunden.`);
    return null;
  }
  if (roh.richtung !== undefined && roh.richtung !== 'auf' && roh.richtung !== 'ab') {
    fehler.push(`${name}: "richtung" muss "auf" oder "ab" sein.`);
    return null;
  }
  const teams = texte(roh.teams);
  return {
    richtung: roh.richtung === 'ab' ? 'ab' : 'auf',
    abschnitte: (abschnitte as { name: string; dauer?: number }[]).map((a) => ({ name: a.name.trim(), ...(a.dauer === undefined ? {} : { dauer: a.dauer }) })),
    nachspielzeit: roh.nachspielzeit === true,
    strafen: Array.isArray(roh.strafen) ? roh.strafen.filter(dauer) : [],
    auszeit: dauer(roh.auszeit) ? roh.auszeit : 0,
    teams: [teams[0] ?? '', teams[1] ?? ''],
    dabeiNull: texte(roh.dabeiNull),
  };
}

function pruefeOptionen(roh: unknown, name: string, fehler: string[]): AuswahlOption[] | null {
  if (!Array.isArray(roh) || roh.length === 0) {
    fehler.push(`${name}: Typ "auswahl" braucht "optionen", zum Beispiel ["links", "mitte", "rechts"] oder [{"wert": "links", "label": "Linksbündig"}].`);
    return null;
  }
  const optionen: AuswahlOption[] = [];
  const werte = new Set<string>();
  for (const o of roh) {
    let opt: AuswahlOption | null = null;
    if (typeof o === 'string') opt = { wert: o, label: o };
    else if (istObjekt(o) && typeof o.wert === 'string') opt = { wert: o.wert, label: typeof o.label === 'string' ? o.label : o.wert };
    if (!opt) {
      fehler.push(`${name}: Jede Option muss ein Text oder ein Objekt mit "wert" (und optional "label") sein.`);
      return null;
    }
    if (werte.has(opt.wert)) {
      fehler.push(`${name}: Die Option "${opt.wert}" kommt mehrfach vor.`);
      return null;
    }
    werte.add(opt.wert);
    optionen.push(opt);
  }
  return optionen;
}

export function leererWert(feld: Feld): Feldwert {
  if (feld.typ === 'zahl') return feld.min !== undefined && feld.min > 0 ? feld.min : 0;
  if (feld.typ === 'farbe') return '#ffffff';
  if (feld.typ === 'auswahl') return feld.optionen?.[0]?.wert ?? '';
  if (feld.typ === 'uhr') return normalisiereUhr('')!;
  if (feld.typ === 'darts') return normalisiereDarts(501)!;
  if (feld.typ === 'spieluhr') return normalisiereSpieluhr(feld.spieluhr!, 600)!;
  return '';
}

const FARBE = /^#[0-9a-fA-F]{6}$/;

/**
 * Bringt einen eingegebenen Wert in die Form, die das Feld erwartet.
 * null bedeutet: passt nicht und lässt sich nicht sinnvoll umwandeln.
 */
export function normalisiereWert(feld: Feld, wert: unknown): Feldwert | null {
  if (wert === undefined || wert === null) return null;
  switch (feld.typ) {
    case 'zahl': {
      const n = typeof wert === 'number' ? wert : typeof wert === 'string' && wert.trim() !== '' ? Number(wert.replace(',', '.')) : NaN;
      return Number.isFinite(n) ? n : null;
    }
    case 'farbe': {
      if (typeof wert !== 'string') return null;
      const f = wert.trim();
      if (FARBE.test(f)) return f.toLowerCase();
      const kurz = /^#([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])$/.exec(f);
      return kurz ? `#${kurz[1]}${kurz[1]}${kurz[2]}${kurz[2]}${kurz[3]}${kurz[3]}`.toLowerCase() : null;
    }
    case 'uhr':
      return normalisiereUhr(wert);
    case 'darts':
      return normalisiereDarts(wert);
    case 'spieluhr':
      return normalisiereSpieluhr(feld.spieluhr!, wert);
    case 'liste':
      return wert === '' || gueltigeKennung(wert) ? wert : null;
    case 'auswahl':
      return typeof wert === 'string' && feld.optionen?.some((o) => o.wert === wert) ? wert : null;
    case 'text':
    case 'mehrzeilig':
    case 'bild':
    case 'video':
      if (typeof wert === 'string') return feld.typ === 'text' ? wert.replace(/[\r\n]+/g, ' ') : wert;
      if (typeof wert === 'number' && Number.isFinite(wert)) return String(wert);
      return null;
  }
}

/** Beispielwerte aller Felder, so wie das Eingabeformular sie anfangs zeigt. */
export function beispielDaten(vorlage: Vorlage): Felddaten {
  const daten: Felddaten = {};
  for (const f of vorlage.felder) daten[f.id] = f.beispiel;
  return daten;
}

/**
 * Wert für ein Feld, das in den Daten fehlt: Texte und Bilder bleiben leer,
 * Zahl, Farbe, Auswahl, Uhren und Liste bekommen den Beispielwert der Vorlage als Standard.
 */
export function standardWert(feld: Feld): Feldwert {
  return feld.typ === 'text' || feld.typ === 'mehrzeilig' || feld.typ === 'bild' || feld.typ === 'video' ? leererWert(feld) : feld.beispiel;
}

/**
 * Bringt Daten aus der Bedienung in eine saubere Form: nur bekannte Felder,
 * passende Typen, fehlende Felder mit Standardwert. Unbekannte Felder werden verworfen.
 */
export function bereinigeDaten(vorlage: Vorlage, roh: unknown): Felddaten {
  const quelle = istObjekt(roh) ? roh : {};
  const daten: Felddaten = {};
  for (const f of vorlage.felder) {
    daten[f.id] = normalisiereWert(f, quelle[f.id]) ?? standardWert(f);
  }
  return daten;
}

/** Prüft den Inhalt von vorlage.json. Fehler machen die Vorlage unbenutzbar, Warnungen nicht. */
export function pruefeVorlage(roh: unknown): Pruefergebnis {
  const fehler: string[] = [];
  const warnungen: string[] = [];
  if (!istObjekt(roh)) {
    return { vorlage: null, fehler: ['vorlage.json muss ein JSON-Objekt sein, also mit { beginnen und mit } enden.'], warnungen };
  }

  if (roh.format === undefined) warnungen.push('"format" fehlt. Angenommen wird "format": 1.');
  else if (roh.format !== 1) fehler.push(`"format" ist ${JSON.stringify(roh.format)}, dieses Programm kennt nur "format": 1.`);

  const name = typeof roh.name === 'string' ? roh.name.trim() : '';
  if (!name) fehler.push('"name" fehlt. Jede Vorlage braucht einen Namen, zum Beispiel "name": "Bauchbinde Referent".');

  const beschreibung = typeof roh.beschreibung === 'string' ? roh.beschreibung : '';

  let ebene = 1;
  if (roh.ebene !== undefined) {
    if (!istGanzzahl(roh.ebene) || roh.ebene < 1 || roh.ebene > MAX_EBENE) fehler.push(`"ebene" muss eine ganze Zahl von 1 bis ${MAX_EBENE} sein.`);
    else ebene = roh.ebene;
  } else warnungen.push('"ebene" fehlt. Die Vorlage wird auf Ebene 1 gezeigt.');

  let aufloesung: Aufloesung = { ...STANDARD_AUFLOESUNG };
  if (roh.aufloesung === undefined) warnungen.push('"aufloesung" fehlt. Angenommen wird 1920 × 1080.');
  else aufloesung = pruefeAufloesung(roh.aufloesung, '"aufloesung"', fehler) ?? aufloesung;

  let anpassbar = false;
  if (roh.anpassbar !== undefined) {
    if (typeof roh.anpassbar !== 'boolean') fehler.push('"anpassbar" muss true oder false sein.');
    else anpassbar = roh.anpassbar;
  }

  let ausblendDauer = STANDARD_AUSBLENDDAUER;
  if (roh.ausblendDauer !== undefined) {
    if (typeof roh.ausblendDauer !== 'number' || !Number.isFinite(roh.ausblendDauer) || roh.ausblendDauer < 0 || roh.ausblendDauer > MAX_AUSBLENDDAUER) {
      fehler.push(`"ausblendDauer" muss eine Zahl in Millisekunden von 0 bis ${MAX_AUSBLENDDAUER} sein.`);
    } else ausblendDauer = Math.round(roh.ausblendDauer);
  }

  let standzeit: number | null = null;
  if (roh.standzeit !== undefined && roh.standzeit !== null) {
    if (typeof roh.standzeit !== 'number' || !Number.isFinite(roh.standzeit) || roh.standzeit < 0 || roh.standzeit > MAX_STANDZEIT) {
      fehler.push(`"standzeit" muss eine Zahl in Sekunden von 0 bis ${MAX_STANDZEIT} sein.`);
    } else standzeit = roh.standzeit || null;
  }

  const felder: Feld[] = [];
  if (roh.felder === undefined) warnungen.push('"felder" fehlt. Die Vorlage hat keine austauschbaren Inhalte.');
  else if (!Array.isArray(roh.felder)) fehler.push('"felder" muss eine Liste sein, also mit [ beginnen und mit ] enden.');
  else {
    const ids = new Set<string>();
    roh.felder.forEach((f, i) => {
      const feld = pruefeFeld(f, i + 1, ids, fehler, warnungen);
      if (feld) felder.push(feld);
    });
  }

  if (fehler.length) return { vorlage: null, fehler, warnungen };
  return {
    vorlage: { format: 1, name, beschreibung, ebene, aufloesung, anpassbar, ausblendDauer, standzeit, felder },
    fehler,
    warnungen,
  };
}

// ----- Prüfung der Dateien einer Vorlage -----

/** Adressen ins Internet, die eine Vorlage während der Sendung laden würde. */
const EXTERNE_ADRESSE = /(?:src|href)\s*=\s*["']?\s*((?:https?:)?\/\/[^"'\s>]+)|url\(\s*["']?((?:https?:)?\/\/[^"')\s]+)|@import\s+["']((?:https?:)?\/\/[^"']+)|\b(?:fetch|import)\s*\(\s*["'`]((?:https?:)?\/\/[^"'`]+)/gi;

/** CSS-Eigenschaft "translate:" (nicht transform: translate(...)), die der Browser in OBS nicht kannte. */
const CSS_TRANSLATE = /(?:^|[{;\s])(translate|rotate|scale)\s*:(?!:)/m;

/** CSS, das der Browser in älteren OBS-Versionen nicht kennt. */
const ZU_NEUES_CSS = /\b(color-mix\(|oklch\(|oklab\()|(:has\(|@container\b)/;

const ohneSkripte = (html: string) => html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '').replace(/<!--[\s\S]*?-->/g, '');

/** Dateien, die eine HTML- oder CSS-Datei mit relativem Pfad einbindet. Pfade gelten ab dem Vorlagenordner. */
export function verweise(datei: string, inhalt: string): string[] {
  const css = /\.css$/i.test(datei);
  const text = (css ? inhalt.replace(/\/\*[\s\S]*?\*\//g, '') : inhalt.replace(/(<script\b[^>]*>)[\s\S]*?<\/script\s*>/gi, '$1').replace(/<!--[\s\S]*?-->/g, ''));
  const treffer = [...text.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')\s]*))\s*\)|@import\s+["']([^"']+)["']/gi)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4] ?? '');
  if (!css) {
    for (const m of text.matchAll(/<(?:img|script|link|source|video|audio|iframe|embed|input)\b(?:[^>"']|"[^"]*"|'[^']*')*?\s(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/gi)) treffer.push(m[1] ?? m[2] ?? m[3] ?? '');
  }
  const ordner = datei.includes('/') ? datei.slice(0, datei.lastIndexOf('/') + 1) : '';
  const ziele = new Set<string>();
  for (const t of treffer) {
    const roh = t.trim().replace(/[?#].*$/, '');
    if (!roh || /^([a-z][a-z0-9+.-]*:|\/)/i.test(roh)) continue;
    try {
      ziele.add(decodeURIComponent(new URL(ordner + roh, 'http://x/').pathname.slice(1)));
    } catch {
      // Unlesbare Adresse, meldet der Browser beim Abspielen.
    }
  }
  return [...ziele];
}

/** Prüfung über alle Dateien einer Vorlage: fehlende Dateien und fehlende Befehle. */
export function pruefeZusammenspiel(texte: { datei: string; inhalt: string }[], vorhanden: string[]): string[] {
  const warnungen: string[] = [];
  const da = new Set(vorhanden.map((d) => d.toLowerCase()));
  for (const { datei, inhalt } of texte) {
    if (!/\.(css|html?)$/i.test(datei)) continue;
    for (const ziel of verweise(datei, inhalt)) if (!da.has(ziel.toLowerCase())) warnungen.push(`${datei} benutzt die Datei "${ziel}", die im Vorlagenordner fehlt.`);
  }
  const alles = texte.map((t) => t.inhalt).join('\n');
  const fehlend = ['update', 'play', 'stop'].filter((b) => !new RegExp(`\\b${b}\\b`).test(alles));
  if (fehlend.length) warnungen.push(`In der Vorlage fehlt ${fehlend.map((b) => `window.${b}()`).join(' und ')}. Ohne diese Befehle kann das Grafiktool sie nicht steuern.`);
  return warnungen;
}

export function pruefeDateiinhalt(datei: string, inhalt: string): string[] {
  const warnungen: string[] = [];
  const extern = new Set<string>();
  for (const m of inhalt.matchAll(EXTERNE_ADRESSE)) {
    const url = m[1] ?? m[2] ?? m[3] ?? m[4];
    if (url && !/^\/\/(localhost|127\.0\.0\.1)\b/.test(url.replace(/^https?:/, ''))) extern.add(url);
  }
  for (const url of extern) {
    warnungen.push(`${datei} lädt "${url}" aus dem Internet. Ohne Internet fehlt das in der Sendung. Die Datei muss in den Vorlagenordner gelegt und mit einem relativen Pfad eingebunden werden.`);
  }
  if (/\.(css|html?)$/i.test(datei)) {
    // Nur in CSS-Blöcken suchen, damit Text wie "scale: 2" in einem Satz keinen Alarm auslöst.
    const css = (/\.css$/i.test(datei) ? inhalt : [...inhalt.matchAll(/<style[^>]*>([\s\S]*?)<\/style>|style\s*=\s*"([^"]*)"/gi)].map((m) => m[1] ?? m[2] ?? '').join('\n')).replace(/\/\*[\s\S]*?\*\//g, '');
    const m = CSS_TRANSLATE.exec(css);
    if (m) {
      warnungen.push(`${datei} benutzt die CSS-Eigenschaft "${m[1]}:". Der Browser in OBS kennt sie nicht. Stattdessen "transform: ${m[1]}(...)" verwenden.`);
    }
    const neu = ZU_NEUES_CSS.exec(css);
    if (neu) warnungen.push(`${datei} benutzt "${(neu[1] ?? neu[2])!.replace('(', '()')}" im CSS. Der Browser in älteren OBS-Versionen kennt das nicht. Feste Farbwerte und einfache Selektoren verwenden.`);
    const absolut = /(?:\b(?:src|href)\s*=\s*["']|url\(\s*["']?)(\/(?!\/|p\/|api\/)[^"')\s]+)/i.exec(ohneSkripte(inhalt));
    if (absolut) warnungen.push(`${datei}: Der Pfad "${absolut[1]}" beginnt mit "/". Im Vorlagenordner gelten nur relative Pfade, zum Beispiel "${absolut[1]!.replace(/^\/+/, '')}".`);
  }
  return warnungen;
}
