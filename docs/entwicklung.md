# Entwicklung

Voraussetzung: Node.js 22.18 oder neuer (führt TypeScript-Dateien der Tests direkt aus).

```
npm ci                    Abhängigkeiten
npm start                 bauen und das Programm (Electron) starten
npm run server            bauen und nur den Server starten, ohne Programmfenster
npm run typecheck         TypeScript prüfen
npm test                  Tests für den Kern
npm run test:e2e          Ende-zu-Ende: Ausgabe ohne Internet im Browser (Playwright)
npm run test:electron     Programmstart mit echtem Electron
npm run companion         Companion-Modul bauen (vor dem Build, sonst fehlt der Download)
npm run test:companion    Tests für das Companion-Modul
npm run dist:win          Windows-Installer und Version ohne Installation nach release/
npm run dist:mac          macOS-Abbilder (.dmg) nach release/
```

Für die Ende-zu-Ende-Tests braucht Playwright einmal `npx playwright install chromium`. Unter Linux ohne Bildschirm läuft der Programmstart-Test mit `xvfb-run -a npm run test:electron`.

Der reine Server lässt sich mit eigenem Ordner starten: `node dist/server.cjs --produktionen ./Produktionen --port 8090 --beispiel-produktion`.

Das Programm selbst nimmt für Tests Umgebungsvariablen: `GRAFIKTOOL_DATEN` (Ordner statt Dokumente), `GRAFIKTOOL_PORT` (`0` = freier Port), `GRAFIKTOOL_NDI` (Pfad zur NDI-Bibliothek), `GRAFIKTOOL_UPDATES` (Adresse eines nachgebauten GitHub) und `GRAFIKTOOL_DECKLINK` (eine Bibliothek statt des Blackmagic-Treibers). Der NDI-Test empfängt das Bild wieder und läuft nur, wo eine NDI-Bibliothek vorhanden ist, also nicht in der CI. `test/electron/windows.test.ts` spielt am echten Windows-Schreibtisch Alt+Tab, Win+D und andere Störungen durch.

## Aufbau

| Ordner | Inhalt |
|---|---|
| `src/kern/` | Der Kern, reines Node ohne Electron: Produktionen und Vorlagen auf der Festplatte (`produktionen.ts`), Prüfung von `vorlage.json` (`vorlage.ts`), Zustand der Ebenen (`sendung.ts`), vorbereitete Grafiken (`ablauf.ts`), Countdown (`uhr.ts`), MAZen (`maz.ts`, `videodatei.ts`), Listen (`listen.ts`), Tabellen (`tabelle.ts`), Hochladen und ZIP-Import (`import.ts`, `zip.ts`), Webserver und Live-Verbindung (`server.ts`), Fernsteuerung für Companion (`steuerung.ts`, `steuerleitung.ts`), Updates (`updates.ts`), Notfall-PC (`notfall.ts`, `kopie.ts`, `zeitversatz.ts`) |
| `companion-modul/` | Modul für Bitfocus Companion, siehe [companion.md](companion.md) |
| `src/main/` | Electron-Hauptprozess: startet den Kern auf Port 8090 und öffnet die Bedienoberfläche als Fenster. Dazu die Ausgabewege (`ausgaben.ts`): Bildschirme (`bildschirme.ts`, `bildschirm-wahl.ts`), NDI (`ndi/`), SDI (`sdi/`) und Ton (`ton.ts`). `update.ts` installiert neue Versionen. `unsichtbar.ts` ist das Fenster, aus dem NDI und SDI ihre Bilder bekommen |
| `src/ui/` | Bedienoberfläche (Preact, TypeScript) |
| `src/ausgabe/` | Ausgabeseite für OBS und vMix, dazu die Seite einer MAZ (`maz.html`, `maz.ts`) die Regel für den Ton (`ton.ts`) und die Suche nach dem PC, der sendet (`umzug.ts`) |
| `src/start-server.ts` | Kern ohne Programmfenster |
| `vorlagen-beispiele/` | Beispielvorlagen, werden in jede neue Produktion kopiert |
| `scripts/build.mjs` | Baut alles mit esbuild nach `dist/` |
| `build/` | Programmsymbol: `icon.svg` ist die Vorlage, `scripts/icon.mjs` erzeugt daraus `icon.ico`, `icon.icns` und das Logo `src/ui/logo.png` |
| `test/` | `kern/` Einzeltests, `e2e/` Browser-Tests, `electron/` Programmstart |

