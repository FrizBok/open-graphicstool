// Fernsteuerung für Companion und Stream Deck. Das Tool beschreibt hier selbst, was es gerade kann: Befehle, Rückmeldungen,
// Variablen und fertige Tasten. Das Companion-Modul kennt keine einzige Funktion des Tools, es zeigt nur diese Beschreibung an.
// Neue Funktion für Companion = hier ergänzen, das Modul bleibt, wie es ist. Format: docs/companion.md.
// Reine Logik ohne Netzwerk, die Leitung zu Companion liegt in steuerleitung.ts.

import { bedingungGilt, gruppeAus, gruppiert, restSekunden, dauerText, titelAusDaten, titelVon, uhrzeitIn, vorlageVon } from '../ui/helfer.ts';
import { naechster } from './ablauf.ts';
import { EingabeFehler } from './fehler.ts';
import { istSchleife, MAZ_ID, mazPosition } from './maz.ts';
import { MAX_EBENE, type EbeneAusgabe, type Eintrag, type Feld, type Produktion, type ProduktionKurz, type Rolle, type Spielwert, type Uhrwert } from './typen.ts';
import { anzeige, normalisiereSpieluhr, spieluhrLaeuft } from './spieluhr.ts';
import { normalisiereUhr, stelleUhr } from './uhr.ts';

// ----- Format -----

export interface SteuerOption {
  id: string;
  typ: 'auswahl' | 'text' | 'zahl' | 'schalter';
  label: string;
  hilfe?: string;
  standard: string | number | boolean;
  optionen?: { wert: string; label: string }[];
  min?: number;
  max?: number;
  /** Nur anzeigen, wenn eine andere Option einen dieser Werte hat. */
  wenn?: { option: string; werte: string[] };
}
export interface Befehl {
  id: string;
  name: string;
  hilfe: string;
  optionen: SteuerOption[];
}
/** Trifft zu, wenn der Schlüssel aus `id` und den Werten der Optionen, mit ":" verbunden, in `Werte.an` steht. */
export interface Rueckmeldung extends Befehl {
  aussehen: Aussehen;
}
export interface Aussehen {
  grund?: string;
  text?: string;
  rand?: string;
}
export type Optionswerte = Record<string, string | number | boolean>;
export interface Aufruf {
  befehl: string;
  werte: Optionswerte;
}
export interface Taste {
  id: string;
  gruppe: string;
  /** Zwischenüberschrift innerhalb der Gruppe, leer = ohne. */
  untergruppe: string;
  name: string;
  /** Bild aus `symbole` über dem Text, oder stattdessen ein kurzer Text. */
  symbol?: string;
  kopf?: string;
  /** Beschriftung. {name} steht für eine Variable. */
  text: string;
  /** Beschriftung, solange eine Variable unbekannt ist, zum Beispiel in einer anderen Produktion. */
  ersatz: string;
  druecken: Aufruf[];
  links?: Aufruf[];
  rechts?: Aufruf[];
  /** Spätere Einträge gewinnen. */
  leuchtet: { rueckmeldung: string; werte: Optionswerte; aussehen: Aussehen }[];
}
export interface Beschreibung {
  art: 'beschreibung';
  format: 1;
  programm: string;
  befehle: Befehl[];
  rueckmeldungen: Rueckmeldung[];
  variablen: { id: string; name: string }[];
  gruppen: { id: string; name: string; hilfe: string }[];
  tasten: Taste[];
  symbole: Record<string, string>;
}
export interface Werte {
  variablen: Record<string, string | number>;
  an: string[];
}

/** Alles, woraus sich Beschreibung und Werte ergeben. */
export interface SteuerQuelle {
  produktion: Produktion | null;
  produktionen: ProduktionKurz[];
  ebenen: EbeneAusgabe[];
  ablaufPosition: string | null;
  notfall?: {
    /** Rolle des PCs, mit dem Companion verbunden ist. */
    rolle: Rolle;
    /** Name des anderen PCs, null = keiner eingerichtet. */
    partner: string | null;
    verbunden: boolean;
    konflikt: boolean;
    /** Alle Dateien sind kopiert. */
    vollstaendig: boolean;
  };
}

/** Was der Kern für die Befehle bereitstellt. */
export interface SteuerDienste {
  quelle(): SteuerQuelle;
  zeige(eintrag: string): unknown;
  blendeAus(eintrag: string): unknown;
  ebeneAus(ebene: number): unknown;
  allesAus(): unknown;
  ablaufWeiter(): unknown;
  ablaufVonVorn(): unknown;
  schritt(ebene: number): unknown;
  uhr(befehl: Record<string, unknown>): Promise<unknown>;
  zahl(befehl: Record<string, unknown>): Promise<unknown>;
  maz(befehl: Record<string, unknown>): unknown;
  setzeFeld(eintrag: string, feld: string, wert: string): Promise<unknown>;
  schalteListe(liste: string, id: string, aktiv: boolean | null): Promise<unknown>;
  waehleProduktion(id: string): Promise<unknown>;
  neuEinlesen(): Promise<unknown>;
  notfallUebernehmen(): Promise<unknown>;
}

// ----- Aussehen: Rot heißt immer und nur "auf Sendung" -----

const AUF_SENDUNG: Aussehen = { grund: '#db2f27', text: '#ffffff', rand: '#db2f27' };
const ALS_NAECHSTES: Aussehen = { rand: '#ededee' };
/** Heller Grund mit weißem Symbol, zum Beispiel ein laufender Countdown. */
const AKTIV: Aussehen = { grund: '#5a5e64', rand: '#5a5e64' };
const EINGESCHALTET: Aussehen = { grund: '#ededee', text: '#1b1c1e', rand: '#ededee' };

// ----- Kennungen -----

const LAUFEND = 'laufend';
const REIHEN = ['ablauf', 'jederzeit'] as const;
type Reihe = (typeof REIHEN)[number];
/** So viele Platz-Tasten gibt es mindestens, damit ein leeres Stream Deck schon vorbereitet werden kann. */
const PLAETZE: Record<Reihe, number> = { ablauf: 32, jederzeit: 16 };
const platzZahl = (reihe: Reihe, belegt: number) => Math.max(PLAETZE[reihe], Math.ceil(belegt / 16) * 16);
const reiheVon = (p: Produktion | null, reihe: string): Eintrag[] => p?.eintraege.filter((e) => e.imAblauf === (reihe !== 'jederzeit')) ?? [];

