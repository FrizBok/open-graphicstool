import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import WebSocket from 'ws';
import { netzwerkAdressen, starteKern, type Kern } from '../../src/kern/server.ts';
import type { ServerNachricht, UpdateStand } from '../../src/kern/typen.ts';
import { vergleiche, versionAus, type UpdateProgramm } from '../../src/kern/updates.ts';
import { starteGithub, type Github } from './github.ts';
import { BEISPIELE, tempOrdner } from './hilfen.ts';

const ENDUNG = 'Windows-Installer.exe';
const name = (v: string) => `Offline-Grafiktool-${v}-${ENDUNG}`;
const INHALT = Buffer.alloc(300_000, 'neu');

let t: Awaited<ReturnType<typeof tempOrdner>>;
let github: Github;
let kern: Kern;
let installiert: { datei: string; inhalt: Buffer }[];
let beimInstallieren: (darf: () => void) => void | Promise<void>;

async function starte(version = '0.9.0', quelle = github.url): Promise<void> {
  const programm: UpdateProgramm = {
    ordner: path.join(t.pfad, 'updates'),
    quelle,
    endung: ENDUNG,
    async installiere(datei, darf) {
      await beimInstallieren(darf);
      darf();
      installiert.push({ datei: path.basename(datei), inhalt: await fs.readFile(datei) });
    },
  };
  kern = await starteKern({ produktionenOrdner: path.join(t.pfad, 'Produktionen'), oberflaecheOrdner: t.pfad, beispielOrdner: BEISPIELE, beispielProduktion: true, einstellungenDatei: path.join(t.pfad, 'einstellungen.json'), updates: programm, port: 0, host: '0.0.0.0', version });
}

beforeEach(async () => {
  t = await tempOrdner();
  github = await starteGithub();
  installiert = [];
  beimInstallieren = () => {};
  await starte();
});
afterEach(async () => {
  await kern.stoppen();
  await github.stoppen();
  await t.weg();
});

async function api(methode: string, pfad: string, koerper?: unknown, host = '127.0.0.1') {
  const r = await fetch(`http://${host}:${kern.port}/api/${pfad}`, { method: methode, body: Buffer.isBuffer(koerper) ? new Uint8Array(koerper) : koerper === undefined ? undefined : JSON.stringify(koerper) });
  return { status: r.status, daten: (await r.json()) as UpdateStand & { fehler: string | null } };
}
const zeige = () => api('POST', 'sendung/zeigen', { vorlage: 'bauchbinde' });
const gespeichert = async () => JSON.parse(await fs.readFile(path.join(t.pfad, 'einstellungen.json'), 'utf8')) as { updates?: Record<string, unknown> };
async function bis(fn: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await fn()) return;
    await new Promise((ok) => setTimeout(ok, 20));
  }
  assert.fail('nicht eingetreten');
}

test('Versionen vergleichen und aus Dateinamen lesen', () => {
  assert.ok(vergleiche('0.10.0', '0.9.9') > 0);
  assert.ok(vergleiche('1.0.0', '0.99.0') > 0);
  assert.equal(vergleiche('0.9.0', '0.9.0'), 0);
  assert.equal(versionAus(name('0.10.0'), ENDUNG), '0.10.0');
  assert.equal(versionAus('Offline-Grafiktool-0.10.0-Windows-Installer (1).exe', ENDUNG), '0.10.0');
  assert.equal(versionAus('Offline-Grafiktool-0.10.0-macOS-arm64.dmg', 'macOS-arm64.dmg'), '0.10.0');
  assert.equal(versionAus('Offline-Grafiktool-0.10.0-Windows-ohne-Installation.exe', ENDUNG), null);
  assert.equal(versionAus('Offline-Grafiktool-0.10.0-macOS-x64.dmg', 'macOS-arm64.dmg'), null);
  assert.equal(versionAus('irgendwas.exe', ENDUNG), null);
});

test('neueste Version finden, laden und installieren', async () => {
  github.setze(name('0.9.0'), INHALT);
  github.setze(name('0.10.0'), INHALT);
  github.setze(name('0.9.5'), INHALT);
  github.setze(name('0.11.0'), INHALT, { entwurf: true });
  github.setze('Offline-Grafiktool-0.12.0-macOS-arm64.dmg', INHALT);
  const { status, daten } = await api('POST', 'updates/suchen');
  assert.equal(status, 200);
  assert.equal(daten.neu?.version, '0.10.0');
  assert.equal(daten.neu?.groesse, INHALT.length);
  assert.ok(daten.zuletzt);
  assert.equal((await api('PUT', 'updates', { automatisch: false })).daten.automatisch, false);

  const r = await api('POST', 'updates/installieren');
  assert.equal(r.status, 200, r.daten.fehler ?? '');
  assert.deepEqual(installiert, [{ datei: name('0.10.0'), inhalt: INHALT }]);

  // Nach dem Neustart läuft die neue Version, die Einstellung ist noch da und die Reste sind weg.
  assert.equal((await gespeichert()).updates!.versuch, '0.10.0');
  await kern.stoppen();
  await starte('0.10.0');
  const nachher = (await api('GET', 'updates')).daten;
  assert.equal(nachher.fehler, null);
  assert.equal(nachher.automatisch, false);
  assert.equal((await api('POST', 'updates/suchen')).daten.neu, null);
  assert.equal((await gespeichert()).updates!.versuch, undefined);
  // Aufgeräumt wird nebenbei, damit der Start nicht darauf wartet.
  await bis(() => fs.access(path.join(t.pfad, 'updates')).then(() => false, () => true));
});