## Wie die Teile zusammenspielen

- Der Kern hält den Zustand der Sendung im Speicher: welche Vorlage mit welchen Daten auf welcher Ebene läuft.
- Befehle kommen per HTTP (`POST /api/sendung/zeigen`, `…/aktualisieren`, `…/weiter`, `…/ausblenden`, `…/aus`, `…/produktion`, `…/neu-einlesen`).
- Vorbereitete Grafiken stehen in `ablauf.json` der Produktion: `POST /api/eintraege`, `PUT` und `DELETE /api/eintraege/<id>`, `PUT /api/eintraege/reihenfolge`, `POST /api/eintraege/<id>/duplizieren`, `…/zeigen`, `…/ausblenden`, `…/umschalten`. Speichern ändert eine laufende Grafik nur mit `"aufSendung": true`.
- Ablauf: `POST /api/sendung/ablauf-weiter` blendet die letzte Grafik des Ablaufs aus und die nächste ein. Einträge mit `"imAblauf": false` bleiben davon unberührt. Einen Eintrag zu zeigen setzt die Position, `…/ablauf-position` setzt sie ohne Einblenden.
- Tabellen: `POST /api/tabelle?name=…` liest Excel (`.xlsx`) oder CSV und gibt die Zeilen als Text zurück. `POST /api/eintraege/tabelle` macht daraus vorbereitete Grafiken, mit `"probe": true` nur zum Zählen. `quelle` und `schluessel` erkennen Zeilen beim erneuten Einlesen wieder. Gelöscht wird dabei nie etwas.
- Countdowns: `POST /api/uhr` mit `eintrag` oder `ebene`, `feld` und `aktion` (`start`, `anhalten`, `zuruecksetzen`, `plus` mit `sekunden`, `setzen` mit `uhrzeit` oder `dauer`, dazu `"starten": true` für „ab jetzt 10 Minuten“). Alle anderen Befehle lassen den Stand einer Uhr unverändert, damit ein älteres Formular keinen laufenden Countdown stoppt.
- Zahlen per Knopf: `POST /api/zahl` mit `eintrag` oder `ebene`, `feld` und `plus` (auch negativ) oder `wert`. Der Kern zählt, damit sich zwei Bedienplätze nicht überschreiben.
- Zugriff (`src/kern/zugriff.ts`): Anfragen vom Grafik-PC selbst (127.0.0.1) dürfen immer alles. Andere Geräte dürfen je nach Einstellung `frei`, `pin` oder `aus`, sonst antwortet jede Adresse unter `/api` mit 401, 429 oder 403 und `grund`. Ausgenommen sind `/api/zugang` (Stand abfragen, mit `{"pin": "…"}` anmelden, danach gilt ein Cookie) und das Lesen der Bilderliste, die Vorlagen in der Ausgabe brauchen. Programme schicken die PIN als Kopfzeile `X-Grafiktool-Pin`, bei WebSockets als `?pin=…`. Einstellen: `GET` und `PUT /api/zugriff`, nur am Grafik-PC. Befehle mit fremder Herkunft (`Origin`) lehnt der Kern immer ab.
- Live-Verbindung: `/ws` ist für die Ausgabe und immer offen, deshalb fehlen darin die vorbereiteten Grafiken. `/ws?bedienung` bekommt alles und braucht Zugang.
- Produktionen archivieren: `PUT /api/produktionen/<id>` mit `"archiviert": true` oder `false`, gespeichert in `produktion.json`. Archivierte lassen sich nicht öffnen und fehlen in Companion. Löschen: `DELETE /api/produktionen/<id>`, im Programm über den Papierkorb (`papierkorb` in `KernOptionen`), im reinen Server endgültig. Ist die Produktion offen, öffnet der Kern vorher eine andere, und solange etwas auf Sendung ist, lehnt er ab.
- Speicherorte (`produktionen.ts`): Alles im Standardordner steht in der Liste. Produktionen an anderen Orten merkt sich `speicherort` in `einstellungen.json` mit Ordner, Name und Archiv, damit sie auch ohne ihr Laufwerk richtig erscheinen (`fehlt`). Den Pfad liefert immer `pfad(id)`, vorläufige Ordner liegen mit `neben(id, …)` auf demselben Laufwerk. `GET` und `PUT /api/speicherort` mit `{"ordner": "…"}` (null = ursprünglicher Ordner), `ordner` beim Anlegen, `POST /api/produktionen/<id>/verschieben`, alles nur am Grafik-PC. Einen gewählten Ordner legt der Kern nie selbst an. Verschieben auf ein anderes Laufwerk kopiert erst, vergleicht und entfernt das Original zuletzt.
- Tasten: `taste` an einem Eintrag, eine Ziffer oder ein Buchstabe. Jede Taste gehört zu höchstens einer Grafik.
- Fernsteuerung: `GET` und `POST /api/steuerung`, WebSocket `/steuerung`. **Eine neue Funktion auch in `steuerung.ts` eintragen, dann erscheint sie von selbst in Companion** ([companion.md](companion.md)).
- Listen: `PUT /api/listen/<id>` ersetzt den Inhalt, zum Beispiel die Sponsoren, `DELETE` löscht die Liste.
- Bilder hochladen: `POST /api/produktionen/<id>/medien?ordner=…&name=…` mit der Datei als Körper. ZIP importieren: `POST /api/import?name=…`. Gibt es eine Vorlage schon, antwortet der Kern mit 409 und der Liste `vorhanden`, mit `&ersetzen=1` wird sie ersetzt. Eine Produktion wird nie überschrieben.
- Beschädigte Dateien (`ablauf.json`, `listen/*.json`) meldet der Kern und überschreibt sie nicht.
- Jede Änderung geht als Nachricht `zustand` über die WebSocket-Verbindung `/ws` an alle offenen Seiten: Bedienoberflächen und Ausgabeseiten.
- Die Ausgabeseite legt für jede Ebene einen `iframe` mit der `index.html` der Vorlage an, skaliert ihn auf die Auflösung der Produktion und ruft `update()`, `play()`, `stop()`, `next()` und `sofort()` auf. Fehler aus Vorlagen meldet sie über die Verbindung, die Bedienoberfläche zeigt sie an.
- Vorlagen und Medien liegen unter `/p/<Produktion>/vorlagen/…` und `/p/<Produktion>/medien/…`. Andere Dateien der Produktion liefert der Server nicht aus.

