// Leitung zu Companion: WebSocket /steuerung. Beim Verbinden kommt die ganze Beschreibung, danach nur noch, was sich ändert.
// So erscheinen neue Grafiken und Funktionen in Companion, ohne dass dort jemand etwas tun muss.

import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { berechneWerte, beschreibe, tickt, type SteuerQuelle, type Werte } from './steuerung.ts';
import { SYMBOLE } from './steuersymbole.ts';
import { PULS, type Ausweich, type Rolle } from './typen.ts';

const TAKT = 200;
/** Jedes wievielte Lebenszeichen auch eine Antwort verlangt. */
const PRUEFRUNDE = 16;

export class Steuerleitung {
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  private readonly quelle: () => Promise<SteuerQuelle>;
  private readonly programm: string;
  private readonly rolle: () => { rolle: Rolle; ausweich: Ausweich | null };
  private rolleText = '';
  private beschreibung = '';
  private werte: Werte = { variablen: {}, an: [] };
  private laeuft = false;
  private nochmal = false;
  private takt: ReturnType<typeof setInterval> | undefined;
  private readonly puls: ReturnType<typeof setInterval>;
  private readonly lebendig = new WeakSet<WebSocket>();
  private readonly anfragen = new WeakMap<WebSocket, IncomingMessage>();

  /** `rolle`: Sendet dieser PC, und wo ist der andere? Das Modul wechselt damit von selbst zu dem PC, der sendet. */
  constructor(quelle: () => Promise<SteuerQuelle>, programm: string, rolle: () => { rolle: Rolle; ausweich: Ausweich | null } = () => ({ rolle: 'haupt', ausweich: null })) {
    this.quelle = quelle;
    this.programm = programm;
    this.rolle = rolle;
    this.wss.on('connection', (ws, req) => {
      this.lebendig.add(ws);
      this.anfragen.set(ws, req);
      ws.on('pong', () => this.lebendig.add(ws));
      ws.on('error', () => ws.terminate());
      ws.send(this.rolleJson());
      if (this.wss.clients.size > 1 && this.beschreibung) {
        ws.send(this.beschreibung);
        ws.send(JSON.stringify({ art: 'werte', ...this.werte }));
      } else {
        this.beschreibung = '';
      }
      this.geaendert();
    });
    let runde = 0;
    this.puls = setInterval(() => {
      for (const ws of this.wss.clients) {
        if (ws.readyState === ws.OPEN) ws.send('{"art":"puls"}');
        if (runde % PRUEFRUNDE) continue;
        if (!this.lebendig.has(ws)) ws.terminate();
        else {
          this.lebendig.delete(ws);
          ws.ping();
        }
      }
      runde++;
    }, PULS);
  }

  verbinde(req: IncomingMessage, socket: Duplex, kopf: Buffer): void {
    this.wss.handleUpgrade(req, socket, kopf, (ws) => this.wss.emit('connection', ws, req));
  }

  /** Beendet Verbindungen, die nach einer neuen Einstellung nicht mehr erlaubt sind. */
  trenne(gesperrt: (req: IncomingMessage) => boolean): void {
    for (const ws of this.wss.clients) if (gesperrt(this.anfragen.get(ws)!)) ws.close();
  }

  /** Nach jeder Änderung im Kern aufrufen. Mehrere Aufrufe kurz hintereinander werden zusammengefasst. */
  geaendert(): void {
    if (this.wss.clients.size === 0) return;
    const rolle = this.rolleJson();
    if (rolle !== this.rolleText) this.sende((this.rolleText = rolle));
    if (this.laeuft) {
      this.nochmal = true;
      return;
    }
    this.laeuft = true;
    void this.gleicheAb()
      .catch((e: unknown) => console.error('Fernsteuerung:', e))
      .finally(() => {
        this.laeuft = false;
        if (this.nochmal) {
          this.nochmal = false;
          this.geaendert();
        }
      });
  }

  private rolleJson = () => JSON.stringify({ art: 'rolle', ...this.rolle() });

  private async gleicheAb(): Promise<void> {
    const q = await this.quelle();
    const neu = JSON.stringify(beschreibe(q, this.programm, SYMBOLE));
    if (neu !== this.beschreibung) {
      this.beschreibung = neu;
      this.sende(neu);
      this.werte = { variablen: {}, an: [] };
    }
    this.sendeWerte(q);
    clearInterval(this.takt);
    this.takt = tickt(q, Date.now()) ? setInterval(() => this.wss.clients.size && this.sendeWerte(q), TAKT) : undefined;
  }

  private sendeWerte(q: SteuerQuelle): void {
    const neu = berechneWerte(q, Date.now());
    const alt = this.werte;
    const variablen = Object.fromEntries(Object.entries(neu.variablen).filter(([k, w]) => alt.variablen[k] !== w));
    const anders = neu.an.length !== alt.an.length || neu.an.some((x, i) => x !== alt.an[i]);
    this.werte = neu;
    if (Object.keys(variablen).length || anders) this.sende(JSON.stringify({ art: 'werte', variablen, an: neu.an }));
  }

  private sende(text: string): void {
    for (const ws of this.wss.clients) if (ws.readyState === ws.OPEN) ws.send(text);
  }

  stoppen(): void {
    clearInterval(this.puls);
    clearInterval(this.takt);
    for (const ws of this.wss.clients) ws.terminate();
    this.wss.close();
  }
}
