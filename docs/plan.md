# Plan: Offline-Grafiktool für Streams

Stand 21.12.2026. Änderungen am Plan werden hier nachgetragen. Gebaut sind bis 22.12.2026 die Stufen 1 bis 3, dazu die Ausgabe auf Bildschirme und NDI.

## Ziel und Zweck

Das Tool ist ein Desktop-Programm, das Stream-Grafiken ohne Internet ausspielt: Bauchbinden, Fullscreen-Grafiken, Spielstände und Ähnliches. Es wird für sehr verschiedene Veranstaltungen genutzt, zum Beispiel Konzerte, Tagungen, Sport und E-Sport.

Grafiken sind in Produktionen sortiert. Jede Produktion hat eigene Vorlagen mit austauschbaren Inhalten. Vorlagen werden entweder fertig hochgeladen (HTML, auch mit Videos mit Transparenz) oder von Claude erstellt.

Das Tool funktioniert in zwei Aufstellungen: bei kleinen Produktionen bedient die Regie es nebenbei auf demselben PC, bei großen sitzt eine eigene Person an einem eigenen Grafik-PC. Das Bild geht an OBS, vMix oder einen Hardware-Bildmischer.

Dieser Plan ist die Grundlage für die Umsetzung mit Opus 5.5. Er beschreibt, was gebaut wird und in welcher Reihenfolge. Punkte, die noch nicht ausdrücklich bestätigt sind, sind als Vorschlag markiert.

## Ziele, Nicht-Ziele und Rahmenbedingungen

**Ziele**

- Die Sendung läuft vollständig offline. Internet wird nur gebraucht, wenn Claude eine Vorlage erstellt.
- Ein Programm, eine Installation, ein Start. Beide Aufstellungen (ein PC, zwei PCs) funktionieren ohne Umbau.
- Inhalte jeder Vorlage sind frei austauschbar, ohne die Vorlage selbst anzufassen.
- Viel lässt sich vorbereiten: Ablaufliste pro Produktion, Listen aus Excel oder CSV.
- Ausgabe an OBS, vMix und Hardware-Bildmischer.
- Das Tool kennt keine festen Grafikarten. Was eine Produktion kann, bestimmen allein ihre Vorlagen.

**Nicht-Ziele**

- Kein eingebauter Claude-Zugang im Tool und kein API-Key. Es sollen keine Zusatzkosten entstehen.
- Kein Video-Mischer, kein Streaming, keine Aufzeichnung. Das bleibt bei OBS, vMix oder dem Bildmischer.
- Kein grafischer Vorlagen-Editor zum Zeichnen. Vorlagen kommen als Datei oder von Claude.
- Keine Cloud, keine Konten, keine Anmeldung.

**Was das Tool nicht tun darf**

- Während der Sendung auf Internet warten oder Dateien aus dem Netz nachladen.
- Eine laufende Grafik verlieren, wenn die Bedienoberfläche geschlossen oder neu geladen wird.

**Rahmenbedingungen**

- Das Tool läuft auf Windows und auf macOS, mit gleichem Funktionsumfang. Produktionen lassen sich zwischen beiden Systemen austauschen.
- Die Auflösung der Ausgabe ist pro Produktion wählbar: 1280 × 720, 1920 × 1080, 2560 × 1440, 3840 × 2160 oder ein eigenes Maß, zum Beispiel Hochformat. Voreingestellt ist 1920 × 1080.
- Oberfläche auf Deutsch.

## Geprüfte Wege und Entscheidung

Gebaut wird ein eigenes Desktop-Programm, dessen Bedienoberfläche zusätzlich als Webseite im lokalen Netzwerk erreichbar ist.

| Weg | Vorteil | Nachteil |
|---|---|---|
| Eigenes Desktop-Programm (gewählt) | Eine Installation, eigene Vollbildfenster für HDMI, NDI später einbaubar, Bedienung auch von einem zweiten PC | Am meisten Bauarbeit |
| Kleiner lokaler Dienst, Bedienung nur im Browser | Schnell gebaut, schlank | HDMI nur von Hand über ein Browserfenster, NDI nur über den Umweg OBS oder vMix |
| Auf SPX-GC aufbauen (vorhandenes kostenloses Tool) | Vorlagen, Projekte und Ablauflisten gibt es schon | Bedienung und Vorlagenformat sind vorgegeben, der Claude-Weg müsste sich anpassen |

