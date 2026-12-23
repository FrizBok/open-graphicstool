// Ausgabeseite: spielt die Vorlagen ab, die gerade auf Sendung sind.
// OBS und vMix öffnen diese Seite als Browser-Quelle. Sie zeigt nur an und steuert nichts.
//
// Adresse:  /ausgabe            alle Ebenen
//           /ausgabe?ebene=2    nur Ebene 2
//           /ausgabe?fenster=…  für die eigenen Fenster des Programms: schwarz, gruen, blau, maske, durchsichtig (NDI, SDI)
//                               oder ton (unsichtbar, spielt nur den Ton der Videos auf dem gewählten Gerät)
//           /ausgabe?vorschau   für den Monitor in der Bedienoberfläche (zeigt Verbindungsfehler an)

import { MAZ_ID } from '../kern/maz.ts';
import { STILLE, type Ausweich, type EbeneAusgabe, type Produktion, type ZustandNachricht } from '../kern/typen.ts';
import { datenFuerVorlage } from './daten.ts';
import { Gleichlauf } from './gleichlauf.ts';
import { Tonregie, type TonSeite } from './ton.ts';
import { sendenderPc } from './umzug.ts';

type Befehl = 'update' | 'play' | 'stop' | 'next' | 'sofort';
/** Die Funktionen, die eine Vorlage bereitstellt. Alle sind freiwillig, update und play erwartet. */
type VorlagenFunktionen = Partial<Record<Befehl, (...args: string[]) => unknown>>;
const funktionen = (w: Window | null) => w as unknown as VorlagenFunktionen | null;

interface Anzeige {
  ebene: number;
  instanz: number;
  vorlage: string;
  ausblendDauer: number;
  huelle: HTMLDivElement;
  rahmen: HTMLIFrameElement;
  geladen: boolean;
  /** Befehle, die vor dem Laden der Vorlage ankamen. */
  warteschlange: (() => void)[];
  datenJson: string;
  schritt: number;
  weg: boolean;
  /** Grafik, die noch zu sehen ist, bis diese MAZ ihr erstes Bild zeigt. */
  vorige: Anzeige | null;
}

const LADE_ZEITLIMIT = 10000;
/** So lange wartet die vorige Grafik höchstens auf das erste Bild einer MAZ. */
const ABLOESE_ZEITLIMIT = 3000;

const params = new URLSearchParams(location.search);
const nurEbene = params.has('ebene') ? Number(params.get('ebene')) : null;
const vorschau = params.has('vorschau');
const fensterArt = params.get('fenster');
// Aussehen dazu steht in ausgabe.html. Durchsichtig (NDI, SDI) enthält Bild und Deckkraft zusammen und muss auf kein anderes Fenster warten.
if (fensterArt) document.documentElement.dataset.fenster = fensterArt;
const gleichlauf = fensterArt && fensterArt !== 'durchsichtig' && fensterArt !== 'ton' ? new Gleichlauf() : null;
/** Nur in den unsichtbaren Fenstern des Programms für NDI und SDI (?ton=ndi oder ?ton=sdi). Dort gibt die Seite den Ton ans Programm. */
const gibTon = (window as { gibTon?: (links: Float32Array, rechts: Float32Array) => void }).gibTon;
const tonWeg = params.get('ton');
const tonSeite = (): TonSeite => {
  if (gibTon && (tonWeg === 'ndi' || tonWeg === 'sdi')) return tonWeg;
  return fensterArt === 'ton' ? 'geraet' : fensterArt || vorschau ? 'stumm' : 'obs';
};
const ton = new Tonregie(tonSeite(), sende, gibTon);

const buehne = document.getElementById('buehne') as HTMLDivElement;
const hinweis = document.getElementById('hinweis') as HTMLDivElement;

let breite = 1920;
let hoehe = 1080;
let produktionId: string | null = null;
let produktion: Produktion | null = null;
/** Nach dem Laden der Seite und nach einer Übernahme erscheint alles stehend, danach mit Animation. */
let stehend = true;
let verbindung: WebSocket | null = null;
const anzeigen = new Map<number, Anzeige>();

// ----- Größe: Bühne in Sendeauflösung, bei abweichender Fenstergröße eingepasst -----

function einpassen(): void {
  buehne.style.width = `${breite}px`;
  buehne.style.height = `${hoehe}px`;
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (w === breite && h === hoehe) {
    buehne.style.transform = '';
    return;
  }
  const s = Math.min(w / breite, h / hoehe);
  buehne.style.transform = `translate(${(w - breite * s) / 2}px, ${(h - hoehe * s) / 2}px) scale(${s})`;
}
window.addEventListener('resize', einpassen);

