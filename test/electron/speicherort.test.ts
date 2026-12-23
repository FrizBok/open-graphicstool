// Speicherort im echten Programm: Standardordner wählen, je Produktion einen anderen, verschieben, Laufwerk fehlt.
import assert from 'node:assert/strict';
import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { bis } from '../e2e/hilfen.ts';
import { tempOrdner } from '../kern/hilfen.ts';
import { starteProgramm } from './hilfen.ts';

const BILDER = process.env.BILDER;

test('Speicherort wählen, verschieben und wiederfinden', async () => {
  const t = await tempOrdner();
  const p = (...teile: string[]) => path.join(t.pfad, ...teile);
  for (const o of ['Veranstaltungen', 'USB-Stick']) await fs.mkdir(p(o));
  const programm = await starteProgramm(t.pfad);
  const { app, bedienung: f } = programm;
  const bild = async (name: string) => BILDER && void (await f.screenshot({ path: path.join(BILDER, `${name}.png`) }));
  /** Beantwortet die nächste Frage nach einem Ordner, null = abgebrochen. */
  const antwort = (ordner: string | null) =>
    app.evaluate(({ dialog }, o) => {
      dialog.showOpenDialog = (async () => ({ canceled: !o, filePaths: o ? [o] : [] })) as never;
    }, ordner);
  try {
    await f.getByTitle('Produktion und Ausgabe').click();
    await f.getByRole('button', { name: 'Speicherort' }).click();
    await f.getByText(p('Produktionen'), { exact: true }).waitFor();
    await antwort(null);
    await f.getByRole('button', { name: 'Anderen Ordner wählen' }).click();
    await antwort(p('Veranstaltungen'));
    await f.getByRole('button', { name: 'Anderen Ordner wählen' }).click();
    await f.getByText(p('Veranstaltungen'), { exact: true }).waitFor();
    await f.getByRole('button', { name: 'Beispiel-Produktion in den Standardordner verschieben' }).waitFor();
    await bild('1-standardordner');
    await f.getByRole('button', { name: 'Beispiel-Produktion in den Standardordner verschieben' }).click();
    await f.getByText('„Beispiel-Produktion“ ist verschoben.').waitFor();
    assert.ok(existsSync(p('Veranstaltungen', 'Beispiel-Produktion', 'produktion.json')));
    assert.equal(existsSync(p('Produktionen', 'Beispiel-Produktion')), false);
    await bis(() => f.getByText('An anderen Orten').isHidden());

    // Eine neue Produktion an einem anderen Ort.
    await f.getByRole('navigation', { name: 'Themen' }).getByRole('button', { name: 'Produktion', exact: false }).first().click();
    await f.getByRole('button', { name: 'Neue Produktion' }).click();
    await f.getByLabel('Name der Produktion').fill('Stadtlauf');
    await antwort(p('USB-Stick'));
    await f.getByRole('button', { name: 'Anderen Ordner wählen' }).click();
    await f.getByText(p('USB-Stick'), { exact: true }).waitFor();
    await f.getByRole('button', { name: 'Anderen Ordner wählen' }).scrollIntoViewIfNeeded();
    await bild('2-neue-produktion');
    await f.getByRole('dialog', { name: 'Neue Produktion' }).getByRole('button', { name: 'Anlegen' }).click();
    await bis(() => existsSync(p('USB-Stick', 'Stadtlauf', 'produktion.json')));

    // Zurück zur ersten, dann wird der Stick abgezogen.
    await f.getByTitle('Produktion und Ausgabe').click();
    await f.getByText(p('USB-Stick'), { exact: true }).waitFor();
    await f.getByRole('button', { name: 'Beispiel-Produktion öffnen' }).click();
    await bis(async () => (await programm.api<{ produktion: { id: string } }>('GET', '/api/zustand')).produktion.id === 'Beispiel-Produktion');
    // Windows benennt keinen Ordner um, den das Programm beobachtet.
    if (process.platform !== 'win32') {
      await fs.rename(p('USB-Stick'), p('abgezogen'));
      await f.getByTitle('Produktion und Ausgabe').click();
      await f.getByText('Gerade nicht erreichbar').waitFor();
      await bild('3-nicht-erreichbar');
      await fs.rename(p('abgezogen'), p('USB-Stick'));
      await f.getByRole('button', { name: 'Schließen' }).click();
    }

    // Die offene verschieben: Danach ist sie wieder offen.
    await f.getByTitle('Produktion und Ausgabe').click();
    await f.getByRole('button', { name: 'Mehr zu Beispiel-Produktion' }).click();
    await f.getByRole('button', { name: 'Beispiel-Produktion verschieben' }).waitFor();
    await bild('4-menue');
    await f.getByRole('button', { name: 'Beispiel-Produktion verschieben' }).click();
    await bis(() => existsSync(p('USB-Stick', 'Beispiel-Produktion', 'produktion.json')));
    await f.getByRole('heading', { name: 'Beispiel-Produktion' }).waitFor();
    await f.getByText(p('USB-Stick'), { exact: true }).waitFor();
    assert.equal(await f.getByRole('dialog', { name: 'Neue Produktion' }).count(), 0);
  } finally {
    await app.close();
    await t.weg();
  }
});
