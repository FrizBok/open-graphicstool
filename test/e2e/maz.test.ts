// MAZen in der Ausgabe: Bild und Ton, Gleichlauf, Pause, Übergang zwischen zwei Videos, Ton nur auf dem gewählten Weg.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import type { Browser, BrowserContext, Frame, Page } from 'playwright';
import WebSocket from 'ws';
import { MAZ_ID, mazPosition } from '../../src/kern/maz.ts';
import type { MazStand, ServerNachricht, ZustandNachricht } from '../../src/kern/typen.ts';
import { tempOrdner, WURZEL } from '../kern/hilfen.ts';
import { befehl, bis, farben, offlineBrowser, starteServer, warte, type Server } from './hilfen.ts';

let server: Server;
let browser: Browser;
let kontext: (v?: { width: number; height: number }) => Promise<BrowserContext>;
let nachAussen: string[];
let t: Awaited<ReturnType<typeof tempOrdner>>;
let obs: Page;
let video = '';
const fehler: string[] = [];

before(async () => {
  t = await tempOrdner();
  server = await starteServer(path.join(t.pfad, 'Produktionen'));
  // OBS, vMix und das Programm erlauben Ton ohne Klick.
  ({ browser, kontext, nachAussen } = await offlineBrowser(['--autoplay-policy=no-user-gesture-required']));
  const daten = await fs.readFile(path.join(WURZEL, 'test', 'daten', 'maz.webm'));
  const r = await fetch(`${server.url}/api/produktionen/Beispiel-Produktion/videos?name=film.webm`, { method: 'POST', body: daten });
  video = ((await r.json()) as { pfad: string }).pfad;
  obs = await oeffne('');
});
beforeEach(() => aus()); // auch wenn der Test davor mittendrin gescheitert ist
after(async () => {
  await browser?.close();
  await server?.stoppen();
  await t?.weg();
});

/** Neue Seite, die mitschreibt, wann der Testrechner selbst nicht nachkam: `takt` für die Seite, `film` für das Video. */
async function neueSeite(): Promise<Page> {
  const seite = await (await kontext()).newPage();
  await seite.addInitScript(() => {
    type Hinweis = { wann: number; dauer: number };
    const takt: Hinweis[] = [];
    const film: Hinweis[] = [];
    Object.assign(window, { hinterher: { takt, film } });
    let zuletzt = Date.now();
    let vorher: { jetzt: number; stelle: number; tempo: number; laeuft: boolean } | null = null;
    setInterval(() => {
      const wann = Date.now();
      if (wann - zuletzt > 100) takt.push({ wann, dauer: wann - zuletzt - 20 });
      zuletzt = wann;

      // Das Video läuft im verlangten Tempo weiter, außer die Tonausgabe oder der Decoder des Rechners kommt nicht nach.
      const v = document.querySelector<HTMLMediaElement>('video, audio');
      if (!v || v.paused || v.seeking) return void (vorher = null);
      const jetzt = performance.now();
      const stelle = v.currentTime * 1000;
      const weiter = vorher ? stelle - vorher.stelle : 0;
      // Nach dem Start und nach jedem Sprung zählt es erst, wenn das Video wieder läuft. Springt es, beginnt das von vorn.
      const sprung = weiter < 0 || weiter > 200 + 2 * (jetzt - (vorher?.jetzt ?? jetzt));
      if (vorher?.laeuft && !sprung) film.push({ wann, dauer: (jetzt - vorher.jetzt) * vorher.tempo - weiter });
      vorher = { jetzt, stelle, tempo: v.playbackRate, laeuft: !sprung && (vorher?.laeuft || weiter > 0) };
    }, 20);
  });
  return seite;
}
/**
 * So weit blieb der Testrechner seit `seit` selbst zurück, in Millisekunden. Um diese Zeit darf das Video zusätzlich abweichen, denn mit
 * Ton holt es absichtlich langsam auf. Ein falsches Tempo oder ein falscher Sprung zählt nicht dazu. Bis 100 ms sind Messunschärfe und zählen nicht,
 * auf einem ruhigen Rechner gelten also die Grenzen im Test selbst.
 */
