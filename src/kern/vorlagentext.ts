// Eine Vorlage als ein einziger Text: die HTML-Seite, in der die Feldbeschreibung als
// <script type="application/json" id="vorlage"> steht. So lässt sie sich aus einem Chat kopieren und wieder einfügen.

import { EingabeFehler } from './fehler.ts';

export interface VorlagenText {
  /** Inhalt für index.html, ohne die Feldbeschreibung. */
  html: string;
  /** Inhalt für vorlage.json, null = im Text steht keine Feldbeschreibung. */
  beschreibung: string | null;
}

const BESCHREIBUNG = /[ \t]*<script\b(?=[^>]*\bid\s*=\s*["']?vorlage\b)[^>]*>([\s\S]*?)<\/script\s*>[ \t]*\r?\n?/i;

/** Nimmt auch eine ganze Chat-Antwort: Text und ``` um die Seite herum stören nicht. */
export function zerlegeText(text: string): VorlagenText {
  const start = text.search(/<!doctype\s+html|<html[\s>]/i);
  const schluss = text.toLowerCase().lastIndexOf('</html>');
  if (start < 0) throw new EingabeFehler('Im Text steht keine HTML-Seite. Kopiere die ganze Antwort von Claude, von <!DOCTYPE html> bis </html>.');
  if (schluss < start) throw new EingabeFehler('Die HTML-Seite ist nicht vollständig, am Ende fehlt </html>. Kopiere die ganze Antwort. Bricht sie ab, schreib Claude „Bitte weiter“.');
  const seite = text.slice(start, schluss + 7) + '\n';
  const m = BESCHREIBUNG.exec(seite);
  if (m) return { html: seite.replace(m[0], ''), beschreibung: m[1]!.trim() };
  // Steht die Beschreibung als eigener Block vor oder hinter der Seite, zählt sie auch.
  for (const rest of [text.slice(0, start), text.slice(schluss + 7)]) {
    const [a, e] = [rest.indexOf('{'), rest.lastIndexOf('}')];
    if (a >= 0 && e > a && /"(felder|ebene)"\s*:/.test(rest.slice(a, e))) return { html: seite, beschreibung: rest.slice(a, e + 1) };
  }
  return { html: seite, beschreibung: null };
}

/** Gegenstück zu zerlegeText: macht aus den zwei Dateien wieder einen Text. */
export function fuegeZusammen(html: string, beschreibung: string): string {
  // "</" kommt in JSON nur in Texten vor und darf den script-Block nicht beenden.
  const block = `<script type="application/json" id="vorlage">\n${beschreibung.trim().replaceAll('</', '<\\/')}\n</script>\n`;
  const kopf = /<head\b[^>]*>[ \t]*\r?\n?/i.exec(html) ?? /<html\b[^>]*>[ \t]*\r?\n?/i.exec(html) ?? /<!doctype[^>]*>[ \t]*\r?\n?/i.exec(html);
  const stelle = kopf ? kopf.index + kopf[0].length : 0;
  return html.slice(0, stelle) + block + html.slice(stelle);
}
