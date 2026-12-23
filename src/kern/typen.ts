// Gemeinsame Typen für Kern, Bedienoberfläche und Ausgabeseite.
// Nur Typen, damit der Browser-Code nichts aus Node mitzieht.

export interface Aufloesung {
  breite: number;
  hoehe: number;
}

export const FELDTYPEN = ['text', 'mehrzeilig', 'zahl', 'bild', 'farbe', 'auswahl', 'uhr', 'spieluhr', 'darts', 'liste'] as const;
/** "video" gibt es nur in der eingebauten Vorlage für MAZen, nicht in vorlage.json. */
export type Feldtyp = (typeof FELDTYPEN)[number] | 'video';

export interface AuswahlOption {
  wert: string;
  label: string;
}

export interface Feld {
  id: string;
  typ: Feldtyp;
  label: string;
  /** Überschrift, unter der das Formular das Feld zeigt, zum Beispiel "Gestaltung". Leer = ganz oben. */
  gruppe: string;
  beispiel: Feldwert;
  /** Nur bei "auswahl". */
  optionen?: AuswahlOption[];
  /** Nur bei "zahl". */
  min?: number;
  max?: number;
  schritt?: number;
  /** Nur bei "zahl": Beschriftung der Schnellknöpfe, die im Bereich "Live" um `schritt` weiter- oder zurückzählen. */
  knoepfe?: { minus: string; plus: string };
  /** Das Feld und seine Schnellknöpfe erscheinen nur, wenn ein anderes Feld diesen oder einen dieser Werte hat. */
  wenn?: { feld: string; wert: string | string[] };
  /** Nur bei "zahl": Diese Zahlen gehen auf 0, wenn der Plus-Knopf gedrückt wird, zum Beispiel die Punkte nach einem gewonnenen Satz. */
  dabeiNull?: string[];
  /** Nur bei "spieluhr". */
  spieluhr?: Spieluhr;
  /** Nur bei "darts": Textfelder mit den Namen der beiden Spieler. */
  spieler?: [string, string];
  /** Nur bei "liste": Die Einträge dürfen Videos sein und laufen auf Sendung nacheinander, siehe spots.ts. */
  videos?: boolean;
  /** Felder mit demselben Namen haben in der ganzen Produktion denselben Inhalt, zum Beispiel "spendenstand". */
  gemeinsam?: string;
}

/** Stand eines Felds vom Typ "uhr". */
export interface Uhrwert {
  modus: 'uhrzeit' | 'dauer';
  /** "09:00", leer = keine Uhrzeit eingestellt. */
  uhrzeit: string;
  /** Eingestellte Dauer in Sekunden. */
  dauer: number;
  /** Zeitpunkt, zu dem der Countdown endet (ms seit 1970, Uhr des Grafik-PCs). null = läuft nicht. */
  ziel: number | null;
  /** Restzeit in Millisekunden, wenn der Countdown nicht läuft. */
  rest: number;
}

/** Regeln eines Felds vom Typ "spieluhr", so wie sie in vorlage.json stehen. */
export interface Spieluhr {
  /** "auf" zählt über alle Abschnitte durch (Fußball), "ab" in jedem Abschnitt bis 0 (Basketball). */
  richtung: 'auf' | 'ab';
  /** Halbzeiten, Viertel oder Drittel. Mit eigener `dauer` in Sekunden, zum Beispiel für eine Verlängerung. */
  abschnitte: { name: string; dauer?: number }[];
  /** true: Nach dem Ende läuft die Uhr als Nachspielzeit weiter. Sonst bleibt sie stehen. */
  nachspielzeit: boolean;
  /** Mögliche Zeitstrafen in Sekunden. */
  strafen: number[];
  /** Länge einer Auszeit in Sekunden, 0 = keine. */
  auszeit: number;
  /** Textfelder mit den Namen der beiden Teams, für die Knöpfe. */
  teams: [string, string];
  /** Zahlen, die mit jedem neuen Abschnitt auf 0 gehen, zum Beispiel Teamfouls. */
  dabeiNull: string[];
}

