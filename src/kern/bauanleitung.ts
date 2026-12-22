// Texte, mit denen Claude Vorlagen baut: die Bauanleitung zum Kopieren und die CLAUDE.md im Ordner der Produktionen.
// Quelle für beide ist docs/vorlagenformat.md.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { schreibeSicher } from './produktionen.ts';
import type { Produktion } from './typen.ts';

/** Verweise auf andere Dateien des Repos helfen Claude hier nicht. */
const ohneVerweise = (md: string) => md.replace(/\[([^\]]*)\]\((?!https?:)[^)]*\)/g, '$1');
/** Das Format als Unterkapitel. */
const alsKapitel = (md: string) => ohneVerweise(md).replace(/^(#+ )/gm, '#$1');

function ueberblick(p: Produktion): string {
  const vorlagen = p.vorlagen.flatMap((v) => (v.vorlage ? [v.vorlage] : []));
  const farben = [...new Set(vorlagen.flatMap((v) => v.felder.filter((f) => f.typ === 'farbe').map((f) => String(f.beispiel))))];
  return [
    `- Veranstaltung: ${p.name}`,
    `- Auflösung: ${p.aufloesung.breite} × ${p.aufloesung.hoehe}. Dieses Maß gehört in "aufloesung" und in die Größe von html und body.`,
    ...(vorlagen.length ? [`- Diese Vorlagen gibt es schon: ${vorlagen.map((v) => `${v.name} (Ebene ${v.ebene})`).join(', ')}. Eine neue Vorlage braucht einen anderen Namen.`] : []),
    ...(farben.length ? [`- Bisher benutzte Farben: ${farben.join(', ')}`] : []),
    ...(p.listen.length ? [`- Listen mit Logos: ${p.listen.map((l) => `"${l.id}" (${l.name})`).join(', ')}`] : []),
  ].join('\n');
}

const REGELN = `- Antworte mit **einer einzigen, vollständigen HTML-Datei** in einem Codeblock, von \`<!DOCTYPE html>\` bis \`</html>\`. Nichts auslassen oder abkürzen.
- Der Inhalt von \`vorlage.json\` steht in dieser Datei direkt nach \`<head>\` als \`<script type="application/json" id="vorlage">{ … }</script>\`. Das Grafiktool macht daraus selbst die zwei Dateien, die unten beschrieben sind.
- CSS und JavaScript gehören mit in die Datei. Bilder und Logos sind Felder vom Typ \`bild\` oder \`liste\`, keine eigenen Dateien. Formen und Symbole als SVG direkt in die Seite.
- Schriften: \`<link rel="stylesheet" href="schrift/schrift.css">\` liefert \`Archivo\` (Stärke 100 bis 900, dazu \`font-stretch\` 62 % bis 125 %) und \`JetBrains Mono\` (100 bis 800). Das Grafiktool legt die Dateien dazu. Andere Schriften gibt es nicht.
- Alles, was sich ändern kann, ist ein Feld: Namen, Titel, Uhrzeiten, Farben, Bilder. Sind Textfelder leer, verschwindet auch ihre Fläche.
- Lange Texte dürfen nicht aus dem Bild laufen: Schrift verkleinern oder umbrechen.
- Gut lesbar auf dem Handy: bei 1920 × 1080 kein Text unter 28 px, Namen ab 44 px. Text über dem Kamerabild braucht eine fast deckende Fläche, weil das Bild dahinter hell oder dunkel sein kann. \`backdrop-filter\` wirkt nicht auf das Kamerabild.
- Der Browser in OBS kann alt sein: kein \`color-mix()\`, \`oklch()\`, \`:has()\`, keine Container Queries, kein verschachteltes CSS.
- Ein Vollbild hat seinen Hintergrund in einem eigenen Element, das mit ein- und ausblendet, nicht auf \`body\`.`;

/** Der Text hinter "Bauanleitung kopieren". Mit `vorhandene` geht es darum, eine Vorlage zu ändern. */
export function bauanleitung(formatMd: string, p: Produktion, vorhandene?: { name: string; text: string }): string {
  const auftrag = vorhandene
    ? `Ändere die Vorlage „${vorhandene.name}“ für mein Grafiktool. Sie steht ganz unten. Was sich ändern soll, schreibe ich unter diesen Text. Behalte \`name\` und die \`id\` der Felder bei, damit meine ausgefüllten Texte weiter passen.`
    : 'Baue mir eine Vorlage für mein Grafiktool. Es blendet Grafiken in einen Livestream ein und läuft ohne Internet. Was ich brauche, schreibe ich unter diesen Text. Fehlt etwas Wichtiges, frag nach, sonst entscheide selbst.';
  return `${auftrag}

# So antwortest du

${REGELN}

# Meine Produktion

${ueberblick(p)}

# Das Format

${alsKapitel(formatMd).trim()}
${vorhandene ? `\n# Die Vorlage „${vorhandene.name}“\n\n\`\`\`html\n${vorhandene.text.trim()}\n\`\`\`\n` : ''}
# Mein Wunsch

`;
}

const KENNZEICHEN = '<!-- Diese Datei schreibt das Offline-Grafiktool bei jedem Start neu. Eigene Hinweise gehören in CLAUDE.local.md. -->';

export function claudeMd(formatMd: string): string {
  return `${KENNZEICHEN}

# Vorlagen für das Offline-Grafiktool

In diesem Ordner liegt je Produktion (Veranstaltung) ein Unterordner. Das Grafiktool blendet daraus Grafiken in Livestreams ein. Es läuft ohne Internet. Neue und geänderte Vorlagen erkennt es von selbst und zeigt sie sofort im Bereich „Vorlagen“.

\`\`\`
<Produktion>/
  produktion.json     Name und Auflösung der Produktion
  vorlagen/<name>/    je Grafik ein Ordner mit vorlage.json und index.html
  medien/             Logos und Bilder für Felder vom Typ "bild"
  listen/             Listen, zum Beispiel sponsoren.json
  ablauf.json         ausgefüllte Grafiken des Benutzers
\`\`\`

## Regeln für die Arbeit in diesem Ordner

- Lies zuerst \`produktion.json\`: Für ihre Auflösung wird gestaltet. Ist nicht klar, für welche Produktion die Grafik ist, frag nach.
- Neue Vorlage: neuer Ordner in \`vorlagen/\`, Name klein, ohne Umlaute und Leerzeichen. Zuerst \`index.html\` und alle weiteren Dateien schreiben, \`vorlage.json\` zuletzt.
- Vorhandene Vorlage ändern: Ordnername und \`id\` der Felder beibehalten, sonst passen ausgefüllte Texte nicht mehr. Die Grafik kann gerade auf Sendung sein.
- \`ablauf.json\` und \`listen/\` gehören dem Benutzer. Nur ändern, wenn er das ausdrücklich möchte.
- Schrift: Den Ordner \`schrift/\` aus einer vorhandenen Vorlage in die neue kopieren (Archivo und JetBrains Mono), oder die gewünschte Schrift als WOFF2 mit eigener \`schrift.css\` in den Vorlagenordner legen.
- Alles, was sich ändern kann, ist ein Feld. Lange und leere Texte müssen gut aussehen.

${alsKapitel(formatMd).trim()}
`;
}

/** Legt die CLAUDE.md an oder bringt sie auf den neuesten Stand. Eine Datei, die jemand selbst geschrieben hat, bleibt unberührt. */
export async function schreibeClaudeMd(ordner: string, formatMd: string): Promise<void> {
  const datei = path.join(ordner, 'CLAUDE.md');
  const alt = await fs.readFile(datei, 'utf8').catch(() => null);
  const neu = claudeMd(formatMd);
  if (alt === neu || (alt !== null && !alt.startsWith(KENNZEICHEN))) return;
  await schreibeSicher(datei, neu);
}