## MAZen und Ton

- Eine MAZ ist ein normaler Eintrag mit der eingebauten Vorlage `@maz` (`src/kern/maz.ts`). Sie steht nicht in `produktion.vorlagen`, `vorlageVon()` und `alleVorlagen()` kennen sie.
- Videos liegen in `medien/`, hochgeladene in `medien/videos/`. `POST /api/produktionen/<id>/videos?name=…` schreibt direkt auf die Festplatte, `DELETE …/videos?pfad=…` löscht. `videodatei.ts` liest Länge, Größe und Formate aus dem Kopf der Datei, ohne fremde Programme.
- Der Kern weiß, wo das Video steht (`EbeneZustand.maz`: `start` als Zeitpunkt oder `null` mit `position`). Jede Seite hält ihr Video an dieser Stelle: kleine Abweichungen gleicht sie über die Geschwindigkeit aus, große mit einem Sprung. `VORLAUF` gibt allen Ausgaben Zeit, das erste Bild zu laden.
- Dauert ein Sprung länger als `SCHWER` (0,25 s), gilt das Video dort als schwer. Gemessen in OBS 28 mit 4K, 50 Mbit/s und einem Keyframe alle 8 Sekunden: 1 bis 9 s je Sprung, so lange fehlt der Ton. Dann führt die Seite nur noch verlangte Sprünge sofort aus. Selbst springt sie erst ab der doppelten Sprungdauer nach und frühestens nach dem Zehnfachen davon, den Rest holt sie über die Geschwindigkeit auf. Ab 30 Mbit/s warnt `videodatei.ts` in „Vorbereiten“.
- Bedienen: `POST /api/maz` mit `ebene` oder `eintrag` und `aktion` (`start`, `pause`, `umschalten`, `von-vorn`, `springen` mit `sekunden` oder `plus`). Das Ende stellt der Wecker in `server.ts` fest, nicht der Browser.
- Eine MAZ legt sich über die vorige Grafik derselben Ebene. Erst wenn ihr erstes Bild da ist (Ereignis `maz-zu-sehen`), geht die vorige weg.
- **Werbepause:** Ein Listenfeld mit `videos: true` spielt seine Einträge nacheinander ab (`src/kern/spots.ts`). Was seit wann läuft, steht in `EbeneZustand.spot`, der Wecker in `server.ts` stellt den nächsten Eintrag. `POST /api/sendung/weiter` springt bei solchen Grafiken zum nächsten. Die Vorlage liegt in `vorlagen-arten/werbepause/`.
- **Ton:** `Tonregie` in `src/ausgabe/ton.ts` entscheidet für jedes Video und jeden Ton in jeder Vorlage, ob er zu hören ist. Vorlagen kümmern sich nicht darum. `GET` und `PUT /api/ton` mit `obs`, `geraet`, `ndi` und `sdi`, gespeichert unter `ton` in `einstellungen.json`.
- Jede Ausgabeseite nennt dem Kern ihre Tonseite (`/ws?ton=obs`). `obsOffen` im Zustand sagt, ob eine Seite in OBS, vMix oder einem Browser verbunden ist. Daraus macht `tonKommtAn()` in `src/ui/helfer.ts` die Warnung in „Live“.
- Für ein Gerät am Grafik-PC öffnet `src/main/ton.ts` ein unsichtbares Fenster mit `/ausgabe?fenster=ton`. Es spielt nur den Ton und meldet, wenn das Gerät fehlt.
- **Ton für NDI und SDI:** `Abgriff` (`src/ausgabe/abgriff.ts`) nimmt ihn im unsichtbaren Fenster über `captureStream()` ab und reicht ihn in Stücken zu 10 ms über `ton-bruecke.ts` ins Programm. Das Fenster selbst ist stummgeschaltet. `Tonpuffer` (`src/main/tonpuffer.ts`) gleicht die Uhr des PCs an die der Karte an und hält den Ton so lange zurück, wie die Bilder in der Ausgabe warten (`Bildpuffer.wartezeit`, laufend gemessen), dazu 60 ms Vorsprung des Tons aus dem Fenster. `test/electron/versatz.ts` misst, ob Bild und Ton zusammenpassen.
- Chromium gibt den Ton eines Videos nur an den letzten `captureStream()` weiter. Je Video und Seite darf es deshalb nur einen geben: Für NDI und SDI misst `Abgriff` die Lautstärke selbst mit.
- `Messer` (`src/ausgabe/messer.ts`) misst links und rechts über `captureStream()`, ohne in die Wiedergabe einzugreifen. In „Live“ zeigt das Tonmeter, was die Ausgaben melden (Nachricht `pegel` mit `werte`, 1 = Vollaussteuerung, nur an Bedienplätze). In „Vorbereiten“ misst die Bedienung ihre eigene Vorschau.

