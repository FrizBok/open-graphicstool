// Ausgabe auf einem Bildschirm am echten Programm. Der Testrechner hat nur einen Bildschirm, weitere spielt der Test vor.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright';
import { bis, warte } from '../e2e/hilfen.ts';
import { tempOrdner } from '../kern/hilfen.ts';
import { leseEinstellungen, starteProgramm, type Programm } from './hilfen.ts';

/** Fenster der Ausgabe, wie Electron sie sieht. */
const fenster = ({ app }: Programm) =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .filter((f) => /[?&]fenster=/.test(f.webContents.getURL()))
      .map((f) => ({ url: f.webContents.getURL(), bounds: f.getBounds(), vorn: f.isAlwaysOnTop(), sichtbar: f.isVisible(), minimiert: f.isMinimized(), fokus: f.isFocused(), fokussierbar: f.isFocusable() })),
  );

test('Ausgabe füllt den Bildschirm, liegt vorn, nimmt keinen Fokus und kommt nach dem Verstecken wieder', async () => {
  const t = await tempOrdner();
  const p = await starteProgramm(t.pfad);
  try {
    const schirm = await p.app.evaluate(({ screen }) => screen.getPrimaryDisplay().bounds);
    const [b] = (await p.ausgaben()).bildschirme;
    assert.ok(b && b.angeschlossen && b.bedienung && b.art === null);
    assert.ok(Math.abs(b.breite - schirm.width) <= 1 && b.hertz >= 0);

    await p.api('PUT', '/api/ausgaben/bildschirm', { id: b.id, art: 'gruen' });
    await bis(async () => (await fenster(p))[0]?.sichtbar);
    const [f] = await fenster(p);
    // Unter Linux hält Chromium absichtlich einen Pixel Abstand zur vollen Größe.
    const rand = process.platform === 'linux' ? 1 : 0;
    assert.deepEqual(f!.bounds, { ...schirm, width: schirm.width - rand, height: schirm.height - rand });
    assert.deepEqual({ vorn: f!.vorn, fokus: f!.fokus, fokussierbar: f!.fokussierbar }, { vorn: true, fokus: false, fokussierbar: false });
    assert.match(f!.url, /fenster=gruen$/);

    // Etwas anderes versteckt oder minimiert die Ausgabe, zum Beispiel „Desktop anzeigen“.
    await p.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('fenster='))!.hide());
    await bis(async () => (await fenster(p))[0]?.sichtbar, 3000);

    await p.api('PUT', '/api/ausgaben/bildschirm', { id: b.id, art: 'maske' });
    await bis(async () => /fenster=maske$/.test((await fenster(p))[0]!.url));
    assert.equal((await fenster(p)).length, 1, 'dasselbe Fenster zeigt jetzt die Maske');
    await p.api('PUT', '/api/ausgaben/bildschirm', { id: b.id, art: null });
    assert.equal((await fenster(p)).length, 0);

    await assert.rejects(p.api('PUT', '/api/ausgaben/bildschirm', { id: 'gibt-es-nicht', art: 'gruen' }), /nicht angeschlossen/);
  } finally {
    await p.app.close();
    await t.weg();
  }
});

/** Tauscht die Liste der Bildschirme aus, als hätte jemand Kabel umgesteckt. */
const stecke = ({ app }: Programm, weitere: { id: number; label: string; x: number }[]) =>
  app.evaluate(({ screen }, liste) => {
    const s = screen as unknown as { echt?: () => Electron.Display[]; getAllDisplays: () => Electron.Display[]; emit: (e: string) => void };
    s.echt ??= s.getAllDisplays.bind(screen);
    const haupt = s.echt()[0]!;
    const alle = [haupt, ...liste.map((x) => ({ ...haupt, id: x.id, label: x.label, displayFrequency: 50, scaleFactor: 1, bounds: { x: x.x, y: 0, width: 640, height: 360 }, size: { width: 640, height: 360 } }))];
    s.getAllDisplays = () => alle;
    s.emit(liste.length ? 'display-added' : 'display-removed');
  }, weitere);

