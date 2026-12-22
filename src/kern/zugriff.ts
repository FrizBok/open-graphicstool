// Wer darf bedienen? Der Grafik-PC selbst immer, andere Geräte im Netzwerk je nach Einstellung:
// frei, nur mit PIN oder gar nicht. Die Ausgabeseite für OBS und vMix ist davon nicht betroffen.

import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { EingabeFehler } from './fehler.ts';
import type { Zugang, ZugriffEinstellung, ZugriffModus } from './typen.ts';

const COOKIE = 'grafiktool-zugang';
const MODI: ZugriffModus[] = ['frei', 'pin', 'aus'];
const MAX_VERSUCHE = 5;
const SPERRZEIT = 30_000;

export const GRUENDE = {
  pin: { status: 401, fehler: 'Für die Bedienung von diesem Gerät ist die PIN nötig.' },
  gesperrt: { status: 429, fehler: 'Zu viele falsche Versuche. Warte 30 Sekunden und gib die PIN dann noch einmal ein.' },
  aus: { status: 403, fehler: 'Die Bedienung von anderen Geräten ist am Grafik-PC ausgeschaltet.' },
} as const;

type Anfrage = Pick<IncomingMessage, 'headers' | 'url'> & { socket: { remoteAddress?: string } };

/** Kommt die Anfrage vom Grafik-PC selbst? */
export const istLokal = (req: Anfrage) => /^(127\.|::1$|::ffff:127\.)/.test(req.socket.remoteAddress ?? '');

/**
 * Hat eine fremde Webseite die Anfrage ausgelöst? Browser schicken dann ihre Herkunft mit.
 * Ohne diese Prüfung könnte jede geöffnete Internetseite am Grafik-PC Grafiken schalten.
 */
export function fremdeHerkunft(req: Anfrage): boolean {
  const herkunft = req.headers.origin;
  if (herkunft === undefined) return false;
  try {
    return new URL(herkunft).host !== req.headers.host;
  } catch {
    return true;
  }
}

const gleich = (a: string, b: string) => {
  const [x, y] = [a, b].map((t) => createHash('sha256').update(t).digest()) as [Buffer, Buffer];
  return timingSafeEqual(x, y);
};
const istPin = (x: unknown): x is string => typeof x === 'string' && /^\d{4,8}$/.test(x);

export class Zugriff {
  #modus: ZugriffModus;
  #pin: string;
  /** Macht den gemerkten Zugang fälschungssicher. Bleibt gespeichert, damit Geräte nach einem Neustart angemeldet bleiben. */
  #geheimnis: string;
  #versuche = new Map<string, { anzahl: number; bis: number; zuletzt: string }>();
  #jetzt: () => number;

  constructor(gespeichert: unknown, jetzt: () => number = Date.now) {
    const g = (typeof gespeichert === 'object' && gespeichert !== null ? gespeichert : {}) as Record<string, unknown>;
    this.#modus = MODI.find((m) => m === g.modus) ?? 'frei';
    this.#pin = istPin(g.pin) ? g.pin : String(randomInt(100_000, 1_000_000));
    this.#geheimnis = typeof g.geheimnis === 'string' && g.geheimnis.length >= 32 ? g.geheimnis : randomBytes(24).toString('hex');
    this.#jetzt = jetzt;
  }

  einstellung(): ZugriffEinstellung {
    return { modus: this.#modus, pin: this.#pin };
  }
  /** So kommt die Einstellung in die Datei. */
  zumSpeichern() {
    return { ...this.einstellung(), geheimnis: this.#geheimnis };
  }

  /** Eine neue PIN meldet alle Geräte ab, die sich mit der alten angemeldet haben. */
  aendere(roh: Record<string, unknown>): void {
    const modus = roh.modus === undefined ? this.#modus : MODI.find((m) => m === roh.modus);
    if (!modus) throw new EingabeFehler('Der Zugriff muss "frei", "pin" oder "aus" sein.');
    if (roh.pin !== undefined && !istPin(roh.pin)) throw new EingabeFehler('Die PIN braucht 4 bis 8 Ziffern.');
    this.#modus = modus;
    if (istPin(roh.pin)) this.#pin = roh.pin;
    this.#versuche.clear();
  }

  /** Darf diese Anfrage bedienen? Eine mitgeschickte PIN (Companion) gilt genauso wie die Anmeldung im Browser. */
  pruefe(req: Anfrage): Zugang {
    if (istLokal(req) || this.#modus === 'frei') return { grund: null };
    if (this.#modus === 'aus') return { grund: 'aus' };
    const cookie = /(?:^|;\s*)grafiktool-zugang=([0-9a-f]+)/.exec(req.headers.cookie ?? '')?.[1];
    if (cookie && gleich(cookie, this.#marke())) return { grund: null };
    const kopf = req.headers['x-grafiktool-pin'];
    const pin = typeof kopf === 'string' ? kopf : new URL(req.url ?? '/', 'http://x').searchParams.get('pin');
    return pin === null ? { grund: 'pin' } : this.#pruefePin(req, pin);
  }

  /** Anmeldung im Browser. Gibt bei richtiger PIN das Cookie zurück, das der Browser sich merkt. */
  anmelden(req: Anfrage, pin: unknown): { zugang: Zugang; cookie?: string } {
    if (this.pruefe(req).grund === null) return { zugang: { grund: null } };
    if (this.#modus === 'aus') return { zugang: { grund: 'aus' } };
    const zugang = this.#pruefePin(req, String(pin ?? ''));
    if (zugang.grund) return { zugang };
    return { zugang, cookie: `${COOKIE}=${this.#marke()}; Path=/; Max-Age=15552000; HttpOnly; SameSite=Strict` };
  }

  #marke(): string {
    return createHash('sha256').update(`${this.#geheimnis}:${this.#pin}`).digest('hex');
  }

  #pruefePin(req: Anfrage, pin: string): Zugang {
    const ip = req.socket.remoteAddress ?? '';
    const jetzt = this.#jetzt();
    const v = this.#versuche.get(ip);
    const offen = v && v.bis > jetzt ? v : { anzahl: 0, bis: 0, zuletzt: '' };
    if (offen.anzahl >= MAX_VERSUCHE) return { grund: 'gesperrt' };
    if (gleich(pin, this.#pin)) {
      this.#versuche.delete(ip);
      return { grund: null };
    }
    // Dieselbe falsche PIN noch einmal ist kein neuer Versuch, zum Beispiel wenn Companion danach fragt, woran es lag.
    if (offen.anzahl && offen.zuletzt === pin) return { grund: 'pin' };
    this.#versuche.set(ip, { anzahl: offen.anzahl + 1, bis: jetzt + SPERRZEIT, zuletzt: pin });
    return { grund: 'pin' };
  }
}