async function hinterher(seite: Page, seit: number): Promise<number> {
  const summe = (f: Frame | undefined, art: 'takt' | 'film') =>
    f?.evaluate(([s, a]) => (window as unknown as { hinterher: Record<string, { wann: number; dauer: number }[]> }).hinterher[a]!.reduce((n, h) => n + (h.wann >= s ? h.dauer : 0), 0), [seit, art] as const) ?? 0;
  const groesste = Math.round(Math.max(await summe(seite.mainFrame(), 'takt'), await summe(mazRahmen(seite), 'film')));
  return groesste > 100 ? groesste : 0;
}

async function oeffne(frage: string): Promise<Page> {
  const seite = await neueSeite();
  seite.on('pageerror', (e) => fehler.push(e.message));
  await seite.goto(`${server.url}/ausgabe${frage}`);
  return seite;
}
const mazRahmen = (seite: Page) => seite.frames().filter((f) => f.url().includes('%40maz')).at(-1);
const zustand = async () => (await (await fetch(`${server.url}/api/zustand`)).json()) as ZustandNachricht;
const maz = async () => (await zustand()).ebenen.find((e) => e.ebene === 3)?.maz ?? null;
const zeige = (daten: object = {}) => befehl(server, '/api/sendung/zeigen', { vorlage: MAZ_ID, daten: { video, ...daten } });
const bediene = (aktion: string, mehr: object = {}) => befehl(server, '/api/maz', { ebene: 3, aktion, ...mehr });
const aus = async () => {
  await befehl(server, '/api/sendung/aus');
  await bis(() => obs.frames().length === 1);
};
/** Was das Video in dieser Ausgabe gerade macht. */
const film = async (seite: Page) => {
  await bis(() => mazRahmen(seite)?.evaluate(() => !!document.querySelector('video, audio')));
  return mazRahmen(seite)!.evaluate(() => {
    const f = document.querySelector<HTMLMediaElement>('video, audio')!;
    return { stelle: f.currentTime * 1000, jetzt: Date.now(), stumm: f.muted, steht: f.paused, art: f.tagName, laut: f.volume };
  });
};
/** Abweichung vom Kern in Millisekunden. */
async function abweichung(seite: Page, m: MazStand, schleife = false) {
  const f = await film(seite);
  const ab = f.stelle - mazPosition(m, schleife, f.jetzt);
  return schleife ? ab - Math.round(ab / m.dauer) * m.dauer : ab;
}

test('MAZ läuft in allen Ausgaben an derselben Stelle, hörbar nur in OBS', async () => {
  const hdmi = await oeffne('?fenster=schwarz');
  const maske = await oeffne('?fenster=maske');
  await zeige({ ende: 'schleife' });
  await warte(1800);
  const m = (await maz())!;
  for (const [name, seite] of Object.entries({ obs, hdmi, maske })) {
    const ab = await abweichung(seite, m, true);
    const stand = await hinterher(seite, m.start!);
    assert.ok(Math.abs(ab) < 120 + stand, `${name} weicht ${Math.round(ab)} ms ab, der Rechner blieb ${stand} ms zurück`);
  }
  assert.deepEqual([(await film(obs)).stumm, (await film(hdmi)).stumm, (await film(maske)).stumm], [false, true, true]);

  // Wer später dazukommt, zum Beispiel nach einem Neuladen in OBS, steigt an der richtigen Stelle ein.
  // Von vorn, damit das kurze Video beim Messen nicht gerade umspringt.
  await bediene('von-vorn');
  const neu = (await maz())!;
  await warte(900);
  const spaet = await oeffne('');
  await bis(async () => !(await film(spaet)).steht);
  const eingestiegen = Date.now();
  await warte(500);
  const proben: number[] = [];
  for (let i = 0; i < 9; i++) {
    proben.push(Math.round(await abweichung(spaet, neu, true)));
    await warte(60);
  }
  const mitte = [...proben].sort((a, b) => a - b)[4]!;
  const stand = await hinterher(spaet, eingestiegen);
  assert.ok(Math.abs(mitte) < 70 + stand, `später geöffnet, weicht ab: ${proben.join(', ')} ms, der Rechner blieb ${stand} ms zurück`);

  await bediene('pause');
  await bediene('springen', { sekunden: 1.5 });
  await bis(async () => (await film(obs)).steht && Math.abs((await film(obs)).stelle - 1500) < 60);
  await bis(async () => (await farben(obs, [[960, 540]]))[0]![1]! > 200 || null);
  await bediene('start');
  await warte(700);
  const weiter = (await maz())!;
  assert.ok(Math.abs(await abweichung(obs, weiter, true)) < 120 + (await hinterher(obs, weiter.start!)));
  for (const s of [hdmi, maske, spaet]) await s.context().close();
  await aus();
  assert.deepEqual(fehler, []);
  assert.deepEqual(nachAussen, []);
});

