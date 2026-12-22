// Ausgabe über die Grafikkarte: ein randloses Fenster, das einen Bildschirm (HDMI, DisplayPort, USB-C) ganz ausfüllt.
// Es liegt über allen anderen Fenstern und der Taskleiste und bekommt nie den Fokus. Wer am PC zwischen Programmen
// wechselt, sieht dort deshalb weiter die Ausgabe und nichts von Windows.

import { BrowserWindow, globalShortcut, powerSaveBlocker, screen, type Display } from 'electron';
import { EingabeFehler } from '../kern/fehler.ts';
import type { BildArt, Bildschirm, BildschirmWunsch } from '../kern/typen.ts';
import { leseWuensche, ordneZu, type Angeschlossen } from './bildschirm-wahl.ts';

/**
 * So oft holt das Programm die Ausgabe nach vorn. Bei Windows-Taste + D hebt Windows die Taskleiste darüber,
 * und andere Programme können sich ebenfalls davorlegen. So lange, wie dieser Abstand ist, wäre das zu sehen.
 */
const WACHE = 50;
/** Schaltet alle Bildschirme ab, auch wenn die Ausgabe die Bedienoberfläche verdeckt. */
const NOTAUS = 'CommandOrControl+Shift+F12';

/** Physische Seitenlänge. Bei krummer Skalierung (175 %) rundet das System auf, Bildschirme haben aber gerade Maße. */
const pixel = (laenge: number, skalierung: number) => Math.floor((laenge * skalierung) / 2) * 2;

export class Bildschirme {
  #basis = '';
  #offen = false;
  #wuensche: BildschirmWunsch[] = [];
  #fenster = new Map<string, { fenster: BrowserWindow; art: BildArt; lage: string }>();
  #geaendert: () => void = () => {};
  #wache: ReturnType<typeof setInterval> | undefined;
  #wachhalten: number | undefined;
  #bedienung: () => BrowserWindow | null;

  constructor(bedienung: () => BrowserWindow | null) {
    this.#bedienung = bedienung;
  }

  bereite(basis: string, gespeichert: unknown, geaendert: () => void): void {
    this.#basis = basis;
    this.#wuensche = leseWuensche(gespeichert);
    this.#geaendert = geaendert;
  }

  /** Öffnet die gemerkten Ausgaben und folgt ab jetzt dem An- und Abstecken. Erst aufrufen, wenn die Bedienoberfläche offen ist. */
  starte(): void {
    this.#offen = true;
    // Nach einem Neustart soll die Ausgabe nie die Bedienoberfläche verdecken.
    const hier = this.#bedienBildschirm();
    this.#wuensche = this.#wuensche.filter((w) => ordneZu([w], this.#angeschlossen()).get(w)?.id !== hier);
    const neu = () => {
      this.#gleicheAb();
      this.#geaendert();
    };
    screen.on('display-added', neu);
    screen.on('display-removed', neu);
    screen.on('display-metrics-changed', neu);
    neu();
  }

  stoppe(): void {
    this.#offen = false;
    this.#gleicheAb();
  }

  zumSpeichern(): BildschirmWunsch[] {
    return this.#wuensche;
  }

  stand(): Bildschirm[] {
    const da = this.#angeschlossen();
    const zuordnung = ordneZu(this.#wuensche, da);
    const hier = this.#bedienBildschirm();
    return [
      ...screen.getAllDisplays().map((d, i) => {
        const id = String(d.id);
        const wunsch = this.#wuensche.find((w) => zuordnung.get(w)?.id === id);
        return {
          id,
          name: da[i]!.name || `Bildschirm ${i + 1}`,
          angeschlossen: true,
          breite: pixel(d.size.width, d.scaleFactor),
          hoehe: pixel(d.size.height, d.scaleFactor),
          hertz: Math.round(d.displayFrequency * 100) / 100,
          bedienung: id === hier,
          art: wunsch?.art ?? null,
        };
      }),
      ...this.#wuensche.filter((w) => !zuordnung.has(w)).map((w) => ({ id: w.id, name: w.name || 'Bildschirm', angeschlossen: false, breite: 0, hoehe: 0, hertz: 0, bedienung: false, art: w.art })),
    ];
  }

  setze(id: string, art: BildArt | null): void {
    const da = this.#angeschlossen();
    const zuordnung = ordneZu(this.#wuensche, da);
    const ziel = da.find((b) => b.id === id);
    const alt = this.#wuensche.find((w) => (ziel ? zuordnung.get(w)?.id === id : w.id === id && !zuordnung.has(w)));
    if (art && !ziel) throw new EingabeFehler('Dieser Bildschirm ist gerade nicht angeschlossen.');
    // Ein nicht zugeordneter Wunsch mit derselben Kennung stammt von einem anderen Gerät an diesem Anschluss und ist überholt.
    this.#wuensche = this.#wuensche.filter((w) => w !== alt && !(art && w.id === id));
    if (art && ziel) this.#wuensche.push({ id, name: ziel.name, art });
    this.#gleicheAb();
    this.#geaendert();
  }

  #angeschlossen(): Angeschlossen[] {
    return screen.getAllDisplays().map((d) => ({ id: String(d.id), name: d.label }));
  }

  #bedienBildschirm(): string | null {
    const f = this.#bedienung();
    return f && !f.isDestroyed() ? String(screen.getDisplayMatching(f.getNormalBounds()).id) : null;
  }