/** Stand eines Felds vom Typ "spieluhr". */
export interface Spielwert {
  /** Nummer des Abschnitts, 0 = der erste. */
  abschnitt: number;
  /** Eingestellte Länge eines Abschnitts in Sekunden. */
  dauer: number;
  /** Zeitpunkt, zu dem dieser Abschnitt bei 0 begonnen hätte (Uhr des Grafik-PCs). null = die Uhr steht. */
  start: number | null;
  /** Gespielte Millisekunden in diesem Abschnitt, wenn die Uhr steht. */
  stand: number;
  /** Angezeigte Nachspielzeit in Minuten. */
  nachspiel: number;
  /** Zeitstrafen. `ende` in Millisekunden Spielzeit seit Beginn des Spiels. */
  strafen: { id: string; team: 0 | 1; ende: number }[];
  auszeit: { team: 0 | 1; ende: number } | null;
}

export interface Dartsstand {
  spieler: [{ rest: number; legs: number; saetze: number }, { rest: number; legs: number; saetze: number }];
  /** Wer gerade wirft. */
  dran: 0 | 1;
  /** Wer dieses Leg angefangen hat. */
  anwurf: 0 | 1;
  /** Punkte der letzten Aufnahme, 0 auch nach dem Überwerfen, null = noch keine. */
  letzter: number | null;
}
/** Stand eines Felds vom Typ "darts". */
export interface Dartswert extends Dartsstand {
  /** Punkte am Anfang eines Legs: 501 oder 301. */
  punkte: number;
  /** So viele Legs sind ein Satz. 0 = ohne Sätze. */
  legsProSatz: number;
  /** Stände davor, um eine falsche Eingabe zurückzunehmen. */
  vorher: Dartsstand[];
}

/** Bei "liste" ist der Wert die Kennung der Liste. */
export type Feldwert = string | number | Uhrwert | Spielwert | Dartswert;
/** Art einer Produktion für die Auswahl beim Anlegen, aus GET /api/arten. */
export interface ArtInfo {
  id: string;
  name: string;
  text: string;
  gruppe: string;
}

export type Felddaten = Record<string, Feldwert>;

/** Inhalt von vorlage.json nach der Prüfung, mit allen Standardwerten. */
export interface Vorlage {
  format: 1;
  name: string;
  beschreibung: string;
  ebene: number;
  aufloesung: Aufloesung;
  /** true: Die Vorlage passt sich selbst an jede Ausgabegröße an und wird nicht skaliert. */
  anpassbar: boolean;
  /** Wie lange stop() braucht, in Millisekunden. */
  ausblendDauer: number;
  /** Vorschlag für neue Grafiken: Sekunden, nach denen sie von selbst ausgehen. null = bleiben stehen. */
  standzeit: number | null;
  felder: Feld[];
}

export interface Meldung {
  text: string;
}

/** Eine Vorlage, wie die Produktion sie kennt: geprüft oder mit Fehlern. */
export interface VorlagenInfo {
  id: string;
  /** null, wenn vorlage.json fehlt oder nicht lesbar ist. */
  vorlage: Vorlage | null;
  fehler: string[];
  warnungen: string[];
  /** true: Es gibt eine index.html, aber noch keine Feldbeschreibung. Die Oberfläche hilft beim Einrichten. */
  einrichten?: boolean;
  /** true: Video-Vorlage, die sich im Programm einrichten lässt. */
  video?: boolean;
}

export interface ProduktionDatei {
  format: 1;
  name: string;
  aufloesung: Aufloesung;
  /** Fehlt, wenn die Produktion nicht im Archiv liegt. */
  archiviert?: true;
}