/** Companion erlaubt in Variablen nur Buchstaben, Ziffern und _. Geänderte Namen bekommen eine Prüfzahl, damit keine zwei gleich heißen. */
export function varId(...teile: string[]): string {
  const roh = teile.join('_');
  const sauber = roh.replace(/[^A-Za-z0-9_]/g, '_');
  if (sauber === roh) return roh;
  let h = 5381;
  for (const z of roh) h = ((h * 33) ^ z.codePointAt(0)!) >>> 0;
  return `${sauber}_${h.toString(36)}`;
}
const feldId = (e: Eintrag, f: Feld) => `${e.id}/${f.id}`;
/** "eintrag/feld". Feldkennungen enthalten nie einen Schrägstrich, Eintragskennungen aus Dateien vielleicht. */
function trenneFeld(wert: unknown): { eintrag: string; feld: string } {
  const text = String(wert ?? '');
  const i = text.lastIndexOf('/');
  if (i < 1) throw new EingabeFehler('Bitte zuerst ein Feld auswählen.');
  return { eintrag: text.slice(0, i), feld: text.slice(i + 1) };
}

const ohneKlammer = (label: string) => label.replace(/\s*\(.*\)$/, '');
const uhrVon = (feld: Feld, wert: unknown) => normalisiereUhr(wert) ?? (feld.beispiel as Uhrwert);

function felder(p: Produktion | null, passt: (f: Feld) => boolean): { e: Eintrag; f: Feld; titel: string }[] {
  if (!p) return [];
  return p.eintraege.flatMap((e) => {
    const v = vorlageVon(p, e.vorlage);
    return (v?.felder ?? []).filter(passt).map((f) => ({ e, f, titel: titelVon(e, v) }));
  });
}
const istUhr = (f: Feld) => f.typ === 'uhr';
const istZahl = (f: Feld) => f.typ === 'zahl';
const istSpieluhr = (f: Feld) => f.typ === 'spieluhr';
const spielVon = (f: Feld, wert: unknown) => normalisiereSpieluhr(f.spieluhr!, wert) ?? (f.beispiel as Spielwert);
const spielText = (f: Feld, w: Spielwert, jetzt: number) => {
  const a = anzeige(f.spieluhr!, w, jetzt);
  return a.ueber ? `${a.text} +${a.ueber}` : a.text;
};

/** Der Countdown, den man gerade sieht: auf der obersten Ebene mit einer Uhr. */
function laufendeUhr(q: SteuerQuelle): { ebene: EbeneAusgabe; feld: Feld } | null {
  for (const ebene of [...q.ebenen].sort((a, b) => b.ebene - a.ebene)) {
    const feld = q.produktion && vorlageVon(q.produktion, ebene.vorlage)?.felder.find(istUhr);
    if (feld) return { ebene, feld };
  }
  return null;
}

/** Die MAZ, die man gerade sieht: die oberste, oder die einer bestimmten Grafik. */
const laufendeMaz = (q: SteuerQuelle, eintrag: string = LAUFEND) => [...q.ebenen].sort((a, b) => b.ebene - a.ebene).find((x) => x.maz && (eintrag === LAUFEND || x.eintrag === eintrag)) ?? null;

const titelAufEbene = (p: Produktion, x: EbeneAusgabe) => {
  const v = vorlageVon(p, x.vorlage);
  const e = p.eintraege.find((y) => y.id === x.eintrag);
  return e ? titelVon({ ...e, daten: x.daten }, v) : titelAusDaten(v, x.daten) || x.name;
};

// ----- Beschreibung -----

const MODUS: SteuerOption = {
  id: 'modus',
  typ: 'auswahl',
  label: 'Verhalten',
  standard: 'umschalten',
  optionen: [
    { wert: 'umschalten', label: 'Umschalten (ein und aus)' },
    { wert: 'ein', label: 'Nur einblenden' },
    { wert: 'aus', label: 'Nur ausblenden' },
  ],
};
const auswahl = (id: string, label: string, optionen: { wert: string; label: string }[], mehr: Partial<SteuerOption> = {}): SteuerOption => ({
  id,
  typ: 'auswahl',
  label,
  standard: optionen[0]?.wert ?? '',
  optionen: optionen.length ? optionen : [{ wert: '', label: 'Noch nichts vorhanden' }],
  ...mehr,
});
const REIHE = auswahl('reihe', 'Reihe', [
  { wert: 'ablauf', label: 'Ablauf' },
  { wert: 'jederzeit', label: 'Jederzeit (außerhalb des Ablaufs)' },
]);
const PLATZ: SteuerOption = { id: 'platz', typ: 'zahl', label: 'Platz', standard: 1, min: 1, max: 2000 };
const EBENE: SteuerOption = { id: 'ebene', typ: 'zahl', label: 'Ebene', standard: 1, min: 1, max: MAX_EBENE };

const SYMBOL_JE_GRUPPE: Record<string, string> = { Bauchbinden: 'bauchbinde', Vollbilder: 'vollbild', MAZen: 'maz', Sponsoren: 'logo' };

