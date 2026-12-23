// Vorbereitete Grafiken einer Produktion (ablauf.json): Vorlage mit fertig ausgefüllten Feldern, in fester Reihenfolge.
// Reine Logik ohne Dateien und Netzwerk. Jede Funktion gibt eine neue Liste zurück.

import { randomUUID } from 'node:crypto';
import { EingabeFehler } from './fehler.ts';
import { MAX_STANDZEIT, type Eintrag, type Feldwert, type VorlagenInfo } from './typen.ts';
import { pruefeEbene } from './sendung.ts';
import { normalisiereDarts } from './darts.ts';
import { liesSpielwert } from './spieluhr.ts';
import { behalteUhren, normalisiereUhr } from './uhr.ts';
import { bereinigeDaten } from './vorlage.ts';

export const MAX_EINTRAEGE = 2000;
const MAX_TEXT = 200;

const istObjekt = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const neueId = () => randomUUID().slice(0, 8);

function kurzerText(wert: unknown, feld: string): string {
  if (wert === null) return '';
  if (typeof wert !== 'string') throw new EingabeFehler(`${feld} muss ein Text sein.`);
  const t = wert.replace(/\s+/g, ' ').trim();
  if (t.length > MAX_TEXT) throw new EingabeFehler(`${feld} ist zu lang (höchstens ${MAX_TEXT} Zeichen).`);
  return t;
}

function pruefeStandzeit(wert: unknown): number | null {
  if (wert === null || wert === 0) return null;
  if (typeof wert !== 'number' || !Number.isFinite(wert) || wert < 0 || wert > MAX_STANDZEIT) {
    throw new EingabeFehler(`Die Standzeit muss eine Zahl in Sekunden bis ${MAX_STANDZEIT} sein, oder leer für „bleibt stehen“.`);
  }
  return wert;
}

export function finde(liste: Eintrag[], id: unknown): Eintrag {
  const e = liste.find((x) => x.id === id);
  if (!e) throw new EingabeFehler('Diese vorbereitete Grafik gibt es nicht mehr.');
  return e;
}

function pruefeTaste(wert: unknown): string {
  if (wert === null || wert === '') return '';
  const t = typeof wert === 'string' ? wert.toUpperCase() : '';
  if (!/^[0-9A-Z]$/.test(t)) throw new EingabeFehler('Die Taste muss eine Ziffer oder ein Buchstabe von A bis Z sein.');
  return t;
}

/** Jede Taste gehört zu höchstens einer Grafik. Die zuletzt gewählte gewinnt. */
const ohneDoppelteTaste = (liste: Eintrag[], neu: Eintrag) => (neu.taste ? liste.map((e) => (e.id !== neu.id && e.taste === neu.taste ? { ...e, taste: '' } : e)) : liste);

/** Übernimmt die Angaben aus einer Anfrage. Was in der Anfrage fehlt, bleibt, wie es war. */
function uebernehme(alt: Eintrag, roh: Record<string, unknown>, vorlagen: VorlagenInfo[]): Eintrag {
  const neu: Eintrag = { ...alt };
  if (roh.vorlage !== undefined) neu.vorlage = String(roh.vorlage);
  if (roh.name !== undefined) neu.name = kurzerText(roh.name, 'Der Name');
  if (roh.gruppe !== undefined) neu.gruppe = kurzerText(roh.gruppe, 'Die Gruppe');
  if (roh.ebene !== undefined) neu.ebene = roh.ebene === null ? null : pruefeEbene(roh.ebene);
  if (roh.imAblauf !== undefined) {
    if (typeof roh.imAblauf !== 'boolean') throw new EingabeFehler('"imAblauf" muss true oder false sein.');
    neu.imAblauf = roh.imAblauf;
  }
  if (roh.taste !== undefined) neu.taste = pruefeTaste(roh.taste);
  if (roh.standzeit !== undefined) neu.standzeit = pruefeStandzeit(roh.standzeit);
  if (roh.daten !== undefined || neu.vorlage !== alt.vorlage) {
    const vorlage = vorlagen.find((v) => v.id === neu.vorlage)?.vorlage;
    if (!vorlage) throw new EingabeFehler(`Die Vorlage "${neu.vorlage}" gibt es in dieser Produktion nicht, oder sie hat Fehler.`);
    // Nur die mitgeschickten Felder ändern, die übrigen behalten ihren Inhalt.
    neu.daten = bereinigeDaten(vorlage, { ...alt.daten, ...(istObjekt(roh.daten) ? roh.daten : {}) });
    if (neu.vorlage === alt.vorlage) neu.daten = behalteUhren(vorlage, neu.daten, alt.daten);
  }
  return neu;
}