Der Ausschlag für das Desktop-Programm: HDMI und NDI sind ausdrücklich gewünscht, und das Tool soll in beiden Aufstellungen ohne Bastelei starten.

Ebenfalls entschieden: Claude erstellt Vorlagen außerhalb des Tools über das bestehende Abo, danach werden sie importiert. Ein eingebauter Claude-Zugang wurde verworfen, weil ein API-Key nach Verbrauch zusätzlich kostet.

## Architektur

Das Programm besteht aus einem Kern und drei Arten von Fenstern oder Seiten. Der Kern hält den Zustand der Sendung, alle anderen Teile zeigen ihn nur an oder schicken Befehle.

- **Kern.** Läuft im Desktop-Programm auf dem Grafik-PC. Er verwaltet Produktionen, Vorlagen und Ablaufliste, weiß, welche Grafik auf welcher Ebene gerade zu sehen ist, und stellt einen kleinen Webserver im lokalen Netzwerk bereit.
- **Bedienoberfläche.** Dieselbe Oberfläche erscheint im Programmfenster und als Webseite für andere Geräte im Netzwerk. Mehrere Bedienplätze gleichzeitig sind erlaubt. Jede Änderung wird sofort an alle verteilt.
- **Ausgabeseite.** Eine transparente Webseite in Sendeauflösung, die die Vorlagen abspielt. OBS und vMix öffnen sie als Browser-Quelle. Es darf beliebig viele Ausgabeseiten gleichzeitig geben, alle zeigen dasselbe.
- **Ausgabefenster.** Vollbildfenster des Programms auf einem gewählten Bildschirmausgang für HDMI, später zusätzlich ein NDI-Sender. Beide zeigen dieselbe Ausgabeseite.

Weil der Kern den Zustand hält, bleibt eine laufende Grafik stehen, wenn eine Bedienoberfläche geschlossen wird. Eine neu geladene Ausgabeseite holt sich den aktuellen Stand und zeigt ihn wieder an. Vorlagen, die den Sofort-Befehl unterstützen (siehe Vorlagenformat), erscheinen dabei ohne Animation, alle anderen blenden noch einmal ein.

**Technik (Entscheidung von Claude, für den Builder änderbar):** Electron als Programmhülle, darin ein Node-Server mit HTTP und WebSocket. Bedienoberfläche als Web-App mit TypeScript. Daten als lesbare Dateien in Ordnern, keine Datenbank. Alle Schriften und Bibliotheken sind im Programm enthalten, nichts wird aus dem Internet geladen.

**Zugriff im Netzwerk (Vorschlag):** Die Bedienoberfläche zeigt ihre Netzwerkadresse und einen QR-Code an. Der Zugriff von anderen Geräten lässt sich abschalten und optional mit einer PIN schützen. Die Ausgabeseite kann nur anzeigen und nichts steuern.

## Produktionen und Vorlagenformat

Jede Produktion ist ein normaler Ordner auf dem PC. Er lässt sich kopieren, sichern und als ZIP-Datei auf einen anderen PC mitnehmen. Das Tool bietet dafür Export und Import an.

```
Produktionen/
  Tagung-2027/
    produktion.json      Name, Auflösung, Farben, Schriften
    ablauf.json          Ablaufliste mit ausgefüllten Grafiken
    vorlagen/
      bauchbinde-referent/
        vorlage.json     Beschreibung der Felder
        index.html       die Grafik selbst
        ...              Bilder, Schriften, Animationen
    medien/              Logos, Fotos, Hintergründe
    listen/              eingelesene Tabellen (Referenten, Teams)
```

**Vorlage.** Eine Vorlage ist ein Ordner mit einer HTML-Seite und einer Feldbeschreibung. Die Feldbeschreibung nennt Name, Standard-Ebene und alle austauschbaren Felder mit Typ und Beispielwert. Feldtypen in der ersten Version: Text, mehrzeiliger Text, Zahl, Bild, Farbe, Auswahl, Uhr oder Countdown. Aus der Feldbeschreibung baut die Bedienoberfläche automatisch das Eingabeformular.

