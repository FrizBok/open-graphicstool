// Ordnet die Felder einer Vorlage für das Formular: Gruppen zum Aufklappen, eine Kurzfassung je Gruppe und nur die Felder,
// die gerade etwas bewirken. Vorhandene Produktionen behalten ihre alten Vorlagen, deshalb klappt das auch ohne Angaben in vorlage.json.

import type { Feld, Felddaten, Uhrwert, Vorlage } from '../kern/typen.ts';
import { bedingungGilt, dateiStamm, dauerText } from './helfer.ts';

export interface Feldgruppe {
  name: string;
  felder: Feld[];
  /** Was darin eingestellt ist, für die zugeklappte Gruppe. */
  kurz: string;
  farben: string[];
}

export interface Formular {
  /** Felder, die ohne Gruppe ganz oben stehen. */
  frei: Feld[];
  gruppen: Feldgruppe[];
}

/** Bis zu so vielen Feldern ohne Gruppe ist eine einfache Liste übersichtlicher. */
const EINFACHE_LISTE = 6;
const UHRWORT = /countdown|uhr|zeit/i;

/** Beschriftung ohne Hinweis in Klammern. */
export const kurzesLabel = (label: string) => label.replace(/\s*\([^()]*\)\s*$/, '') || label;
const nennt = (f: Feld, muster: RegExp) => muster.test(f.id) || muster.test(kurzesLabel(f.label));
const istText = (f: Feld) => f.typ === 'text' || f.typ === 'mehrzeilig';

// ----- Felder, die gerade nichts bewirken -----

