import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { netzwerkAdressen } from '../../src/kern/server.ts';
import { WURZEL } from '../kern/hilfen.ts';

export interface Server {
  url: string;
  port: number;
  prozess: ChildProcess;
  stoppen: () => Promise<void>;
}

/** Startet den gebauten Server (dist/server.cjs) als eigenen Prozess, so wie ihn auch das Programm benutzt. */
export function starteServer(produktionen: string, weitere: string[] = [], umgebung: Record<string, string> = {}): Promise<Server> {
  const prozess = spawn(process.execPath, [path.join(WURZEL, 'dist', 'server.cjs'), '--produktionen', produktionen, '--port', '0', '--host', '127.0.0.1', '--beispiel-produktion', ...weitere], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...umgebung },
  });
  return new Promise((ok, fehler) => {
    let ausgabe = '';
    const zeit = setTimeout(() => fehler(new Error(`Server startet nicht:\n${ausgabe}`)), 15000);
    prozess.stderr!.on('data', (d) => (ausgabe += String(d)));
    prozess.stdout!.on('data', (d) => {
      ausgabe += String(d);
      const m = /BEREIT (\d+)/.exec(ausgabe);
      if (!m) return;
      clearTimeout(zeit);
      const port = Number(m[1]);
      ok({
        url: `http://127.0.0.1:${port}`,
        port,
        prozess,
        stoppen: () =>
          new Promise<void>((fertig) => {
            if (prozess.exitCode !== null) return fertig();
            prozess.once('exit', () => fertig());
            prozess.kill();
          }),
      });
    });
    prozess.once('exit', (code) => fehler(new Error(`Server beendet mit ${code}:\n${ausgabe}`)));
  });
}

/**
 * Browser ohne Internet: Namensauflösung für alles außer diesem PC abgeschaltet,
 * und jede Anfrage nach außen wird abgefangen und notiert.
 */
export async function offlineBrowser(weitere: string[] = []): Promise<{ browser: Browser; kontext: (viewport?: { width: number; height: number }) => Promise<BrowserContext>; nachAussen: string[] }> {
  // Auch die eigene Netzwerkadresse zählt als dieser PC. Darüber spielen Tests ein anderes Gerät nach.
  const eigene = ['localhost', '127.0.0.1', ...netzwerkAdressen().map((a) => a.ip)];
  const browser = await chromium.launch({
    args: [`--host-resolver-rules=MAP * ~NOTFOUND , ${eigene.map((h) => `EXCLUDE ${h}`).join(' , ')}`, '--no-proxy-server', ...weitere],
    // Ist in der Umgebung ein Proxy eingetragen, gingen WebSockets an die eigene Netzwerkadresse sonst trotzdem dorthin.
    env: { ...process.env, no_proxy: eigene.join(), NO_PROXY: eigene.join() } as Record<string, string>,
  });
  const nachAussen: string[] = [];
  const kontext = async (viewport = { width: 1920, height: 1080 }) => {
    const k = await browser.newContext({ viewport, deviceScaleFactor: 1 });
    await k.route('**/*', (route) => {
      const u = new URL(route.request().url());
      if (u.protocol === 'data:' || u.protocol === 'blob:' || eigene.includes(u.hostname)) return route.continue();
      nachAussen.push(u.href);
      return route.abort('internetdisconnected');
    });
    return k;
  };
  return { browser, kontext, nachAussen };
}

export async function befehl(server: Server, pfad: string, koerper: unknown = {}, methode = 'POST'): Promise<unknown> {
  const res = await fetch(server.url + pfad, { method: methode, body: JSON.stringify(koerper), headers: { 'Content-Type': 'application/json' } });
  const daten = await res.json();
  if (!res.ok) throw new Error(`${pfad}: ${JSON.stringify(daten)}`);
  return daten;
}

/** Farbe und Deckkraft [Rot, Grün, Blau, Alpha] einzelner Bildpunkte der Seite, mit durchsichtigem Hintergrund aufgenommen. */
export async function farben(seite: Page, punkte: [number, number][]): Promise<number[][]> {
  const png = await seite.screenshot({ omitBackground: true });
  const leer = await seite.context().newPage();
  try {
    return await leer.evaluate(
      async ({ daten, punkte }) => {
        const bild = new Image();
        bild.src = `data:image/png;base64,${daten}`;
        await bild.decode();
        const c = document.createElement('canvas');
        c.width = bild.width;
        c.height = bild.height;
        const g = c.getContext('2d')!;
        g.drawImage(bild, 0, 0);
        return punkte.map(([x, y]) => [...g.getImageData(x, y, 1, 1).data]);
      },
      { daten: png.toString('base64'), punkte },
    );
  } finally {
    await leer.close();
  }
}

/** Nur die Deckkraft (0–255). */
export const deckkraft = async (seite: Page, punkte: [number, number][]) => (await farben(seite, punkte)).map((f) => f[3]!);

export const warte = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/** Wartet, bis eine Bedingung erfüllt ist, höchstens `max` Millisekunden. */
export async function bis<T>(fn: () => Promise<T> | T, max = 5000): Promise<NonNullable<T>> {
  const start = Date.now();
  let letzter: unknown;
  while (Date.now() - start < max) {
    try {
      const r = await fn();
      if (r) return r as NonNullable<T>;
    } catch (e) {
      letzter = e;
    }
    await warte(50);
  }
  throw new Error(`Bedingung nicht erfüllt nach ${max} ms${letzter ? `: ${String(letzter)}` : ''}`);
}