export function beschreibe(q: SteuerQuelle, programm: string, symbole: Record<string, string> = {}): Beschreibung {
  const p = q.produktion;
  const eintraege = p?.eintraege ?? [];
  const name = (e: Eintrag) => titelVon(e, vorlageVon(p!, e.vorlage));
  const uhren = felder(p, istUhr);
  const zahlen = felder(p, istZahl);
  const spieluhren = felder(p, istSpieluhr);
  const listen = p?.listen ?? [];

  const GRAFIK = auswahl(
    'grafik',
    'Grafik',
    eintraege.map((e) => {
      const v = vorlageVon(p!, e.vorlage);
      return { wert: e.id, label: v && v.name !== name(e) ? `${name(e)} (${v.name})` : name(e) };
    }),
  );
  const mitLaufend = (label: string, optionen: { wert: string; label: string }[]) => [{ wert: LAUFEND, label }, ...optionen];
  const UHR = auswahl('uhr', 'Countdown', mitLaufend('Countdown, der gerade auf Sendung ist', uhren.map(({ e, f, titel }) => ({ wert: feldId(e, f), label: `${titel}: ${ohneKlammer(f.label)}` }))));
  const SPIELUHR = auswahl('spieluhr', 'Spieluhr', spieluhren.map(({ e, f, titel }) => ({ wert: feldId(e, f), label: `${titel}: ${ohneKlammer(f.label)}` })));
  const mazen = eintraege.filter((e) => e.vorlage === MAZ_ID);
  const MAZ = auswahl('maz', 'MAZ', mitLaufend('MAZ, die gerade auf Sendung ist', mazen.map((e) => ({ wert: e.id, label: name(e) }))));
  const LOGO = auswahl('eintrag', 'Eintrag', listen.flatMap((l) => l.eintraege.map((x) => ({ wert: `${l.id}/${x.id}`, label: `${l.name}: ${x.name || x.bild || x.id}` }))));
  const PRODUKTION = auswahl('produktion', 'Produktion', q.produktionen.map((x) => ({ wert: x.id, label: x.name })));

  const befehle: Befehl[] = [
    { id: 'grafik', name: 'Grafik ein- oder ausblenden', hilfe: 'Gehört fest zu dieser einen Grafik, auch wenn sich die Reihenfolge ändert.', optionen: [GRAFIK, MODUS] },
    {
      id: 'platz',
      name: 'Grafik auf einem Platz ein- oder ausblenden',
      hilfe: 'Richtet sich nach der aktuellen Liste: Platz 1 ist immer die erste Grafik, in jeder Produktion. Ist der Platz leer, passiert nichts.',
      optionen: [REIHE, PLATZ, MODUS],
    },
    {
      id: 'ablauf',
      name: 'Ablauf: Weiter',
      hilfe: '„Weiter“ blendet die letzte Grafik des Ablaufs aus und die nächste ein. „Von vorn“ ändert auf Sendung nichts.',
      optionen: [
        auswahl('aktion', 'Aktion', [
          { wert: 'weiter', label: 'Weiter' },
          { wert: 'von-vorn', label: 'Von vorn beginnen' },
        ]),
      ],
    },
    { id: 'alles-aus', name: 'Alles ausblenden', hilfe: '', optionen: [] },
    { id: 'ebene-aus', name: 'Ebene ausblenden', hilfe: 'Blendet aus, was gerade auf dieser Ebene läuft.', optionen: [EBENE] },
    {
      id: 'schritt',
      name: 'Nächster Schritt einer laufenden Grafik',
      hilfe: 'Blättert mehrstufige Grafiken weiter, zum Beispiel die nächste Seite oder das nächste Logo. Die Grafik muss auf Sendung sein.',
      optionen: [{ ...GRAFIK, optionen: mitLaufend('Oberste Grafik auf Sendung', eintraege.length ? GRAFIK.optionen! : []), standard: LAUFEND }],
    },
    {
      id: 'uhr',
      name: 'Countdown bedienen',
      hilfe: 'Wirkt sofort, auch auf Sendung.',
      optionen: [
        UHR,
        auswahl('aktion', 'Aktion', [
          { wert: 'plus', label: 'Zeit dazu oder abziehen' },
          { wert: 'ab-jetzt', label: 'Ab jetzt so viele Minuten' },
          { wert: 'uhrzeit', label: 'Bis zu einer Uhrzeit' },
          { wert: 'start-stopp', label: 'Start / Anhalten' },
          { wert: 'start', label: 'Start' },
          { wert: 'anhalten', label: 'Anhalten' },
          { wert: 'zuruecksetzen', label: 'Zurücksetzen' },
        ]),
        { id: 'minuten', typ: 'zahl', label: 'Minuten (zum Abziehen mit Minus)', standard: 1, min: -1440, max: 1440, wenn: { option: 'aktion', werte: ['plus', 'ab-jetzt'] } },
        { id: 'uhrzeit', typ: 'text', label: 'Uhrzeit (HH:MM)', standard: '18:00', wenn: { option: 'aktion', werte: ['uhrzeit'] } },
      ],
    },
    {
      id: 'spieluhr',
      name: 'Spieluhr bedienen',
      hilfe: 'Wirkt sofort, auch wenn der Spielstand gerade nicht zu sehen ist.',
      optionen: [
        SPIELUHR,
        auswahl('aktion', 'Aktion', [
          { wert: 'umschalten', label: 'Start / Anhalten' },
          { wert: 'start', label: 'Start' },
          { wert: 'anhalten', label: 'Anhalten' },
          { wert: 'plus', label: 'Angezeigte Zeit ändern' },
          { wert: 'abschnitt', label: 'Nächster Abschnitt' },
        ]),
        { id: 'sekunden', typ: 'zahl', label: 'Sekunden (zum Zurückstellen mit Minus)', standard: 1, min: -3600, max: 3600, wenn: { option: 'aktion', werte: ['plus'] } },
      ],
    },
    {
      id: 'maz',
      name: 'MAZ bedienen',
      hilfe: 'Hält ein Video an, spielt es weiter oder springt darin. Die MAZ muss auf Sendung sein, einblenden geht mit „Grafik ein- oder ausblenden“.',
      optionen: [
        MAZ,
        auswahl('aktion', 'Aktion', [
          { wert: 'umschalten', label: 'Pause / Weiterspielen' },
          { wert: 'pause', label: 'Pause' },
          { wert: 'start', label: 'Weiterspielen' },
          { wert: 'von-vorn', label: 'Von vorn' },
          { wert: 'springen', label: 'Vor- oder zurückspringen' },
        ]),
        { id: 'sekunden', typ: 'zahl', label: 'Sekunden (zurück mit Minus)', standard: 10, min: -36000, max: 36000, wenn: { option: 'aktion', werte: ['springen'] } },
      ],
    },
    {
      id: 'zahl',
      name: 'Zahl weiterzählen oder setzen',
      hilfe: 'Zum Beispiel Tore, Punkte oder der aktuelle Programmpunkt. Wirkt sofort, auch auf Sendung.',
      optionen: [
        auswahl('feld', 'Zahl', zahlen.map(({ e, f, titel }) => ({ wert: feldId(e, f), label: `${titel}: ${ohneKlammer(f.label)}` }))),
        auswahl('aktion', 'Aktion', [
          { wert: 'plus', label: 'Weiterzählen (zum Abziehen mit Minus)' },
          { wert: 'setzen', label: 'Auf diesen Wert setzen' },
        ]),
        { id: 'wert', typ: 'zahl', label: 'Zahl', standard: 1, min: -1000000, max: 1000000 },
      ],
    },
    {
      id: 'feld',
      name: 'Inhalt einer Grafik ändern',
      hilfe: 'Schreibt einen neuen Wert in ein Feld, auch aus Variablen anderer Geräte. Wirkt sofort, auch auf Sendung, und bleibt gespeichert.',
      optionen: [
        auswahl('feld', 'Feld', felder(p, (f) => !istUhr(f)).map(({ e, f, titel }) => ({ wert: feldId(e, f), label: `${titel}: ${ohneKlammer(f.label)}` }))),
        { id: 'wert', typ: 'text', label: 'Neuer Inhalt', hilfe: 'Bei einer Auswahl die Beschriftung aus dem Formular, bei Farben zum Beispiel #ff0000.', standard: '' },
      ],
    },
    {
      id: 'listeneintrag',
      name: 'Sponsor oder Logo an- oder abschalten',
      hilfe: 'Gilt sofort in allen Grafiken, die diese Liste zeigen.',
      optionen: [
        LOGO,
        auswahl('modus', 'Verhalten', [
          { wert: 'umschalten', label: 'Umschalten' },
          { wert: 'ein', label: 'Anschalten' },
          { wert: 'aus', label: 'Abschalten' },
        ]),
      ],
    },
    {
      id: 'produktion',
      name: 'Produktion wechseln',
      hilfe: 'Beim Wechsel verschwindet alles, was auf Sendung ist. Deshalb geht es nur, wenn nichts läuft oder du es unten erlaubst.',
      optionen: [PRODUKTION, { id: 'erzwingen', typ: 'schalter', label: 'Auch wechseln, wenn Grafiken auf Sendung sind', standard: false }],
    },
    { id: 'neu-einlesen', name: 'Produktion neu einlesen', hilfe: 'Übernimmt Vorlagen, die jemand direkt im Ordner geändert hat.', optionen: [] },
    { id: 'notfall-uebernehmen', name: 'Notfall-PC: jetzt übernehmen', hilfe: 'Der Notfall-PC sendet ab jetzt. Geht nur, wenn Companion gerade mit ihm verbunden ist, also wenn der Haupt-PC nicht mehr antwortet.', optionen: [] },
  ];

  const rueckmeldungen: Rueckmeldung[] = [
    { id: 'grafik', name: 'Grafik ist auf Sendung', hilfe: '', optionen: [GRAFIK], aussehen: AUF_SENDUNG },
    { id: 'platz', name: 'Grafik auf einem Platz ist auf Sendung', hilfe: '', optionen: [REIHE, PLATZ], aussehen: AUF_SENDUNG },
    { id: 'grafik-dran', name: 'Grafik kommt im Ablauf als Nächstes', hilfe: '', optionen: [GRAFIK], aussehen: ALS_NAECHSTES },
    { id: 'platz-dran', name: 'Platz im Ablauf kommt als Nächstes', hilfe: '', optionen: [PLATZ], aussehen: ALS_NAECHSTES },
    { id: 'sendung', name: 'Irgendetwas ist auf Sendung', hilfe: '', optionen: [], aussehen: AUF_SENDUNG },
    { id: 'ebene', name: 'Ebene ist belegt', hilfe: '', optionen: [EBENE], aussehen: AUF_SENDUNG },
    { id: 'uhr', name: 'Countdown läuft', hilfe: '', optionen: [UHR], aussehen: AKTIV },
    { id: 'spieluhr', name: 'Spieluhr läuft', hilfe: '', optionen: [SPIELUHR], aussehen: AKTIV },
    { id: 'maz', name: 'MAZ spielt gerade (nicht angehalten)', hilfe: '', optionen: [MAZ], aussehen: AKTIV },
    { id: 'listeneintrag', name: 'Sponsor oder Logo ist angeschaltet', hilfe: '', optionen: [LOGO], aussehen: EINGESCHALTET },
    { id: 'produktion', name: 'Produktion ist gewählt', hilfe: '', optionen: [PRODUKTION], aussehen: AKTIV },
    { id: 'notfall-bereit', name: 'Notfall-PC läuft mit und hat alles', hilfe: '', optionen: [], aussehen: AKTIV },
    { id: 'notfall-wartet', name: 'Notfall-PC kann jetzt übernehmen', hilfe: 'Der Haupt-PC antwortet Companion nicht mehr, und der Notfall-PC sendet noch nicht.', optionen: [], aussehen: EINGESCHALTET },
  ];

  const plaetze = REIHEN.flatMap((reihe) => Array.from({ length: platzZahl(reihe, reiheVon(p, reihe).length) }, (_, i) => ({ reihe, nr: i + 1 })));
  const variablen = [
    { id: 'produktion', name: 'Name der Produktion' },
    { id: 'auf_sendung', name: 'Was gerade auf Sendung ist' },
    { id: 'auf_sendung_anzahl', name: 'Wie viele Grafiken auf Sendung sind' },
    { id: 'weiter', name: 'Nächste Grafik im Ablauf' },
    { id: 'ablauf_nr', name: 'Nummer der letzten gezeigten Grafik im Ablauf' },
    { id: 'ablauf_anzahl', name: 'Anzahl der Grafiken im Ablauf' },
    { id: 'countdown', name: 'Restzeit des Countdowns auf Sendung' },
    { id: 'maz_rest', name: 'Restzeit der MAZ auf Sendung' },
    { id: 'notfall', name: 'Stand des Notfall-PCs' },
    { id: 'maz_position', name: 'Gespielte Zeit der MAZ auf Sendung' },
    ...Array.from({ length: MAX_EBENE }, (_, i) => ({ id: `ebene_${i + 1}`, name: `Was auf Ebene ${i + 1} läuft` })),
    ...plaetze.map(({ reihe, nr }) => ({ id: `${reihe}_${nr}`, name: `${reihe === 'ablauf' ? 'Ablauf' : 'Jederzeit'}, Platz ${nr}` })),
    ...eintraege.map((e) => ({ id: varId('grafik', e.id), name: `Titel der Grafik „${name(e)}“` })),
    ...uhren.map(({ e, f, titel }) => ({ id: varId('uhr', e.id, f.id), name: `Restzeit: ${titel}, ${ohneKlammer(f.label)}` })),
    ...spieluhren.map(({ e, f, titel }) => ({ id: varId('spieluhr', e.id, f.id), name: `Spielzeit: ${titel}, ${ohneKlammer(f.label)}` })),
    ...zahlen.map(({ e, f, titel }) => ({ id: varId('zahl', e.id, f.id), name: `${titel}, ${ohneKlammer(f.label)}` })),
    ...listen.flatMap((l) => l.eintraege.map((x) => ({ id: varId('liste', l.id, x.id), name: `${l.name}: ${x.name || x.id}` }))),
  ];

  const gruppen = [
    { id: 'ablauf', name: 'Ablauf (Plätze)', hilfe: 'Diese Tasten folgen immer dem aktuellen Ablauf. Einmal aufs Stream Deck gelegt, passen sie für jede Produktion, auch für neue Grafiken.' },
    { id: 'jederzeit', name: 'Jederzeit (Plätze)', hilfe: 'Wie beim Ablauf, für Grafiken außerhalb des Ablaufs, zum Beispiel Sponsoren oder Spielstand.' },
    { id: 'steuerung', name: 'Steuerung und Anzeige', hilfe: '' },
    { id: 'uhren', name: 'Countdown', hilfe: 'Die ersten Tasten bedienen den Countdown, der gerade auf Sendung ist.' },
    { id: 'maz', name: 'MAZ', hilfe: 'Bedient das Video, das gerade auf Sendung ist. Auf einem Drehregler springt Drehen eine Sekunde vor und zurück.' },
    { id: 'zahlen', name: 'Zahlen und Punkte', hilfe: 'Auf einem Drehregler zählt Drehen hoch und runter.' },
    { id: 'grafiken', name: 'Einzelne Grafiken', hilfe: 'Diese Tasten gehören fest zu einer Grafik, auch wenn du die Reihenfolge änderst.' },
    { id: 'logos', name: 'Sponsoren und Logos', hilfe: 'Hell heißt angeschaltet.' },
    { id: 'produktionen', name: 'Produktionen', hilfe: 'Wechselt nur, wenn gerade nichts auf Sendung ist.' },
  ];

  const taste = (id: string, gruppe: string, t: Partial<Taste> & Pick<Taste, 'name' | 'text'>): Taste => ({ id, gruppe, untergruppe: '', ersatz: t.name, druecken: [], leuchtet: [], ...t });
  const uhr = (ziel: string, aktion: string, minuten = 1): Aufruf[] => [{ befehl: 'uhr', werte: { uhr: ziel, aktion, minuten, uhrzeit: '18:00' } }];
  const maz = (aktion: string, sekunden = 10): Aufruf[] => [{ befehl: 'maz', werte: { maz: LAUFEND, aktion, sekunden } }];
  const minutenText = (n: number) => `${n < 0 ? '−' : '+'}${Math.abs(n)} Min.`;

  const tasten: Taste[] = [
    taste('weiter', 'ablauf', { untergruppe: 'Weiter', name: 'Weiter im Ablauf', symbol: 'weiter', text: '{weiter}', ersatz: 'Weiter', druecken: [{ befehl: 'ablauf', werte: { aktion: 'weiter' } }] }),
    taste('von-vorn', 'ablauf', { untergruppe: 'Weiter', name: 'Ablauf von vorn beginnen', symbol: 'von-vorn', text: 'Von vorn', druecken: [{ befehl: 'ablauf', werte: { aktion: 'von-vorn' } }] }),
    ...plaetze.map(({ reihe, nr }) =>
      taste(`platz-${reihe}-${nr}`, reihe, {
        untergruppe: reihe === 'ablauf' ? 'Plätze' : '',
        name: `${reihe === 'ablauf' ? 'Ablauf' : 'Jederzeit'}, Platz ${nr}`,
        kopf: String(nr),
        text: `{${reihe}_${nr}}`,
        ersatz: '',
        druecken: [{ befehl: 'platz', werte: { reihe, platz: nr, modus: 'umschalten' } }],
        leuchtet: [
          ...(reihe === 'ablauf' ? [{ rueckmeldung: 'platz-dran', werte: { platz: nr }, aussehen: ALS_NAECHSTES }] : []),
          { rueckmeldung: 'platz', werte: { reihe, platz: nr }, aussehen: AUF_SENDUNG },
        ],
      }),
    ),

    taste('alles-aus', 'steuerung', { name: 'Alles ausblenden', symbol: 'aus', text: 'Alles aus', druecken: [{ befehl: 'alles-aus', werte: {} }], leuchtet: [{ rueckmeldung: 'sendung', werte: {}, aussehen: { rand: AUF_SENDUNG.rand } }] }),
    taste('anzeige', 'steuerung', { name: 'Anzeige: was ist auf Sendung?', symbol: 'sendung', text: '{auf_sendung}', leuchtet: [{ rueckmeldung: 'sendung', werte: {}, aussehen: AUF_SENDUNG }], ersatz: 'Auf Sendung' }),
    taste('schritt', 'steuerung', { name: 'Nächster Schritt der obersten Grafik', symbol: 'schritt', text: 'Nächster Schritt', druecken: [{ befehl: 'schritt', werte: { grafik: LAUFEND } }] }),
    taste('anzeige-produktion', 'steuerung', { name: 'Anzeige: gewählte Produktion', symbol: 'produktion', text: '{produktion}', ersatz: 'Produktion' }),
    taste('notfall', 'steuerung', { name: 'Notfall-PC: Stand, und übernehmen nach einem Ausfall', symbol: 'notfall', text: '{notfall}', ersatz: 'Notfall-PC', druecken: [{ befehl: 'notfall-uebernehmen', werte: {} }], leuchtet: [{ rueckmeldung: 'notfall-bereit', werte: {}, aussehen: AKTIV }, { rueckmeldung: 'notfall-wartet', werte: {}, aussehen: EINGESCHALTET }] }),

    taste('uhr-start-stopp', 'uhren', { untergruppe: 'Auf Sendung', name: 'Start / Anhalten, zeigt die Restzeit', symbol: 'uhr', text: '{countdown}', ersatz: 'Countdown', druecken: uhr(LAUFEND, 'start-stopp'), links: uhr(LAUFEND, 'plus', -1), rechts: uhr(LAUFEND, 'plus', 1), leuchtet: [{ rueckmeldung: 'uhr', werte: { uhr: LAUFEND }, aussehen: AKTIV }] }),
    ...[-5, -1, 1, 5].map((n) => taste(`uhr-plus-${n}`, 'uhren', { untergruppe: 'Auf Sendung', name: `Countdown ${minutenText(n)}`, kopf: minutenText(n), text: '{countdown}', ersatz: 'Countdown', druecken: uhr(LAUFEND, 'plus', n) })),
    ...[5, 10, 15, 30].map((n) => taste(`uhr-ab-jetzt-${n}`, 'uhren', { untergruppe: 'Auf Sendung', name: `Countdown ab jetzt ${n} Minuten`, symbol: 'uhr', text: `Ab jetzt ${n} Min.`, druecken: uhr(LAUFEND, 'ab-jetzt', n) })),
    taste('uhr-zurueck', 'uhren', { untergruppe: 'Auf Sendung', name: 'Countdown zurücksetzen', symbol: 'von-vorn', text: 'Uhr zurück', druecken: uhr(LAUFEND, 'zuruecksetzen') }),
    ...uhren.flatMap(({ e, f, titel }) => {
      const v = varId('uhr', e.id, f.id);
      const art = { untergruppe: titel, symbol: 'uhr' };
      return [
        taste(`uhr-${feldId(e, f)}`, 'uhren', { ...art, name: `${titel}: Start / Anhalten, zeigt die Restzeit`, text: `{${v}}`, ersatz: titel, druecken: uhr(feldId(e, f), 'start-stopp'), links: uhr(feldId(e, f), 'plus', -1), rechts: uhr(feldId(e, f), 'plus', 1), leuchtet: [{ rueckmeldung: 'uhr', werte: { uhr: feldId(e, f) }, aussehen: AKTIV }] }),
        ...[5, 10, 15].map((n) => taste(`uhr-${feldId(e, f)}-${n}`, 'uhren', { ...art, name: `${titel}: ab jetzt ${n} Minuten`, text: `Ab jetzt ${n} Min.`, druecken: uhr(feldId(e, f), 'ab-jetzt', n) })),
      ];
    }),

    ...spieluhren.flatMap(({ e, f, titel }) => {
      const id = feldId(e, f);
      const art = { untergruppe: titel, symbol: 'uhr' };
      const druck = (aktion: string, sekunden = 1): Aufruf[] => [{ befehl: 'spieluhr', werte: { spieluhr: id, aktion, sekunden } }];
      return [
        taste(`spieluhr-${id}`, 'uhren', { ...art, name: `${titel}: Spieluhr Start / Anhalten`, text: `{${varId('spieluhr', e.id, f.id)}}`, ersatz: 'Spieluhr', druecken: druck('umschalten'), links: druck('plus', -1), rechts: druck('plus', 1), leuchtet: [{ rueckmeldung: 'spieluhr', werte: { spieluhr: id }, aussehen: AKTIV }] }),
        taste(`spieluhr-${id}-abschnitt`, 'uhren', { ...art, name: `${titel}: nächster Abschnitt`, text: 'Nächster Abschnitt', druecken: druck('abschnitt') }),
      ];
    }),

    taste('maz-pause', 'maz', { name: 'Pause / Weiterspielen, zeigt die Restzeit', symbol: 'maz', text: '{maz_rest}', ersatz: 'MAZ', druecken: maz('umschalten'), links: maz('springen', -1), rechts: maz('springen', 1), leuchtet: [{ rueckmeldung: 'maz', werte: { maz: LAUFEND }, aussehen: AKTIV }] }),
    taste('maz-von-vorn', 'maz', { name: 'MAZ von vorn', symbol: 'von-vorn', text: 'MAZ von vorn', druecken: maz('von-vorn') }),
    ...[-10, 10].map((n) => taste(`maz-springen-${n}`, 'maz', { name: `MAZ ${Math.abs(n)} Sekunden ${n < 0 ? 'zurück' : 'vor'}`, kopf: `${n < 0 ? '−' : '+'}${Math.abs(n)} Sek.`, text: '{maz_rest}', ersatz: 'MAZ', druecken: maz('springen', n) })),

    ...zahlen
      .filter(({ e, f }) => f.knoepfe && bedingungGilt(f.wenn, e.daten))
      .flatMap(({ e, f, titel }) => {
        const schritt = f.schritt ?? 1;
        const zaehle = (wert: number): Aufruf[] => [{ befehl: 'zahl', werte: { feld: feldId(e, f), aktion: 'plus', wert } }];
        const v = varId('zahl', e.id, f.id);
        const label = ohneKlammer(f.label);
        return ([['minus', -schritt], ['plus', schritt]] as const).map(([art, wert]) =>
          taste(`zahl-${feldId(e, f)}-${art}`, 'zahlen', { untergruppe: titel, name: `${label}: ${f.knoepfe![art]}`, kopf: f.knoepfe![art], text: `${label} {${v}}`, ersatz: label, druecken: zaehle(wert), links: zaehle(-schritt), rechts: zaehle(schritt) }),
        );
      }),

    ...(p ? gruppiert(eintraege, p) : []).flatMap((g) =>
      g.eintraege.map((e) =>
        taste(`grafik-${e.id}`, 'grafiken', {
          untergruppe: g.name,
          name: name(e),
          symbol: SYMBOL_JE_GRUPPE[gruppeAus(vorlageVon(p!, e.vorlage))] ?? 'grafik',
          text: `{${varId('grafik', e.id)}}`,
          druecken: [{ befehl: 'grafik', werte: { grafik: e.id, modus: 'umschalten' } }],
          leuchtet: [
            { rueckmeldung: 'grafik-dran', werte: { grafik: e.id }, aussehen: ALS_NAECHSTES },
            { rueckmeldung: 'grafik', werte: { grafik: e.id }, aussehen: AUF_SENDUNG },
          ],
        }),
      ),
    ),
    ...listen.flatMap((l) =>
      l.eintraege.map((x) =>
        taste(`liste-${l.id}/${x.id}`, 'logos', {
          untergruppe: l.name,
          name: x.name || x.bild || x.id,
          kopf: l.name,
          text: `{${varId('liste', l.id, x.id)}}`,
          druecken: [{ befehl: 'listeneintrag', werte: { eintrag: `${l.id}/${x.id}`, modus: 'umschalten' } }],
          leuchtet: [{ rueckmeldung: 'listeneintrag', werte: { eintrag: `${l.id}/${x.id}` }, aussehen: EINGESCHALTET }],
        }),
      ),
    ),
    ...q.produktionen.map((x) =>
      taste(`produktion-${x.id}`, 'produktionen', { name: x.name, symbol: 'produktion', text: x.name, druecken: [{ befehl: 'produktion', werte: { produktion: x.id, erzwingen: false } }], leuchtet: [{ rueckmeldung: 'produktion', werte: { produktion: x.id }, aussehen: AKTIV }] }),
    ),
  ];

  return { art: 'beschreibung', format: 1, programm, befehle, rueckmeldungen, variablen, gruppen, tasten, symbole };
}