test('Bildschirm abgesteckt: kein Bild auf dem falschen, beim Anstecken geht es von selbst weiter', async () => {
  const t = await tempOrdner();
  let p = await starteProgramm(t.pfad);
  const atem = { id: 4711, label: 'ATEM Mini', x: 100 };
  try {
    await stecke(p, [atem, { id: 4712, label: 'Beamer', x: 200 }]);
    await p.api('PUT', '/api/ausgaben/bildschirm', { id: '4711', art: 'schwarz' });
    await p.api('PUT', '/api/ausgaben/bildschirm', { id: '4712', art: 'maske' });
    await bis(async () => (await fenster(p)).filter((f) => f.sichtbar).length === 2);

    await p.bedienung.locator('.prod').click();
    await p.bedienung.getByRole('button', { name: 'Bildschirme (HDMI)' }).click();
    const zeile = p.bedienung.getByLabel(/ATEM Mini/);
    await bis(async () => (await zeile.inputValue()) === 'schwarz');
    if (process.env.GRAFIKTOOL_BILDER) await p.bedienung.screenshot({ path: `${process.env.GRAFIKTOOL_BILDER}/bildschirme.png` });
    await p.bedienung.getByRole('button', { name: 'Schließen' }).click();

    await stecke(p, []);
    await bis(async () => (await fenster(p)).length === 0);
    // Die Warnung im Kopf führt direkt zu den Bildschirmen.
    await p.bedienung.getByRole('button', { name: '„ATEM Mini“ nicht angeschlossen' }).click();
    await zeile.waitFor();
    await p.bedienung.getByRole('button', { name: 'Schließen' }).click();
    // Andere Buchse: neue Kennung, derselbe Name.
    await stecke(p, [{ ...atem, id: 9000 }]);
    await bis(async () => (await fenster(p)).length === 1);
    const s = (await p.ausgaben()).bildschirme;
    assert.deepEqual(s.map((b) => [b.name === 'ATEM Mini' || b.name === 'Beamer' ? b.name : 'Haupt', b.angeschlossen, b.art]), [['Haupt', true, null], ['ATEM Mini', true, 'schwarz'], ['Beamer', false, 'maske']]);
    await p.api('PUT', '/api/ausgaben/bildschirm', { id: '4712', art: null });
    assert.equal((await p.ausgaben()).bildschirme.length, 2, 'ein fehlender Bildschirm lässt sich vergessen');
    await bis(async () => (await leseEinstellungen(t.pfad)).ausgaben?.bildschirme.length === 1);
    await p.app.close();

    p = await starteProgramm(t.pfad);
    await bis(async () => (await p.ausgaben()).bildschirme.some((b) => b.name === 'ATEM Mini' && !b.angeschlossen));
    await stecke(p, [atem]);
    await bis(async () => (await fenster(p)).length === 1);
  } finally {
    await p.app.close();
    await t.weg();
  }
});

test('Ausgabe auf dem Bildschirm der Bedienung: erst nach Rückfrage, nach einem Neustart aus', async () => {
  const t = await tempOrdner();
  let p = await starteProgramm(t.pfad);
  const waehle = (s: Page) => s.locator('.weg select').first();
  try {
    await p.bedienung.locator('.prod').click();
    await p.bedienung.getByRole('button', { name: 'Bildschirme (HDMI)' }).click();
    await waehle(p.bedienung).selectOption('schwarz');
    await p.bedienung.getByRole('dialog', { name: 'Diesen Bildschirm verdecken?' }).getByRole('button', { name: 'Abbrechen' }).click();
    await bis(async () => (await waehle(p.bedienung).inputValue()) === '');
    assert.equal((await fenster(p)).length, 0);
    await waehle(p.bedienung).selectOption('schwarz');
    await p.bedienung.getByRole('button', { name: 'Ausgabe hier zeigen' }).click();
    await bis(async () => (await fenster(p)).length === 1);
    await bis(async () => (await leseEinstellungen(t.pfad)).ausgaben?.bildschirme.length === 1);
    await p.app.close();
    p = await starteProgramm(t.pfad);
    await warte(700);
    assert.equal((await fenster(p)).length, 0);
  } finally {
    await p.app.close();
    await t.weg();
  }
});
