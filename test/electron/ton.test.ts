// MAZ mit Ton im echten Programm: MP4 (H.264, AAC), Liste der Tongeräte und das unsichtbare Tonfenster.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { Page } from 'playwright';
import { MAZ_ID, mazPosition } from '../../src/kern/maz.ts';
import type { TonGeraet, TonStand, ZustandNachricht } from '../../src/kern/typen.ts';
import { bis, warte } from '../e2e/hilfen.ts';
import { tempOrdner, WURZEL } from '../kern/hilfen.ts';
import { starteProgramm } from './hilfen.ts';

type Antwort = TonStand & { geraete: TonGeraet[] };

test('MP4 mit Ton auf dem gewählten Gerät, sonst überall stumm', async () => {
  const t = await tempOrdner();
  // Nachgebaute Tongeräte: Die Testrechner haben keine Soundkarte.
  const p = await starteProgramm(t.pfad, {}, ['--use-fake-device-for-media-stream']);
  try {
    const basis = new URL(p.bedienung.url()).origin;
    const r = await fetch(`${basis}/api/produktionen/Beispiel-Produktion/videos?name=film.mp4`, { method: 'POST', body: await fs.readFile(path.join(WURZEL, 'test', 'daten', 'maz.mp4')) });
    const { pfad: video } = (await r.json()) as { pfad: string };

    const { geraete } = await p.api<Antwort>('GET', '/api/ton');
    console.log('Tongeräte:', JSON.stringify(geraete.map((g) => g.name)));
    assert.equal(geraete[0]?.name, 'Standardgerät des PCs');
    assert.ok(!geraete.some((g) => g.id === 'communications'));
    const geraet = geraete.at(-1)!;
    assert.ok(geraete.length > 1 && geraet.name);

    const seite = (frage: string): Page | undefined => p.app.windows().find((w) => w.url().endsWith(frage));
    assert.equal(seite('?fenster=ton'), undefined, 'ohne Gerät gibt es kein Tonfenster');
    await p.api('PUT', '/api/ton', { geraet });
    const ton = await bis(() => seite('?fenster=ton'));
    assert.equal(await p.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('ton'))!.isVisible()), false);

    await p.api('POST', '/api/sendung/zeigen', { vorlage: MAZ_ID, daten: { video, ende: 'schleife' } });
    const rahmen = await bis(() => ton.frames().find((f) => f.url().includes('%40maz')));
    const film = () =>
      rahmen.evaluate(() => {
        const f = document.querySelector<HTMLMediaElement & { sinkId: string }>('audio, video')!;
        return { art: f.tagName, stumm: f.muted, geraet: f.sinkId, stelle: f.currentTime * 1000, jetzt: Date.now(), steht: f.paused };
      });
    await bis(async () => !(await film()).steht);
    await warte(1500);
    const f = await film();
    assert.deepEqual([f.art, f.stumm, f.geraet], ['AUDIO', false, geraet.id]);
    const m = (await p.api<ZustandNachricht>('GET', '/api/zustand')).ebenen[0]!.maz!;
    const ab = f.stelle - mazPosition(m, true, f.jetzt);
    assert.ok(Math.abs(ab) < 150, `${Math.round(ab)} ms daneben`);

    // Gerät, das es nicht gibt: Hinweis statt Ton auf einem anderen Gerät.
    await p.api('PUT', '/api/ton', { geraet: { id: 'weg', name: 'Focusrite USB' } });
    await bis(async () => (await film()).stumm);
    assert.match((await p.api<Antwort>('GET', '/api/ton')).fehler, /Focusrite USB.*nicht angeschlossen/);
    // Andere Kennung, gleicher Name, zum Beispiel an einem anderen USB-Anschluss.
    // Während die Seite noch nach dem Gerät sucht, ändert sich etwas anderes an der Sendung. Das darf die Suche nicht abwürgen.
    await ton.evaluate(() => {
      const suche = navigator.mediaDevices.enumerateDevices.bind(navigator.mediaDevices);
      navigator.mediaDevices.enumerateDevices = async () => (await new Promise((ok) => setTimeout(ok, 500)), suche());
    });
    await p.api('PUT', '/api/ton', { geraet: { id: 'alt', name: geraet.name } });
    await p.api('PUT', '/api/ton', { ndi: true });
    await p.api('PUT', '/api/ton', { ndi: false });
    await bis(async () => !(await film()).stumm);
    assert.equal((await p.api<Antwort>('GET', '/api/ton')).fehler, '');

    await p.api('PUT', '/api/ton', { geraet: null });
    await bis(() => !seite('?fenster=ton'));
    assert.deepEqual((JSON.parse(await fs.readFile(path.join(t.pfad, 'einstellungen.json'), 'utf8')) as { ton: unknown }).ton, { obs: true, geraet: null, ndi: false, sdi: false });
  } finally {
    // Mit einer MAZ auf Sendung käme beim Beenden die Rückfrage, und der Test hinge, statt seinen Fehler zu zeigen.
    await p.api('POST', '/api/sendung/aus', {});
    await p.app.close();
    await t.weg();
  }
});