// ----- Aktueller Stand -----

export function berechneWerte(q: SteuerQuelle, jetzt: number): Werte {
  const p = q.produktion;
  const v: Werte['variablen'] = {};
  const an = new Set<string>();
  const ablauf = reiheVon(p, 'ablauf');
  const dran = p && naechster(p.eintraege, q.ablaufPosition);
  const aufSendung = new Set(q.ebenen.map((e) => e.eintrag));
  const rest = (u: Uhrwert) => {
    const s = stelleUhr(u, jetzt);
    return { laeuft: s.ziel !== null && s.ziel > jetzt, text: s.modus === 'uhrzeit' && s.ziel === null ? '' : dauerText(restSekunden(s, jetzt)) };
  };

  const oben = [...q.ebenen].sort((a, b) => b.ebene - a.ebene);
  v.produktion = p?.name ?? '';
  v.auf_sendung = p ? oben.map((e) => titelAufEbene(p, e)).join(', ') : '';
  v.auf_sendung_anzahl = q.ebenen.length;
  v.weiter = p && dran ? titelVon(dran, vorlageVon(p, dran.vorlage)) : ablauf.length ? 'Ablauf zu Ende' : '';
  v.ablauf_nr = ablauf.findIndex((e) => e.id === q.ablaufPosition) + 1;
  v.ablauf_anzahl = ablauf.length;
  for (let i = 1; i <= MAX_EBENE; i++) v[`ebene_${i}`] = '';
  if (p) for (const e of q.ebenen) v[`ebene_${e.ebene}`] = titelAufEbene(p, e);

  const n = q.notfall;
  if (n?.rolle === 'reserve') an.add('notfall-wartet');
  else if (n?.verbunden && n.vollstaendig) an.add('notfall-bereit');
  v.notfall = !n?.partner ? 'Kein Notfall-PC' : n.rolle === 'reserve' ? 'Übernehmen' : n.konflikt ? 'Beide PCs senden' : !n.verbunden ? 'Notfall-PC fehlt' : n.vollstaendig ? 'Notfall-PC bereit' : 'Notfall-PC kopiert';

  const laufend = laufendeUhr(q);
  const stand = laufend && rest(uhrVon(laufend.feld, laufend.ebene.daten[laufend.feld.id]));
  v.countdown = stand?.text ?? '';
  if (stand?.laeuft) an.add(`uhr:${LAUFEND}`);

  const film = laufendeMaz(q);
  const stelle = film?.maz ? mazPosition(film.maz, istSchleife(film.daten), jetzt) : 0;
  v.maz_rest = film?.maz ? dauerText((film.maz.dauer - stelle) / 1000) : '';
  v.maz_position = film?.maz ? dauerText(Math.floor(stelle / 1000)) : '';
  for (const e of q.ebenen) if (e.maz?.start != null && e.eintrag) an.add(`maz:${e.eintrag}`);
  if (film?.maz?.start != null) an.add(`maz:${LAUFEND}`);

  for (const reihe of REIHEN) {
    const liste = reiheVon(p, reihe);
    for (let i = 0; i < platzZahl(reihe, liste.length); i++) {
      const e = liste[i];
      v[`${reihe}_${i + 1}`] = e ? titelVon(e, vorlageVon(p!, e.vorlage)) : '';
      if (e && aufSendung.has(e.id)) an.add(`platz:${reihe}:${i + 1}`);
      if (e && reihe === 'ablauf' && e === dran) an.add(`platz-dran:${i + 1}`);
    }
  }
  for (const e of p?.eintraege ?? []) {
    v[varId('grafik', e.id)] = titelVon(e, vorlageVon(p!, e.vorlage));
    if (aufSendung.has(e.id)) an.add(`grafik:${e.id}`);
  }
  if (dran) an.add(`grafik-dran:${dran.id}`);
  if (q.ebenen.length) an.add('sendung');
  for (const e of q.ebenen) an.add(`ebene:${e.ebene}`);
  for (const { e, f } of felder(p, istUhr)) {
    const s = rest(uhrVon(f, e.daten[f.id]));
    v[varId('uhr', e.id, f.id)] = s.text;
    if (s.laeuft) an.add(`uhr:${feldId(e, f)}`);
  }
  for (const { e, f } of felder(p, istSpieluhr)) {
    const w = spielVon(f, e.daten[f.id]);
    v[varId('spieluhr', e.id, f.id)] = spielText(f, w, jetzt);
    if (spieluhrLaeuft(f.spieluhr!, w, jetzt)) an.add(`spieluhr:${feldId(e, f)}`);
  }
  for (const { e, f } of felder(p, istZahl)) v[varId('zahl', e.id, f.id)] = Number(e.daten[f.id] ?? f.beispiel);
  for (const l of p?.listen ?? []) {
    for (const x of l.eintraege) {
      v[varId('liste', l.id, x.id)] = x.name || x.id;
      if (x.aktiv) an.add(`listeneintrag:${l.id}/${x.id}`);
    }
  }
  if (p) an.add(`produktion:${p.id}`);
  return { variablen: v, an: [...an] };
}

