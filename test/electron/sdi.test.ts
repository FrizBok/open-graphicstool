// SDI am echten Programm, mit einer nachgebauten DeckLink-Karte (decklink/attrappe.cpp). Sie wird für den Test mit g++ gebaut
// und schreibt auf, was sie ausgibt. Eine echte Karte prüft das nicht, aber alle Aufrufe, den Takt und die Farben.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, promises as fs, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { before, test } from 'node:test';
import koffi from 'koffi';
import { MAZ_ID } from '../../src/kern/maz.ts';
import type { AusgabenStand, SdiWunsch } from '../../src/kern/typen.ts';
import { oeffneTreiber } from '../../src/main/sdi/decklink.ts';
import { bis, warte } from '../e2e/hilfen.ts';
import { tempOrdner, WURZEL } from '../kern/hilfen.ts';
import { starteProgramm } from './hilfen.ts';
import { ladeBlitz, pruefeVersatz, type Tonstueck } from './versatz.ts';

const win = process.platform === 'win32';
const moeglich = process.platform !== 'darwin';

// Nicht im Ordner des Tests: Windows löscht keine Bibliothek, die dieser Prozess noch geladen hat.
const bibliothek = path.join(WURZEL, 'node_modules', '.cache', 'grafiktool', win ? 'attrappe.dll' : 'attrappe.so');
before(() => {
  if (!moeglich) return;
  mkdirSync(path.dirname(bibliothek), { recursive: true });
  execFileSync('g++', ['-std=c++17', '-O2', '-shared', ...(win ? ['-static', '-municode'] : ['-fPIC', '-pthread']), path.join(import.meta.dirname, 'decklink', 'attrappe.cpp'), '-o', bibliothek, ...(win ? ['-loleaut32', '-lole32', '-luuid'] : [])], { stdio: ['ignore', 'inherit', 'inherit'] });
});

interface Ausgegeben {
  ausgang: number;
  modus: string;
  keyer: boolean;
  staerke: number;
  zeit: number;
  verspaetet: number;
  /** So viele Sekunden vor seinem Zeitpunkt kam das Bild vom Programm. Unter 0 kam es zu spät. */
  vorlauf: number;
  /** So lange brauchte die nachgebaute Karte selbst zum Prüfen und Aufschreiben des Bilds davor. */
  arbeit: number;
  unversehrt: boolean;
  /** [Blau, Grün, Rot, Deckkraft]: Balken der Bauchbinde, freie Fläche, zwei Zeilen untereinander in der Mitte. */
  farben: number[][];
}
const lies = (datei: string): Ausgegeben[] =>
  existsSync(datei)
    ? readFileSync(datei, 'utf8')
        .split('\n')
        .filter((z) => z.startsWith('{"ausgang"') && z.endsWith('}'))
        .map((z) => JSON.parse(z) as Ausgegeben)
    : [];

test('ohne Blackmagic-Treiber: Hinweis statt Fehler', async (ctx) => {
  if (!process.env.GRAFIKTOOL_DECKLINK && (await oeffneTreiber())) return ctx.skip('auf diesem Rechner ist der Treiber installiert');
  const t = await tempOrdner();
  const p = await starteProgramm(t.pfad);
  try {
    await bis(async () => (await p.ausgaben()).sdi.installiert === false);
    await p.bedienung.locator('.prod').click();
    await p.bedienung.getByRole('button', { name: 'SDI (DeckLink) Keine Karte' }).click();
    await bis(() => p.bedienung.getByText('braucht der Grafik-PC eine DeckLink-Karte').isVisible());
  } finally {
    await p.app.close();
    await t.weg();
  }
});