export interface ProduktionKurz {
  id: string;
  name: string;
  aufloesung: Aufloesung;
  /** Liegt im Archiv: nur noch dort zu sehen, die Dateien bleiben unverändert. */
  archiviert: boolean;
  fehler: string[];
  /** Ordner, in dem sie liegt, wenn das nicht der Standardordner ist. */
  ordner?: string;
  /** Ihr Ordner ist gerade nicht erreichbar, zum Beispiel weil ein Laufwerk nicht angeschlossen ist. */
  fehlt?: true;
}

/** Wo neue Produktionen entstehen. */
export interface SpeicherortStand {
  standard: string;
  erreichbar: boolean;
  /** false, wenn der Ordner geändert wurde. */
  urspruenglich: boolean;
}

/** Eine vorbereitete Grafik: Vorlage mit fertig ausgefüllten Feldern. */
export interface Eintrag {
  id: string;
  vorlage: string;
  /** Eigener Name für die Übersicht, leer = aus den Feldern ablesen. */
  name: string;
  /** Überschrift, unter der die Grafik einsortiert ist, zum Beispiel "Vormittag". Leer = ohne. */
  gruppe: string;
  /** null = Standard-Ebene der Vorlage. */
  ebene: number | null;
  /** Sekunden, nach denen die Grafik von selbst ausgeht. null = bleibt stehen. */
  standzeit: number | null;
  /** true = Teil des Ablaufs, den "Weiter" durchgeht. false = jederzeit von Hand, zum Beispiel Sponsoren. */
  imAblauf: boolean;
  /** Taste, die die Grafik im Bereich "Live" ein- und ausblendet: eine Ziffer oder ein Buchstabe. Leer = keine. */
  taste: string;
  /** Tabelle und Zeile, aus der die Grafik stammt. Beim erneuten Einlesen wird sie daran wiedererkannt. */
  herkunft: { quelle: string; schluessel: string } | null;
  daten: Felddaten;
}

/** Ein Eintrag einer Liste, zum Beispiel ein Sponsor. */
export interface ListenEintrag {
  id: string;
  name: string;
  /** Freier Zusatz, zum Beispiel "Hauptsponsor". */
  text: string;
  /** Pfad im Medienordner, leer = ohne Bild. */
  bild: string;
  /** Pfad im Medienordner. Nur in Listen, die eine Grafik nacheinander abspielt. */
  video?: string;
  aktiv: boolean;
}

export interface Liste {
  id: string;
  name: string;
  eintraege: ListenEintrag[];
  /** Nicht leer, wenn die Datei beschädigt ist. Dann wird sie nicht überschrieben. */
  fehler: string[];
}

/** Ein Video im Medienordner, das sich als MAZ abspielen lässt. */
export interface VideoInfo {
  /** Pfad im Medienordner. */
  pfad: string;
  groesse: number;
  /** Länge in Millisekunden. */
  dauer: number;
  breite: number;
  hoehe: number;
  ton: boolean;
  /** true: Das Video hat durchsichtige Stellen. */
  transparent: boolean;
  /** Warum sich das Video nicht abspielen lässt, leer = alles gut. */
  fehler: string;
  hinweis: string;
}

/** Stand einer laufenden MAZ. Alle Zeiten in Millisekunden. */
export interface MazStand {
  dauer: number;
  /** Zeitpunkt, zu dem das Video bei 0 stand (Uhr des Grafik-PCs), kurz nach dem Einblenden in der Zukunft. null = angehalten. */
  start: number | null;
  /** Stelle, an der das Video angehalten ist. */
  position: number;
}

/** Der Eintrag einer Werbeliste, der gerade läuft. */
export interface SpotStand {
  /** Kennung des Eintrags. */
  id: string;
  /** Sein Platz unter den Einträgen, die laufen. */
  nr: number;
  /** Beginn (Uhr des Grafik-PCs), beim ersten kurz in der Zukunft. */
  start: number;
  dauer: number;
}