  /** Bringt die Fenster auf den gewünschten Stand. Fehlt ein Bildschirm, schließt sein Fenster, sonst schöbe es Windows auf einen anderen. */
  #gleicheAb(): void {
    const bildschirme = new Map(screen.getAllDisplays().map((d) => [String(d.id), d]));
    const soll = new Map<string, BildArt>();
    if (this.#offen) for (const [w, b] of ordneZu(this.#wuensche, this.#angeschlossen())) soll.set(b.id, w.art);

    for (const [id, x] of [...this.#fenster]) {
      if (soll.has(id) && !x.fenster.isDestroyed()) continue;
      this.#fenster.delete(id);
      if (!x.fenster.isDestroyed()) x.fenster.destroy();
    }
    for (const [id, art] of soll) {
      const d = bildschirme.get(id)!;
      const x = this.#fenster.get(id);
      const lage = JSON.stringify([d.bounds, d.scaleFactor]);
      if (!x) this.#fenster.set(id, { fenster: this.#oeffne(d, art), art, lage });
      else {
        if (x.lage !== lage) x.fenster.setBounds(d.bounds);
        if (x.art !== art) void x.fenster.loadURL(this.#adresse(art)).catch(() => {});
        Object.assign(x, { art, lage });
      }
    }
    this.#wacheStellen();
  }

  #adresse = (art: BildArt) => `${this.#basis}/ausgabe?fenster=${art}`;

  #oeffne(d: Display, art: BildArt): BrowserWindow {
    const f = new BrowserWindow({
      ...d.bounds,
      show: false,
      frame: false,
      thickFrame: false,
      roundedCorners: false,
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      // Kein Vollbild des Systems: Windows macht so ein Fenster kleiner, sobald ein anderes Programm vorn ist, macOS legt es auf einen eigenen Space.
      fullscreenable: false,
      enableLargerThanScreen: true,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      title: 'Grafiktool Ausgabe',
      backgroundColor: '#000000',
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, backgroundThrottling: false },
    });
    // Ab dieser Stufe liegt das Fenster auch über der Taskleiste und der Menüleiste.
    f.setAlwaysOnTop(true, 'screen-saver');
    if (process.platform === 'darwin') f.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    // Beim Erstellen rechnet Windows mit der Skalierung des Hauptbildschirms, deshalb noch einmal setzen.
    f.setBounds(d.bounds);
    f.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    f.webContents.on('render-process-gone', () => setTimeout(() => !f.isDestroyed() && f.webContents.reload(), 200));
    f.on('minimize', () => this.#nachVorn(f));
    f.on('hide', () => this.#nachVorn(f));
    f.once('ready-to-show', () => this.#nachVorn(f));
    void f.loadURL(this.#adresse(art)).catch(() => {});
    return f;
  }

  #nachVorn(f: BrowserWindow): void {
    if (f.isDestroyed()) return;
    if (f.isMinimized()) f.restore();
    if (!f.isVisible()) f.showInactive();
    f.moveTop();
  }

  #wacheStellen(): void {
    const an = this.#fenster.size > 0;
    if (an === (this.#wache !== undefined)) return;
    if (an) {
      this.#wache = setInterval(() => {
        for (const { fenster } of this.#fenster.values()) this.#nachVorn(fenster);
      }, WACHE);
      // Sonst schaltet der PC den Bildschirm nach einer Weile ohne Maus ab, mitten in der Sendung.
      this.#wachhalten = powerSaveBlocker.start('prevent-display-sleep');
      globalShortcut.register(NOTAUS, () => {
        this.#wuensche = [];
        this.#gleicheAb();
        this.#geaendert();
      });
    } else {
      clearInterval(this.#wache);
      this.#wache = undefined;
      if (this.#wachhalten !== undefined) powerSaveBlocker.stop(this.#wachhalten);
      globalShortcut.unregister(NOTAUS);
    }
  }
}