## Notfall-PC

- Zwei Kerne bilden ein Paar. Jeder hat eine Rolle, `haupt` (sendet) oder `reserve` (läuft mit), gespeichert unter `notfall` in `einstellungen.json`. Ohne zweiten PC ist die Rolle immer `haupt`.
- **Regel:** Nichts geht von selbst auf Sendung oder von der Sendung, solange ein Mensch es noch nicht entschieden hat. Einzige Ausnahme: Ein PC, der seit seinem Start nichts gesendet hat und einen Partner mit höherer Amtszeit findet, läuft mit. Die **Amtszeit** zählt bei jeder Übernahme hoch.
- **Einrichten:** Der Notfall-PC meldet sich einmal mit `POST /api/notfall/anmelden` an, dafür gelten die PIN-Regeln. Dabei vereinbaren beide einen Schlüssel (Kopfzeile `X-Grafiktool-Partner`), der danach unabhängig von der PIN gilt.
- **Abgleich:** Der Notfall-PC hält den WebSocket `/abgleich` offen. Darüber kommt bei jeder Änderung der ganze Stand der Sendung, und alle 500 ms misst er den Unterschied der Uhren. `zeitversatz.ts` rechnet Countdowns und MAZen auf die eigene Uhr um. Nach 3 Sekunden Stille gilt die Verbindung als unterbrochen.
- **Dateien:** `kopie.ts` vergleicht Größe und Änderungszeit und lädt über `/api/abgleich/…`, kleine Dateien sofort, große nebenher und gebremst. `.abgleich.json` in jeder Produktion merkt sich, was kopiert ist. Gelöscht wird nur, was selbst kopiert wurde. Alles andere landet vor dem Ersetzen in „Sicherungen“. Am Haupt-PC gelöschte Produktionen stehen unter `geloescht` in `einstellungen.json`, der Notfall-PC fragt sie mit `/api/abgleich/geloescht` ab. Dass eine Produktion nur in der Liste fehlt, reicht nicht: Auch ein kurz nicht erreichbarer Ordner sähe so aus.
- **Ausgaben:** `/ws` liefert auf dem Notfall-PC keine Ebenen, nur `/ws?vorschau` und `/ws?bedienung` zeigen den Stand. Bildschirm, NDI, SDI und Ton brauchen deshalb keine eigene Regel. Schreibende Befehle beantwortet er mit 409, Ausnahmen stehen in `AM_NOTFALL_PC` (`server.ts`).
- **Wechsel:** Jede Nachricht `zustand` nennt unter `ausweich` die Adressen des anderen PCs. Schweigt der Kern (`PULS`, `STILLE` in `typen.ts`) oder meldet er `reserve`, fragt die Ausgabeseite dort `GET /api/notfall/rolle` und lädt sich von dort neu, sobald er sendet. Die eigenen Fenster des Programms und die Vorschau bleiben immer bei ihrem PC.
- **Befehle:** `GET`, `PUT` (`adresse`, `pin`) und `DELETE /api/notfall`, `POST /api/notfall/uebernehmen` und `…/zuruecktreten`. Einrichten und Trennen geht nur an den PCs selbst.
- Ändern sich die Nachrichten zwischen den PCs so, dass ältere Versionen sie falsch verstehen, `FORMAT` in `notfall.ts` hochzählen.
- Zum Ausprobieren auf einem PC: `node dist/server.cjs` zweimal mit eigenem `--produktionen`, `--einstellungen`, `--port` und `--name` starten.

