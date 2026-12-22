import path from 'node:path';
import { promises as fs } from 'node:fs';
import { _electron as electron, type ElectronApplication, type Page } from 'playwright';
import type { AusgabenStand } from '../../src/kern/typen.ts';
import { WURZEL } from '../kern/hilfen.ts';

export interface Programm {
  app: ElectronApplication;
  bedienung: Page;
  /** Befehl an den Kern, wie ihn die Bedienoberfläche schickt. */
  api: <T = unknown>(methode: string, pfad: string, koerper?: unknown) => Promise<T>;
  ausgaben: () => Promise<AusgabenStand>;
}

/** Startet das echte Programm mit eigenem Datenordner. */
export async function starteProgramm(datenOrdner: string, env: Record<string, string> = {}, schalter: string[] = []): Promise<Programm> {
  const app = await electron.launch({
    args: [...(process.platform === 'linux' ? ['--no-sandbox'] : []), ...schalter, WURZEL],
    env: { ...process.env, GRAFIKTOOL_DATEN: datenOrdner, GRAFIKTOOL_PORT: '0', ...env } as Record<string, string>,
  });
  // Fehlermeldungen des Programms gehören ins Protokoll, sonst bleibt nur „Bedingung nicht erfüllt“.
  app.on('console', (m) => m.type() === 'error' && console.error('Programm:', m.text()));
  const bedienung = await app.firstWindow();
  await bedienung.waitForLoadState('domcontentloaded');
  const basis = new URL(bedienung.url()).origin;
  const api = async <T,>(methode: string, pfad: string, koerper?: unknown): Promise<T> => {
    const r = await fetch(basis + pfad, { method: methode, body: koerper === undefined ? undefined : JSON.stringify(koerper) });
    const daten = (await r.json()) as T;
    if (!r.ok) throw new Error(`${pfad}: ${JSON.stringify(daten)}`);
    return daten;
  };
  return { app, bedienung, api, ausgaben: () => api<AusgabenStand>('GET', '/api/ausgaben') };
}

export const leseEinstellungen = async (ordner: string) => JSON.parse(await fs.readFile(path.join(ordner, 'einstellungen.json'), 'utf8')) as { ausgaben?: { bildschirme: { id: string; name: string; art: string }[]; ndi: { an: boolean; rate: number } } };
