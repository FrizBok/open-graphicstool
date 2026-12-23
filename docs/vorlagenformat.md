# Vorlagenformat (Version 1)

Eine Vorlage ist ein Ordner im Unterordner `vorlagen/` einer Produktion. Er enthält mindestens zwei Dateien:

```
vorlagen/
  bauchbinde-referent/      Ordnername = Kennung der Vorlage (keine / \ : * ? " < > |, nicht mit . beginnen)
    vorlage.json            Feldbeschreibung
    index.html              die Grafik
    ...                     Schriften, Bilder, Videos, Skripte – alles mit relativen Pfaden
```

Die drei Beispielvorlagen in [`vorlagen-beispiele/`](../vorlagen-beispiele) halten sich an alles, was hier steht.

## vorlage.json

```json
{
  "format": 1,
  "name": "Bauchbinde Referent",
  "beschreibung": "Name, Titel und Klinik unten links.",
  "ebene": 2,
  "aufloesung": { "breite": 1920, "hoehe": 1080 },
  "anpassbar": false,
  "ausblendDauer": 600,
  "felder": [
    { "id": "name", "typ": "text", "label": "Name", "beispiel": "Dr. Anna Beispiel" },
    { "id": "klinik", "typ": "text", "label": "Klinik", "beispiel": "Klinikum Musterstadt" }
  ]
}
```

| Eintrag | Pflicht | Bedeutung |
|---|---|---|
| `format` | ja (sonst Warnung) | Immer `1`. |
| `name` | ja | Name in der Bedienoberfläche. |
| `beschreibung` | nein | Kurzer Hinweis unter dem Namen. |
| `ebene` | nein, Standard 1 | Ebene 1 bis 20, auf der die Vorlage normalerweise erscheint. Höhere Ebenen liegen oben. Üblich: Spielstand 1, Bauchbinde 2, Vollbild 3. |
| `aufloesung` | nein, Standard 1920 × 1080 | Maß, für das die Seite gestaltet ist. Das Tool skaliert sie auf die Auflösung der Produktion. |
| `anpassbar` | nein, Standard `false` | `true`, wenn die Seite sich selbst an jede Fenstergröße anpasst. Dann wird sie nicht skaliert, sondern bekommt die Größe der Produktion. |
| `ausblendDauer` | nein, Standard 800 | Wie viele Millisekunden `stop()` braucht. Erst danach wird die Seite entfernt, und eine neue Grafik auf derselben Ebene blendet ein. |
| `standzeit` | nein | Vorschlag für neue Grafiken: Sekunden, nach denen sie von selbst ausblenden. Ohne Angabe bleiben sie stehen. |
| `felder` | nein | Liste der austauschbaren Inhalte. |

### Felder

| Eintrag | Bedeutung |
|---|---|
| `id` | Kennung, kommt als Schlüssel in `update()` an. Buchstaben ohne Umlaute, Ziffern, `_`, `-`, am Anfang ein Buchstabe. |
| `typ` | Einer der Typen unten. |
| `label` | Beschriftung im Formular. Ohne `label` steht dort die `id`. |
| `gruppe` | Freiwillig. Überschrift, unter der das Formular das Feld einsortiert, zum Beispiel `"Gestaltung"` für Farben und Logo. Gruppen lassen sich aufklappen. Ab etwa sieben Feldern jedes Feld einer Gruppe zuordnen, zum Beispiel `"Titel"`, `"Countdown"`, `"Sponsoren"`, `"Gestaltung"`. Die erste ist offen. Fehlen die Angaben, sortiert das Programm nach Feldtyp und Beschriftung. |
| `wenn` | Freiwillig. `{ "feld": "anzeige", "wert": "countdown" }` zeigt das Feld im Formular nur, solange das andere Feld diesen Wert hat. Mehrere Werte als Liste: `"wert": ["beides", "countdown"]`. Für Felder, die sonst nichts bewirken. In `update()` kommt der Wert trotzdem an. |
| `gemeinsam` | Freiwillig, nicht bei `uhr`, `spieluhr` und `darts`. Felder mit demselben Namen, zum Beispiel `"spendenstand"`, haben in der ganzen Produktion denselben Inhalt: Einmal geändert, ändert er sich in allen Grafiken. |
| `beispiel` | Wert, mit dem das Formular startet. Bei Zahl, Farbe, Auswahl, Uhr und Liste auch der Standardwert, wenn ein Befehl das Feld nicht mitschickt. |

