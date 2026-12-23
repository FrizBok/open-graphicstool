# Offline-Grafiktool

Desktop-Programm für Stream-Grafiken (Bauchbinden, Vollbilder, Spielstände), das ohne Internet läuft. Die Grafiken gehen als Browser-Quelle an OBS oder vMix, als Vollbild auf einen weiteren Bildschirm oder in einen Bildmischer (HDMI, DisplayPort, USB-C) und als NDI-Quelle ins Netzwerk.

Der Plan steht in [docs/plan.md](docs/plan.md). Gebaut wird in fünf Stufen. **Stand: Stufe 3 (Vorbereiten, Live, Ablauf, Countdown, Companion, Tastenkürzel, Bedienung von anderen Geräten, neue Vorlagen von Claude, aus HTML-Seiten und Videos), dazu die Ausgabe auf Bildschirme, SDI und NDI aus den Stufen 4 und 5, die MAZen und der Notfall-PC.**

## Installieren

Die Programmdateien liegen auf GitHub unter [Releases](https://github.com/FrizBok/open-graphicstool/releases/latest). Das ist nur beim ersten Mal nötig, danach holt sich das Programm neue Versionen selbst, siehe [Updates](#updates).

| System | Datei | Hinweis beim ersten Start |
|---|---|---|
| Windows | `Offline-Grafiktool-…-Windows-Installer.exe` (installiert mit Startmenü-Eintrag) oder `…-Windows-ohne-Installation.exe` (startet direkt, zum Beispiel vom USB-Stick) | Windows zeigt „Der Computer wurde durch Windows geschützt“. Auf **Weitere Informationen → Trotzdem ausführen** klicken. Danach fragt die Windows-Firewall, ob das Programm ins Netzwerk darf: **Private Netzwerke** erlauben, sonst erreichen OBS auf einem anderen PC und Bedienplätze im Netzwerk das Tool nicht. |
| macOS | `Offline-Grafiktool-…-macOS-arm64.dmg` (Apple-Chip M1 und neuer) oder `…-macOS-x64.dmg` (Intel) | Das Programm ist nicht bei Apple signiert. Nach dem ersten Doppelklick meldet macOS, dass es nicht geöffnet werden kann. Dann **Systemeinstellungen → Datenschutz & Sicherheit → Dennoch öffnen** wählen. Meldet macOS „beschädigt“, im Terminal einmal `xattr -dr com.apple.quarantine "/Applications/Offline-Grafiktool.app"` ausführen. |

Die macOS-Version wird automatisch gebaut und getestet, ist aber noch nicht an einem echten Mac ausprobiert.

## Updates

Das Programm sucht beim Start und alle sechs Stunden bei GitHub nach einer neuen Version, eine Anmeldung ist nicht nötig. Abschalten lässt sich das unter **Updates**: oben links auf den Namen der Produktion klicken. Gibt es etwas Neues, steht oben rechts „Version … ist da“. Geladen und installiert wird nur auf Klick, und nie, während etwas auf Sendung ist. Beim Installieren startet das Programm neu. So lange fehlen die Grafiken in allen Ausgaben, OBS und vMix verbinden sich danach von selbst wieder. Produktionen und Einstellungen bleiben, wie sie sind.

**Ohne Internet** läuft alles wie bisher. Für einen PC, der nie Internet hat, die passende Datei auf einem anderen PC unter [Releases](https://github.com/FrizBok/open-graphicstool/releases) laden, mit dem USB-Stick mitnehmen und unter **Updates → Update-Datei wählen** öffnen. So lässt sich auch eine ältere Version wieder einspielen.

- **Windows ohne Installation:** Die neue Datei erscheint neben der alten und startet. Die alte kannst du danach löschen.
- **macOS:** Liegt das Programm nicht im Ordner „Programme“, öffnet das Update die neue Version nur, und du ziehst sie selbst dorthin. Nach einem Update fragt macOS eventuell noch einmal nach dem Zugriff auf „Dokumente“.
- **Windows 11 mit „Smart App Control“** kann nicht signierte Programme ganz sperren. Das betrifft dann jede Version, nicht nur Updates.

## Erster Start

Beim ersten Start legt das Programm den Ordner **Dokumente/Offline-Grafiktool/Produktionen** an und darin eine **Beispiel-Produktion** mit drei Vorlagen: Bauchbinde, Vollbild mit Titel und Spielstand.

Eine neue Produktion legst du unter **Produktion und Ausgabe** an. Dabei wählst du, was es für eine Veranstaltung ist, und die passenden Grafiken sind gleich vorbereitet: Gespräch, Firmen-Event und Kongress, Konzert und Show, Sport (Fußball, Handball, Basketball, Eishockey, Volleyball, Darts), E-Sport oder leer. Alles lässt sich danach ändern, löschen und ergänzen, auch die Spielzeit.

Das Programmfenster ist die Bedienoberfläche mit zwei Bereichen, oben in der Mitte umschaltbar.

**Vorbereiten**
- **Grafiken:** links die Liste, in der Mitte die Vorschau, rechts der Inhalt. „Neue Grafik“ legt eine aus einer Vorlage an. Eingaben speichert das Programm von selbst, auf Sendung gehen sie dadurch nicht. Ziehen ändert die Reihenfolge. Hat eine Grafik viele Felder, stehen sie in Gruppen zum Aufklappen, darunter in Kurzform der Inhalt. Felder, die gerade nichts bewirken, sind ausgeblendet.
- „Im Ablauf verwenden“ (unter „Weitere Einstellungen“) legt fest, ob die Grafik zum Ablauf gehört oder jederzeit bereitsteht, zum Beispiel Sponsoren oder Spielstand.
- **Logos:** Listen wie Sponsoren. Hochladen, sortieren, ein- und ausschalten. Änderungen gelten sofort in allen Grafiken, die die Liste zeigen, auch auf Sendung.
- **Vorlagen:** alle Vorlagen der Produktion ansehen, mit eigenen Texten ausprobieren, neue holen. Mehr dazu unter „Neue Vorlagen holen“.
- **Rückgängig:** Strg + Z oder der Pfeil unten links nimmt die letzte Änderung zurück, auch gelöschte Grafiken und Vorlagen. Strg + Y holt sie wieder. Der Verlauf gilt, bis du das Programm beendest.
- **Importieren:** Grafikpakete und gesicherte Produktionen als ZIP, eigene HTML-Seiten, Videos, Logos und Bilder, Tabellen aus Excel (`.xlsx`) oder CSV. Dateien lassen sich auch einfach ins Fenster ziehen.

**Live**
- **Übersicht:** alle Grafiken. Ein Klick blendet ein, der nächste blendet aus.
- **Ablauf:** „Weiter“ (oder die Leertaste) blendet die letzte Grafik aus und die nächste ein. Grafiken außerhalb des Ablaufs bleiben stehen.
- **Rechts:** das Sendebild und alles, was läuft, mit Knöpfen für Countdown und Punkte. „Ändern“ öffnet den Inhalt, wirksam wird er erst mit „Übernehmen“.
- **Stift** neben jeder Grafik: ändert sie, ohne sie einzublenden, zum Beispiel die Zeit im Start- oder Pausenbild. Die Änderung ist sofort gespeichert, auf Sendung geht sie erst mit „Einblenden“ oder einem Klick auf die Grafik.
- **Sport:** Uhr, Tore, Zeitstrafen und beim Darts die geworfenen Punkte bedienst du rechts, auch während der Spielstand gerade nicht zu sehen ist.
- Kommt der Ton einer MAZ nirgends an, etwa weil OBS noch zu ist, steht das bei der laufenden MAZ.

**Tasten im Bereich „Live“**

| Taste | Wirkung |
|---|---|
| Leertaste | „Weiter“ im Ablauf |
| Ziffer oder Buchstabe | blendet die Grafik mit dieser Taste ein, beim nächsten Druck wieder aus. Welche Taste zu welcher Grafik gehört, stellst du unter „Vorbereiten“ in „Weitere Einstellungen“ ein. |
| Entf | blendet alles aus |

Die Tasten wirken, solange das Fenster des Grafiktools vorn ist und du gerade nicht in ein Textfeld schreibst.

Rot heißt immer „auf Sendung“. Ein Klick auf den Namen der Produktion oben links öffnet **Produktion und Ausgabe**. Links stehen die Themen mit ihrem Stand (Produktion, OBS und vMix, Bildschirme, SDI, NDI, Ton, andere Geräte, Stream Deck, Notfall-PC, Updates), rechts die Einstellungen dazu.

Schließt du das Programm, während Grafiken auf Sendung sind, fragt es nach.

## Neue Vorlagen holen

**Mit Claude, ohne zusätzliche Kosten**

1. **Vorbereiten → Vorlagen → Mit Claude erstellen → Bauanleitung kopieren.**
2. In einen neuen Chat auf claude.ai einfügen und darunter schreiben, was für eine Grafik du brauchst. Skizzen und Logos kannst du dort anhängen.
3. Die ganze Antwort kopieren, im Grafiktool einfügen, **Vorlage übernehmen**.

Meldet das Tool Fehler oder Hinweise, kopiert „Für Claude kopieren“ sie so, dass du sie im selben Chat einfügen kannst. „Mit Claude ändern“ nimmt eine vorhandene Vorlage mit. Mit Claude Code geht es direkter: im Ordner „Produktionen“ öffnen, dort liegt eine `CLAUDE.md` mit allen Regeln, und neue oder geänderte Vorlagen erscheinen von selbst im Programm.

**Aus einer anderen Produktion:** **Vorbereiten → Vorlagen → Aus anderer Produktion**, dort die gewünschten Vorlagen anklicken.

**Eigene HTML-Seite:** ins Fenster ziehen und ankreuzen, welche Texte und Bilder sich ändern lassen. Gehören Bilder oder Schriften dazu, alles zusammen als ZIP.

**Video mit Transparenz:** WebM-Dateien (VP9 mit Alphakanal) ins Fenster ziehen, einzeln oder getrennt für Einblenden, Stehen und Ausblenden. Texte lassen sich darüberlegen und mit der Maus verschieben. Beim Importieren dafür „Grafik“ wählen. MP4 und MOV können nicht durchsichtig sein, sie werden immer eine MAZ.

**Produktion sichern:** auf den Namen der Produktion klicken → **⋯ → Als ZIP sichern**. Die Datei lässt sich auf einem anderen PC importieren.

**Speicherort wählen:** auf den Namen der Produktion klicken → **Speicherort**. Dort stellst du am Grafik-PC den Standardordner ein, in dem neue Produktionen entstehen.
- Für eine einzelne Produktion wählst du beim Anlegen einen anderen Ordner, oder später über **⋯ → Verschieben**. Alle Dateien ziehen mit.
- Ein neuer Standardordner verschiebt nichts. Vorhandene Produktionen bleiben, wo sie sind, und stehen weiter in der Liste. Unter **Speicherort** holst du sie mit **Hierher verschieben** nach.
- Fehlt ein Laufwerk, steht bei der Produktion „Gerade nicht erreichbar“. Sobald es wieder da ist, lässt sie sich wieder öffnen. Vor dem Abziehen das Programm beenden.
- Was auf Sendung ist, lässt sich erst nach dem Ausblenden verschieben. Während einer Sendung sollte die offene Produktion auf einer eingebauten Festplatte liegen.

**Produktion archivieren oder löschen:** auf den Namen der Produktion klicken. „Archivieren“ und „Löschen“ stehen im Menü **⋯**, oben für die offene Produktion und in der Liste darunter für jede andere.
- **Archivieren** räumt nur die Liste auf, auch in Companion. Die Dateien bleiben, wo sie sind. Unter **Archiv** holst du die Produktion mit einem Klick zurück.
- **Löschen** legt den ganzen Ordner der Produktion in den Papierkorb des Grafik-PCs. Von dort lässt er sich wiederherstellen.
- Ist von der offenen Produktion etwas auf Sendung, geht beides erst nach dem Ausblenden.
- Ein Notfall-PC zieht beides nach.

## MAZen: fertige Videos mit Ton

1. Video ins Fenster ziehen, oder **Neue Grafik → MAZ** und dort hochladen. Es wird in die Produktion kopiert und darf beliebig groß sein.
2. Unter „Vorbereiten“ festlegen, was am Ende passiert: ausblenden, weiter im Ablauf, letztes Bild stehen lassen oder von vorn. Folgt im Ablauf gleich die nächste MAZ, schließt sie ohne Lücke an.
3. In „Live“ zeigt die laufende MAZ ihre Restzeit, dazu Pause, Von vorn, Vor- und Zurückspringen, Lautstärke und Pegel.

**Formate:** am besten **MP4 mit H.264 und AAC-Ton**, das kann jeder PC. MOV geht mit demselben Inhalt, WebM ebenfalls. ProRes und DNxHD gehen nicht, HEVC (H.265) nur, wenn der PC es abspielen kann. Das Programm prüft jedes Video beim Hochladen und sagt, wenn etwas nicht passt.

**Ton:** Unter **Produktion und Ausgabe → Ton** steht, wo er zu hören ist. Überall sonst bleiben die Videos stumm, auch auf Bildschirmen und in der Vorschau.

| Auswahl | Wofür |
|---|---|
| OBS und vMix | Der Ton kommt mit dem Bild über die Adresse der Ausgabe. In OBS in den Eigenschaften der Browser-Quelle **„Audio über OBS steuern“** einschalten, dann erscheint sie im Audiomixer. |
| Gerät am Grafik-PC | Lautsprecher, Klinke, Audio-Interface oder HDMI. Fehlt das gewählte Gerät, warnt das Programm und spielt nicht auf einem anderen. |
| NDI | Der Ton steckt in derselben NDI-Quelle wie das Bild. |
| SDI (DeckLink) | Der Ton steckt im SDI-Signal, Kanal 1 und 2. Im Bildmischer den Ton des Eingangs einschalten, auf dem das Bild ankommt. |

**Tonmeter:** Links und rechts getrennt, in Dezibel, mit dem höchsten Wert seit Beginn. Ein Klick auf „Spitze“ setzt ihn zurück. Steht dort „Übersteuert“, den Ton leiser stellen. Unter „Vorbereiten“ misst es beim Abspielen der Vorschau, auch wenn sie stumm ist, mit der eingestellten Lautstärke. So lässt sich der Ton vor der Sendung prüfen. Safari (iPhone, iPad) kann dort nicht messen.

In „Live“ zeigt es, was wirklich abgespielt wird. Bleibt es leer, hat keine Quelle die Ausgabe geöffnet oder der Ton ist überall aus.

Vor der Sendung einmal mit dem eigenen Aufbau ausprobieren, dass Bild und Ton zusammenpassen: Bildmischer und Audio-Interface verzögern unterschiedlich.

### Pause mit Werbung

Produktionen der Arten Sport und E-Sport haben die Grafik „Pause mit Werbung“: Videos und Bilder laufen nacheinander und dann wieder von vorn, daneben stehen Spielstand und Countdown. Auf Wunsch füllt die Werbung das ganze Bild.

1. In „Vorbereiten“ die Grafik öffnen und bei „Videos und Bilder“ alles auf einmal hochladen.
2. „Ansehen und sortieren“ öffnet die Liste. Dort lassen sich Einträge verschieben, aus- und wieder einschalten, auch während der Sendung.
3. In „Live“ stehen Restzeit, der nächste Eintrag, Lautstärke und Pegel. „Nächste Werbung“ springt weiter.

## In OBS einrichten

1. Quelle hinzufügen → **Browser**.
2. URL: `http://localhost:8090/ausgabe` (läuft OBS auf einem anderen PC, die Netzwerk-Adresse aus der Bedienoberfläche nehmen).
3. Breite und Höhe wie die Auflösung der Produktion, voreingestellt **1920 × 1080**.
4. Häkchen bei **„Quelle herunterfahren, wenn nicht sichtbar“** und **„Browser aktualisieren, wenn Szene aktiv wird“** weglassen.

Der Hintergrund ist durchsichtig. Lädt OBS die Quelle neu, erscheinen laufende Grafiken sofort wieder an ihrem Platz.

## In vMix einrichten

1. **Add Input → Web Browser**.
2. URL wie bei OBS, Auflösung wie die Produktion.
3. Den Input als Overlay legen. Die Transparenz bleibt erhalten.

## Ausgabe auf einem weiteren Bildschirm (HDMI)

1. Bildschirm oder Bildmischer anschließen und in Windows **Windows-Taste + P → Erweitern** wählen. Der Bildschirm mit dem Grafiktool bleibt der **Hauptbildschirm** (Einstellungen → System → Anzeige).
2. Im Grafiktool oben links auf den Namen der Produktion klicken. Unter **Bildschirme (HDMI)** beim gewünschten Bildschirm auswählen, was er zeigen soll:

| Auswahl | Wofür |
|---|---|
| Bild auf Schwarz | Bildschirm oder Beamer, oder als Fill für den Bildmischer |
| Bild auf Grün, Bild auf Blau | Bildmischer mit nur einem freien Eingang, stanzen mit Chroma-Key. Weiche Kanten leiden darunter. |
| Maske (Schwarz-Weiß) | Key für den Bildmischer, zusammen mit „Bild auf Schwarz“ auf einem zweiten Ausgang |

Die Ausgabe füllt den Bildschirm ganz aus und liegt über allen Programmen und der Taskleiste. Beim Wechseln zwischen Programmen, auch mit Alt + Tab, bleibt sie stehen. Der PC schaltet den Bildschirm nicht ab, solange sie läuft. Wird er abgesteckt, erscheint die Ausgabe nie auf einem anderen, und beim Anstecken geht sie von selbst weiter. Nach einem Neustart des Programms ist sie wieder da.

**Einblendungen von Windows** liegen über jedem Programmfenster, das kann kein Programm verhindern:

- Vor der Sendung **„Nicht stören“** einschalten (Einstellungen → System → Benachrichtigungen). Je nach Windows-Version erscheinen Benachrichtigungen sonst auf allen Bildschirmen.
- Hält man Alt + Tab gedrückt, erscheint die Übersicht der Programme, beim Ändern der Lautstärke die kleine Anzeige. Beides gehört auf den Hauptbildschirm, deshalb darf der HDMI-Ausgang nicht der Hauptbildschirm sein. Vor der ersten Sendung einmal am eigenen PC ausprobieren.
- Windows-Taste + Tab zeigt alle Fenster auf allen Bildschirmen. Während der Sendung nicht benutzen.

Verdeckt die Ausgabe einmal die Bedienoberfläche, schaltet **Strg + Umschalt + F12** alle Bildschirme ab.

**Blackmagic-Bildmischer mit Bild und Maske:** Beide Ausgänge des PCs auf dieselbe Auflösung und Bildrate stellen, passend zum Mischer. Im Keyer „Luma“ oder „Linear“ das Bild als Fill Source und die Maske als Key Source wählen und **„Pre Multiplied Key“** einschalten. Beide Ausgänge starten jede Einblendung gemeinsam. Weil Windows jeden Bildschirm für sich ausgibt, können sie trotzdem um ein Bild auseinanderliegen.

Mit einer DeckLink-Karte kommen Bild und Maske immer genau zueinander an, siehe nächster Abschnitt.

## SDI über eine DeckLink-Karte

Nur unter Windows. Die Karte ist für Windows kein Bildschirm, deshalb kann hier nichts anderes ins Bild kommen.

1. Auf dem Grafik-PC den Treiber **Desktop Video** von Blackmagic installieren.
2. Für Bild und Maske zusammen braucht es zwei SDI-Anschlüsse. Bei der **DeckLink Duo 2** im Programm **Blackmagic Desktop Video Setup** den ersten Ausgang öffnen und unter **Connector Mapping** „SDI 1 & SDI 2“ wählen.
3. Im Grafiktool unter **Produktion und Ausgabe → SDI (DeckLink)** den Ausgang, „Bild und Maske“ und das Videoformat wählen. Es muss zum Mischer passen, zum Beispiel 1080p50 oder 1080i50.
4. Laut Blackmagic führt bei der Duo 2 **SDI 1 die Maske (Key)** und **SDI 2 das Bild (Fill)**. Am Mischer im Keyer „Luma“ oder „Linear“ beide so auswählen und **„Pre Multiplied Key“** einschalten.

Ein Ausgang mit nur einem Anschluss gibt das Bild auf Schwarz, Grün oder Blau aus. Die Karte lässt sich immer nur von einem Programm benutzen. Hat OBS oder vMix sie gerade, zeigt das Grafiktool das an und startet von selbst, sobald sie frei ist. Die Ausgabe ist etwa 0,1 Sekunden verzögert, damit kurze Hänger am PC nicht zu sehen sind.

## NDI

1. Auf dem Grafik-PC einmal die kostenlosen [NDI Tools](https://ndi.video/tools/) installieren. Sie bringen die NDI-Runtime mit, danach braucht es kein Internet mehr.
2. Im Grafiktool unter **Produktion und Ausgabe → NDI** das Häkchen setzen und die Bildrate wählen (voreingestellt 50).
3. In vMix **Add Input → NDI**, in OBS mit dem Plugin DistroAV die Quelle **„… (Grafiktool)“** wählen.

Das Bild kommt mit Transparenz an, in der Auflösung der Produktion. Der Grafik-PC rechnet dafür jedes Bild selbst um. In Full HD mit 50 Bildern reicht ein normaler PC, bei 4K besser 25 Bilder einstellen. Fragt die Windows-Firewall, das Programm für private Netzwerke erlauben.

NDI® is a registered trademark of Vizrt NDI AB. [ndi.video](https://ndi.video/)

## Ebenen

Jede Vorlage hat eine Standard-Ebene (Spielstand 1, Bauchbinde 2, Vollbild 3). Jede Ebene zeigt höchstens eine Grafik, höhere Ebenen liegen über niedrigeren. Wird auf einer Ebene etwas Neues eingeblendet, blendet das Alte vorher aus. Die Ebene lässt sich bei jeder vorbereiteten Grafik unter „Weitere Einstellungen“ ändern.

Soll OBS oder der Mischer Ebenen getrennt bekommen, gibt es Adressen nur für eine Ebene, zum Beispiel `http://localhost:8090/ausgabe?ebene=2`.

## Auflösung

Die Auflösung stellst du pro Produktion ein (**Produktion und Ausgabe → Name und Auflösung ändern**): 720p, 1080p, 1440p, 4K oder ein eigenes Maß, zum Beispiel 1080 × 1920 für Hochformat. Vorlagen werden passend vergrößert oder verkleinert. Passt das Seitenverhältnis einer Vorlage nicht zur Produktion, zeigt die Bedienoberfläche einen Hinweis, und es bleibt ein Rand frei.

## Bedienung von einem anderen Gerät

Die Bedienoberfläche ist auch im Browser eines anderen Geräts im selben Netzwerk erreichbar, die Adresse steht unter **Produktion und Ausgabe → Andere Geräte**, auch als QR-Code fürs Handy. Alle Bedienplätze sehen denselben Stand.

Am Grafik-PC stellst du dort ein, wer bedienen darf:

- **Frei:** jedes Gerät im selben Netzwerk (Voreinstellung).
- **Mit PIN:** Andere Geräte fragen beim ersten Öffnen nach der PIN und merken sie sich. Eine neue PIN meldet alle wieder ab. Nach fünf falschen Versuchen ist ein Gerät 30 Sekunden gesperrt.
- **Aus:** nur der Grafik-PC selbst.

Die Ausgabe für OBS und vMix ist davon nicht betroffen, sie braucht nie eine PIN. Sie zeigt nur, was auf Sendung ist. Die Verbindung ist nicht verschlüsselt: In einem fremden WLAN schützt die PIN vor Neugierigen, aber nicht vor jemandem, der den Datenverkehr mitliest.

## Stream Deck mit Companion

Für Bitfocus Companion ab Version 5.0 gibt es ein eigenes Modul, der Download liegt unter **Produktion und Ausgabe → Stream Deck**. Es zeigt, was auf Sendung ist, und neue Grafiken und Funktionen erscheinen darin von selbst. Einrichten und Bedienen: [docs/companion.md](docs/companion.md).

## Notfall-PC

Ein zweiter PC läuft mit demselben Stand mit: alle Produktionen mit Bildern und Videos, dazu was gerade auf Sendung ist, mit Countdown, Spielstand und laufender MAZ. Fällt der Haupt-PC aus, übernimmt er auf Knopfdruck und macht an derselben Stelle weiter.

**Einrichten**

1. Auf beiden PCs dieselbe Version installieren und beide ins selbe Netzwerk hängen, am besten per Kabel. Gib beiden im Router eine feste Adresse, sonst findet der Notfall-PC den Haupt-PC nach einem Neustart vielleicht nicht wieder.
2. Am **zweiten** PC oben links auf den Namen der Produktion klicken → **Notfall-PC**, die Adresse des Haupt-PCs eintragen (sie steht dort auf derselben Seite) und, falls eingestellt, seine PIN.
3. Bildschirme, SDI, NDI und Tongerät am Notfall-PC selbst einstellen. Er gibt dort nichts aus, bis er übernimmt.

Eigene Produktionen des Notfall-PCs bleiben erhalten. Gibt es dort eine Datei mit demselben Namen und anderem Inhalt, legt das Programm sie vor dem Ersetzen in den Ordner **Sicherungen** neben „Produktionen“.

**So kommt der Wechsel ins Bild**

| Ausgabe | Was bei der Übernahme passiert |
|---|---|
| OBS und vMix mit Browser-Quelle | Eine Quelle reicht, sie wechselt von selbst zu dem PC, der sendet. Ist der Haupt-PC schon beim Start von OBS aus, die Adresse des Notfall-PCs eintragen. |
| Bildmischer über HDMI oder SDI | Beide PCs anschließen, jeden an eigene Eingänge, und am Mischer umschalten. |
| NDI | Jeder PC ist eine eigene Quelle. Beide anlegen und umschalten. |
| Stream Deck | Companion wechselt von selbst, mit dem Modul ab Version 1.2. Dafür darf Companion nicht nur auf dem Haupt-PC laufen. |

**Im Ernstfall**

Meldet der Notfall-PC „… antwortet nicht“, dort auf **Übernehmen** klicken. Das geht auch vom Handy, wenn du die Adresse des Notfall-PCs öffnest, oder mit der Taste „Notfall-PC“ auf dem Stream Deck. Von selbst übernimmt er nie, denn aus der Ferne sieht ein gezogenes Netzwerkkabel genauso aus wie ein ausgefallener PC.

- Bei einem Stromausfall bleibt die letzte Grafik in OBS stehen, bis jemand übernimmt. Danach dauert der Wechsel ein paar Sekunden.
- War nur das Netzwerk weg und der Haupt-PC sendet noch, senden nach der Übernahme beide. Sobald sie sich wieder sehen, melden es beide, und du wählst, welcher weitermacht. Von selbst verschwindet nichts von der Sendung.
- Startet der ausgefallene PC neu, läuft er von selbst als Notfall-PC mit. Zurück geht es dort mit **Übernehmen**.
- Startet der Haupt-PC neu, bevor jemand übernommen hat, ist wie immer nichts auf Sendung, und der Notfall-PC folgt ihm.
- Beim Aktualisieren zuerst den Notfall-PC, dann den Haupt-PC.

Vor der ersten Sendung einmal am eigenen Aufbau ausprobieren: Netzwerkkabel am Haupt-PC ziehen und übernehmen.

## Ordner einer Produktion

```
Dokumente/Offline-Grafiktool/Produktionen/
  Beispiel-Produktion/
    produktion.json      Name und Auflösung
    vorlagen/
      bauchbinde/
        vorlage.json     Beschreibung der Felder
        index.html       die Grafik selbst
        schrift/         Schriften, liegen im Ordner (kein Internet nötig)
    ablauf.json          vorbereitete Grafiken (entsteht beim ersten Speichern)
    listen/              gemeinsame Listen, zum Beispiel sponsoren.json
    medien/              Logos, Fotos, Hintergründe für Bildfelder
```

Eine Produktion ist ein normaler Ordner. Du kannst ihn kopieren und sichern. Wie eine Vorlage aufgebaut ist, steht in [docs/vorlagenformat.md](docs/vorlagenformat.md).

## Für Entwickler

Siehe [docs/entwicklung.md](docs/entwicklung.md).

## Lizenz

© 2026 FrizBok. Alle Rechte vorbehalten, siehe [LICENSE](LICENSE). Das Companion-Modul steht unter der MIT-Lizenz. Schriften und Bibliotheken anderer stehen unter ihren eigenen Lizenzen.
