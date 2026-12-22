import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { Produktionen, schreibeSicher } from '../../src/kern/produktionen.ts';
import { BEISPIELE, schreibeVorlage, tempOrdner } from './hilfen.ts';

test('die Beispielvorlagen sind fehler- und warnungsfrei', async () => {
  const t = await tempOrdner();
  try {
    const p = new Produktionen(t.pfad);
    const id = await p.anlegen('Test', { breite: 1920, hoehe: 1080 }, BEISPIELE);
    const vorlagen = await p.vorlagen(id);
    assert.deepEqual(vorlagen.map((v) => v.id).sort(), ['bauchbinde', 'spielstand', 'vollbild-titel']);
    for (const v of vorlagen) {
      assert.deepEqual(v.fehler, [], v.id);
      assert.deepEqual(v.warnungen, [], v.id);
      assert.ok(v.vorlage, v.id);
      for (const f of v.vorlage.felder) assert.ok(f.label, `${v.id}.${f.id} hat ein Label`);
    }
  } finally {
    await t.weg();
  }
});

test('Produktionen anlegen, auflisten, ändern', async () => {
  const t = await tempOrdner();
  try {
    const p = new Produktionen(t.pfad);
    assert.deepEqual(await p.liste(), []);
    const a = await p.anlegen('Medizintagung März', { breite: 3840, hoehe: 2160 });
    const b = await p.anlegen('Medizintagung März', { breite: 1080, hoehe: 1920 });
    assert.equal(a, 'Medizintagung-Maerz');
    assert.equal(b, 'Medizintagung-Maerz-2', 'gleicher Name bekommt eine Nummer');
    const liste = await p.liste();
    assert.equal(liste.length, 2);
    assert.deepEqual(liste[0]?.aufloesung, { breite: 3840, hoehe: 2160 });

    // Zusätzliche Einträge in produktion.json bleiben beim Ändern erhalten.
    const datei = path.join(t.pfad, a, 'produktion.json');
    const inhalt = JSON.parse(await fs.readFile(datei, 'utf8'));
    await fs.writeFile(datei, JSON.stringify({ ...inhalt, farben: { akzent: '#f00' } }));
    await p.aendern(a, { name: 'Neu', aufloesung: { breite: 1280, hoehe: 720 } });
    const neu = JSON.parse(await fs.readFile(datei, 'utf8'));
    assert.deepEqual(neu, { format: 1, name: 'Neu', aufloesung: { breite: 1280, hoehe: 720 }, farben: { akzent: '#f00' } });

    await assert.rejects(p.anlegen('  ', { breite: 1920, hoehe: 1080 }), /Namen/);
    await assert.rejects(p.anlegen('X', { breite: 0, hoehe: 1080 }), /ganze Zahl/);
    await assert.rejects(p.aendern(a, { aufloesung: { breite: 99999, hoehe: 1 } }), /ganze Zahl/);
    await assert.rejects(p.aendern('gibts-nicht', { name: 'x' }), /gibt es nicht/);
    await assert.rejects(p.lade('../ausbruch'), /gibt es nicht/);
    assert.throws(() => p.pfad('../ausbruch'), /Ungültiger Name/);
  } finally {
    await t.weg();
  }
});

test('kaputte Dateien führen zu Meldungen statt Abstürzen', async () => {
  const t = await tempOrdner();
  try {
    const p = new Produktionen(t.pfad);
    const id = await p.anlegen('P', { breite: 1920, hoehe: 1080 });
    const vorlagen = path.join(t.pfad, id, 'vorlagen');
    await schreibeVorlage(vorlagen, 'ohne-html', { name: 'X' }, '');
    await schreibeVorlage(vorlagen, 'kaputtes-json', '{ "name": "x", }');
    await fs.mkdir(path.join(vorlagen, 'leer'));
    await schreibeVorlage(vorlagen, 'mit-internet', { format: 1, name: 'Netz', ebene: 1, aufloesung: { breite: 1920, hoehe: 1080 }, felder: [] }, '<link rel="stylesheet" href="https://fonts.googleapis.com/x">');
    await fs.mkdir(path.join(vorlagen, '.versteckt'));

    const liste = await p.vorlagen(id);
    const nach = Object.fromEntries(liste.map((v) => [v.id, v]));
    assert.equal(liste.length, 4, 'versteckte Ordner werden übersprungen');
    assert.match(nach['ohne-html']!.fehler.join(), /index\.html/);
    assert.equal(nach['ohne-html']!.vorlage, null);
    assert.match(nach['kaputtes-json']!.fehler.join(), /kein gültiges JSON \(Zeile 1/);
    assert.match(nach['leer']!.fehler.join(), /vorlage\.json/);
    assert.ok(nach['mit-internet']!.vorlage, 'Warnungen machen die Vorlage nicht unbenutzbar');
    assert.match(nach['mit-internet']!.warnungen.join(), /Internet/);

    await fs.writeFile(path.join(t.pfad, id, 'produktion.json'), '{ kaputt');
    const k = await p.kurz(id);
    assert.equal(k.name, id);
    assert.deepEqual(k.aufloesung, { breite: 1920, hoehe: 1080 });
    assert.match(k.fehler.join(), /kein gültiges JSON/);
  } finally {
    await t.weg();
  }
});

test('Medien: nur Bilder, auch in Unterordnern', async () => {
  const t = await tempOrdner();
  try {
    const p = new Produktionen(t.pfad);
    const id = await p.anlegen('P', { breite: 1920, hoehe: 1080 });
    const m = path.join(t.pfad, id, 'medien');
    await fs.mkdir(path.join(m, 'logos'), { recursive: true });
    for (const d of ['b.png', 'a.JPG', 'notiz.txt', 'logos/x.svg', '.DS_Store']) await fs.writeFile(path.join(m, d), '');
    assert.deepEqual(await p.medien(id), ['a.JPG', 'b.png', 'logos/x.svg']);
  } finally {
    await t.weg();
  }
});

test('Speichern wartet, wenn ein anderes Programm die Datei kurz festhält, wie unter Windows der Virenscanner', async (k) => {
  const t = await tempOrdner();
  try {
    const datei = path.join(t.pfad, 'einstellungen.json');
    await schreibeSicher(datei, 'alt');
    const echt = fs.rename.bind(fs);
    let gesperrt = 2;
    const sperre = k.mock.method(fs, 'rename', async (von: string, nach: string) => {
      if (gesperrt-- > 0) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
      return echt(von, nach);
    });
    await schreibeSicher(datei, 'neu');
    assert.equal(await fs.readFile(datei, 'utf8'), 'neu');
    assert.equal(sperre.mock.callCount(), 3);

    // Andere Fehler kommen sofort an, und es bleibt nichts liegen.
    sperre.mock.mockImplementation(async () => {
      throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
    });
    await assert.rejects(schreibeSicher(datei, 'zu viel'), /ENOSPC/);
    assert.deepEqual(await fs.readdir(t.pfad), ['einstellungen.json']);
    assert.equal(await fs.readFile(datei, 'utf8'), 'neu');
  } finally {
    await t.weg();
  }
});