| Typ | Wert in `update()` | Zusätzliche Einträge |
|---|---|---|
| `text` | Text, einzeilig | |
| `mehrzeilig` | Text mit Zeilenumbrüchen `\n` | |
| `zahl` | Zahl | `min`, `max`, `schritt`, `knoepfe`, `dabeiNull` (alle freiwillig) |
| `farbe` | `#rrggbb` | |
| `auswahl` | der `wert` der gewählten Option | `optionen`: `["links", "rechts"]` oder `[{ "wert": "links", "label": "Linksbündig" }]` |
| `bild` | fertige Adresse des Bildes (zum Beispiel `/p/Produktion/medien/logo.png`) oder leer | Das Formular bietet die Bilder aus dem Ordner `medien/` der Produktion an. |
| `uhr` | Objekt mit dem Stand des Countdowns, siehe unten | `beispiel`: `"09:00"` (bis zu dieser Uhrzeit) oder `900` (Dauer in Sekunden) |
| `spieluhr` | Objekt mit dem Stand der Spieluhr, siehe unten | `richtung`, `abschnitte`, `nachspielzeit`, `strafen`, `auszeit`, `teams`, `dabeiNull`. `beispiel`: Länge eines Abschnitts in Sekunden |
| `darts` | Objekt mit Rest, Legs und Sätzen, siehe unten | `spieler`: die `id`s der beiden Namensfelder. `beispiel`: `501` |
| `liste` | Array mit den aktiven Einträgen einer Liste der Produktion, siehe unten | `beispiel`: Kennung der Liste, zum Beispiel `"sponsoren"`. `videos: true` spielt Videos und Bilder nacheinander ab |

### Schnellknöpfe für Zahlen (`knoepfe`)

Ein Feld vom Typ `zahl` kann im Bereich „Live“ zwei Knöpfe bekommen, zum Beispiel für Tore oder den nächsten Punkt im Tagesablauf:

```json
{ "id": "aktiv", "typ": "zahl", "label": "Punkt", "min": 0, "schritt": 1, "beispiel": 1,
  "knoepfe": { "minus": "Voriger Punkt", "plus": "Nächster Punkt" },
  "wenn": { "feld": "markierung", "wert": "hand" } }
```

Ein Druck ändert die Zahl um `schritt`, höchstens bis `min` und `max`, und kommt sofort als `update()` an. Der Wert bleibt bei der vorbereiteten Grafik gespeichert, auch nach dem Ausblenden. Mit `wenn` erscheinen das Feld und seine Knöpfe nur, solange das andere Feld diesen Wert hat. Kurze Texte wählen, unter 20 Zeichen.

`"dabeiNull": ["heimPunkte", "gastPunkte"]` stellt beim Plus-Knopf die genannten Zahlen auf 0, zum Beispiel die Punkte, wenn ein Satz gewonnen ist.

### Countdown (`uhr`)

In `update()` kommt ein Objekt an:

```json
{ "modus": "dauer", "uhrzeit": "", "laeuft": true, "ziel": 1813308300000, "rest": 900, "dauer": 900 }
```

| Eintrag | Bedeutung |
|---|---|
| `modus` | `"uhrzeit"` (bis zu einer Uhrzeit) oder `"dauer"` (per Knopf gestartet). |
| `uhrzeit` | Eingestellte Uhrzeit `"09:00"` oder leer. |
| `laeuft` | `true`, wenn der Countdown läuft. |
| `ziel` | Ende des Countdowns in Millisekunden, passend zu `Date.now()` in dieser Seite, auch wenn die Uhr des Ausgabe-PCs falsch geht. `null`, wenn er nicht läuft. |
| `rest` | Restzeit in Sekunden, wenn er nicht läuft. |
| `dauer` | Eingestellte Dauer in Sekunden. |

