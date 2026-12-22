// Merkt, wenn sich im Ordner der Produktionen etwas ändert, zum Beispiel weil Claude Code dort eine Vorlage schreibt.

import { promises as fs, watch, type FSWatcher } from 'node:fs';
import path from 'node:path';
import { alleDateien } from './produktionen.ts';

/** So lange muss Ruhe sein, bevor neu gelesen wird. Beim Schreiben einer Vorlage ändern sich mehrere Dateien kurz nacheinander. */
const RUHE = 400;

/** Ruft `beiAenderung` nach jeder Änderung im Ordner auf. Gibt eine Funktion zum Beenden zurück. */
export function beobachteOrdner(ordner: string, beiAenderung: () => Promise<void>): () => void {
  let waechter: FSWatcher | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let aus = false;
  let laeuft = false;
  let nochmal = false;

  const los = async () => {
    if (laeuft) {
      nochmal = true;
      return;
    }
    laeuft = true;
    try {
      await beiAenderung();
    } catch (e) {
      console.error('Änderung im Ordner der Produktionen konnte nicht gelesen werden:', e);
    }
    laeuft = false;
    if (nochmal && !aus) {
      nochmal = false;
      melde();
    }
  };
  const melde = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void los(), RUHE);
  };
  const starte = () => {
    if (aus) return;
    try {
      waechter = watch(ordner, { recursive: true, persistent: false }, (_art, datei) => {
        // Vorläufige Dateien und Ordner des Programms selbst beginnen mit einem Punkt oder enden auf .tmp.
        const name = String(datei ?? '');
        if (name.split(/[\\/]/).some((t) => t.startsWith('.')) || name.endsWith('.tmp')) return;
        melde();
      });
      waechter.on('error', () => {
        // Kommt unter Windows vor, wenn ein beobachteter Ordner verschwindet. Kurz danach neu anfangen.
        waechter?.close();
        waechter = null;
        timer = setTimeout(starte, 2000);
      });
    } catch (e) {
      // Netzlaufwerke können das nicht immer. Dann bleibt "Vorlagen neu einlesen".
      console.warn('Der Ordner der Produktionen lässt sich nicht beobachten:', e);
    }
  };
  starte();
  return () => {
    aus = true;
    clearTimeout(timer);
    waechter?.close();
  };
}

/** Kurze Beschreibung aller Dateien eines Ordners. Ändert sich eine Datei, ändert sich auch dieser Text. */
export async function fingerabdruck(ordner: string): Promise<string> {
  const teile: string[] = [];
  for (const d of (await alleDateien(ordner).catch(() => [])).filter((x) => !x.endsWith('.tmp')).sort()) {
    const s = await fs.stat(path.join(ordner, d)).catch(() => null);
    if (s) teile.push(`${d}|${s.size}|${s.mtimeMs}`);
  }
  return teile.join('\n');
}
