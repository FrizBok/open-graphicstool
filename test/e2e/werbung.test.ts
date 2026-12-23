// Ende-zu-Ende: Pausenbild mit Werbung. Videos und Bilder laufen nacheinander, auf allen Ausgaben gleich, mit Ton.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { Browser, BrowserContext, Page } from 'playwright';
import type { ZustandNachricht } from '../../src/kern/typen.ts';
import { tempOrdner, WURZEL } from '../kern/hilfen.ts';
import { befehl, bis, offlineBrowser, starteServer, type Server } from './hilfen.ts';

let server: Server;
let browser: Browser;
let kontext: (v?: { width: number; height: number }) => Promise<BrowserContext>;
let nachAussen: string[];
let t: Awaited<ReturnType<typeof tempOrdner>>;
let ui: Page;
const fehler: string[] = [];
/** Für Bilder zum Ansehen: BILDER=/pfad, andere Dateien mit WERBUNG=/a.webm,/b.webm,/c.png */
const bild = async (name: string, seite = ui) => void (process.env.BILDER && (await seite.screenshot({ path: path.join(process.env.BILDER, `${name}.png`) })));
const eigene = process.env.WERBUNG?.split(',');
const punkt = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const stand = async () => (await (await fetch(server.url + '/api/zustand')).json()) as ZustandNachricht;
const spot = async () => (await stand()).ebenen[0]?.spot ?? null;
const liste = async () => (await stand()).produktion!.listen.find((l) => l.id === 'werbung');

/** Was in dieser Ausgabe gerade zu sehen und zu hören ist. */
async function laeuft(seite: Page) {
  const f = seite.frames().find((x) => x.url().includes('/vorlagen/werbepause/'));
  return f?.evaluate(() => {
    const p = [...document.querySelectorAll<HTMLElement>('.platz.da')].sort((a, b) => Number(b.style.zIndex) - Number(a.style.zIndex))[0];
    const v = p?.querySelector('video');
    return p && v ? { art: p.classList.contains('video') ? 'video' : 'bild', datei: decodeURIComponent((p.classList.contains('video') ? v.src : p.querySelector('img')!.src).split('/').at(-1)!), stelle: v.currentTime, wann: Date.now(), spielt: !v.paused, stumm: v.muted, laut: v.volume } : null;
  });
}

before(async () => {
  t = await tempOrdner();
  server = await starteServer(path.join(t.pfad, 'Produktionen'));
  ({ browser, kontext, nachAussen } = await offlineBrowser(['--autoplay-policy=no-user-gesture-required']));
  await befehl(server, '/api/produktionen', { name: 'Heimspiel', aufloesung: { breite: 1920, hoehe: 1080 }, art: 'fussball' });
  ui = await (await kontext({ width: 1440, height: 900 })).newPage();
  ui.setDefaultTimeout(15000);
  ui.on('pageerror', (e) => fehler.push(e.message));
});
after(async () => {
  await browser?.close();
  await server?.stoppen();
  await t?.weg();
});

test('Videos und Bilder direkt in der Grafik hochladen und in der Liste sortieren', async () => {
  await ui.goto(server.url);
  await ui.locator('.zeile', { hasText: 'Pause mit Werbung' }).click();
  await ui.getByText('Lade Videos oder Bilder hoch').waitFor();
  const film = await fs.readFile(path.join(WURZEL, 'test', 'daten', 'maz.webm'));
  await ui.locator('.innen input[type=file][multiple]').setInputFiles(
    eigene ?? [
      { name: 'autohaus.webm', mimeType: 'video/webm', buffer: film },
      { name: 'baeckerei.png', mimeType: 'image/png', buffer: punkt },
      { name: 'getraenke.webm', mimeType: 'video/webm', buffer: film },
    ],
  );
  await ui.getByText('3 laufen nacheinander').waitFor();
  assert.equal((await liste())!.name, 'Werbung');
  await ui.waitForTimeout(600);
  await bild('vorbereiten');
  await ui.getByRole('button', { name: 'Ansehen und sortieren' }).click();
  await ui.locator('.lkarte canvas').nth(1).waitFor();
  // Das Standbild ist gezeichnet, sobald die Fläche die Maße des Videos hat statt der üblichen 300 × 150.
  await bis(() => ui.locator('.lkarte canvas').evaluateAll((alle) => (alle as HTMLCanvasElement[]).every((c) => c.width !== 300)));
  await bild('liste');
  await ui.getByRole('group', { name: /, Platz 2/ }).focus();
  await ui.keyboard.press('Alt+ArrowRight');
  await bis(async () => (await liste())!.eintraege[2]!.name === (eigene ? path.parse(eigene[1]!).name : 'baeckerei'));
  await ui.getByRole('group', { name: /, Platz 3/ }).focus();
  await ui.keyboard.press('Alt+ArrowLeft');
  await bis(async () => (await liste())!.eintraege[1]!.bild !== '');
});

