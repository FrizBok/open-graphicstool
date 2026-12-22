// NDI am echten Programm. Mit installierter NDI-Runtime (oder GRAFIKTOOL_NDI=<Pfad zur Bibliothek>) wird das Bild
// wieder empfangen und geprüft, ohne sie nur, dass das Programm sauber sagt, was fehlt.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { test } from 'node:test';
import { bis, warte } from '../e2e/hilfen.ts';
import { MAZ_ID } from '../../src/kern/maz.ts';
import { tempOrdner } from '../kern/hilfen.ts';
import { findeNdi } from '../../src/main/ndi/bibliothek.ts';
import { leseEinstellungen, starteProgramm } from './hilfen.ts';
import { ladeBlitz, pruefeVersatz, type Tonstueck } from './versatz.ts';

const bibliothek = findeNdi();

/** Auf welchem Anschluss die Quelle gerade sendet. Nach einem Neustart ist der alte manchmal noch belegt, dann nimmt NDI den nächsten. */
const sendePort = () =>
  bis(async () => {
    for (let port = 5961; port < 5966; port++) {
      const offen = await new Promise<boolean>((ok) => {
        const s = net.connect(port, '127.0.0.1', () => (s.destroy(), ok(true)));
        s.on('error', () => ok(false));
      });
      if (offen) return port;
    }
    return 0;
  }, 5000);

test('ohne NDI-Runtime: Hinweis statt Fehler', async () => {
  const t = await tempOrdner();
  const p = await starteProgramm(t.pfad, { GRAFIKTOOL_NDI: path.join(t.pfad, 'gibt-es-nicht') });
  try {
    assert.equal((await p.ausgaben()).ndi.installiert, false);
    await p.api('PUT', '/api/ausgaben/ndi', { an: true });
    await warte(300);
    const { ndi } = await p.ausgaben();
    assert.deepEqual([ndi.an, ndi.empfaenger, ndi.fehler], [true, 0, null]);
    await p.bedienung.locator('.prod').click();
    await p.bedienung.getByRole('button', { name: 'NDI Nicht installiert' }).click();
    await bis(() => p.bedienung.getByText('fehlt auf dem Grafik-PC die NDI-Runtime').isVisible());
  } finally {
    await p.app.close();
    await t.weg();
  }
});

test('eine kaputte Bibliothek legt das Programm nicht lahm', async () => {
  const t = await tempOrdner();
  const p = await starteProgramm(t.pfad, { GRAFIKTOOL_NDI: path.join(import.meta.dirname, 'ndi.test.ts') });
  try {
    await p.api('PUT', '/api/ausgaben/ndi', { an: true });
    await bis(async () => (await p.ausgaben()).ndi.fehler);
    await bis(() => p.bedienung.getByText('NDI läuft nicht').first().isVisible());
  } finally {
    await p.app.close();
    await t.weg();
  }
});