test('Anbindung: findet Ausgänge, webt Halbbilder, gibt alles wieder frei', { skip: moeglich ? false : 'nur Windows und Linux' }, async () => {
  const t = await tempOrdner();
  const protokoll = path.join(t.pfad, 'protokoll');
  Object.assign(process.env, { GRAFIKTOOL_DECKLINK: bibliothek, ATTRAPPE_PROTOKOLL: protokoll });
  try {
    const objekte = koffi.load(bibliothek).func('int attrappe_objekte()');
    const treiber = (await oeffneTreiber())!;
    const geraete = treiber.geraete();
    assert.deepEqual(geraete.map((g) => [g.id, g.name, g.formateMaske.length > 0]), [['101', 'DeckLink Duo (1)', true], ['102', 'DeckLink Duo (2)', false]], 'der abgeschaltete dritte fehlt');
    assert.ok(geraete[0]!.formate.includes('1080i50') && !geraete[0]!.formate.includes('1080p60'));
    assert.throws(() => treiber.oeffne('102', '1080p50', true), /zwei Anschlüsse/);
    assert.throws(() => treiber.oeffne('999', '1080p50', false), /nicht da/);
    assert.equal(objekte(), 0, 'nach Suche und Fehlern ist alles freigegeben');

    const s = treiber.oeffne('101', '1080i50', true);
    const bilder = [10, 20].map((f) => new Uint8Array(1920 * 1080 * 4).fill(f));
    assert.throws(() => s.plane(new Uint8Array(4)), /passt nicht/);
    const plane = async (anzahl: number) => {
      for (let i = 0; i < anzahl; ) {
        if (s.wartend() < s.soll) (s.plane(bilder[0]!, bilder[1]), i++);
        else await warte(2);
      }
    };
    await plane(20);
    // Der PC hängt eine halbe Sekunde. Danach muss es ohne verspätete Bilder weitergehen.
    await warte(500);
    await plane(10);
    await warte(150);
    s.schliesse();
    assert.equal(objekte(), 0, 'nach dem Schließen ist alles freigegeben');
    const zeilen = lies(protokoll);
    assert.ok(zeilen.length >= 28, `${zeilen.length} Bilder`);
    for (const z of zeilen) {
      assert.deepEqual([z.modus, z.keyer, z.staerke, z.unversehrt], ['Hi50', true, 255, true]);
      assert.deepEqual([z.farben[2]![0], z.farben[3]![0]], [10, 20], 'gerade Zeilen aus dem ersten, ungerade aus dem zweiten Bild');
    }
    assert.ok(zeilen.at(-1)!.verspaetet < 0.02, `zuletzt ${zeilen.at(-1)!.verspaetet} s zu spät`);
  } finally {
    delete process.env.GRAFIKTOOL_DECKLINK;
    delete process.env.ATTRAPPE_PROTOKOLL;
    await t.weg();
  }
});

test('hängt der ganze PC kurz, ist der Rückstand sofort wieder aufgeholt', { skip: moeglich ? false : 'nur Windows und Linux' }, async (ctx) => {
  const t = await tempOrdner();
  const protokoll = path.join(t.pfad, 'protokoll');
  // Die Karte bleibt nach einer halben Sekunde 0,3 Sekunden stehen, mit alten Bildern im Vorrat.
  Object.assign(process.env, { GRAFIKTOOL_DECKLINK: bibliothek, ATTRAPPE_PROTOKOLL: protokoll, ATTRAPPE_HAENGT: '0.5' });
  try {
    const s = (await oeffneTreiber())!.oeffne('101', '1080p50', true);
    const bild = new Uint8Array(1920 * 1080 * 4);
    for (let i = 0; i < 60; ) {
      if (s.wartend() < s.soll) (s.plane(bild), i++);
      else await warte(2);
    }
    await warte(150);
    s.schliesse();
    const spaet = lies(protokoll).map((z) => z.verspaetet > 0.02);
    ctx.diagnostic(`${spaet.filter(Boolean).length} von ${spaet.length} Bildern zu spät, in ms: ${lies(protokoll).map((z) => Math.round(z.verspaetet * 1000)).join(' ')}`);
    assert.ok(spaet.includes(true), 'der Hänger war da');
    // Nur, was beim Hänger schon auf der Karte lag.
    assert.ok(spaet.lastIndexOf(true) - spaet.indexOf(true) <= s.soll, 'danach ist alles wieder pünktlich');
  } finally {
    for (const name of ['GRAFIKTOOL_DECKLINK', 'ATTRAPPE_PROTOKOLL', 'ATTRAPPE_HAENGT']) delete process.env[name];
    await t.weg();
  }
});

