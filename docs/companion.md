# Companion und Stream Deck

Das Companion-Modul steuert alles, was auch in „Live“ geht, dazu Inhalte, Sponsoren und den Wechsel der Produktion. Es braucht [Bitfocus Companion](https://bitfocus.io/companion) ab Version 5.0 und läuft ohne Internet.

## Einrichten

1. Im Grafiktool oben links auf den Namen der Produktion klicken und unter „Stream Deck“ das **Modul herunterladen**.
2. In Companion unter **Modules** auf **Import module package** klicken und die Datei `Offline-Grafiktool-Companion-Modul.tgz` wählen.
3. Unter **Connections** die Verbindung **Offline-Grafiktool** hinzufügen. Läuft Companion auf einem anderen PC, die IP-Adresse des Grafik-PCs eintragen und, falls eingestellt, die PIN. Mit einem [Notfall-PC](../README.md#notfall-pc) die PIN immer eintragen, auch wenn Companion auf dem Grafik-PC läuft.
4. Fertige Tasten aus den **Presets** aufs Stream Deck ziehen.

Was die Tasten tun, steht in der [Hilfe des Moduls](../companion-modul/companion/HELP.md), in Companion über das Fragezeichen der Verbindung erreichbar.

## Warum es sich selbst aktualisiert

Das Modul kennt keine einzige Funktion des Grafiktools. Beim Verbinden schickt ihm das Grafiktool eine Beschreibung: welche Befehle, Rückmeldungen, Variablen und Tasten es gerade gibt. Ändert sich etwas, etwa durch eine neue Grafik, kommt sofort eine neue Beschreibung. Das Modul übersetzt sie nur für Companion.

Ein neues Modul ist deshalb nur nötig, wenn sich das Format der Beschreibung selbst ändert oder eine neue Companion-Version eine neue Modul-Schnittstelle verlangt.

## Für Entwickler

| Datei | Inhalt |
|---|---|
| `src/kern/steuerung.ts` | Beschreibung, aktuelle Werte und Ausführen der Befehle, ohne Netzwerk |
| `src/kern/steuerleitung.ts` | WebSocket `/steuerung` |
| `src/kern/steuersymbole.ts` | Symbole der Tasten als PNG |
| `companion-modul/src/main.js` | Verbindung und Status in Companion |
| `companion-modul/src/definitionen.js` | übersetzt die Beschreibung in Companion-Definitionen |
| `companion-modul/src/leitung.js` | Leitung zum Grafiktool mit Neuverbinden |

### Eine neue Funktion steuerbar machen

Alles in `src/kern/steuerung.ts`, das Modul bleibt unverändert:

1. In `beschreibe()` den Befehl unter `befehle` eintragen, bei Bedarf eine Rückmeldung, Variablen und Tasten.
2. In `fuehreAus()` den Befehl ausführen.
3. In `berechneWerte()` jede neue Variable füllen und zutreffende Rückmeldungen in `an` aufnehmen.

Der Test „jede Taste passt zu einem Befehl, einer Rückmeldung und einer Variablen“ prüft, dass alles zusammenpasst. Eine neue Funktion, die hier fehlt, erscheint nicht in Companion. Kennungen von Befehlen, Optionen und Rückmeldungen nie umbenennen, sonst verlieren belegte Tasten ihre Funktion.

### Schnittstelle

- `GET /api/steuerung` liefert `{ beschreibung, werte }`, gut zum Nachsehen.
- `POST /api/steuerung` mit `{ "befehl": "platz", "werte": { "reihe": "ablauf", "platz": 1, "modus": "umschalten" } }` führt einen Befehl aus. Fehler kommen als `{ "fehler": "…" }` mit Status 400.
- WebSocket `/steuerung` schickt vier Arten von Nachrichten:
  - `rolle`: beim Verbinden und bei jeder Änderung, ob dieser PC sendet (`haupt`) oder als Notfall-PC mitläuft (`reserve`), dazu unter `ausweich` die Adressen des anderen. Das Modul merkt sie sich. Fällt der PC aus oder sendet er nicht, fragt es beide mit `GET /api/notfall/rolle` und verbindet sich mit dem, der sendet.
  - `beschreibung`: beim Verbinden und wenn sich an ihr etwas ändert, immer vollständig.
  - `werte`: `variablen` enthält nur geänderte Variablen, nach einer neuen Beschreibung alle. `an` enthält immer alle Rückmeldungen, die gerade zutreffen.
  - `puls`: Lebenszeichen jede Sekunde, vor Version 0.10 alle 4 Sekunden.
- Der Schlüssel einer Rückmeldung in `an` besteht aus ihrer Kennung und den Werten ihrer Optionen in der beschriebenen Reihenfolge, mit `:` verbunden, zum Beispiel `platz:ablauf:1`.
- PIN: Das Modul schickt sie bei Befehlen als Kopfzeile `X-Grafiktool-Pin` und beim WebSocket als `/steuerung?pin=…`. Wird der WebSocket abgelehnt, fragt es `GET /api/zugang` nach dem Grund (`pin`, `gesperrt` oder `aus`) und wartet länger bis zum nächsten Versuch. Vom Grafik-PC selbst ist nie eine PIN nötig. Ein Grafiktool vor Version 0.3 kennt noch keine PIN und beachtet beides nicht.
- `{name}` in der Beschriftung einer Taste steht für eine Variable.

Unbekannte Optionsarten zeigt das Modul als Textfeld. Ändert sich das Format so, dass ältere Module es nicht mehr verstehen, `format` hochzählen. Das Modul weist dann auf den Download hin.

### Modul bauen

```
npm run companion         Abhängigkeiten des Moduls und die Datei companion-modul/offline-grafiktool-<Version>.tgz
npm run test:companion    Tests gegen den echten Kern, mit der Modul-Umgebung von Companion
```

`npm run build` legt die Datei neben die Bedienoberfläche, wenn sie vorhanden ist. Bei Änderungen am Modul die Version in `companion-modul/package.json` erhöhen.