test('Hängt ein Video beim Start, ist es eine Sekunde später wieder an der richtigen Stelle, mit und ohne Ton', async () => {
  type Probe = { nach: number; jetzt: number; stelle: number };
  const seiten = await Promise.all(
    ['?fenster=schwarz', ''].map(async (frage) => {
      const seite = await neueSeite();
      // 300 ms nach dem Start zurück auf Anfang, danach mitschreiben, wo das Video steht.
      await seite.addInitScript(() => {
        const haenge = (e: Event) => {
          const v = e.target as HTMLVideoElement;
          const proben: Probe[] = [];
          (window as unknown as { proben: Probe[] }).proben = proben;
          setTimeout(() => {
            v.currentTime = 0;
            const beginn = performance.now();
            setInterval(() => proben.push({ nach: performance.now() - beginn, jetzt: Date.now(), stelle: v.currentTime * 1000 }), 50);
          }, 300);
        };
        document.addEventListener('playing', haenge, { capture: true, once: true });
      });
      await seite.goto(`${server.url}/ausgabe${frage}`);
      return seite;
    }),
  );
  await zeige({ ende: 'stehen' });
  const m = (await maz())!;
  for (const [i, name] of ['stumm', 'laut'].entries()) {
    const proben = await bis(async () => {
      const p = await mazRahmen(seiten[i]!)!.evaluate(() => (window as unknown as { proben?: Probe[] }).proben);
      return p?.length && p.at(-1)!.nach > 1400 ? p : null;
    });
    const verlauf = proben.map((p) => [Math.round(p.nach), Math.round(p.stelle - mazPosition(m, false, p.jetzt))] as const);
    const danach = verlauf.filter(([nach]) => nach >= 1000 && nach <= 1400).map(([, ab]) => Math.abs(ab)).sort((a, b) => a - b);
    const stand = await hinterher(seiten[i]!, m.start!);
    assert.ok(danach[danach.length >> 1]! < 70 + stand, `${name}, der Rechner blieb ${stand} ms zurück: ${verlauf.map((v) => v.join(':')).join(' ')}`);
  }
  for (const s of seiten) await s.context().close();
});

