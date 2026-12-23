// Eine vorbereitete Grafik ausfüllen: Eingaben speichern sich nach einer kurzen Pause von selbst und gehen nicht von selbst auf Sendung.

import { useEffect, useRef, useState } from 'preact/hooks';
import type { Eintrag, Felddaten, Feldwert } from '../kern/typen.ts';
import { useDienste } from './dienste.ts';
import type { UhrEinstellung } from './felder.tsx';
import { aendern, senden } from './verbindung.ts';

export const eintragPfad = (id: string) => `/api/eintraege/${encodeURIComponent(id)}`;

/** Alle offenen Formulare, zum Beispiel für „Rückgängig“: erst speichern, dann den gespeicherten Stand zeigen. */
const offene = new Set<{ sichern: () => Promise<boolean>; vergiss: () => void }>();
export const sichereAlle = async () => (await Promise.all([...offene].map((x) => x.sichern()))).every(Boolean);
export const vergissAlle = () => offene.forEach((x) => x.vergiss());

export function useEntwurf(eintrag: Eintrag) {
  const { tu, merkeEintrag } = useDienste();
  /** Was gerade im Formular steht und den gespeicherten Stand überdeckt, bis das Feld verlassen ist. */
  const [offen, setOffen] = useState<Felddaten>({});
  const ungesichert = useRef<Felddaten>({});
  const timer = useRef<ReturnType<typeof setTimeout>>();

  const speichert = useRef<Promise<boolean>>(Promise.resolve(true));

  /**
   * Speichert sofort, was noch aussteht, und wartet auch auf ein Speichern, das schon läuft. Ein Klick auf „Einblenden“ verlässt
   * zuerst das Feld und speichert damit. Ohne das Warten ginge der alte Text auf Sendung.
   */
  const sichern = (): Promise<boolean> => {
    clearTimeout(timer.current);
    speichert.current = speichert.current.then(async (vorher) => {
      const daten = ungesichert.current;
      if (!Object.keys(daten).length) return vorher;
      ungesichert.current = {};
      const ok = await tu(async () => merkeEintrag(await aendern<Eintrag>(eintragPfad(eintrag.id), { daten })));
      if (!ok) ungesichert.current = { ...daten, ...ungesichert.current };
      return ok;
    });
    return speichert.current;
  };
  useEffect(() => {
    const x = { sichern, vergiss: () => setOffen((o) => Object.fromEntries(Object.entries(o).filter(([id]) => id in ungesichert.current))) };
    offene.add(x);
    return () => {
      offene.delete(x);
      void sichern();
    };
  }, []);

  return {
    daten: { ...eintrag.daten, ...offen } as Felddaten,
    sichern,
    /** Vergisst, was noch aussteht, zum Beispiel vor dem Löschen. */
    verwirf: () => {
      ungesichert.current = {};
    },
    setzeFeld: (id: string, w: Feldwert) => {
      ungesichert.current = { ...ungesichert.current, [id]: w };
      setOffen((o) => ({ ...o, [id]: w }));
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void sichern(), 400);
    },
    setzeUhr: (feld: string, w: UhrEinstellung) => void tu(() => senden('/api/uhr', { eintrag: eintrag.id, feld, aktion: 'setzen', ...w })),
    feldVerlassen: async () => {
      if (await sichern()) setOffen((o) => Object.fromEntries(Object.entries(o).filter(([id]) => id in ungesichert.current)));
    },
  };
}