/** Neue Grafik ans Ende, oder direkt hinter den Eintrag `nach`. */
export function lege(liste: Eintrag[], roh: Record<string, unknown>, vorlagen: VorlagenInfo[]): { liste: Eintrag[]; id: string } {
  if (liste.length >= MAX_EINTRAEGE) throw new EingabeFehler(`Mehr als ${MAX_EINTRAEGE} vorbereitete Grafiken gehen nicht in eine Produktion.`);
  const leer: Eintrag = { id: neueId(), vorlage: '', name: '', gruppe: '', ebene: null, standzeit: null, imAblauf: true, taste: '', herkunft: null, daten: {} };
  const e = uebernehme(leer, { ...roh, vorlage: roh.vorlage ?? '', daten: roh.daten ?? {}, standzeit: roh.standzeit === undefined ? vorlagen.find((v) => v.id === roh.vorlage)?.vorlage?.standzeit ?? null : roh.standzeit }, vorlagen);
  const stelle = roh.nach === undefined ? liste.length : liste.indexOf(finde(liste, roh.nach)) + 1;
  return { liste: ohneDoppelteTaste([...liste.slice(0, stelle), e, ...liste.slice(stelle)], e), id: e.id };
}

export function aendere(liste: Eintrag[], id: string, roh: Record<string, unknown>, vorlagen: VorlagenInfo[]): Eintrag[] {
  const neu = uebernehme(finde(liste, id), roh, vorlagen);
  return ohneDoppelteTaste(
    liste.map((e) => (e.id === id ? neu : e)),
    neu,
  );
}

export function dupliziere(liste: Eintrag[], id: string): { liste: Eintrag[]; id: string } {
  if (liste.length >= MAX_EINTRAEGE) throw new EingabeFehler(`Mehr als ${MAX_EINTRAEGE} vorbereitete Grafiken gehen nicht in eine Produktion.`);
  const alt = finde(liste, id);
  const kopie: Eintrag = { ...alt, id: neueId(), taste: '', herkunft: null, daten: { ...alt.daten } };
  const stelle = liste.indexOf(alt) + 1;
  return { liste: [...liste.slice(0, stelle), kopie, ...liste.slice(stelle)], id: kopie.id };
}

export function loesche(liste: Eintrag[], id: string): Eintrag[] {
  finde(liste, id);
  return liste.filter((e) => e.id !== id);
}

/** Neue Reihenfolge. Einträge, die ein anderer Bedienplatz inzwischen angelegt hat und die in `ids` fehlen, bleiben am Ende erhalten. */
export function sortiere(liste: Eintrag[], ids: unknown): Eintrag[] {
  if (!Array.isArray(ids)) throw new EingabeFehler('Die Reihenfolge muss eine Liste von Kennungen sein.');
  const vorn = [...new Set(ids)].map((id) => liste.find((e) => e.id === id)).filter((e): e is Eintrag => !!e);
  return [...vorn, ...liste.filter((e) => !vorn.includes(e))];
}

/** Der Eintrag, den "Weiter" als Nächstes zeigt, oder null am Ende des Ablaufs. */
export function naechster(liste: Eintrag[], position: string | null): Eintrag | null {
  const stelle = liste.findIndex((e) => e.id === position);
  return liste.slice(stelle + 1).find((e) => e.imAblauf) ?? null;
}

/** Position nach dem Löschen eines Eintrags: rückt auf den Ablauf-Eintrag davor. */
export function positionOhne(liste: Eintrag[], id: string, position: string | null): string | null {
  if (position !== id) return position;
  return liste.slice(0, liste.findIndex((e) => e.id === id)).findLast((e) => e.imAblauf)?.id ?? null;
}