test('Braucht der Browser lange für einen Sprung, springt das Video einmal und nicht immer wieder', async () => {
  const seite = await neueSeite();
  // Ein 4K-Video braucht in OBS für jeden Sprung mehrere Sekunden, hier sind es 700 ms.
  await seite.addInitScript(() => {
    const { prototype } = HTMLMediaElement;
    const stelle = Object.getOwnPropertyDescriptor(prototype, 'currentTime')!;
    const springt = Object.getOwnPropertyDescriptor(prototype, 'seeking')!;
    const wartend = new WeakSet<HTMLMediaElement>();
    Object.assign(window, { spruenge: 0 });
    Object.defineProperty(prototype, 'seeking', { get(this: HTMLMediaElement) { return wartend.has(this) || springt.get!.call(this); } });
    Object.defineProperty(prototype, 'currentTime', {
      get(this: HTMLMediaElement) { return stelle.get!.call(this) as number; },
      set(this: HTMLMediaElement, ziel: number) {
        (window as unknown as { spruenge: number }).spruenge++;
        wartend.add(this);
        setTimeout(() => (wartend.delete(this), stelle.set!.call(this, ziel)), 700);
      },
    });
  });
  await seite.goto(`${server.url}/ausgabe`);
  await zeige({ ende: 'schleife' });
  await bis(async () => !(await film(seite)).steht);
  await warte(1000);
  const spruenge = () => mazRahmen(seite)!.evaluate(() => (window as unknown as { spruenge: number }).spruenge);
  const vorher = await spruenge();
  await bediene('springen', { plus: 1.2 });
  await warte(3500);
  assert.equal((await spruenge()) - vorher, 1);
  // Wer noch einmal springt, bekommt den Sprung sofort, auch wenn der vorige noch läuft.
  await bediene('springen', { plus: 1.2 });
  await warte(200);
  await bediene('springen', { plus: 1.2 });
  await warte(200);
  assert.equal((await spruenge()) - vorher, 3);
  await seite.context().close();
});

test('Ton: Schalter für OBS und vMix, Lautstärke, Vorschau immer stumm', async () => {
  const pegel: number[] = [];
  const ws = new WebSocket(`${server.url.replace('http', 'ws')}/ws?bedienung`);
  ws.on('message', (d) => {
    const n = JSON.parse(String(d)) as ServerNachricht;
    if (n.art === 'pegel') pegel.push(Math.max(...n.werte));
  });
  const vorschau = await oeffne('?vorschau');
  await zeige({ ende: 'schleife', lautstaerke: 100 });
  await bis(() => pegel.filter((p) => p > 0.05).length > 5 || null);
  const laut = Math.max(...pegel);
  assert.equal((await film(vorschau)).stumm, true);

  await befehl(server, '/api/sendung/aktualisieren', { ebene: 3, daten: { video, ende: 'schleife', lautstaerke: 25 } });
  await warte(400);
  pegel.length = 0;
  await bis(() => pegel.length > 5);
  assert.ok(Math.abs(Math.max(...pegel) / laut - 0.25) < 0.08, `leiser: ${Math.max(...pegel)} statt ${laut}`);

  await befehl(server, '/api/ton', { obs: false }, 'PUT');
  await bis(async () => (await film(obs)).stumm);
  await befehl(server, '/api/ton', { obs: true }, 'PUT');
  await bis(async () => !(await film(obs)).stumm);
  ws.close();
  await vorschau.context().close();
  await aus();
});

test('Zwei MAZen hintereinander: dazwischen wird das Bild nie leer', async () => {
  // Jedes gezeichnete Bild prüfen: Ist irgendein Rahmen zu sehen, der ein Bild hat?
  await zeige({ ende: 'aus' });
  await bis(() => mazRahmen(obs)?.evaluate(() => document.getElementById('wurzel')!.classList.contains('an')));
  await obs.evaluate(() => {
    const w = window as unknown as { luecken: number; bilder: number };
    w.luecken = w.bilder = 0;
    const pruefe = () => {
      w.bilder++;
      const da = [...document.querySelectorAll('iframe')].some((r) => {
        const d = r.contentDocument;
        const f = d?.querySelector('video');
        return r.style.visibility !== 'hidden' && d?.getElementById('wurzel')?.classList.contains('an') && f && f.readyState >= 2;
      });
      if (!da) w.luecken++;
      requestAnimationFrame(pruefe);
    };
    pruefe();
  });
  await zeige({ ende: 'stehen' });
  await warte(1500);
  const r = await obs.evaluate(() => ({ ...(window as unknown as { luecken: number; bilder: number }) }) as { luecken: number; bilder: number });
  assert.ok(r.bilder > 20);
  assert.equal(r.luecken, 0);
  await bis(async () => (await maz())?.start === null, 5000);
  await warte(300);
  const [rot, , blau, deckt] = (await farben(obs, [[960, 540]]))[0]!;
  assert.ok(blau! > 200 && rot! < 60 && deckt === 255, 'das letzte Bild bleibt stehen');
  await befehl(server, '/api/sendung/ausblenden', { ebene: 3 });
  await bis(async () => (await farben(obs, [[960, 540]]))[0]![3] === 0);
});