**Auflösung.** Jede Vorlage nennt in ihrer Feldbeschreibung das Maß, für das sie gestaltet ist, in der Regel 1920 × 1080. Hat die Produktion eine andere Auflösung mit gleichem Seitenverhältnis, skaliert das Tool die Vorlage verlustfrei auf die Ausgabegröße, weil HTML-Grafiken nicht aus festen Bildpunkten bestehen. Bei abweichendem Seitenverhältnis, etwa Hochformat, warnt das Tool, sofern die Vorlage dieses Format nicht ausdrücklich unterstützt. Die Bauanleitung für Claude nennt die Auflösung der Produktion. Videos mit Transparenz werden skaliert und verlieren beim Vergrößern Schärfe (Entscheidung von Claude).

**Befehle an die Vorlage.** Die HTML-Seite stellt vier Funktionen bereit: `update(daten)` setzt Inhalte, `play()` blendet ein, `stop()` blendet aus, `next()` schaltet bei mehrstufigen Grafiken weiter. Das entspricht der verbreiteten Konvention für HTML-Grafiken aus CasparCG und SPX-GC, damit vorhandene Vorlagen mit wenig Anpassung laufen (Entscheidung von Claude).

Zusätzlich gibt es einen freiwilligen fünften Befehl, der eine Grafik sofort im stehenden Zustand zeigt, ohne Animation. Vorlagen aus der Bauanleitung für Claude und die eingebaute Vorlagenart für Video bringen ihn mit. Fremde HTML-Vorlagen laufen auch ohne ihn.

**Drei Wege, eine Vorlage zu bekommen**

| Quelle | So kommt sie ins Tool | Grenzen |
|---|---|---|
| Eigene HTML-Datei | Hochladen. Ein Assistent fragt, welche Textstellen und Bilder Felder werden sollen, und schreibt die Feldbeschreibung | Sehr eigenwillig gebaute Seiten brauchen Handarbeit |
| Video mit Transparenz | Fertige WebM-Dateien mit Transparenz hochladen, als einzelnes Video (Intro, Stinger) oder getrennt für Einblenden, Stehen und Ausblenden. Texte werden als Felder darübergelegt und positioniert | Fläche passt sich nicht an lange Texte an. Andere Videoformate wandelt das Tool nicht um |
| Von Claude erstellt | Siehe nächster Abschnitt | Braucht beim Erstellen Internet |

**Offline-Prüfung.** Beim Import prüft das Tool jede Vorlage und warnt, wenn sie etwas aus dem Internet laden will, zum Beispiel eine Schrift. Solche Dateien müssen im Vorlagenordner liegen.

**Vorbild: ein früheres Grafiktool.** Ein vorhandenes Grafiktool für eine einzelne Veranstaltung ist reines HTML, CSS und JavaScript in 1920 × 1080 mit CSS-Animationen und fertigen WebM-Videos mit Transparenz. After Effects und Lottie kommen dort nicht vor. Daraus folgt für diesen Plan:

- After Effects ist vorerst nicht Teil des Plans. Weder der Import von Lottie-Dateien noch die Umwandlung von After-Effects-Exporten wird gebaut.
- Die vorhandenen Grafiken werden in Stufe 3 als erste echte Produktion in das neue Vorlagenformat übertragen. Das ist der Praxistest für das Format.
- Bewährtes wird übernommen: derselbe Darsteller für Vorschau und Sendung, Textänderung ohne neue Einblendanimation, Standzeit pro Grafik, Warnung bei Text außerhalb des sicheren Bildbereichs, gemeinsame Werte einer Produktion (zum Beispiel ein Punktestand), die mehrere Grafiken nutzen.
- Praxisregel für Vorlagen: Bewegung nur mit der CSS-Eigenschaft `transform`, weil der Browser in OBS die Eigenschaft `translate` nicht kannte. Die Bauanleitung für Claude und die Vorlagenprüfung enthalten diese Regel.

## Vorlagen mit Claude erstellen