/** Wo der Ton der Videos zu hören ist. Vorschau, Maske und alle übrigen Ausgaben bleiben stumm. */
export interface TonWunsch {
  /** In jeder Ausgabeseite, die OBS oder vMix geöffnet hat. */
  obs: boolean;
  /** Gerät am Grafik-PC, auch HDMI oder ein Audio-Interface. null = keines. */
  geraet: TonGeraet | null;
  /** Zusammen mit dem Bild, solange die Ausgabe eingeschaltet ist. */
  ndi: boolean;
  sdi: boolean;
}
export interface TonGeraet {
  id: string;
  name: string;
}
export interface TonStand extends TonWunsch {
  /** Warum das gewählte Gerät gerade nicht spielt, leer = alles gut. */
  fehler: string;
}

export interface Produktion extends ProduktionKurz {
  vorlagen: VorlagenInfo[];
  /** Vorbereitete Grafiken in der Reihenfolge des Ablaufs. */
  eintraege: Eintrag[];
  /** Gemeinsame Listen, zum Beispiel Sponsoren. */
  listen: Liste[];
  /** Videos im Medienordner. */
  videos: VideoInfo[];
  /** Nicht leer, wenn ablauf.json beschädigt ist. Dann wird sie nicht überschrieben. */
  ablaufFehler: string[];
}

/** Was auf einer Ebene gerade zu sehen ist. */
export interface EbeneZustand {
  ebene: number;
  vorlage: string;
  daten: Felddaten;
  /** Wird bei jedem Einblenden neu vergeben. Gleiche Instanz = gleiche Einblendung. */
  instanz: number;
  /** Zählt next()-Befehle dieser Einblendung. */
  schritt: number;
  /** Zeitpunkt des Einblendens (ms seit 1970, Uhr des Grafik-PCs). */
  seit: number;
  /** Kennung der vorbereiteten Grafik, null bei spontanen Grafiken. */
  eintrag: string | null;
  /** Zeitpunkt, zu dem die Grafik von selbst ausgeht, null = bleibt stehen. */
  bis: number | null;
  /** Nur bei einer MAZ. */
  maz: MazStand | null;
  /** Nur bei einer Grafik, die eine Liste aus Videos und Bildern abspielt. */
  spot?: SpotStand | null;
}

/** Ebene mit allem, was die Ausgabeseite zum Abspielen braucht. */
export interface EbeneAusgabe extends EbeneZustand {
  url: string;
  aufloesung: Aufloesung;
  anpassbar: boolean;
  ausblendDauer: number;
  name: string;
}

export interface ZustandNachricht {
  art: 'zustand';
  version: number;
  serverZeit: number;
  produktion: Produktion | null;
  ebenen: EbeneAusgabe[];
  /** Zählt hoch, wenn die Vorlagen neu eingelesen wurden. Vorschaubilder laden dann neu. */
  vorlagenStand: number;
  /** Zählt hoch, wenn sich der Medienordner geändert hat. */
  medienStand: number;
  /** Zuletzt gezeigter Eintrag des Ablaufs. "Weiter" macht dahinter weiter. */
  ablaufPosition: string | null;
  ton: TonStand;
  /** Hat OBS, vMix oder ein Browser die Ausgabe geöffnet? Nur dann spielt dort auch der Ton. */
  obsOffen: boolean;
  /** "reserve": Dieser PC läuft nur mit. Seine Ausgaben bekommen keine Ebenen. */
  rolle: Rolle;
  /** Wo es weitergeht, wenn dieser PC ausfällt. null = kein zweiter PC eingerichtet. */
  ausweich: Ausweich | null;
}

export interface VorlagenFehlerNachricht {
  art: 'vorlagenfehler';
  ebene: number;
  vorlage: string;
  text: string;
  zeit: number;
}

/** Mehr als 1 heißt übersteuert. Höhere Werte als dieser kommen nicht vor. */
export const MAX_PEGEL = 8;