// ----- Fehler aus Vorlagen an die Bedienoberfläche melden -----

function sende(n: object): void {
  if (verbindung?.readyState === WebSocket.OPEN) verbindung.send(JSON.stringify(n));
}

function melde(a: Pick<Anzeige, 'ebene' | 'vorlage'>, text: string): void {
  console.error(`Vorlage "${a.vorlage}" auf Ebene ${a.ebene}: ${text}`);
  if (!vorschau) sende({ art: 'vorlagenfehler', ebene: a.ebene, vorlage: a.vorlage === MAZ_ID ? 'MAZ' : a.vorlage, text }); // nur eine Seite meldet
}

/** Fehlertext, auch für Fehler aus dem Fenster der Vorlage (dort ist "instanceof Error" falsch). */
function fehlertext(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e && typeof e.message === 'string') return e.message;
  return String(e);
}

function rufe(a: Anzeige, befehl: Befehl, ...args: string[]): boolean {
  const fenster = funktionen(a.rahmen.contentWindow);
  const fn = fenster?.[befehl];
  if (typeof fn !== 'function') return false;
  try {
    const r = fn.apply(fenster, args);
    if (r && typeof (r as Promise<unknown>).then === 'function') {
      (r as Promise<unknown>).then(undefined, (e: unknown) => melde(a, `${befehl}() ist fehlgeschlagen: ${fehlertext(e)}`));
    }
  } catch (e) {
    melde(a, `${befehl}() ist fehlgeschlagen: ${fehlertext(e)}`);
  }
  return true;
}

function befehl(a: Anzeige, fn: () => void): void {
  if (a.geladen) fn();
  else a.warteschlange.push(fn);
}

// ----- Daten für die Vorlage -----

/** Wie viel die Uhr dieses PCs hinter der des Grafik-PCs liegt. Kleine Schwankungen der Übertragung zählen nicht als Änderung. */
let uhrVersatz: number | null = null;
/** Genauer, für MAZen: Von den Nachrichten der letzten Minuten zählt die, die am schnellsten hier war. */
let mazVersatz = 0;
let proben: { zeit: number; versatz: number }[] = [];
const amGrafikPc = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
function merkeVersatz(serverZeit: number): void {
  let neu = serverZeit - Date.now();
  // Am selben PC ist der Unterschied nur die Laufzeit der Nachricht.
  if (amGrafikPc && Math.abs(neu) < 1000) neu = 0;
  const zeit = performance.now();
  // Wurde eine der Uhren gestellt, gelten die alten Messungen nicht mehr.
  proben = [...proben.filter((p) => zeit - p.zeit < 300000 && Math.abs(p.versatz - neu) < 2000), { zeit, versatz: neu }];
  const bester = Math.max(...proben.map((p) => p.versatz));
  if (Math.abs(bester - mazVersatz) > 5) mazVersatz = bester;
  if (uhrVersatz === null || Math.abs(neu - uhrVersatz) > 500) uhrVersatz = neu;
}

const datenJson = (e: EbeneAusgabe) => datenFuerVorlage(produktion, e.vorlage, e.daten, e.maz ? mazVersatz : uhrVersatz ?? 0, e.maz, e.spot, mazVersatz);

// ----- Ebenen ein- und ausblenden -----

function ausblenden(a: Anzeige, sofortWeg = false): void {
  if (a.weg) return;
  a.weg = true;
  if (a.vorige) ausblenden(a.vorige, sofortWeg);
  if (anzeigen.get(a.ebene) === a) anzeigen.delete(a.ebene);
  if (sofortWeg || !a.geladen) {
    a.huelle.remove();
    return;
  }
  const hatStop = rufe(a, 'stop');
  setTimeout(() => a.huelle.remove(), hatStop ? a.ausblendDauer + 100 : 0);
}

