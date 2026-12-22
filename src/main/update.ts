// Installiert eine heruntergeladene Version. Suche, Download und Prüfung macht der Kern (src/kern/updates.ts).
//
// Das Programm ist nicht signiert, deshalb scheidet der Weg über Squirrel am Mac aus. Dateien, die das Programm selbst lädt, tragen
// keine Internet-Markierung: Windows SmartScreen und Gatekeeper fragen beim Update daher nicht noch einmal nach.

import { execFile, spawn } from 'node:child_process';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { app, shell } from 'electron';
import { EingabeFehler } from '../kern/fehler.ts';
import type { UpdateProgramm } from '../kern/updates.ts';

const fuehre = promisify(execFile);

/** Startet ein Programm, das dieses hier überlebt. Wirft, wenn Windows den Start verweigert. */
async function starteLosgeloest(datei: string, argumente: string[]): Promise<void> {
  const p = spawn(datei, argumente, { detached: true, stdio: 'ignore' });
  await new Promise<void>((ok, fehler) => {
    p.once('spawn', ok);
    p.once('error', fehler);
  });
  p.unref();
}

/** Wartet auf das Ende des Programms und tauscht es aus. Klappt der Tausch nicht, startet wieder die alte Fassung. */
const TAUSCH = `
while kill -0 "$1" 2>/dev/null; do sleep 0.2; done
rm -rf "$2.alt"
if mv "$2" "$2.alt"; then mv "$3" "$2" || mv "$2.alt" "$2"; fi
rm -rf "$2.alt" "$3"
open "$2"
`;

/** Legt die neue Fassung neben die laufende. Getauscht wird erst nach dem Beenden. */
async function bereiteMacVor(dmg: string, ziel: string): Promise<string> {
  const einhaengen = await fs.mkdtemp(path.join(path.dirname(dmg), 'dmg-'));
  const neu = path.join(path.dirname(ziel), '.Offline-Grafiktool-neu.app');
  try {
    // Gatekeeper startet frisch geladene Programme aus einem versteckten, schreibgeschützten Ordner. Dort lässt sich nichts tauschen.
    if (!ziel.endsWith('.app') || ziel.includes('/AppTranslocation/') || ziel.startsWith('/Volumes/')) throw new Error(`Kein fester Platz: ${ziel}`);
    await fs.access(path.dirname(ziel), constants.W_OK);
    await fuehre('/usr/bin/hdiutil', ['attach', dmg, '-nobrowse', '-readonly', '-mountpoint', einhaengen]);
    try {
      const name = (await fs.readdir(einhaengen)).find((n) => n.endsWith('.app'));
      if (!name) throw new Error('Im Abbild liegt kein Programm.');
      await fs.rm(neu, { recursive: true, force: true });
      await fuehre('/usr/bin/ditto', [path.join(einhaengen, name), neu]);
      await fuehre('/usr/bin/codesign', ['--verify', '--deep', '--strict', neu]);
    } finally {
      await fuehre('/usr/bin/hdiutil', ['detach', einhaengen, '-force']);
    }
    return neu;
  } catch (e) {
    console.error('Update:', e);
    await fs.rm(neu, { recursive: true, force: true }).catch(() => {});
    void shell.openPath(dmg);
    throw new EingabeFehler('Das Programm kann sich an diesem Platz nicht selbst austauschen. Die neue Version ist jetzt geöffnet: Beende das Grafiktool und zieh sie in den Ordner „Programme“.');
  }
}

/** Die Fassung ohne Installation: Die neue Datei kommt neben die alte, denn die läuft noch und bleibt als Rückweg liegen. */
async function legeDaneben(datei: string, ordner: string): Promise<string> {
  const ziel = path.join(ordner, path.basename(datei));
  const teil = `${ziel}.teil`;
  try {
    await fs.copyFile(datei, teil);
    await fs.rename(teil, ziel);
  } catch (e) {
    console.error('Update:', e);
    await fs.rm(teil, { force: true }).catch(() => {});
    throw new EingabeFehler(`Die neue Version lässt sich nicht im Ordner „${ordner}“ speichern. Ist er schreibgeschützt oder voll?`);
  }
  return ziel;
}

/** Nichts zu tun beim Start aus dem Quelltext und unter Linux, dort gibt es keine Programmdateien. */
export function updateProgramm(beenden: (danach?: () => Promise<void>) => void): UpdateProgramm | undefined {
  const probe = process.env.GRAFIKTOOL_UPDATES;
  const windows = process.platform === 'win32';
  if (!app.isPackaged ? !probe : !windows && process.platform !== 'darwin') return undefined;
  // Diese Angabe setzt die Fassung ohne Installation selbst.
  const lose = process.env.PORTABLE_EXECUTABLE_DIR;
  return {
    ordner: path.join(app.getPath('userData'), 'updates'),
    quelle: probe ?? 'https://api.github.com',
    endung: windows ? (lose ? 'Windows-ohne-Installation.exe' : 'Windows-Installer.exe') : `macOS-${process.arch}.dmg`,
    async installiere(datei, darf) {
      if (!app.isPackaged) throw new EingabeFehler('Beim Start aus dem Quelltext lässt sich nichts installieren.');
      if (!windows) {
        const ziel = path.resolve(process.execPath, '..', '..', '..');
        const neu = await bereiteMacVor(datei, ziel);
        try {
          darf();
        } catch (e) {
          await fs.rm(neu, { recursive: true, force: true });
          throw e;
        }
        return beenden(() => starteLosgeloest('/bin/sh', ['-c', TAUSCH, 'sh', String(process.pid), ziel, neu]));
      }
      if (lose) {
        const neu = await legeDaneben(datei, lose);
        darf();
        return beenden(() => starteLosgeloest(neu, []));
      }
      darf();
      // Dieselben Angaben wie beim electron-updater: still installieren, auf das Ende dieses Programms warten, neu starten.
      try {
        await starteLosgeloest(datei, ['--updated', '/S', '--force-run']);
      } catch (e) {
        console.error('Update:', e);
        throw new EingabeFehler('Windows hat den Start der Installation verhindert. Vielleicht blockiert sie ein Virenschutz oder „Smart App Control“.');
      }
      beenden();
    },
  };
}