/** Lautstärke, die eine Ausgabe gerade wirklich abspielt. Kommt nur, solange dort ein Video mit Ton läuft. */
export interface PegelNachricht {
  art: 'pegel';
  weg: 'obs' | 'geraet' | 'ndi' | 'sdi';
  /** Spitzen links und rechts, 1 = Vollaussteuerung. */
  werte: [number, number];
}

/** Lebenszeichen. Ein PC, dem der Strom ausgeht, meldet sich nicht ab, er schweigt nur noch. */
export interface PulsNachricht {
  art: 'puls';
}
/** Abstand der Lebenszeichen, und so lange darf es still sein, bevor eine Seite die Verbindung aufgibt. */
export const PULS = 1000;
export const STILLE = 4000;

/** "haupt": Dieser PC sendet, auch ohne zweiten PC. "reserve": Er läuft als Notfall-PC mit und sendet nicht. */
export type Rolle = 'haupt' | 'reserve';
export interface Ausweich {
  /** Kennung des PCs, von dem diese Nachricht kommt. Nur ein PC, der zu ihm gehört, darf übernehmen. */
  pc: string;
  /** "192.168.0.12:8090", bei mehreren Netzwerken alle Adressen des anderen PCs. */
  adressen: string[];
}
/** Antwort auf GET /api/notfall/rolle, ohne PIN und von jeder Seite aus lesbar. */
export interface RolleAntwort {
  programm: 'offline-grafiktool';
  /** Sprache zwischen den beiden PCs. Nur bei gleichem Format verstehen sie sich. */
  format: number;
  version: string;
  pc: string;
  name: string;
  /** Kennung des zweiten PCs, null = keiner. */
  partner: string | null;
  rolle: Rolle;
  /** Zählt bei jeder Übernahme hoch. Senden beide, hat der mit der höheren Zahl zuletzt übernommen. */
  amtszeit: number;
}
export interface Menge {
  dateien: number;
  bytes: number;
}
/** Was dem Notfall-PC noch fehlt. */
export interface KopieStand {
  /** false, solange noch nicht alles verglichen ist. */
  geprueft: boolean;
  /** Produktion, die gerade gewählt ist. */
  aktiv: Menge;
  /** Alle anderen Produktionen. */
  andere: Menge;
  fehler: string;
  /** Ordner, in dem Dateien dieses PCs liegen, die der Abgleich ersetzt hat. Leer = keine ersetzt. */
  gesichert: string;
}
export interface NotfallStand {
  rolle: Rolle;
  /** Name dieses PCs. */
  name: string;
  /** null = kein zweiter PC eingerichtet. */
  partner: { name: string; adressen: string[] } | null;
  verbunden: boolean;
  /** Wann der andere PC zuletzt zu hören war (Uhr dieses PCs), null = seit dem Start nicht. */
  kontakt: number | null;
  /** Warum keine Verbindung zustande kommt, leer = der andere PC antwortet einfach nicht. */
  fehler: string;
  kopie: KopieStand | null;
  /** Um so viele Millisekunden geht die Uhr des Haupt-PCs vor. Nur auf dem Notfall-PC. */
  versatz: number;
  /** true: Beide PCs senden. */
  konflikt: boolean;
  /** Version des anderen PCs, wenn sie abweicht. */
  andereVersion: string | null;
}
/** Nur an Bedienoberflächen. */
export interface NotfallNachricht extends NotfallStand {
  art: 'notfall';
}

/** Was dieser Bedienplatz rückgängig machen und wiederholen kann, null = nichts. Nur an Bedienoberflächen. */
export interface VerlaufNachricht {
  art: 'verlauf';
  zurueck: string | null;
  vor: string | null;
}

export type ServerNachricht = VerlaufNachricht | ZustandNachricht | VorlagenFehlerNachricht | AusgabenNachricht | PegelNachricht | PulsNachricht | NotfallNachricht | UpdateNachricht;

