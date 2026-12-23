// Electron-Hauptprozess: startet den Kern und zeigt die Bedienoberfläche in einem Programmfenster.

import { app, BrowserWindow, dialog, Menu, shell, type MenuItemConstructorOptions } from 'electron';
import path from 'node:path';
import { starteKern, type Kern } from '../kern/server.ts';
import { beigabenIn, STANDARD_PORT, standardOrdner } from '../kern/orte.ts';
import { Ausgaben } from './ausgaben.ts';
import { updateProgramm } from './update.ts';

let kern: Kern | null = null;
let fenster: BrowserWindow | null = null;
let beendenBestaetigt = false;
/** Letzter Schritt vor dem Ende, zum Beispiel der Start der neuen Version. */
let nachDemEnde: (() => Promise<void>) | undefined;
const ausgaben = new Ausgaben(() => fenster);

// Windows meldet verdeckte Fenster, und Chromium hört dann auf zu zeichnen. Die Ausgabe darf nie einfrieren.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

// Chromium lädt sonst beim Start ein Wörterbuch aus dem Internet, auch wenn jedes Fenster die Rechtschreibprüfung abschaltet.
app.on('session-created', (s) => {
  s.setSpellCheckerEnabled(false);
  if (process.platform !== 'darwin') s.setSpellCheckerLanguages([]);
});

// Tests laufen gleichzeitig und neben einem installierten Programm, jeder mit eigenem Ordner.
if (process.env.GRAFIKTOOL_DATEN) app.setPath('userData', path.join(process.env.GRAFIKTOOL_DATEN, 'electron'));

// Nur eine Instanz: Ein zweiter Start holt das vorhandene Fenster nach vorn.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!fenster) return;
    if (fenster.isMinimized()) fenster.restore();
    fenster.focus();
  });
  app.whenReady().then(starten, (e: unknown) => abbruch('Das Programm konnte nicht starten.', e));
}

function abbruch(titel: string, e: unknown): void {
  const text = e instanceof Error ? e.message : String(e);
  dialog.showErrorBox(titel, text);
  app.exit(1);
}

/** Port aus der Umgebung (für Tests), sonst der feste Standard-Port, damit die OBS-Adresse gleich bleibt. */
function gewuenschterPort(): number {
  const p = Number(process.env.GRAFIKTOOL_PORT);
  return Number.isInteger(p) && p >= 0 && p < 65536 && process.env.GRAFIKTOOL_PORT ? p : STANDARD_PORT;
}

async function starten(): Promise<void> {
  const ordner = process.env.GRAFIKTOOL_DATEN
    ? { produktionen: path.join(process.env.GRAFIKTOOL_DATEN, 'Produktionen') }
    : standardOrdner(app.getPath('documents'));
  const beispiele = app.isPackaged ? path.join(process.resourcesPath, 'vorlagen-beispiele') : path.join(app.getAppPath(), 'vorlagen-beispiele');
  const port = gewuenschterPort();

  try {
    kern = await starteKern({
      produktionenOrdner: ordner.produktionen,
      oberflaecheOrdner: path.join(__dirname, 'oberflaeche'),
      beispielOrdner: beispiele,
      beigaben: beigabenIn(__dirname),
      beispielProduktion: true,
      einstellungenDatei: path.join(process.env.GRAFIKTOOL_DATEN ?? app.getPath('userData'), 'einstellungen.json'),
      ausgaben,
      updates: updateProgramm((danach) => {
        beendenBestaetigt = true;
        nachDemEnde = danach;
        app.quit();
      }),
      ordnerOeffnen: (p) => void shell.openPath(p),
      ordnerWaehlen: async (start) => {
        const o: Electron.OpenDialogOptions = { title: 'Speicherort wählen', buttonLabel: 'Hier speichern', defaultPath: start, properties: ['openDirectory', 'createDirectory'] };
        const r = await (fenster ? dialog.showOpenDialog(fenster, o) : dialog.showOpenDialog(o));
        return r.canceled ? null : (r.filePaths[0] ?? null);
      },
      papierkorb: (p) => shell.trashItem(p),
      port,
      host: '0.0.0.0',
      version: app.getVersion(),
    });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EADDRINUSE') {
      abbruch(
        `Port ${port} ist belegt`,
        `Ein anderes Programm benutzt schon den Port ${port}. Läuft das Grafiktool vielleicht schon, oder ein anderes Grafikprogramm? Bitte das andere Programm beenden und neu starten.`,
      );
    } else abbruch('Das Programm konnte nicht starten.', e);
    return;
  }

  menue();
  fensterOeffnen();
  ausgaben.starte();
  app.on('activate', () => {
    if (!fenster) fensterOeffnen();
  });
}