test('eine Installation, die nichts geändert hat, fällt beim nächsten Start auf', async () => {
  github.setze(name('0.10.0'), INHALT);
  await api('POST', 'updates/suchen');
  await api('POST', 'updates/installieren');
  await kern.stoppen();
  await starte('0.9.0');
  assert.match((await api('GET', 'updates')).daten.fehler!, /0\.10\.0 wurde nicht installiert/);
});

test('GitHub lehnt ab: der Grund steht da, eine gefundene Version bleibt', async () => {
  github.setze(name('0.10.0'), INHALT);
  await api('POST', 'updates/suchen');
  for (const [status, grund] of [[403, /zu viele Anfragen/], [429, /zu viele Anfragen/], [404, /öffentlich/], [500, /Fehler 500/]] as const) {
    github.stoere(status);
    const r = await api('POST', 'updates/suchen');
    assert.equal(r.status, 400);
    assert.match(r.daten.fehler!, grund);
  }
  const { daten } = await api('GET', 'updates');
  assert.equal(daten.neu?.version, '0.10.0');
  assert.equal(daten.phase, 'bereit');
  assert.equal(daten.fehler, null);
  assert.match((await api('PUT', 'updates', {})).daten.fehler!, /automatisch/);
});

test('während etwas auf Sendung ist, wird nichts geladen oder installiert', async () => {
  github.setze(name('0.10.0'), INHALT);
  await api('POST', 'updates/suchen');
  await zeige();
  for (const [pfad, koerper] of [['updates/installieren', undefined], [`updates/datei?name=${name('0.10.0')}`, INHALT]] as const) {
    const r = await api('POST', pfad, koerper);
    assert.equal(r.status, 400);
    assert.match(r.daten.fehler!, /auf Sendung/);
  }
  assert.equal(github.abgeholt(), 0);

  // Eine Grafik geht erst los, wenn der Download schon läuft.
  await api('POST', 'sendung/aus');
  github.bremse(true);
  const laeuft = api('POST', 'updates/installieren');
  await bis(async () => (await api('GET', 'updates')).daten.anteil > 0);
  assert.match((await api('POST', 'updates/installieren')).daten.fehler!, /läuft schon/);
  await zeige();
  assert.match((await laeuft).daten.fehler!, /abgebrochen, weil/);
  assert.deepEqual(await fs.readdir(path.join(t.pfad, 'updates')), [], 'keine halbe Datei');
  github.bremse(false);

  // Oder ganz am Ende, während die Installation vorbereitet wird.
  await api('POST', 'sendung/aus');
  beimInstallieren = async () => void (await zeige());
  const r = await api('POST', 'updates/installieren');
  assert.match(r.daten.fehler!, /auf Sendung/);
  assert.deepEqual(installiert, []);
  assert.equal((await gespeichert()).updates!.versuch, undefined);
  assert.equal((await api('GET', 'updates')).daten.phase, 'bereit');
});

test('eine beschädigte Datei wird nicht installiert', async () => {
  github.setze(name('0.10.0'), INHALT, { pruefsumme: '0'.repeat(64) });
  await api('POST', 'updates/suchen');
  assert.match((await api('POST', 'updates/installieren')).daten.fehler!, /beschädigt/);
  assert.deepEqual(installiert, []);
  assert.deepEqual(await fs.readdir(path.join(t.pfad, 'updates')), []);
});

test('ohne Internet: Meldung nur nach einem Klick, alles andere läuft weiter', async () => {
  github.setze(name('0.10.0'), INHALT);
  await api('POST', 'updates/suchen');
  await kern.stoppen();
  await starte('0.9.0', 'http://127.0.0.1:1');
  const r = await api('POST', 'updates/suchen');
  assert.equal(r.status, 400);
  assert.match(r.daten.fehler!, /nicht erreichbar/);
  const { daten } = await api('GET', 'updates');
  assert.equal(daten.fehler, null);
  assert.equal(daten.phase, 'bereit');
  assert.equal((await zeige()).status, 200);
});

test('Update aus einer Datei, ganz ohne Internet', async () => {
  const falsch = await api('POST', 'updates/datei?name=setup.exe', INHALT);
  assert.match(falsch.daten.fehler!, /passt nicht/);
  const r = await api('POST', `updates/datei?name=${encodeURIComponent('Offline-Grafiktool-0.8.0-Windows-Installer (1).exe')}`, INHALT);
  assert.equal(r.status, 200, r.daten.fehler ?? '');
  assert.deepEqual(installiert, [{ datei: name('0.8.0'), inhalt: INHALT }]);
});

test('nur der Grafik-PC selbst darf Updates sehen und installieren', { skip: netzwerkAdressen().length === 0 && 'kein Netzwerk' }, async () => {
  const ip = netzwerkAdressen()[0]!.ip;
  for (const [m, p] of [['GET', 'updates'], ['PUT', 'updates'], ['POST', 'updates/installieren'], ['POST', 'updates/datei?name=x']] as const) assert.equal((await api(m, p, m === 'GET' ? undefined : {}, ip)).status, 403);
  const erste = async (host: string) => {
    const ws = new WebSocket(`ws://${host}:${kern.port}/ws?bedienung`);
    const arten: string[] = [];
    ws.on('message', (d) => arten.push((JSON.parse(String(d)) as ServerNachricht).art));
    await new Promise((ok) => ws.once('message', ok));
    await new Promise((ok) => setTimeout(ok, 100));
    ws.close();
    return arten;
  };
  assert.ok((await erste('127.0.0.1')).includes('updates'));
  assert.ok(!(await erste(ip)).includes('updates'));
});