/**
 * Felder mit `gemeinsam` haben in der ganzen Produktion denselben Inhalt. Hat sich so ein Feld geändert, bekommen es alle
 * anderen Grafiken auch. Eine neue Grafik mit dem Beispielwert übernimmt umgekehrt, was schon eingetragen ist.
 */
export function teileGemeinsame(alt: Eintrag[], neu: Eintrag[], vorlagen: VorlagenInfo[]): Eintrag[] {
  const felder = new Map(vorlagen.map((v) => [v.id, v.vorlage?.felder.filter((f) => f.gemeinsam) ?? []]));
  if (![...felder.values()].some((f) => f.length)) return neu;
  const vorher = new Map(alt.map((e) => [e.id, e]));
  const werte = new Map<string, Feldwert>();
  const bekannt = new Map<string, Feldwert>();
  for (const e of neu) {
    const a = vorher.get(e.id);
    for (const f of felder.get(e.vorlage) ?? []) {
      const w = e.daten[f.id];
      if (w === undefined) continue;
      const schluessel = `${f.typ}/${f.gemeinsam}`;
      if (a ? a.vorlage === e.vorlage && a.daten[f.id] !== w : w !== f.beispiel) werte.set(schluessel, w);
      else if (a) bekannt.set(schluessel, w);
    }
  }
  return neu.map((e) => {
    const daten = { ...e.daten };
    for (const f of felder.get(e.vorlage) ?? []) {
      const w = werte.get(`${f.typ}/${f.gemeinsam}`) ?? bekannt.get(`${f.typ}/${f.gemeinsam}`);
      if (w !== undefined) daten[f.id] = w;
    }
    return Object.keys(daten).some((k) => daten[k] !== e.daten[k]) ? { ...e, daten } : e;
  });
}

/** Eine zurückgeholte Grafik bekommt bei Feldern mit `gemeinsam` den heutigen Stand, damit sie den anderen nicht ihren alten aufdrängt. */
export function mitGemeinsamen(e: Eintrag, bestand: Eintrag[], vorlagen: VorlagenInfo[]): Eintrag {
  const felder = (id: string) => vorlagen.find((v) => v.id === id)?.vorlage?.felder.filter((f) => f.gemeinsam) ?? [];
  const daten = { ...e.daten };
  for (const f of felder(e.vorlage)) {
    for (const x of bestand) {
      const g = felder(x.vorlage).find((y) => y.typ === f.typ && y.gemeinsam === f.gemeinsam);
      if (g && x.daten[g.id] !== undefined) daten[f.id] = x.daten[g.id]!;
    }
  }
  return { ...e, daten };
}

export interface TabellenErgebnis {
  neu: number;
  geaendert: number;
  gleich: number;
  /** Namen von Grafiken aus derselben Tabelle, deren Zeile es nicht mehr gibt. Sie bleiben erhalten. */
  fehlend: string[];
}

/**
 * Übernimmt Zeilen einer Tabelle als vorbereitete Grafiken. Zeilen, die schon einmal eingelesen wurden, erkennt es
 * an `quelle` und `schluessel` wieder und ändert nur die mitgeschickten Felder. Gelöscht wird nie etwas.
 */