test('SDI: Bild und Maske kommen gleichmäßig auf der Karte an', { skip: moeglich ? false : 'nur Windows und Linux' }, async (ctx) => {
  const t = await tempOrdner();
  const protokoll = path.join(t.pfad, 'protokoll');
  const belegt = path.join(t.pfad, 'belegt');
  const env = { GRAFIKTOOL_DECKLINK: bibliothek, ATTRAPPE_PROTOKOLL: protokoll, ATTRAPPE_BELEGT: belegt };
  const daten = path.join(t.pfad, 'daten');
  let p = await starteProgramm(daten, env);
  const setze = (w: Partial<SdiWunsch>) => p.api<AusgabenStand>('PUT', '/api/ausgaben/sdi', w);
  const letzte = () => lies(protokoll).at(-1);
  try {
    await bis(async () => (await p.ausgaben()).sdi.geraete.length === 2);
    // Einrichten wie am Bildschirm: Seite öffnen, Ausgang wählen.
    await p.bedienung.locator('.prod').click();
    await p.bedienung.getByRole('button', { name: 'SDI (DeckLink) Aus' }).click();
    await p.bedienung.getByLabel('Ausgang der Karte').selectOption({ label: 'DeckLink Duo (1)' });
    await bis(() => p.bedienung.getByText('Die Karte sendet Bild und Maske.').isVisible(), 10000);
    await bis(() => letzte());
    assert.deepEqual([letzte()!.modus, letzte()!.keyer, letzte()!.staerke], ['Hp50', true, 255]);
    // Vom ersten Bild an durchsichtig, auch während die Ausgabeseite noch lädt. Mehrmals, weil ein Blitz nicht jedes Mal käme.
    await bis(() => lies(protokoll).length >= 75, 6000);
    for (let i = 0; i < 6; i++) {
      await setze({ geraet: null });
      await setze({ geraet: '101' });
      const n = lies(protokoll).length;
      await bis(() => lies(protokoll).length >= n + 50, 8000);
    }
    const blitze = [...lies(protokoll).entries()].filter(([, z]) => z.farben.flat().some((f) => f !== 0));
    assert.deepEqual(blitze.map(([nr, z]) => `Bild ${nr}: ${JSON.stringify(z.farben)}`), [], 'Bilder, die nicht leer sind');

    await p.api('POST', '/api/sendung/zeigen', { vorlage: 'bauchbinde', daten: { name: 'Dr. Anna Beispiel', funktion: 'Kardiologie' } });
    await bis(() => letzte()!.farben[0]![3]! > 200, 6000);
    assert.equal(letzte()!.farben[1]![3], 0);
    for (const z of lies(protokoll)) for (const [b, g, r, a] of z.farben) assert.ok(Math.max(b!, g!, r!) <= a!, 'Farben sind mit der Maske verrechnet');

    // Zwei Sekunden lang genau im Takt, kein Bild fehlt.
    const n = lies(protokoll).length;
    await bis(() => lies(protokoll).length >= n + 110, 6000);
    const strecke = lies(protokoll).slice(n);
    const luecken = strecke.slice(1).filter((z, i) => Math.abs(z.zeit - strecke[i]!.zeit - 0.02) > 0.001).length;
    ctx.diagnostic(`${strecke.length} Bilder, ${luecken} Lücken, höchstens ${(Math.max(...strecke.map((z) => z.verspaetet)) * 1000).toFixed(1)} ms verspätet`);
    const ms = (x: number) => (x * 1000).toFixed(1);
    ctx.diagnostic(`Vorlauf mindestens ${ms(Math.min(...strecke.map((z) => z.vorlauf)))} ms, Karte braucht höchstens ${ms(Math.max(...strecke.map((z) => z.arbeit)))} ms`);
    const alle = lies(protokoll);
    ctx.diagnostic(`knappe Bilder (Nr. von ${alle.length}, Messung ab ${n}): verspätet/Vorlauf/Arbeit in ms: ${alle.flatMap((z, i) => (z.vorlauf < 0.03 || z.verspaetet > 0.005 ? [`${i}:${[z.verspaetet, z.vorlauf, z.arbeit].map((x) => Math.round(x * 1000)).join('/')}`] : [])).join(' ')}`);
    assert.equal(luecken, 0);
    // Mehr als ein Bild zu spät hieße: Die Karte hatte nichts mehr und zeigte ein Bild doppelt.
    const zuSpaet = strecke.filter((z) => z.verspaetet > 0.02).length;
    assert.ok(zuSpaet <= 2, `${zuSpaet} von ${strecke.length} Bildern zu spät`);
    assert.ok(lies(protokoll).every((z) => z.unversehrt), 'kein Bild ändert sich, während die Karte es ausgibt');

    // Einzelner Anschluss: Bild und Maske geht nicht, die Meldung sagt, was zu tun ist. Grün geht.
    await setze({ geraet: '102' });
    await bis(async () => (await p.ausgaben()).sdi.fehler?.includes('zwei Anschlüsse'));
    await bis(() => p.bedienung.getByText('SDI läuft nicht').first().isVisible());
    await setze({ art: 'gruen', format: '720p50' });
    await bis(() => letzte()!.ausgang === 102 && letzte()!.farben[1]![1] === 255, 8000);
    assert.deepEqual([letzte()!.modus, letzte()!.keyer, letzte()!.farben[1]], ['hp50', false, [0, 255, 0, 255]]);
    assert.equal((await p.ausgaben()).sdi.fehler, null);

    // Ein anderes Programm hat die Karte: Meldung, und danach geht es von selbst weiter.
    await fs.writeFile(belegt, '');
    await setze({ geraet: '101', art: 'bildmaske', format: '1080i50' });
    await bis(async () => (await p.ausgaben()).sdi.fehler?.includes('anderes Programm'));
    await fs.rm(belegt);
    await bis(async () => (await p.ausgaben()).sdi.laeuft, 10000);
    await bis(() => letzte()!.modus === 'Hi50');
    assert.equal((await p.ausgaben()).sdi.fehler, null);
  } finally {
    // Beenden bei laufender Karte: Der Prozess muss sauber enden und die Karte freigeben.
    await p.api('POST', '/api/sendung/aus', {});
    const prozess = p.app.process();
    const ende = new Promise((ok) => prozess.once('exit', (code, signal) => ok([code, signal])));
    await p.app.close();
    assert.deepEqual(await ende, [0, null]);
  }
  assert.match((await fs.readFile(protokoll, 'utf8')).trim().split('\n').at(-1)!, /^\{"aus":101\}$/);

  // Nach dem Neustart läuft die Ausgabe von selbst wieder.
  await fs.rm(protokoll);
  p = await starteProgramm(daten, env);
  try {
    await bis(() => letzte()?.modus === 'Hi50', 10000);
    await setze({ geraet: null });
    await bis(async () => (await p.ausgaben()).sdi.laeuft === false);
  } finally {
    await p.app.close();
    await t.weg();
  }
});

