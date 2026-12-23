// Die Seite "Updates" im echten Programm, mit nachgebautem GitHub. Die Installation selbst prüft scripts/update-probe.mjs mit fertigen Programmdateien.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { bis } from '../e2e/hilfen.ts';
import { starteGithub, type Github } from '../kern/github.ts';
import { tempOrdner } from '../kern/hilfen.ts';
import type { UpdateStand } from '../../src/kern/typen.ts';
import { starteProgramm, type Programm } from './hilfen.ts';

let t: Awaited<ReturnType<typeof tempOrdner>>;
let github: Github;
let p: Programm;

before(async () => {
  t = await tempOrdner();
  github = await starteGithub();
  p = await starteProgramm(t.pfad, { GRAFIKTOOL_UPDATES: github.url });
});
after(async () => {
  await p?.app.close();
  await github?.stoppen();
  await t?.weg();
});

test('neue Version von selbst finden, auf Sendung gesperrt', async () => {
  const ui = p.bedienung;
  const { endung } = await p.api<UpdateStand>('GET', '/api/updates');
  github.setze(`Offline-Grafiktool-99.0.0-${endung}`, Buffer.alloc(200_000, 'x'));
  await ui.getByTitle('Produktion und Ausgabe').click();
  await ui.getByRole('button', { name: /^Updates/ }).click();
  const lizenzen = await ui.getByRole('link', { name: 'Lizenzen ansehen' }).evaluate((a: HTMLAnchorElement) => fetch(a.href).then((r) => r.text()));
  for (const name of ['preact', 'ws', 'qrcode-generator', 'koffi', '@companion-module/base']) assert.ok(lizenzen.includes(name), name);
  // Fünf Sekunden nach dem Start sucht das Programm von selbst.
  await ui.getByText('Kleine Fehler behoben').waitFor();
  const knopf = ui.getByRole('button', { name: 'Version 99.0.0 installieren' });
  assert.ok(await knopf.isEnabled());

  await p.api('POST', '/api/sendung/zeigen', { vorlage: 'bauchbinde' });
  await bis(() => knopf.isDisabled());
  await ui.getByText('Installieren geht erst, wenn nichts mehr auf Sendung ist.').waitFor();
  await p.api('POST', '/api/sendung/aus');

  // Aus dem Quelltext gestartet lädt und prüft das Programm die Datei, installiert sie aber nicht und läuft weiter.
  await bis(() => knopf.isEnabled());
  await knopf.click();
  await ui.getByRole('button', { name: 'Installieren', exact: true }).click();
  await ui.getByRole('alert').filter({ hasText: 'Beim Start aus dem Quelltext' }).waitFor();
  assert.equal((await p.api<UpdateStand>('GET', '/api/updates')).phase, 'bereit');

  await ui.getByRole('button', { name: 'Schließen' }).click();
  await ui.getByRole('button', { name: 'Version 99.0.0 ist da' }).waitFor();
});