/** true, wenn sich Werte von selbst ändern, weil irgendwo ein Countdown oder eine MAZ läuft. */
export const tickt = (q: SteuerQuelle, jetzt: number) =>
  q.ebenen.some((e) => e.maz?.start != null) ||
  q.ebenen.some((e) => vorlageVon(q.produktion!, e.vorlage)?.felder.some((f) => istUhr(f) && stelleUhr(uhrVon(f, e.daten[f.id]), jetzt).ziel !== null)) ||
  felder(q.produktion, istUhr).some(({ e, f }) => stelleUhr(uhrVon(f, e.daten[f.id]), jetzt).ziel !== null) ||
  felder(q.produktion, istSpieluhr).some(({ e, f }) => spieluhrLaeuft(f.spieluhr!, spielVon(f, e.daten[f.id]), jetzt));

// ----- Befehle ausführen -----

const zahlAus = (wert: unknown, name: string): number => {
  const n = typeof wert === 'number' ? wert : typeof wert === 'string' && wert.trim() ? Number(wert.replace(',', '.')) : NaN;
  if (!Number.isFinite(n)) throw new EingabeFehler(`${name} muss eine Zahl sein.`);
  return n;
};

/** Führt einen Tastendruck aus. Fehler kommen als EingabeFehler mit einem Satz, den Companion anzeigen kann. */
export async function fuehreAus(d: SteuerDienste, befehl: unknown, werte: Record<string, unknown>, jetzt = Date.now()): Promise<void> {
  const q = d.quelle();
  const p = q.produktion;
  const laeuft = (id: string) => q.ebenen.some((e) => e.eintrag === id);
  const schalte = async (id: string) => {
    if (!p?.eintraege.some((e) => e.id === id)) throw new EingabeFehler('Diese Grafik gibt es in der gewählten Produktion nicht.');
    const ein = werte.modus === 'ein' || (werte.modus !== 'aus' && !laeuft(id));
    await (ein ? d.zeige(id) : d.blendeAus(id));
  };

  switch (befehl) {
    case 'grafik':
      return schalte(String(werte.grafik ?? ''));
    case 'platz': {
      const nr = zahlAus(werte.platz, 'Der Platz');
      const e = reiheVon(p, String(werte.reihe ?? 'ablauf'))[nr - 1];
      if (e) await schalte(e.id);
      return;
    }
    case 'ablauf':
      await (werte.aktion === 'von-vorn' ? d.ablaufVonVorn() : d.ablaufWeiter());
      return;
    case 'alles-aus':
      await d.allesAus();
      return;
    case 'ebene-aus':
      await d.ebeneAus(zahlAus(werte.ebene, 'Die Ebene'));
      return;
    case 'schritt': {
      const ziel = String(werte.grafik ?? LAUFEND);
      const e = [...q.ebenen].sort((a, b) => b.ebene - a.ebene).find((x) => ziel === LAUFEND || x.eintrag === ziel);
      if (!e) throw new EingabeFehler(ziel === LAUFEND ? 'Gerade ist nichts auf Sendung.' : 'Diese Grafik ist gerade nicht auf Sendung.');
      await d.schritt(e.ebene);
      return;
    }
    case 'uhr':
      return bedieneUhr(d, q, werte, jetzt);
    case 'spieluhr': {
      const aktion = String(werte.aktion ?? 'umschalten');
      await d.uhr({ ...trenneFeld(werte.spieluhr), aktion, ...(aktion === 'plus' && { sekunden: zahlAus(werte.sekunden, 'Die Sekunden') }) });
      return;
    }
    case 'maz': {
      const ziel = String(werte.maz ?? LAUFEND);
      const e = laufendeMaz(q, ziel);
      if (!e) throw new EingabeFehler(ziel === LAUFEND ? 'Gerade ist keine MAZ auf Sendung.' : 'Diese MAZ ist gerade nicht auf Sendung.');
      await d.maz({ ebene: e.ebene, aktion: werte.aktion, ...(werte.aktion === 'springen' && { plus: zahlAus(werte.sekunden, 'Die Sekunden') }) });
      return;
    }
    case 'zahl': {
      const { eintrag, feld } = trenneFeld(werte.feld);
      const wert = zahlAus(werte.wert, 'Der Wert');
      await (werte.aktion === 'setzen' ? d.setzeFeld(eintrag, feld, String(wert)) : d.zahl({ eintrag, feld, plus: wert }));
      return;
    }
    case 'feld': {
      const { eintrag, feld } = trenneFeld(werte.feld);
      await d.setzeFeld(eintrag, feld, String(werte.wert ?? ''));
      return;
    }
    case 'listeneintrag': {
      const text = String(werte.eintrag ?? '');
      const i = text.indexOf('/');
      if (i < 1) throw new EingabeFehler('Bitte zuerst einen Eintrag auswählen.');
      await d.schalteListe(text.slice(0, i), text.slice(i + 1), werte.modus === 'ein' ? true : werte.modus === 'aus' ? false : null);
      return;
    }
    case 'produktion': {
      const id = String(werte.produktion ?? '');
      if (!id) throw new EingabeFehler('Bitte zuerst eine Produktion auswählen.');
      if (id === p?.id) return;
      if (q.ebenen.length && werte.erzwingen !== true) throw new EingabeFehler('Es sind noch Grafiken auf Sendung. Blende sie zuerst aus, dann lässt sich die Produktion wechseln.');
      await d.waehleProduktion(id);
      return;
    }
    case 'notfall-uebernehmen':
      if (q.notfall?.rolle !== 'reserve' && !q.notfall?.konflikt) throw new EingabeFehler('Der Haupt-PC sendet und antwortet. Übernehmen kannst du am Notfall-PC selbst.');
      await d.notfallUebernehmen();
      return;
    case 'neu-einlesen':
      await d.neuEinlesen();
      return;
    default:
      throw new EingabeFehler(`Den Befehl „${String(befehl)}“ gibt es in dieser Version des Grafiktools nicht.`);
  }
}