function einblenden(e: EbeneAusgabe, mitAnimation: boolean, verzoegerung: number, vorige: Anzeige | null = null): void {
  const huelle = document.createElement('div');
  huelle.className = 'ebene';
  huelle.style.zIndex = String(e.ebene);
  huelle.dataset.ebene = String(e.ebene);

  const rahmen = document.createElement('iframe');
  rahmen.setAttribute('scrolling', 'no');
  rahmen.setAttribute('allowtransparency', 'true');
  rahmen.setAttribute('aria-hidden', 'true');
  rahmen.tabIndex = -1;
  if (e.anpassbar) {
    rahmen.style.width = `${breite}px`;
    rahmen.style.height = `${hoehe}px`;
  } else {
    const s = Math.min(breite / e.aufloesung.breite, hoehe / e.aufloesung.hoehe);
    rahmen.style.width = `${e.aufloesung.breite}px`;
    rahmen.style.height = `${e.aufloesung.hoehe}px`;
    const x = (breite - e.aufloesung.breite * s) / 2;
    const y = (hoehe - e.aufloesung.hoehe * s) / 2;
    if (s !== 1 || x !== 0 || y !== 0) rahmen.style.transform = `translate(${x}px, ${y}px) scale(${s})`;
  }
  huelle.appendChild(rahmen);

  const a: Anzeige = {
    ebene: e.ebene,
    instanz: e.instanz,
    vorlage: e.vorlage,
    ausblendDauer: e.ausblendDauer,
    huelle,
    rahmen,
    geladen: false,
    warteschlange: [],
    datenJson: datenJson(e),
    schritt: e.schritt,
    weg: false,
    vorige,
  };
  anzeigen.set(e.ebene, a);
  // Spätere Änderungen kommen über die Warteschlange, nicht doppelt.
  const startDaten = a.datenJson;
  const startSchritt = a.schritt;

  const zeitlimit = setTimeout(() => {
    if (!a.geladen && !a.weg) melde(a, `Die Vorlage hat nach ${LADE_ZEITLIMIT / 1000} Sekunden noch nicht fertig geladen.`);
  }, LADE_ZEITLIMIT + verzoegerung);

  rahmen.addEventListener('load', () => {
    clearTimeout(zeitlimit);
    if (a.weg) return;
    const fenster = rahmen.contentWindow;
    if (!fenster) return;
    fenster.addEventListener('error', (ev) => melde(a, ev.message || 'Unbekannter Fehler im Skript der Vorlage.'));
    fenster.addEventListener('unhandledrejection', (ev) => melde(a, `Unbehandelter Fehler: ${fehlertext(ev.reason)}`));
    ton.haenge(fenster);
    if (vorige) {
      const abloesen = () => {
        a.vorige = null;
        ausblenden(vorige);
      };
      fenster.addEventListener('maz-zu-sehen', abloesen);
      setTimeout(abloesen, ABLOESE_ZEITLIMIT);
    }
    const f = funktionen(fenster);
    if (typeof f?.update !== 'function' || typeof f.play !== 'function') {
      melde(a, 'Die Vorlage hat keine Funktionen update() und play(). Ohne sie kann das Programm sie nicht steuern.');
    }
    rufe(a, 'update', startDaten);
    const los = () => {
      if (a.weg) return;
      // Nach dem Neuladen der Ausgabe: stehend zeigen, wenn die Vorlage das kann.
      if (mitAnimation || !rufe(a, 'sofort')) rufe(a, 'play');
      for (let i = 0; i < startSchritt; i++) rufe(a, 'next');
      a.geladen = true;
      for (const fn of a.warteschlange.splice(0)) fn();
    };
    // MAZen warten nicht aufeinander, der Kern gibt ihren Beginn vor.
    if (gleichlauf && mitAnimation && !e.maz) gleichlauf.treffen(`${a.ebene}:${a.instanz}`, los);
    else los();
  });

  const laden = () => {
    if (a.weg) return;
    rahmen.src = e.url;
    buehne.appendChild(huelle);
  };
  if (verzoegerung > 0) setTimeout(laden, verzoegerung);
  else laden();
}

function anwenden(n: ZustandNachricht): void {
  merkeVersatz(n.serverZeit);
  const neueProduktion = n.produktion?.id ?? null;
  if (neueProduktion !== produktionId) {
    for (const a of [...anzeigen.values()]) ausblenden(a, true);
    produktionId = neueProduktion;
  }
  produktion = n.produktion;
  ton.setze(n.ton);
  const groesse = n.produktion?.aufloesung ?? { breite: 1920, hoehe: 1080 };
  if (groesse.breite !== breite || groesse.hoehe !== hoehe) {
    breite = groesse.breite;
    hoehe = groesse.hoehe;
    // Andere Größe: alles neu aufbauen, stehend.
    for (const a of [...anzeigen.values()]) ausblenden(a, true);
    einpassen();
  }

  const mitAnimation = !stehend;
  const soll = new Map(n.ebenen.filter((e) => nurEbene === null || e.ebene === nurEbene).map((e) => [e.ebene, e]));

  for (const a of [...anzeigen.values()]) {
    const e = soll.get(a.ebene);
    if (!e || e.instanz !== a.instanz) continue;
    // Gleiche Einblendung: nur Inhalt oder Schritt ändern, ohne neue Animation.
    const json = datenJson(e);
    if (json !== a.datenJson) {
      a.datenJson = json;
      befehl(a, () => rufe(a, 'update', json));
    }
    while (a.schritt < e.schritt) {
      a.schritt++;
      befehl(a, () => rufe(a, 'next'));
    }
  }

  for (const a of [...anzeigen.values()]) {
    const e = soll.get(a.ebene);
    if (!e || e.instanz !== a.instanz) {
      if (e?.maz) {
        // Eine MAZ legt sich über das, was vorher da war. So blitzt zwischen zwei Videos nichts durch.
        einblenden(e, mitAnimation, 0, a);
        continue;
      }
      ausblenden(a);
      // Neue Grafik auf derselben Ebene erst, wenn die alte draußen ist.
      if (e) einblenden(e, mitAnimation, a.geladen ? a.ausblendDauer : 0);
    }
  }
  for (const [nr, e] of soll) {
    if (!anzeigen.has(nr)) einblenden(e, mitAnimation, 0);
  }
  stehend = false;
}