Anzeige: `const sekunden = Math.max(0, zeit.laeuft ? (zeit.ziel - Date.now()) / 1000 : zeit.rest);`, mehrmals pro Sekunde neu gerechnet. Jeder Knopfdruck kommt als normales `update()`. Keine Uhrzeit eingestellt: `laeuft` ist `false`, `rest` ist 0.

### Spieluhr (`spieluhr`)

Eine Uhr für Sport, im Bereich „Live“ mit Knöpfen für Start, Stopp, Zeit stellen, nächsten Abschnitt und, wenn eingeschaltet, Nachspielzeit, Zeitstrafen und Auszeit. Sie läuft weiter, auch wenn die Grafik nicht zu sehen ist.

```json
{ "id": "zeit", "typ": "spieluhr", "label": "Minuten je Halbzeit", "beispiel": 1800,
  "richtung": "auf", "abschnitte": ["1. HZ", "2. HZ", { "name": "Verlängerung", "dauer": 300 }],
  "nachspielzeit": false, "strafen": [120], "auszeit": 60, "teams": ["heim", "gast"], "dabeiNull": ["heimFouls", "gastFouls"] }
```

| Eintrag | Bedeutung |
|---|---|
| `richtung` | `"auf"` zählt über alle Abschnitte hoch, `"ab"` in jedem Abschnitt herunter. |
| `abschnitte` | Namen der Abschnitte. Mit `dauer` in Sekunden, wenn einer anders lang ist. |
| `nachspielzeit` | `true`: Die Uhr läuft nach dem Ende weiter. Sonst bleibt sie dort stehen. |
| `strafen`, `auszeit` | Dauer der Zeitstrafen (Liste) und der Auszeit in Sekunden. Ohne Angabe gibt es keine Knöpfe dafür. |
| `teams` | `id`s der beiden Felder mit den Teamnamen, für die Beschriftung der Knöpfe. |
| `dabeiNull` | Zahlen, die im nächsten Abschnitt wieder bei 0 anfangen, zum Beispiel Teamfouls. |

In `update()` kommt ein Objekt an. `start` und das Ende der Auszeit sind Millisekunden passend zu `Date.now()`, alles andere Sekunden:

```json
{ "laeuft": true, "start": 1813308300000, "stand": 0, "dauer": 1800, "vorher": 1800, "richtung": "auf", "nachspielzeit": false,
  "abschnitt": "2. HZ", "nummer": 2, "nachspiel": 0, "strafen": [{ "team": 0, "ende": 2100 }], "auszeit": { "team": 1, "ende": 1813308360000 } }
```

`vorher` ist die Länge aller Abschnitte davor, `nachspiel` die angezeigte Nachspielzeit in Minuten, `team` 0 oder 1, `auszeit` ohne Auszeit `null`. Mehrmals pro Sekunde neu rechnen:

```js
let s = Math.max(0, zeit.laeuft ? (Date.now() - zeit.start) / 1000 : zeit.stand);
if (!zeit.nachspielzeit) s = Math.min(s, zeit.dauer);
const sekunden = zeit.richtung === 'ab' ? Math.ceil(Math.max(0, zeit.dauer - s)) : Math.floor(zeit.vorher + Math.min(s, zeit.dauer));
const ueber = Math.floor(s - zeit.dauer);                          // größer 0: Nachspielzeit läuft
const strafRest = (x) => Math.ceil(x.ende - zeit.vorher - Math.min(s, zeit.dauer)); // höchstens 0: vorbei
```

### Darts (`darts`)

```json
{ "id": "spiel", "typ": "darts", "label": "Darts", "spieler": ["name1", "name2"], "beispiel": 501 }
```

Im Bereich „Live“ tippt man die Punkte einer Aufnahme ein. Rest, Legs, Sätze und wer wirft, rechnet das Programm. In `update()` kommt an:

```json
{ "punkte": 501, "legsProSatz": 3, "spieler": [{ "rest": 170, "legs": 2, "saetze": 1 }, { "rest": 281, "legs": 1, "saetze": 0 }], "dran": 0, "anwurf": 0, "letzter": 60 }
```