async function bedieneUhr(d: SteuerDienste, q: SteuerQuelle, werte: Record<string, unknown>, jetzt: number): Promise<void> {
  let ziel: Record<string, unknown>;
  let stand: Uhrwert;
  if ((werte.uhr ?? LAUFEND) === LAUFEND) {
    const l = laufendeUhr(q);
    if (!l) throw new EingabeFehler('Gerade ist kein Countdown auf Sendung.');
    ziel = { ebene: l.ebene.ebene, feld: l.feld.id };
    stand = uhrVon(l.feld, l.ebene.daten[l.feld.id]);
  } else {
    const { eintrag, feld } = trenneFeld(werte.uhr);
    const treffer = felder(q.produktion, istUhr).find((x) => x.e.id === eintrag && x.f.id === feld);
    if (!treffer) throw new EingabeFehler('Diesen Countdown gibt es in der gewählten Produktion nicht.');
    ziel = { eintrag, feld };
    stand = uhrVon(treffer.f, treffer.e.daten[feld]);
  }
  const minuten = () => zahlAus(werte.minuten, 'Die Minuten');
  switch (werte.aktion) {
    case 'plus':
      await d.uhr({ ...ziel, aktion: 'plus', sekunden: minuten() * 60 });
      return;
    case 'ab-jetzt':
      await d.uhr({ ...ziel, aktion: 'setzen', ...(stand.modus === 'uhrzeit' ? { uhrzeit: uhrzeitIn(minuten(), jetzt) } : { dauer: minuten() * 60, starten: true }) });
      return;
    case 'uhrzeit':
      await d.uhr({ ...ziel, aktion: 'setzen', uhrzeit: String(werte.uhrzeit ?? '') });
      return;
    case 'start-stopp':
      await d.uhr({ ...ziel, aktion: stand.ziel === null ? 'start' : 'anhalten' });
      return;
    default:
      await d.uhr({ ...ziel, aktion: werte.aktion });
  }
}
