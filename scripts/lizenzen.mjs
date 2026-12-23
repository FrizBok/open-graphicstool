// Sammelt die Lizenztexte aller Bibliotheken, die im Programm stecken. MIT und die anderen freien Lizenzen verlangen sie bei der Weitergabe.
// Electron und Chromium legt electron-builder selbst daneben, die Schriften haben ihre OFL-Datei im selben Ordner.
import { promises as fs } from 'node:fs';
import path from 'node:path';

const MIT = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;

/** Pakete ohne eigene Lizenzdatei. Der Vermerk steht im Kopf ihres Quelltexts. */
const OHNE_DATEI = {
  'qrcode-generator': `The MIT License (MIT)\n\nCopyright (c) 2009 Kazuhiko Arase\n\n${MIT}`,
};

/**
 * @param {string} wurzel Ordner des Repos
 * @param {string[]} quellen Eingebundene Dateien aus den Metadaten von esbuild, relativ zu `wurzel`
 * @param {string[]} dazu Pakete, die als eigener Ordner mitgeliefert werden
 */
export async function lizenzen(wurzel, quellen, dazu) {
  const pakete = new Set(dazu);
  for (const q of quellen) {
    const name = /.*node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(q.replaceAll('\\', '/'))?.[1];
    if (name) pakete.add(name);
  }
  const teile = [];
  for (const name of [...pakete].sort()) {
    const ordner = path.join(wurzel, 'node_modules', name);
    const { version } = JSON.parse(await fs.readFile(path.join(ordner, 'package.json'), 'utf8'));
    const datei = (await fs.readdir(ordner)).find((n) => /^licen[cs]e(\.|$)/i.test(n));
    const text = datei ? await fs.readFile(path.join(ordner, datei), 'utf8') : OHNE_DATEI[name];
    if (!text) throw new Error(`Für ${name} fehlt der Lizenztext. Trag ihn in scripts/lizenzen.mjs ein.`);
    teile.push(`${name} ${version}\n\n${text.trim()}`);
  }
  teile.push(`Companion-Modul zum Herunterladen\n\n${(await fs.readFile(path.join(wurzel, 'companion-modul/LICENSE'), 'utf8')).trim()}`);
  return `Bibliotheken im Offline-Grafiktool und ihre Lizenzen\n\n${teile.join(`\n\n${'-'.repeat(72)}\n\n`)}\n`.replaceAll('\r\n', '\n');
}