export function uebernehmeTabelle(liste: Eintrag[], roh: Record<string, unknown>, vorlagen: VorlagenInfo[]): { liste: Eintrag[]; ergebnis: TabellenErgebnis } {
  const quelle = kurzerText(roh.quelle ?? null, 'Der Name der Tabelle');
  if (!quelle) throw new EingabeFehler('Der Name der Tabelle fehlt.');
  if (!Array.isArray(roh.zeilen) || !roh.zeilen.length) throw new EingabeFehler('Die Tabelle enthält keine Zeilen.');
  const vorlage = String(roh.vorlage ?? '');
  const ergebnis: TabellenErgebnis = { neu: 0, geaendert: 0, gleich: 0, fehlend: [] };
  const gesehen = new Map<string, number>();
  const behandelt = new Set<string>();
  let neueListe = liste;
  for (const z of roh.zeilen as unknown[]) {
    if (!istObjekt(z) || !istObjekt(z.daten)) throw new EingabeFehler('Jede Zeile braucht "schluessel" und "daten".');
    const grund = kurzerText(z.schluessel ?? null, 'Der Schlüssel').toLowerCase();
    if (!grund) throw new EingabeFehler('Jede Zeile braucht einen Schlüssel, an dem sie wiedererkannt wird, zum Beispiel den Namen.');
    // Kommt ein Schlüssel mehrfach vor (eine Person mit zwei Vorträgen), zählt die Reihenfolge.
    const wievielte = (gesehen.get(grund) ?? 0) + 1;
    gesehen.set(grund, wievielte);
    const schluessel = wievielte > 1 ? `${grund} #${wievielte}` : grund;
    const alt = neueListe.find((e) => e.vorlage === vorlage && e.herkunft?.quelle === quelle && e.herkunft.schluessel === schluessel);
    if (alt) {
      const e = uebernehme(alt, { daten: z.daten }, vorlagen);
      if (JSON.stringify(e.daten) === JSON.stringify(alt.daten)) ergebnis.gleich++;
      else {
        ergebnis.geaendert++;
        neueListe = neueListe.map((x) => (x === alt ? e : x));
      }
      behandelt.add(alt.id);
    } else {
      const r = lege(neueListe, { vorlage, daten: z.daten, gruppe: roh.gruppe ?? '', imAblauf: roh.imAblauf ?? true }, vorlagen);
      neueListe = r.liste.map((e) => (e.id === r.id ? { ...e, herkunft: { quelle, schluessel } } : e));
      behandelt.add(r.id);
      ergebnis.neu++;
    }
  }
  ergebnis.fehlend = neueListe.filter((e) => e.vorlage === vorlage && e.herkunft?.quelle === quelle && !behandelt.has(e.id)).map((e) => e.name || e.herkunft!.schluessel);
  return { liste: neueListe, ergebnis };
}

/** Prüft den Inhalt von ablauf.json. Unbrauchbare Einträge werden gemeldet und ausgelassen. */
export function pruefeAblauf(roh: unknown): { eintraege: Eintrag[]; fehler: string[] } {
  if (!istObjekt(roh) || !Array.isArray(roh.eintraege)) return { eintraege: [], fehler: ['ablauf.json muss ein Objekt mit der Liste "eintraege" sein.'] };
  if (roh.format !== 1) return { eintraege: [], fehler: ['ablauf.json hat ein unbekanntes "format". Dieses Programm kennt nur "format": 1.'] };
  const eintraege: Eintrag[] = [];
  const fehler: string[] = [];
  const ids = new Set<string>();
  roh.eintraege.forEach((x: unknown, i: number) => {
    if (!istObjekt(x) || typeof x.vorlage !== 'string' || !x.vorlage) {
      fehler.push(`ablauf.json: Eintrag ${i + 1} hat keine "vorlage".`);
      return;
    }
    try {
      const id = typeof x.id === 'string' && x.id && !ids.has(x.id) ? x.id : neueId();
      const daten: Eintrag['daten'] = {};
      for (const [k, v] of Object.entries(istObjekt(x.daten) ? x.daten : {})) {
        const w = typeof v === 'string' || typeof v === 'number' ? v : (normalisiereUhr(v) ?? liesSpielwert(v) ?? (typeof v === 'object' ? normalisiereDarts(v) : null));
        if (w !== null) daten[k] = w;
      }
      const taste = pruefeTaste(x.taste ?? null);
      eintraege.push({
        id,
        vorlage: x.vorlage,
        name: kurzerText(x.name ?? null, 'Der Name'),
        gruppe: kurzerText(x.gruppe ?? null, 'Die Gruppe'),
        ebene: x.ebene === undefined || x.ebene === null ? null : pruefeEbene(x.ebene),
        standzeit: pruefeStandzeit(x.standzeit ?? null),
        imAblauf: x.imAblauf !== false,
        taste: eintraege.some((e) => e.taste === taste) ? '' : taste,
        herkunft: istObjekt(x.herkunft) && typeof x.herkunft.quelle === 'string' && typeof x.herkunft.schluessel === 'string' ? { quelle: x.herkunft.quelle, schluessel: x.herkunft.schluessel } : null,
        daten,
      });
      ids.add(id);
    } catch (e) {
      fehler.push(`ablauf.json: Eintrag ${i + 1}: ${e instanceof Error ? e.message : String(e)}`);
    }
  });
  return { eintraege, fehler };
}