Claude erstellt Vorlagen außerhalb des Tools über ein bestehendes Abo. Das Tool macht die Übergabe so kurz wie möglich und braucht selbst nie Internet.

**Weg über die Claude-App**

1. In der Produktion auf „Bauanleitung kopieren“ klicken. Das Tool legt einen fertigen Text in die Zwischenablage: das Vorlagenformat, eine Beispielvorlage sowie Auflösung, Farben und Schriften der Produktion.
2. Den Text in Claude einfügen und dazuschreiben, was gewünscht ist, zum Beispiel „Bauchbinde für Referenten mit Name, Titel und Klinik“.
3. Das Ergebnis als Datei ins Tool ziehen oder als Text einfügen.
4. Das Tool prüft die Vorlage, zeigt eine Vorschau mit den Beispielwerten und meldet Fehler in verständlichen Sätzen. Die Fehlermeldung lässt sich kopieren und an Claude zurückgeben.

**Weg über Claude Code (bequemer)**

Im Ordner „Produktionen“ liegt eine Datei `CLAUDE.md`, die das Tool selbst anlegt und aktuell hält. Sie erklärt Claude Code das Vorlagenformat. Man öffnet Claude Code in diesem Ordner und beschreibt die gewünschte Grafik. Claude Code schreibt die Vorlage direkt in den Ordner der Produktion. Das Tool beobachtet die Ordner und zeigt neue oder geänderte Vorlagen sofort mit Vorschau an, ohne Hochladen.

**Was dafür gebaut wird**

- Eine genaue schriftliche Beschreibung des Vorlagenformats mit zwei bis drei Beispielvorlagen. Sie ist die Quelle für die Bauanleitung und für `CLAUDE.md`.
- Import per Ziehen, Einfügen und ZIP.
- Prüfung und Vorschau mit Beispielwerten, auch für Einblenden und Ausblenden.
- Ordnerbeobachtung mit automatischem Neuladen der Vorschau.

## Bedienung in Vorbereitung und Sendung

**Gestaltung (entschieden am 21.12.2026):** Bedienoberfläche schlicht in Dunkelgrau mit den zwei Bereichen „Vorbereiten“ und „Live“ (Live als Übersicht oder Ablauf). Rot heißt nur „auf Sendung“. Die Beispielvorlagen haben ein eigenes Design mit Cyan als Akzent.

Die Bedienoberfläche hat zwei Ansichten: Vorbereiten und Senden. Beide arbeiten auf derselben Ablaufliste. Möglichst viel wird vorbereitet. Die Bedienung ist in dieser Form bestätigt.

**Vorbereiten**

- Ablaufliste pro Produktion. Jeder Eintrag ist eine Vorlage mit fertig ausgefüllten Feldern, zum Beispiel „Bauchbinde: Dr. Anna Beispiel, Kardiologie“. Einträge lassen sich sortieren, gruppieren und duplizieren.
- Listen aus Excel oder CSV einlesen. Spalten werden den Feldern einer Vorlage zugeordnet, aus jeder Zeile wird ein Eintrag. So entstehen alle Referenten einer Tagung oder alle Spieler eines Teams in einem Schritt.
- Vorschau jedes Eintrags, ohne dass er auf Sendung geht.
- Medien der Produktion verwalten: Logos, Fotos, Hintergründe.

Eingelesene Listen bleiben mit ihren Einträgen verbunden. Wird dieselbe Tabelle später erneut eingelesen, aktualisiert das Tool die vorhandenen Einträge, statt sie doppelt anzulegen, und zeigt vorher, was sich ändert. Dafür bekommt jede Zeile eine feste Kennung (Entscheidung von Claude).

**Senden**

- Ein Klick oder Tastendruck blendet den gewählten Eintrag ein, ein weiterer blendet ihn aus. Optional blendet ein Eintrag nach einer eingestellten Zeit von selbst aus.
- Mehrere Ebenen gleichzeitig. Jede Ebene zeigt höchstens eine Grafik, höhere Ebenen liegen über niedrigeren. Beispiel: Spielstand auf Ebene 1, Bauchbinde auf Ebene 2, Fullscreen auf Ebene 3.
- Deutliche Anzeige, was gerade auf welcher Ebene zu sehen ist, und eine Taste „Alles aus“.
- Felder ändern, während die Grafik zu sehen ist. Das deckt Spielstand, Satz, Runde und ähnliche Werte ab. Uhr und Countdown lassen sich starten, anhalten und zurücksetzen.
- Schnelleingabe für spontane Grafiken: Vorlage wählen, Felder tippen, einblenden.
- Tastenkürzel für alle Sendebefehle. Die Sendeansicht ist so kompakt, dass die Regie sie neben OBS oder vMix bedienen kann.