test('NDI: Bild kommt mit Transparenz und gleichmäßig an', { skip: bibliothek ? false : 'keine NDI-Runtime auf diesem Rechner' }, async (ctx) => {
  const t = await tempOrdner();
  const p = await starteProgramm(t.pfad, { GRAFIKTOOL_NDI: bibliothek! });
  const zeilen: { proSekunde: number; breite: number; hoehe: number; rate: number; farben: number[][] }[] = [];
  let empfaenger: ReturnType<typeof spawn> | undefined;
  try {
    await p.api('PUT', '/api/ausgaben/ndi', { an: true, rate: 50 });
    // Ohne Suche im Netzwerk (die gibt es auf Testrechnern nicht) findet ein Empfänger eine neu gestartete Quelle nicht von selbst wieder.
    const empfange = (port: number) => {
      empfaenger?.kill();
      empfaenger = spawn(process.execPath, [path.join(import.meta.dirname, 'ndi-empfaenger.ts'), bibliothek!, `127.0.0.1:${port}`, '40', '300,885', '1500,300'], { stdio: ['ignore', 'pipe', 'inherit'] });
      let rest = '';
      empfaenger.stdout!.on('data', (d) => {
        const teile = (rest + String(d)).split('\n');
        rest = teile.pop()!;
        for (const z of teile) if (z.startsWith('{')) zeilen.push(JSON.parse(z));
      });
    };
    empfange(await sendePort());
    const letzte = () => zeilen.at(-1);
    await bis(async () => (await p.ausgaben()).ndi.empfaenger === 1, 10000);
    await bis(() => letzte(), 5000);
    assert.deepEqual([letzte()!.breite, letzte()!.hoehe, letzte()!.rate], [1920, 1080, 50]);
    assert.deepEqual(letzte()!.farben, [[0, 0, 0, 0], [0, 0, 0, 0]], 'leer und durchsichtig');

    await p.api('POST', '/api/sendung/zeigen', { vorlage: 'bauchbinde', daten: { name: 'Dr. Anna Beispiel', funktion: 'Kardiologie' } });
    await bis(() => letzte()!.farben[0]![3]! > 200, 6000);
    assert.equal(letzte()!.farben[1]![3], 0);
    const n = zeilen.length;
    await bis(() => zeilen.length >= n + 5, 9000);
    const raten = zeilen.slice(n).map((z) => z.proSekunde);
    assert.ok(raten.every((r) => r > 47 && r < 53), `Bilder pro Sekunde: ${raten.map((r) => r.toFixed(1)).join(', ')}`);

    await p.api('PUT', '/api/produktionen/Beispiel-Produktion', { aufloesung: { breite: 1280, hoehe: 720 } });
    await bis(() => letzte()!.breite === 1280 && letzte()!.hoehe === 720, 6000);
    await p.api('PUT', '/api/ausgaben/ndi', { rate: 25 });
    await warte(700);
    const port = await sendePort();
    ctx.diagnostic(`nach dem Neustart auf Anschluss ${port}`);
    empfange(port);
    await bis(() => letzte()!.rate === 25, 8000);
    assert.ok(letzte()!.farben[0]!.length === 4 && letzte()!.breite === 1280);
    assert.equal((await p.ausgaben()).ndi.fehler, null);
    await p.api('PUT', '/api/ausgaben/ndi', { an: false });
    await bis(async () => (await p.ausgaben()).ndi.empfaenger === 0);
    await p.api('PUT', '/api/ausgaben/ndi', { an: true });
    await bis(async () => (await leseEinstellungen(t.pfad)).ausgaben?.ndi.an === true);
    await warte(500);
  } finally {
    empfaenger?.kill();
    // Beenden bei laufendem NDI: Der Prozess muss sauber enden.
    // Mit einer Grafik auf Sendung käme die Rückfrage.
    await p.api('POST', '/api/sendung/aus', {});
    const prozess = p.app.process();
    const ende = new Promise((ok) => prozess.once('exit', (code, signal) => ok([code, signal])));
    await p.app.close();
    assert.deepEqual(await ende, [0, null]);
    await t.weg();
  }
});

test('NDI: Der Ton einer MAZ kommt gleichzeitig mit dem Bild an', { skip: bibliothek ? false : 'keine NDI-Runtime auf diesem Rechner' }, async (ctx) => {
  const t = await tempOrdner();
  const p = await starteProgramm(t.pfad, { GRAFIKTOOL_NDI: bibliothek! });
  const bilder: { bild: number; hell: number }[] = [];
  const toene: (Tonstueck & { rate: number; kanaele: number })[] = [];
  let empfaenger: ReturnType<typeof spawn> | undefined;
  try {
    const video = await ladeBlitz(p);
    await p.api('PUT', '/api/ausgaben/ndi', { an: true, rate: 50 });
    empfaenger = spawn(process.execPath, [path.join(import.meta.dirname, 'ndi-empfaenger.ts'), bibliothek!, `127.0.0.1:${await sendePort()}`, '40', 'ton'], { stdio: ['ignore', 'pipe', 'inherit'] });
    let rest = '';
    empfaenger.stdout!.on('data', (d) => {
      const teile = (rest + String(d)).split('\n');
      rest = teile.pop()!;
      for (const z of teile) {
        if (z.startsWith('{"bild"')) bilder.push(JSON.parse(z));
        if (z.startsWith('{"ton"')) toene.push(JSON.parse(z));
      }
    });
    await bis(() => bilder.length > 10, 10000);
    await p.api('POST', '/api/sendung/zeigen', { vorlage: MAZ_ID, daten: { video, ende: 'schleife' } });
    await bis(() => bilder.at(-1)!.hell > 128, 10000);
    await warte(1500);
    assert.ok(toene.length > 0 && toene.every((s) => s.links === 0 && s.rechts === 0), 'ohne Haken bei NDI bleibt es still');

    await p.api('PUT', '/api/ton', { ndi: true });
    await warte(1500);
    const ab = bilder.at(-1)!.bild;
    await bis(() => bilder.at(-1)!.bild > ab + 12, 20000);
    const stuecke = toene.filter((s) => s.ton >= ab);
    const gesehen = bilder.filter((b) => b.bild >= ab);
    assert.ok(stuecke.every((s) => s.rate === 48000 && s.kanaele === 2));
    const dauer = stuecke.at(-1)!.ton - stuecke[0]!.ton;
    const werte = stuecke.slice(0, -1).reduce((n, s) => n + s.anzahl, 0);
    assert.ok(Math.abs(werte / dauer - 48000) < 480, `${werte / dauer} Werte pro Sekunde`);
    pruefeVersatz(ctx, gesehen.map((b) => ({ zeit: b.bild, hell: b.hell > 128 })), stuecke);
  } finally {
    empfaenger?.kill();
    await p.api('POST', '/api/sendung/aus', {});
    await p.app.close();
    await t.weg();
  }
});
