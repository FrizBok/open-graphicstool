// Der Kern: Webserver für Bedienoberfläche, Ausgabeseite und Vorlagen,
// dazu die Live-Verbindung (WebSocket), über die alle Seiten den Zustand bekommen.

import { existsSync, promises as fs } from 'node:fs';
import { randomUUID } from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { WebSocketServer, type WebSocket } from 'ws';
import { gueltigeKennung, ordnerName } from './namen.ts';
import { aendere, dupliziere, finde, lege, loesche, mitGemeinsamen, naechster, positionOhne, sortiere, teileGemeinsame, uebernehmeTabelle } from './ablauf.ts';
import { ARTEN, findeArt, richteArtEin } from './arten.ts';
import { bauanleitung, schreibeClaudeMd } from './bauanleitung.ts';
import { beobachteOrdner, fingerabdruck } from './beobachter.ts';
import type { AusgabeDienst } from './ausgaben.ts';
import { EingabeFehler } from './fehler.ts';
import { exportiere, importiereText, importiereZip, KonfliktFehler, loescheMaz, loescheVorlage, neueVideoVorlage, speichereBild, speichereMaz, speichereVideo, speichereVorlage, produktionsDateien, tauscheVorlagen, uebernehmeVorlagen, vorlageAlsText, VorlagenFehler, type ImportErgebnis } from './import.ts';
import { pruefeListe } from './listen.ts';
import type { FernDatei } from './kopie.ts';
import { Notfall, type SendeStand } from './notfall.ts';
import { alleVorlagen, istSchleife, MAZ_ID, MAZ_VORLAGE, mazEnde, neueMaz, schalteMaz, VORLAUF, vorlageVon as vorlageAus } from './maz.ts';
import { naechsterSpot, spotsVon, stelleSpot } from './spots.ts';
import { ABLAGE, MEDIEN_ORDNER, Produktionen, VORLAGE_HTML, VORLAGEN_ORDNER, schreibeSicher } from './produktionen.ts';
import { Sendung, pruefeEbene } from './sendung.ts';
import { sendeDatei, sichererPfad } from './statisch.ts';
import { Steuerleitung } from './steuerleitung.ts';
import { berechneWerte, beschreibe, fuehreAus, type SteuerDienste, type SteuerQuelle } from './steuerung.ts';
import { SYMBOLE } from './steuersymbole.ts';
import { BILD_ARTEN, MAX_PEGEL, NDI_RATEN, PULS, SDI_ARTEN, SDI_FORMATE } from './typen.ts';
import type { Adresse, EbeneAusgabe, EbeneZustand, Eintrag, Feld, Felddaten, Feldtyp, Feldwert, Info, Liste, MazStand, Produktion, ProduktionKurz, ServerNachricht, Dartswert, Spielwert, TonStand, TonWunsch, Uhrwert, Zugang, ZustandNachricht } from './typen.ts';
import { leseTabelle } from './tabelle.ts';
import { normalisiereDarts, schalteDarts } from './darts.ts';
import { normalisiereSpieluhr, schalteSpieluhr } from './spieluhr.ts';
import { behalteUhren, normalisiereUhr, schalteUhr, stelleUhren } from './uhr.ts';
import { Updates, type UpdateProgramm } from './updates.ts';
import { kehreUm, Verlauf, type NeuerSchritt } from './verlauf.ts';
import { titelVon } from '../ui/helfer.ts';
import { bereinigeDaten, normalisiereWert } from './vorlage.ts';
import { fremdeHerkunft, GRUENDE, istLokal, Zugriff } from './zugriff.ts';

export interface KernOptionen {
  /** Ordner, in dem die Produktionen liegen. */
  produktionenOrdner: string;
  /** Ordner mit den gebauten Seiten (bedienung.html, ausgabe.html, …). */
  oberflaecheOrdner: string;
  /** Vorlagen, die in jede neue Produktion kopiert werden. */
  beispielOrdner?: string;
  /** Was das Programm für neue Vorlagen mitbringt. */
  beigaben?: {
    /** docs/vorlagenformat.md, Grundlage der Bauanleitung und der CLAUDE.md. */
    format: string;
    /** Ordner "schrift" für Vorlagen, die ihn benutzen, aber nicht mitbringen. */
    schrift: string;
    /** Ordner mit der index.html für Video-Vorlagen. */
    video: string;
    /** Ordner vorlagen-arten, für Produktionen nach Art. */
    arten: string;
  };
  /** Datei, in der sich das Programm die zuletzt benutzte Produktion merkt. */
  einstellungenDatei?: string;
  /** Legt beim ersten Start eine Beispiel-Produktion an, wenn es noch keine gibt. */
  beispielProduktion?: boolean;
  /** Ausgabe auf Bildschirme, NDI und SDI. Nur im Programm vorhanden, nicht im reinen Server. */
  ausgaben?: AusgabeDienst;
  /** Neue Versionen installieren. Nur im installierten Programm vorhanden. */
  updates?: UpdateProgramm;
  /** Öffnet einen Ordner im Explorer oder Finder. Nur im Programm vorhanden, nicht im reinen Server. */
  ordnerOeffnen?: (pfad: string) => void;
  /** Fragt am Grafik-PC nach einem Ordner, null = abgebrochen. Nur im Programm vorhanden. */
  ordnerWaehlen?: (start: string) => Promise<string | null>;
  /** Legt einen Ordner in den Papierkorb. Nur im Programm vorhanden, der reine Server löscht endgültig. */
  papierkorb?: (pfad: string) => Promise<void>;
  port: number;
  /** "0.0.0.0" = im ganzen Netzwerk erreichbar, "127.0.0.1" = nur auf diesem PC. */
  host: string;
  version: string;
  /** Name dieses PCs für den Notfall-PC, sonst der Name im Netzwerk. */
  pcName?: string;
}

/** Moduldatei für Companion, liegt neben der Bedienoberfläche (scripts/build.mjs). */
const COMPANION_MODUL = 'companion-modul.tgz';

export interface Kern {
  port: number;
  sendung: Sendung;
  produktionen: Produktionen;
  info(): Info;
  /** false, solange dieser PC als Notfall-PC nur mitläuft. */
  sendet(): boolean;
  stoppen(): Promise<void>;
}

/** Was sich auch auf einem Notfall-PC einstellen lässt: alles, was zu diesem einen PC gehört. */
const AM_NOTFALL_PC = new Set(['speicherort', 'ausgaben', 'ton', 'ordner-oeffnen', 'steuerung', 'tabelle']);

const MAX_ANFRAGE = 1024 * 1024;
const MAX_BILD = 100 * 1024 * 1024;
const MAX_TABELLE = 20 * 1024 * 1024;
const MAX_ZIP = 1024 * 1024 * 1024;
const MAX_VORLAGE = 20 * 1024 * 1024;
const MAX_VIDEO = 500 * 1024 * 1024;

class HttpFehler extends Error {
  status: number;
  constructor(status: number, text: string) {
    super(text);
    this.status = status;
  }
}

function sendeJson(res: ServerResponse, status: number, daten: unknown): void {
  const text = JSON.stringify(daten);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(text) });
  res.end(text);
}

async function leseRoh(req: IncomingMessage, hoechstens: number, zuGross: string): Promise<Buffer> {
  const teile: Buffer[] = [];
  let laenge = 0;
  for await (const teil of req) {
    laenge += (teil as Buffer).length;
    if (laenge > hoechstens) throw new HttpFehler(413, zuGross);
    teile.push(teil as Buffer);
  }
  return Buffer.concat(teile);
}

async function leseKoerper(req: IncomingMessage, hoechstens = MAX_ANFRAGE): Promise<Record<string, unknown>> {
  const roh = await leseRoh(req, hoechstens, 'Die Anfrage ist zu groß.');
  if (roh.length === 0) return {};
  try {
    const wert: unknown = JSON.parse(roh.toString('utf8'));
    if (typeof wert === 'object' && wert !== null && !Array.isArray(wert)) return wert as Record<string, unknown>;
  } catch {
    // unten
  }
  throw new HttpFehler(400, 'Die Anfrage enthält kein gültiges JSON-Objekt.');
}

export function netzwerkAdressen(): { name: string; ip: string }[] {
  const liste: { name: string; ip: string }[] = [];
  for (const [name, adressen] of Object.entries(os.networkInterfaces())) {
    for (const a of adressen ?? []) {
      if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) liste.push({ name, ip: a.address });
    }
  }
  return liste;
}

/** So oft sieht der Kern nach, ob ein fehlendes Laufwerk wieder da ist. */
const NACHSEHEN = 5000;

const PEGEL_WEGE = ['obs', 'geraet', 'ndi', 'sdi'] as const;

/** Aus den Einstellungen oder einer Anfrage. Ohne Angabe spielt der Ton dort, wo OBS oder vMix das Bild abholt. */
function leseTon(roh: unknown): TonWunsch {
  const w = (typeof roh === 'object' && roh !== null ? roh : {}) as Record<string, unknown>;
  const g = w.geraet as Record<string, unknown> | null | undefined;
  return { obs: w.obs !== false, geraet: g && typeof g.id === 'string' && g.id ? { id: g.id, name: String(g.name ?? '').slice(0, 200) } : null, ndi: w.ndi === true, sdi: w.sdi === true };
}