## Ausgabe auf Bildschirme, SDI und NDI

- Der Kern kennt nur die Schnittstelle `AusgabeDienst` (`src/kern/ausgaben.ts`), das Programm liefert sie. Im reinen Server fehlt sie, dann antwortet `/api/ausgaben` mit 404.
- `GET /api/ausgaben`, `PUT /api/ausgaben/bildschirm` mit `id` und `art` (`schwarz`, `gruen`, `blau`, `maske`, `null` = aus), `PUT /api/ausgaben/ndi` mit `an` und `rate`, `PUT /api/ausgaben/sdi` mit `geraet` (`null` = aus), `art` (`bildmaske` oder wie beim Bildschirm) und `format`, oder `suchen: true`. Änderungen gehen als Nachricht `ausgaben` nur an Bedienoberflächen. Gespeichert wird in `einstellungen.json` unter `ausgaben`.
- **Bildschirm:** ein randloses Fenster je Bildschirm, immer vorn (Stufe `screen-saver`, über der Taskleiste) und ohne Fokus. Kein Vollbild des Systems: Chromium macht so ein Fenster unter Windows einen Pixel kleiner, sobald ein anderes Programm vorn ist. Zwanzigmal je Sekunde holt das Programm es wieder nach vorn: Bei Windows-Taste + D hebt Windows sonst die Taskleiste darüber.
- **Maske:** dieselbe Ausgabeseite mit einem SVG-Filter, der die Deckkraft als Grauwert zeigt. Bild und Maske verabreden über einen `BroadcastChannel` den gemeinsamen Start jeder Einblendung (`src/ausgabe/gleichlauf.ts`).
- **NDI:** Die Ausgabeseite läuft in einem unsichtbaren Fenster (Offscreen Rendering). Jedes Bild geht an einen eigenen Thread (`ndi/worker.ts`), der die Farben aus der Deckkraft herausrechnet und im Takt der NDI-Bibliothek sendet. Die Bibliothek ruft er über `koffi` auf. Ohne Empfänger werden keine Bilder umgerechnet. Ton geht als 32-Bit-Kommazahlen hinaus, 1,0 = Vollaussteuerung. Vor dem Beenden muss der Thread die Bibliothek verlassen haben, sonst stürzt der Prozess ab.
- **SDI:** Gleicher Aufbau wie NDI. `sdi/decklink.ts` ruft den installierten Treiber über `koffi` auf: Er stellt COM-Objekte bereit, die Nummern im Code sind Plätze in deren Funktionstabelle nach dem DeckLink-SDK 14.4. Benutzt wird `IDeckLinkOutput` in der Fassung `v14_2_1`, die Treiber ab 11.5 und auch neuere anbieten.
  - Den Takt gibt die Karte vor. Der Thread (`sdi/worker.ts`) hält etwa 60 ms Bilder bereit (Scheduled Playback). Hängt der PC länger, steigt er bei der aktuellen Zeit der Karte wieder ein, auch wenn dort noch alte Bilder warten. Unter Windows hat der Thread Vorrang vor dem Zeichnen.
  - Bild und Maske gehen als ein BGRA-Bild an die Karte. Ihr externer Keyer trennt sie auf zwei Anschlüsse. Die Farben bleiben mit der Deckkraft verrechnet („Pre Multiplied Key“), wie bei der Ausgabe auf zwei Bildschirme.
  - Bei 1080i kommen die geraden Zeilen aus dem ersten und die ungeraden aus dem nächsten Bild, damit Bewegungen so flüssig sind wie bei 50 Bildern.
  - Der Ton ist immer eingeschaltet, notfalls mit Stille, damit ein Mischer beim Einblenden nichts umschalten muss. Nimmt die Karte ihn nicht an, läuft das Bild ohne Ton.
  - Nach einem Fehler versucht es das Programm alle drei Sekunden wieder.
  - Die Tests benutzen eine nachgebaute Karte (`test/electron/decklink/`). Sie wird mit `g++` gebaut, das auf den GitHub-Rechnern vorhanden ist. Unter Windows geht das mit MinGW. Mit einer echten Karte muss jede Änderung hier von Hand geprüft werden.