function fensterOeffnen(): void {
  if (!kern) return;
  const port = kern.port;
  fenster = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: 'Offline-Grafiktool',
    backgroundColor: '#1b1c1e',
    // Keine Rechtschreibprüfung: Sie würde Wörterbücher aus dem Internet laden.
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });

  // Links mit target="_blank": Die Ausgabeseite als eigenes Fenster, alles andere im normalen Browser.
  fenster.webContents.setWindowOpenHandler(({ url }) => {
    const u = new URL(url);
    if ((u.hostname === 'localhost' || u.hostname === '127.0.0.1') && u.port === String(port) && u.pathname === '/ausgabe') {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: { width: 960, height: 540, title: 'Ausgabe', backgroundColor: '#000000', autoHideMenuBar: true },
      };
    }
    if (u.protocol === 'http:' || u.protocol === 'https:') void shell.openExternal(url);
    return { action: 'deny' };
  });
  // Die Bedienoberfläche bleibt immer auf dem eigenen Server.
  fenster.webContents.on('will-navigate', (ev, url) => {
    const u = new URL(url);
    if (!(u.hostname === 'localhost' && u.port === String(port))) ev.preventDefault();
  });

  fenster.on('close', (ev) => {
    if (!darfBeenden()) ev.preventDefault();
  });
  fenster.on('closed', () => {
    fenster = null;
    // Auf allen Systemen gilt: Hauptfenster zu = Programm aus. Sonst liefe der Server unsichtbar weiter.
    app.quit();
  });

  void fenster.loadURL(`http://localhost:${port}/`);
}

function menue(): void {
  const vorlage: MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
    {
      label: 'Datei',
      submenu: [
        { label: 'Ordner mit den Produktionen öffnen', click: () => kern && void shell.openPath(kern.produktionen.ordner) },
        { type: 'separator' },
        process.platform === 'darwin' ? { role: 'close', label: 'Fenster schließen' } : { role: 'quit', label: 'Beenden' },
      ],
    },
    {
      label: 'Bearbeiten',
      submenu: [
        { role: 'undo', label: 'Rückgängig' },
        { role: 'redo', label: 'Wiederholen' },
        { type: 'separator' },
        { role: 'cut', label: 'Ausschneiden' },
        { role: 'copy', label: 'Kopieren' },
        { role: 'paste', label: 'Einfügen' },
        { role: 'selectAll', label: 'Alles auswählen' },
      ],
    },
    {
      label: 'Ansicht',
      submenu: [
        { role: 'reload', label: 'Neu laden' },
        { role: 'toggleDevTools', label: 'Entwicklerwerkzeuge' },
        { type: 'separator' },
        { role: 'resetZoom', label: 'Originalgröße' },
        { role: 'zoomIn', label: 'Vergrößern' },
        { role: 'zoomOut', label: 'Verkleinern' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Vollbild' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(vorlage));
}

/** Fragt nach, wenn noch Grafiken auf Sendung sind. Gibt true zurück, wenn beendet werden darf. */
function darfBeenden(): boolean {
  if (beendenBestaetigt || !kern || !kern.sendet()) return true;
  const aufSendung = kern.sendung.stand().ebenen.length;
  if (aufSendung > 0) {
    const optionen = {
      type: 'warning' as const,
      buttons: ['Beenden', 'Abbrechen'],
      defaultId: 1,
      cancelId: 1,
      title: 'Grafiken auf Sendung',
      message: aufSendung === 1 ? 'Eine Grafik ist gerade auf Sendung.' : `${aufSendung} Grafiken sind gerade auf Sendung.`,
      detail: 'Beim Beenden verschwinden sie aus OBS, vMix und allen anderen Ausgaben.',
    };
    const wahl = fenster ? dialog.showMessageBoxSync(fenster, optionen) : dialog.showMessageBoxSync(optionen);
    if (wahl === 1) return false;
  }
  beendenBestaetigt = true;
  return true;
}

app.on('before-quit', (ev) => {
  if (!darfBeenden()) ev.preventDefault();
});
app.on('will-quit', (ev) => {
  if (!kern) return;
  ev.preventDefault();
  const k = kern;
  kern = null;
  // NDI und SDI zuerst: Ihre Threads müssen die Bibliothek verlassen haben, bevor das Programm endet.
  void ausgaben
    .stoppe()
    .finally(() => k.stoppen())
    .finally(() => nachDemEnde?.())
    .catch((e: unknown) => console.error('Beim Beenden:', e))
    .finally(() => app.exit(0));
});