// ----- Notfall-PC: Die Seite folgt dem PC, der sendet -----

/** Die eigenen Fenster des Programms und der Monitor der Bedienung gehören fest zu ihrem PC. */
const kannUmziehen = !fensterArt && !vorschau;
/** Abstand der Fragen, sobald dieser PC schweigt oder das Senden abgegeben hat. */
const FRAGE_PAUSE = 300;
/** So lange bleiben die Grafiken nach dem Abgeben höchstens stehen, damit beim Umzug keine Lücke entsteht. */
const UMZUG_ZEITLIMIT = 3000;
let ausweich: Ausweich | null = null;
let reserve = false;
let sucht = false;

/** Fragt den anderen PC, ob er jetzt sendet, bis dieser hier wieder da ist. */
async function sucheSendenden(): Promise<void> {
  if (sucht) return;
  sucht = true;
  while (ausweich && (reserve || !verbindung || verbindung.readyState !== WebSocket.OPEN)) {
    const ziel = await sendenderPc(ausweich);
    if (ziel) {
      location.replace(`http://${ziel}${location.pathname}${location.search}`);
      return;
    }
    await new Promise((ok) => setTimeout(ok, FRAGE_PAUSE));
  }
  sucht = false;
}

function leeren(): void {
  for (const a of [...anzeigen.values()]) ausblenden(a, true);
}

let dunkel: ReturnType<typeof setTimeout> | undefined;
function empfange(n: ZustandNachricht): void {
  ausweich = kannUmziehen ? n.ausweich ?? null : null;
  const jetztReserve = n.rolle === 'reserve' && !vorschau;
  if (jetztReserve) {
    if (!reserve) {
      reserve = true;
      if (ausweich && anzeigen.size > 0) dunkel = setTimeout(leeren, UMZUG_ZEITLIMIT);
      else leeren();
    }
    stehend = true;
    void sucheSendenden();
    return;
  }
  reserve = false;
  clearTimeout(dunkel);
  anwenden(n);
}

// ----- Verbindung zum Kern, mit automatischem Wiederverbinden -----

let wartezeit = 500;
function verbinden(): void {
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?${vorschau ? 'vorschau' : `ton=${tonSeite()}`}`);
  verbindung = ws;
  let letzte = 0;
  let zu = false;
  const verloren = () => {
    if (zu) return;
    zu = true;
    clearInterval(waechter);
    ws.close();
    // Die Grafiken bleiben stehen. In OBS erscheint kein Hinweis, nur im Vorschau-Monitor.
    if (vorschau) hinweis.hidden = false;
    verbindung = null;
    setTimeout(verbinden, wartezeit);
    wartezeit = Math.min(wartezeit * 2, ausweich ? 1000 : 5000);
    void sucheSendenden();
  };
  // Ein PC ohne Strom oder mit gezogenem Kabel meldet sich nicht ab, er schweigt nur noch.
  const waechter = setInterval(() => {
    if (letzte && performance.now() - letzte > STILLE) verloren();
  }, 500);
  ws.addEventListener('open', () => {
    wartezeit = 500;
    hinweis.hidden = true;
    ton.melde();
  });
  ws.addEventListener('message', (ev) => {
    if (zu) return;
    letzte = performance.now();
    const n = JSON.parse(String(ev.data)) as { art: string };
    if (n.art === 'zustand') empfange(n as ZustandNachricht);
  });
  ws.addEventListener('close', verloren);
}

einpassen();
verbinden();