**Steuerung von außen.** Jeder Sendebefehl ist auch als einfache Adresse im lokalen Netzwerk aufrufbar, zum Beispiel „Eintrag 12 zeigen“ oder „Alles aus“. Damit lässt sich das Tool über Bitfocus Companion und ein Stream Deck bedienen. Ein eigenes Companion-Modul zeigt den Stand auf den Tasten und übernimmt neue Grafiken und Funktionen von selbst ([companion.md](companion.md)).

**Mehrere Bedienplätze.** Öffnen zwei Geräte dieselbe Produktion, sehen beide denselben Stand. Bei gleichzeitiger Änderung desselben Eintrags gilt die spätere Eingabe. Wer auf Sendung schaltet, wird nicht eingeschränkt.

## Ausgabewege

Alle Ausgabewege zeigen dieselbe Ausgabeseite. Sie unterscheiden sich nur darin, wie das Bild beim Empfänger ankommt und ob die Transparenz erhalten bleibt.

| Weg | Empfänger | Transparenz | Aufwand | Baustufe |
|---|---|---|---|---|
| Link als Browser-Quelle | OBS, vMix, auch auf einem anderen PC im Netzwerk | Ja, direkt | Gering | 1 |
| HDMI-Vollbild mit Farbfläche | Hardware-Bildmischer mit Chroma-Key | Über Stanzen von Grün oder Blau, weiche Kanten leiden | Gering | 4 |
| HDMI als Bild und Maske | Hardware-Bildmischer mit Luma-Key oder Fill-und-Key-Eingang, zwei Bildschirmausgänge nötig | Ja, sauber | Mittel | 4 |
| NDI | vMix, OBS mit NDI-Plugin, NDI-fähige Mischer | Ja, direkt | Hoch | 5 |

**Link.** Die Bedienoberfläche zeigt die Adresse der Ausgabeseite zum Kopieren an, einmal für denselben PC und einmal für das Netzwerk. Zusätzlich gibt es Adressen, die nur einzelne Ebenen zeigen, damit der Mischer Ebenen getrennt behandeln kann (Vorschlag).

**HDMI.** Im Programm wählt man einen Bildschirmausgang und die Betriebsart. Das Programm öffnet dort ein randloses Vollbildfenster ohne Mauszeiger. Bei „Bild und Maske“ zeigt ein zweiter Ausgang die Maske in Schwarz-Weiß. Die Maske muss bildgenau zum Bild passen. Wie das technisch am besten geht, klärt der Builder mit einem kurzen Versuch zu Beginn von Stufe 4.

**Blackmagic-Mischer.** Das Tool soll vor allem mit Bildmischern von Blackmagic funktionieren. Deshalb wird in Stufe 4 zuerst „Bild und Maske“ gebaut: Der Mischer bekommt das Bild und die Maske auf zwei HDMI-Eingängen und stanzt damit sauber, auch bei weichen Kanten und halbtransparenten Flächen. Die Farbfläche folgt danach als Ausweichlösung für den Fall, dass nur ein Eingang frei ist. Welche Einstellungen der Keyer am jeweiligen Modell braucht, wird in Stufe 4 am echten Gerät geprüft und im Tool als kurze Anleitung hinterlegt.

**SDI über DeckLink.** Stufe 4 bekommt für PCs mit einer DeckLink-Karte von Blackmagic einen zweiten Ausgabeweg: Bild und Maske direkt über zwei SDI-Ausgänge der DeckLink-Karte. Die Karte gibt beide Signale bildgenau zueinander aus, was über zwei Bildschirmausgänge nicht garantiert ist. Dafür muss das Programm die Blackmagic-Schnittstelle der Karte ansprechen. Der Builder prüft das zu Beginn von Stufe 4 mit einem kurzen Versuch an echter Hardware.

