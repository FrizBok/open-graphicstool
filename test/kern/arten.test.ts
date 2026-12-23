import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { ARTEN } from '../../src/kern/arten.ts';
import { starteKern, type Kern } from '../../src/kern/server.ts';
import type { ArtInfo, Produktion } from '../../src/kern/typen.ts';
import { BEIGABEN, BEISPIELE, tempOrdner } from './hilfen.ts';

let t: Awaited<ReturnType<typeof tempOrdner>>;
let kern: Kern;
const basis = () => `http://127.0.0.1:${kern.port}`;
const HD = { breite: 1920, hoehe: 1080 };

before(async () => {
  t = await tempOrdner();
  kern = await starteKern({ produktionenOrdner: path.join(t.pfad, 'P'), oberflaecheOrdner: t.pfad, beispielOrdner: BEISPIELE, beigaben: BEIGABEN, port: 0, host: '127.0.0.1', version: 'test' });
});
after(async () => {
  await kern.stoppen();
  await t.weg();
});

async function anlegen(koerper: object): Promise<{ status: number; id: string; fehler?: string }> {
  const r = await fetch(`${basis()}/api/produktionen`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aufloesung: HD, ...koerper }) });
  return { status: r.status, ...((await r.json()) as { id: string; fehler?: string }) };
}
const lade = async (id: string) => (await (await fetch(`${basis()}/api/produktionen/${id}`)).json()) as Produktion;

test('die Auswahl nennt alle Arten, Sportarten in einer eigenen Gruppe', async () => {
  const arten = (await (await fetch(`${basis()}/api/arten`)).json()) as ArtInfo[];
  assert.deepEqual(arten.map((a) => a.id), ARTEN.map((a) => a.id));
  assert.deepEqual(arten.filter((a) => a.gruppe === 'Sport').map((a) => a.name), ['Fußball', 'Handball', 'Basketball', 'Eishockey', 'Volleyball', 'Darts']);
});

for (const art of ARTEN) {
  test(`${art.name}: Vorlagen ohne Fehler und Hinweise, Grafiken vorbereitet`, async () => {
    const { status, id } = await anlegen({ name: `Probe ${art.id}`, art: art.id });
    assert.equal(status, 201);
    const p = await lade(id);
    assert.deepEqual(p.ablaufFehler, []);
    assert.equal(p.vorlagen.length, art.teile.length);
    for (const v of p.vorlagen) assert.deepEqual([v.id, v.fehler, v.warnungen], [v.id, [], []]);
    assert.deepEqual(p.eintraege.map((e) => e.name), art.grafiken.map((g) => g.name));
    for (const v of p.vorlagen) {
      assert.ok(p.eintraege.some((e) => e.vorlage === v.id), `${v.id} ist nicht vorbereitet`);
      const html = await fs.readFile(path.join(t.pfad, 'P', id, 'vorlagen', v.id, 'index.html'), 'utf8');
      assert.doesNotMatch(html, /BASIS/);
      assert.match(html, /tabular-nums|JetBrains|Archivo/);
    }
  });
}

test('ohne Art bleibt es bei den Beispielvorlagen, eine unbekannte wird abgelehnt', async () => {
  const p = await lade((await anlegen({ name: 'Ohne Art' })).id);
  assert.equal(p.vorlagen.length, 3);
  const falsch = await anlegen({ name: 'Falsch', art: 'curling' });
  assert.equal(falsch.status, 400);
  assert.match(falsch.fehler ?? '', /Art von Produktion/);
  assert.ok(!(await fs.readdir(path.join(t.pfad, 'P'))).includes('falsch'));
});