test('Transparentes Video lässt das Bild darunter durch, am Ende geht die MAZ von selbst aus', async () => {
  const daten = await fs.readFile(path.join(WURZEL, 'test', 'daten', 'video.webm'));
  const r = await fetch(`${server.url}/api/produktionen/Beispiel-Produktion/videos?name=logo.webm`, { method: 'POST', body: daten });
  await zeige({ video: ((await r.json()) as { pfad: string }).pfad, uebergang: 'weich' });
  const f = await bis(() => mazRahmen(obs));
  await bis(() => f.evaluate(() => document.getElementById('wurzel')!.classList.contains('an')));
  assert.equal(await f.evaluate(() => document.getElementById('wurzel')!.classList.contains('deckend')), false);
  await bis(async () => (await zustand()).ebenen.length === 0);
  await bis(() => obs.frames().length === 1);
  assert.deepEqual(fehler, []);
});

test('Bedienung: MAZ importieren, vorbereiten und in Live bedienen', async () => {
  const ui = await (await kontext({ width: 1440, height: 900 })).newPage();
  ui.setDefaultTimeout(8000);
  ui.on('pageerror', (e) => fehler.push(e.message));
  await ui.goto(`${server.url}/#vorbereiten`);
  await ui.getByRole('button', { name: 'Importieren' }).first().click();
  const daten = (d: string) => path.join(WURZEL, 'test', 'daten', d);
  await ui.locator('dialog input[type=file]').setInputFiles([daten('maz.webm'), daten('prores.mov')]);
  await ui.getByText('„prores.mov“: Das Bildformat ProRes').waitFor();
  await ui.getByRole('button', { name: /^MAZ Läuft/ }).click();
  await ui.getByText('„maz.webm“ ist als MAZ im Ablauf.').waitFor();
  await ui.getByRole('button', { name: 'Ansehen' }).click();
  await ui.getByRole('heading', { name: 'maz', exact: true }).waitFor();
  await ui.getByText('0:03, 320 × 180, mit Ton').waitFor();
  await ui.getByLabel('Wenn das Video zu Ende ist').selectOption('schleife');
  // Das Vorschaubild in der Liste ist ein Standbild und hält das Video nicht offen.
  const klein = await bis(() => ui.frames().find((f) => f.url().includes('%40maz')));
  await bis(() => klein.evaluate(() => !!document.querySelector('canvas') && !document.querySelector('video')!.src));

  await ui.getByRole('tab', { name: 'Live' }).click();
  await ui.locator('.kachel', { hasText: 'maz' }).click();
  await ui.getByText(/^Auf Sendung, 0:0/).waitFor();
  await bis(async () => (await maz())?.start != null);
  await ui.getByRole('button', { name: 'Pause' }).click();
  await ui.getByText('Angehalten').waitFor();
  assert.equal((await maz())!.start, null);

  const klicke = async (regler: string, anteil: number) => {
    const k = (await ui.getByLabel(regler).boundingBox())!;
    await ui.mouse.click(k.x + k.width * anteil, k.y + k.height / 2);
  };
  await klicke('Stelle im Video', 0.5);
  await bis(async () => Math.abs((await maz())!.position - 1504) < 60);
  await klicke('Lautstärke', 0.5);
  const laut = await bis(async () => {
    const w = Number((await zustand()).ebenen.find((e) => e.ebene === 3)!.daten.lautstaerke);
    return w < 60 ? w : 0;
  });
  assert.ok(laut > 40);
  assert.equal((await zustand()).produktion!.eintraege.at(-1)!.daten.lautstaerke, laut, 'die Lautstärke bleibt für das nächste Mal');
  await ui.getByRole('button', { name: 'Weiterspielen' }).click();
  await bis(async () => (await maz())!.start !== null);

  await ui.locator('.maz').getByRole('button', { name: 'Ändern' }).click();
  await ui.getByLabel(/^OBS und vMix/).uncheck();
  await bis(async () => !(await zustand()).ton.obs);
  await ui.getByRole('button', { name: 'Schließen' }).click();
  await ui.getByText('Der Ton ist überall aus.').waitFor();
  await befehl(server, '/api/ton', { obs: true }, 'PUT');
  await aus();
  await ui.context().close();
  assert.deepEqual(fehler, []);
  assert.deepEqual(nachAussen, []);
});

