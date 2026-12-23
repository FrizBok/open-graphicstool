// Verbindung der Bedienoberfläche zum Kern: Befehle per HTTP, Zustand per WebSocket.

import { STILLE, type ServerNachricht } from '../kern/typen.ts';

/** Meldung des Kerns, fertig zum Anzeigen. `daten` ist die ganze Antwort, zum Beispiel mit `vorhanden` beim Import. */
export class ApiFehler extends Error {
  readonly status: number;
  readonly daten: Record<string, unknown>;
  constructor(text: string, status = 0, daten: Record<string, unknown> = {}) {
    super(text);
    this.status = status;
    this.daten = daten;
  }
}

/** Kennung dieses Bedienplatzes. Rückgängig nimmt nur zurück, was hier geändert wurde, auch nach einem Neuladen. */
const PLATZ = (() => {
  // Nicht randomUUID(): Das gibt es über eine Netzwerkadresse ohne HTTPS nicht.
  const neu = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
  try {
    const da = sessionStorage.getItem('platz') ?? neu;
    sessionStorage.setItem('platz', da);
    return da;
  } catch {
    return neu;
  }
})();

const unterwegs = new Set<Promise<unknown>>();
/** Wartet, bis alles gespeichert ist, was gerade zum Kern unterwegs ist. */
export async function allesAngekommen(): Promise<void> {
  while (unterwegs.size) await Promise.allSettled(unterwegs);
}

function anfrage<T>(methode: string, pfad: string, koerper?: BodyInit, art?: string): Promise<T> {
  const lauf = frage<T>(methode, pfad, koerper, art);
  if (methode !== 'GET') {
    unterwegs.add(lauf);
    void lauf.catch(() => {}).then(() => unterwegs.delete(lauf));
  }
  return lauf;
}

async function frage<T>(methode: string, pfad: string, koerper?: BodyInit, art?: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(pfad, { method: methode, headers: { 'X-Grafiktool-Platz': PLATZ, ...(art ? { 'Content-Type': art } : {}) }, body: koerper });
  } catch {
    throw new ApiFehler('Keine Verbindung zum Grafiktool. Läuft das Programm noch?');
  }
  let daten: unknown = null;
  try {
    daten = await res.json();
  } catch {
    // Antwort ohne JSON, unten zählt der Status.
  }
  if (!res.ok) {
    const d = (daten && typeof daten === 'object' ? daten : {}) as Record<string, unknown>;
    throw new ApiFehler(typeof d.fehler === 'string' ? d.fehler : `Fehler ${res.status}`, res.status, d);
  }
  return daten as T;
}

const JSON_ART = 'application/json';
export const holen = <T,>(pfad: string) => anfrage<T>('GET', pfad);
export const senden = <T = unknown,>(pfad: string, koerper: unknown = {}) => anfrage<T>('POST', pfad, JSON.stringify(koerper), JSON_ART);
export const aendern = <T = unknown,>(pfad: string, koerper: unknown) => anfrage<T>('PUT', pfad, JSON.stringify(koerper), JSON_ART);
export const loeschen = <T = unknown,>(pfad: string) => anfrage<T>('DELETE', pfad);
/** Schickt eine Datei unverändert als Inhalt der Anfrage. */
export const ladeHoch = <T = unknown,>(pfad: string, datei: Blob) => anfrage<T>('POST', pfad, datei, 'application/octet-stream');

/** Wie ladeHoch, für große Dateien: meldet den Fortschritt von 0 bis 1 und lässt sich abbrechen. */
export function ladeHochMitStand<T = unknown>(pfad: string, datei: Blob, onStand: (anteil: number) => void, abbruch?: AbortSignal): Promise<T> {
  return new Promise((ok, fehler) => {
    // fetch() kann beim Hochladen keinen Fortschritt melden.
    const x = new XMLHttpRequest();
    x.open('POST', pfad);
    x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.responseType = 'json';
    x.upload.onprogress = (e) => e.lengthComputable && onStand(e.loaded / e.total);
    x.onload = () => {
      const d = (x.response ?? {}) as Record<string, unknown>;
      if (x.status < 300) ok(d as T);
      else fehler(new ApiFehler(typeof d.fehler === 'string' ? d.fehler : `Fehler ${x.status}`, x.status, d));
    };
    x.onerror = () => fehler(new ApiFehler('Keine Verbindung zum Grafiktool. Läuft das Programm noch?'));
    x.onabort = () => fehler(new ApiFehler('Abgebrochen.'));
    abbruch?.addEventListener('abort', () => x.abort());
    x.send(datei);
  });
}

/** Hält eine WebSocket-Verbindung offen und verbindet sich nach Abbrüchen von selbst neu. */
export function liveVerbindung(beiNachricht: (n: ServerNachricht) => void, beiStatus: (verbunden: boolean) => void): () => void {
  let ws: WebSocket | null = null;
  let wartezeit = 500;
  let aus = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const verbinden = () => {
    const dieser = (ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?bedienung&platz=${PLATZ}`));
    let letzte = 0;
    let zu = false;
    const verloren = () => {
      if (zu) return;
      zu = true;
      clearInterval(waechter);
      dieser.close();
      beiStatus(false);
      if (aus) return;
      timer = setTimeout(verbinden, wartezeit);
      wartezeit = Math.min(wartezeit * 2, 5000);
    };
    // Ein PC ohne Strom meldet sich nicht ab, er schweigt nur noch.
    const waechter = setInterval(() => {
      if (letzte && performance.now() - letzte > STILLE) verloren();
    }, 500);
    ws.addEventListener('open', () => {
      wartezeit = 500;
      beiStatus(true);
    });
    ws.addEventListener('message', (ev) => {
      if (zu) return;
      letzte = performance.now();
      try {
        beiNachricht(JSON.parse(String(ev.data)) as ServerNachricht);
      } catch (e) {
        console.error('Unlesbare Nachricht vom Kern', e);
      }
    });
    ws.addEventListener('close', verloren);
  };
  verbinden();
  return () => {
    aus = true;
    clearTimeout(timer);
    ws?.close();
  };
}

/** Kopiert Text. Funktioniert auch über eine Netzwerkadresse ohne HTTPS, wo navigator.clipboard fehlt. */
export async function kopieren(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Ausweichweg unten
  }
  // Ohne Textfeld: Eines außerhalb des offenen Dialogs ließe sich nicht auswählen.
  let ok = false;
  const beimKopieren = (e: ClipboardEvent) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    e.clipboardData?.setData('text/plain', text);
    ok = !!e.clipboardData;
  };
  document.addEventListener('copy', beimKopieren, true);
  document.execCommand('copy');
  document.removeEventListener('copy', beimKopieren, true);
  return ok;
}