test('Auf Sendung: alles läuft der Reihe nach, zwei Ausgaben gleichauf, nur OBS mit Ton', async () => {
  const [obs, schirm] = await Promise.all(['/ausgabe', '/ausgabe?bildschirm=1'].map(async (pfad) => {
    const s = await (await kontext()).newPage();
    s.on('pageerror', (e) => fehler.push(e.message));
    await s.goto(server.url + pfad);
    return s;
  })) as [Page, Page];
  const eintrag = (await stand()).produktion!.eintraege.find((e) => e.vorlage === 'werbepause')!;
  await befehl(server, `/api/eintraege/${eintrag.id}/zeigen`);
  await bis(async () => !!(await laeuft(obs))?.spielt && !!(await laeuft(schirm))?.spielt);
  await obs.waitForTimeout(700);
  await bild('sendung-video', obs);
  const oben = await obs.frames().at(-1)!.evaluate(() => {
    const r = document.getElementById('kennzeichnung')!.getBoundingClientRect();
    return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.id;
  });
  assert.equal(oben, 'kennzeichnung', '„Anzeige“ liegt über dem Video');
  const [a, b] = await Promise.all([laeuft(obs), laeuft(schirm)]);
  assert.ok(Math.abs(a!.stelle - b!.stelle - (a!.wann - b!.wann) / 1000) < 0.3, `gleichauf: ${JSON.stringify([a, b])}`);
  assert.equal(a!.stumm, false);

  // Neu geladen geht es an derselben Stelle weiter.
  await obs.reload();
  await bis(async () => !!(await laeuft(obs))?.spielt);
  await obs.waitForTimeout(500);
  const c = (await laeuft(obs))!;
  const s = (await spot())!;
  if (s.id === (await liste())!.eintraege[0]!.id) assert.ok(Math.abs(c.stelle - (c.wann - s.start) / 1000) < 0.4, `Stelle ${c.stelle}`);

  // Bis zum Bild an zweiter Stelle weiterschalten, egal was inzwischen von selbst weitergelaufen ist.
  while ((await spot())!.nr !== 1) await befehl(server, '/api/sendung/weiter', { ebene: 3 });
  await bis(async () => (await laeuft(obs))?.art === 'bild');
  await obs.waitForTimeout(600);
  await bild('sendung-bild', obs);
  await bis(async () => (await spot())!.nr === 2, 12000);
  await bis(async () => (await laeuft(obs))?.art === 'video' && !!(await laeuft(obs))?.spielt);

  // Bedienen in „Live“
  await ui.goto(server.url + '/#live');
  const kasten = ui.getByRole('group', { name: 'Werbung' });
  await kasten.getByLabel('Restzeit').waitFor();
  await ui.waitForTimeout(500);
  await bild('live');
  await kasten.getByLabel('Lautstärke').fill('30');
  await bis(async () => ((await laeuft(obs))?.laut ?? 1) < 0.31);
  const vorher = (await spot())!;
  await kasten.getByRole('button', { name: 'Nächste Werbung' }).click();
  await bis(async () => (await spot())!.start !== vorher.start);

  // Ohne Werbung bleibt ein normales Pausenbild.
  await fetch(`${server.url}/api/listen/werbung`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Werbung', eintraege: [] }) });
  await bis(async () => (await spot()) === null);
  const f = obs.frames().find((x) => x.url().includes('/vorlagen/werbepause/'))!;
  await bis(() => f.evaluate(() => getComputedStyle(document.querySelector('.film')!).display === 'none' && [...document.querySelectorAll('video')].every((v) => v.paused)));
  await obs.waitForTimeout(500);
  await bild('sendung-ohne', obs);
  await ui.getByText('In dieser Grafik läuft noch keine Werbung.').waitFor();
  assert.deepEqual(fehler, []);
  assert.deepEqual(nachAussen, []);
});
