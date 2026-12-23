// Listen einer Produktion (listen/<kennung>.json), zum Beispiel Sponsoren. Mehrere Vorlagen können dieselbe Liste zeigen.

import { randomUUID } from 'node:crypto';
import { EingabeFehler } from './fehler.ts';
import type { ListenEintrag } from './typen.ts';

export const MAX_LISTENEINTRAEGE = 1000;
const istObjekt = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** Pfad innerhalb des Medienordners, leer = keine Datei. */
function pruefePfad(wert: unknown, name: string, beispiel: string, wo: string): string {
  if (wert === undefined || wert === null || wert === '') return '';
  if (typeof wert !== 'string' || wert.length > 500 || /^([a-z]+:|[\\/])/i.test(wert) || wert.split(/[\\/]/).some((t) => t === '..' || t.startsWith('.'))) {
    throw new EingabeFehler(`${wo}: "${name}" muss eine Datei aus dem Medienordner sein, zum Beispiel "${beispiel}".`);
  }
  return wert.replace(/\\/g, '/');
}

function pruefeText(wert: unknown, name: string, wo: string): string {
  if (wert === undefined || wert === null) return '';
  if (typeof wert !== 'string' || wert.length > 500) throw new EingabeFehler(`${wo}: "${name}" muss ein Text mit höchstens 500 Zeichen sein.`);
  return wert.trim();
}

export function pruefeListe(roh: unknown): { name: string; eintraege: ListenEintrag[] } {
  if (!istObjekt(roh) || !Array.isArray(roh.eintraege)) throw new EingabeFehler('Eine Liste braucht "eintraege".');
  if (roh.format !== undefined && roh.format !== 1) throw new EingabeFehler('Unbekanntes "format". Dieses Programm kennt nur "format": 1.');
  if (roh.eintraege.length > MAX_LISTENEINTRAEGE) throw new EingabeFehler(`Eine Liste kann höchstens ${MAX_LISTENEINTRAEGE} Einträge haben.`);
  const ids = new Set<string>();
  const eintraege = roh.eintraege.map((x: unknown, i: number): ListenEintrag => {
    const wo = `Eintrag ${i + 1}`;
    if (!istObjekt(x)) throw new EingabeFehler(`${wo} muss ein Objekt mit "name" und "bild" sein.`);
    const id = typeof x.id === 'string' && x.id && x.id.length <= 100 && !ids.has(x.id) ? x.id : randomUUID().slice(0, 8);
    ids.add(id);
    const video = pruefePfad(x.video, 'video', 'videos/spot.mp4', wo);
    return { id, name: pruefeText(x.name, 'name', wo), text: pruefeText(x.text, 'text', wo), bild: pruefePfad(x.bild, 'bild', 'sponsoren/firma.png', wo), ...(video && { video }), aktiv: x.aktiv !== false };
  });
  return { name: pruefeText(roh.name, 'name', 'Liste'), eintraege };
}
