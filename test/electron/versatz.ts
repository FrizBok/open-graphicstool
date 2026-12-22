// Wertet aus, ob in blitz.mp4 Blitz und Piep zusammenpassen. Das Video wird jede Sekunde 0,2 Sekunden lang weiß und piept
// dabei, links doppelt so laut wie rechts. Unten läuft ein Balken durch, damit wie in einer echten MAZ jedes Bild neu ist.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { WURZEL } from '../kern/hilfen.ts';
import type { starteProgramm } from './hilfen.ts';

export interface Tonstueck {
  /** Beginn in Sekunden, auf derselben Uhr wie die Bilder. */
  ton: number;
  anzahl: number;
  /** Spitzen, 1 = Vollaussteuerung. */
  links: number;
  rechts: number;
  /** Erster und letzter Wert, bei dem es links laut ist, -1 = nirgends. */
  ab: number;
  bis: number;
}

/** Legt blitz.mp4 in die Beispiel-Produktion und gibt den Pfad für die MAZ zurück. */
export async function ladeBlitz(p: Awaited<ReturnType<typeof starteProgramm>>): Promise<string> {
  const basis = new URL(p.bedienung.url()).origin;
  const r = await fetch(`${basis}/api/produktionen/Beispiel-Produktion/videos?name=blitz.mp4`, { method: 'POST', body: await fs.readFile(path.join(WURZEL, 'test', 'daten', 'blitz.mp4')) });
  return ((await r.json()) as { pfad: string }).pfad;
}

export function pruefeVersatz(ctx: TestContext, bilder: { zeit: number; hell: boolean }[], stuecke: Tonstueck[]): void {
  const spitze = (seite: 'links' | 'rechts') => Math.max(...stuecke.map((s) => s[seite]));
  assert.ok(Math.abs(spitze('links') - 0.5) < 0.05 && Math.abs(spitze('rechts') - 0.25) < 0.03, `links ${spitze('links')}, rechts ${spitze('rechts')}`);

  const blitze = bilder.flatMap((b, i) => (i > 0 && b.hell && !bilder[i - 1]!.hell ? [b.zeit] : []));
  // Ein Piep beginnt, wo es davor mindestens 100 ms still war.
  const pieps: number[] = [];
  let laut = -1;
  for (const s of stuecke) {
    if (s.ab < 0) continue;
    if (s.ton + s.ab / 48000 - laut > 0.1) pieps.push(s.ton + s.ab / 48000);
    laut = s.ton + s.bis / 48000;
  }
  // Am Rand der Messung kann einer von beiden fehlen.
  const versatz = blitze.slice(1, -1).map((b) => Math.round((pieps.reduce((a, c) => (Math.abs(c - b) < Math.abs(a - b) ? c : a), Infinity) - b) * 1000));
  const mittel = versatz.reduce((s, v) => s + v, 0) / versatz.length;
  ctx.diagnostic(`Ton nach dem Bild in ms: ${versatz.join(' ')}, im Mittel ${mittel.toFixed(0)}`);
  assert.ok(versatz.length >= 7, `nur ${versatz.length} Blitze`);
  // Nach ITU-R BT.1359 fällt es ab 45 ms zu früh und 125 ms zu spät auf und stört ab 90 ms und 185 ms. Einzelne Bilder
  // springen auf ausgelasteten Testrechnern um ein bis zwei Bildlängen, deshalb gilt für sie die weitere Grenze.
  assert.ok(mittel > -30 && mittel < 60, `im Mittel ${mittel} ms`);
  assert.ok(versatz.every((v) => v > -90 && v < 125), 'Bild und Ton gleichzeitig');
}