export interface Adresse {
  name: string;
  url: string;
}

export interface Info {
  version: string;
  port: number;
  datenOrdner: string;
  bedienung: Adresse[];
  ausgabe: Adresse[];
  /** true, wenn das Programm Ordner im Explorer oder Finder öffnen kann. */
  ordnerOeffnen: boolean;
  /** true, wenn das Programm nach einem Ordner fragen kann. */
  ordnerWaehlen: boolean;
  /** true, wenn gelöschte Produktionen in den Papierkorb kommen. Sonst sind sie sofort weg. */
  papierkorb: boolean;
  /** true, wenn die Bedienoberfläche auf dem Grafik-PC selbst läuft und nicht auf einem anderen Gerät. */
  amGrafikPc?: boolean;
  /** Adresse der Moduldatei für Companion, null in einem Bau ohne Modul. */
  companionModul: string | null;
}

/** Was ein Bildschirm zeigt: die Grafiken auf einer Farbe, oder ihre Deckkraft als Schwarz-Weiß-Bild für den Bildmischer. */
export const BILD_ARTEN = [
  { art: 'schwarz', name: 'Bild auf Schwarz' },
  { art: 'gruen', name: 'Bild auf Grün' },
  { art: 'blau', name: 'Bild auf Blau' },
  { art: 'maske', name: 'Maske (Schwarz-Weiß)' },
] as const;
export type BildArt = (typeof BILD_ARTEN)[number]['art'];

/** So merkt sich das Programm einen Bildschirm, auch wenn er gerade nicht angeschlossen ist. */
export interface BildschirmWunsch {
  id: string;
  name: string;
  art: BildArt;
}
export interface Bildschirm {
  id: string;
  name: string;
  angeschlossen: boolean;
  breite: number;
  hoehe: number;
  hertz: number;
  /** true, wenn auf diesem Bildschirm die Bedienoberfläche des Programms liegt. */
  bedienung: boolean;
  /** Was er zeigt, null = keine Ausgabe. */
  art: BildArt | null;
}
/** Bilder pro Sekunde für NDI. */
export const NDI_RATEN = [25, 30, 50, 60] as const;
export interface NdiStand {
  an: boolean;
  rate: number;
  /** So heißt die Quelle in vMix und OBS, dort steht der Name des PCs davor. */
  name: string;
  /** false, wenn die NDI-Runtime auf diesem PC nicht installiert ist. */
  installiert: boolean;
  /** Wie viele Geräte das Bild gerade abnehmen. */
  empfaenger: number;
  fehler: string | null;
}

/** Was die SDI-Karte ausgibt. Bild und Maske zusammen braucht zwei Anschlüsse der Karte. */
export const SDI_ARTEN = [{ art: 'bildmaske', name: 'Bild und Maske' }, ...BILD_ARTEN] as const;
export type SdiArt = (typeof SDI_ARTEN)[number]['art'];

/** Videoformate für SDI. `rate` = neue Bilder pro Sekunde, bei Halbbildern (i) stecken je zwei davon in einem Vollbild. */
export const SDI_FORMATE = [
  { format: '1080p50', name: '1080p50', breite: 1920, hoehe: 1080, rate: 50, halbbilder: false },
  { format: '1080i50', name: '1080i50', breite: 1920, hoehe: 1080, rate: 50, halbbilder: true },
  { format: '1080p25', name: '1080p25', breite: 1920, hoehe: 1080, rate: 25, halbbilder: false },
  { format: '1080p60', name: '1080p60', breite: 1920, hoehe: 1080, rate: 60, halbbilder: false },
  { format: '1080p5994', name: '1080p59,94', breite: 1920, hoehe: 1080, rate: 60, halbbilder: false },
  { format: '1080i5994', name: '1080i59,94', breite: 1920, hoehe: 1080, rate: 60, halbbilder: true },
  { format: '1080p30', name: '1080p30', breite: 1920, hoehe: 1080, rate: 30, halbbilder: false },
  { format: '1080p2997', name: '1080p29,97', breite: 1920, hoehe: 1080, rate: 30, halbbilder: false },
  { format: '720p50', name: '720p50', breite: 1280, hoehe: 720, rate: 50, halbbilder: false },
  { format: '720p60', name: '720p60', breite: 1280, hoehe: 720, rate: 60, halbbilder: false },
  { format: '720p5994', name: '720p59,94', breite: 1280, hoehe: 720, rate: 60, halbbilder: false },
] as const;
export type SdiFormat = (typeof SDI_FORMATE)[number]['format'];

