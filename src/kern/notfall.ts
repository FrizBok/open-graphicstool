// Notfall-PC: Ein zweiter PC läuft mit demselben Stand mit und übernimmt auf Knopfdruck.
//
// Immer sendet nur der PC mit der Rolle "haupt". Der andere ("reserve") holt sich über den WebSocket /abgleich den Stand der
// Sendung und über HTTP die Dateien (kopie.ts). Seine Ausgaben bleiben leer, bis jemand "Übernehmen" drückt. Nichts wechselt
// von selbst, solange ein PC etwas auf Sendung haben könnte: Nach einem Netzaussetzer senden im schlimmsten Fall beide, dann
// melden sie es, und ein Mensch entscheidet.
//
// Jede Übernahme erhöht die Amtszeit. So ist nach einem Ausfall klar, wer zuletzt übernommen hat.

import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { Readable } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { EingabeFehler } from './fehler.ts';
import { Kopie, NichtDa, type FernDatei, type KopieQuelle } from './kopie.ts';
import { STANDARD_PORT } from './orte.ts';
import type { Ausweich, EbeneZustand, KopieStand, NotfallStand, Rolle, RolleAntwort, ZugriffEinstellung } from './typen.ts';
import { verschiebeAblauf, verschiebeEbenen } from './zeitversatz.ts';

/** Hochzählen, sobald sich die Nachrichten zwischen den PCs so ändern, dass ältere Versionen sie falsch verstehen. */
export const FORMAT = 1;
const KOPF = 'x-grafiktool-partner';
/** So oft melden sich beide Seiten. Nach `FUNKSTILLE` gilt die Verbindung als unterbrochen. */
const TAKT = 500;
const FUNKSTILLE = 3000;
const NEUER_VERSUCH = 1000;
/** So oft schaut der sendende PC nach, ob der andere auch sendet. */
const WACHE = 2000;
/** So lange wartet eine Übernahme auf die Antwort des anderen PCs. */
const ABLOESE_ZEIT = 1500;
/** Kleinere Schwankungen der gemessenen Uhrzeit werden nicht übernommen, sonst zittern Countdown und MAZ. */
const UHR_TOLERANZ = 20;
const PROBEN = 20;

/** Was der Kern über die Sendung weiß. Alle Zeiten nach der Uhr des PCs, von dem der Stand kommt. */
export interface SendeStand {
  produktion: string | null;
  ablaufPosition: string | null;
  ebenen: EbeneZustand[];
  zugriff: ZugriffEinstellung;
  /** Zählt hoch, wenn sich Dateien der gewählten Produktion geändert haben. */
  dateien: number;
  /** Zählt hoch, wenn sich irgendwo im Ordner der Produktionen etwas geändert hat. */
  ordner: number;
}
interface Vorstellung {
  name: string;
  version: string;
  adressen: string[];
}
type VomHaupt = { art: 'stand'; amtszeit: number; wer: Vorstellung; stand: SendeStand } | { art: 'zeit'; frage: number; zeit: number };
type VonReserve = { art: 'hallo'; port: number; wer: Vorstellung } | { art: 'zeit'; frage: number } | { art: 'kopie'; stand: KopieStand };

/** Was dieser Teil vom Kern braucht. */
export interface NotfallUmfeld {
  version: string;
  name: string;
  /** Der ursprüngliche Ordner der Produktionen, daneben liegen die Sicherungen. */
  ordner: string;
  /** Ordner einer einzelnen Produktion. */
  wo(produktion: string): string;
  /** Die Kopie einer gelöschten Produktion ist weg. */
  weggeraeumt(produktion: string): Promise<void>;
  port(): number;
  /** Adressen dieses PCs im Netzwerk, ohne Port. */
  adressen(): string[];
  stand(): SendeStand;
  /** Übernimmt den Stand des Haupt-PCs, schon nach der Uhr dieses PCs. */
  uebernimm(s: SendeStand): Promise<void>;
  dateienDa(produktion: string): Promise<void>;
  /** Hatte dieser PC seit dem Programmstart schon etwas auf Sendung? */
  hatGesendet(): boolean;
  leereSendung(): void;
  speichere(wert: unknown): Promise<void>;
  /** Rolle oder Partner haben sich geändert: Alle Seiten brauchen einen neuen Zustand. */
  rolleGeaendert(): void;
  /** Nur die Anzeige hat sich geändert. */
  anzeigeGeaendert(): void;
}

