// Was alle Ansichten der Bedienoberfläche gemeinsam brauchen.

import { createContext } from 'preact';
import { useContext, useEffect, useState } from 'preact/hooks';
import type { AusgabenStand, Eintrag, Liste, Produktion, ZustandNachricht } from '../kern/typen.ts';

export interface Frage {
  titel: string;
  text: string;
  ja: string;
}

export interface Dienste {
  zustand: ZustandNachricht;
  produktion: Produktion;
  /** Bildschirme, NDI und SDI. null, wenn das Programm keine eigenen Ausgaben hat. */
  ausgaben: AusgabenStand | null;
  /** Wie viele Millisekunden die Uhr des Grafik-PCs vor der dieses PCs liegt. */
  versatz: number;
  /** Bilder im Medienordner. */
  medien: string[];
  melde: (text: string, art?: 'fehler' | 'info') => void;
  /** Führt einen Befehl aus und zeigt einen Fehler als Meldung. true = hat geklappt. */
  tu: (fn: () => Promise<unknown>) => Promise<boolean>;
  fragen: (f: Frage) => Promise<boolean>;
  /** Übernimmt eine gerade gespeicherte Grafik sofort, ohne auf die nächste Nachricht vom Kern zu warten. */
  merkeEintrag: (e: Eintrag) => void;
  /** Ändert eine Liste. `fn` bekommt immer den neuesten Stand, auch wenn mehrere Änderungen kurz hintereinander kommen. */
  aendereListe: (id: string, fn: (l: Pick<Liste, 'name' | 'eintraege'>) => Pick<Liste, 'name' | 'eintraege'>) => Promise<boolean>;
  /** Lädt Bilder in den Medienordner. Zurück kommen Name und Pfad der Bilder, bei denen es geklappt hat. */
  bilderHochladen: (dateien: File[], ordner: string) => Promise<{ name: string; pfad: string }[]>;
  /** Lädt Logos hoch und hängt sie an die Liste an, in einer Werbeliste auch Videos. `onStand` meldet den Fortschritt von 0 bis 1. */
  logosHochladen: (dateien: File[], liste: string, onStand?: (anteil: number) => void) => Promise<number>;
  /** Kopiert ein Video in die Produktion und meldet den Fortschritt von 0 bis 1. Zurück kommt sein Pfad. */
  videoHochladen: (datei: File, onStand: (anteil: number) => void, abbruch?: AbortSignal) => Promise<string>;
  /** Legt eine MAZ mit diesem Video an. Zurück kommt ihre Kennung. */
  legeMaz: (video: string) => Promise<string | null>;
  /** Öffnet "Produktion und Ausgabe" beim Ton. */
  zeigeTon: () => void;
  /** Legt aus jeder Vorlage eine vorbereitete Grafik an. */
  legeAusVorlagen: (ids: string[]) => Promise<void>;
  /** Fragt nach, wenn etwas auf Sendung ist. true = die Produktion ist jetzt offen. */
  waehleProduktion: (id: string) => Promise<boolean>;
  zeigeLogos: (liste: string) => void;
  /** Öffnet den Bereich "Vorlagen" bei dieser Vorlage. */
  zeigeVorlage: (id: string) => void;
  /** Fragt bei einer HTML-Seite ohne Feldbeschreibung nach den Feldern. */
  richteEin: (id: string) => void;
  /** Macht aus WebM-Videos eine Vorlage. */
  neuesVideo: (dateien: File[]) => void;
  importiere: (dateien: File[]) => void;
}

export const DiensteKontext = createContext<Dienste | null>(null);

export function useDienste(): Dienste {
  const d = useContext(DiensteKontext);
  if (!d) throw new Error('Dienste fehlen');
  return d;
}

/** Zeit des Grafik-PCs, viermal pro Sekunde aktualisiert. */
export function useJetzt(versatz: number): number {
  const [, zaehle] = useState(0);
  useEffect(() => {
    const t = setInterval(() => zaehle((n) => n + 1), 250);
    return () => clearInterval(t);
  }, []);
  return Date.now() + versatz;
}