test('SDI: Der Ton einer MAZ kommt lückenlos und gleichzeitig mit dem Bild auf der Karte an', { skip: moeglich ? false : 'nur Windows und Linux' }, async (ctx) => {
  const t = await tempOrdner();
  const protokoll = path.join(t.pfad, 'protokoll');
  const p = await starteProgramm(path.join(t.pfad, 'daten'), { GRAFIKTOOL_DECKLINK: bibliothek, ATTRAPPE_PROTOKOLL: protokoll });
  const toene = () => readFileSync(protokoll, 'utf8').split('\n').filter((z) => z.startsWith('{"ton"') && z.endsWith('}')).map((z) => JSON.parse(z) as Tonstueck);
  try {
    await bis(async () => (await p.ausgaben()).sdi.geraete.length === 2);
    const video = await ladeBlitz(p);
    await p.api('PUT', '/api/ausgaben/sdi', { geraet: '101', art: 'bildmaske', format: '1080p50' });
    await bis(async () => (await p.ausgaben()).sdi.laeuft, 8000);
    await p.api('POST', '/api/sendung/zeigen', { vorlage: MAZ_ID, daten: { video, ende: 'schleife' } });
    await warte(5000);
    assert.ok(toene().every((s) => s.links === 0 && s.rechts === 0), 'ohne Haken bei SDI bleibt es still');

    // Das Tonmeter in „Live“ zeigt, was an die Karte geht. Eine andere Ausgabe ist hier nicht offen.
    const pegel: number[][] = [];
    const ws = new WebSocket(`${new URL(p.bedienung.url()).origin.replace('http', 'ws')}/ws?bedienung`);
    ws.addEventListener('message', (e) => {
      const n = JSON.parse(String(e.data)) as { art: string; werte: number[] };
      if (n.art === 'pegel') pegel.push(n.werte);
    });
    await p.api('PUT', '/api/ton', { sdi: true });
    await warte(1500);
    const ab = lies(protokoll).at(-1)!.zeit;
    await bis(() => lies(protokoll).at(-1)!.zeit > ab + 12, 20000);
    const stuecke = toene().filter((s) => s.ton >= ab);
    const bilder = lies(protokoll).filter((z) => z.zeit >= ab);
    // Jedes Stück schließt genau an das vorige an. Hängt der Testrechner länger als der Vorlauf, steigt die Ausgabe bei der Uhr der
    // Karte wieder ein (siehe „hängt der ganze PC kurz“). Dann springen Bild und Ton zusammen. Springt nur der Ton, ist es ein Fehler.
    const spruenge = bilder.slice(1).flatMap((b, i) => (Math.abs(b.zeit - bilder[i]!.zeit - 0.02) > 0.001 ? [b.zeit] : []));
    for (const [i, s] of stuecke.slice(1).entries()) {
      const luecke = Math.abs(stuecke[i]!.ton + stuecke[i]!.anzahl / 48000 - s.ton) >= 1e-5;
      assert.ok(!luecke || spruenge.some((z) => Math.abs(z - s.ton) < 1e-3), `Lücke nur im Ton bei ${s.ton}`);
    }
    ctx.diagnostic(`Hänger des Testrechners: ${spruenge.length}${spruenge.length ? ` bei ${spruenge.join(', ')}` : ''}`);
    assert.ok(spruenge.length <= 2, `${spruenge.length} Sprünge in 12 Sekunden`);
    ws.close();
    const meter = [0, 1].map((i) => Math.max(...pegel.map((w) => w[i]!)));
    assert.ok(Math.abs(meter[0]! - 0.5) < 0.05 && Math.abs(meter[1]! - 0.25) < 0.03, `Tonmeter: ${meter.join(' und ')}`);
    pruefeVersatz(ctx, bilder.map((b) => ({ zeit: b.zeit, hell: b.farben[2]![0]! > 128 })), stuecke);

    await p.api('PUT', '/api/ton', { sdi: false });
    await warte(500);
    const n = toene().length;
    await warte(1500);
    assert.ok(toene().slice(n).every((s) => s.links === 0), 'Haken weg: wieder still');
  } finally {
    // Mit einer MAZ auf Sendung käme beim Beenden die Rückfrage.
    await p.api('POST', '/api/sendung/aus', {});
    await p.app.close();
    await t.weg();
  }
});
