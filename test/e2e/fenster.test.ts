// Die Ausgabe in den Fenstern des Programms: Farbfläche, Maske und gleicher Start von Bild und Maske.
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { Browser, BrowserContext, Page } from 'playwright';
import { tempOrdner } from '../kern/hilfen.ts';
import { befehl, bis, farben, offlineBrowser, starteServer, warte, type Server } from './hilfen.ts';

let server: Server;
let browser: Browser;
let k: BrowserContext;
let t: Awaited<ReturnType<typeof tempOrdner>>;
const BAUCHBINDE: [number, number] = [300, 885];
const LEER: [number, number] = [1500, 300];
const seiten: Record<string, Page> = {};

before(async () => {
  t = await tempOrdner();
  server = await starteServer(path.join(t.pfad, 'Produktionen'));
  const b = await offlineBrowser();
  browser = b.browser;
  k = await b.kontext();
  for (const art of ['schwarz', 'gruen', 'blau', 'maske', 'durchsichtig']) {
    seiten[art] = await k.newPage();
    // Merkt sich, wann die Vorlage eingeblendet wurde.
    await seiten[art]!.addInitScript(() => {
      if (!location.pathname.includes('/vorlagen/')) return;
      addEventListener('DOMContentLoaded', () => {
        const w = window as unknown as { play: () => void; gestartet?: number };
        const play = w.play;
        w.play = () => ((w.gestartet = Date.now()), play());
      });
    });
    await seiten[art]!.goto(`${server.url}/ausgabe?fenster=${art}`);
  }
});
after(async () => {
  await browser?.close();
  await server?.stoppen();
  await t?.weg();
});

const vorlage = (s: Page) => s.frames().find((f) => f.url().includes('/vorlagen/bauchbinde/'));

test('ohne Grafik zeigt jedes Fenster nur seinen Hintergrund', async () => {
  for (const [art, soll] of Object.entries({ schwarz: [0, 0, 0, 255], gruen: [0, 255, 0, 255], blau: [0, 0, 255, 255], maske: [0, 0, 0, 255], durchsichtig: [0, 0, 0, 0] })) {
    assert.deepEqual(await farben(seiten[art]!, [LEER, [0, 0], [1919, 1079]]), [soll, soll, soll], art);
    if (art !== 'durchsichtig') assert.equal(await seiten[art]!.evaluate(() => getComputedStyle(document.body).cursor), 'none');
  }
});

test('Bild und Maske blenden gleichzeitig ein und passen zusammen', async () => {
  // Bremst nur die Maske: Sie lädt die Vorlage später, das Bild muss auf sie warten.
  await seiten.maske!.route('**/vorlagen/bauchbinde/index.html*', async (r) => (await warte(300), r.continue()));
  await befehl(server, '/api/sendung/zeigen', { vorlage: 'bauchbinde', daten: { name: 'Dr. Anna Beispiel', funktion: 'Kardiologie' } });
  const start = (s: Page) => bis(() => vorlage(s)?.evaluate(() => (window as unknown as { gestartet?: number }).gestartet));
  const [bild, maske] = await Promise.all([start(seiten.schwarz!), start(seiten.maske!)]);
  assert.ok(Math.abs(bild - maske) <= 30, `gleicher Start, Abstand ${bild - maske} ms`);

  await warte(1500);
  const punkte: [number, number][] = [BAUCHBINDE, LEER];
  const klar = await farben(seiten.durchsichtig!, punkte);
  const weiss = await farben(seiten.maske!, punkte);
  const schwarz = await farben(seiten.schwarz!, punkte);
  punkte.forEach((_, i) => {
    const a = klar[i]![3]!;
    assert.ok(Math.abs(weiss[i]![0]! - a) <= 1, `Maske ${weiss[i]} entspricht der Deckkraft ${a}`);
    assert.ok(weiss[i]![0] === weiss[i]![1] && weiss[i]![1] === weiss[i]![2], 'nur Grautöne');
    for (const c of [0, 1, 2]) assert.ok(Math.abs(schwarz[i]![c]! - (klar[i]![c]! * a) / 255) <= 2, 'Bild auf Schwarz');
  });
  assert.ok(klar[0]![3]! > 200);
  assert.equal(klar[1]![3], 0);
  assert.deepEqual((await farben(seiten.gruen!, [LEER]))[0], [0, 255, 0, 255]);
});

test('ein hängendes Fenster hält die anderen nicht auf', async () => {
  await befehl(server, '/api/sendung/aus');
  await bis(() => !vorlage(seiten.schwarz!));
  await seiten.maske!.unroute('**/vorlagen/bauchbinde/index.html*');
  await seiten.maske!.route('**/vorlagen/bauchbinde/index.html*', () => {});
  await befehl(server, '/api/sendung/zeigen', { vorlage: 'bauchbinde', daten: { name: 'Weiter' } });
  await bis(() => vorlage(seiten.schwarz!)?.evaluate(() => document.getElementById('binde')!.classList.contains('an')), 3000);
});