`dran` und `anwurf` sind 0 oder 1, `letzter` sind die Punkte der letzten Aufnahme oder `null`. Bei `legsProSatz` 0 wird ohne Sätze gespielt.

### Listen (`liste`)

Listen liegen in `listen/<kennung>.json` der Produktion und gelten für alle Vorlagen gemeinsam, zum Beispiel die Sponsoren:

```json
{ "format": 1, "name": "Sponsoren", "eintraege": [
  { "id": "a1", "name": "Firma", "text": "Hauptsponsor", "bild": "sponsoren/firma.png", "aktiv": true }
] }
```

`bild` ist ein Pfad im Ordner `medien/`. In `update()` kommen nur die aktiven Einträge an, in der Reihenfolge der Liste und mit fertiger Bildadresse: `[{ "id": "a1", "name": "Firma", "text": "Hauptsponsor", "bild": "/p/…/firma.png" }]`. Ändert jemand die Liste, während die Grafik zu sehen ist, kommt ein neues `update()`. Die Vorlage muss mit einer leeren Liste und mit Einträgen ohne Bild zurechtkommen.

**Videos und Bilder nacheinander (`"videos": true`):** In so eine Liste lassen sich auch Videos laden, zum Beispiel Werbung für die Pause. Welcher Eintrag läuft, entscheidet das Programm, damit alle Ausgaben gleich sind. Höchstens ein Feld je Vorlage.

- Jeder Eintrag hat zusätzlich `video`, eine fertige Adresse oder leer. Einträge, deren Datei fehlt oder nicht abspielbar ist, kommen nicht an.
- `daten.spot` sagt, was läuft: `{ "id": "a1", "start": 1790000000000, "dauer": 20000 }`. `start` ist der Beginn in Millisekunden seit 1970 und kann kurz in der Zukunft liegen, die Stelle im Video ist `Date.now() - start`. Beim nächsten Eintrag kommt ein neues `update()`. `null` heißt Vorschaubild oder leere Liste, dann ein Standbild des ersten Eintrags zeigen.
- Ein Bild steht so viele Sekunden, wie im Feld `sekunden` (Typ `zahl`) steht, sonst 8. Mit einem Feld `lautstaerke` (Typ `zahl`, 0 bis 100) gibt es in „Live“ einen Regler, die Vorlage setzt damit `video.volume`. Ob der Ton überhaupt zu hören ist, regelt das Programm.
- Der Knopf „Nächste Werbung“ ruft nicht `next()` auf, sondern schaltet `daten.spot` weiter.

## index.html

Die Seite stellt diese Funktionen auf `window` bereit. Das entspricht der üblichen Konvention für HTML-Grafiken aus CasparCG und SPX-GC.

| Funktion | Pflicht | Aufgabe |
|---|---|---|
| `update(daten)` | ja | Inhalte setzen. `daten` ist ein JSON-Text mit allen Feldern, zum Beispiel `'{"name":"Anna","klinik":"…"}'`. Wird auch aufgerufen, während die Grafik zu sehen ist: Dann nur den Inhalt tauschen, **ohne** neue Einblendanimation. |
| `play()` | ja | Einblenden mit Animation. Wird immer nach dem ersten `update()` aufgerufen. |
| `stop()` | ja | Ausblenden mit Animation. Danach bleibt die Seite noch `ausblendDauer` Millisekunden stehen. |
| `next()` | nein | Bei mehrstufigen Grafiken einen Schritt weiter, zum Beispiel den nächsten Punkt zeigen. |
| `sofort()` | nein, empfohlen | Wie `play()`, aber ohne Animation, sofort im stehenden Zustand. Wird benutzt, wenn OBS die Ausgabe neu lädt, während die Grafik auf Sendung ist. Ohne `sofort()` blendet die Grafik in diesem Fall noch einmal ein. |

Ablauf beim Einblenden: Seite laden → `update(daten)` → `play()`. Ablauf nach dem Neuladen der Ausgabe: Seite laden → `update(daten)` → `sofort()` (oder `play()`) → `next()` so oft wie vorher gedrückt.

