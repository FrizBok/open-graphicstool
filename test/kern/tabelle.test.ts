import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { leseCsv, leseTabelle } from '../../src/kern/tabelle.ts';
import { baueZip, WURZEL } from './hilfen.ts';

test('Excel: Text, Uhrzeit, Datum, Zahl, mehrere Blätter, versteckte ausgelassen', async () => {
  const blaetter = await leseTabelle('Programm.xlsx', await fs.readFile(path.join(WURZEL, 'test', 'daten', 'programm.xlsx')));
  assert.deepEqual(blaetter, [
    {
      name: 'Programm & Co',
      zeilen: [
        ['Uhrzeit', 'Name', 'Klinik', 'Tag', 'Raum', 'Quote'],
        ['09:30', 'Dr. Anna Beispiel', 'Klinikum <Süd>', '18.06.2027', '3', '0,5'],
        ['13:05', 'Prof. Max Müller', '', '19.06.2027 08:15', '12', 'ja'],
      ],
    },
    { name: 'Zweites', zeilen: [['', 'x']] },
  ]);
});

test('Excel-Dateien mit Kürzeln vor den Elementen und Text direkt in der Zelle', async () => {
  const zip = baueZip({
    'xl/workbook.xml': '<x:workbook xmlns:x="a" xmlns:r="b"><x:sheets><x:sheet name="T" sheetId="1" r:id="rId1"/></x:sheets></x:workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="/xl/worksheets/s.xml"/></Relationships>',
    'xl/worksheets/s.xml': '<x:worksheet><x:sheetData><x:row r="1"><x:c r="A1" t="inlineStr"><x:is><x:r><x:t>Tee </x:t></x:r><x:r><x:t>&amp; Kaffee</x:t></x:r></x:is></x:c><x:c r="C1"/><x:c r="D1"><x:v>0.30000000000000004</x:v></x:c></x:row></x:sheetData></x:worksheet>',
  });
  assert.deepEqual(await leseTabelle('a.xlsx', zip), [{ name: 'T', zeilen: [['Tee & Kaffee', '', '', '0,3']] }]);
});

test('CSV: Trennzeichen, Anführungszeichen, Umbrüche, alte Windows-Kodierung', async () => {
  assert.deepEqual(leseCsv('a;"b;""c""\nd";e\r\n1,5;2;3'), [['a', 'b;"c"\nd', 'e'], ['1,5', '2', '3']]);
  assert.deepEqual(leseCsv('sep=|\na|b,c'), [['a', 'b,c']]);
  assert.deepEqual(leseCsv('a,b\n1,2'), [['a', 'b'], ['1', '2']]);
  const alt = Buffer.from('Name;Ort\r\nMüller;Fürth\r\n;\r\n', 'latin1');
  assert.deepEqual(await leseTabelle('x.csv', alt), [{ name: 'x', zeilen: [['Name', 'Ort'], ['Müller', 'Fürth']] }]);
  const utf16 = Buffer.from('\uFEFFName\tOrt\r\nMüller\tFürth', 'utf16le');
  assert.deepEqual((await leseTabelle('x.csv', utf16))[0]!.zeilen[1], ['Müller', 'Fürth']);
});

test('falsche Dateien geben verständliche Fehler', async () => {
  await assert.rejects(leseTabelle('a.xls', Buffer.from('x')), /als \.xlsx oder CSV/);
  await assert.rejects(leseTabelle('a.pdf', Buffer.from('x')), /Excel-Datei/);
  await assert.rejects(leseTabelle('a.xlsx', Buffer.from('x')), /keine lesbare ZIP/);
  await assert.rejects(leseTabelle('a.xlsx', baueZip({ 'a.txt': 'x' })), /keine lesbare Excel/);
});
