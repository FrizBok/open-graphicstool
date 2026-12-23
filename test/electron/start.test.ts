// Startet das echte Programm (Electron) mit eigenem Datenordner und spielt eine Grafik aus.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { _electron as electron } from 'playwright';
import { WURZEL, tempOrdner } from '../kern/hilfen.ts';
import { bis } from '../e2e/hilfen.ts';

test('das Programm startet, legt die Beispiel-Produktion an und blendet ein, löscht sie in den Papierkorb', async () => {
  const t = await tempOrdner();
  const app = await electron.launch({
    args: [...(process.platform === 'linux' ? ['--no-sandbox'] : []), WURZEL],
    env: { ...process.env, GRAFIKTOOL_DATEN: t.pfad, GRAFIKTOOL_PORT: '0', XDG_DATA_HOME: path.join(t.pfad, 'linux') },
  });
  try {
    const fenster = await app.firstWindow();
    await fenster.waitForLoadState('domcontentloaded');
    assert.equal(await fenster.title(), 'Offline-Grafiktool');
    await bis(() => fenster.getByText('Nichts auf Sendung').isVisible(), 15000);

    const vorlagen = await fs.readdir(path.join(t.pfad, 'Produktionen', 'Beispiel-Produktion', 'vorlagen'));
    assert.deepEqual(vorlagen.sort(), ['bauchbinde', 'spielstand', 'vollbild-titel']);

    await fenster.getByRole('button', { name: 'Aus jeder Vorlage eine anlegen' }).click();
    await fenster.getByRole('tab', { name: 'Live' }).click();
    await fenster.locator('.kachel').filter({ hasText: 'Bauchbinde' }).click();
    await bis(() => fenster.getByText('1 auf Sendung').isVisible());
    // Das Sendebild in der Oberfläche spielt die Vorlage ab.
    await bis(() => fenster.frames().some((f) => f.url().includes('/vorlagen/bauchbinde/') && f.parentFrame()?.url().includes('/ausgabe')));
    await fenster.getByRole('button', { name: 'Alles ausblenden' }).click();
    await bis(() => fenster.getByText('Nichts auf Sendung').isVisible());

    const einstellungen = JSON.parse(await fs.readFile(path.join(t.pfad, 'einstellungen.json'), 'utf8'));
    assert.equal(einstellungen.produktion, 'Beispiel-Produktion');

    await fenster.getByTitle('Produktion und Ausgabe').click();
    await fenster.getByRole('button', { name: 'Mehr zu Beispiel-Produktion' }).click();
    await fenster.getByRole('button', { name: 'Beispiel-Produktion löschen' }).click();
    const frage = fenster.getByRole('dialog', { name: 'Produktion „Beispiel-Produktion“ löschen?' });
    await frage.getByText('Papierkorb').waitFor();
    await frage.getByRole('button', { name: 'Löschen' }).click();
    await fenster.getByRole('dialog', { name: 'Neue Produktion' }).waitFor();
    await bis(async () => (await fs.readdir(path.join(t.pfad, 'Produktionen'))).every((n) => n === 'CLAUDE.md'), 15000);
    if (process.platform === 'linux') await fs.access(path.join(t.pfad, 'linux', 'Trash', 'files', 'Beispiel-Produktion', 'produktion.json'));
  } finally {
    await app.close();
    await t.weg();
  }
});