Die Seite startet unsichtbar. Erst `play()` oder `sofort()` machen sie sichtbar.

## Regeln, die das Tool prüft

Beim Einlesen prüft das Tool jede Vorlage. **Fehler** machen sie unbenutzbar, **Hinweise** nicht. Die Meldungen lassen sich kopieren und an Claude zurückgeben.

- Nichts aus dem Internet laden: keine Schriften von Google Fonts, keine Skripte von CDNs. Alles gehört in den Vorlagenordner und wird mit relativem Pfad eingebunden (`schrift/schrift.css`, nicht `/schrift/…` oder `https://…`). Das Tool warnt bei Adressen mit `http://`, `https://` oder `//`.
- Bewegung nur mit `transform` (zum Beispiel `transform: translateX(-100%)`) und `opacity`. Die CSS-Eigenschaften `translate:`, `rotate:` und `scale:` kennt der Browser in älteren OBS-Versionen nicht. Das Tool warnt, wenn sie vorkommen.
- Dateien, auf die `src`, `href` oder `url()` zeigen, müssen im Vorlagenordner liegen.
- `update`, `play` und `stop` müssen vorkommen.
- Kein `color-mix()`, `oklch()`, `oklab()`, `:has()` und `@container` im CSS, ältere Browser in OBS kennen das nicht.
- Hintergrund von `html` und `body` durchsichtig lassen.
- Feste Größe in Pixeln wie in `aufloesung` angegeben, zum Beispiel `html, body { width: 1920px; height: 1080px; overflow: hidden; }`.
- Ziffern, die sich ändern oder untereinander stehen (Countdown, Uhr, Uhrzeiten, Spielstand, Beträge), bekommen `font-variant-numeric: tabular-nums;`. Alle Ziffern sind dann gleich breit, und nichts wackelt. Archivo kann das. Kann die Schrift es nicht, bekommt jede Ziffer ein eigenes Kästchen mit fester Breite.
- Sicherer Bildbereich: Wichtiges mindestens 5 % vom Rand entfernt (bei 1920 × 1080 also 96 px links und rechts, 54 px oben und unten).

## Eine Vorlage als ein Text

Zum Kopieren aus einem Chat passt eine Vorlage in eine einzige HTML-Datei. Der Inhalt von `vorlage.json` steht dann direkt nach `<head>`:

```html
<script type="application/json" id="vorlage">
{ "format": 1, "name": "Bauchbinde Referent", … }
</script>
```

Das Tool macht daraus beim Einfügen einen Ordner mit `vorlage.json` und `index.html`. Benutzt die Seite `schrift/schrift.css` und bringt sie nicht mit, legt es Archivo und JetBrains Mono dazu. Eine Vorlage mit demselben `name` ersetzt nach einer Rückfrage die alte.

## Gerüst für eine neue Vorlage

```html
<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<link rel="stylesheet" href="schrift/schrift.css">
<style>
  html, body { margin: 0; width: 1920px; height: 1080px; overflow: hidden; background: transparent; }
  .grafik { position: absolute; left: 96px; bottom: 120px; opacity: 0; transform: translateY(40px);
            transition: opacity .3s, transform .3s; }
  .an .grafik { opacity: 1; transform: none; transition: opacity .5s, transform .5s; }
  .ohne-animation, .ohne-animation * { transition: none !important; }
</style>
</head>
<body>
<div id="wurzel"><div class="grafik" id="text"></div></div>
<script>
  const wurzel = document.getElementById('wurzel');
  let daten = {};
  window.update = (d) => {
    daten = Object.assign({}, daten, typeof d === 'string' ? JSON.parse(d || '{}') : d);
    document.getElementById('text').textContent = daten.text || '';
  };
  window.play = () => { wurzel.offsetWidth; wurzel.classList.add('an'); };
  window.stop = () => wurzel.classList.remove('an');
  window.next = () => {};
  window.sofort = () => {
    wurzel.classList.add('ohne-animation', 'an');
    wurzel.offsetWidth;
    wurzel.classList.remove('ohne-animation');
  };
</script>
</body>
</html>
```