**Kleine PCs.** Das Tool muss auch auf einem kleinen PC ohne Zusatzkarte laufen. Dort sind der Link und HDMI mit Farbfläche die Ausgabewege. „Bild und Maske“ über HDMI steht nur zur Verfügung, wenn der PC zwei freie Bildschirmausgänge hat. Das Tool zeigt nur die Wege an, die auf dem jeweiligen PC möglich sind.

**NDI.** Das Programm sendet die Ausgabeseite mit Transparenz als NDI-Quelle. Dafür wird die Seite unsichtbar im Programm gerendert und Bild für Bild an die NDI-Bibliothek übergeben. Das ist der riskanteste Teil: Leistung bei 50 Bildern pro Sekunde, die Einbindung der NDI-Bibliothek und deren Lizenzbedingungen müssen vor dem Bau geprüft werden. Bis dahin funktioniert NDI schon über einen Umweg: OBS oder vMix nehmen den Link auf und geben ihn selbst als NDI weiter.

**Gebaut (Stand 22.12.2026):** Bildschirm-Ausgabe mit Schwarz, Grün, Blau und Maske sowie NDI und SDI über DeckLink. SDI ist bisher nur mit einer nachgebauten Karte getestet, der Test mit einer echten Karte steht aus. Für NDI benutzt das Tool die auf dem PC installierte NDI-Runtime und liefert sie nicht mit.

**Bildrate.** Das Tool bestimmt die Bildrate nur bei NDI, dort sind 50 Bilder pro Sekunde der Standard (Vorschlag). Beim Link gibt OBS oder vMix die Bildrate vor. Bei HDMI gilt die Bildwiederholrate des Ausgangs, die im Betriebssystem auf 50 Hz gestellt wird. Das Tool zeigt die erkannte Rate an und warnt, wenn sie nicht zur Produktion passt.

## Baustufen

Das Tool wird in fünf Stufen gebaut. Nach jeder Stufe ist es benutzbar, und es lässt sich an einer echten Produktion ausprobieren, bevor die nächste Stufe beginnt.

| Stufe | Inhalt | Danach möglich |
|---|---|---|
| 1. Grundgerüst | Programm für Windows und macOS, Kern mit Webserver, Produktionen als Ordner, Vorlagenformat mit zwei Beispielvorlagen, Ausgabeseite, einfache Sendeansicht mit Ein- und Ausblenden | Eine Bauchbinde in OBS oder vMix per Link ausspielen |
| 2. Vorbereitung und Sendung | Ablaufliste, Ebenen, Vorschau, Tastenkürzel, Felder live ändern, Uhr und Countdown, Einlesen aus Excel und CSV, Bedienung von einem zweiten Gerät im Netzwerk, Sendebefehle für Companion und Stream Deck | Eine komplette Tagung oder ein Spiel vorbereiten und fahren, allein oder zu zweit |
| 3. Vorlagen holen | Bauanleitung kopieren, Import mit Prüfung und Vorschau, Ordnerbeobachtung und `CLAUDE.md`, Assistent für eigene HTML-Dateien, Video mit Transparenz, Export und Import ganzer Produktionen, Übertragung vorhandener Grafiken | Neue Grafiken mit Claude erstellen und vorhandene aus HTML und Video übernehmen |
| 4. HDMI | Vollbildfenster auf wählbarem Ausgang, Betriebsarten Farbfläche sowie Bild und Maske | Hardware-Bildmischer ohne OBS oder vMix bedienen |
| 5. NDI | NDI-Sender mit Transparenz, vorher Prüfung von Leistung und Lizenz | NDI direkt aus dem Tool |

**Für jede Stufe gilt**

- Automatische Tests für den Kern: Zustand der Ebenen, Ablaufliste, Prüfung von Vorlagen, Einlesen von Tabellen.
- Ein Test, der das Programm ohne Netzwerkverbindung startet und eine Grafik ausspielt.
- Installierbare Programmdateien für Windows und macOS am Ende der Stufe.