- Die NDI-Runtime liegt nicht bei. Die Lizenz verlangt den Markenhinweis und den Link auf ndi.video dort, wo NDI eingestellt wird.

## Updates und neue Versionen

- **Eine Version veröffentlichen:** In jedem Pull Request, der als Update ankommen soll, `version` in `package.json` und `package-lock.json` erhöhen. Nach dem Zusammenführen legt die CI daraus eine Version unter „Releases“ an (`scripts/version-veroeffentlichen.sh`), mit den Titeln der Pull Requests als Neuerungen. Gibt es die Nummer schon, passiert nichts.
- `src/kern/updates.ts` sucht über die GitHub-API, lädt, vergleicht die SHA-256-Summe aus der API und sperrt alles, solange etwas auf Sendung ist. `src/main/update.ts` installiert. Adressen: `GET` und `PUT /api/updates` (`automatisch`), `POST /api/updates/suchen`, `…/installieren`, `…/datei?name=…`, alle nur am Grafik-PC. Der Stand kommt als Nachricht `updates`, auch nur dorthin.
- Die Suche läuft ohne Anmeldung und braucht deshalb ein öffentliches Repo. Welches, steht nur in `UPDATE_REPO` in `src/kern/updates.ts`. GitHub erlaubt ohne Anmeldung 60 Anfragen pro Stunde und Internetanschluss. Scheitert die Suche von selbst, bleibt sie still, den Grund zeigt erst „Jetzt suchen“.
- **Ohne Signatur:** Dateien, die das Programm selbst lädt, haben keine Internet-Markierung, deshalb warnen SmartScreen und Gatekeeper beim Update nicht. `electron-updater` und Squirrel gehen am Mac nur mit Signatur. Dort tauscht ein kleines Shell-Skript das Programm nach dem Beenden aus. Unter Windows läuft der NSIS-Installer still mit denselben Angaben wie bei `electron-updater`.
- Vor dem Installieren merkt sich der Kern die Versionsnummer (`versuch`). Läuft nach dem nächsten Start noch die alte, sagt er das.
- Die Dateinamen (`artifactName` in `package.json`) gehören zur Schnittstelle: Ältere Programme suchen danach. Nicht umbenennen.
- `scripts/update-probe.mjs` spielt in der CI ein echtes Update durch: unter Windows bei jedem Lauf, für den Installer und die Fassung ohne Installation, am Mac nur bei manuellem Start mit `nur_mac_probe`.
- **Lizenzen:** `npm run build` schreibt die Lizenztexte aller eingebundenen Bibliotheken nach `lizenzen.txt` (`scripts/lizenzen.mjs`) und bricht ab, wenn einer fehlt. Zu sehen sind sie unten auf der Seite „Updates“.

