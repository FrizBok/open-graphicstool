// Erzeugt aus build/icon.svg die Programmsymbole für Windows und macOS und das Logo der Bedienoberfläche.
// Nur nötig, wenn sich das Symbol ändert: node scripts/icon.mjs
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const wurzel = path.resolve(import.meta.dirname, '..');
const svg = await fs.readFile(path.join(wurzel, 'build/icon.svg'), 'utf8');
// Wo das Symbol klein erscheint, füllt das Zeichen die Fläche stärker aus, sonst verschwimmen die Balken.
const svgKlein = svg.replace('<g id="zeichen">', '<g id="zeichen" transform="translate(579 579) scale(1.08) translate(-589 -576)">');

const browser = await chromium.launch();
const seite = await browser.newPage();

/** Zeichnet das Symbol; anteil ist die Breite des Symbols im Verhältnis zum Bild. */
async function zeichne(groesse, anteil = 1, quelle = groesse <= 32 ? svgKlein : svg) {
  const { png, rgba } = await seite.evaluate(
    async ({ quelle, groesse, anteil }) => {
      const bild = new Image();
      bild.src = 'data:image/svg+xml,' + encodeURIComponent(quelle);
      await bild.decode();
      const flaeche = Object.assign(document.createElement('canvas'), { width: groesse, height: groesse });
      const stift = flaeche.getContext('2d');
      const breite = groesse * anteil;
      stift.drawImage(bild, (groesse - breite) / 2, (groesse - breite) / 2, breite, breite);
      return { png: flaeche.toDataURL('image/png').split(',')[1], rgba: [...stift.getImageData(0, 0, groesse, groesse).data] };
    },
    { quelle, groesse, anteil },
  );
  return { groesse, png: Buffer.from(png, 'base64'), rgba };
}

/** Unkomprimierter Eintrag für .ico, den auch der Installer und ältere Programme lesen. */
function alsBitmap({ groesse, rgba }) {
  const maskenzeile = Math.ceil(groesse / 32) * 4;
  const daten = Buffer.alloc(40 + groesse * groesse * 4 + maskenzeile * groesse);
  daten.writeUInt32LE(40, 0);
  daten.writeInt32LE(groesse, 4);
  daten.writeInt32LE(groesse * 2, 8);
  daten.writeUInt16LE(1, 12);
  daten.writeUInt16LE(32, 14);
  for (let y = 0; y < groesse; y++) {
    for (let x = 0; x < groesse; x++) {
      const von = (y * groesse + x) * 4;
      const zeile = groesse - 1 - y;
      const nach = 40 + (zeile * groesse + x) * 4;
      daten.set([rgba[von + 2], rgba[von + 1], rgba[von], rgba[von + 3]], nach);
      if (rgba[von + 3] < 128) daten[40 + groesse * groesse * 4 + zeile * maskenzeile + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return daten;
}

function ico(bilder) {
  const kopf = Buffer.alloc(6 + bilder.length * 16);
  kopf.writeUInt16LE(1, 2);
  kopf.writeUInt16LE(bilder.length, 4);
  let stelle = kopf.length;
  const inhalte = bilder.map((bild, i) => {
    const inhalt = bild.groesse < 256 ? alsBitmap(bild) : bild.png;
    const an = 6 + i * 16;
    kopf[an] = kopf[an + 1] = bild.groesse % 256; // 0 steht für 256
    kopf.writeUInt16LE(1, an + 4);
    kopf.writeUInt16LE(32, an + 6);
    kopf.writeUInt32LE(inhalt.length, an + 8);
    kopf.writeUInt32LE(stelle, an + 12);
    stelle += inhalt.length;
    return inhalt;
  });
  return Buffer.concat([kopf, ...inhalte]);
}

function icns(bilder) {
  const teile = bilder.map(([art, { png }]) => {
    const kopf = Buffer.alloc(8);
    kopf.write(art, 'latin1');
    kopf.writeUInt32BE(png.length + 8, 4);
    return Buffer.concat([kopf, png]);
  });
  const kopf = Buffer.alloc(8);
  kopf.write('icns', 'latin1');
  kopf.writeUInt32BE(8 + teile.reduce((summe, t) => summe + t.length, 0), 4);
  return Buffer.concat([kopf, ...teile]);
}

const windows = [];
for (const groesse of [16, 20, 24, 32, 40, 48, 64, 128, 256]) windows.push(await zeichne(groesse));
await fs.writeFile(path.join(wurzel, 'build/icon.ico'), ico(windows));

// macOS erwartet um das Symbol herum freien Platz: 824 von 1024 Pixeln.
const mac = [];
for (const [art, groesse] of [['ic11', 32], ['ic12', 64], ['ic07', 128], ['ic13', 256], ['ic08', 256], ['ic14', 512], ['ic09', 512], ['ic10', 1024]]) {
  mac.push([art, await zeichne(groesse, 824 / 1024)]);
}
await fs.writeFile(path.join(wurzel, 'build/icon.icns'), icns(mac));

await fs.writeFile(path.join(wurzel, 'src/ui/logo.png'), (await zeichne(512, 1, svgKlein)).png);
await browser.close();
