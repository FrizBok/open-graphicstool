// Am echten Windows-Schreibtisch: Die Ausgabe bleibt stehen, während man am PC zwischen Programmen wechselt.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { warte } from '../e2e/hilfen.ts';
import { tempOrdner } from '../kern/hilfen.ts';
import { starteProgramm } from './hilfen.ts';

interface Messung {
  schritt: string;
  /** Größter und letzter Anteil des Bildschirms in Prozent, der nicht die Ausgabe zeigt. */
  hoechstens: number;
  amEnde: number;
  gestoert: number;
  /** So viele Millisekunden lang war etwas anderes als die Ausgabe zu sehen. */
  dauer: number;
  bilder: number;
  vorn: string;
}

test('Windows: beim Wechseln, bei „Desktop anzeigen“ und hinter anderen Fenstern bleibt die Ausgabe stehen', { skip: process.platform === 'win32' ? false : 'nur unter Windows', timeout: 120_000 }, async (ctx) => {
  const t = await tempOrdner();
  const p = await starteProgramm(t.pfad);
  try {
    await p.api('PUT', '/api/ausgaben/bildschirm', { id: (await p.ausgaben()).bildschirme[0]!.id, art: 'gruen' });
    await warte(2000);
    const messe = async (...schalter: string[]) => {
      const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(import.meta.dirname, 'schreibtisch.ps1'), ...schalter]);
      const messungen = stdout
        .split(/\r?\n/)
        .filter((z) => z.startsWith('{'))
        .map((z) => JSON.parse(z) as Messung);
      for (const m of messungen) ctx.diagnostic(`${m.schritt}: höchstens ${m.hoechstens} %, am Ende ${m.amEnde} %, ${m.dauer} ms gestört (${m.gestoert} von ${m.bilder} Aufnahmen), vorn „${m.vorn}“`);
      return messungen;
    };
    const messungen = await messe();
    assert.ok(messungen.length >= 12, 'alle Schritte sind gelaufen');
    for (const m of messungen.filter((x) => !x.schritt.startsWith('windows-'))) {
      assert.equal(m.amEnde, 0, `${m.schritt}: Ausgabe verdeckt`);
      assert.ok(m.dauer < 250, `${m.schritt}: Ausgabe ${m.dauer} ms lang verdeckt`);
    }
    assert.equal(messungen[0]!.hoechstens, 0, 'die Ausgabe füllt den ganzen Bildschirm, auch über der Taskleiste');

    const kosten = await p.app.evaluate(({ BrowserWindow }) => {
      const f = BrowserWindow.getAllWindows().find((x) => x.isAlwaysOnTop())!;
      const beginn = performance.now();
      for (let i = 0; i < 200; i++) f.moveTop();
      return (performance.now() - beginn) / 200;
    });
    ctx.diagnostic(`einmal nach vorn holen: ${kosten.toFixed(3)} ms`);

    await p.api('PUT', '/api/ausgaben/bildschirm', { id: (await p.ausgaben()).bildschirme[0]!.id, art: null });
    await messe('-Kontrolle');
  } finally {
    await p.app.close();
    await t.weg();
  }
});