test('Live warnt, wenn der Ton einer MAZ nirgends ankommt', async () => {
  const ui = await (await kontext({ width: 1440, height: 900 })).newPage();
  ui.setDefaultTimeout(8000);
  await ui.goto(`${server.url}/#live`);
  await zeige({ ende: 'schleife' });
  await ui.getByText('Zu hören über OBS und vMix.').waitFor();
  // Das Sendebild in „Live“ ist stumm und zählt nicht als OBS.
  const adresse = obs.url();
  await obs.goto('about:blank');
  await ui.getByText('Der Ton ist gerade nirgends zu hören.').waitFor();
  await ui.getByRole('button', { name: 'Tonausgang wählen' }).click();
  await ui.getByLabel(/^OBS und vMix/).waitFor();
  await ui.getByRole('button', { name: 'Schließen' }).click();
  await obs.goto(adresse);
  await ui.getByText('Zu hören über OBS und vMix.').waitFor();
  await aus();
  await ui.context().close();
});

test('Tonmeter: links und rechts getrennt, in Vorbereiten auch stumm, Warnung bei Übersteuerung', async () => {
  // Links 1,3-fache Vollaussteuerung, rechts −20 dB.
  const daten = await fs.readFile(path.join(WURZEL, 'test', 'daten', 'pegel.webm'));
  const r = await fetch(`${server.url}/api/produktionen/Beispiel-Produktion/videos?name=pegel.webm`, { method: 'POST', body: daten });
  const { pfad } = (await r.json()) as { pfad: string };
  await befehl(server, '/api/eintraege', { vorlage: MAZ_ID, daten: { video: pfad, ende: 'schleife' } });
  const ui = await (await kontext({ width: 1440, height: 900 })).newPage();
  ui.setDefaultTimeout(8000);
  ui.on('pageerror', (e) => fehler.push(e.message));
  const spur = (nr: number) => ui.locator('.spuren > div').nth(nr).evaluate((d) => Number(d.style.getPropertyValue('--stand')));

  await ui.goto(`${server.url}/#vorbereiten`);
  await ui.getByText('pegel', { exact: true }).first().click();
  await ui.getByText('Zum Messen abspielen').waitFor();
  const film = ui.locator('.film video');
  await film.evaluate((v: HTMLVideoElement) => v.play());
  await ui.getByText('Übersteuert').waitFor();
  assert.equal(await film.evaluate((v: HTMLVideoElement) => v.muted), true);
  await bis(async () => (await spur(0)) > 0.97 && Math.abs((await spur(1)) - 2 / 3) < 0.05);
  // Nach dem Ende noch einmal abgespielt: Das Meter misst weiter.
  await bis(() => film.evaluate((v: HTMLVideoElement) => v.ended));
  await bis(async () => (await spur(0)) === 0);
  await film.evaluate((v: HTMLVideoElement) => v.play());
  await bis(async () => (await spur(0)) > 0.97);

  await ui.getByRole('tab', { name: 'Live' }).click();
  await ui.locator('.kachel', { hasText: 'pegel' }).click();
  await ui.locator('.maz').getByText('Übersteuert').waitFor();
  await befehl(server, '/api/zahl', { ebene: 3, feld: 'lautstaerke', wert: 50 });
  await warte(500);
  await ui.locator('.maz .spitze').click();
  await ui.locator('.maz').getByText(/^Spitze −[34],\d dB$/).waitFor();
  await bis(async () => (await spur(0)) - (await spur(1)) > 0.25);
  await aus();
  await ui.context().close();
  assert.deepEqual(fehler, []);
});