async function leseEinstellungen(datei: string | undefined): Promise<Record<string, unknown>> {
  if (!datei) return {};
  try {
    const wert: unknown = JSON.parse(await fs.readFile(datei, 'utf8'));
    return typeof wert === 'object' && wert !== null && !Array.isArray(wert) ? (wert as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Wie ein Schritt heißt und wessen er ist. `platz` null = nicht merken, zum Beispiel bei Befehlen aus Companion. */
interface Merkzettel {
  platz: string | null;
  text: string;
  schluessel?: string;
}

export async function starteKern(opt: KernOptionen): Promise<Kern> {
  const sendung = new Sendung();
  let produktion: Produktion | null = null;
  let ablaufPosition: string | null = null;
  let vorlagenStand = 0;
  let medienStand = 0;
  /** Stand der Dateien beim letzten Einlesen, um fremde Änderungen zu erkennen. */
  let abdruck = { vorlagen: '', medien: '' };
  const einstellungen = await leseEinstellungen(opt.einstellungenDatei);
  const zugriff = new Zugriff(einstellungen.zugriff);

  let schreibt: Promise<void> = Promise.resolve();
  async function merkeEinstellung(schluessel: string, wert: unknown): Promise<void> {
    if (!opt.einstellungenDatei) return;
    einstellungen[schluessel] = wert;
    const datei = opt.einstellungenDatei;
    // Nacheinander, damit bei zwei schnellen Änderungen die neuere stehen bleibt.
    schreibt = schreibt.then(async () => {
      try {
        await fs.mkdir(path.dirname(datei), { recursive: true });
        await schreibeSicher(datei, JSON.stringify(einstellungen, null, 2) + '\n');
      } catch (e) {
        console.error('Einstellungen konnten nicht gespeichert werden:', e);
      }
    });
    await schreibt;
  }

  const produktionen = new Produktionen(opt.produktionenOrdner, einstellungen.speicherort, (orte) => merkeEinstellung('speicherort', orte));
  await produktionen.bereitstellen().catch((e: unknown) => {
    // Fehlt nur das gewählte Laufwerk, läuft das Programm trotzdem. Die Oberfläche sagt es.
    if (!(e instanceof EingabeFehler)) throw e;
    console.warn(e.message);
  });
  await produktionen.raeumeAuf();

  const vorlageVon = (id: string) => vorlageAus(produktion, id);

  const ton: TonStand = { ...leseTon(einstellungen.ton), fehler: '' };

  // ----- Zustand an alle verteilen -----

  /** Zählt hoch, wenn sich Dateien der gewählten Produktion geändert haben. Der Notfall-PC holt sie dann. */
  let dateienStand = 0;
  let ordnerStand = 0;
  let letzteProduktion: Produktion | null = null;
  let hatGesendet = false;
  const notfall: Notfall = new Notfall(
    {
      version: opt.version,
      name: opt.pcName ?? os.hostname(),
      ordner: path.resolve(opt.produktionenOrdner),
      wo: (id) => produktionen.pfad(id),
      weggeraeumt: (id) => produktionen.vergiss(id),
      port: () => port,
      adressen: () => (opt.host === '127.0.0.1' || opt.host === 'localhost' ? [] : netzwerkAdressen().map((a) => a.ip)),
      stand: () => ({ produktion: produktion?.id ?? null, ablaufPosition, ebenen: sendung.stand().ebenen, zugriff: zugriff.einstellung(), dateien: dateienStand, ordner: ordnerStand }),
      uebernimm: uebernimmStand,
      dateienDa: (id) => nacheinander(() => dateienDa(id)),
      hatGesendet: () => hatGesendet,
      leereSendung: () => sendung.allesAus(),
      speichere: (wert) => merkeEinstellung('notfall', wert),
      rolleGeaendert() {
        verteileZustand();
        sendeNotfall();
        planeWecker();
      },
      anzeigeGeaendert() {
        sendeNotfall();
        steuerleitung.geaendert();
      },
    },
    einstellungen.notfall,
  );

  function ebenenFuerAusgabe(): EbeneAusgabe[] {
    const stand = sendung.stand();
    const ergebnis: EbeneAusgabe[] = [];
    for (const e of stand.ebenen) {
      const v = vorlageVon(e.vorlage);
      if (!v || !produktion) continue;
      ergebnis.push({
        ...e,
        url: `/p/${encodeURIComponent(produktion.id)}/${VORLAGEN_ORDNER}/${encodeURIComponent(e.vorlage)}/${VORLAGE_HTML}`,
        aufloesung: v.aufloesung,
        anpassbar: v.anpassbar,
        // Bei einem harten Schnitt ist das Bild sofort weg, die nächste Grafik muss nicht warten.
        ausblendDauer: e.maz && e.daten.uebergang !== 'weich' ? 0 : v.ausblendDauer,
        name: v.name,
      });
    }
    return ergebnis;
  }

  function zustand(): ZustandNachricht {
    return { art: 'zustand', version: sendung.stand().version, serverZeit: Date.now(), produktion, ebenen: ebenenFuerAusgabe(), vorlagenStand, medienStand, ablaufPosition, ton, obsOffen: obsSeiten.size > 0, rolle: notfall.rolle, ausweich: notfall.ausweich() };
  }

  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  const lebendig = new WeakSet<WebSocket>();
  /** Ausgabeseiten in OBS, vMix oder einem Browser. Die eigenen Fenster des Programms nennen ihre Tonseite. Seiten älterer Versionen tun das nicht und zählen hier mit. */
  const obsSeiten = new Set<WebSocket>();
  /** Verbindungen der Bedienoberfläche mit ihrer Anfrage, damit sich der Zugang später noch einmal prüfen lässt. */
  const bedienplaetze = new Map<WebSocket, IncomingMessage>();

  /** Ausgabeseiten brauchen die vorbereiteten Grafiken nicht. Sie sind ohne PIN erreichbar und bekommen sie deshalb nicht zu sehen. */
  function fuerAusgabe(n: ServerNachricht, vorschau: boolean): ServerNachricht {
    if (n.art !== 'zustand') return n;
    // Ein Notfall-PC gibt nichts aus. Nur der Monitor in der Bedienoberfläche zeigt, was er zeigen würde.
    return { ...n, produktion: n.produktion && { ...n.produktion, eintraege: [], ordner: undefined }, ebenen: n.rolle === 'reserve' && !vorschau ? [] : n.ebenen };
  }
  const vorschauen = new WeakSet<WebSocket>();
  function verteile(n: ServerNachricht): void {
    const alles = JSON.stringify(n);
    const ausgabe = JSON.stringify(fuerAusgabe(n, false));
    const vorschau = JSON.stringify(fuerAusgabe(n, true));
    for (const ws of wss.clients) if (ws.readyState === ws.OPEN) ws.send(bedienplaetze.has(ws) ? alles : vorschauen.has(ws) ? vorschau : ausgabe);
  }
  const verlauf = new Verlauf((ablage) => void fs.rm(ablage, { recursive: true, force: true }).catch((e: unknown) => console.warn('Aufgehobene Vorlage konnte nicht gelöscht werden:', e)));
  let zustandGeplant = false;
  /** Fasst mehrere Änderungen im selben Durchlauf zu einer Nachricht zusammen. */
  function verteileZustand(): void {
    if (zustandGeplant) return;
    zustandGeplant = true;
    queueMicrotask(() => {
      zustandGeplant = false;
      if (produktion !== letzteProduktion) {
        letzteProduktion = produktion;
        dateienStand++;
        // Eine geänderte Werbeliste kann bestimmen, was als Nächstes läuft.
        planeWecker();
      }
      if (notfall.rolle === 'haupt' && sendung.stand().ebenen.length) hatGesendet = true;
      notfall.sendungGeaendert();
      verteile(zustand());
      sendeVerlauf();
      steuerleitung.geaendert();
      if (produktion) opt.ausgaben?.setzeAufloesung(produktion.aufloesung);
    });
  }
  /** Ob OBS die Ausgabe offen hat, braucht nur die Bedienoberfläche. */
  function sendeObsOffen(): void {
    const text = JSON.stringify(zustand());
    for (const ws of bedienplaetze.keys()) if (ws.readyState === ws.OPEN) ws.send(text);
  }
  /** Jeder Bedienplatz erfährt nur, was er selbst rückgängig machen kann, und nur, wenn sich daran etwas geändert hat. */
  const verlaufGesendet = new WeakMap<WebSocket, string>();
  function sendeVerlauf(an: Iterable<WebSocket> = bedienplaetze.keys()): void {
    for (const ws of an) {
      const platz = new URL(bedienplaetze.get(ws)?.url ?? '/', 'http://x').searchParams.get('platz') ?? '';
      const text = JSON.stringify({ art: 'verlauf', ...verlauf.stand(platz, produktion?.id ?? null) } satisfies ServerNachricht);
      if (ws.readyState !== ws.OPEN || verlaufGesendet.get(ws) === text) continue;
      verlaufGesendet.set(ws, text);
      ws.send(text);
    }
  }
  /** Der Stand der Ausgabewege geht nur an Bedienoberflächen. */
  function sendeAusgaben(an: Iterable<WebSocket> = bedienplaetze.keys()): void {
    if (!opt.ausgaben) return;
    const text = JSON.stringify({ art: 'ausgaben', ...opt.ausgaben.stand() } satisfies ServerNachricht);
    for (const ws of an) if (ws.readyState === ws.OPEN) ws.send(text);
  }
  function sendeNotfall(an: Iterable<WebSocket> = bedienplaetze.keys()): void {
    const text = JSON.stringify({ art: 'notfall', ...notfall.stand() } satisfies ServerNachricht);
    for (const ws of an) if (ws.readyState === ws.OPEN) ws.send(text);
  }
  const updates = opt.updates
    ? new Updates({
        programm: opt.updates,
        version: opt.version,
        aufSendung: () => notfall.rolle === 'haupt' && sendung.stand().ebenen.length > 0,
        speichere: (wert) => merkeEinstellung('updates', wert),
        geaendert: () => sendeUpdates(),
      })
    : null;
  /** Updates gehen nur den Grafik-PC selbst etwas an. */
  function sendeUpdates(an: Iterable<WebSocket> = bedienplaetze.keys()): void {
    if (!updates) return;
    const text = JSON.stringify({ art: 'updates', ...updates.stand() } satisfies ServerNachricht);
    for (const ws of an) if (ws.readyState === ws.OPEN && istLokal(bedienplaetze.get(ws)!)) ws.send(text);
  }
  if (updates) {
    await updates.bereite(einstellungen.updates);
    sendung.beobachten(() => updates.sendungGeaendert());
  }
  sendung.beobachten(verteileZustand);
  sendung.beobachten(planeWecker);

  // Fernsteuerung für Companion. Die Liste der Produktionen liegt auf der Festplatte und wird nur nach Änderungen neu gelesen.
  let produktionenListe: ProduktionKurz[] | null = null;
  const steuerQuelle = (): SteuerQuelle => {
    const { rolle, partner, verbunden, kopie, konflikt } = notfall.stand();
    // Auf dem Stream Deck heißt Rot „auf Sendung“. Auf dem Notfall-PC ist das nichts.
    const ebenen = rolle === 'reserve' ? [] : ebenenFuerAusgabe();
    return { produktion, produktionen: (produktionenListe ?? []).filter((p) => !p.archiviert && !p.fehlt), ebenen, ablaufPosition, notfall: { rolle, partner: partner?.name ?? null, verbunden, konflikt, vollstaendig: !!kopie?.geprueft && !kopie.aktiv.dateien && !kopie.andere.dateien } };
  };
  let produktionenStand = 0;
  async function ladeSteuerQuelle(): Promise<SteuerQuelle> {
    while (!produktionenListe) {
      const stand = produktionenStand;
      const liste = await produktionen.liste();
      // Kam während des Lesens eine Änderung dazu, ist die Liste schon veraltet.
      if (stand === produktionenStand) produktionenListe = liste;
    }
    return steuerQuelle();
  }
  /** Aufrufen, sobald eine Produktion angelegt, umbenannt oder von Hand geändert wurde, und zwar vor der Antwort. */
  function produktionenGeaendert(): void {
    produktionenListe = null;
    produktionenStand++;
    steuerleitung.geaendert();
  }
  const steuerleitung = new Steuerleitung(ladeSteuerQuelle, opt.version, () => ({ rolle: notfall.rolle, ausweich: notfall.ausweich() }));

  // Grafiken mit Standzeit gehen von selbst aus, und eine MAZ ist irgendwann zu Ende. Es läuft immer nur ein Wecker, für das
  // nächste fällige Ereignis. Jede Änderung an der Sendung stellt ihn neu.
  let wecker: ReturnType<typeof setTimeout> | undefined;
  let weckerGeplant = false;
  function planeWecker(): void {
    if (weckerGeplant) return;
    weckerGeplant = true;
    queueMicrotask(() => {
      weckerGeplant = false;
      stelleWecker();
    });
  }
  function stelleWecker(): void {
    clearTimeout(wecker);
    // Auf dem Notfall-PC entscheidet der Haupt-PC, wann etwas ausgeht. Übernimmt dieser hier, geht es sofort weiter.
    if (notfall.rolle === 'reserve') return;
    const zeiten = [sendung.abgelaufeneAusblenden()];
    for (const e of sendung.stand().ebenen) {
      const spot = stelleSpot(spotsVon(produktion, vorlageVon(e.vorlage), e.daten), e.spot ?? null, Date.now());
      if (spot !== (e.spot ?? null)) sendung.setzeSpot(e.ebene, spot);
      if (spot) zeiten.push(spot.start + spot.dauer);
    }
    for (const e of sendung.stand().ebenen) {
      const ende = mazEnde(e);
      if (ende === null) continue;
      // Folgt im Ablauf auf derselben Ebene gleich die nächste MAZ, beginnt sie genau mit dem Ende dieser hier.
      const folgt = e.daten.ende === 'weiter' && e.eintrag === ablaufPosition && produktion ? naechster(produktion.eintraege, ablaufPosition) : null;
      const nahtlos = folgt?.vorlage === MAZ_ID && (folgt.ebene ?? MAZ_VORLAGE.ebene) === e.ebene;
      const faellig = nahtlos ? ende - VORLAUF : ende;
      if (faellig <= Date.now()) beendeMaz(e);
      else zeiten.push(faellig);
    }
    const bald = Math.min(...zeiten.filter((z) => z !== null));
    // Längere Zeiten kann ein Zeitgeber nicht. Er prüft dann zwischendurch noch einmal.
    if (Number.isFinite(bald)) wecker = setTimeout(stelleWecker, Math.min(3600000, Math.max(0, bald - Date.now()) + 5));
  }
  /** Eine MAZ ist durchgelaufen. */
  function beendeMaz(e: EbeneZustand): void {
    if (e.daten.ende === 'stehen') return sendung.setzeMaz(e.ebene, { ...e.maz!, start: null, position: e.maz!.dauer });
    // "Weiter" nur, wenn der Ablauf noch bei dieser MAZ steht. Hat inzwischen jemand anderswo weitergemacht, geht sie einfach aus.
    if (e.daten.ende === 'weiter' && e.eintrag && e.eintrag === ablaufPosition && produktion && naechster(produktion.eintraege, ablaufPosition)) {
      try {
        weiterImAblauf();
        return;
      } catch (fehler) {
        const text = fehler instanceof Error ? fehler.message : String(fehler);
        verteile({ art: 'vorlagenfehler', ebene: e.ebene, vorlage: 'MAZ', text: `Nach dem Video ging es nicht weiter: ${text}`, zeit: Date.now() });
      }
    }
    sendung.ausblenden(e.ebene);
  }

  // Änderungen an Produktion und Ablauf laufen nacheinander, damit zwei Bedienplätze sich nicht gegenseitig überschreiben.
  let schlange: Promise<unknown> = Promise.resolve();
  function nacheinander<T>(fn: () => Promise<T>): Promise<T> {
    const ergebnis = schlange.then(fn);
    schlange = ergebnis.catch(() => {});
    return ergebnis;
  }

  wss.on('connection', (ws, req) => {
    lebendig.add(ws);
    if (istBedienung(req)) {
      bedienplaetze.set(ws, req);
      ws.on('close', () => bedienplaetze.delete(ws));
    } else if (hatParameter(req, 'vorschau')) vorschauen.add(ws);
    else if (['obs', null].includes(new URL(req.url ?? '/', 'http://x').searchParams.get('ton'))) {
      obsSeiten.add(ws);
      if (obsSeiten.size === 1) sendeObsOffen();
      ws.on('close', () => {
        obsSeiten.delete(ws);
        if (!obsSeiten.size) sendeObsOffen();
      });
    }
    ws.on('pong', () => lebendig.add(ws));
    ws.on('close', () => {
      if (tonFenster === ws) meldeTon(null, '');
    });
    ws.on('message', (roh) => {
      // Die Ausgabeseite meldet Fehler aus Vorlagen und was sie gerade an Ton abspielt. Steuerbefehle gehen nur über HTTP.
      try {
        const n = JSON.parse(String(roh)) as Record<string, unknown>;
        if (n.art === 'pegel' && Array.isArray(n.werte) && n.werte.length === 2 && n.werte.every((w) => typeof w === 'number' && w >= 0 && w <= MAX_PEGEL)) {
          const text = JSON.stringify({ art: 'pegel', weg: PEGEL_WEGE.find((w) => w === n.weg) ?? 'obs', werte: n.werte as [number, number] } satisfies ServerNachricht);
          for (const b of bedienplaetze.keys()) if (b.readyState === b.OPEN) b.send(text);
        } else if (n.art === 'ton' && typeof n.fehler === 'string' && istLokal(req)) meldeTon(ws, n.fehler.slice(0, 300));
        else if (n.art === 'vorlagenfehler' && typeof n.text === 'string' && typeof n.ebene === 'number' && typeof n.vorlage === 'string') {
          verteile({ art: 'vorlagenfehler', ebene: n.ebene, vorlage: n.vorlage.slice(0, 200), text: n.text.slice(0, 1000), zeit: Date.now() });
        }
      } catch {
        // Unlesbare Nachrichten werden ignoriert.
      }
    });
    ws.send(JSON.stringify(bedienplaetze.has(ws) ? zustand() : fuerAusgabe(zustand(), vorschauen.has(ws))));
    if (bedienplaetze.has(ws)) {
      sendeAusgaben([ws]);
      sendeNotfall([ws]);
      sendeUpdates([ws]);
      sendeVerlauf([ws]);
    }
  });
  /** Das Fenster für das Tongerät sagt, ob es dort wirklich spielen kann. */
  let tonFenster: WebSocket | null = null;
  function meldeTon(von: WebSocket | null, fehler: string): void {
    tonFenster = von;
    if (ton.fehler === fehler) return;
    ton.fehler = fehler;
    verteileZustand();
  }
  const herzschlag = setInterval(() => {
    for (const ws of wss.clients) {
      if (!lebendig.has(ws)) {
        ws.terminate();
        continue;
      }
      lebendig.delete(ws);
      ws.ping();
    }
  }, 15000);
  const puls = setInterval(() => {
    for (const ws of wss.clients) if (ws.readyState === ws.OPEN) ws.send('{"art":"puls"}');
  }, PULS);

  // ----- Ordner beobachten -----

  const beobachtet = new Map<string, () => void>();
  let beobachtenAn = false;
  let siehtNach = false;
  /** Ordner einer Produktion, die gerade gelöscht wird. Unter Windows hielte das Beobachten ihn fest. */
  let losgelassen: string | null = null;
  /**
   * Beobachtet den Standardordner und jede Produktion an einem anderen Ort. Was nicht mehr dazugehört oder umzieht, wird
   * sofort losgelassen. Ob ein Ordner da ist, fragt der Kern nebenher: Ein totes Netzlaufwerk darf die Sendung nicht aufhalten.
   */
  function beobachte(): void {
    const soll = () => new Set(beobachtenAn ? [produktionen.ordner, ...produktionen.einzelne()].filter((o) => o !== losgelassen) : []);
    let neu = false;
    const lassLos = (o: string) => {
      beobachtet.get(o)?.();
      if (beobachtet.delete(o)) neu = true;
    };
    for (const o of [...beobachtet.keys()]) if (!soll().has(o)) lassLos(o);
    if (siehtNach) return;
    siehtNach = true;
    void (async () => {
      for (const o of soll()) {
        const da = await fs.access(o).then(() => true, () => false);
        if (!soll().has(o)) continue;
        if (!da) lassLos(o);
        else if (!beobachtet.has(o)) {
          beobachtet.set(o, beobachteOrdner(o, () => nacheinander(uebernehmeVonPlatte)));
          neu = true;
        }
      }
      if (neu && beobachtenAn) await nacheinander(uebernehmeVonPlatte);
    })()
      .catch((e: unknown) => console.error('Produktionen konnten nicht gelesen werden:', e))
      .finally(() => (siehtNach = false));
  }

  // ----- Produktion wählen und neu einlesen -----

  async function leseAbdruck(id: string | null): Promise<typeof abdruck> {
    if (!id) return { vorlagen: '', medien: '' };
    return { vorlagen: await fingerabdruck(produktionen.pfad(id, VORLAGEN_ORDNER)), medien: await fingerabdruck(produktionen.pfad(id, MEDIEN_ORDNER)) };
  }

  async function waehleProduktion(id: string | null): Promise<void> {
    const grund = id === null ? null : await produktionen.gesperrt(id);
    if (grund) throw new EingabeFehler(grund);
    if (id !== null && !(await produktionen.existiert(id))) throw new EingabeFehler(`Die Produktion "${id}" gibt es nicht.`);
    const stand = await leseAbdruck(id);
    const neu = id ? await produktionen.lade(id) : null;
    abdruck = stand;
    if (neu?.id !== produktion?.id) ablaufPosition = null;
    produktion = neu;
    vorlagenStand++;
    sendung.setzeProduktion(id);
    await merkeEinstellung('produktion', id);
    verteileZustand();
  }

  /** Wechsel auf Wunsch eines Bedienplatzes. */
  async function oeffneProduktion(id: string | null): Promise<void> {
    if (id !== null && (await produktionen.existiert(id)) && (await produktionen.kurz(id)).archiviert) throw new EingabeFehler('Diese Produktion liegt im Archiv. Hole sie zuerst zurück.');
    await waehleProduktion(id);
  }

  /**
   * Nimmt eine Produktion aus der Auswahl, `fn` archiviert oder löscht sie. Ist sie gerade offen, öffnet sich vorher eine
   * andere, damit niemand mehr ihre Dateien benutzt. Klappt `fn` nicht, bleibt sie offen.
   */
  function nimmWeg(id: string, fn: () => Promise<void>): Promise<void> {
    return nacheinander(async () => {
      if (!(await produktionen.existiert(id))) throw new EingabeFehler('Diese Produktion gibt es nicht mehr.');
      const offen = produktion?.id === id;
      if (offen) {
        if (sendung.stand().ebenen.length) throw new EingabeFehler('Von dieser Produktion ist gerade etwas auf Sendung. Blende zuerst alles aus.');
        await waehleProduktion((await produktionen.liste()).find((p) => p.id !== id && !p.archiviert && !p.fehlt)?.id ?? null);
      }
      try {
        await fn();
      } catch (e) {
        if (offen && !sendung.stand().ebenen.length && (await produktionen.existiert(id))) await waehleProduktion(id);
        throw e;
      } finally {
        produktionenGeaendert();
      }
    });
  }

  /** Gelöschte Produktionen. Der Notfall-PC räumt danach seine Kopien weg, sonst kämen sie bei einem Tausch der Rollen zurück. */
  let geloescht = Array.isArray(einstellungen.geloescht) ? einstellungen.geloescht.filter(gueltigeKennung) : [];
  async function loescheProduktion(id: string): Promise<void> {
    // Ohne ihr Laufwerk lässt sie sich nur aus der Liste nehmen. Ist sie noch offen, bleibt sie.
    if (produktion?.id !== id && (await produktionen.gesperrt(id)) && !(await produktionen.existiert(id))) {
      await produktionen.vergiss(id);
      produktionenGeaendert();
      beobachte();
      return;
    }
    losgelassen = produktionen.pfad(id);
    beobachte();
    try {
      await nimmWeg(id, () => produktionen.loesche(id, opt.papierkorb));
    } finally {
      losgelassen = null;
      beobachte();
    }
    geloescht = [...geloescht.filter((x) => x !== id), id].slice(-200);
    await merkeEinstellung('geloescht', geloescht);
  }

  /** Bringt eine Produktion an einen anderen Ort. Die offene ist so lange zu und geht danach wieder auf. */
  async function verschiebeProduktion(id: string, ort: unknown): Promise<void> {
    let offen = false;
    await produktionen.waehrendUmzug(id, async () => {
      const ziel = await produktionen.pruefeZiel(id, ort);
      if (!ziel) return;
      offen = await nacheinander(async () => {
        if (produktion?.id !== id) return false;
        if (sendung.stand().ebenen.length) throw new EingabeFehler('Von dieser Produktion ist gerade etwas auf Sendung. Blende zuerst alles aus.');
        await waehleProduktion(null);
        return true;
      });
      beobachte();
      // Außerhalb der Reihe: Große Videos brauchen Minuten, und eine andere Produktion kann so lange senden.
      await produktionen.ziehUm(id, ziel);
      verlauf.vergissVorlagen(id);
    }).finally(async () => {
      produktionenGeaendert();
      beobachte();
      // Hat inzwischen jemand eine andere geöffnet, bleibt die.
      if (offen) await nacheinander(async () => (produktion ? undefined : waehleProduktion(id)));
    });
  }

  async function neuEinlesen(): Promise<void> {
    if (!produktion) return;
    const grund = await produktionen.gesperrt(produktion.id);
    if (grund) throw new EingabeFehler(grund);
    if (!(await produktionen.existiert(produktion.id))) {
      await waehleProduktion(null);
      return;
    }
    abdruck = await leseAbdruck(produktion.id);
    produktion = await produktionen.lade(produktion.id);
    vorlagenStand++;
    // Grafiken, deren Vorlage es nicht mehr gibt oder die jetzt fehlerhaft ist, gehen von der Sendung.
    for (const e of sendung.stand().ebenen) {
      if (!vorlageVon(e.vorlage)) sendung.ausblenden(e.ebene);
    }
    verteileZustand();
  }

  /**
   * Jemand hat im Ordner der Produktionen etwas geändert, zum Beispiel Claude Code. Anders als beim Neueinlesen per Knopf
   * geht dabei nie etwas von der Sendung: Eine halb geschriebene Vorlage behält so lange ihre alte Beschreibung.
   */
  async function uebernehmeVonPlatte(): Promise<void> {
    ordnerStand++;
    notfall.sendungGeaendert();
    const liste = await produktionen.liste();
    if (JSON.stringify(liste) !== JSON.stringify(produktionenListe)) produktionenGeaendert();
    const p = produktion;
    if (!p || !(await produktionen.existiert(p.id))) return;
    const stand = await leseAbdruck(p.id);
    const neu = await produktionen.lade(p.id);
    if (neu.ablaufFehler.length) neu.eintraege = p.eintraege;
    const laeuft = new Set(sendung.stand().ebenen.map((e) => e.vorlage));
    for (const alt of p.vorlagen) {
      if (!alt.vorlage || !laeuft.has(alt.id)) continue;
      const i = neu.vorlagen.findIndex((v) => v.id === alt.id);
      if (i < 0) neu.vorlagen.push(alt);
      else if (!neu.vorlagen[i]!.vorlage) neu.vorlagen[i] = { ...neu.vorlagen[i]!, vorlage: alt.vorlage };
    }
    const vorlagenNeu = stand.vorlagen !== abdruck.vorlagen;
    const medienNeu = stand.medien !== abdruck.medien;
    if (!vorlagenNeu && !medienNeu && JSON.stringify(neu) === JSON.stringify(p)) return;
    abdruck = stand;
    if (vorlagenNeu) vorlagenStand++;
    if (medienNeu) medienStand++;
    produktion = neu;
    verteileZustand();
  }

  // ----- Notfall-PC: dem Haupt-PC folgen -----

  let zuletztGefolgt: SendeStand | null = null;
  /** Bringt diesen PC auf den Stand des Haupt-PCs. Fehlt die Produktion hier noch, holt `dateienDa` das nach. */
  async function uebernimmStand(s: SendeStand): Promise<void> {
    zuletztGefolgt = s;
    if (s.produktion === (produktion?.id ?? null)) return setzeStand(s);
    await nacheinander(async () => {
      // Inzwischen kann ein neuerer Stand da sein.
      const neu = zuletztGefolgt;
      if (!neu) return;
      if (neu.produktion !== (produktion?.id ?? null)) {
        const da = neu.produktion !== null && (await produktionen.existiert(neu.produktion));
        abdruck = await leseAbdruck(da ? neu.produktion : null);
        produktion = da ? await produktionen.lade(neu.produktion!) : null;
        vorlagenStand++;
        if (da) await merkeEinstellung('produktion', neu.produktion);
      }
      setzeStand(zuletztGefolgt ?? neu);
    });
  }
  function setzeStand(s: SendeStand): void {
    ablaufPosition = s.ablaufPosition;
    sendung.uebernehme(s.produktion, s.ebenen);
    // Dieselbe PIN auf beiden PCs, damit Handys und Companion nach der Übernahme weiterarbeiten können.
    const z = zugriff.einstellung();
    if (z.modus !== s.zugriff.modus || z.pin !== s.zugriff.pin) void setzeZugriff({ ...s.zugriff }).catch((e: unknown) => console.error('PIN des Haupt-PCs konnte nicht übernommen werden:', e));
  }
  /** Neue Dateien sind auf der Platte. */
  async function dateienDa(id: string): Promise<void> {
    if (id === zuletztGefolgt?.produktion && !produktion) {
      produktionenGeaendert();
      if (!(await produktionen.existiert(id))) return;
      abdruck = await leseAbdruck(id);
      produktion = await produktionen.lade(id);
      vorlagenStand++;
      await merkeEinstellung('produktion', id);
      setzeStand(zuletztGefolgt);
      return;
    }
    await uebernehmeVonPlatte();
  }

  /** Ändert, wer von anderen Geräten aus bedienen darf. */
  async function setzeZugriff(roh: Record<string, unknown>): Promise<void> {
    zugriff.aendere(roh);
    await merkeEinstellung('zugriff', zugriff.zumSpeichern());
    // Geräte ohne Zugang sofort trennen. Ihre Oberfläche fragt dann nach der PIN.
    for (const [ws, anfrage] of bedienplaetze) if (zugriff.pruefe(anfrage).grund) ws.close();
    steuerleitung.trenne((anfrage) => !!zugriff.pruefe(anfrage).grund);
    notfall.sendungGeaendert();
  }

  // ----- Rückgängig -----

  type Aenderung = NeuerSchritt extends infer S ? (S extends unknown ? Omit<S, 'platz' | 'produktion' | 'text' | 'schluessel' | 'zeit'> : never) : never;
  function merke(zettel: Merkzettel | undefined, p: Produktion, aenderung: Aenderung): void {
    if (!zettel?.platz) return;
    verlauf.merke({ platz: zettel.platz, produktion: p.id, text: zettel.text, schluessel: zettel.schluessel ?? '', zeit: Date.now(), ...aenderung } as NeuerSchritt);
  }
  const titel = (p: Produktion, e: Eintrag) => `„${titelVon(e, vorlageAus(p, e.vorlage))}“`;
  const aufSendung = (passt: (e: EbeneZustand) => boolean) => sendung.stand().ebenen.some(passt);

  /** Nimmt den letzten Schritt dieses Bedienplatzes zurück oder wiederholt ihn. Zurück kommt, was die Bedienung danach zeigen soll. */
  function geheImVerlauf(platz: string | null, richtung: 'zurueck' | 'vor'): Promise<{ text: string; eintrag?: string; liste?: string; vorlage?: string }> {
    return nacheinander(async () => {
      const p = produktion;
      const s = platz && p ? verlauf.letzter(platz, p.id, richtung) : null;
      if (!p || !s) throw new EingabeFehler(richtung === 'zurueck' ? 'Es gibt nichts mehr rückgängig zu machen.' : 'Es gibt nichts zu wiederholen.');
      const paar = <T,>(alt: T, neu: T): [T, T] => (richtung === 'zurueck' ? [alt, neu] : [neu, alt]);
      if (s.art === 'vorlagen') {
        const namen = s.ids.map((id) => vorlageAus(p, id)?.name ?? id).join(', ');
        if (aufSendung((e) => s.ids.includes(e.vorlage))) throw new EingabeFehler(`Die Vorlage „${namen}“ ist gerade auf Sendung. Blende die Grafik zuerst aus.`);
        await tauscheVorlagen(produktionen, p.id, s.ids, s.ablage);
        verlauf.verschiebe(s);
        produktionenGeaendert();
        await neuEinlesen();
        return { text: s.text, vorlage: s.ids.find((id) => produktion?.vorlagen.some((v) => v.id === id)) };
      }
      if (s.art === 'liste') {
        const [ziel, von] = paar(s.alt, s.neu);
        const jetzt = p.listen.find((l) => l.id === s.id);
        if (jetzt?.fehler.length) throw new EingabeFehler(`Die Liste ist beschädigt und wird nicht überschrieben. ${jetzt.fehler.join(' ')}`);
        const neu = !ziel ? null : !jetzt || !von ? (jetzt ?? ziel) : { ...jetzt, name: jetzt.name === von.name ? ziel.name : jetzt.name, eintraege: kehreUm(jetzt.eintraege, ziel.eintraege, von.eintraege) };
        if (neu) await produktionen.speichereListe(p.id, neu);
        else if (jetzt) await produktionen.loescheListe(p.id, s.id);
        verlauf.verschiebe(s);
        setzeListe(p, s.id, neu);
        return { text: s.text, liste: neu ? s.id : undefined };
      }
      if (p.ablaufFehler.length) throw new EingabeFehler(`ablauf.json ist beschädigt und wird nicht überschrieben. ${p.ablaufFehler.join(' ')}`);
      const vorher = new Map(p.eintraege.map((e) => [e.id, e]));
      const vorlagen = alleVorlagen(p);
      let liste = kehreUm(p.eintraege, ...paar(s.alt, s.neu)).map((e) => (vorher.has(e.id) ? e : mitGemeinsamen(e, p.eintraege, vorlagen)));
      // Eine Taste gehört immer nur einer Grafik. Hat sie inzwischen eine andere, behält die sie.
      liste = liste.map((e) => (e.taste && vorher.get(e.id)?.taste !== e.taste && liste.some((x) => x !== e && x.taste === e.taste) ? { ...e, taste: '' } : e));
      liste = teileGemeinsame(p.eintraege, liste, vorlagen);
      const fehlt = p.eintraege.filter((e) => !liste.some((x) => x.id === e.id));
      const laeuft = fehlt.find((e) => aufSendung((x) => x.eintrag === e.id));
      if (laeuft) throw new EingabeFehler(`${titel(p, laeuft)} ist gerade auf Sendung. Blende die Grafik zuerst aus.`);
      await produktionen.speichereAblauf(p.id, liste);
      let rest = p.eintraege;
      for (const e of fehlt) {
        ablaufPosition = positionOhne(rest, e.id, ablaufPosition);
        rest = rest.filter((x) => x !== e);
      }
      verlauf.verschiebe(s);
      produktion = { ...p, eintraege: liste };
      verteileZustand();
      return { text: s.text, eintrag: (liste.find((e) => !vorher.has(e.id)) ?? liste.find((e) => JSON.stringify(e) !== JSON.stringify(vorher.get(e.id))))?.id };
    });
  }

  /** Ändert Vorlagen der gewählten Produktion. `fn` hebt den alten Stand in `ablage` auf und nennt, was sich geändert hat. */
  async function aendereVorlagen<T>(platz: string | null, fn: (ablage: string | undefined) => Promise<{ ergebnis: T; ids: string[]; text: string }>): Promise<T> {
    const p = produktion;
    const ablage = platz && p ? produktionen.neben(p.id, `${ABLAGE}${randomUUID()}`) : undefined;
    let gemerkt = false;
    try {
      const { ergebnis, ids, text } = await fn(ablage);
      if (p && ablage && ids.length) {
        await fs.mkdir(ablage, { recursive: true });
        merke({ platz, text }, p, { art: 'vorlagen', ablage, ids });
        gemerkt = true;
      }
      if (p && produktion?.id === p.id) await nacheinander(neuEinlesen);
      return ergebnis;
    } finally {
      if (ablage && !gemerkt) await fs.rm(ablage, { recursive: true, force: true }).catch(() => {});
    }
  }
  const importierte = (r: ImportErgebnis) => (r.art === 'vorlagen' ? r.vorlagen : r.art === 'einrichten' ? [r.vorlage] : []);
  const vorlagenText = (ids: string[], was: string) => (ids.length === 1 ? `Vorlage „${vorlageVon(ids[0]!)?.name ?? ids[0]}“ ${was}` : `${ids.length} Vorlagen ${was}`);

  /** Ändert die vorbereiteten Grafiken der gewählten Produktion und speichert sie. */
  function aendereAblauf<T>(fn: (p: Produktion) => { liste: Eintrag[]; ergebnis: T; zettel?: Merkzettel }): Promise<T> {
    return nacheinander(async () => {
      const p = produktion;
      if (!p) throw new EingabeFehler('Es ist keine Produktion ausgewählt.');
      if (p.ablaufFehler.length) throw new EingabeFehler(`ablauf.json ist beschädigt und wird nicht überschrieben. ${p.ablaufFehler.join(' ')} Behebe den Fehler und lies die Produktion neu ein.`);
      const { liste: roh, ergebnis, zettel } = fn(p);
      const liste = teileGemeinsame(p.eintraege, roh, alleVorlagen(p));
      await produktionen.speichereAblauf(p.id, liste);
      produktion = { ...p, eintraege: liste };
      merke(zettel, p, { art: 'eintraege', alt: p.eintraege, neu: liste });
      verteileZustand();
      return ergebnis;
    });
  }

  /** Neue Inhalte für eine laufende Grafik. Bekommt eine MAZ ein anderes Video, fängt es von vorn an. */
  function aktualisiere(ebene: number, daten: Felddaten): void {
    const e = sendung.ebene(ebene);
    sendung.aktualisieren(ebene, daten, (e?.maz && e.daten.video !== daten.video && mazFuer(e.vorlage, daten)) || undefined);
  }

  /** Startwerte einer MAZ, null bei allen anderen Grafiken. */
  function mazFuer(vorlage: string, daten: Felddaten): MazStand | null {
    if (vorlage !== MAZ_ID) return null;
    if (!daten.video) throw new EingabeFehler('Für diese MAZ ist noch kein Video ausgewählt.');
    const v = produktion?.videos.find((x) => x.pfad === daten.video);
    if (!v) throw new EingabeFehler(`Das Video „${String(daten.video)}“ fehlt im Ordner „medien“ dieser Produktion.`);
    if (v.fehler) throw new EingabeFehler(v.fehler);
    return neueMaz(v.dauer, Date.now());
  }

  const spotFuer = (vorlage: string, daten: Felddaten) => stelleSpot(spotsVon(produktion, vorlageVon(vorlage), daten), null, Date.now());

  /** Nächste Seite einer mehrstufigen Grafik, in der Werbepause der nächste Eintrag. */
  function schalteWeiter(ebene: number): void {
    const e = sendung.ebene(ebene);
    if (e?.spot) sendung.setzeSpot(ebene, naechsterSpot(spotsVon(produktion, vorlageVon(e.vorlage), e.daten), e.spot, Date.now() + 100));
    else sendung.weiter(ebene);
  }

  /** Bringt gemeinsame Felder, zum Beispiel den Spendenstand, in allen laufenden Grafiken auf den gespeicherten Stand. */
  function gleicheGemeinsameAb(): void {
    for (const e of sendung.stand().ebenen) {
      const gespeichert = produktion?.eintraege.find((x) => x.id === e.eintrag && x.vorlage === e.vorlage)?.daten;
      const felder = vorlageVon(e.vorlage)?.felder.filter((f) => f.gemeinsam && gespeichert?.[f.id] !== undefined && gespeichert[f.id] !== e.daten[f.id]) ?? [];
      if (felder.length) aktualisiere(e.ebene, { ...e.daten, ...Object.fromEntries(felder.map((f) => [f.id, gespeichert![f.id]!])) });
    }
  }

  /**
   * Ein Knopfdruck ändert genau ein Feld: sofort auf Sendung, und bei vorbereiteten Grafiken auch gespeichert.
   * `fn` rechnet immer mit dem neuesten Stand, damit sich zwei Bedienplätze nicht gegenseitig überschreiben.
   */
  async function schalteFeld<T extends Feldwert>(k: Record<string, unknown>, typ: Feldtyp | null, fn: (feld: Feld, wert: Feldwert | undefined) => T, platz: string | null = null, dabeiNull: (feld: Feld) => string[] = () => []): Promise<T> {
    const laufend = k.ebene === undefined ? undefined : sendung.ebene(pruefeEbene(k.ebene));
    if (k.ebene !== undefined && !laufend) throw new EingabeFehler(`Auf Ebene ${String(k.ebene)} läuft gerade keine Grafik.`);
    const id = laufend ? laufend.eintrag : k.eintrag;
    const feldId = String(k.feld ?? '');
    const schalte = (vorlage: string, daten: EbeneAusgabe['daten']) => {
      const { felder } = vorlageAusProduktion(vorlage);
      const f = felder.find((x) => x.id === feldId && (typ === null || x.typ === typ));
      if (!f) throw new EingabeFehler(`Die Vorlage hat kein Feld "${feldId}"${typ ? ` vom Typ "${typ}"` : ''}.`);
      const neu = fn(f, daten[feldId]);
      const dazu = felder.filter((x) => x.typ === 'zahl' && dabeiNull(f).includes(x.id)).map((x) => [x.id, Math.max(0, x.min ?? 0)] as const);
      return { neu, werte: { ...Object.fromEntries(dazu), [feldId]: neu } as Felddaten };
    };
    if (laufend && !produktion?.eintraege.some((e) => e.id === id)) {
      const { neu, werte } = schalte(laufend.vorlage, laufend.daten);
      aktualisiere(laufend.ebene, { ...laufend.daten, ...werte });
      return neu;
    }
    const { wert, werte, eintrag } = await aendereAblauf((p) => {
      const e = finde(p.eintraege, id);
      const { neu, werte } = schalte(e.vorlage, e.daten);
      return { liste: p.eintraege.map((x) => (x === e ? { ...e, daten: { ...e.daten, ...werte } } : x)), ergebnis: { wert: neu, werte, eintrag: e }, zettel: aufSendung((x) => x.eintrag === e.id) ? undefined : { platz, text: `${titel(p, e)} geändert`, schluessel: `${e.id}/${feldId}` } };
    });
    for (const e of sendung.stand().ebenen) if (e.eintrag === eintrag.id && e.vorlage === eintrag.vorlage) aktualisiere(e.ebene, { ...e.daten, ...werte });
    gleicheGemeinsameAb();
    return wert;
  }

  /** Startet, hält an oder springt. `eintrag` statt `ebene` geht auch, dann muss diese MAZ auf Sendung sein. */
  function bedieneMaz(k: Record<string, unknown>): MazStand {
    const e = sendung.stand().ebenen.find((x) => x.maz && (k.eintrag === undefined ? x.ebene === k.ebene : x.eintrag === k.eintrag));
    if (!e?.maz) throw new EingabeFehler('Diese MAZ ist gerade nicht auf Sendung.');
    const neu = schalteMaz(e.maz, k, istSchleife(e.daten), Date.now());
    if (neu !== e.maz) sendung.setzeMaz(e.ebene, neu);
    return neu;
  }

  /** Gemerkt wird nur das Einstellen vorher. Starten und Anhalten ist Bedienen und gehört nicht in „Rückgängig“. */
  const bedieneUhr = (k: Record<string, unknown>, platz: string | null = null) =>
    schalteFeld<Feldwert>(
      k,
      null,
      (f, wert) => {
        if (f.typ === 'uhr') return schalteUhr(normalisiereUhr(wert) ?? (f.beispiel as Uhrwert), k, Date.now());
        if (f.typ === 'spieluhr') return schalteSpieluhr(f.spieluhr!, normalisiereSpieluhr(f.spieluhr!, wert) ?? (f.beispiel as Spielwert), k, Date.now());
        throw new EingabeFehler(`Die Vorlage hat kein Feld "${f.id}" vom Typ "uhr".`);
      },
      k.aktion === 'setzen' ? platz : null,
      (f) => (k.aktion === 'abschnitt' && k.plus !== -1 ? (f.spieluhr?.dabeiNull ?? []) : []),
    );

  const bedieneDarts = (k: Record<string, unknown>) => schalteFeld(k, 'darts', (f, wert) => schalteDarts(normalisiereDarts(wert) ?? (f.beispiel as Dartswert), k));

  /** Zählt ein Zahlenfeld um `plus` weiter, zum Beispiel Tore oder den aktuellen Programmpunkt, oder setzt es auf `wert`. */
  const bedieneZahl = (k: Record<string, unknown>) =>
    schalteFeld(k, 'zahl', (f, wert) => {
      const zahl = k.wert ?? k.plus;
      if (typeof zahl !== 'number' || !Number.isFinite(zahl)) throw new EingabeFehler('"plus" oder "wert" muss eine Zahl sein.');
      const neu = k.wert !== undefined ? zahl : Number(((typeof wert === 'number' ? wert : Number(f.beispiel)) + zahl).toPrecision(12));
      return Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, neu));
    }, null, (f) => (typeof k.plus === 'number' && k.plus > 0 ? (f.dabeiNull ?? []) : []));

  /** Schreibt einen Wert von außen in ein Feld. Bei einer Auswahl gilt auch die Beschriftung. */
  const setzeFeld = (eintrag: string, feld: string, wert: string) =>
    schalteFeld({ eintrag, feld }, null, (f) => {
      if (f.typ === 'darts') throw new EingabeFehler('Den Spielstand beim Darts änderst du im Bereich „Live“.');
      if (f.typ === 'uhr' || f.typ === 'spieluhr') throw new EingabeFehler('Eine Uhr änderst du mit „Countdown bedienen“ oder „Spieluhr bedienen“.');
      const gesucht = wert.trim().toLowerCase();
      const neu = normalisiereWert(f, f.typ === 'auswahl' ? (f.optionen?.find((o) => o.wert === wert) ?? f.optionen?.find((o) => o.label.toLowerCase() === gesucht))?.wert : wert);
      if (neu === null) throw new EingabeFehler(`„${wert}“ passt nicht in das Feld „${f.label}“.`);
      return typeof neu === 'number' ? Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, neu)) : neu;
    });

  /** Ersetzt den Inhalt einer Liste (oder legt sie an). Alle Grafiken mit dieser Liste ändern sich sofort mit. */
  function speichereListe(id: string, inhalt: Record<string, unknown> | ((alt: Liste | undefined) => Record<string, unknown>), platz: string | null = null): Promise<Liste> {
    return nacheinander(async () => {
      const p = produktion;
      if (!p) throw new EingabeFehler('Es ist keine Produktion ausgewählt.');
      const alt = p.listen.find((l) => l.id === id);
      if (alt?.fehler.length) throw new EingabeFehler(`Die Liste ist beschädigt und wird nicht überschrieben. ${alt.fehler.join(' ')}`);
      const neu = pruefeListe({ name: alt?.name, ...(typeof inhalt === 'function' ? inhalt(alt) : inhalt) });
      const liste: Liste = { id, name: neu.name || id, eintraege: neu.eintraege, fehler: [] };
      await produktionen.speichereListe(p.id, liste);
      merke({ platz, text: `Liste „${alt?.name ?? liste.name}“ ${alt ? 'geändert' : 'angelegt'}` }, p, { art: 'liste', id, alt: alt ?? null, neu: liste });
      setzeListe(p, id, liste);
      return liste;
    });
  }

  function setzeListe(p: Produktion, id: string, liste: Liste | null): void {
    produktion = { ...p, listen: [...p.listen.filter((l) => l.id !== id), ...(liste ? [liste] : [])].sort((a, b) => a.name.localeCompare(b.name, 'de')) };
    verteileZustand();
  }

  /** Löscht eine Liste. Die Bilder bleiben im Medienordner, Grafiken mit dieser Liste zeigen danach keine Logos mehr. */
  function loescheListe(id: string, platz: string | null): Promise<void> {
    return nacheinander(async () => {
      const p = produktion;
      const alt = p?.listen.find((l) => l.id === id);
      if (!p || !alt) throw new EingabeFehler('Diese Liste gibt es nicht mehr.');
      await produktionen.loescheListe(p.id, id);
      if (!alt.fehler.length) merke({ platz, text: `Liste „${alt.name}“ gelöscht` }, p, { art: 'liste', id, alt, neu: null });
      setzeListe(p, id, null);
    });
  }

  function zeigeEintrag(id: unknown) {
    if (!produktion) throw new EingabeFehler('Es ist keine Produktion ausgewählt.');
    const e = finde(produktion.eintraege, id);
    const vorlage = vorlageAusProduktion(e.vorlage);
    const daten = stelleUhren(vorlage, bereinigeDaten(vorlage, e.daten), Date.now());
    const gezeigt = sendung.zeigen(e.ebene ?? vorlage.ebene, e.vorlage, daten, { eintrag: e.id, standzeit: e.standzeit }, mazFuer(e.vorlage, daten), spotFuer(e.vorlage, daten));
    if (e.imAblauf) ablaufPosition = e.id;
    return { ebene: gezeigt.ebene, instanz: gezeigt.instanz };
  }

  /** "Weiter" im Ablauf: letzten Ablauf-Eintrag ausblenden, nächsten einblenden. Alles außerhalb des Ablaufs bleibt stehen. */
  function weiterImAblauf() {
    if (!produktion) throw new EingabeFehler('Es ist keine Produktion ausgewählt.');
    const e = naechster(produktion.eintraege, ablaufPosition);
    if (!e) throw new EingabeFehler(produktion.eintraege.some((x) => x.imAblauf) ? 'Das war die letzte Grafik im Ablauf.' : 'Der Ablauf ist noch leer.');
    const vorher = ablaufPosition;
    const gezeigt = zeigeEintrag(e.id);
    if (vorher) for (const x of sendung.stand().ebenen) if (x.eintrag === vorher && x.ebene !== gezeigt.ebene) sendung.ausblenden(x.ebene);
    return { eintrag: e.id, ...gezeigt };
  }

  const artQuellen = opt.beigaben && opt.beispielOrdner ? { arten: opt.beigaben.arten, beispiele: opt.beispielOrdner, schrift: opt.beigaben.schrift } : null;
  const formatText = opt.beigaben ? await fs.readFile(opt.beigaben.format, 'utf8') : '';
  const schreibeAnleitung = async () => {
    if (formatText && (await produktionen.speicherort()).erreichbar) await schreibeClaudeMd(produktionen.ordner, formatText).catch((e: unknown) => console.warn('CLAUDE.md konnte nicht geschrieben werden:', e));
  };
  await schreibeAnleitung();

  if (opt.beispielProduktion && (await produktionen.speicherort()).urspruenglich && (await produktionen.liste()).length === 0) {
    await produktionen.anlegen('Beispiel-Produktion', { breite: 1920, hoehe: 1080 }, opt.beispielOrdner);
  }

  const gemerkt = einstellungen.produktion;
  if (typeof gemerkt === 'string' && (await produktionen.existiert(gemerkt))) await waehleProduktion(gemerkt);
  else {
    const erste = (await produktionen.liste()).find((p) => !p.archiviert && !p.fehlt);
    if (erste) await waehleProduktion(erste.id);
  }

  function vorlageAusProduktion(id: unknown) {
    if (!produktion) throw new EingabeFehler('Es ist keine Produktion ausgewählt.');
    const info = alleVorlagen(produktion).find((v) => v.id === id);
    if (!info) throw new EingabeFehler(`Die Vorlage "${String(id)}" gibt es in dieser Produktion nicht.`);
    if (!info.vorlage) throw new EingabeFehler(`Die Vorlage "${info.id}" hat Fehler und kann nicht gezeigt werden: ${info.fehler.join(' ')}`);
    return info.vorlage;
  }

  // ----- Zugang -----

  const hatParameter = (req: IncomingMessage, name: string) => new URL(req.url ?? '/', 'http://x').searchParams.has(name);
  const istBedienung = (req: IncomingMessage) => hatParameter(req, 'bedienung');
  const nurMitlaufend = () => new HttpFehler(409, `Dieser PC läuft als Notfall-PC mit und sendet nicht. Bedient wird an „${notfall.partnerName}“, oder du drückst hier „Übernehmen“.`);
  const mitText = (z: Zugang): Zugang => (z.grund ? { grund: z.grund, fehler: GRUENDE[z.grund].fehler } : z);

  /** Bilderlisten lesen auch Vorlagen in der Ausgabe, und die Frage nach dem Zugang muss jeder stellen dürfen. */
  const istOffen = (req: IncomingMessage, [bereich, , b]: string[]) => bereich === 'zugang' || (req.method === 'GET' && bereich === 'produktionen' && b === 'medien');

  // ----- Befehle aus Companion -----

  const steuerDienste: SteuerDienste = {
    quelle: steuerQuelle,
    zeige: zeigeEintrag,
    blendeAus: (id) => sendung.ausblendenEintrag(id),
    ebeneAus: (ebene) => sendung.ausblenden(ebene),
    allesAus: () => sendung.allesAus(),
    ablaufWeiter: weiterImAblauf,
    ablaufVonVorn() {
      ablaufPosition = null;
      verteileZustand();
    },
    schritt: schalteWeiter,
    uhr: (k) => bedieneUhr(k),
    zahl: bedieneZahl,
    maz: bedieneMaz,
    setzeFeld,
    schalteListe: (liste, id, aktiv) =>
      speichereListe(liste, (alt) => {
        if (!alt?.eintraege.some((x) => x.id === id)) throw new EingabeFehler('Diesen Eintrag gibt es in der Liste nicht mehr.');
        return { eintraege: alt.eintraege.map((x) => (x.id === id ? { ...x, aktiv: aktiv ?? !x.aktiv } : x)) };
      }),
    waehleProduktion: (id) => nacheinander(() => oeffneProduktion(id)),
    async neuEinlesen() {
      produktionenGeaendert();
      await nacheinander(neuEinlesen);
    },
    notfallUebernehmen: () => notfall.uebernimm(),
  };

  // ----- HTTP -----

  let port = opt.port;

  function info(): Info {
    const ausgabe: Adresse[] = [{ name: 'Auf diesem PC', url: `http://localhost:${port}/ausgabe` }];
    const bedienung: Adresse[] = [{ name: 'Auf diesem PC', url: `http://localhost:${port}/` }];
    if (opt.host !== '127.0.0.1' && opt.host !== 'localhost') {
      for (const a of netzwerkAdressen()) {
        ausgabe.push({ name: `Im Netzwerk (${a.name})`, url: `http://${a.ip}:${port}/ausgabe` });
        bedienung.push({ name: `Im Netzwerk (${a.name})`, url: `http://${a.ip}:${port}/` });
      }
    }
    return { version: opt.version, port, datenOrdner: produktionen.ordner, ausgabe, bedienung, ordnerOeffnen: !!opt.ordnerOeffnen, ordnerWaehlen: !!opt.ordnerWaehlen, papierkorb: !!opt.papierkorb, companionModul: existsSync(path.join(opt.oberflaecheOrdner, COMPANION_MODUL)) ? `/${COMPANION_MODUL}` : null };
  }

  async function api(req: IncomingMessage, res: ServerResponse, pfad: string[], params: URLSearchParams): Promise<void> {
    const methode = req.method ?? 'GET';
    const [bereich, a, b] = pfad;
    const platz = String(req.headers['x-grafiktool-platz'] ?? '').slice(0, 100) || null;

    if (methode !== 'GET' && fremdeHerkunft(req)) throw new HttpFehler(403, 'Befehle von anderen Webseiten nimmt das Grafiktool nicht an.');

    // Fragen des anderen PCs. Er weist sich mit einem eigenen Schlüssel aus, nicht mit der PIN.
    if (bereich === 'notfall' && a === 'rolle' && methode === 'GET') {
      // Ausgabeseiten des ausgefallenen PCs fragen hier nach, deshalb darf jede Seite das lesen.
      res.setHeader('Access-Control-Allow-Origin', '*');
      return sendeJson(res, 200, notfall.antwort());
    }
    if (bereich === 'abgleich' || (bereich === 'notfall' && methode === 'POST' && (a === 'abloesen' || a === 'getrennt'))) {
      if (!notfall.istPartner(req)) throw new HttpFehler(401, 'Das darf nur der andere PC des Notfall-Paars.');
      if (a === 'abloesen') return sendeJson(res, 200, await notfall.abgeloest((await leseKoerper(req)).amtszeit));
      if (a === 'getrennt') {
        await notfall.getrennt();
        return sendeJson(res, 200, { ok: true });
      }
      if (methode === 'GET' && a === 'produktionen') return sendeJson(res, 200, (await produktionen.liste()).filter((p) => !p.fehlt).map((p) => p.id));
      if (methode === 'GET' && a === 'geloescht') {
        const da = new Set((await produktionen.liste()).map((p) => p.id));
        return sendeJson(res, 200, geloescht.filter((id) => !da.has(id)));
      }
      if (methode === 'GET' && b && gueltigeKennung(b) && a === 'dateien') {
        // Was in der Liste fehlt, löscht der Notfall-PC. Sie muss deshalb vollständig sein, auch wenn die Produktion währenddessen
        // verschoben wird oder ihr Laufwerk verschwindet. Leer ist sie nur, wenn die Produktion hier gelöscht wurde.
        const ordner = produktionen.pfad(b);
        const pruefe = async () => {
          const da = await produktionen.existiert(b);
          if ((await produktionen.gesperrt(b)) || ordner !== produktionen.pfad(b) || (!da && !geloescht.includes(b))) throw new HttpFehler(503, 'Diese Produktion ist gerade nicht erreichbar.');
        };
        await pruefe();
        const liste: FernDatei[] = [];
        for (const datei of await produktionsDateien(ordner).catch(() => [])) {
          // Zwischen Auflisten und Nachsehen kann eine Datei verschwinden.
          const s = await fs.stat(path.join(ordner, datei)).catch(() => null);
          if (s) liste.push({ pfad: datei, groesse: s.size, zeit: s.mtimeMs });
        }
        await pruefe();
        return sendeJson(res, 200, liste);
      }
      if (methode === 'GET' && b && gueltigeKennung(b) && a === 'datei') {
        const datei = sichererPfad(produktionen.pfad(b), encodeURIComponent(params.get('pfad') ?? ''));
        if (datei && (await sendeDatei(datei, res))) return;
      }
      throw new HttpFehler(404, 'Diese Datei gibt es nicht.');
    }

    if (!istOffen(req, pfad)) {
      const z = zugriff.pruefe(req);
      if (z.grund) return sendeJson(res, GRUENDE[z.grund].status, mitText(z));
    }

    if (bereich === 'zugang' && !a) {
      if (methode === 'GET') return sendeJson(res, 200, mitText(zugriff.pruefe(req)));
      if (methode === 'POST') {
        const { zugang, cookie } = zugriff.anmelden(req, (await leseKoerper(req)).pin);
        if (cookie) res.setHeader('Set-Cookie', cookie);
        return sendeJson(res, zugang.grund ? GRUENDE[zugang.grund].status : 200, mitText(zugang));
      }
    }
    if (bereich === 'zugriff' && !a) {
      if (!istLokal(req)) throw new HttpFehler(403, 'Den Zugriff stellst du nur am Grafik-PC selbst ein.');
      if (methode === 'GET') return sendeJson(res, 200, zugriff.einstellung());
      if (methode === 'PUT') {
        if (notfall.rolle === 'reserve') throw new HttpFehler(409, `Zugriff und PIN kommen von „${notfall.partnerName}“. Stelle sie dort ein.`);
        await setzeZugriff(await leseKoerper(req));
        return sendeJson(res, 200, zugriff.einstellung());
      }
    }

    if (bereich === 'updates' && updates && !b) {
      if (!istLokal(req)) throw new HttpFehler(403, 'Updates installierst du nur am Grafik-PC selbst.');
      if (methode === 'PUT' && !a) await updates.setze(await leseKoerper(req));
      else if (methode === 'POST' && a === 'suchen') await updates.suche();
      else if (methode === 'POST' && a === 'installieren') await updates.ladeUndInstalliere();
      else if (methode === 'POST' && a === 'datei') await updates.ausDatei(params.get('name') ?? '', req);
      else if (methode !== 'GET' || a) throw new HttpFehler(404, 'Diese Adresse gibt es nicht.');
      return sendeJson(res, 200, updates.stand());
    }
    if (bereich === 'notfall') {
      if (methode === 'GET' && !a) return sendeJson(res, 200, notfall.stand());
      if (methode === 'POST' && a === 'anmelden') return sendeJson(res, 200, await notfall.nimmAn(await leseKoerper(req), req));
      if (methode === 'POST' && a === 'uebernehmen') await notfall.uebernimm();
      else if (methode === 'POST' && a === 'zuruecktreten') await notfall.tritZurueck();
      else if ((methode === 'PUT' || methode === 'DELETE') && !a) {
        if (!istLokal(req)) throw new HttpFehler(403, 'Den Notfall-PC richtest du nur an den beiden PCs selbst ein.');
        if (methode === 'DELETE') await notfall.trenne();
        else {
          const k = await leseKoerper(req);
          await notfall.richteEin(k.adresse, k.pin);
        }
      } else throw new HttpFehler(404, 'Diese Adresse gibt es nicht.');
      return sendeJson(res, 200, notfall.stand());
    }
    if (notfall.rolle === 'reserve' && methode !== 'GET' && !AM_NOTFALL_PC.has(bereich ?? '')) throw nurMitlaufend();

    if (bereich === 'ausgaben' && opt.ausgaben) {
      if (methode === 'GET' && !a) return sendeJson(res, 200, opt.ausgaben.stand());
      if (methode === 'PUT' && (a === 'bildschirm' || a === 'ndi' || a === 'sdi') && !b) {
        const k = await leseKoerper(req);
        if (a === 'bildschirm') {
          const art = k.art === null ? null : BILD_ARTEN.find((x) => x.art === k.art)?.art;
          if (art === undefined) throw new EingabeFehler(`"art" muss null oder einer dieser Werte sein: ${BILD_ARTEN.map((x) => x.art).join(', ')}.`);
          opt.ausgaben.setzeBildschirm(String(k.id ?? ''), art);
        } else if (a === 'sdi') {
          if (k.geraet !== undefined && k.geraet !== null && typeof k.geraet !== 'string') throw new EingabeFehler('"geraet" muss null oder die Kennung eines Ausgangs sein.');
          const art = SDI_ARTEN.find((x) => x.art === k.art)?.art;
          const format = SDI_FORMATE.find((x) => x.format === k.format)?.format;
          if (k.art !== undefined && !art) throw new EingabeFehler(`"art" muss einer dieser Werte sein: ${SDI_ARTEN.map((x) => x.art).join(', ')}.`);
          if (k.format !== undefined && !format) throw new EingabeFehler(`"format" muss einer dieser Werte sein: ${SDI_FORMATE.map((x) => x.format).join(', ')}.`);
          if (k.suchen === true) opt.ausgaben.sucheSdi();
          else opt.ausgaben.setzeSdi({ ...(k.geraet !== undefined && { geraet: k.geraet as string | null }), ...(art && { art }), ...(format && { format }) });
        } else {
          if (k.an !== undefined && typeof k.an !== 'boolean') throw new EingabeFehler('"an" muss true oder false sein.');
          if (k.rate !== undefined && !NDI_RATEN.some((r) => r === k.rate)) throw new EingabeFehler(`Die Bildrate muss ${NDI_RATEN.join(', ')} sein.`);
          opt.ausgaben.setzeNdi({ an: k.an as boolean | undefined, rate: k.rate as number | undefined });
        }
        return sendeJson(res, 200, opt.ausgaben.stand());
      }
    }

    if (bereich === 'ton' && !a) {
      if (methode === 'PUT') {
        const k = await leseKoerper(req);
        if (k.geraet && !opt.ausgaben) throw new EingabeFehler('Ein Tongerät lässt sich nur wählen, wenn das Grafiktool als Programm läuft.');
        const neu = leseTon({ ...ton, ...k });
        if (JSON.stringify(neu.geraet) !== JSON.stringify(ton.geraet)) ton.fehler = '';
        Object.assign(ton, neu);
        opt.ausgaben?.setzeTon(ton.geraet !== null);
        verteileZustand();
        await merkeEinstellung('ton', neu);
      }
      if (methode === 'PUT' || methode === 'GET') return sendeJson(res, 200, { ...ton, geraete: opt.ausgaben ? await opt.ausgaben.tonGeraete() : null });
    }

    if (methode === 'GET' && bereich === 'info') return sendeJson(res, 200, { ...info(), amGrafikPc: istLokal(req) });
    if (methode === 'GET' && bereich === 'zustand') return sendeJson(res, 200, zustand());

    // Fernsteuerung, siehe docs/companion.md. Das Companion-Modul liest über /steuerung mit und schickt hierher seine Befehle.
    if (bereich === 'steuerung' && !a) {
      if (methode === 'GET') {
        const q = await ladeSteuerQuelle();
        return sendeJson(res, 200, { beschreibung: beschreibe(q, opt.version, SYMBOLE), werte: berechneWerte(q, Date.now()) });
      }
      if (methode === 'POST') {
        const k = await leseKoerper(req);
        if (notfall.rolle === 'reserve' && k.befehl !== 'notfall-uebernehmen') throw nurMitlaufend();
        await fuehreAus(steuerDienste, k.befehl, typeof k.werte === 'object' && k.werte !== null ? (k.werte as Record<string, unknown>) : {});
        return sendeJson(res, 200, { ok: true });
      }
    }

    if (bereich === 'arten' && methode === 'GET' && !a) {
      return sendeJson(res, 200, ARTEN.filter((x) => artQuellen || !x.teile.length).map(({ id, name, text, gruppe }) => ({ id, name, text, gruppe: gruppe ?? '' })));
    }

    if (bereich === 'speicherort') {
      if (!istLokal(req)) throw new HttpFehler(403, 'Den Speicherort wählst du nur am Grafik-PC selbst.');
      if (methode === 'POST' && a === 'waehlen' && opt.ordnerWaehlen) return sendeJson(res, 200, { ordner: await opt.ordnerWaehlen(produktionen.ordner) });
      if (methode === 'PUT' && !a) {
        const { ordner } = await leseKoerper(req);
        if (ordner === undefined) throw new EingabeFehler('"ordner" fehlt.');
        await nacheinander(() => produktionen.setzeStandard(ordner));
        await schreibeAnleitung();
        produktionenGeaendert();
        beobachte();
        if (produktion) await nacheinander(uebernehmeVonPlatte);
      } else if (methode !== 'GET' || a) throw new HttpFehler(404, 'Diese Adresse gibt es nicht.');
      return sendeJson(res, 200, await produktionen.speicherort());
    }

    if (bereich === 'produktionen') {
      if (methode === 'GET' && !a) return sendeJson(res, 200, await produktionen.liste());
      if (methode === 'POST' && !a) {
        const k = await leseKoerper(req);
        const art = k.art === undefined ? null : findeArt(k.art);
        if (art?.teile.length && !artQuellen) throw new HttpFehler(404, 'Fertige Grafiken gibt es in dieser Installation nicht.');
        if (k.ordner && !istLokal(req)) throw new HttpFehler(403, 'Den Speicherort wählst du nur am Grafik-PC selbst.');
        const id = await produktionen.anlegen(String(k.name ?? ''), k.aufloesung as never, art ? (ziel) => richteArtEin(art, artQuellen!, ziel) : opt.beispielOrdner, k.ordner);
        produktionenGeaendert();
        beobachte();
        if (k.auswaehlen !== false) await nacheinander(() => waehleProduktion(id));
        return sendeJson(res, 201, { id });
      }
      if (a && !gueltigeKennung(a)) throw new HttpFehler(404, 'Diese Produktion gibt es nicht.');
      if (methode === 'POST' && a && b === 'verschieben') {
        if (!istLokal(req)) throw new HttpFehler(403, 'Den Speicherort wählst du nur am Grafik-PC selbst.');
        const { ordner } = await leseKoerper(req);
        if (ordner === undefined) throw new EingabeFehler('"ordner" fehlt.');
        await verschiebeProduktion(a, ordner);
        return sendeJson(res, 200, await produktionen.kurz(a));
      }
      if (a && b !== 'medien' && !(methode === 'DELETE' && !b)) {
        const grund = await produktionen.gesperrt(a);
        if (grund) throw new EingabeFehler(grund);
      }
      if (methode === 'PUT' && a && !b) {
        const k = await leseKoerper(req);
        if (k.archiviert !== undefined && typeof k.archiviert !== 'boolean') throw new EingabeFehler('"archiviert" muss true oder false sein.');
        const aendere = () => produktionen.aendern(a, { name: k.name, aufloesung: k.aufloesung, archiviert: k.archiviert as boolean | undefined });
        if (k.archiviert) await nimmWeg(a, aendere);
        else await aendere();
        produktionenGeaendert();
        if (produktion?.id === a) await nacheinander(neuEinlesen);
        return sendeJson(res, 200, await produktionen.kurz(a));
      }
      if (methode === 'DELETE' && a && !b) {
        await loescheProduktion(a);
        return sendeJson(res, 200, { ok: true });
      }
      if (methode === 'GET' && a && !b) {
        if (!(await produktionen.existiert(a))) throw new HttpFehler(404, 'Diese Produktion gibt es nicht.');
        return sendeJson(res, 200, await produktionen.lade(a));
      }
      if (methode === 'GET' && a && b === 'medien') return sendeJson(res, 200, await produktionen.medien(a));
      // Die ganze Produktion als ZIP-Datei, zum Sichern oder für einen anderen PC.
      if (methode === 'GET' && a && b === 'export') {
        const { name } = await produktionen.kurz(a);
        const stuecke = await exportiere(produktionen, a);
        res.writeHead(200, { 'Content-Type': 'application/zip', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${ordnerName(name)}.zip"` });
        await pipeline(Readable.from(stuecke), res);
        return;
      }
      // Video für eine MAZ hochladen. Es geht direkt auf die Festplatte und darf beliebig groß sein.
      if (methode === 'POST' && a && b === 'videos') {
        if (!(await produktionen.existiert(a))) throw new HttpFehler(404, 'Diese Produktion gibt es nicht.');
        const pfad = await speichereMaz(produktionen, a, params.get('name') ?? '', req);
        if (produktion?.id === a) await nacheinander(uebernehmeVonPlatte);
        return sendeJson(res, 201, { pfad });
      }
      if (methode === 'DELETE' && a && b === 'videos') {
        const pfad = params.get('pfad') ?? '';
        if (produktion?.id === a && sendung.stand().ebenen.some((e) => (e.maz && e.daten.video === pfad) || (e.spot && spotsVon(produktion, vorlageVon(e.vorlage), e.daten).some((s) => s.video?.pfad === pfad)))) throw new EingabeFehler('Dieses Video ist gerade auf Sendung. Blende es zuerst aus.');
        await loescheMaz(produktionen, a, pfad);
        if (produktion?.id === a) await nacheinander(uebernehmeVonPlatte);
        return sendeJson(res, 200, { ok: true });
      }
      // Bild hochladen: Dateiinhalt als Körper, Name und Ordner in der Adresse.
      if (methode === 'POST' && a && b === 'medien') {
        if (!(await produktionen.existiert(a))) throw new HttpFehler(404, 'Diese Produktion gibt es nicht.');
        const inhalt = await leseRoh(req, MAX_BILD, 'Das Bild ist zu groß (höchstens 100 MB).');
        return sendeJson(res, 201, { pfad: await speichereBild(produktionen, a, params.get('ordner') ?? '', params.get('name') ?? '', inhalt) });
      }
    }

    // Tabelle lesen, ohne etwas zu ändern. Die Bedienung ordnet danach die Spalten den Feldern zu.
    if (bereich === 'tabelle' && methode === 'POST' && !a) {
      const datei = await leseRoh(req, MAX_TABELLE, 'Die Tabelle ist zu groß (höchstens 20 MB).');
      return sendeJson(res, 200, { blaetter: await leseTabelle(params.get('name') ?? '', datei) });
    }

    // ZIP-Datei mit Vorlagen (für die gewählte Produktion) oder mit ganzen Produktionen
    if (bereich === 'import' && methode === 'POST' && !a) {
      const zip = await leseRoh(req, MAX_ZIP, 'Die ZIP-Datei ist zu groß (höchstens 1 GB).');
      const ergebnis = await aendereVorlagen(platz, async (ablage) => {
        const r = await importiereZip(produktionen, zip, { dateiname: params.get('name') ?? '', produktion: produktion?.id ?? null, ersetzen: params.get('ersetzen') === '1', ablage });
        produktionenGeaendert();
        const ids = importierte(r);
        return { ergebnis: r, ids, text: vorlagenText(ids, 'importiert') };
      });
      return sendeJson(res, 201, ergebnis);
    }

    // Text für Claude: wie eine Vorlage gebaut wird. Mit ?vorlage=… steht die vorhandene darunter.
    if (bereich === 'bauanleitung' && methode === 'GET' && !a) {
      if (!produktion || !formatText) throw new EingabeFehler('Es ist keine Produktion ausgewählt.');
      const id = params.get('vorlage');
      const vorhandene = id === null ? undefined : { name: vorlageVon(id)?.name ?? id, text: await vorlageAlsText(produktionen, produktion.id, id) };
      return sendeJson(res, 200, { text: bauanleitung(formatText, produktion, vorhandene) });
    }

    if (bereich === 'vorlagen') {
      const ziel = produktion?.id;
      if (!ziel) throw new EingabeFehler('Es ist keine Produktion ausgewählt.');
      // Vorlage als Text: Antwort aus dem Claude-Chat oder eine einzelne HTML-Datei.
      if (methode === 'POST' && a === 'text' && !b) {
        const k = await leseKoerper(req, MAX_VORLAGE);
        const ergebnis = await aendereVorlagen(platz, async (ablage) => {
          const r = await importiereText(produktionen, String(k.text ?? ''), { name: String(k.name ?? ''), produktion: ziel, ersetzen: k.ersetzen === true, schrift: opt.beigaben?.schrift, ablage });
          const ids = importierte(r);
          return { ergebnis: r, ids, text: vorlagenText(ids, 'eingefügt') };
        });
        return sendeJson(res, 201, ergebnis);
      }
      // Vorlagen aus einer anderen Produktion holen.
      if (methode === 'POST' && a === 'uebernehmen' && !b) {
        const k = await leseKoerper(req);
        const ids = Array.isArray(k.ids) ? k.ids.map(String) : [];
        if (!gueltigeKennung(k.von) || !(await produktionen.existiert(k.von))) throw new EingabeFehler('Diese Produktion gibt es nicht mehr.');
        if (k.von === ziel) throw new EingabeFehler('Diese Vorlage gehört schon zu dieser Produktion.');
        const von = k.von;
        const ergebnis = await aendereVorlagen(platz, async (ablage) => ({ ergebnis: await uebernehmeVorlagen(produktionen, von, ziel, ids, { ersetzen: k.ersetzen === true, ablage }), ids, text: vorlagenText(ids, 'übernommen') }));
        return sendeJson(res, 201, ergebnis);
      }
      if (methode === 'POST' && a === 'video' && !b) {
        if (!opt.beigaben) throw new HttpFehler(404, 'Video-Vorlagen gibt es in dieser Installation nicht.');
        const k = await leseKoerper(req);
        return sendeJson(res, 201, { id: await neueVideoVorlage(produktionen, ziel, String(k.name ?? ''), opt.beigaben.video, opt.beigaben.schrift) });
      }
      if (a && !gueltigeKennung(a)) throw new HttpFehler(404, 'Diese Vorlage gibt es nicht.');
      if (methode === 'POST' && a && b === 'video') {
        await speichereVideo(produktionen, ziel, a, params.get('name') ?? '', await leseRoh(req, MAX_VIDEO, 'Das Video ist zu groß (höchstens 500 MB).'));
        return sendeJson(res, 201, { ok: true });
      }
      if (methode === 'PUT' && a && !b) {
        const k = await leseKoerper(req, MAX_VORLAGE);
        await aendereVorlagen(platz, async (ablage) => {
          const text = vorlagenText([a], 'geändert');
          await speichereVorlage(produktionen, ziel, a, k.beschreibung, k.html, ablage);
          return { ergebnis: null, ids: [a], text };
        });
        return sendeJson(res, 200, { ok: true });
      }
      if (methode === 'DELETE' && a && !b) {
        if (sendung.stand().ebenen.some((e) => e.vorlage === a)) throw new EingabeFehler('Diese Vorlage ist gerade auf Sendung. Blende die Grafik zuerst aus.');
        await aendereVorlagen(platz, async (ablage) => {
          const text = vorlagenText([a], 'gelöscht');
          await loescheVorlage(produktionen, ziel, a, ablage);
          return { ergebnis: null, ids: [a], text };
        });
        return sendeJson(res, 200, { ok: true });
      }
    }

    if (bereich === 'listen' && methode === 'PUT' && a && !b) {
      if (!gueltigeKennung(a)) throw new HttpFehler(400, 'Der Name der Liste ist nicht erlaubt.');
      return sendeJson(res, 200, await speichereListe(a, await leseKoerper(req), platz));
    }

    if (bereich === 'listen' && methode === 'DELETE' && a && !b) {
      await loescheListe(a, platz);
      return sendeJson(res, 200, { ok: true });
    }

    if (bereich === 'verlauf' && methode === 'POST' && (a === 'zurueck' || a === 'vor') && !b) return sendeJson(res, 200, await geheImVerlauf(platz, a));

    if (bereich === 'maz' && methode === 'POST' && !a) return sendeJson(res, 200, bedieneMaz(await leseKoerper(req)));
    if (bereich === 'uhr' && methode === 'POST' && !a) return sendeJson(res, 200, await bedieneUhr(await leseKoerper(req), platz));
    if (bereich === 'darts' && methode === 'POST' && !a) return sendeJson(res, 200, await bedieneDarts(await leseKoerper(req)));
    if (bereich === 'zahl' && methode === 'POST' && !a) return sendeJson(res, 200, await bedieneZahl(await leseKoerper(req)));

    if (bereich === 'ordner-oeffnen' && methode === 'POST') {
      // Nur vom Grafik-PC selbst, nicht von anderen Geräten im Netzwerk.
      if (!opt.ordnerOeffnen || !istLokal(req)) throw new HttpFehler(403, 'Ordner lassen sich nur am Grafik-PC selbst öffnen.');
      const k = await leseKoerper(req);
      const ziel = typeof k.produktion === 'string' && gueltigeKennung(k.produktion) && (await produktionen.existiert(k.produktion)) ? produktionen.pfad(k.produktion) : produktionen.ordner;
      opt.ordnerOeffnen(ziel);
      return sendeJson(res, 200, { ok: true });
    }

    // Vorbereitete Grafiken der gewählten Produktion
    if (bereich === 'eintraege') {
      if (methode === 'POST' && !a) {
        const k = await leseKoerper(req);
        const id = await aendereAblauf((p) => {
          const r = lege(p.eintraege, k, alleVorlagen(p));
          return { liste: r.liste, ergebnis: r.id, zettel: { platz, text: `${titel(p, finde(r.liste, r.id))} angelegt` } };
        });
        return sendeJson(res, 201, { id });
      }
      // Zeilen einer Tabelle übernehmen. Mit "probe": true nur zählen, was sich ändern würde.
      if (methode === 'POST' && a === 'tabelle' && !b) {
        const k = await leseKoerper(req, MAX_TABELLE);
        if (k.probe === true) {
          if (!produktion) throw new EingabeFehler('Es ist keine Produktion ausgewählt.');
          return sendeJson(res, 200, uebernehmeTabelle(produktion.eintraege, k, produktion.vorlagen).ergebnis);
        }
        return sendeJson(res, 200, await aendereAblauf((p) => ({ ...uebernehmeTabelle(p.eintraege, k, p.vorlagen), zettel: { platz, text: 'Tabelle übernommen' } })));
      }
      if (methode === 'PUT' && a === 'reihenfolge' && !b) {
        const k = await leseKoerper(req);
        await aendereAblauf((p) => ({ liste: sortiere(p.eintraege, k.ids), ergebnis: null, zettel: { platz, text: 'Reihenfolge geändert' } }));
        return sendeJson(res, 200, { ok: true });
      }
      if (methode === 'PUT' && a && !b) {
        const k = await leseKoerper(req);
        const neu = await aendereAblauf((p) => {
          const liste = aendere(p.eintraege, a, k, alleVorlagen(p));
          const felder = Object.keys({ ...k, ...(typeof k.daten === 'object' ? k.daten : null) }).filter((x) => x !== 'daten' && x !== 'aufSendung');
          return { liste, ergebnis: finde(liste, a), zettel: { platz, text: `${titel(p, finde(p.eintraege, a))} geändert`, schluessel: `${a}/${felder.sort().join(',')}` } };
        });
        // Eine laufende Grafik ändert sich nur, wenn das ausdrücklich gewünscht ist.
        if (k.aufSendung === true) {
          for (const e of sendung.stand().ebenen) if (e.eintrag === a && e.vorlage === neu.vorlage) {
            const vorlage = vorlageAusProduktion(neu.vorlage);
            aktualisiere(e.ebene, behalteUhren(vorlage, bereinigeDaten(vorlage, neu.daten), e.daten));
          }
          gleicheGemeinsameAb();
        }
        return sendeJson(res, 200, neu);
      }
      if (methode === 'DELETE' && a && !b) {
        await aendereAblauf((p) => {
          const liste = loesche(p.eintraege, a);
          ablaufPosition = positionOhne(p.eintraege, a, ablaufPosition);
          return { liste, ergebnis: null, zettel: { platz, text: `${titel(p, finde(p.eintraege, a))} gelöscht` } };
        });
        return sendeJson(res, 200, { ok: true });
      }
      if (methode === 'POST' && a && b === 'duplizieren') {
        const id = await aendereAblauf((p) => {
          const r = dupliziere(p.eintraege, a);
          return { liste: r.liste, ergebnis: r.id, zettel: { platz, text: `${titel(p, finde(p.eintraege, a))} dupliziert` } };
        });
        return sendeJson(res, 201, { id });
      }
      if (methode === 'POST' && a && b === 'zeigen') return sendeJson(res, 200, zeigeEintrag(a));
      if (methode === 'POST' && a && b === 'ausblenden') {
        sendung.ausblendenEintrag(a);
        return sendeJson(res, 200, { ok: true });
      }
      if (methode === 'POST' && a && b === 'umschalten') {
        if (sendung.stand().ebenen.some((e) => e.eintrag === a)) sendung.ausblendenEintrag(a);
        else zeigeEintrag(a);
        return sendeJson(res, 200, { ok: true });
      }
    }

    if (bereich === 'sendung' && methode === 'POST') {
      const k = await leseKoerper(req);
      switch (a) {
        case 'produktion':
          await nacheinander(() => oeffneProduktion(k.id === null ? null : String(k.id ?? '')));
          return sendeJson(res, 200, { ok: true });
        case 'neu-einlesen':
          produktionenGeaendert();
          await nacheinander(neuEinlesen);
          return sendeJson(res, 200, { ok: true });
        case 'zeigen': {
          const vorlage = vorlageAusProduktion(k.vorlage);
          const ebene = k.ebene === undefined ? vorlage.ebene : pruefeEbene(k.ebene);
          const daten = stelleUhren(vorlage, bereinigeDaten(vorlage, k.daten), Date.now());
          const e = sendung.zeigen(ebene, String(k.vorlage), daten, null, mazFuer(String(k.vorlage), daten), spotFuer(String(k.vorlage), daten));
          return sendeJson(res, 200, { ebene: e.ebene, instanz: e.instanz });
        }
        case 'aktualisieren': {
          const ebene = pruefeEbene(k.ebene);
          const laufend = sendung.ebene(ebene);
          if (!laufend) throw new EingabeFehler(`Auf Ebene ${ebene} läuft gerade keine Grafik.`);
          const vorlage = vorlageAusProduktion(laufend.vorlage);
          aktualisiere(ebene, behalteUhren(vorlage, bereinigeDaten(vorlage, k.daten), laufend.daten));
          return sendeJson(res, 200, { ok: true });
        }
        case 'weiter':
          schalteWeiter(pruefeEbene(k.ebene));
          return sendeJson(res, 200, { ok: true });
        case 'ausblenden':
          sendung.ausblenden(pruefeEbene(k.ebene));
          return sendeJson(res, 200, { ok: true });
        case 'ablauf-weiter':
          return sendeJson(res, 200, weiterImAblauf());
        case 'ablauf-position': {
          // Ohne Einblenden an eine andere Stelle springen, null = an den Anfang.
          ablaufPosition = k.eintrag === null || !produktion ? null : finde(produktion.eintraege, k.eintrag).id;
          verteileZustand();
          return sendeJson(res, 200, { ok: true });
        }
        case 'aus':
          sendung.allesAus();
          return sendeJson(res, 200, { ok: true });
      }
    }
    throw new HttpFehler(404, 'Diese Adresse gibt es nicht.');
  }

  async function bearbeite(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://x');
    const teile = url.pathname.split('/').filter(Boolean);

    if (teile[0] === 'api') {
      await api(req, res, teile.slice(1).map((t) => decodeURIComponent(t)), url.searchParams);
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpFehler(405, 'Methode nicht erlaubt.');

    // Dateien einer Produktion: nur Vorlagen und Medien, nichts anderes aus dem Ordner.
    if (teile[0] === 'p') {
      const [, prodRoh, bereich, ...rest] = url.pathname.split('/').filter(Boolean);
      const prod = prodRoh ? decodeURIComponent(prodRoh) : '';
      // Die Vorlage für MAZen gehört zum Programm und liegt in keiner Produktion.
      if (bereich === VORLAGEN_ORDNER && decodeURIComponent(rest[0] ?? '') === MAZ_ID && (await sendeDatei(path.join(opt.oberflaecheOrdner, 'maz.html'), res))) return;
      if (gueltigeKennung(prod) && (bereich === VORLAGEN_ORDNER || bereich === MEDIEN_ORDNER) && rest.length) {
        const datei = sichererPfad(produktionen.pfad(prod, bereich), rest.join('/'));
        if (datei && (await sendeDatei(datei, res, req.headers.range))) return;
      }
      throw new HttpFehler(404, 'Datei nicht gefunden.');
    }

    const seiten: Record<string, string> = { '/': 'bedienung.html', '/ausgabe': 'ausgabe.html' };
    const seite = seiten[url.pathname];
    const datei = seite ? path.join(opt.oberflaecheOrdner, seite) : sichererPfad(opt.oberflaecheOrdner, url.pathname);
    if (datei && (await sendeDatei(datei, res))) return;
    throw new HttpFehler(404, 'Seite nicht gefunden.');
  }

  const server = http.createServer((req, res) => {
    bearbeite(req, res).catch((e: unknown) => {
      if (req.errored) return; // Die Gegenseite hat abgebrochen, zum Beispiel ein Hochladen. Niemand wartet mehr auf Antwort.
      if (e instanceof KonfliktFehler) return sendeJson(res, 409, { fehler: e.message, vorhanden: e.vorhanden });
      if (e instanceof VorlagenFehler) return sendeJson(res, 400, { fehler: e.message, meldungen: e.meldungen });
      const status = e instanceof HttpFehler ? e.status : e instanceof EingabeFehler || e instanceof URIError ? 400 : 500;
      if (status === 500) console.error(e);
      const text = e instanceof HttpFehler || e instanceof EingabeFehler ? e.message : e instanceof URIError ? 'Die Adresse ist ungültig.' : 'Interner Fehler. Details stehen im Protokoll des Programms.';
      if (res.headersSent) res.destroy();
      else sendeJson(res, status, { fehler: text });
    });
  });

  // Ein großes Video braucht über das WLAN länger als die fünf Minuten, nach denen Node sonst abbricht.
  server.requestTimeout = 0;

  server.on('upgrade', (req, socket, kopf) => {
    const pfad = new URL(req.url ?? '/', 'http://x').pathname;
    if (pfad === '/abgleich') return notfall.verbinde(req, socket, kopf);
    if (pfad !== '/ws' && pfad !== '/steuerung') {
      socket.destroy();
      return;
    }
    if (pfad === '/steuerung' || istBedienung(req)) {
      const z = zugriff.pruefe(req);
      if (z.grund || fremdeHerkunft(req)) {
        const text = JSON.stringify(z.grund ? mitText(z) : { fehler: 'Verbindungen von anderen Webseiten nimmt das Grafiktool nicht an.' });
        socket.end(`HTTP/1.1 ${z.grund ? GRUENDE[z.grund].status : 403} Kein Zugang\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(text)}\r\nConnection: close\r\n\r\n${text}`);
        return;
      }
    }
    if (pfad === '/steuerung') return steuerleitung.verbinde(req, socket, kopf);
    wss.handleUpgrade(req, socket, kopf, (ws) => wss.emit('connection', ws, req));
  });

  await new Promise<void>((ok, fehler) => {
    server.once('error', fehler);
    server.listen(opt.port, opt.host, () => {
      server.off('error', fehler);
      ok();
    });
  });
  port = (server.address() as AddressInfo).port;
  beobachtenAn = true;
  beobachte();
  // Ein Laufwerk, das wieder da ist, meldet sich nicht von selbst.
  const nachsehen = setInterval(beobachte, NACHSEHEN);
  opt.ausgaben?.bereite(`http://localhost:${port}`, einstellungen.ausgaben, () => {
    sendeAusgaben();
    const neu = opt.ausgaben!.zumSpeichern();
    if (JSON.stringify(neu) !== JSON.stringify(einstellungen.ausgaben)) void merkeEinstellung('ausgaben', neu);
  });
  if (produktion) opt.ausgaben?.setzeAufloesung((produktion as Produktion).aufloesung);
  opt.ausgaben?.setzeTon(ton.geraet !== null);
  notfall.starte();
  updates?.starte();

  return {
    port,
    sendung,
    produktionen,
    info,
    sendet: () => notfall.rolle === 'haupt',
    async stoppen() {
      clearInterval(nachsehen);
      beobachtenAn = false;
      beobachte();
      await notfall.stoppe();
      clearInterval(puls);
      clearInterval(herzschlag);
      clearTimeout(wecker);
      updates?.stoppe();
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      steuerleitung.stoppen();
      server.closeAllConnections();
      await new Promise<void>((ok) => server.close(() => ok()));
    },
  };
}