**Danach: Zuspieler für fertige Videos (MAZ).** Gebaut in Version 0.7.0. Der Ton kommt direkt aus dem Grafiktool, und der Tonausgang ist einstellbar.

| Weg | Ton | Stand |
|---|---|---|
| Link in OBS und vMix | Die Ausgabeseite spielt ihn ab. In OBS an der Browser-Quelle „Audio über OBS steuern“ einschalten. | gebaut, in echtem OBS und vMix noch auszuprobieren |
| HDMI, Audio-Interface, Klinke | Alle drei sind für Windows und macOS Audiogeräte und stehen in einer Liste, unabhängig vom Weg des Bildes. Fehlt das gewählte Gerät, warnt das Tool und weicht nicht still auf ein anderes aus. | gebaut, mit echten Geräten noch auszuprobieren |
| NDI | Als Tonspur in derselben NDI-Quelle. | gebaut in Version 0.8.0, mit echtem Empfänger noch auszuprobieren |
| SDI über DeckLink | In das SDI-Signal eingebettet, auf dem Anschluss mit dem Bild, nicht auf dem mit der Maske. | gebaut in Version 0.8.0, mit echter Karte und Mischer noch auszuprobieren, auch auf welchem Anschluss der Ton bei Bild und Maske ankommt |

- Der Ton kommt nur dort heraus, wo er eingeschaltet ist. Vorschau, Bildschirme und Maske bleiben stumm. Das gilt auch für Videovorlagen mit Ton aus Stufe 3.
- Am Ende: ausblenden, weiter im Ablauf, stehen bleiben oder von vorn.
- MP4 (H.264), MOV und WebM, beliebig groß. Als ZIP lassen sich Produktionen bis 1 GB sichern, größere kopiert man als Ordner.
- Offen: Ob das Tool auch Ton aufnehmen soll, ist nicht geklärt.

**Spätere Ideen, nicht Teil dieses Plans:** Grafiken aus After Effects (Lottie oder umgewandeltes Video), automatische Daten aus fremden Systemen (Spielstände, Turnierdaten), Rechte für verschiedene Bedienplätze.

## Offene Punkte

**Fragen**

- [ ] Ist das Desktop-Programm mit Bedienung im Netzwerk als Weg bestätigt?
- [ ] Welche Blackmagic-Modelle genau kommen vor, und wie viele HDMI-Eingänge sind dort für Grafik frei? Das wird erst für Stufe 4 gebraucht.
- [x] Die Auflösung ist pro Produktion wählbar.
- [x] Die Bedienung mit Ablaufliste, Ebenen und Einlesen aus Excel ist bestätigt.
- [x] Die Reihenfolge der Stufen ist bestätigt.
- [x] Als Beispiel dienen vorhandene Grafiken aus reinem HTML und WebM. After Effects bleibt vorerst weg.
- [ ] Welche Blackmagic-Mischer haben SDI-Eingänge und welche nur HDMI? Das wird erst für Stufe 4 gebraucht.
- [x] Die Windows-Version wird nach jeder Stufe an echter Hardware geprüft. Die macOS-Version wird über einen Build-Dienst im Internet erzeugt und automatisch getestet, bleibt aber an echter Hardware ungeprüft, bis ein Mac verfügbar ist. Ausgabe über DeckLink und NDI auf dem Mac gelten bis dahin als nicht zugesagt.

**Dem Builder überlassen**

- Wahl der Bibliotheken für Oberfläche und Tabellen-Import.
- Genaue Form der Dateien `produktion.json`, `ablauf.json` und `vorlage.json`, solange sie lesbar und von Claude schreibbar bleiben.
- Technik für die Maske bei HDMI und für den NDI-Sender, jeweils nach einem kurzen Versuch.
- Signieren der Programme für Windows und macOS. Der Plan startet ohne gekaufte Signatur, weil sie bei Apple eine jährliche Gebühr kostet. Folge: Windows zeigt beim ersten Start eine Warnung, die man wegklicken kann. macOS blockiert ein heruntergeladenes, unsigniertes Programm, bis man es in den Systemeinstellungen freigibt. Ein auf dem eigenen Mac gebautes Programm startet ohne diese Hürde. Die Installationsanleitung beschreibt beide Fälle.