## Vorlagen holen

- `src/kern/vorlagentext.ts` zerlegt eine Vorlage, die als ein Text kommt, `import.ts` legt sie an. `bauanleitung.ts` macht aus `docs/vorlagenformat.md` den Text zum Kopieren und die `CLAUDE.md` im Ordner der Produktionen. Ändert sich das Format, reicht die eine Datei.
- `src/kern/beobachter.ts` meldet Änderungen im Ordner der Produktionen. Der Kern liest dann neu ein, ohne eine laufende Grafik von der Sendung zu nehmen.
- Adressen: `GET /api/bauanleitung`, `POST /api/vorlagen/text`, `POST /api/vorlagen/video`, `PUT` und `DELETE /api/vorlagen/<id>`, `GET /api/produktionen/<id>/export`.
- `src/beigaben/video/index.html` ist die Seite hinter jeder Video-Vorlage. Was sie zeigt, steht in ihrem Block `einstellungen`.

## Arten von Produktionen

- `vorlagen-arten/` enthält die Grafiken, die beim Anlegen zur Auswahl stehen. `basis.css` und `basis.js` gelten für alle, `src/kern/arten.ts` setzt sie beim Anlegen für `/*BASIS*/` und `//BASIS` ein und legt die Schriften dazu. Die fertigen Ordner in der Produktion funktionieren dann jeder für sich.
- Eine Vorlage kann mehrere Feldbeschreibungen haben, zum Beispiel `spielstand/fussball.json` und `spielstand/handball.json` zur selben `index.html`.
- Neue Art oder Sportart: Eintrag in `ARTEN`. `test/kern/arten.test.ts` prüft jede.
- `src/kern/spieluhr.ts` und `src/kern/darts.ts` rechnen, bedient wird über `POST /api/uhr` und `POST /api/darts`.

## Rückgängig

`src/kern/verlauf.ts` merkt sich im Speicher, was ein Bedienplatz unter „Vorbereiten“ geändert hat. Rückgängig macht jeder nur seine eigenen Schritte. Gelöschte und ersetzte Vorlagen liegen so lange in Ordnern, deren Name mit `.rueckgaengig-` beginnt, beim nächsten Start werden sie entfernt.

## Bedienoberfläche