/** Ein Ausgang einer DeckLink-Karte, so wie ihn der Blackmagic-Treiber meldet. */
export interface SdiGeraet {
  id: string;
  name: string;
  formate: SdiFormat[];
  /** Formate für Bild und Maske zusammen. Leer, wenn der Ausgang nur einen Anschluss hat. */
  formateMaske: SdiFormat[];
}
export interface SdiWunsch {
  geraet: string | null;
  art: SdiArt;
  format: SdiFormat;
}
export interface SdiStand extends SdiWunsch {
  /** false, wenn der Blackmagic-Treiber fehlt. null, solange das Programm noch sucht. */
  installiert: boolean | null;
  geraete: SdiGeraet[];
  /** Name des gewählten Ausgangs, auch wenn er gerade fehlt. */
  name: string;
  laeuft: boolean;
  fehler: string | null;
}
export interface AusgabenStand {
  bildschirme: Bildschirm[];
  ndi: NdiStand;
  sdi: SdiStand;
}
/** Nur an Bedienoberflächen. */
export interface AusgabenNachricht extends AusgabenStand {
  art: 'ausgaben';
}

/** Neue Versionen des Programms, siehe updates.ts. */
export interface UpdateStand {
  /** Die laufende Version. */
  version: string;
  automatisch: boolean;
  phase: 'bereit' | 'sucht' | 'laedt' | 'installiert';
  /** Fortschritt beim Herunterladen, 0 bis 1. */
  anteil: number;
  neu: { version: string; datum: string; text: string; groesse: number } | null;
  /** Zeitpunkt der letzten Suche, die geklappt hat. */
  zuletzt: number | null;
  fehler: string | null;
  /** So endet der Name der Datei, die zu dieser Installation passt. */
  endung: string;
}
/** Nur an die Bedienoberfläche am Grafik-PC selbst. */
export interface UpdateNachricht extends UpdateStand {
  art: 'updates';
}

/** Bedienung von anderen Geräten: ohne Hürde, nur mit PIN oder gar nicht. */
export type ZugriffModus = 'frei' | 'pin' | 'aus';
export interface ZugriffEinstellung {
  modus: ZugriffModus;
  pin: string;
}
/** Warum dieses Gerät nicht bedienen darf. null = es darf. */
export interface Zugang {
  grund: 'pin' | 'gesperrt' | 'aus' | null;
  fehler?: string;
}

export const AUFLOESUNGEN: { name: string; aufloesung: Aufloesung }[] = [
  { name: 'HD 720p', aufloesung: { breite: 1280, hoehe: 720 } },
  { name: 'Full HD 1080p', aufloesung: { breite: 1920, hoehe: 1080 } },
  { name: 'QHD 1440p', aufloesung: { breite: 2560, hoehe: 1440 } },
  { name: '4K UHD 2160p', aufloesung: { breite: 3840, hoehe: 2160 } },
];

export const STANDARD_AUFLOESUNG: Aufloesung = { breite: 1920, hoehe: 1080 };
export const MIN_SEITE = 16;
export const MAX_SEITE = 8192;
export const MAX_EBENE = 20;
/** Längste Standzeit in Sekunden. */
export const MAX_STANDZEIT = 3600;
