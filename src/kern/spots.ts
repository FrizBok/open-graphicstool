// Werbepause: Eine Liste aus Videos und Bildern läuft in einer Grafik nacheinander durch, danach wieder von vorn.
// Welcher Eintrag seit wann läuft, steht im Kern. Alle Ausgaben rechnen daraus dieselbe Stelle aus, wie bei einer MAZ.
// Reine Logik, die Zeit kommt von außen.

import { VORLAUF } from './maz.ts';
import type { Felddaten, Liste, ListenEintrag, Produktion, SpotStand, VideoInfo, Vorlage } from './typen.ts';

export interface Spot {
  id: string;
  name: string;
  /** In Millisekunden. */
  dauer: number;
  /** null = Bild. */
  video: VideoInfo | null;
}

/** So lange steht ein Bild, wenn die Vorlage kein Feld „sekunden“ hat. */
const BILD_SEKUNDEN = 8;
/** War der PC so lange nicht dabei, beginnt der nächste Eintrag jetzt, statt mittendrin. */
const VERPASST = 2000;

type MitListen = Pick<Produktion, 'listen' | 'videos'>;

/** Das Listenfeld, dessen Videos die Grafik abspielt. */
export const spotFeld = (v: Vorlage | null) => v?.felder.find((f) => f.typ === 'liste' && f.videos) ?? null;

/** Warum ein Eintrag übersprungen wird, leer = er läuft. */
export function spotFehler(p: Pick<Produktion, 'videos'>, e: ListenEintrag): string {
  if (!e.video) return e.bild ? '' : 'Ohne Datei';
  const v = p.videos.find((x) => x.pfad === e.video);
  return v ? v.fehler : 'Die Datei fehlt.';
}

/** Die Einträge, die wirklich laufen, in ihrer Reihenfolge. */
export function spotsAus(p: MitListen, liste: Pick<Liste, 'eintraege'> | undefined, sekunden: unknown): Spot[] {
  const bild = Math.max(1, Number(sekunden) || BILD_SEKUNDEN) * 1000;
  return (liste?.eintraege ?? [])
    .filter((e) => e.aktiv && !spotFehler(p, e))
    .map((e) => {
      const video = (e.video && p.videos.find((v) => v.pfad === e.video)) || null;
      return { id: e.id, name: e.name, dauer: video ? video.dauer : bild, video };
    });
}

export function spotsVon(p: MitListen | null, vorlage: Vorlage | null, daten: Felddaten): Spot[] {
  const f = spotFeld(vorlage);
  return p && f ? spotsAus(p, p.listen.find((l) => l.id === daten[f.id]), daten.sekunden) : [];
}

const beginne = (spots: Spot[], nr: number, start: number): SpotStand | null => {
  const s = spots[nr % spots.length];
  return s ? { id: s.id, nr: nr % spots.length, start, dauer: s.dauer } : null;
};

/** Der Nächste nach `stand`. Wurde der laufende Eintrag entfernt, ist das der, der an seine Stelle gerückt ist. */
export function naechsterSpot(spots: Spot[], stand: SpotStand | null, start: number): SpotStand | null {
  if (!stand) return beginne(spots, 0, start);
  const nr = spots.findIndex((s) => s.id === stand.id);
  return beginne(spots, nr < 0 ? stand.nr : nr + 1, start);
}

/** Was jetzt laufen soll. Ist nichts zu tun, kommt `stand` unverändert zurück. */
export function stelleSpot(spots: Spot[], stand: SpotStand | null, jetzt: number): SpotStand | null {
  if (!spots.length) return null;
  if (!stand || !spots.some((s) => s.id === stand.id)) return naechsterSpot(spots, stand, jetzt + VORLAUF);
  const ende = stand.start + stand.dauer;
  if (jetzt < ende) return stand;
  return naechsterSpot(spots, stand, jetzt - ende < VERPASST ? ende : jetzt + VORLAUF);
}
