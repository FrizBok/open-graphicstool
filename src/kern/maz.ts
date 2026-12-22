// MAZ: ein fertiges Video, das auf einer Ebene läuft. Jede Produktion hat dafür dieselbe eingebaute Vorlage.
// Der Stand (läuft seit wann, angehalten wo) liegt im Kern. Alle Ausgaben, die Bedienung und Companion rechnen die
// Stelle im Video daraus selbst aus und sind deshalb immer beieinander. Reine Logik, die Zeit kommt von außen.

import { EingabeFehler } from './fehler.ts';
import type { EbeneZustand, Felddaten, MazStand, Produktion, Vorlage, VorlagenInfo } from './typen.ts';

/** Das @ kann in keinem Vorlagenordner vorkommen, den das Programm selbst anlegt. */
export const MAZ_ID = '@maz';
/** So viel Zeit bekommen die Ausgaben, um das erste Bild zu laden. Danach beginnen alle im selben Moment. */
export const VORLAUF = 400;

export const MAZ_VORLAGE: Vorlage = {
  format: 1,
  name: 'MAZ',
  beschreibung: 'Ein fertiges Video mit Ton abspielen.',
  ebene: 3,
  aufloesung: { breite: 1920, hoehe: 1080 },
  anpassbar: true,
  ausblendDauer: 500,
  standzeit: null,
  felder: [
    { id: 'video', typ: 'video', label: 'Video', gruppe: '', beispiel: '' },
    {
      id: 'ende',
      typ: 'auswahl',
      label: 'Wenn das Video zu Ende ist',
      gruppe: '',
      beispiel: 'aus',
      optionen: [
        { wert: 'aus', label: 'Ausblenden' },
        { wert: 'weiter', label: 'Weiter im Ablauf' },
        { wert: 'stehen', label: 'Letztes Bild bleibt stehen' },
        { wert: 'schleife', label: 'Von vorn (Schleife)' },
      ],
    },
    {
      id: 'uebergang',
      typ: 'auswahl',
      label: 'Ein- und Ausblenden',
      gruppe: '',
      beispiel: 'schnitt',
      optionen: [
        { wert: 'schnitt', label: 'Harter Schnitt' },
        { wert: 'weich', label: 'Weich (halbe Sekunde)' },
      ],
    },
    { id: 'lautstaerke', typ: 'zahl', label: 'Lautstärke in Prozent', gruppe: '', beispiel: 100, min: 0, max: 100, schritt: 5 },
  ],
};

export const MAZ_INFO: VorlagenInfo = { id: MAZ_ID, vorlage: MAZ_VORLAGE, fehler: [], warnungen: [] };

/** Vorlagen aus dem Ordner der Produktion und die eingebaute. */
export const alleVorlagen = (p: Pick<Produktion, 'vorlagen'>): VorlagenInfo[] => [...p.vorlagen, MAZ_INFO];
export const vorlageVon = (p: Pick<Produktion, 'vorlagen'> | null, id: string): Vorlage | null => (p && alleVorlagen(p).find((v) => v.id === id)?.vorlage) || null;

export const istSchleife = (daten: Felddaten) => daten.ende === 'schleife';

export const neueMaz = (dauer: number, jetzt: number): MazStand => ({ dauer, start: jetzt + VORLAUF, position: 0 });

/** Stelle im Video in Millisekunden. */
export function mazPosition(m: MazStand, schleife: boolean, jetzt: number): number {
  const p = m.start === null ? m.position : Math.max(0, jetzt - m.start);
  return schleife && m.start !== null ? p % m.dauer : Math.min(p, m.dauer);
}

/** Wann das Video zu Ende ist. null = angehalten oder Schleife. */
export const mazEnde = (e: Pick<EbeneZustand, 'maz' | 'daten'>): number | null => (!e.maz || e.maz.start === null || istSchleife(e.daten) ? null : e.maz.start + e.maz.dauer);

/** Führt einen Knopfdruck aus: start, pause, umschalten, von-vorn, oder springen (mit `sekunden` an eine Stelle oder `plus` vor und zurück). */
export function schalteMaz(m: MazStand, befehl: Record<string, unknown>, schleife: boolean, jetzt: number): MazStand {
  const hier = mazPosition(m, schleife, jetzt);
  const stelle = (p: number): MazStand => (m.start === null ? { ...m, position: p } : { ...m, start: jetzt - p, position: p });
  switch (befehl.aktion) {
    case 'umschalten':
      return schalteMaz(m, { aktion: m.start === null ? 'start' : 'pause' }, schleife, jetzt);
    case 'start':
      if (m.start !== null) return m;
      return hier >= m.dauer ? neueMaz(m.dauer, jetzt) : { ...m, start: jetzt - hier };
    case 'pause':
      return m.start === null ? m : { ...m, start: null, position: hier };
    case 'von-vorn':
      return neueMaz(m.dauer, jetzt);
    case 'springen': {
      const { sekunden, plus } = befehl;
      const ziel = typeof sekunden === 'number' ? sekunden * 1000 : typeof plus === 'number' ? hier + plus * 1000 : NaN;
      if (!Number.isFinite(ziel)) throw new EingabeFehler('Zum Springen "sekunden" oder "plus" als Zahl angeben.');
      return stelle(Math.min(m.dauer, Math.max(0, ziel)));
    }
    default:
      throw new EingabeFehler('"aktion" muss start, pause, umschalten, von-vorn oder springen sein.');
  }
}