interface Partner {
  id: string;
  name: string;
  /** Unter dieser Adresse erreicht dieser PC den anderen. */
  adresse: string;
  /** Alle weiteren Adressen des anderen PCs, für OBS und Handys in einem anderen Netzwerk. */
  adressen: string[];
  /** Gilt in beide Richtungen und unabhängig von der PIN. */
  schluessel: string;
}

const istObjekt = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const text = (x: unknown, laenge = 200) => (typeof x === 'string' ? x.slice(0, laenge) : '');
const ADRESSE = /^(\[[0-9a-fA-F:.]+\]|[A-Za-z0-9._-]+):\d{1,5}$/;
const leseAdressen = (x: unknown): string[] => (Array.isArray(x) ? x.filter((a): a is string => typeof a === 'string' && ADRESSE.test(a)).slice(0, 10) : []);
const gleich = (a: string, b: string) => {
  const [x, y] = [a, b].map((t) => createHash('sha256').update(t).digest()) as [Buffer, Buffer];
  return timingSafeEqual(x, y);
};

/** "192.168.0.10", "http://grafik-pc:8090/" oder "grafik-pc" → "grafik-pc:8090". */
export function leseAdresse(eingabe: unknown): string {
  const roh = text(eingabe).trim();
  let u: URL | null = null;
  try {
    u = new URL(/^https?:\/\//i.test(roh) ? roh : `http://${roh}`);
  } catch {
    // unten
  }
  const adresse = u?.hostname && `${u.hostname}:${u.port || (/^https?:\/\/[^/]*:80(\/|$)|^[^/]*:80$/i.test(roh) ? 80 : STANDARD_PORT)}`;
  if (!roh || !adresse || !ADRESSE.test(adresse)) throw new EingabeFehler('Trage die Adresse des Haupt-PCs ein, zum Beispiel 192.168.0.10. Sie steht dort unter „Notfall-PC“.');
  return adresse;
}

function mitPort(ip: string | undefined, port: number): string {
  const schlicht = (ip ?? '').replace(/^::ffff:/, '');
  return `${schlicht.includes(':') ? `[${schlicht.replace(/%.*$/, '')}]` : schlicht}:${port}`;
}

export class Notfall {
  readonly #u: NotfallUmfeld;
  readonly #id: string;
  #rolle: Rolle;
  #amtszeit: number;
  #partner: Partner | null;
  #kontakt: number | null = null;
  #fehler = '';
  #andereVersion: string | null = null;
  #konflikt = false;
  /** So oft hintereinander hat der andere PC nicht geantwortet. */
  #ohneAntwort = 0;
  #aus = false;
  #wechselt = false;

  // Haupt-PC
  readonly #wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  #reserve: { ws: WebSocket; zuletzt: number; kopie: KopieStand | null } | null = null;

  // Notfall-PC
  #leitung: { ws: WebSocket; zuletzt: number; offen: boolean } | null = null;
  #kopie: Kopie | null = null;
  /** Bleibt nach einem Abriss stehen: Dann ist wichtig, ob vorher alles da war. */
  #kopieStand: KopieStand | null = null;
  /** Die vorige Kopie räumt noch auf. */
  #kopieEnde: Promise<void> = Promise.resolve();
  #letzter: SendeStand | null = null;
  /** Wozu die Kopie zuletzt etwas gehört hat. */
  #gemeldet: Pick<SendeStand, 'produktion' | 'dateien' | 'ordner'> | null = null;
  #uebernahme: Promise<void> = Promise.resolve();
  #proben: { versatz: number; dauer: number }[] = [];
  #versatz: number | null = null;

  #neuerVersuch: ReturnType<typeof setTimeout> | undefined;
  #takt: ReturnType<typeof setInterval> | undefined;
  #wache: ReturnType<typeof setTimeout> | undefined;

  constructor(umfeld: NotfallUmfeld, gespeichert: unknown) {
    this.#u = umfeld;
    const g = istObjekt(gespeichert) ? gespeichert : {};
    const p = istObjekt(g.partner) ? g.partner : null;
    this.#id = text(g.id) || randomUUID();
    this.#amtszeit = typeof g.amtszeit === 'number' && Number.isSafeInteger(g.amtszeit) ? g.amtszeit : 0;
    this.#partner = p && text(p.id) && ADRESSE.test(text(p.adresse)) && text(p.schluessel).length >= 32 ? { id: text(p.id), name: text(p.name), adresse: text(p.adresse), adressen: leseAdressen(p.adressen), schluessel: text(p.schluessel) } : null;
    this.#rolle = this.#partner && g.rolle === 'reserve' ? 'reserve' : 'haupt';
  }

  /** Erst aufrufen, wenn der Server läuft. */
  starte(): void {
    this.#takt = setInterval(() => this.#pruefeKontakt(), TAKT);
    if (this.#rolle === 'reserve') this.#oeffneLeitung();
    else this.#halteWache();
  }

  async stoppe(): Promise<void> {
    this.#aus = true;
    clearInterval(this.#takt);
    clearTimeout(this.#wache);
    this.#wss.close();
    this.#reserve?.ws.terminate();
    await this.#haltAn();
  }

  get rolle(): Rolle {
    return this.#rolle;
  }

  /** Name des anderen PCs. */
  get partnerName(): string {
    return this.#partner?.name ?? '';
  }

  /** Für Ausgabeseiten und Companion: wo es weitergeht, wenn dieser PC ausfällt. */
  ausweich(): Ausweich | null {
    return this.#partner && { pc: this.#id, adressen: this.#alleAdressen(this.#partner) };
  }
  #alleAdressen = (p: Partner) => [...new Set([p.adresse, ...p.adressen])];

  antwort(): RolleAntwort {
    return { programm: 'offline-grafiktool', format: FORMAT, version: this.#u.version, pc: this.#id, name: this.#u.name, partner: this.#partner?.id ?? null, rolle: this.#rolle, amtszeit: this.#amtszeit };
  }

  stand(): NotfallStand {
    const verbunden = this.#rolle === 'haupt' ? this.#reserve !== null : !!this.#leitung?.offen;
    return {
      rolle: this.#rolle,
      name: this.#u.name,
      partner: this.#partner && { name: this.#partner.name, adressen: this.#alleAdressen(this.#partner) },
      verbunden,
      kontakt: this.#kontakt,
      fehler: this.#fehler,
      kopie: this.#rolle === 'haupt' ? (this.#reserve?.kopie ?? null) : this.#kopieStand,
      versatz: this.#rolle === 'reserve' ? (this.#versatz ?? 0) : 0,
      konflikt: this.#konflikt,
      andereVersion: this.#andereVersion,
    };
  }

  #speichere(): Promise<void> {
    return this.#u.speichere({ id: this.#id, rolle: this.#rolle, amtszeit: this.#amtszeit, partner: this.#partner });
  }

  #vorstellung(): Vorstellung {
    return { name: this.#u.name, version: this.#u.version, adressen: this.#u.adressen().map((ip) => mitPort(ip, this.#u.port())) };
  }

  /** Merkt sich, was der andere PC über sich sagt. */
  #lerne(wer: unknown, adresse?: string): void {
    const p = this.#partner;
    if (!p || !istObjekt(wer)) return;
    const neu = { ...p, name: text(wer.name) || p.name, adressen: leseAdressen(wer.adressen), adresse: adresse ?? p.adresse };
    const version = text(wer.version);
    this.#andereVersion = version && version !== this.#u.version ? version : null;
    if (JSON.stringify(neu) === JSON.stringify(p)) return;
    this.#partner = neu;
    void this.#speichere();
    this.#u.rolleGeaendert();
  }

  // ----- Fragen an den anderen PC -----

  async #frage(adresse: string, pfad: string, o: { koerper?: unknown; kopf?: Record<string, string>; zeit?: number } = {}): Promise<Record<string, unknown>> {
    let res: Response;
    let daten: unknown;
    try {
      res = await fetch(`http://${adresse}${pfad}`, {
        method: o.koerper === undefined ? 'GET' : 'POST',
        headers: { ...o.kopf, ...(o.koerper !== undefined && { 'Content-Type': 'application/json' }) },
        body: o.koerper === undefined ? undefined : JSON.stringify(o.koerper),
        signal: AbortSignal.timeout(o.zeit ?? 4000),
      });
      daten = await res.json().catch(() => null);
    } catch {
      throw new KeineAntwort(`Unter ${adresse} antwortet kein Grafiktool. Läuft es dort, und sind beide PCs im selben Netzwerk?`);
    }
    const d = istObjekt(daten) ? daten : {};
    if (!res.ok) throw new EingabeFehler(text(d.fehler, 1000) || `Unter ${adresse} läuft kein Grafiktool, oder es ist zu alt.`);
    return d;
  }

  #mitSchluessel = (p: Partner) => ({ [KOPF]: p.schluessel });

  /** Kommt diese Anfrage vom anderen PC? */
  istPartner(req: Pick<IncomingMessage, 'headers'>): boolean {
    const s = req.headers[KOPF];
    return typeof s === 'string' && !!this.#partner && gleich(s, this.#partner.schluessel);
  }

  async #andereRolle(adresse: string, zeit?: number): Promise<RolleAntwort> {
    const r = await this.#frage(adresse, '/api/notfall/rolle', { zeit });
    if (r.programm !== 'offline-grafiktool' || (r.rolle !== 'haupt' && r.rolle !== 'reserve') || typeof r.amtszeit !== 'number') throw new EingabeFehler(`Unter ${adresse} läuft kein Grafiktool, oder es ist zu alt.`);
    return r as unknown as RolleAntwort;
  }

  // ----- Einrichten und trennen -----

  /** Macht diesen PC zum Notfall-PC. */
  async richteEin(eingabe: unknown, pin: unknown): Promise<void> {
    const adresse = leseAdresse(eingabe);
    if (this.#rolle === 'haupt' && this.#u.stand().ebenen.length) throw new EingabeFehler('Auf diesem PC ist gerade etwas auf Sendung. Blende zuerst alles aus.');
    const r = await this.#andereRolle(adresse);
    if (r.pc === this.#id) throw new EingabeFehler('Das ist die Adresse dieses PCs. Trage die des anderen PCs ein, der die Sendung macht.');
    if (r.format !== FORMAT) throw new EingabeFehler(`Auf „${r.name}“ läuft Version ${r.version}, hier ${this.#u.version}. Installiere auf beiden PCs dieselbe.`);
    if (r.rolle === 'reserve') throw new EingabeFehler(`„${r.name}“ läuft selbst als Notfall-PC mit. Trage die Adresse des PCs ein, der sendet.`);
    const schluessel = randomBytes(24).toString('hex');
    await this.#frage(adresse, '/api/notfall/anmelden', { koerper: { id: this.#id, port: this.#u.port(), schluessel, ...this.#vorstellung() }, kopf: text(pin).trim() ? { 'X-Grafiktool-Pin': text(pin).trim() } : {} });
    await this.#haltAn();
    this.#reserve?.ws.close();
    this.#reserve = null;
    this.#partner = { id: r.pc, name: r.name, adresse, adressen: [], schluessel };
    this.#kontakt = null;
    this.#werdeReserve(r.amtszeit);
    await this.#speichere();
  }

  /** Ein anderer PC möchte bei diesem hier mitlaufen. */
  async nimmAn(k: Record<string, unknown>, req: IncomingMessage): Promise<{ ok: true }> {
    if (this.#rolle === 'reserve') throw new EingabeFehler('Dieser PC läuft selbst als Notfall-PC mit.');
    const [id, schluessel, port] = [text(k.id), text(k.schluessel), k.port];
    if (!id || id === this.#id || schluessel.length < 32 || typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) throw new EingabeFehler('Die Anmeldung des Notfall-PCs ist unvollständig.');
    if (this.#partner && this.#partner.id !== id && this.#reserve) throw new EingabeFehler(`An „${this.#u.name}“ läuft schon „${this.#partner.name}“ als Notfall-PC mit. Trenne ihn dort zuerst.`);
    this.#reserve?.ws.close();
    this.#reserve = null;
    this.#partner = { id, name: text(k.name) || 'Notfall-PC', adresse: mitPort(req.socket.remoteAddress, port), adressen: leseAdressen(k.adressen), schluessel };
    this.#konflikt = false;
    this.#kontakt = null;
    await this.#speichere();
    this.#u.rolleGeaendert();
    this.#halteWache();
    return { ok: true };
  }

  /** Beendet die Verbindung der beiden PCs. Danach arbeitet jeder wieder für sich. */
  async trenne(): Promise<void> {
    const p = this.#partner;
    if (!p) return;
    const warReserve = this.#rolle === 'reserve';
    // Der andere soll nicht weiter auf diesen PC warten. Ist er nicht erreichbar, trennt man ihn dort von Hand.
    void this.#frage(p.adresse, '/api/notfall/getrennt', { koerper: {}, kopf: this.#mitSchluessel(p), zeit: ABLOESE_ZEIT }).catch(() => {});
    await this.#loese();
    // Sonst ginge das, was hier nur mitlief, in diesem Moment auf Sendung.
    if (warReserve) this.#u.leereSendung();
    this.#u.rolleGeaendert();
  }

  /** Der andere PC hat die Verbindung beendet. Ein Notfall-PC bleibt dabei stumm, seine Sendung ist danach leer. */
  async getrennt(): Promise<void> {
    if (!this.#partner) return;
    const warReserve = this.#rolle === 'reserve';
    await this.#loese();
    if (warReserve) this.#u.leereSendung();
    this.#u.rolleGeaendert();
  }

  async #loese(): Promise<void> {
    await this.#haltAn();
    this.#reserve?.ws.close();
    this.#reserve = null;
    clearTimeout(this.#wache);
    this.#partner = null;
    this.#konflikt = false;
    this.#kontakt = null;
    this.#fehler = '';
    this.#andereVersion = null;
    this.#rolle = 'haupt';
    await this.#speichere();
  }

  // ----- Übernehmen -----

  /**
   * Dieser PC sendet ab jetzt. Ist der andere erreichbar, hört er im selben Moment auf. Antwortet er nicht, übernimmt
   * dieser PC trotzdem, denn genau dafür ist er da.
   */
  async uebernimm(): Promise<void> {
    const p = this.#partner;
    if (!p || (this.#rolle === 'haupt' && !this.#konflikt)) throw new EingabeFehler('Dieser PC sendet schon.');
    if (this.#wechselt) return;
    this.#wechselt = true;
    try {
      const verbunden = !!this.#leitung?.offen;
      if (verbunden) await this.#kopie?.kleineFertig(1000);
      let amtszeit = this.#amtszeit + 1;
      if (verbunden || this.#konflikt) {
        try {
          const r = await this.#andereRolle(p.adresse, ABLOESE_ZEIT);
          amtszeit = Math.max(amtszeit, r.amtszeit + 1);
          if (r.rolle === 'haupt') await this.#frage(p.adresse, '/api/notfall/abloesen', { koerper: { amtszeit }, kopf: this.#mitSchluessel(p), zeit: ABLOESE_ZEIT });
        } catch (e) {
          // Bei zwei sendenden PCs hilft nur, dass der andere wirklich aufhört.
          if (this.#konflikt) throw e;
          console.warn('Der bisherige Haupt-PC hat die Übernahme nicht bestätigt:', e);
        }
      }
      await Promise.race([Promise.all([this.#haltAn(), this.#uebernahme]), new Promise((ok) => setTimeout(ok, 1000))]);
      this.#rolle = 'haupt';
      this.#amtszeit = amtszeit;
      this.#konflikt = false;
      this.#fehler = '';
      this.#u.rolleGeaendert();
      await this.#speichere();
      this.#halteWache();
    } finally {
      this.#wechselt = false;
    }
  }

  /** Der andere PC übernimmt. Dieser hier hört sofort auf zu senden und läuft mit. */
  async abgeloest(amtszeit: unknown): Promise<{ ok: true }> {
    if (typeof amtszeit !== 'number' || !Number.isSafeInteger(amtszeit) || amtszeit <= this.#amtszeit) throw new EingabeFehler('Dieser PC hat inzwischen selbst übernommen.');
    // Der andere sendet erst, wenn er diese Antwort hat. Ein Versuch vorher käme zu früh.
    if (this.#rolle === 'haupt') this.#werdeReserve(amtszeit, 300);
    await this.#speichere();
    return { ok: true };
  }

  /** Beide senden, und der andere soll weitermachen. */
  async tritZurueck(): Promise<void> {
    const p = this.#partner;
    if (!p || this.#rolle !== 'haupt') throw new EingabeFehler('Dieser PC sendet gerade nicht.');
    // Nur wenn der andere wirklich sendet, sonst wäre danach nirgends mehr etwas zu sehen.
    const r = await this.#andereRolle(p.adresse, ABLOESE_ZEIT);
    if (r.rolle !== 'haupt' || r.pc !== p.id) throw new EingabeFehler(`„${p.name}“ sendet gerade nicht.`);
    this.#werdeReserve(r.amtszeit);
    await this.#speichere();
  }

  #werdeReserve(amtszeit: number, warte = 0): void {
    this.#rolle = 'reserve';
    this.#amtszeit = amtszeit;
    this.#konflikt = false;
    clearTimeout(this.#wache);
    this.#reserve?.ws.close();
    this.#reserve = null;
    this.#u.rolleGeaendert();
    this.#kopieStand = null;
    this.#fehler = '';
    clearTimeout(this.#neuerVersuch);
    this.#neuerVersuch = setTimeout(() => this.#oeffneLeitung(), warte);
  }

  // ----- Haupt-PC: den Notfall-PC versorgen -----

  /** Verbindung unter /abgleich. */
  verbinde(req: IncomingMessage, socket: Duplex, kopf: Buffer): void {
    const nein = (status: number, fehler: string) => {
      const inhalt = JSON.stringify({ fehler });
      socket.end(`HTTP/1.1 ${status} Nein\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(inhalt)}\r\nConnection: close\r\n\r\n${inhalt}`);
    };
    if (!this.istPartner(req)) return nein(401, `„${this.#u.name}“ kennt diesen Notfall-PC nicht mehr. Trenne die Verbindung hier und richte sie neu ein.`);
    if (this.#rolle === 'reserve') return nein(409, `„${this.#u.name}“ läuft auch nur mit. Gerade sendet keiner der beiden PCs.`);
    this.#wss.handleUpgrade(req, socket, kopf, (ws) => {
      this.#reserve?.ws.close();
      const r = { ws, zuletzt: performance.now(), kopie: null as KopieStand | null };
      this.#reserve = r;
      this.#konflikt = false;
      this.#fehler = '';
      ws.on('error', () => ws.terminate());
      ws.on('close', () => {
        if (this.#reserve !== r) return;
        this.#reserve = null;
        this.#u.anzeigeGeaendert();
        this.#halteWache();
      });
      ws.on('message', (roh) => {
        r.zuletzt = performance.now();
        this.#kontakt = Date.now();
        try {
          const n = JSON.parse(String(roh)) as VonReserve;
          if (n.art === 'zeit') ws.send(JSON.stringify({ art: 'zeit', frage: n.frage, zeit: Date.now() } satisfies VomHaupt));
          else if (n.art === 'hallo' && Number.isInteger(n.port)) this.#lerne(n.wer, mitPort(req.socket.remoteAddress, n.port));
          else if (n.art === 'kopie') {
            r.kopie = n.stand;
            this.#u.anzeigeGeaendert();
          }
        } catch {
          // Unlesbare Nachrichten werden ignoriert.
        }
      });
      this.sendungGeaendert();
      this.#u.anzeigeGeaendert();
    });
  }

  /** Nach jeder Änderung im Kern aufrufen. */
  sendungGeaendert(): void {
    if (this.#rolle !== 'haupt' || this.#reserve?.ws.readyState !== WebSocket.OPEN) return;
    this.#reserve.ws.send(JSON.stringify({ art: 'stand', amtszeit: this.#amtszeit, wer: this.#vorstellung(), stand: this.#u.stand() } satisfies VomHaupt));
  }

  /** Läuft der andere PC gerade nicht mit, könnte er übernommen haben. Regelmäßig nachsehen. */
  #halteWache(): void {
    clearTimeout(this.#wache);
    if (this.#aus || this.#rolle !== 'haupt' || !this.#partner || this.#reserve) return;
    const p = this.#partner;
    void this.#andereRolle(p.adresse, WACHE)
      .then(async (r) => {
        if (this.#aus || this.#rolle !== 'haupt' || this.#partner?.id !== p.id || this.#reserve || this.#wechselt) return;
        this.#ohneAntwort = 0;
        this.#kontakt = Date.now();
        const beide = r.pc === p.id && r.partner === this.#id && r.rolle === 'haupt';
        // Nach einem Absturz und Neustart war hier noch nichts zu sehen. Dann läuft dieser PC gleich mit, statt nachzufragen.
        if (beide && r.amtszeit > this.#amtszeit && !this.#u.hatGesendet() && !this.#u.stand().ebenen.length) {
          this.#werdeReserve(r.amtszeit);
          await this.#speichere();
          return;
        }
        this.#setzeKonflikt(beide);
      })
      // Ein kurzer Aussetzer heißt nicht, dass der andere aufgehört hat. Eine Warnung bleibt deshalb noch stehen.
      .catch(() => ++this.#ohneAntwort > 5 && this.#setzeKonflikt(false))
      .finally(() => {
        if (this.#rolle !== 'haupt') return;
        clearTimeout(this.#wache);
        this.#wache = setTimeout(() => this.#halteWache(), WACHE);
      });
  }

  #setzeKonflikt(an: boolean): void {
    if (this.#konflikt === an) return;
    this.#konflikt = an;
    this.#u.anzeigeGeaendert();
  }

  // ----- Notfall-PC: mitlaufen -----

  /** Beginnt den Abgleich über eine frische Verbindung. */
  #beginneAbgleich(p: Partner): void {
    this.#proben = [];
    this.#versatz = null;
    this.#letzter = null;
    this.#gemeldet = null;
    const kopie = new Kopie(this.#u.ordner, this.#quelle(p), {
      wandleAblauf: (inhalt) => verschiebeAblauf(inhalt, -(this.#versatz ?? 0)),
      wo: (id) => this.#u.wo(id),
      weggeraeumt: (id) => this.#u.weggeraeumt(id),
      fertig: (id) => this.#u.dateienDa(id),
      geaendert: () => this.#kopie === kopie && this.#meldeKopie(),
    });
    this.#kopie = kopie;
  }

  /** Bricht auch eine halb geladene Datei ab. Sonst hinge sie nach einem Stromausfall minutenlang. */
  #beendeAbgleich(): Promise<void> {
    const k = this.#kopie;
    this.#kopie = null;
    if (k) this.#kopieEnde = Promise.all([this.#kopieEnde, k.stoppe()]).then(() => {});
    return this.#kopieEnde;
  }

  async #haltAn(): Promise<void> {
    clearTimeout(this.#neuerVersuch);
    const l = this.#leitung;
    this.#leitung = null;
    l?.ws.terminate();
    await this.#beendeAbgleich();
  }

  #quelle(p: Partner): KopieQuelle {
    const hole = async (pfad: string, signal: AbortSignal) => {
      let res: Response;
      try {
        res = await fetch(`http://${p.adresse}/api/abgleich/${pfad}`, { headers: this.#mitSchluessel(p), signal });
      } catch (e) {
        if (signal.aborted && !(e instanceof DOMException && e.name === 'TimeoutError')) throw e;
        throw new Error(`„${p.name}“ antwortet nicht.`);
      }
      if (res.status === 503) throw new NichtDa(`Eine Produktion ist auf „${p.name}“ gerade nicht erreichbar.`);
      if (!res.ok) throw new Error(`„${p.name}“ gibt eine Datei nicht her (Fehler ${res.status}).`);
      return res;
    };
    const liste = async (pfad: string, abbruch: AbortSignal) => (await hole(pfad, AbortSignal.any([abbruch, AbortSignal.timeout(20_000)]))).json();
    return {
      produktionen: async (abbruch) => (await liste('produktionen', abbruch)) as string[],
      // Ein Haupt-PC mit einer älteren Version kennt diese Frage nicht.
      geloescht: async (abbruch) => (await liste('geloescht', abbruch).catch(() => [])) as string[],
      dateien: async (id, abbruch) => (await liste(`dateien/${encodeURIComponent(id)}`, abbruch)) as FernDatei[],
      lade: async (id, pfad, abbruch) => Readable.fromWeb((await hole(`datei/${encodeURIComponent(id)}?pfad=${encodeURIComponent(pfad)}`, abbruch)).body as never),
    };
  }

  #oeffneLeitung(): void {
    void this.#kopieEnde.then(() => this.#verbindeMit(this.#partner));
  }

  #verbindeMit(p: Partner | null): void {
    if (this.#aus || this.#rolle !== 'reserve' || !p || this.#leitung) return;
    const ws = new WebSocket(`ws://${p.adresse}/abgleich`, { headers: this.#mitSchluessel(p), handshakeTimeout: FUNKSTILLE });
    const l = { ws, zuletzt: performance.now(), offen: false };
    this.#leitung = l;
    const sende = (n: VonReserve) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(n));
    ws.on('unexpected-response', (_req, res) => {
      let inhalt = '';
      res.on('data', (d) => (inhalt += String(d)));
      res.on('end', () => {
        try {
          this.#fehler = text((JSON.parse(inhalt) as { fehler?: unknown }).fehler, 1000);
        } catch {
          this.#fehler = '';
        }
        ws.terminate();
        ende();
      });
    });
    ws.on('open', () => {
      if (this.#leitung !== l) return;
      this.#beginneAbgleich(p);
      sende({ art: 'hallo', port: this.#u.port(), wer: this.#vorstellung() });
      // Gleich mehrmals fragen, damit die Uhrzeit des anderen PCs von Anfang an genau ist.
      for (let i = 0; i < 5; i++) sende({ art: 'zeit', frage: performance.now() });
    });
    ws.on('message', (roh) => {
      if (this.#leitung !== l) return;
      l.zuletzt = performance.now();
      this.#kontakt = Date.now();
      try {
        const n = JSON.parse(String(roh)) as VomHaupt;
        if (n.art === 'zeit') this.#messeUhr(n.frage, n.zeit);
        else if (n.art === 'stand') {
          if (!l.offen) {
            l.offen = true;
            this.#fehler = '';
            this.#meldeKopie();
          }
          if (n.amtszeit !== this.#amtszeit) {
            this.#amtszeit = n.amtszeit;
            void this.#speichere();
          }
          this.#lerne(n.wer);
          this.#folge(n.stand);
        }
      } catch (e) {
        console.error('Nachricht des Haupt-PCs konnte nicht verarbeitet werden:', e);
      }
    });
    const ende = () => {
      if (this.#leitung !== l) return;
      this.#leitung = null;
      void this.#beendeAbgleich();
      this.#u.anzeigeGeaendert();
      clearTimeout(this.#neuerVersuch);
      this.#neuerVersuch = setTimeout(() => this.#oeffneLeitung(), NEUER_VERSUCH);
    };
    ws.on('close', ende);
    ws.on('error', () => {
      if (this.#leitung === l) this.#fehler = '';
      ende();
    });
  }

  #folge(s: SendeStand): void {
    this.#letzter = s;
    // Ohne gemessene Uhr wären alle Zeiten falsch. Die erste Antwort ist nach Millisekunden da.
    if (this.#versatz === null) return;
    const g = this.#gemeldet;
    if (!g || g.produktion !== s.produktion || g.dateien !== s.dateien || g.ordner !== s.ordner) this.#kopie?.melde(s.produktion, !g || g.ordner !== s.ordner);
    this.#gemeldet = s;
    this.#uebernahme = this.#u.uebernimm({ ...s, ebenen: verschiebeEbenen(s.ebenen, -this.#versatz) }).catch((e: unknown) => console.error('Stand des Haupt-PCs konnte nicht übernommen werden:', e));
  }

  /** `frage`: Zeitpunkt der Frage, `zeit`: Uhrzeit des Haupt-PCs bei der Antwort. Die schnellste der letzten Antworten zählt. */
  #messeUhr(frage: number, zeit: number): void {
    const dauer = performance.now() - frage;
    const versatz = zeit - (Date.now() - dauer / 2);
    // Wurde eine der Uhren gestellt, gelten die alten Messungen nicht mehr.
    this.#proben = [...this.#proben.filter((x) => Math.abs(x.versatz - versatz) < 1000), { versatz, dauer }].slice(-PROBEN);
    const beste = this.#proben.reduce((a, b) => (b.dauer < a.dauer ? b : a)).versatz;
    if (this.#versatz !== null && Math.abs(beste - this.#versatz) <= UHR_TOLERANZ) return;
    this.#versatz = Math.round(beste);
    if (this.#letzter) this.#folge(this.#letzter);
    this.#u.anzeigeGeaendert();
  }

  #meldeKopie(): void {
    const l = this.#leitung;
    if (this.#kopie) this.#kopieStand = this.#kopie.stand();
    if (l?.offen && this.#kopieStand) l.ws.send(JSON.stringify({ art: 'kopie', stand: this.#kopieStand } satisfies VonReserve));
    this.#u.anzeigeGeaendert();
  }

  /** Ein PC ohne Strom meldet sich nicht ab. Deshalb zählt nur, wann er zuletzt zu hören war. */
  #pruefeKontakt(): void {
    const jetzt = performance.now();
    if (this.#reserve && jetzt - this.#reserve.zuletzt > FUNKSTILLE) this.#reserve.ws.terminate();
    const l = this.#leitung;
    if (!l) return;
    if (jetzt - l.zuletzt > FUNKSTILLE) l.ws.terminate();
    else if (l.ws.readyState === WebSocket.OPEN) l.ws.send(JSON.stringify({ art: 'zeit', frage: jetzt } satisfies VonReserve));
  }
}

/** Der andere PC ist nicht erreichbar. */
export class KeineAntwort extends EingabeFehler {}