| Datei in `src/ui/` | Inhalt |
|---|---|
| `bedienung.tsx` | Rahmen: Verbindung, Wechsel zwischen „Vorbereiten“ und „Live“, Ablegen von Dateien, Meldungen |
| `vorbereiten.tsx`, `logos.tsx`, `live.tsx` | die Ansichten |
| `importieren.tsx`, `dialoge.tsx` | Dialoge |
| `vorlagen.tsx` | Bereich „Vorlagen“ und der Dialog „Mit Claude erstellen“ |
| `einrichten.tsx`, `seite.ts` | eigene HTML-Seite: Fundstellen suchen, Felder wählen, Befehle anhängen |
| `video.tsx`, `buehne.tsx` | Video-Vorlage: Dateien verteilen, Texte im Bild verschieben |
| `produktion.tsx` | Dialog „Produktion und Ausgabe“: links die Themen mit ihrem Stand, rechts nur das gewählte. Neue Ausgabewege bekommen eine eigene Seite. `ausgabewege.tsx` enthält Bildschirme, SDI und NDI, `zugang.tsx` den Zugriff anderer Geräte, `updates.tsx` die Updates |
| `felder.tsx` | Eingabefelder für den Inhalt einer Grafik |
| `formular.ts` | ordnet die Felder in Gruppen und lässt weg, was gerade nichts bewirkt. Ohne `gruppe` und `wenn` in `vorlage.json` entscheidet es nach Feldtyp und Beschriftung, denn vorhandene Produktionen behalten ihre alten Vorlagen |
| `entwurf.ts` | Eingaben an einer vorbereiteten Grafik speichern, für „Vorbereiten“ und den Stift in „Live“ |
| `vorschau.tsx` | Vorschaubild: lädt die echte Vorlage in einen kleinen `iframe`, füllt sie mit `update()` und stellt sie mit `sofort()` hin. Nur sichtbare Bilder sind geladen. Kleine Grafiken werden vergrößert gezeigt. |
| `helfer.ts` | Titel und Einordnung der Grafiken, ohne DOM |
| `spieluhr.tsx`, `darts.tsx` | Knöpfe für Sport in „Live“ |
| `uebernehmen.tsx`, `verlauf.tsx` | Vorlagen aus einer anderen Produktion holen, Rückgängig und Wiederholen |
| `dienste.ts` | was alle Ansichten gemeinsam brauchen |

Eingaben unter „Vorbereiten“ speichert die Oberfläche nach einer kurzen Pause von selbst. Auf Sendung gehen sie nur per Knopf.

## Gestaltung

- Die Bedienoberfläche ist schlicht: neutrales Dunkelgrau, Archivo, wenig Linien, keine Schmuckeffekte. Die Farben stehen als CSS-Variablen oben in `src/ui/bedienung.css`.
- **Rot heißt immer und nur „auf Sendung“.** Fehler und Rückfragen sind deshalb nicht rot. Die wichtigste Taste ist hell.
- Schrift: Archivo in `src/ui/schrift/`, mit Lizenz (OFL). Das Logo steht im weißen Kreis.
- Die drei Beispielvorlagen haben ein gemeinsames Design (Cyan `#2fd4ec`, Archivo und JetBrains Mono). Vorlagen für Veranstaltungen haben ihr eigenes Aussehen.
- Countdown, Uhr, Uhrzeiten, Spielstände und Zahlenfelder bekommen `font-variant-numeric: tabular-nums`, in der Oberfläche und in Vorlagen. So wackeln laufende Ziffern nicht.
- In Vorlagen Farben als Hex-Wert und Flächen, die ohne Unschärfe lesbar sind: Das Kamerabild liegt in OBS hinter der Seite, `backdrop-filter` wirkt dort nicht.

## Grundsätze

- Nichts aus dem Internet: keine CDN-Bibliotheken, keine Web-Schriften. Einzige Ausnahme ist die Suche nach Updates, sie lässt sich abschalten. Electron mit abgeschalteter Rechtschreibprüfung, weil sie Wörterbücher nachladen würde.
- Bewegung in Vorlagen nur mit `transform`, nicht mit den CSS-Eigenschaften `translate`, `rotate`, `scale`. Kein `color-mix()` in Vorlagen (ältere OBS-Browser).
- Oberfläche und Meldungen auf Deutsch, in Sätzen, die man an Claude zurückgeben kann.
