## Offline-Grafiktool

Steuert das Offline-Grafiktool: Grafiken, Ablauf, Countdown, Zahlen, Inhalte, Sponsoren und Produktionen.

### Einrichten

1. Das Grafiktool starten.
2. Läuft Companion auf demselben PC, passt die Voreinstellung (`127.0.0.1`, Port `8090`). Sonst hier die IP-Adresse des Grafik-PCs eintragen. Sie steht im Grafiktool unter **Produktion und Ausgabe** (oben links auf den Namen der Produktion klicken).
3. Verlangt das Grafiktool für andere Geräte eine **PIN**, sie hier eintragen. Auf demselben PC ist keine nötig, außer es gibt einen Notfall-PC.
4. Wird die Verbindung nicht grün, am Grafik-PC prüfen, ob die Firewall das Grafiktool im privaten Netzwerk erlaubt.

### Tasten

Fertige Tasten liegen unter **Presets**. Sie kommen vom Grafiktool selbst und sind immer auf dem aktuellen Stand.

- **Ablauf (Plätze)** und **Jederzeit (Plätze)**: Die Taste zeigt, was gerade an dieser Stelle der Liste steht. Einmal aufs Stream Deck gelegt, passen diese Tasten für jede Produktion, auch für neue Grafiken. Ändert sich die Reihenfolge, ändert sich auch die Belegung.
- **Einzelne Grafiken**: Die Taste gehört fest zu einer Grafik, egal an welcher Stelle sie steht. Neue Namen übernimmt sie von selbst.
- **Steuerung und Anzeige**: alles ausblenden, was gerade auf Sendung ist, nächster Schritt einer mehrseitigen Grafik.
- **Countdown**: Start und Anhalten mit Restzeit, Minuten dazu oder weg, ab jetzt 5, 10, 15 oder 30 Minuten.
- **MAZ**: Pause und Weiterspielen mit Restzeit, von vorn, 10 Sekunden vor und zurück.
- **Zahlen und Punkte**: zum Beispiel Tore oder der aktuelle Programmpunkt.
- **Sponsoren und Logos**: einzeln an- und abschalten.
- **Produktionen**: wechseln, solange nichts auf Sendung ist.

**Rot** heißt auf Sendung. Ein **weißer Rand** heißt: kommt im Ablauf als Nächstes. Auf dem Stream Deck + drehst du an Countdown- und Zahlentasten hoch und runter und spulst mit der MAZ-Taste sekundenweise.

### Notfall-PC

Ist im Grafiktool ein Notfall-PC eingerichtet, trägt sich seine Adresse hier von selbst ein. Fällt der Grafik-PC aus, verbindet sich Companion mit dem Notfall-PC. Die Taste **Notfall-PC** (unter „Steuerung und Anzeige“) zeigt den Stand und übernimmt nach einem Ausfall auf Druck. Solange der Grafik-PC sendet und antwortet, tut sie nichts.

Läuft Companion nur auf dem Grafik-PC selbst, fällt es mit ihm aus. Besser ist ein dritter PC oder der Notfall-PC.

### Wenn etwas Neues dazukommt

Neue Grafiken, Produktionen und Funktionen des Grafiktools erscheinen hier von selbst, das Modul muss dafür nicht neu installiert werden. Neue feste Tasten ziehst du aus den Presets aufs Stream Deck, Platz-Tasten füllen sich von allein.

### Gut zu wissen

- Ohne Verbindung leuchtet keine Taste rot, auch wenn im Bild noch etwas läuft.
- Klappt ein Tastendruck nicht, steht der Grund im Log und in der Variable `letzter_fehler`.
- „Inhalt einer Grafik ändern“ nimmt auch Variablen anderer Geräte an, zum Beispiel einen Spielstand.