const schlicht = (text: string) => text.toLowerCase().replace(/[„“”"‚‘’']/g, '').replace(/\s+/g, ' ').trim();

/** Zu „Text im Kreis bei nur Countdown“: der Teil vor „bei“ und die Auswahl, von der das Feld abhängt. */
function beiAuswahl(f: Feld, felder: Feld[]): { stamm: string; feld: string; wert: string } | null {
  const teile = /^(.+?) bei (.+)$/.exec(schlicht(kurzesLabel(f.label)));
  if (!teile) return null;
  for (const a of felder) {
    const o = a.id === f.id ? undefined : a.optionen?.find((o) => `${schlicht(o.label)} `.startsWith(`${teile[2]} `));
    if (o) return { stamm: teile[1]!, feld: a.id, wert: o.wert };
  }
  return null;
}

function wirkt(f: Feld, felder: Feld[], daten: Felddaten): boolean {
  if (f.wenn) return !felder.some((x) => x.id === f.wenn!.feld) || bedingungGilt(f.wenn, daten);
  const label = schlicht(kurzesLabel(f.label));
  // Angehalten zeigt eine Uhr mit fester Dauer nur den Countdown, egal was ausgewählt ist. Dann sind alle Texte im Spiel.
  const festeDauer = felder.some((x) => x.typ === 'uhr' && (daten[x.id] as Uhrwert | undefined)?.modus === 'dauer');

  const eigene = beiAuswahl(f, felder);
  if (eigene) return (festeDauer && UHRWORT.test(label)) || daten[eigene.feld] === eigene.wert;
  if (festeDauer || !istText(f)) return true;
  // „Text im Kreis“ wird ersetzt, solange „Text im Kreis bei nur Countdown“ gilt.
  for (const x of felder) {
    const andere = x.id === f.id ? null : beiAuswahl(x, felder);
    if (andere?.stamm === label && daten[andere.feld] === andere.wert) return false;
  }
  // „Wort vor dem Countdown“ bewirkt nichts, wenn „Nur Uhrzeit“ gewählt ist.
  const nachbar = /\b(?:vor|nach) (?:dem|der) (\S+)$/.exec(label)?.[1];
  if (!nachbar) return true;
  return !felder.some((a) => {
    const nur = a.optionen?.filter((o) => schlicht(o.label).startsWith('nur ')) ?? [];
    return nur.some((o) => schlicht(o.label) === `nur ${nachbar}`) && nur.some((o) => o.wert === daten[a.id] && schlicht(o.label) !== `nur ${nachbar}`);
  });
}

// ----- Gruppen -----

/** Nimmt von `anker` aus alle Nachbarn mit, die `passt` erfüllen. Ein einzelnes Feld dazwischen gehört dazu. */
function umgebung(felder: Feld[], anker: number, passt: (f: Feld) => boolean): Set<Feld> {
  const treffer = new Set([felder[anker]!]);
  for (const richtung of [-1, 1]) {
    let i = anker + richtung;
    while (felder[i]) {
      if (passt(felder[i]!)) treffer.add(felder[i]!);
      else if (felder[i + richtung] && passt(felder[i + richtung]!)) treffer.add(felder[i]!);
      else break;
      i += richtung;
    }
  }
  return treffer;
}

/** Ordnet Felder ohne Angabe nach Art und Beschriftung ein. */
function sortiereEin(felder: Feld[]): Map<Feld, string> {
  const namen = new Map<Feld, string>();
  const vergib = (menge: Iterable<Feld>, name: string) => {
    for (const f of menge) if (!namen.has(f)) namen.set(f, name);
  };
  felder.forEach((f, i) => {
    if (f.typ !== 'uhr') return;
    // Auch eigene Wörter der Uhr zählen: „Beginn (leer = kein Kreis)“ holt „Text im Kreis“ dazu.
    const woerter = new Set(schlicht(f.label).match(/\p{L}{5,}/gu) ?? []);
    vergib(umgebung(felder, i, (x) => nennt(x, UHRWORT) || (schlicht(kurzesLabel(x.label)).match(/\p{L}{5,}/gu) ?? []).some((w) => woerter.has(w))), 'Countdown');
  });
  felder.forEach((f, i) => {
    if (namen.has(f) || (f.typ !== 'liste' && !nennt(f, /sponsor/i))) return;
    const name = nennt(f, /sponsor/i) ? 'Sponsoren' : 'Logos';
    vergib(umgebung(felder, i, (x) => !namen.has(x) && x.typ !== 'bild' && x.typ !== 'farbe' && nennt(x, /sponsor|partner|logo/i)), name);
  });
  vergib(
    felder.filter((f) => f.typ === 'farbe' || f.typ === 'bild' || (f.typ === 'auswahl' && nennt(f, /hintergrund|ausrichtung|position|h(ö|oe)he|gr(ö|oe)(ß|ss)e|farbe/i))),
    'Gestaltung',
  );
  const schalter = felder.filter((f) => !namen.has(f) && f.typ === 'auswahl');
  if (schalter.length > 1) vergib(schalter, 'Anzeige');

  // Was übrig ist, steht vor oder nach Countdown und Sponsoren.
  const grenze = felder.findIndex((f) => ['Countdown', 'Sponsoren', 'Logos'].includes(namen.get(f) ?? ''));
  const rest = felder.filter((f) => !namen.has(f));
  const vorn = grenze < 0 ? rest : rest.filter((f) => felder.indexOf(f) < grenze);
  const erste = vorn.length ? vorn : rest;
  vergib(erste, erste.some((f) => nennt(f, /titel|title|zeile|(ü|ue)berschrift|headline/i)) ? 'Titel' : 'Inhalt');
  vergib(rest, 'Weitere Texte');
  return namen;
}

// ----- Kurzfassung -----

function kurzfassung(felder: Feld[], daten: Felddaten): string {
  const text = (f: Feld) => String(daten[f.id] ?? '').replace(/\s+/g, ' ').trim();
  const option = (f: Feld) => f.optionen?.find((o) => o.wert === daten[f.id])?.label ?? '';
  const uhr = felder.find((f) => f.typ === 'uhr');
  if (uhr) {
    const u = daten[uhr.id] as Uhrwert | undefined;
    const zeit = u?.modus === 'dauer' ? `${dauerText(u.dauer)} Minuten` : u?.uhrzeit || 'Keine Uhrzeit';
    const auswahl = felder.find((f) => f.typ === 'auswahl' && !/^(ja|nein)$/i.test(option(f)));
    return [zeit, auswahl && option(auswahl)].filter(Boolean).join(', ');
  }
  const texte = felder.filter(istText).map(text).filter(Boolean);
  if (texte.length) return texte.slice(0, 3).join(', ');
  return felder
    .flatMap((f) => {
      const wert = f.typ === 'auswahl' ? option(f) : f.typ === 'zahl' ? text(f) : f.typ === 'bild' ? dateiStamm(text(f).split('/').at(-1)!) : '';
      return wert ? [`${kurzesLabel(f.label)}: ${wert}`] : [];
    })
    .join(', ');
}

export function formular(vorlage: Vorlage, daten: Felddaten): Formular {
  const ohne = vorlage.felder.filter((f) => !f.gruppe);
  let eigene = ohne.length > EINFACHE_LISTE ? sortiereEin(ohne) : new Map<Feld, string>();
  // Alles in einer einzigen Gruppe hilft niemandem.
  if (new Set(eigene.values()).size < 2) eigene = new Map();

  const nameVon = (f: Feld) => f.gruppe || eigene.get(f) || '';
  const namen = [...new Set(vorlage.felder.map(nameVon).filter(Boolean))];
  // Selbst einsortierte Gruppen folgen den Feldern, „Gestaltung“ braucht man am seltensten.
  if (eigene.size) namen.sort((a, b) => Number(a === 'Gestaltung') - Number(b === 'Gestaltung'));

  const sichtbar = vorlage.felder.filter((f) => wirkt(f, vorlage.felder, daten));
  const gruppen = namen.map((name) => {
    const felder = sichtbar.filter((f) => nameVon(f) === name);
    return { name, felder, kurz: kurzfassung(felder, daten), farben: felder.filter((f) => f.typ === 'farbe').map((f) => String(daten[f.id] ?? f.beispiel)) };
  });
  return { frei: sichtbar.filter((f) => !nameVon(f)), gruppen: gruppen.filter((g) => g.felder.length) };
}
