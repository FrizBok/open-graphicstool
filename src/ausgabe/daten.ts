// Macht aus den gespeicherten Feldern das, was eine Vorlage in update() bekommt:
// fertige Bildadressen, Uhren in der Zeit dieses PCs, Listen mit Inhalt.
// Ausgabe und Vorschau benutzen dieselbe Funktion, damit beide immer dasselbe zeigen.

import { istSchleife, MAZ_ID, vorlageVon } from '../kern/maz.ts';
import { normalisiereSpieluhr, spieluhrFuerVorlage } from '../kern/spieluhr.ts';
import { spotFeld, spotsVon } from '../kern/spots.ts';
import type { Dartswert, Felddaten, MazStand, Produktion, Spielwert, SpotStand, Uhrwert } from '../kern/typen.ts';

/** Was die Seite für MAZen (maz.ts) zusätzlich zu ihren Feldern bekommt. */
export interface MazDaten {
  /** Adresse des Videos, leer = keines. */
  video: string;
  uebergang: string;
  lautstaerke: number;
  schleife: boolean;
  transparent: boolean;
  /** null im Vorschaubild. Zeiten in der Uhr dieses PCs. */
  stand: MazStand | null;
}

/** `uhrVersatz`: wie viele Millisekunden die Uhr dieses PCs hinter der des Grafik-PCs liegt. */
export function datenFuerVorlage(produktion: Produktion | null, vorlage: string, felddaten: Felddaten, uhrVersatz: number, maz: MazStand | null = null, spot: SpotStand | null = null, spotVersatz = uhrVersatz): string {
  const dateiAdresse = (w: string) =>
    w && !/^(data:|blob:|https?:|\/)/i.test(w) && produktion ? `/p/${encodeURIComponent(produktion.id)}/medien/${w.split('/').map(encodeURIComponent).join('/')}` : w;
  const uhr = (u: Uhrwert) => ({ modus: u.modus, uhrzeit: u.uhrzeit, laeuft: u.ziel !== null, ziel: u.ziel === null ? null : Math.round(u.ziel - uhrVersatz), rest: u.rest / 1000, dauer: u.dauer });

  const daten: Record<string, unknown> = { ...felddaten };
  const v = vorlageVon(produktion, vorlage);
  if (vorlage === MAZ_ID) {
    daten.schleife = istSchleife(felddaten);
    daten.transparent = produktion?.videos.find((v) => v.pfad === felddaten.video)?.transparent ?? false;
    daten.stand = maz && { ...maz, start: maz.start === null ? null : Math.round(maz.start - uhrVersatz) };
  }
  const mitSpots = spotFeld(v);
  if (mitSpots) daten.spot = spot && { id: spot.id, start: Math.round(spot.start - spotVersatz), dauer: spot.dauer };
  for (const f of v?.felder ?? []) {
    const w = daten[f.id];
    if ((f.typ === 'bild' || f.typ === 'video') && typeof w === 'string') daten[f.id] = dateiAdresse(w);
    else if (f.typ === 'uhr' && typeof w === 'object' && w) daten[f.id] = uhr(w as Uhrwert);
    else if (f.typ === 'spieluhr') daten[f.id] = spieluhrFuerVorlage(f.spieluhr!, normalisiereSpieluhr(f.spieluhr!, w ?? f.beispiel) ?? (f.beispiel as Spielwert), uhrVersatz);
    else if (f.typ === 'darts' && typeof w === 'object' && w) {
      const { vorher: _, ...stand } = w as Dartswert;
      daten[f.id] = stand;
    } else if (f.typ === 'liste') {
      const eintraege = produktion?.listen.find((l) => l.id === w)?.eintraege ?? [];
      const spots = f === mitSpots ? spotsVon(produktion, v, felddaten) : null;
      daten[f.id] = eintraege
        .filter((x) => (spots ? spots.some((s) => s.id === x.id) : x.aktiv))
        .map((x) => ({ id: x.id, name: x.name, text: x.text, bild: dateiAdresse(x.bild), ...(spots && { video: dateiAdresse(x.video ?? '') }) }));
    }
  }
  return JSON.stringify(daten);
}
